import { DEFAULT_SUCCESS_SETTINGS } from '@ipc/domain'
import type { BatchData } from './shared'

/** Test data for the Success Tracker's tests: no database, no network. */
export const NOW = new Date('2026-12-15T12:00:00+05:30').getTime()
export const live = (n: number) =>
  new Date(Date.UTC(2026, 9, 24, 5, 30) + (n - 1) * 7 * 86400000).toISOString()

/** Batch 7: 12 missions, 8 run; three students and one stranger from another batch. */
export function batch(): BatchData {
  const missions = Array.from({ length: 12 }, (_, i) => ({
    id: `m${i + 1}`,
    batch_id: 'b7',
    number: i + 1,
    title: `Mission ${i + 1}`,
    live_at: live(i + 1),
    duration_min: 120,
    zoom_meeting_id: null,
    join_url: 'https://zoom.us/j/81234567890',
    recording_url: i < 8 ? `https://youtu.be/rec${i + 1}` : null,
    how_to_url: null,
    how_to_hi_url: null,
    attendance_source: null,
    zoom_synced_at: null,
    zoom_sync_error: null,
    // Missions 1-8 have run and their attendance is in.
    recorded: i < 8,
  }))
  const member = (id: string, name: string, phone: string, email: string) => ({
    id,
    name,
    phone_norm: phone,
    email,
    source: 'sheet' as const,
    paid: true,
    zoom_aliases: [],
    linked_at: null,
    last_seen_at: null,
    // On the list before the first live.
    created_at: '2026-10-01T00:00:00.000Z',
    archived_at: null,
  })
  const members = [
    member('priya', 'Priya Shah', '9876543210', 'priya@mail.test'),
    member('rohan', 'Rohan Kumar Verma', '9811122233', 'rohan@mail.test'),
    member('sneha', 'Sneha Kapoor', '9000000001', 'sneha@mail.test'),
  ]
  const row = (m: number, who: string | null, minutes: number, stayed: boolean) => ({
    id: `${m}-${who}`,
    mission_id: `m${m}`,
    member_id: who,
    zoom_name: who ?? 'Galaxy S21',
    zoom_email: null,
    joined_at: live(m),
    left_at: new Date(new Date(live(m)).getTime() + minutes * 60000).toISOString(),
    minutes,
    stayed_to_end: stayed,
    matched_by: who ? ('phone' as const) : null,
    by_hand: false,
  })
  const attendance = [
    ...[1, 2, 3, 4, 5, 6, 7, 8].map((m) => row(m, 'sneha', 120, true)),
    ...[1, 2, 3, 4, 5, 6].map((m) => row(m, 'priya', m === 3 ? 60 : 118, m !== 3)),
    row(1, 'rohan', 100, false),
    row(8, null, 30, false),
  ]
  return {
    batch: {
      id: 'b7',
      company_id: 'c',
      program_id: 'p',
      program_name: 'Wedding Photography Mastery',
      app_title: 'IPC Success Tracker',
      name: 'Batch 7',
      starts_on: '2026-10-24',
      mission_count: 12,
      status: 'active',
      settings: {},
      paid_sheet_url: null,
      paid_sheet_map: null,
      paid_synced_at: null,
      paid_sync_error: null,
      open_signin: true,
      zoom_ignore: ['ipc host'],
      members: 3,
      zoom_meeting_id: null,
      join_url: null,
      join_code: 'JOINCODE',
      ingest_key: 'k'.repeat(32),
      ingest_last_at: null,
      ingest_count: 0,
      ingest_last_error: null,
      ingest_last_error_at: null,
      bare_join: true,
      certificate: {},
      reminders: {},
      reminder_words: {},
    },
    settings: DEFAULT_SUCCESS_SETTINGS,
    missions,
    members,
    attendance,
    assignments: [],
    submissions: [],
    files: new Map(),
    certificates: [],
  }
}

// ── Assignments, sends and certificates (0326, 0344) ───────────────────

type Assignment = BatchData['assignments'][number]
type Submission = BatchData['submissions'][number]
type Certificate = BatchData['certificates'][number]

/** An assignment: weekly on `mission` (its id), or monthly when that is null. Made before the course began. */
export function assignmentRow(id: string, mission: string | null, extra: Partial<Assignment> = {}): Assignment {
  return {
    id,
    batch_id: 'b7',
    mission_id: mission,
    kind: mission ? 'weekly' : 'monthly',
    title: `Assignment ${id}`,
    instructions: 'Post 3 one-flash portraits',
    photos_min: 2,
    photos_max: 5,
    link_rule: 'optional',
    text_rule: 'optional',
    criteria: ['3 portraits, all indoors', 'Video link opens'],
    opens_at: null,
    due_at: null,
    how_to_url: null,
    help_email: null,
    created_at: '2026-10-01T00:00:00.000Z',
    ...extra,
  }
}

/** One student's send of one assignment, as the database holds it. */
export function submissionRow(
  id: string,
  assignment: string,
  member: string,
  status: Submission['status'],
  extra: Partial<Submission> = {},
): Submission {
  return {
    id,
    assignment_id: assignment,
    member_id: member,
    files: [`f0000000-0000-4000-8000-${id.slice(-12).padStart(12, '0')}`],
    links: ['https://youtu.be/AbCdEf12345'],
    note: null,
    submitted_at: '2026-12-07T14:44:00.000Z',
    first_submitted_at: '2026-12-07T14:44:00.000Z',
    on_time: true,
    attempts: 1,
    status,
    link_checks: [],
    ai_score: status === 'passed' ? 8 : null,
    ai_checks: [],
    ai_summary: null,
    ai_checked_at: null,
    ai_error: null,
    reviewed_by: null,
    reviewed_by_name: null,
    reviewed_at: null,
    review_note: null,
    decided_at: null,
    files_meta: [{ name: 'photo-1.jpg', mime: 'image/jpeg', size: 1000 }],
    files_removed: 0,
    files_removed_at: null,
    last_send_id: null,
    ...extra,
  }
}

/** A certificate a student holds. */
export function certificateOf(member: string, extra: Partial<Certificate> = {}): Certificate {
  return {
    id: `cert-${member}`,
    member_id: member,
    number: 'WPM-0042',
    code: 'ABCDEFGH23',
    name: 'Priya Shah',
    program_name: 'Wedding Photography Mastery',
    batch_name: 'Batch 7',
    issued_at: '2026-12-10T10:00:00.000Z',
    issued_by: null,
    name_fixes: 0,
    name_before: null,
    revoked_at: null,
    ...extra,
  }
}

/**
 * A short course that has run: three missions, all over and recorded, an
 * assignment on each, the certificate's design saved. Priya and Sneha are on
 * the paid list; Rohan is not. Nobody has sent anything yet.
 */
export function course(): BatchData {
  const d = batch()
  d.batch = { ...d.batch, mission_count: 3, certificate: { look: 'classic' } }
  d.missions = d.missions.slice(0, 3)
  d.attendance = d.attendance.filter((a) => ['m1', 'm2', 'm3'].includes(a.mission_id))
  d.members = d.members.map((m) => (m.id === 'rohan' ? { ...m, paid: false } : m))
  d.assignments = [assignmentRow('a1', 'm1'), assignmentRow('a2', 'm2'), assignmentRow('a3', 'm3')]
  return d
}

/** Every assignment of the batch sent by this student, each in the given state. */
export function sendAll(d: BatchData, member: string, status: Submission['status'] = 'needs_review'): void {
  for (const a of d.assignments) d.submissions.push(submissionRow(`${member}-${a.id}`, a.id, member, status))
}
