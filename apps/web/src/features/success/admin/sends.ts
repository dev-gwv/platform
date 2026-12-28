import { assignmentWords, atRiskReminderWords, isPlaceholderName, publicName } from '@ipc/domain'
import type { StMember, StOverview, StQueueItem, StReminderWords } from '@ipc/contracts'
import { hi, istDay, istDayLong, listWords, plural } from '../format'
import { asWords, isChanged } from './words-logic'

/**
 * Sent work, as the admin reads it (0344): who has not sent an assignment
 * (with the words of the nudge), when a send's photos go, and the mission
 * chips above To check. Pure, so the sentences are tested.
 */

// ── Who has not sent ───────────────────────────────────────────────────

export interface NotSentRow {
  id: string
  name: string
  phone: string | null
  paid: boolean
  /** `redo`: they sent, and were asked to send it again. */
  state: 'none' | 'redo'
}

/** Students of the batch with no send on this assignment, or one they were asked to send again; by name. */
export function notSent(
  members: ReadonlyArray<Pick<StMember, 'id' | 'name' | 'phone' | 'paid' | 'removed_at'>>,
  sends: ReadonlyArray<Pick<StQueueItem, 'assignment_id' | 'member_id' | 'status'>>,
  assignmentId: string,
): NotSentRow[] {
  const mine = new Map(sends.filter((s) => s.assignment_id === assignmentId).map((s) => [s.member_id, s.status]))
  return members
    .filter((m) => !m.removed_at)
    .filter((m) => !mine.has(m.id) || mine.get(m.id) === 'needs_redo')
    .map((m) => ({ id: m.id, name: m.name, phone: m.phone, paid: m.paid, state: mine.get(m.id) === 'needs_redo' ? ('redo' as const) : ('none' as const) }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** "6 have not sent · 1 asked to send again". */
export function notSentWords(rows: ReadonlyArray<NotSentRow>): string {
  const none = rows.filter((r) => r.state === 'none').length
  const redo = rows.length - none
  if (!rows.length) return 'Everyone has sent it'
  return [none ? `${none} ${none === 1 ? 'has' : 'have'} not sent` : null, redo ? `${redo} asked to send again` : null].filter(Boolean).join(' · ')
}

export interface NudgeAbout {
  /** "Mission 9 assignment", or a monthly assignment's own title in quotes. */
  what: string
  dueAt: string | null
  /** Where the student sends it: the batch's own link. */
  link: string
}

/** What an assignment is called in a message. */
export const aboutWhat = (missionNumber: number | null, title: string): string =>
  missionNumber !== null ? `Mission ${missionNumber}` : `“${title.trim()}”`

const dueBit = (dueAt: string | null, now: number): string =>
  !dueAt ? '' : new Date(dueAt).getTime() > now ? ` It is due ${istDayLong(dueAt)}.` : ` It was due ${istDayLong(dueAt)}, and you can still send it.`

/** One student's reminder, in the studio's voice. A student the list gave no name is greeted without one. */
export function nudgeWords(r: Pick<NotSentRow, 'name' | 'state'>, about: NudgeAbout, now = Date.now(), words: StReminderWords | null = null): string {
  // The studio changed what this message says (0352): its by-hand button says the same.
  if (isChanged(words, r.state === 'redo' ? 'redo' : 'assignment')) return assignmentWords(r.name, r.state, about, now, false, asWords(words))
  if (r.state === 'redo') {
    return `${hi(r.name)} please send ${about.what} again. The note on what to change is in your app: ${about.link}`
  }
  return `${hi(r.name)} ${about.what} is still to complete.${dueBit(about.dueAt, now)} Submit your work here: ${about.link}`
}

/**
 * One message for the batch's group, naming who is still to send (first name
 * and last initial). Students with no name yet are counted, not named: the
 * list's stand-in is nobody's name.
 */
export function groupWords(rows: ReadonlyArray<Pick<NotSentRow, 'name'>>, about: NudgeAbout, now = Date.now()): string {
  const named = rows.filter((r) => !isPlaceholderName(r.name.trim())).map((r) => publicName(r.name))
  const unnamed = rows.length - named.length
  const rest = unnamed === 0 ? [] : [named.length ? `${unnamed} more` : plural(unnamed, 'student')]
  return `${about.what}: still to complete by ${listWords([...named, ...rest])}.${dueBit(about.dueAt, now)} Submit your work here: ${about.link}`
}

/** The missions a student is said to have missed ("Missed missions 8 and 9"); none when the sentence names none. */
const missedNumbers = (reason: string): number[] => (reason.match(/\d+/g) ?? []).map(Number)

/**
 * A student who missed the last two live classes. The recordings are spoken
 * of only when one of those classes has one: a promise of recordings that
 * are not there sends the student looking for nothing.
 */
export function atRiskWords(
  r: StOverview['at_risk'][number],
  program: string,
  link: string,
  missions: ReadonlyArray<Pick<StOverview['missions'][number], 'number' | 'recording_url'>> = [],
  words: StReminderWords | null = null,
): string {
  const missed = missedNumbers(r.reason)
  const recorded = missions.filter((m) => missed.includes(m.number) && !!m.recording_url).length
  if (isChanged(words, 'at_risk')) return atRiskReminderWords(r.name, program, recorded, link, false, asWords(words))
  const app =
    recorded > 1 ? `The recordings are waiting in your app: ${link} .` : recorded === 1 ? `A recording is waiting in your app: ${link} .` : `Your app has what comes next: ${link} .`
  return `${hi(r.name)} we missed you at the last two live classes of ${program}. ${app} See you at the next live class!`
}

/** The address a student opens: the batch's own join link, or the plain one from an older server. */
export const studentLink = (origin: string, joinCode: string | null | undefined): string =>
  joinCode ? `${origin}/success?j=${joinCode}` : `${origin}/success`

// ── A send's photos and files ──────────────────────────────────────────

type Kept = Pick<StQueueItem, 'status' | 'decided_at' | 'submitted_at' | 'files' | 'files_removed'>

/**
 * When this send's photos and files will be removed (rule 6): N days after
 * it passes; a send still waiting keeps them until then, 30 days at most.
 * Null when nothing is stored, or the batch keeps files.
 */
export function photosGoAt(x: Kept, keepDays: number): string | null {
  if (keepDays <= 0 || x.files.length === 0 || x.files_removed) return null
  const day = 86_400_000
  if (x.status === 'passed' && x.decided_at) return new Date(new Date(x.decided_at).getTime() + keepDays * day).toISOString()
  const from = new Date(x.decided_at ?? x.submitted_at).getTime()
  return new Date(from + Math.max(keepDays, 30) * day).toISOString()
}

/** "Photos go on 14 Jan", in the last three days before they do; null otherwise. */
export function photosGoSoon(x: Kept, keepDays: number, now = Date.now()): string | null {
  const at = photosGoAt(x, keepDays)
  if (!at) return null
  const left = new Date(at).getTime() - now
  if (left > 3 * 86_400_000) return null
  return left <= 0 ? 'Photos go within the hour' : `Photos go on ${istDay(at)}`
}

/** "3 photos · removed on 29 Dec · result kept". */
export function removedWords(r: NonNullable<StQueueItem['files_removed']>): string {
  return `${plural(r.count, 'photo')} · removed on ${istDay(r.at)} · result kept`
}

/** "Check again with AI" is offered only for a send that waits (for a check or a redo) and still has its files. */
export const canRecheck = (x: Pick<StQueueItem, 'status' | 'files_removed'>): boolean =>
  (x.status === 'needs_review' || x.status === 'needs_redo') && !x.files_removed

/**
 * What the server keeps in the AI's note for a send the AI did not check. It
 * is written for the student ("Your coach will check this one."), and the
 * person reading To check is that coach.
 */
const FOR_THE_STUDENT = 'Your coach will check this one.'

/** The AI's note as the coach should read it: a sentence meant for the student is left out. */
export const coachSummary = (aiSummary: string | null | undefined): string | null =>
  aiSummary && aiSummary.trim() !== FOR_THE_STUDENT ? aiSummary : null

type Checked = Pick<StQueueItem, 'status' | 'ai_score' | 'ai_error' | 'ai_checked_at' | 'reviewed_at'>

/**
 * Whose a send's score is. There is one score on a send, and a coach's Pass
 * writes the one they picked over the AI's. So it is the coach's when the AI
 * gave none (it never looked, or left the send to the coach with a reason),
 * and once a person has passed the send (their pick, or the AI's they let
 * stand); otherwise the AI's.
 */
export function scoreBy(x: Checked): 'ai' | 'coach' | null {
  if (x.ai_score === null) return null
  if (x.ai_error || !x.ai_checked_at) return 'coach'
  return x.status === 'passed' && x.reviewed_at ? 'coach' : 'ai'
}

/**
 * Why the AI left a send to the coach ("…so this one waits for you"). The
 * server keeps the sentence after the coach has decided; it is true only
 * while the send still waits.
 */
export const waitingNote = (x: Pick<StQueueItem, 'status' | 'ai_error'>): string | null => (x.status === 'needs_review' ? x.ai_error : null)

/** "Asha decided on 22 Dec · 8/10: “Fix the white balance”"; null while nobody has decided. */
export function decidedWords(x: Checked & Pick<StQueueItem, 'reviewed_by_name' | 'review_note'>): string | null {
  if (!x.reviewed_at) return null
  const score = scoreBy(x) === 'coach' ? ` · ${x.ai_score}/10` : ''
  return `${x.reviewed_by_name ?? 'A coach'} decided on ${istDay(x.reviewed_at)}${score}${x.review_note ? `: “${x.review_note}”` : ''}`
}

// ── The chips above To check ───────────────────────────────────────────

/**
 * A mission as the address holds it: "m9". A bare number would come back from
 * the router wrapped in quotes, and the chip would never match it.
 */
export const chipOf = (missionNumber: number): string => `m${missionNumber}`

/** What the queue is asked for by a chip: '9', 'monthly', or '' for all of them. */
export const missionOfChip = (value: string): string => (value === 'monthly' ? 'monthly' : /^m\d{1,3}$/.test(value) ? value.slice(1) : '')

export interface QueueChip {
  /** '' = all, "m9" = a mission, or 'monthly'. */
  value: string
  label: string
  count: number
}

/**
 * A chip only for a mission that has something waiting (or, on "Every
 * send", anything sent), plus Monthly; none at all when there is one or no
 * place to pick from.
 */
export function queueChips(o: Pick<StOverview, 'missions' | 'monthly'>, which: 'to_check' | 'all'): QueueChip[] {
  const n = (w: { to_check: number; submitted: number }) => (which === 'to_check' ? w.to_check : w.submitted)
  const chips: QueueChip[] = o.missions
    .filter((m) => m.work && n(m.work) > 0)
    .sort((a, b) => a.number - b.number)
    .map((m) => ({ value: chipOf(m.number), label: `Mission ${m.number}`, count: n(m.work!) }))
  const monthly = o.monthly.reduce((sum, a) => sum + n(a), 0)
  if (monthly > 0) chips.push({ value: 'monthly', label: 'Monthly', count: monthly })
  if (chips.length < 2) return []
  return [{ value: '', label: 'All', count: chips.reduce((sum, c) => sum + c.count, 0) }, ...chips]
}
