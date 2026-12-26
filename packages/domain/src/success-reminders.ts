import { isPlaceholderName } from './success-roster'

/**
 * WhatsApp reminders to Success Tracker students (part 3, 0349): the words,
 * the keys that stop a reminder going twice, and when one is due. Pure, so
 * every sentence and rule is tested; the server sends these and the admin's
 * own wa.me buttons say the same sentences.
 *
 * The owner's rules for the words (docs/decisions/success-tracker.md): a
 * stand-in name ("Student 2210") is nobody's name, so it is never greeted;
 * every time and day is India time; "your coach", never "mentor"; a student
 * is never told about payment. Each link ends its own line with nothing
 * after it: a full stop straight after a link travels with it.
 */

export type ReminderKind = 'class' | 'assignment' | 'at_risk'

/** A press: at most this many students. A day: this many reminders a studio. One number: this many assignment reminders a day. */
export const REMINDER_LIMITS = { press: 300, day: 500, assignmentsADay: 2 } as const

/** On every reminder that went by itself, on a line of its own. */
export const STOP_LINE = 'Reply STOP to stop these messages.'

const IN = 'Asia/Kolkata'
const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-IN', { timeZone: IN, ...o })
const IST_MS = 330 * 60_000
const ms = (at: number | string | Date): number => (typeof at === 'number' ? at : new Date(at).getTime())

/** The India day of a moment, "2026-12-26". */
export const indiaDayOf = (at: number | string | Date): string => new Date(ms(at) + IST_MS).toISOString().slice(0, 10) // utc-ok: shifted to India time first

/** The India hour of a moment, 0-23. */
export const indiaHour = (at: number | string | Date): number => new Date(ms(at) + IST_MS).getUTCHours()

/** "2026-12-26T20:00": a class's live time to the minute, in India time, for its key. */
export const indiaMinute = (at: number | string | Date): string => new Date(ms(at) + IST_MS).toISOString().slice(0, 16) // utc-ok: shifted to India time first

/** The moment an India clock time of an India day happens. */
const indiaAt = (day: string, hour: number): number => new Date(`${day}T${String(hour).padStart(2, '0')}:00:00+05:30`).getTime()

/** "8 pm", "8:30 pm": India time. */
export function reminderTime(at: number | string | Date): string {
  const s = fmt({ hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(ms(at)))
  return s.replace(':00', '').replace(/\s?([ap])\.?m\.?/i, ' $1m').toLowerCase()
}

/** "Thu 24 Dec": India day with its weekday. */
export function reminderDay(at: number | string | Date): string {
  const d = new Date(ms(at))
  return `${fmt({ weekday: 'short' }).format(d)} ${fmt({ day: 'numeric', month: 'short' }).format(d)}`
}

/** How a message to a student opens: "Hi Priya," and plain "Hi," when their name is not known yet. */
export function reminderHi(name: string | null | undefined): string {
  const whole = (name ?? '').trim()
  const first = isPlaceholderName(whole) ? '' : (whole.split(/\s+/)[0] ?? '')
  return first ? `Hi ${first},` : 'Hi,'
}

/**
 * The address a student opens. With the batch's join code it means that
 * batch (a student in two is not asked "Which batch?"); `next` is where the
 * app goes after the sign-in, and must be one of the app's own pages.
 */
export function reminderLink(origin: string, joinCode: string | null | undefined, next?: string | null): string {
  const base = `${origin.replace(/\/+$/, '')}/success`
  const q = [joinCode ? `j=${encodeURIComponent(joinCode)}` : null, next && /^\/success\/app[A-Za-z0-9\-_/]*$/.test(next) ? `next=${next}` : null].filter(Boolean)
  return q.length ? `${base}?${q.join('&')}` : base
}

/** Where a student sends an assignment. */
export const sendPath = (assignmentId: string): string => `/success/app/work/${assignmentId}/send`

/** What an assignment is called in a message: "Mission 9 assignment", or a monthly one's own title in quotes. */
export const assignmentCalled = (missionNumber: number | null, title: string): string =>
  missionNumber !== null ? `Mission ${missionNumber} assignment` : `“${title.trim()}”`

const lines = (...parts: (string | null | undefined | false)[]): string => parts.filter((p): p is string => !!p).join('\n')

export interface ClassAbout {
  number: number
  /** The mission's own title; "Mission 9" alone when it is only that. */
  title: string
  liveAt: string
  /** The Zoom link: the mission's own, else the batch's; none saved yet = null. */
  joinUrl: string | null
  /** The student app. */
  link: string
}

/** "Hi Priya, Mission 9 · Albums that sell is today at 8 pm." then the Zoom link and the app, each on its own line. */
export function classWords(name: string | null | undefined, c: ClassAbout, byItself = false): string {
  const plain = `Mission ${c.number}`
  const title = c.title.trim()
  const what = !title || title.toLowerCase() === plain.toLowerCase() ? plain : `${plain} · ${title}`
  return lines(
    `${reminderHi(name)} ${what} is today at ${reminderTime(c.liveAt)}.`,
    c.joinUrl ? `Join the live class here:\n${c.joinUrl}` : null,
    `Your app:\n${c.link}`,
    byItself && STOP_LINE,
  )
}

export interface AssignmentAbout {
  /** `assignmentCalled(...)`. */
  what: string
  /** THIS student's own deadline; none = null. */
  dueAt: string | null
  /** Where they send it. */
  link: string
}

const dueBit = (dueAt: string | null, now: number): string =>
  !dueAt ? '' : ms(dueAt) > now ? ` It is due ${reminderDay(dueAt)}.` : ` It was due ${reminderDay(dueAt)}, and you can still send it.`

/** One student's reminder about an assignment still to send, or to send again. */
export function assignmentWords(name: string | null | undefined, state: 'none' | 'redo', a: AssignmentAbout, now: number, byItself = false): string {
  const first =
    state === 'redo'
      ? `${reminderHi(name)} please send your ${a.what} again. The note on what to change is in your app:`
      : `${reminderHi(name)} your ${a.what} is still to send.${dueBit(a.dueAt, now)} Send it here:`
  return lines(`${first}\n${a.link}`, byItself && STOP_LINE)
}

/**
 * A student who missed the last two live classes. The recordings are spoken
 * of only when one of those classes has one: a promise of recordings that
 * are not there sends the student looking for nothing.
 */
export function atRiskReminderWords(name: string | null | undefined, program: string, recordings: number, link: string, byItself = false): string {
  const app = recordings > 1 ? 'The recordings are waiting in your app:' : recordings === 1 ? 'A recording is waiting in your app:' : 'Your app has what comes next:'
  return lines(`${reminderHi(name)} we missed you at the last two live classes of ${program}. ${app}\n${link}`, 'See you at the next live class!', byItself && STOP_LINE)
}

// ── never twice ────────────────────────────────────────────────────────

/** A class's key, pressed or by itself: a class that moved is another target. */
export const classKey = (missionId: string, liveAt: string): string => `class:${missionId}:${indiaMinute(liveAt)}`

/**
 * An assignment's key. A weekly one is keyed by its mission (an automatic
 * assignment is deleted and made again when the coach writes their own, and
 * the students reminded about the first must not be reminded about the
 * second); a monthly one by itself. `when`: 'eve' by itself, the India day
 * when pressed.
 */
export const assignmentKey = (a: { id: string; mission_id: string | null }, when: string): string =>
  a.mission_id ? `assignment:m:${a.mission_id}:${when}` : `assignment:a:${a.id}:${when}`

/** By itself: once per run of misses, keyed by the first class missed in it. Pressed: once a day a batch. */
export const atRiskKey = (target: { firstMissedMissionId: string } | { batchId: string; day: string }): string =>
  'firstMissedMissionId' in target ? `at_risk:${target.firstMissedMissionId}` : `at_risk:${target.batchId}:${target.day}`

// ── when one is due by itself ──────────────────────────────────────────

/** By itself, reminders are made between 8 am and 8 pm India time, and sent until 9 pm. */
export const autoHours = (now: number): boolean => {
  const h = indiaHour(now)
  return h >= 8 && h < 20
}

/**
 * Is a class's reminder due now? From three hours before it (never before
 * 8 am), and not within its last half hour: a message that lands as the class
 * starts helps nobody.
 */
export function classDueNow(liveAt: string | null, now: number): boolean {
  if (!liveAt) return false
  const at = ms(liveAt)
  if (now >= at - 30 * 60_000 || now < at - 3 * 3_600_000) return false
  return indiaHour(now) >= 8
}

/** Is it the India day before this deadline, from 10 am? */
export function eveDueNow(dueAt: string | null, now: number): boolean {
  if (!dueAt) return false
  const eve = indiaDayOf(ms(dueAt) - 86_400_000)
  return indiaDayOf(now) === eve && indiaHour(now) >= 10
}

export interface RunOfMisses {
  /** The first class missed in the run: its key. */
  firstMissedMissionId: string
  /** The last class missed: the reminder is due the day after it. */
  lastMissedMissionId: string
  /** The two latest missed, for the recordings the words speak of. */
  lastTwo: [string, string]
}

/**
 * The run of missed classes a student is in, when it is exactly what "at
 * risk" means: the last two classes that have run were both missed. The run
 * reaches back over every class missed in a row, so a student who stays away
 * is nudged once for the run, not after every class.
 */
export function atRiskRun(missions: ReadonlyArray<{ mission_id: string; state: string }>): RunOfMisses | null {
  const past = missions.filter((m) => m.state === 'done' || m.state === 'left' || m.state === 'missed')
  if (past.length < 2 || past[past.length - 1]!.state !== 'missed' || past[past.length - 2]!.state !== 'missed') return null
  let i = past.length - 1
  while (i > 0 && past[i - 1]!.state === 'missed') i -= 1
  return {
    firstMissedMissionId: past[i]!.mission_id,
    lastMissedMissionId: past[past.length - 1]!.mission_id,
    lastTwo: [past[past.length - 2]!.mission_id, past[past.length - 1]!.mission_id],
  }
}

/** By itself, an at-risk nudge is due from 10 am of the India day after the last class missed. */
export function atRiskDueNow(lastMissedLiveAt: string | null, now: number): boolean {
  if (!lastMissedLiveAt) return false
  const next = indiaDayOf(ms(lastMissedLiveAt) + 86_400_000)
  return now >= indiaAt(next, 10)
}

// ── a student says stop ────────────────────────────────────────────────

/** "STOP", "Stop.", "stop please", "Unsubscribe": at most four words, the first one stop or unsubscribe. */
export function isStopMessage(text: string | null | undefined): boolean {
  const words = (text ?? '').toLowerCase().replace(/[^a-z\s]/g, ' ').trim().split(/\s+/).filter(Boolean)
  return words.length > 0 && words.length <= 4 && (words[0] === 'stop' || words[0] === 'unsubscribe')
}

// ── how long a list takes ──────────────────────────────────────────────

/**
 * When each of `n` messages would leave: one every pause (its middle),
 * behind `waiting` already in line and the studio's own next free moment.
 */
export function leaveTimes(n: number, pause: { min: number; max: number }, now: number, waiting = 0, freeAt: number | null = null): number[] {
  const step = ((pause.min + pause.max) / 2) * 1000
  const start = Math.max(now, freeAt ?? now) + waiting * step
  return Array.from({ length: n }, (_, i) => start + i * step)
}
