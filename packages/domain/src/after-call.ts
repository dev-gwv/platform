/**
 * After a call, one sheet (CRM step 2, owner-approved 12 Dec). Eight plain
 * outcomes, and what each one does to the lead -- decided here once, so the
 * sheet's "what will happen" box and the server's transaction cannot drift.
 *
 * The call row keeps 0201's outcome words (answered, callback, no_answer,
 * wrong_number) so attempts, "unreachable", the queue's ranking and the
 * "spoke to" counts keep working; the sheet's own word rides in the row's
 * meta as `after_call`.
 */
export const AFTER_CALL_OUTCOMES = [
  'interested',
  'send_quote',
  'booked',
  'call_back',
  'not_now',
  'not_interested',
  'no_answer',
  'wrong_number',
] as const
export type AfterCallOutcome = (typeof AFTER_CALL_OUTCOMES)[number]

export const AFTER_CALL_LABEL: Record<AfterCallOutcome, string> = {
  interested: 'Interested',
  send_quote: 'Send quote',
  booked: 'Booked',
  call_back: 'Call back',
  not_now: 'Not now',
  not_interested: 'Not interested',
  no_answer: 'No answer',
  wrong_number: 'Wrong number',
}

/** The next-step chips under "Next step". `pick` is a date and time typed in. */
export type NextStepKey = 'none' | 'hour' | 'evening' | 'tomorrow' | 'three_days' | 'pick'

export type AfterCallTone = 'blue' | 'green' | 'violet' | 'amber' | 'rose' | 'teal' | 'slate'

export interface AfterCallPlan {
  /** What the call row's `outcome` says (0201's words). */
  callOutcome: 'answered' | 'callback' | 'no_answer' | 'wrong_number'
  /** The stage the lead moves forward to, if it is earlier; never backwards. */
  moveTo: 'contacted' | 'proposal_sent' | null
  books: boolean
  loses: boolean
  /** A next step must be set before Save. */
  needsNext: boolean
  /** The next step the sheet starts on. */
  next: NextStepKey
  /** The follow-up's type, when this outcome names one. */
  taskSubject: string | null
  /** The tinted line under the grid: what Save will do. */
  says: string
  tone: AfterCallTone
}

const PLANS: Record<AfterCallOutcome, AfterCallPlan> = {
  interested: {
    callOutcome: 'answered', moveTo: 'contacted', books: false, loses: false, needsNext: false, next: 'three_days',
    taskSubject: null, says: 'Moves to Contacted if it is still new', tone: 'blue',
  },
  send_quote: {
    callOutcome: 'answered', moveTo: 'proposal_sent', books: false, loses: false, needsNext: false, next: 'tomorrow',
    taskSubject: null, says: 'Moves to the quote stage; make the quote after you save', tone: 'violet',
  },
  booked: {
    callOutcome: 'answered', moveTo: null, books: true, loses: false, needsNext: false, next: 'none',
    taskSubject: null, says: 'Moves to Booked and makes the project', tone: 'green',
  },
  call_back: {
    callOutcome: 'callback', moveTo: null, books: false, loses: false, needsNext: true, next: 'evening',
    taskSubject: 'Call back', says: 'Pick when to call back', tone: 'amber',
  },
  not_now: {
    callOutcome: 'answered', moveTo: null, books: false, loses: false, needsNext: true, next: 'pick',
    taskSubject: 'Call again', says: 'Comes back on Today’s calls on the day you pick', tone: 'slate',
  },
  not_interested: {
    callOutcome: 'answered', moveTo: null, books: false, loses: true, needsNext: false, next: 'none',
    taskSubject: null, says: 'Moves to Lost with the reason you pick', tone: 'rose',
  },
  no_answer: {
    callOutcome: 'no_answer', moveTo: null, books: false, loses: false, needsNext: false, next: 'hour',
    taskSubject: null, says: 'Counts one more try; three in a row marks the number unreachable', tone: 'slate',
  },
  wrong_number: {
    callOutcome: 'wrong_number', moveTo: null, books: false, loses: false, needsNext: false, next: 'none',
    taskSubject: null, says: 'Marks the number unreachable', tone: 'slate',
  },
}

export function afterCallPlan(outcome: AfterCallOutcome): AfterCallPlan {
  return PLANS[outcome]
}

/** Days ahead a "Not now" tries again unless another day is picked. */
export const NOT_NOW_DAYS = 7

/** India's wall clock: the studios' day, whatever the device's zone (CLAUDE.md: dates are India dates). */
const IST = 330 * 60_000
const wall = (now: Date) => new Date(now.getTime() + IST)
const fromWall = (w: Date) => new Date(w.getTime() - IST)

/** A next-step chip as an instant, in India time; `pick` and `none` have no instant of their own. */
export function nextStepAt(key: NextStepKey, now: Date = new Date()): string | null {
  const w = wall(now)
  switch (key) {
    case 'none':
    case 'pick':
      return null
    case 'hour':
      return new Date(now.getTime() + 3_600_000).toISOString()
    case 'evening':
      w.setUTCHours(18, 0, 0, 0)
      // Already past six: the same time tomorrow evening.
      if (fromWall(w).getTime() <= now.getTime()) w.setUTCDate(w.getUTCDate() + 1)
      return fromWall(w).toISOString()
    case 'tomorrow':
      w.setUTCDate(w.getUTCDate() + 1)
      w.setUTCHours(11, 0, 0, 0)
      return fromWall(w).toISOString()
    case 'three_days':
      w.setUTCDate(w.getUTCDate() + 3)
      w.setUTCHours(11, 0, 0, 0)
      return fromWall(w).toISOString()
  }
}

/** "Not now": the day to try again, as YYYY-MM-DD in India. */
export function notNowDay(now: Date = new Date(), days = NOT_NOW_DAYS): string {
  const w = wall(now)
  w.setUTCDate(w.getUTCDate() + days)
  return w.toISOString().slice(0, 10)
}

/** A picked India day and time ("2026-12-19", "11:00") as an instant. */
export function pickedAt(day: string, time = '11:00'): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  const t = /^(\d{1,2}):(\d{2})$/.exec(time)
  if (!m || !t) return null
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(t[1]), Number(t[2])) - IST
  return Number.isNaN(ms) ? null : new Date(ms).toISOString()
}

export interface AfterCallDraft {
  outcome: AfterCallOutcome | null
  nextAt: string | null
  lostReason: string
}

/** What still stops Save, in the sheet's words; null when it can be saved. */
export function afterCallProblem(d: AfterCallDraft, now: Date = new Date()): string | null {
  if (!d.outcome) return 'Pick what happened.'
  const plan = afterCallPlan(d.outcome)
  if (plan.loses && d.lostReason.trim().length < 3) return 'Pick why it was lost.'
  if (plan.needsNext && !d.nextAt) return d.outcome === 'not_now' ? 'Pick the day to try again.' : 'Pick when to call back.'
  if (plan.needsNext && d.nextAt && Date.parse(d.nextAt) <= now.getTime() - 60_000) return 'Pick a time that is still ahead.'
  return null
}

/** "6 min 12 sec", "45 sec", "1 hr 2 min" -- the green chip at the top. */
export function callLength(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return `${s} sec`
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  if (h > 0) return `${h} hr ${m} min`
  return r ? `${m} min ${r} sec` : `${m} min`
}

/**
 * How long the call was, from the dial tap to the page being looked at again.
 * Under three seconds the page never really left (a desktop with no dialer):
 * that is not a measurement, and the sheet asks instead.
 */
export function measuredSeconds(dialedAt: number | null, backAt: number | null): number | null {
  if (dialedAt === null || backAt === null) return null
  const s = Math.round((backAt - dialedAt) / 1000)
  if (s < 3 || s > 6 * 3600) return null
  return s
}
