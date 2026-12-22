import type { StStudentAssignment, StStudentMission, StStudentState } from '@ipc/contracts'
import { dayGap, isOver, sameMonth } from './when'
import { W } from './words'

/**
 * What Home shows, worked out from the student's state: the journey to
 * graduating (the ring and its one sentence), the two figures under it, which
 * assignments are still to send and in what order, and one state per mission.
 * Pure, so every sentence can be tested.
 */

/** Rule 12: the website updates before the API. An old server sends no graduation rule. */
export const serverIsOld = (s: Pick<StStudentState, 'graduation'>): boolean => s.graduation.rule === ''

/** Open now and still wanted: not sent yet, or the coach asked for it again. */
export const isToSend = (a: StStudentAssignment): boolean => a.open && (!a.submission || a.submission.status === 'needs_redo')

/** The certificate they hold, if it has not been taken back. */
export const heldCertificate = (s: Pick<StStudentState, 'graduation'>) => {
  const c = s.graduation.certificate
  return c && !c.revoked_at ? c : null
}

export interface Journey {
  /**
   * `plain`: nothing to draw (an old server, or a batch with no assignment).
   * `going`: assignments still to send. `waiting`: all sent, the certificate
   * is on its way. `graduated` and `taken_back` speak for themselves.
   */
  kind: 'plain' | 'going' | 'waiting' | 'graduated' | 'taken_back'
  ring: { pct: number; done: number; needed: number } | null
  headline: string | null
  /** The one sentence under the headline while the certificate waits. */
  line: string | null
  /** "Message your coach" is offered, and what it opens with. */
  coach: 'confirm' | 'attendance' | 'takenBack' | null
}

export function journeyOf(s: Pick<StStudentState, 'graduation'>): Journey {
  const g = s.graduation
  const plain: Journey = { kind: 'plain', ring: null, headline: null, line: null, coach: null }
  if (serverIsOld(s)) return plain
  if (g.certificate?.revoked_at) return { kind: 'taken_back', ring: null, headline: null, line: W.waiting.takenBack, coach: 'takenBack' }
  if (g.certificate) {
    const needed = Math.max(g.needed, 1)
    return { kind: 'graduated', ring: { pct: 100, done: needed, needed }, headline: W.home.graduated, line: null, coach: null }
  }
  if (g.needed <= 0) return plain
  const ring = { pct: Math.max(0, Math.min(100, g.pct)), done: Math.min(g.done, g.needed), needed: g.needed }
  if (g.left > 0) return { kind: 'going', ring, headline: W.home.toGo(g.left), line: null, coach: null }
  // The sentence is the whole message: it already starts "All sent" where that is the news.
  const waiting = (line: string, coach: Journey['coach'] = null): Journey => ({ kind: 'waiting', ring: { ...ring, pct: 100 }, headline: null, line, coach })
  switch (g.blocked) {
    case 'course':
      return waiting(W.waiting.course)
    case 'checking':
      return waiting(W.waiting.checking)
    case 'attendance':
      return g.attendance ? waiting(W.waiting.attendance(g.attendance.came, g.attendance.of, g.attendance.need), 'attendance') : waiting(W.waiting.coach, 'confirm')
    case 'coach':
      return waiting(W.waiting.coach, 'confirm')
    default:
      // Everything is met and the certificate is minutes away (it is given on the server's next pass).
      return { ...waiting(W.waiting.soon), headline: W.home.allSent }
  }
}

export interface Figures {
  /** Null while there is nothing to show but a zero. */
  points: number | null
  /** Null until they have come to one: "0 of 8" is never printed. */
  lives: { came: number; of: number } | null
  /** With no live class to their name yet: when the next one is. `first` = none has counted for them at all. */
  nextLive: { at: string; first: boolean } | null
}

const toCome = (m: StStudentMission) => (m.state === 'next' || m.state === 'later' || m.state === 'live') && !!m.live_at

export function figuresOf(s: Pick<StStudentState, 'progress' | 'missions'>): Figures {
  const p = s.progress
  const lives = p.past > 0 && p.attended > 0 ? { came: p.attended, of: p.past } : null
  const next = lives ? null : (s.missions.find(toCome)?.live_at ?? null)
  return { points: p.points > 0 ? p.points : null, lives, nextLive: next ? { at: next, first: p.past === 0 } : null }
}

/** "Attendance is being counted" is said on Home for a live class of today (or one that ended in the last 12 hours). */
export function countingMission(missions: ReadonlyArray<StStudentMission>, now: number): StStudentMission | null {
  const fresh = (m: StStudentMission) => {
    if (m.state !== 'pending' || !m.live_at) return false
    const end = new Date(m.live_at).getTime() + m.duration_min * 60_000
    return dayGap(m.live_at, now) === 0 || now - end < 12 * 3_600_000
  }
  return [...missions].reverse().find(fresh) ?? null
}

export interface SendItem {
  /** `again`: the coach asked for it again. `send`: open, its deadline still ahead (or none). `late`: its deadline has passed. */
  kind: 'again' | 'send' | 'late'
  a: StStudentAssignment
  /** Its live class ran before this student joined: said as "Catch up", never as late. */
  catchUp: boolean
}

const dueTime = (a: StStudentAssignment) => (a.due_at ? new Date(a.due_at).getTime() : Number.MAX_SAFE_INTEGER)

/**
 * Everything open and still to send, in the order a student should meet it:
 * what the coach asked for again, then what is due soonest, then what is
 * past its deadline, oldest first.
 */
export function sendQueue(s: Pick<StStudentState, 'assignments' | 'missions'>, now: number): SendItem[] {
  const before = new Set(s.missions.filter((m) => m.state === 'before').map((m) => m.number))
  const rank = { again: 0, send: 1, late: 2 } as const
  return s.assignments
    .filter(isToSend)
    .map((a): SendItem => ({
      kind: a.submission?.status === 'needs_redo' ? 'again' : isOver(a.due_at, now) ? 'late' : 'send',
      a,
      catchUp: a.mission_number !== null && before.has(a.mission_number),
    }))
    .sort((x, y) => rank[x.kind] - rank[y.kind] || dueTime(x.a) - dueTime(y.a) || (x.a.mission_number ?? 999) - (y.a.mission_number ?? 999))
}

/** One state per mission for Home's strip: nothing left to do there, something to send, or not yet. */
export type TileState = 'done' | 'send' | 'later'

export const liveIsOver = (m: StStudentMission): boolean =>
  m.state === 'done' || m.state === 'left' || m.state === 'missed' || m.state === 'before' || m.state === 'pending'

export function tileOf(m: StStudentMission, a: StStudentAssignment | undefined): TileState {
  if (a && isToSend(a)) return 'send'
  if (!liveIsOver(m)) return 'later'
  // Its assignment has not opened yet: there is still something to come.
  if (a && !a.submission) return 'later'
  return 'done'
}

/** The weekly assignment of each mission, by its number. */
export const workByMission = (assignments: ReadonlyArray<StStudentAssignment>): Map<number, StStudentAssignment> =>
  new Map(assignments.filter((a) => a.mission_number !== null).map((a) => [a.mission_number!, a]))

/** Monthly assignments: the ones of this month (or still open for sending), and the rest. */
export function monthlyGroups(assignments: ReadonlyArray<StStudentAssignment>, now: number): { now: StStudentAssignment[]; other: StStudentAssignment[] } {
  const monthly = assignments.filter((a) => a.kind === 'monthly')
  const current = (a: StStudentAssignment) => !!a.due_at && (sameMonth(a.due_at, now) || (a.open && !isOver(a.due_at, now)))
  return { now: monthly.filter(current), other: monthly.filter((a) => !current(a)) }
}
