import { describe, expect, it } from 'vitest'
import { stBatchDryRun, stSettings, DEFAULT_ST_CERTIFICATE } from '@ipc/contracts'
import { DEFAULT_SUCCESS_SETTINGS } from '@ipc/domain'
import { batch, live, NOW } from './fixture'
import type { BatchData } from './shared'
import type { AssignmentRow, SubmissionRow } from './work'
import { dryRun, meetingIdToStore, wouldRemove, withChange } from './batch-change'
import { removedOut } from './routes-members'

const DAY = 86_400_000
const ago = (days: number) => new Date(NOW - days * DAY).toISOString()

const assignment = (id: string, mission: string): AssignmentRow => ({
  id,
  batch_id: 'b7',
  mission_id: mission,
  kind: 'weekly',
  title: `${mission} assignment`,
  instructions: '',
  photos_min: 0,
  photos_max: 10,
  link_rule: 'optional',
  text_rule: 'optional',
  criteria: [],
  opens_at: null,
  due_at: null,
  how_to_url: null,
  help_email: null,
  created_at: '2026-10-01T00:00:00.000Z',
})

const send = (id: string, assignmentId: string, member: string, status: SubmissionRow['status'], extra: Partial<SubmissionRow> = {}): SubmissionRow => ({
  id,
  assignment_id: assignmentId,
  member_id: member,
  files: [],
  links: [],
  note: 'done',
  submitted_at: ago(40),
  first_submitted_at: ago(40),
  on_time: true,
  attempts: 1,
  status,
  link_checks: [],
  ai_score: null,
  ai_checks: [],
  ai_summary: null,
  ai_checked_at: null,
  ai_error: null,
  reviewed_by: null,
  reviewed_by_name: null,
  reviewed_at: null,
  review_note: null,
  decided_at: status === 'passed' || status === 'needs_redo' ? ago(40) : null,
  files_meta: [],
  files_removed: 0,
  files_removed_at: null,
  last_send_id: null,
  ...extra,
})

/** Batch 7, finished: two assignments; Sneha and Priya have sent both, Rohan one. The certificate has been saved. */
function finished(): BatchData {
  const d = batch()
  d.batch.status = 'finished'
  d.batch.certificate = { ...DEFAULT_ST_CERTIFICATE }
  d.assignments = [assignment('a1', 'm1'), assignment('a2', 'm2')]
  d.submissions = [
    send('s1', 'a1', 'sneha', 'passed'),
    send('s2', 'a2', 'sneha', 'passed'),
    send('s3', 'a1', 'priya', 'passed'),
    send('s4', 'a2', 'priya', 'needs_review'),
    send('s5', 'a1', 'rohan', 'passed'),
  ]
  return d
}
const settings = (over: Partial<Record<string, unknown>> = {}, graduation: Partial<Record<string, unknown>> = {}) =>
  stSettings.parse({ ...DEFAULT_SUCCESS_SETTINGS, ...over, graduation: { ...DEFAULT_SUCCESS_SETTINGS.graduation, ...graduation } })

describe('what a settings save would set off', () => {
  it('counts the certificates the new rule gives at once, without changing anything', () => {
    const d = finished()
    // As it stands: every assignment sent -> Sneha and Priya.
    expect(dryRun(d, {}, NOW).would_issue).toBe(2)
    // "Passed" instead of "sent": Priya's second is still waiting for a check.
    expect(dryRun(d, { settings: settings({}, { work: 'passed' }) }, NOW).would_issue).toBe(1)
    // May miss one: Rohan too.
    expect(dryRun(d, { settings: settings({}, { may_miss: 1 }) }, NOW).would_issue).toBe(3)
    // Given by hand only: nobody by the rule.
    expect(dryRun(d, { settings: settings({}, { auto_issue: false }) }, NOW).would_issue).toBe(0)
    expect(stBatchDryRun.parse(dryRun(d, {}, NOW))).toEqual({ would_issue: 2, would_remove: { sends: 0, bytes: 0 } })
    expect(d.batch.settings).toEqual({})
  })

  it('gives nothing while the course runs or the certificate has never been saved; saving either can give them', () => {
    const running = finished()
    running.batch.status = 'active'
    expect(dryRun(running, {}, NOW).would_issue).toBe(0)
    // Marking the batch finished ends the course.
    expect(dryRun(running, { status: 'finished' }, NOW).would_issue).toBe(2)
    const noDesign = finished()
    noDesign.batch.certificate = {}
    expect(dryRun(noDesign, {}, NOW).would_issue).toBe(0)
    expect(dryRun(noDesign, { certificate: { ...DEFAULT_ST_CERTIFICATE } }, NOW).would_issue).toBe(2)
    // Someone who holds a certificate already is not counted again.
    const given = finished()
    given.certificates = [{ id: 'c1', member_id: 'sneha', number: 'WPM-0001', code: 'ABCDEFGHJK', name: 'Sneha Kapoor', program_name: 'p', batch_name: 'b', issued_at: ago(1), issued_by: null, name_fixes: 0, name_before: null, revoked_at: null }]
    expect(dryRun(given, {}, NOW).would_issue).toBe(1)
    expect(withChange(running, { mission_count: 3 }).batch.mission_count).toBe(3)
  })

  it('counts the sends whose files a shorter keep would remove at the next tick', () => {
    const files = (n: number, size: number) => ({ files: Array.from({ length: n }, (_, i) => `f${i}`), files_meta: Array.from({ length: n }, (_, i) => ({ name: `p${i}.jpg`, mime: 'image/jpeg', size })) })
    const subs = [
      send('p10', 'a1', 'sneha', 'passed', { ...files(2, 1000), decided_at: ago(10) }),
      send('p5', 'a2', 'sneha', 'passed', { ...files(1, 500), decided_at: ago(5) }),
      // Waiting for a check, or sent back: kept until that happens, 30 days at most.
      send('w10', 'a1', 'priya', 'needs_review', { ...files(3, 100), submitted_at: ago(10) }),
      send('w31', 'a2', 'priya', 'needs_review', { ...files(1, 70), submitted_at: ago(31) }),
      send('r40', 'a1', 'rohan', 'needs_redo', { ...files(1, 30), decided_at: ago(40) }),
      // Nothing left to remove.
      send('gone', 'a2', 'rohan', 'passed', { decided_at: ago(90) }),
    ]
    expect(wouldRemove(subs, 7, NOW)).toEqual({ sends: 3, bytes: 2000 + 70 + 30 })
    expect(wouldRemove(subs, 3, NOW)).toEqual({ sends: 4, bytes: 2000 + 500 + 70 + 30 })
    expect(wouldRemove(subs, 14, NOW)).toEqual({ sends: 2, bytes: 100 })
    // Kept 60 days: waiting work waits 60 too.
    expect(wouldRemove(subs, 60, NOW)).toEqual({ sends: 0, bytes: 0 })
    // 0 = keep.
    expect(wouldRemove(subs, 0, NOW)).toEqual({ sends: 0, bytes: 0 })
    const d = finished()
    d.submissions = subs
    expect(dryRun(d, { settings: settings({ keep_files_days: 3 }) }, NOW).would_remove).toEqual({ sends: 4, bytes: 2600 })
  })
})

describe('the weekly Zoom on a batch', () => {
  const link = 'https://us02web.zoom.us/j/81234567890?pwd=x'
  it('takes the meeting ID from the pasted link unless one was typed', () => {
    expect(meetingIdToStore({ id: false, url: true }, null, link)).toBe('81234567890')
    expect(meetingIdToStore({ id: true, url: true }, null, link)).toBe('81234567890')
    expect(meetingIdToStore({ id: true, url: true }, '999888777', link)).toBe('999888777')
    expect(meetingIdToStore({ id: true, url: false }, '999888777', null)).toBe('999888777')
  })
  it('clears it only when the box was sent empty, and otherwise leaves it as it was', () => {
    expect(meetingIdToStore({ id: true, url: false }, null, null)).toBeNull()
    expect(meetingIdToStore({ id: true, url: true }, null, 'https://meet.example.com/room')).toBeNull()
    // A link with no ID in it, and no ID box sent: the meeting stays.
    expect(meetingIdToStore({ id: false, url: true }, null, 'https://meet.example.com/room')).toBeUndefined()
    expect(meetingIdToStore({ id: false, url: true }, null, null)).toBeUndefined()
    expect(meetingIdToStore({ id: false, url: false }, null, null)).toBeUndefined()
  })
})

describe('a removed student in the Removed list', () => {
  it('keeps who they are and the certificate they hold, and no score', () => {
    const d = finished()
    const sneha = { ...d.members.find((m) => m.id === 'sneha')!, archived_at: ago(2) }
    const cert = { id: 'c1', member_id: 'sneha', number: 'WPM-0042', code: 'ABCDEFGHJK', name: 'Sneha Kapoor', program_name: 'p', batch_name: 'b', issued_at: ago(3), issued_by: null, name_fixes: 0, name_before: null, revoked_at: null }
    expect(removedOut({ certificates: [cert] }, sneha)).toMatchObject({ id: 'sneha', removed_at: ago(2), points: 0, rank: 0, stage: 'graduated', certificate: { number: 'WPM-0042' } })
    expect(removedOut({ certificates: [{ ...cert, revoked_at: ago(1) }] }, sneha).stage).toBe('taken_back')
    expect(removedOut({ certificates: [] }, sneha)).toMatchObject({ stage: 'on_way', certificate: null, paid: true })
    void live
  })
})
