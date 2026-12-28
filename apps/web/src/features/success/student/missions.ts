import type { StStudentAssignment, StStudentMission } from '@ipc/contracts'
import { isToSend, liveIsOver } from './journey'
import { W } from './words'

/**
 * A mission in one line and one icon, and what it earned. Pure.
 * The line is neutral grey on screen, never red: "You were not counted in
 * this live class", not "Missed".
 */

export type RowIcon = 'done' | 'ok' | 'send' | 'live' | 'next' | 'later' | 'wait'

/** The assignment's half of a mission's line, or null when there is nothing to say yet. */
export function workWords(a: StStudentAssignment | undefined): string | null {
  if (!a) return null
  const sub = a.submission
  if (sub?.status === 'passed') return W.work.passed
  if (sub && sub.status !== 'needs_redo') return W.work.sent
  if (sub && a.open) return W.work.again
  return a.open ? W.work.toSend : null
}

export function missionRow(m: StStudentMission, a: StStudentAssignment | undefined, now: number): { icon: RowIcon; line: string } {
  const work = workWords(a)
  const send = !!a && isToSend(a)
  if (m.state === 'live') return { icon: 'live', line: W.live.now }
  if (!liveIsOver(m)) {
    const live = m.live_at ? W.live.soon(m.live_at, now) : W.live.noDate
    return { icon: send ? 'send' : m.state === 'next' ? 'next' : 'later', line: work ? `${live} · ${work}` : live }
  }
  const words =
    m.state === 'done' ? W.live.came : m.state === 'left' ? W.live.left : m.state === 'missed' ? W.live.notCounted : m.state === 'pending' ? W.live.counting : W.live.before
  const line = work ? `${words.short} · ${work}` : m.state === 'done' ? words.short : words.long
  const icon: RowIcon = send ? 'send' : m.state === 'pending' ? 'wait' : m.state === 'done' ? 'done' : 'ok'
  return { icon, line }
}

export type StepState = 'done' | 'now' | 'later'

/** Where a mission stands on its three steps: the live class, the work, complete. `counts`: it is one of the missions the ring counts. */
export function missionStage(m: StStudentMission, a: StStudentAssignment | undefined, counts: boolean): { live: StepState; work: StepState; done: StepState } {
  const sub = a?.submission
  const sent = !!sub && sub.status !== 'needs_redo'
  const over = liveIsOver(m)
  // A class not counted for them is behind them, not done: no tick that is not true.
  const live: StepState = m.state === 'done' || m.state === 'left' ? 'done' : over ? 'later' : 'now'
  const work: StepState = sent ? 'done' : a && isToSend(a) && live !== 'now' ? 'now' : 'later'
  return { live, work, done: counts ? 'done' : sent ? 'now' : 'later' }
}

/** The batch's point values, read from the lines the server sends ("Come to the live 300"). */
export interface PointRules {
  live: number | null
  tillEnd: number | null
  work: number | null
  late: number | null
  bonus: number | null
  streak: number | null
  /** Lines this app does not know: shown as they came. */
  other: string[]
}

const toNumber = (s: string | undefined) => (s ? Number(s.replace(/,/g, '')) : null)

export function pointRules(lines: ReadonlyArray<string>): PointRules {
  const r: PointRules = { live: null, tillEnd: null, work: null, late: null, bonus: null, streak: null, other: [] }
  for (const line of lines) {
    let m: RegExpExecArray | null
    if ((m = /^Come to the live\D*([\d,]+)$/i.exec(line))) r.live = toNumber(m[1])
    else if ((m = /^Stay till the end\D*([\d,]+)$/i.exec(line))) r.tillEnd = toNumber(m[1])
    else if ((m = /^(?:Assignment|Mission) on time\s+([\d,]+)(?:\s*\(late\s+([\d,]+)\))?$/i.exec(line))) {
      r.work = toNumber(m[1])
      r.late = toNumber(m[2])
    } else if ((m = /^Quality bonus up to\D*([\d,]+)$/i.exec(line))) r.bonus = toNumber(m[1])
    else if ((m = /^Each week in a streak\D*([\d,]+)$/i.exec(line))) r.streak = toNumber(m[1])
    else r.other.push(line)
  }
  return r
}

export interface EarnedPart {
  label: string
  /** Null when the number is not known, or would only be a zero. */
  points: number | null
  /** `got`: earned. `waiting`: being counted or checked. `toEarn`: still ahead. `not`: not this time (said in `note`). */
  state: 'got' | 'waiting' | 'toEarn' | 'not'
  note?: string
}

/** "Live class 300 ✓ · Till the end 100 ✓ · Assignment 500 waiting", as parts. */
export function earnedParts(m: StStudentMission, a: StStudentAssignment | undefined, rules: PointRules): EarnedPart[] {
  const parts: EarnedPart[] = []
  const E = W.points.earned
  const came = m.state === 'done' || m.state === 'left'
  const ahead = m.state === 'next' || m.state === 'later'
  const counting = m.state === 'live' || m.state === 'pending'
  if (came) parts.push({ label: E.live, points: rules.live, state: 'got' })
  else if (counting) parts.push({ label: E.live, points: rules.live, state: 'waiting' })
  else if (ahead) parts.push({ label: E.live, points: rules.live, state: 'toEarn' })
  else if (m.state === 'missed') parts.push({ label: E.live, points: null, state: 'not', note: E.notCounted })

  if (m.state === 'done') parts.push({ label: E.tillEnd, points: rules.tillEnd, state: 'got' })
  else if (m.state === 'left') parts.push({ label: E.tillEnd, points: null, state: 'not', note: E.notThisTime })
  else if (counting) parts.push({ label: E.tillEnd, points: rules.tillEnd, state: 'waiting' })
  else if (ahead) parts.push({ label: E.tillEnd, points: rules.tillEnd, state: 'toEarn' })

  if (a) {
    const sub = a.submission
    if (sub?.status === 'passed') {
      // What the mission earned beyond the live class is the assignment's own (on time or late, plus the quality bonus).
      const rest = m.points - (came ? (rules.live ?? 0) : 0) - (m.state === 'done' ? (rules.tillEnd ?? 0) : 0)
      const most = (rules.work ?? 0) + (rules.bonus ?? 0) + (rules.streak ?? 0)
      parts.push({ label: E.work, points: rest > 0 && rest <= most ? rest : null, state: 'got' })
    } else if (sub && sub.status !== 'needs_redo') parts.push({ label: E.work, points: rules.work, state: 'waiting' })
    else parts.push({ label: E.work, points: rules.work, state: 'toEarn' })
  }
  return parts
}

/** One part as words: "Live class 300 ✓" is drawn with an icon; this is the same for a screen reader and for tests. */
export function earnedWords(p: EarnedPart): string {
  const E = W.points.earned
  const n = p.points === null ? '' : ` ${p.points.toLocaleString('en-IN')}`
  if (p.state === 'got') return `${p.label}${n} ✓`
  if (p.state === 'waiting') return `${p.label}${n} ${E.waiting}`
  if (p.state === 'toEarn') return `${p.label}${n} ${E.toEarn}`
  return `${p.label} ${p.note ?? ''}`.trim()
}
