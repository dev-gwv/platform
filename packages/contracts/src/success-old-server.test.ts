import { describe, expect, it } from 'vitest'
import { stBatchList, stLinkRequest, stMember, stSignInResponse, stStudentGraduation, stStudentState } from './success'

/**
 * The website updates before the API (Cloudflare builds on merge; the API
 * deploys after CI). For those minutes the new screens meet answers from the
 * server before 0344: every one of them must still read.
 */
const oldBatch = {
  id: '11111111-1111-4111-8111-111111111111',
  program_id: '22222222-2222-4222-8222-222222222222',
  program_name: 'Wedding Photography Mastery',
  app_title: 'IPC Success Tracker',
  name: 'Batch 7',
  starts_on: null,
  mission_count: 12,
  status: 'active',
  settings: {
    points: { live: 300, till_end: 100, assignment: 500, assignment_late_pct: 50, ai_bonus_max: 100, streak_bonus: 0 },
    stayed: { min_pct: 80, last_min: 10 },
    certificate_pct: 80,
    deadline_days: 4,
    help_email: null,
  },
  paid_sheet_url: null,
  paid_sheet_map: null,
  paid_synced_at: null,
  paid_sync_error: null,
  open_signin: true,
  members: 3,
}

describe('an answer from the server before 0344', () => {
  it('still reads as a batch list', () => {
    const r = stBatchList.parse({ programs: [], batches: [oldBatch] })
    expect(r.batches[0]).toMatchObject({ join_code: '', ingest_key: '', certificate_saved: false, zoom_meeting_id: null })
    expect(r.batches[0]!.settings.graduation.work).toBe('sent')
    expect(r.batches[0]!.certificate.look).toBe('classic')
  })

  it('still reads as a student, with no graduation yet (its rule is empty)', () => {
    const r = stStudentState.parse({
      app_title: 'IPC Success Tracker',
      program_name: 'Wedding Photography Mastery',
      batch_name: 'Batch 7',
      me: { name: 'Priya Nair', first_name: 'Priya', initials: 'PN', phone_masked: '•••••• 0002' },
      progress: { points: 700, possible: 800, success_pct: 87, past: 2, attended: 2, stayed: 1, streak: 2, rank: 1, of: 3, certificate_pct: 80, work_due: 0, work_passed: 0 },
      missions: [
        { number: 1, title: 'Mission 1', live_at: '2026-12-01T05:30:00.000Z', duration_min: 120, state: 'done', join_url: null, recording_url: null, how_to_url: null, points: 400, possible: 400, attendance: null },
      ],
      assignments: [],
      how_points: ['Come to the live 300'],
    })
    expect(r.graduation).toMatchObject({ rule: '', total: 0, certificate: null })
    expect(r.keep_files_days).toBe(0)
    expect(r.help).toEqual({ whatsapp: null, email: null })
  })

  it('still reads as a student row for the admin', () => {
    const r = stMember.parse({
      id: '33333333-3333-4333-8333-333333333333',
      name: 'Priya Nair',
      phone: '9876500002',
      email: null,
      source: 'sheet',
      paid: true,
      linked_at: null,
      last_seen_at: null,
      points: 700,
      success_pct: 87,
      attended: 2,
      stayed: 1,
      at_risk: false,
      rank: 1,
    })
    expect(r).toMatchObject({ stage: 'on_way', certificate: null, work_needed: 0, removed_at: null })
  })
})

describe('what was added to an answer after the screens were written', () => {
  const batch = { batch_id: '11111111-1111-4111-8111-111111111111', batch_name: 'Batch 7', program_name: 'Wedding Photography Mastery' }

  it('reads "what is your name?" as someone joining unless the server says the number is a student’s', () => {
    expect(stSignInResponse.parse({ status: 'name', ...batch })).toEqual({ status: 'name', ...batch, known: false })
    expect(stSignInResponse.parse({ status: 'name', ...batch, known: true })).toMatchObject({ known: true })
  })

  it('reads a certificate that waits for the course as waiting for a class, unless told it is the counting', () => {
    const g = { total: 3, done: 3, needed: 3, left: 0, pct: 100, rule: 'To graduate, send every assignment.', missing: [], blocked: 'course', certificate: null, name_fix_left: false }
    expect(stStudentGraduation.parse(g).counting).toBe(false)
    expect(stStudentGraduation.parse({ ...g, counting: true }).counting).toBe(true)
  })

  it('takes a name off a joined row by its place alone, or by its place and the name shown there', () => {
    expect(stLinkRequest.parse({ member_id: null, part: 1 })).toEqual({ member_id: null, ignore: false, remember: true, part: 1 })
    expect(stLinkRequest.parse({ member_id: null, part: 1, part_name: 'iPhone' })).toMatchObject({ part: 1, part_name: 'iPhone' })
  })
})
