import type { StStudentAssignment, StStudentMission, StStudentState } from '@ipc/contracts'
import { whatToChange } from './check-note'
import { firstLine } from './words'
import { dayGap, joinableNow } from './when'
import { heldCertificate, sendQueue } from './journey'

/**
 * The one next thing on Home: the first of these that applies.
 *   1 a live class is on, or is today            -> join it (also for someone already counted in it: they may have dropped off)
 *   2 the coach asked for an assignment again    -> send it again
 *   3 an open assignment not yet due (soonest)   -> send it
 *   4 an open assignment past its deadline (oldest; one from before they joined is "Catch up", never late)
 *   5 nothing open and a live class to come      -> "All done. Next live class: ..."
 *   6 nothing open, nothing to come              -> no block
 * "Attendance is being counted" is never the next step.
 */
export type NextStep =
  | { kind: 'join'; mission: StStudentMission; live: boolean }
  | { kind: 'again'; a: StStudentAssignment; note: string | null; graduated: boolean }
  | { kind: 'send'; a: StStudentAssignment; catchUp: boolean }
  | { kind: 'late'; a: StStudentAssignment; catchUp: boolean }
  | { kind: 'done'; mission: StStudentMission }

type State = Pick<StStudentState, 'missions' | 'assignments' | 'graduation' | 'progress'>

export function nextStep(s: State, now: number): NextStep | null {
  const live = s.missions.find((m) => m.state === 'live' || joinableNow(m, now))
  if (live) return { kind: 'join', mission: live, live: true }
  // By the clock too: a state read before the class began (or from an API that has no "live") still says "next".
  const today = s.missions.find((m) => {
    if ((m.state !== 'next' && m.state !== 'later') || !m.live_at || dayGap(m.live_at, now) !== 0) return false
    return now < new Date(m.live_at).getTime() + m.duration_min * 60_000
  })
  if (today?.live_at) return { kind: 'join', mission: today, live: new Date(today.live_at).getTime() <= now }

  const first = sendQueue(s, now)[0]
  if (first?.kind === 'again') {
    const sub = first.a.submission
    return { kind: 'again', a: first.a, note: firstLine(whatToChange(sub)), graduated: !!heldCertificate(s) }
  }
  if (first) return { kind: first.kind, a: first.a, catchUp: first.catchUp }

  // "All done" is for someone who has done something: a new student reads their first live class in the journey card.
  const started = s.progress.past > 0 || s.assignments.some((a) => !!a.submission)
  const coming = s.missions.find((m) => (m.state === 'next' || m.state === 'later') && !!m.live_at && new Date(m.live_at).getTime() > now)
  return started && coming ? { kind: 'done', mission: coming } : null
}
