import { publicName } from '@ipc/domain'
import type { StMember, StOverview, StQueueItem } from '@ipc/contracts'
import { istDay, istDayLong, listWords, plural } from '../format'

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
  missionNumber !== null ? `Mission ${missionNumber} assignment` : `“${title.trim()}”`

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name

const dueBit = (dueAt: string | null, now: number): string =>
  !dueAt ? '' : new Date(dueAt).getTime() > now ? ` It is due ${istDayLong(dueAt)}.` : ` It was due ${istDayLong(dueAt)}, and you can still send it.`

/** One student's reminder, in the studio's voice. */
export function nudgeWords(r: Pick<NotSentRow, 'name' | 'state'>, about: NudgeAbout, now = Date.now()): string {
  if (r.state === 'redo') {
    return `Hi ${firstName(r.name)}, please send your ${about.what} again. The note on what to change is in your app: ${about.link}`
  }
  return `Hi ${firstName(r.name)}, your ${about.what} is still to send.${dueBit(about.dueAt, now)} Send it here: ${about.link}`
}

/** One message for the batch's group, naming who is still to send (first name and last initial). */
export function groupWords(rows: ReadonlyArray<Pick<NotSentRow, 'name'>>, about: NudgeAbout, now = Date.now()): string {
  const names = listWords(rows.map((r) => publicName(r.name)))
  return `${about.what}: still to send from ${names}.${dueBit(about.dueAt, now)} Send it here: ${about.link}`
}

/** A student who missed the last two live classes. */
export function atRiskWords(r: StOverview['at_risk'][number], program: string, link: string): string {
  return `Hi ${firstName(r.name)}, we missed you at the last two live classes of ${program}. The recordings are waiting in your app: ${link} . See you at the next live class!`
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
