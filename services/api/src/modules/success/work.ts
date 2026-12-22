import type { TransactionSql } from 'postgres'
import { assignmentDueAt, isPast } from '@ipc/domain'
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
  /** When it was made: an assignment made after its live's own deadline is due from here (0343). */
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
  /** When it was passed or sent back (0343, kept by a trigger): the files' clock starts here. */
  decided_at: string | null
  /** What was sent, as sent: still known once the files are removed. */
  files_meta: { name: string; mime: string; size: number }[]
  files_removed: number
  files_removed_at: string | null
}

export const ASSIGNMENT_COLUMNS = (sql: TransactionSql) => sql`
  id, batch_id, mission_id, kind, title, instructions, photos_min, photos_max, link_rule, text_rule, criteria,
  opens_at, due_at, how_to_url, help_email, created_at`

export const SUBMISSION_COLUMNS = (sql: TransactionSql) => sql`
  s.id, s.assignment_id, s.member_id, s.files::text[] as files, s.links, s.note, s.submitted_at, s.first_submitted_at,
  s.on_time, s.attempts, s.status, s.link_checks, s.ai_score, s.ai_checks, s.ai_summary, s.ai_checked_at, s.ai_error,
  s.reviewed_by, split_part(trim(u.name), ' ', 1) as reviewed_by_name, s.reviewed_at, s.review_note,
  s.decided_at, s.files_meta, s.files_removed, s.files_removed_at`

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
  return {
    id: s.id,
    status: s.status,
    files: filesOf(d, s),
    links: s.links,
    note: s.note,
    submitted_at: s.submitted_at,
    first_submitted_at: s.first_submitted_at,
    on_time: s.on_time,
    attempts: s.attempts,
    link_checks: s.link_checks ?? [],
    ai_score: s.ai_score,
    ai_checks: s.ai_checks ?? [],
    ai_summary: s.ai_summary,
    ai_checked_at: s.ai_checked_at,
    reviewed_by_name: s.reviewed_at ? s.reviewed_by_name || 'your mentor' : null,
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

/** The admin's queue: waiting for a mentor first, then the newest. */
export function queueOf(d: BatchData, which: 'to_check' | 'all'): StQueueItem[] {
  const names = new Map(d.members.map((m) => [m.id, m.name]))
  const byId = new Map(d.assignments.map((a) => [a.id, a]))
  return d.submissions
    .filter((s) => (which === 'all' ? true : s.status === 'needs_review'))
    .filter((s) => names.has(s.member_id) && byId.has(s.assignment_id))
    .sort(
      (a, b) =>
        Number(b.status === 'needs_review') - Number(a.status === 'needs_review') ||
        b.submitted_at.localeCompare(a.submitted_at),
    )
    .map((s) => {
      const a = byId.get(s.assignment_id)!
      return {
        ...submissionOut(d, s),
        ai_error: s.ai_error,
        assignment_id: a.id,
        assignment_title: a.title,
        kind: a.kind,
        mission_number: missionNumber(d, a),
        criteria: a.criteria,
        due_at: dueOf(d, a),
        member_id: s.member_id,
        member_name: names.get(s.member_id)!,
      }
    })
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
