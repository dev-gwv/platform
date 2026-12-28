import { isPlaceholderName } from '@ipc/domain'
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

/**
 * Is this a person's name? A student pushed in or read from a sheet without
 * one is called "Student 2210" until they type theirs: that is never said to
 * them as their name. Any other name is theirs, as their coach's list has it.
 */
export const isRealName = (name: string): boolean => !!name.trim() && !isPlaceholderName(name.trim())

/**
 * Their name as the app says it to them, or null while the list's stand-in is
 * all there is. New students are asked for it when they sign in; a phone
 * signed in before that still holds the stand-in until its certificate page.
 */
export const ownName = (me: Pick<StStudentState['me'], 'name'>): string | null => (isRealName(me.name) ? me.name : null)

/**
 * The name a certificate was printed with, or null while that is the list's
 * stand-in: the one test for "this certificate has no name yet". Its own page
 * then asks for the name before anything is drawn, and no screen shows or
 * reads out the stand-in. Any other name is the one on it, also one that
 * could not be typed today (a coach's "Ravi Kumar 2"): the student is asked
 * whether it is right, like everyone else.
 */
export const printedAs = (name: string): string | null => (isRealName(name) ? name : null)

/** The name to draw on a small certificate: the printed one, or nothing while it is the stand-in. */
export const certificateName = (s: Pick<StStudentState, 'graduation' | 'me'>): string => printedAs(s.graduation.certificate?.name ?? s.me.name) ?? ''

export interface Journey {
  /**
   * `plain`: nothing to draw (an old server, or a batch with no assignment).
   * `going`: assignments still to send. `waiting`: all sent -- the
   * certificate is on its way, or (where an assignment counts once it has
   * passed) the sends are being checked. `graduated` and `taken_back` speak
   * for themselves.
   */
  kind: 'plain' | 'going' | 'waiting' | 'graduated' | 'taken_back'
  ring: { pct: number; done: number; needed: number } | null
  headline: string | null
  /** The one sentence under the headline while the certificate waits. */
  line: string | null
  /** "Message your coach" is offered, and what it opens with. */
  coach: 'confirm' | 'attendance' | 'takenBack' | null
}

/**
 * What is left before they graduate, told apart: theirs to send, and sent
 * already but not counted until its check is done. The second is only ever
 * more than nothing where an assignment counts once it has passed. Of the
 * assignments that do not count yet, the server lists in `missing` the ones
 * that are the student's to do; the rest are with the coach.
 */
export function leftOf(g: Pick<StStudentState['graduation'], 'total' | 'done' | 'left' | 'missing'>): { toSend: number; checked: number } {
  const left = Math.max(0, g.left)
  const checked = Math.min(left, Math.max(0, g.total - g.done - g.missing.length))
  return { toSend: left - checked, checked }
}

/**
 * Is something open still theirs to send? Where the batch lets an assignment
 * be missed, the count can be met (or all that counts can be with the coach)
 * while one is: "All sent" is then never said, since Home's next step right
 * under it reads "Send Mission 3's assignment".
 */
const openToSend = (g: Pick<StStudentState['graduation'], 'missing'>): boolean => g.missing.some((m) => m.open)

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
  if (g.left > 0) {
    const { toSend, checked } = leftOf(g)
    // Where an assignment counts once it has passed: everything is sent and some still wait for their check.
    // Nothing is left for the student to do, so it is never "2 assignments to graduate". The ring stays where it truly is.
    const checking = (line: string): Journey => ({ kind: 'waiting', ring, headline: null, line, coach: null })
    if (g.blocked === 'checking') return checking(W.waiting.sentAll(g.left))
    // Enough is with the coach, and one they may miss is still open: what is being checked is said, "All sent" is not.
    if (toSend === 0) return checking(openToSend(g) ? W.waiting.beingChecked(g.left) : W.waiting.sentAll(g.left))
    // Some are sent and waiting, some still theirs to send: each is said, so a send is never read as having done nothing.
    return { kind: 'going', ring, headline: checked > 0 ? W.home.toSendChecked(toSend, checked) : W.home.toGo(g.left), line: null, coach: null }
  }
  // The sentence is the whole message: it already starts "All sent" where that is the news,
  // and "You have sent enough" where an assignment they may miss is still open.
  const waiting = (line: string, coach: Journey['coach'] = null): Journey => ({ kind: 'waiting', ring: { ...ring, pct: 100 }, headline: null, line, coach })
  const all = !openToSend(g)
  const said = all ? W.waiting : W.waiting.enough
  switch (g.blocked) {
    case 'course':
      // Every class has run and the last one's attendance is still being counted: no class is left to wait for.
      return waiting(g.counting ? said.counting : said.course)
    case 'checking':
      return waiting(W.waiting.checking)
    case 'attendance':
      return g.attendance ? waiting(said.attendance(g.attendance.came, g.attendance.of, g.attendance.need), 'attendance') : waiting(said.coach, 'confirm')
    case 'coach':
      return waiting(said.coach, 'confirm')
    default:
      // Everything is met and the certificate is minutes away (it is given on the server's next pass).
      return { ...waiting(W.waiting.soon), headline: all ? W.home.allSent : W.home.enoughSent }
  }
}

/**
 * The line under "Sent", once the server's own count has been read back:
 * "8 of 12 · 4 to go", or why the certificate waits. Null where nothing is
 * counted (an old server, a batch with no assignment).
 */
export function sentLine(s: Pick<StStudentState, 'graduation'>, assignmentId: string): string | null {
  const g = s.graduation
  if (serverIsOld(s) || g.needed <= 0) return null
  if (g.missing.some((m) => m.assignment_id === assignmentId)) return W.sent.countsOncePassed
  const j = journeyOf(s)
  if (g.left > 0) {
    if (j.kind === 'waiting') return j.line
    // Where a send counts only once it has passed, "0 of 3 · 3 to go" would say this send did nothing.
    const { toSend, checked } = leftOf(g)
    return checked > 0 ? W.home.toSendChecked(toSend, checked) : W.sent.count(g.done, g.needed, g.left)
  }
  if (g.blocked === 'checking') return W.sent.last(g.done, g.needed)
  return `${W.sent.count(g.done, g.needed, 0)}. ${j.line ?? ''}`.trim()
}

/** The Certificate row on Me, in one short line: its number, how far it is, or what it waits for. */
export function meCertificateLine(s: Pick<StStudentState, 'graduation'>): string {
  const g = s.graduation
  const j = journeyOf(s)
  if (j.kind === 'graduated') return g.certificate?.number ?? ''
  if (j.kind === 'waiting' || j.kind === 'taken_back') return j.line ?? ''
  if (j.kind !== 'going') return W.certificate.notYet
  const { toSend, checked } = leftOf(g)
  return checked > 0 ? W.home.toSendChecked(toSend, checked) : W.certificate.meToGo(g.left)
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

/** The work's own title when the coach gave it one, else the mission's name: the automatic "Mission 9 assignment" is never shown. */
export const workTitle = (a: Pick<StStudentAssignment, 'title' | 'mission_number'>): string =>
  a.mission_number !== null && (!a.title.trim() || /^mission \d+( assignment)?$/i.test(a.title.trim())) ? `Mission ${a.mission_number}` : a.title
