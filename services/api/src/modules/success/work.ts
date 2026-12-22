import type { TransactionSql } from 'postgres'
import { assignmentDueAt, isOnTime, isPast } from '@ipc/domain'
import type {
  StAssignment,
  StLinkCheck,
  StQueueItem,
  StStudentAssignment,
  StStudentSubmission,
} from '@ipc/contracts'
import type { BatchData } from './shared'

/**
 * Assignments and sends (0326), read with the rest of a batch. A send is one
 * row per student per assignment, holding its latest version. Files are rows
 * of the app's own `files` table; only their names and types are read here.
 */

export interface AssignmentRow {
  id: string
  batch_id: string
  mission_id: string | null
  kind: 'weekly' | 'monthly'
  title: string
  instructions: string
  photos_min: number
  photos_max: number
  link_rule: 'none' | 'optional' | 'required'
  text_rule: 'none' | 'optional' | 'required'
  criteria: string[]
  opens_at: string | null
  due_at: string | null
  how_to_url: string | null
  help_email: string | null
  /** When it was made: an assignment made after its live's own deadline is due from here (0344). */
  created_at: string
}

export interface SubmissionRow {
  id: string
  assignment_id: string
  member_id: string
  files: string[]
  links: string[]
  note: string | null
  submitted_at: string
  first_submitted_at: string
  on_time: boolean
  attempts: number
  status: StStudentSubmission['status']
  link_checks: StLinkCheck[]
  ai_score: number | null
  ai_checks: { criterion: string; ok: boolean; note: string }[]
  ai_summary: string | null
  ai_checked_at: string | null
  ai_error: string | null
  reviewed_by: string | null
  reviewed_by_name: string | null
  reviewed_at: string | null
  review_note: string | null
  /** When it was passed or sent back (0344, kept by a trigger): the files' clock starts here. */
  decided_at: string | null
  /** What was sent, as sent: still known once the files are removed. */
  files_meta: { name: string; mime: string; size: number }[]
  files_removed: number
  files_removed_at: string | null
  /** The phone's id for the press of Send that made this version (0344): the same press again is the same send. */
  last_send_id: string | null
}

export const ASSIGNMENT_COLUMNS = (sql: TransactionSql) => sql`
  id, batch_id, mission_id, kind, title, instructions, photos_min, photos_max, link_rule, text_rule, criteria,
  opens_at, due_at, how_to_url, help_email, created_at`

export const SUBMISSION_COLUMNS = (sql: TransactionSql) => sql`
  s.id, s.assignment_id, s.member_id, s.files::text[] as files, s.links, s.note, s.submitted_at, s.first_submitted_at,
  s.on_time, s.attempts, s.status, s.link_checks, s.ai_score, s.ai_checks, s.ai_summary, s.ai_checked_at, s.ai_error,
  s.reviewed_by, split_part(trim(u.name), ' ', 1) as reviewed_by_name, s.reviewed_at, s.review_note,
  s.decided_at, s.files_meta, s.files_removed, s.files_removed_at, s.last_send_id`

export async function loadWork(
  sql: TransactionSql,
  batchId: string,
): Promise<Pick<BatchData, 'assignments' | 'submissions' | 'files'>> {
  const assignments = await sql<AssignmentRow[]>`
    select ${ASSIGNMENT_COLUMNS(sql)} from st_assignments where batch_id = ${batchId}
     order by kind = 'monthly', created_at`
  const submissions = await sql<SubmissionRow[]>`
    select ${SUBMISSION_COLUMNS(sql)}
      from st_submissions s join st_assignments a on a.id = s.assignment_id
      left join users u on u.user_id = s.reviewed_by
     where a.batch_id = ${batchId}`
  const ids = [...new Set(submissions.flatMap((x) => x.files))]
  const rows = ids.length
    ? await sql<
        { id: string; name: string; mime: string }[]
      >`select id, name, mime from files where id = any(${ids}::uuid[])`
    : []
  return {
    assignments,
    submissions,
    files: new Map(rows.map((r) => [r.id, { name: r.name, mime: r.mime }])),
  }
}

/**
 * The deadline in force for an assignment. `joinedAt`: for one student -- it
 * is never earlier than the day they joined plus the batch's deadline days.
 */
export function dueOf(
  d: Pick<BatchData, 'missions' | 'settings'>,
  a: AssignmentRow,
  joinedAt: string | null = null,
): string | null {
  const live = a.mission_id
    ? (d.missions.find((m) => m.id === a.mission_id)?.live_at ?? null)
    : null
  return assignmentDueAt(a, live, d.settings.deadline_days, joinedAt)
}

/**
 * Was a send on time? As it was judged at the first send, or by the deadline
 * in force today: a deadline made longer rescues an earlier late send, and
 * one made shorter never takes points back.
 */
export function onTimeOf(
  d: Pick<BatchData, 'missions' | 'settings'>,
  a: AssignmentRow,
  s: Pick<SubmissionRow, 'on_time' | 'first_submitted_at'>,
  joinedAt: string | null = null,
): boolean {
  return s.on_time || isOnTime(s.first_submitted_at, dueOf(d, a, joinedAt))
}

/** Sent, passed and waiting-for-a-mentor counts for one assignment. */
export function workCounts(
  d: BatchData,
  assignmentId: string,
): { submitted: number; passed: number; to_check: number } {
  const here = new Set(d.members.filter((m) => !m.archived_at).map((m) => m.id))
  const subs = d.submissions.filter((x) => x.assignment_id === assignmentId && here.has(x.member_id))
  return {
    submitted: subs.length,
    passed: subs.filter((x) => x.status === 'passed').length,
    to_check: subs.filter((x) => x.status === 'needs_review').length,
  }
}

const missionNumber = (d: BatchData, a: AssignmentRow) =>
  a.mission_id ? (d.missions.find((m) => m.id === a.mission_id)?.number ?? null) : null

export function assignmentOut(d: BatchData, a: AssignmentRow): StAssignment {
  const { created_at: _made, ...rest } = a
  return {
    ...rest,
    mission_number: missionNumber(d, a),
    due_at: dueOf(d, a),
    due_custom: !!a.due_at && a.kind === 'weekly',
    help_email: a.help_email,
    ...workCounts(d, a.id),
  }
}

function filesOf(d: BatchData, s: SubmissionRow) {
  // Only files that are really there: a removed one is told by `files_removed`, never drawn as a broken tile.
  return s.files
    .filter((id) => d.files.has(id))
    .map((id) => ({ id, name: d.files.get(id)!.name, mime: d.files.get(id)!.mime }))
}

export function submissionOut(d: BatchData, s: SubmissionRow): StStudentSubmission {
  const a = d.assignments.find((x) => x.id === s.assignment_id)
  const joinedAt = d.members.find((m) => m.id === s.member_id)?.created_at ?? null
  return {
    id: s.id,
    status: s.status,
    files: filesOf(d, s),
    links: s.links,
    note: s.note,
    submitted_at: s.submitted_at,
    first_submitted_at: s.first_submitted_at,
    on_time: a ? onTimeOf(d, a, s, joinedAt) : s.on_time,
    attempts: s.attempts,
    link_checks: s.link_checks ?? [],
    ai_score: s.ai_score,
    ai_checks: s.ai_checks ?? [],
    ai_summary: s.ai_summary,
    ai_checked_at: s.ai_checked_at,
    reviewed_by_name: s.reviewed_at ? s.reviewed_by_name || 'your coach' : null,
    reviewed_at: s.reviewed_at,
    review_note: s.review_note,
    decided_at: s.decided_at,
    files_removed: s.files_removed_at ? { count: s.files_removed, at: s.files_removed_at } : null,
  }
}

/** Is it open for sends yet? Its own opening time; else a weekly one opens once its live has run. */
export function isOpen(d: BatchData, a: AssignmentRow, now: number): boolean {
  if (a.opens_at) return new Date(a.opens_at).getTime() <= now
  if (a.kind === 'monthly' || !a.mission_id) return true
  const m = d.missions.find((x) => x.id === a.mission_id)
  return !!m && isPast(m, now)
}

/** A student's own assignments and their own sends -- nobody else's. */
export function studentAssignments(
  d: BatchData,
  memberId: string,
  now: number,
): StStudentAssignment[] {
  const mine = new Map(
    d.submissions.filter((x) => x.member_id === memberId).map((x) => [x.assignment_id, x]),
  )
  const joinedAt = d.members.find((m) => m.id === memberId)?.created_at ?? null
  return d.assignments.map((a) => {
    const sub = mine.get(a.id)
    return {
      id: a.id,
      kind: a.kind,
      mission_number: missionNumber(d, a),
      title: a.title,
      instructions: a.instructions,
      photos_min: a.photos_min,
      photos_max: a.photos_max,
      link_rule: a.link_rule,
      text_rule: a.text_rule,
      criteria: a.criteria,
      opens_at: a.opens_at,
      due_at: dueOf(d, a, joinedAt),
      how_to_url: a.how_to_url,
      help_email: a.help_email ?? d.settings.help_email,
      open: isOpen(d, a, now),
      submission: sub ? submissionOut(d, sub) : null,
    }
  })
}

const queueItem = (d: BatchData, s: SubmissionRow, a: AssignmentRow, memberName: string): StQueueItem => ({
  ...submissionOut(d, s),
  ai_error: s.ai_error,
  assignment_id: a.id,
  assignment_title: a.title,
  kind: a.kind,
  mission_number: missionNumber(d, a),
  criteria: a.criteria,
  due_at: dueOf(d, a),
  member_id: s.member_id,
  member_name: memberName,
})

/** The sends of students still in the batch, each with its assignment. A removed student's send is in no queue and no count. */
function sendsOf(d: BatchData): { s: SubmissionRow; a: AssignmentRow; name: string }[] {
  const names = new Map(d.members.filter((m) => !m.archived_at).map((m) => [m.id, m.name]))
  const byId = new Map(d.assignments.map((a) => [a.id, a]))
  return d.submissions.flatMap((s) => {
    const a = byId.get(s.assignment_id)
    const name = names.get(s.member_id)
    return a && name !== undefined ? [{ s, a, name }] : []
  })
}

const sentMs = (iso: string) => new Date(iso).getTime()
/** Newest first, to the microsecond (the database's own text), whatever the locale. */
const newestFirst = (a: string, b: string) => sentMs(b) - sentMs(a) || (a < b ? 1 : a > b ? -1 : 0)

/** The admin's queue: waiting for a mentor first, then the newest. */
export function queueOf(d: BatchData, which: 'to_check' | 'all'): StQueueItem[] {
  return sendsOf(d)
    .filter(({ s }) => (which === 'all' ? true : s.status === 'needs_review'))
    .sort(
      (x, y) =>
        Number(y.s.status === 'needs_review') - Number(x.s.status === 'needs_review') ||
        newestFirst(x.s.submitted_at, y.s.submitted_at),
    )
    .map(({ s, a, name }) => queueItem(d, s, a, name))
}

export interface QueueAsk {
  which: 'to_check' | 'all'
  /** Only one mission's sends (its number), or only the monthly ones. */
  mission?: number | 'monthly' | null
  /** How many to answer: 1 to 100. */
  limit: number
  /** Only sends older than this one's `submitted_at` (the last one already on screen). */
  before?: string | null
}

/**
 * The queue a page at a time (0344): the newest first, about `limit` of them,
 * and whether there are older ones. "Every send" of a hundred students and
 * twelve missions used to arrive -- and draw every photo -- at once. The next
 * page is asked for by the time of the last send shown, so a page never ends
 * between two sends of the very same instant (it takes both): none is shown
 * twice and none is lost.
 */
export function queuePage(d: BatchData, ask: QueueAsk): { items: StQueueItem[]; more: boolean } {
  const limit = Math.min(100, Math.max(1, Math.round(ask.limit) || 30))
  const before = ask.before && Number.isFinite(sentMs(ask.before)) ? ask.before : null
  const rows = sendsOf(d)
    .filter(({ s }) => ask.which === 'all' || s.status === 'needs_review')
    .filter(({ a }) =>
      ask.mission === 'monthly' ? a.kind === 'monthly' : typeof ask.mission === 'number' ? missionNumber(d, a) === ask.mission : true,
    )
    .filter(({ s }) => !before || newestFirst(before, s.submitted_at) < 0)
    .sort((x, y) => newestFirst(x.s.submitted_at, y.s.submitted_at))
  let take = Math.min(limit, rows.length)
  while (take > 0 && take < rows.length && rows[take]!.s.submitted_at === rows[take - 1]!.s.submitted_at) take++
  return { items: rows.slice(0, take).map(({ s, a, name }) => queueItem(d, s, a, name)), more: rows.length > take }
}

/** `?mission=9` or `?mission=monthly`, as the queue reads it; anything else is no filter. */
export function missionFilter(raw: string | undefined): number | 'monthly' | null {
  if (!raw) return null
  if (raw === 'monthly') return 'monthly'
  return /^\d{1,3}$/.test(raw) ? Number(raw) : null
}

/**
 * Part 3's seam (WhatsApp reminders): who has not sent an assignment, or was
 * asked to redo it, with their phone and first name. Server-only -- never
 * sent to a student, and not on any route yet.
 */
export async function pendingForAssignment(
  sql: TransactionSql,
  assignmentId: string,
): Promise<
  {
    member_id: string
    first_name: string
    phone: string | null
    state: 'not_sent' | 'needs_redo'
  }[]
> {
  return sql`select member_id, first_name, phone, state from st_assignment_pending(${assignmentId})`
}
