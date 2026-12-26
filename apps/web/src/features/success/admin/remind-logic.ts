import type { StMember, StRemindCancelRequest, StRemindRequest, StRemindResponse, StReminderKind, StReminderState, StReminderSwitches } from '@ipc/contracts'
import { indiaDayOf } from '@ipc/domain'
import { istDay, istDayGap, istDayLong, istTime, listWords } from '../format'

/**
 * WhatsApp reminders from the studio's own number, as the admin reads them
 * (0349): who on a sheet is still to be reminded, what a press would send,
 * how far it has got, and the line under the three switches in Settings.
 * All pure, so every sentence and number on the screen is tested here and
 * the components only draw it.
 *
 * The server decides who gets one, the numbers and the words. The page only
 * says which reminder, and reads back what the server answers. `null` for
 * the state means an older server (the website is updated first): nothing
 * new is drawn and nothing new is sent.
 */

type State = StReminderState | null | undefined

/** The settings page of the studio's WhatsApp number (Settings → Messaging · WhatsApp). */
export const WHATSAPP_SETTINGS = '/settings/whatsapp'
export const WHATSAPP_SETTINGS_WORDS = 'Settings → Messaging · WhatsApp'

// ── What a sheet is about ──────────────────────────────────────────────

/** What a sheet reminds about: a live class, one assignment, or the students who missed the last two classes. */
export type RemindTarget = { kind: 'class'; missionId: string } | { kind: 'assignment'; assignmentId: string } | { kind: 'at_risk' }

/** What the page sends: only which reminder. `dry` asks what a Send would do, and sends nothing. */
export function remindBody(target: RemindTarget, dry: boolean): StRemindRequest {
  if (target.kind === 'class') return { kind: 'class', mission_id: target.missionId, dry }
  if (target.kind === 'assignment') return { kind: 'assignment', assignment_id: target.assignmentId, dry }
  return { kind: 'at_risk', dry }
}

/** What Stop the rest stops: only what this sheet is about, never another assignment's reminders. */
export function stopBody(target: RemindTarget): StRemindCancelRequest {
  if (target.kind === 'class') return { kind: 'class', mission_id: target.missionId }
  if (target.kind === 'assignment') return { kind: 'assignment', assignment_id: target.assignmentId }
  return { kind: 'at_risk' }
}

/** Is this reminder about what the sheet is about? The list is the batch's own, so at risk needs no id. */
const about = (r: StReminderState['recent'][number], t: RemindTarget): boolean =>
  r.kind === t.kind && (t.kind === 'class' ? r.target_id === t.missionId : t.kind === 'assignment' ? r.target_id === t.assignmentId : true)

// ── A student's row ────────────────────────────────────────────────────

export interface Mark {
  /** `waiting`: lined up or going just now. `sent` and `failed`: today, India time. */
  state: 'waiting' | 'sent' | 'failed'
  /** Why it did not go, in the server's plain words. */
  why: string | null
}

const NO_MARKS: ReadonlyMap<string, Mark> = new Map()

/**
 * Each student's latest reminder about this, by their id. One that still
 * waits counts whenever it was lined up; one that went or failed counts only
 * today (India time), because tomorrow the student can be reminded again.
 */
export function rowMarks(state: State, target: RemindTarget, now: number): ReadonlyMap<string, Mark> {
  if (!state) return NO_MARKS
  const today = indiaDayOf(now)
  const out = new Map<string, Mark>()
  // Newest first: the first one found for a student is where they stand.
  for (const r of state.recent) {
    if (!about(r, target) || out.has(r.member_id)) continue
    if (r.status === 'queued' || r.status === 'sending') out.set(r.member_id, { state: 'waiting', why: null })
    else if (indiaDayOf(r.at) === today) out.set(r.member_id, r.status === 'sent' ? { state: 'sent', why: null } : { state: 'failed', why: r.why })
  }
  return out
}

/** "On the way" while it waits, "Reminded today" once it went, "Did not go: <why>" when it failed. */
export function markWords(m: Mark): string {
  if (m.state === 'waiting') return 'On the way'
  if (m.state === 'sent') return 'Reminded today'
  const why = (m.why ?? '').trim().replace(/[.\s]+$/, '')
  return why ? `Did not go: ${why}` : 'Did not go'
}

/**
 * The students of a sheet a reminder can reach, as far as the page knows:
 * with a number, and not stopped. They are what the button counts; the
 * server has the last word, and the confirm says who else it leaves out.
 */
export function whoCanGet(rows: ReadonlyArray<{ id: string; phone: string | null }>, stopped: ReadonlySet<string> = new Set()): string[] {
  return rows.filter((r) => !!r.phone && !stopped.has(r.id)).map((r) => r.id)
}

/** The students who get no reminders (they said STOP, or an admin switched them off). */
export const stoppedIds = (members: ReadonlyArray<Pick<StMember, 'id' | 'no_reminders_at'>>): Set<string> =>
  new Set(members.filter((m) => !!m.no_reminders_at).map((m) => m.id))

// ── The counter ────────────────────────────────────────────────────────

export interface Counts {
  sent: number
  waiting: number
  failed: number
}

export function remindCounts(marks: ReadonlyMap<string, Mark>): Counts {
  const c: Counts = { sent: 0, waiting: 0, failed: 0 }
  for (const m of marks.values()) c[m.state] += 1
  return c
}

/** "3 sent · 2 on the way · 1 did not go"; '' before anything was lined up. */
export function counterWords(c: Counts): string {
  if (c.sent + c.waiting + c.failed === 0) return ''
  return [`${c.sent} sent`, c.waiting > 0 ? `${c.waiting} on the way` : null, c.failed > 0 ? `${c.failed} did not go` : null].filter(Boolean).join(' · ')
}

/** Said the moment Send is pressed, before the server has answered: pending, told apart from sent. */
export const linedUpWords = (n: number): string => `${n} lined up`

// ── Before a press ─────────────────────────────────────────────────────

export type Offer =
  /** The solid button, with how many it is for. */
  | { kind: 'send'; label: string; left: number }
  /** Nobody is left, nothing waits and nothing failed. */
  | { kind: 'done'; text: string }
  /** Nothing to offer: the counter says the rest. */
  | null

/**
 * What the block offers before a press. The number counts the students not
 * yet on the way or reminded today; one whose reminder did not go is not
 * counted either (the server does not try them again that day; their own
 * WhatsApp button is the way).
 */
export function remindOffer(memberIds: ReadonlyArray<string>, marks: ReadonlyMap<string, Mark>): Offer {
  const left = memberIds.filter((id) => !marks.has(id)).length
  // Before the first press there is nobody "not yet reminded" to tell apart: it is everyone.
  const who = left < memberIds.length ? `the ${left} not yet reminded` : left === 1 ? '1 student' : `all ${left}`
  if (left > 0) return { kind: 'send', label: `Send to ${who} from your number`, left }
  const c = remindCounts(marks)
  return c.sent > 0 && c.waiting === 0 && c.failed === 0 ? { kind: 'done', text: 'All reminded today' } : null
}

// ── The confirm, all from the dry run ──────────────────────────────────

/** "4:12 pm" today; "12:05 am tomorrow" when the last one leaves after midnight. */
function aboutWhen(iso: string, now: number): string {
  const days = istDayGap(iso, now)
  return `${istTime(iso)}${days === 1 ? ' tomorrow' : days > 1 ? ` on ${istDayLong(iso)}` : ''}`
}

/** "7 messages, one every 15-20 seconds; the last about 4:12 pm". */
export function messagesLine(dry: Pick<StRemindResponse, 'queued' | 'last_at'>, pause: StReminderState['pause'], now: number): string {
  const n = dry.queued
  if (n <= 0) return 'Nobody to send to'
  const last = dry.last_at ? aboutWhen(dry.last_at, now) : ''
  if (n === 1) return last ? `1 message, going about ${last}` : '1 message'
  const every = pause.min === pause.max ? String(pause.min) : `${pause.min}-${pause.max}`
  return `${n} messages, one every ${every} seconds${last ? `; the last about ${last}` : ''}`
}

const reasonOf = (raw: string) => raw.trim().replace(/[.\s]+$/, '') || 'No reason given'

/**
 * Who is left out and why, in one sentence, in the server's own words for
 * each reason: "6 left out: Cannot open the app yet (4) · No mobile number
 * (Dev Rao)". The biggest group first; a group of up to three is named, so
 * the admin knows whom to write to by hand, and a bigger one is counted.
 * Students already reminded today are not on the button's count, so they
 * are said only when they are the whole answer.
 */
export function leftOutLine(dry: Pick<StRemindResponse, 'queued' | 'already' | 'left_out'>): string | null {
  const total = dry.left_out.length
  if (!total) return dry.queued === 0 && dry.already > 0 ? 'Everyone here was already reminded today' : null
  const groups = new Map<string, { reason: string; names: string[] }>()
  for (const x of dry.left_out) {
    const reason = reasonOf(x.reason)
    const key = reason.toLowerCase()
    const g = groups.get(key) ?? { reason, names: [] }
    g.names.push(x.name.trim())
    groups.set(key, g)
  }
  const sorted = [...groups.values()].sort((a, b) => b.names.length - a.names.length)
  const who = (g: { names: string[] }) =>
    g.names.length <= 3 && g.names.every(Boolean) ? ` (${listWords(g.names)})` : sorted.length > 1 ? ` (${g.names.length})` : ''
  return `${total} left out: ${sorted.map((g) => `${g.reason}${who(g)}`).join(' · ')}`
}

// ── When it is drawn, and when Send is held back ───────────────────────

/** The studio's number is a Wasender one (linked or not just now): the switches are drawn and sent. */
export const maySwitch = (state: State): boolean => !!state && (state.available || state.why === 'not_sending')

/**
 * Is the block drawn? When reminders can be sent; and also when the phone is
 * unlinked or something still waits, so the counter and Stop the rest never
 * disappear while reminders are lined up.
 */
export const drawsRemind = (state: State): state is StReminderState => !!state && (state.available || state.why === 'not_sending' || state.today.waiting > 0)

/** Remind everyone on This week: when a class reminder can be sent, or one for this class still waits. */
export const offersRemindEveryone = (state: State, c: Counts): boolean => !!state && (state.available || state.why === 'not_sending' || c.waiting > 0)

/** "Not sending: <what Wasender said>": null while the number sends. */
export function notSendingWords(state: StReminderState): string | null {
  if (state.available) return null
  const said = (state.reason ?? '').trim().replace(/[.\s]+$/, '')
  if (state.why === 'not_sending') return `Not sending: ${said || 'your WhatsApp number is not linked just now'}`
  if (state.why === 'no_number') return 'Not sending: your WhatsApp number is not connected'
  if (state.why === 'plan') return 'Not sending: your plan has ended'
  return 'Not sending: reminders go from your own WhatsApp number only'
}

/** Is anything lined up or going? The page asks again every few seconds while it is, so the counter moves. */
export const anythingWaits = (state: State): boolean =>
  !!state && (state.today.waiting > 0 || state.recent.some((r) => r.status === 'queued' || r.status === 'sending'))

// ── Settings → Batch → WhatsApp reminders ──────────────────────────────

export const REMINDER_SWITCHES: { key: StReminderKind; label: string }[] = [
  { key: 'class', label: 'Before the live class' },
  { key: 'assignment', label: 'The day before an assignment is due' },
  { key: 'at_risk', label: 'After two missed classes' },
]

export const CONNECT_LINE = 'Reminders go from your studio’s own WhatsApp number.'
export const CONNECT_LABEL = 'Connect your WhatsApp number'

/**
 * What the group shows. `none`: an older server, Meta's official number or a
 * plan that has ended (nothing new, no "coming soon"). `connect`: no number
 * yet, so one line and the button to connect one. `switches`: the three.
 */
export function remindersGroup(state: State): 'none' | 'connect' | 'switches' {
  if (!state) return 'none'
  if (state.why === 'no_number') return 'connect'
  return maySwitch(state) ? 'switches' : 'none'
}

export interface SwitchLine {
  text: string
  /** Red only for a real problem: students who were not reminded, a number that is not sending. */
  tone: 'neutral' | 'red'
  /** The line is about the number itself: it carries the way to Settings → Messaging · WhatsApp. */
  toNumber?: true
}

/**
 * The line (two at most) under the three switches. Fixed while nothing went
 * today; once a switch is on and something went or waits, today's numbers;
 * at the day's limit, that nothing more goes; and how many were left out.
 * `today` is the whole studio's: the limit is the studio's.
 */
export function switchLines(state: StReminderState, saved: StReminderSwitches): SwitchLine[] {
  const t = state.today
  const on = saved.class || saved.assignment || saved.at_risk
  const lines: SwitchLine[] = []
  const stuck = notSendingWords(state)
  if (stuck) lines.push({ text: `${stuck}.`, tone: 'red', toNumber: true })
  else if (on && t.sent + t.waiting + t.did_not_go >= t.limit) lines.push({ text: `Today’s limit of ${t.limit} is reached. Nothing more goes today.`, tone: 'neutral' })
  else if (on && t.sent + t.waiting + t.did_not_go > 0) {
    const parts = [t.sent > 0 ? `${t.sent} sent` : null, t.waiting > 0 ? `${t.waiting} on the way` : null, t.did_not_go > 0 ? `${t.did_not_go} did not go` : null].filter(Boolean)
    lines.push({ text: `Today: ${parts.join(' · ')}.`, tone: 'neutral' })
  } else lines.push({ text: 'They go from your studio’s number, between 8 am and 9 pm.', tone: 'neutral' })
  if (t.left_out > 0) {
    lines.push({ text: `${t.left_out} ${t.left_out === 1 ? 'was' : 'were'} not reminded today: the day’s limit of ${t.limit} was reached.`, tone: 'red' })
  }
  return lines
}

// ── A student's drawer ─────────────────────────────────────────────────

/** "Stopped by the student on 26 Dec", when the student said STOP; nothing when an admin switched it. */
export const stoppedWords = (m: Pick<StMember, 'no_reminders_at' | 'no_reminders_by'>): string | null =>
  m.no_reminders_at && m.no_reminders_by === 'student' ? `Stopped by the student on ${istDay(m.no_reminders_at)}` : null

/** What the toast says after the switch. */
export const stoppedToast = (first: string, stopped: boolean): string =>
  stopped ? `${first} gets no WhatsApp reminders now.` : `${first} gets WhatsApp reminders again.`
