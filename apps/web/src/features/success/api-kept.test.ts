import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MutationObserver, QueryClient, QueryObserver } from '@tanstack/react-query'
import { stAttendanceView, type z } from '@ipc/contracts'
import { ignoredItems, studentLines, summaryWords } from './admin/attendance'
import { testBatch, testId, testMission, testOverview } from './admin/fixtures'
import { stageChip } from './admin/students-logic'
import { endedWords, graduationLine, needRows, setupSteps, settingUp } from './admin/week'
import { adminKeys, attendanceQuery, batchesQuery, markAttendanceOptions, membersQuery, missionsQuery, overviewQuery } from './api'

// No request is answered here: only what the cache already holds is read.
const callApi = vi.hoisted(() => vi.fn())
vi.mock('@/shared/api/client', async (real) => ({ ...(await real<Record<string, unknown>>()), callApi }))

type AttendanceView = z.infer<typeof stAttendanceView>

const without = (x: object, ...keys: string[]): Record<string, unknown> => Object.fromEntries(Object.entries(x).filter(([k]) => !keys.includes(k)))

/**
 * The tracker's answers as the build before 0344 kept them on a device: that
 * build's contract had none of the fields 0344 added, and the app puts a kept
 * copy back as it was stored.
 */
const batch = testBatch()
const oldBatch = {
  ...without(batch, 'zoom_meeting_id', 'join_url', 'join_code', 'ingest_key', 'ingest_last_at', 'ingest_count', 'ingest_last_error', 'ingest_last_error_at', 'bare_join', 'certificate', 'certificate_saved'),
  settings: without(batch.settings, 'graduation', 'keep_files_days', 'help_whatsapp'),
}
const oldMission = without(testMission(9, '2026-12-20T20:00', { came: 2, till_end: 1, past: true }), 'recorded')
const oldOverview = {
  ...without(testOverview({ students: 3 }), 'mission_now', 'mission_last', 'graduation', 'files_bytes', 'files_waiting_bytes', 'course', 'needs', 'sheet_reader'),
  batch: oldBatch,
  missions: [oldMission],
}
const oldMember = {
  id: testId(11),
  name: 'Priya Nair',
  phone: '9876500002',
  email: null,
  source: 'sheet',
  paid: true,
  linked_at: null,
  last_seen_at: null,
  points: 900,
  success_pct: 60,
  attended: 1,
  stayed: 1,
  at_risk: false,
  rank: 1,
}
const oldAttendance = {
  mission: without(oldMission, 'registered', 'came', 'till_end', 'unmatched', 'past', 'work'),
  rows: [
    { key: 'row-1', member_id: testId(11), member_name: 'Priya Nair', zoom_name: 'Priya N', zoom_email: null, joined_at: '2026-12-20T14:30:00.000Z', left_at: '2026-12-20T16:30:00.000Z', minutes: 120, stayed_to_end: true, matched_by: 'name' },
    { key: 'row-2', member_id: null, member_name: null, zoom_name: 'Host', zoom_email: null, joined_at: '2026-12-20T14:30:00.000Z', left_at: '2026-12-20T16:30:00.000Z', minutes: 120, stayed_to_end: true, matched_by: 'ignored' },
  ],
  absent: [{ id: testId(12), name: 'Dev Mehta' }],
  session_minutes: 120,
}

const MISSION = String(oldMission.id)

describe('an answer kept on the device by the build before 0344', () => {
  let qc: QueryClient
  beforeEach(() => {
    callApi.mockReset()
    callApi.mockReturnValue(new Promise(() => {}))
    qc = new QueryClient()
    qc.setQueryData(adminKeys.batches, { programs: [{ id: batch.program_id, name: batch.program_name, app_title: batch.app_title }], batches: [oldBatch] })
    qc.setQueryData(adminKeys.overview(batch.id), oldOverview)
    qc.setQueryData(adminKeys.missions(batch.id), [without(oldMission, 'registered', 'came', 'till_end', 'unmatched', 'past', 'work')])
    qc.setQueryData(adminKeys.members(batch.id), [oldMember])
    qc.setQueryData(adminKeys.attendance(MISSION), oldAttendance)
  })
  // What a screen is handed for a query: the kept copy, before its own request has landed.
  const shown = <T>(options: { queryKey: readonly unknown[] }) => new QueryObserver(qc, options as never).getCurrentResult() as { data: T | undefined; isError: boolean }

  it('reads the overview with everything 0344 added, as an older server’s answer reads', () => {
    const o = shown<ReturnType<typeof testOverview>>(overviewQuery(batch.id)).data!
    expect(o.graduation).toEqual({ graduated: 0, waiting: 0, close: 0, behind: 0, rule: '', counting: 0 })
    expect(o.course).toEqual({ done: false, last_live_at: null, planned: 0, made: 0 })
    expect(o.needs).toEqual([])
    expect(o.missions[0]!.recorded).toBe(false)
    expect(o.batch.settings.graduation.work).toBe('sent')
    expect(o.batch.certificate_saved).toBe(false)
    // Every sentence This week draws from it can be made.
    const now = Date.parse('2026-12-21T10:00:00+05:30')
    expect(graduationLine(o)).toBeNull()
    expect(setupSteps(o).map((s) => s.key)).toEqual(['students', 'zoom', 'join'])
    expect(settingUp(o, now)).toBe(false)
    expect(needRows(o.needs, false).rows).toEqual([])
    expect(endedWords(o)).toBe('The course has ended: 0 graduated · 3 still to send')
  })

  it('reads the batches, the missions and the students the same way', () => {
    const b = shown<{ batches: ReturnType<typeof testBatch>[] }>(batchesQuery()).data!.batches[0]!
    expect(b.settings.graduation).toEqual({ work: 'sent', may_miss: 0, min_attendance_pct: 0, paid_only: false, auto_issue: true })
    expect(b.settings.keep_files_days).toBe(7)
    expect([b.join_code, b.ingest_key, b.certificate.look]).toEqual(['', '', 'classic'])
    expect(shown<{ recorded: boolean }[]>(missionsQuery(batch.id)).data![0]!.recorded).toBe(false)
    const m = shown<Parameters<typeof stageChip>[0][]>(membersQuery(batch.id)).data![0]!
    expect(m).toMatchObject({ stage: 'on_way', work_done: 0, work_needed: 0, waits_for: null, counting: false, certificate: null, removed_at: null, past: 0 })
    expect(stageChip(m).label).toBe('On the way')
  })

  it('reads a class with no joined names, nobody set aside, and nobody who joined later', () => {
    const view = shown<AttendanceView>(attendanceQuery(MISSION)).data!
    expect(view.rows.map((r) => [r.by_hand, r.parts])).toEqual([
      [false, []],
      [false, []],
    ])
    expect(view.ignored).toEqual([])
    expect(view.absent).toEqual([{ id: testId(12), name: 'Dev Mehta', joined_after: false }])
    // The dialog's own reading of it, which broke on `r.parts.length` and `view.ignored.map`.
    expect(studentLines(view, view.mission).map((l) => [l.name, l.state, l.parts])).toEqual([
      ['Dev Mehta', 'none', []],
      ['Priya Nair', 'came', []],
    ])
    expect(ignoredItems(view).map((x) => x.name)).toEqual(['Host'])
    expect(summaryWords(view, view.mission)).toBe('1 of 2 came · 1 stayed till the end · marked by hand so far')
  })

  it('leaves a class every screen can read after a mark made on a kept copy', async () => {
    const marks = new MutationObserver(qc, markAttendanceOptions(qc, MISSION))
    void marks.mutate({ member_id: testId(12), name: 'Dev Mehta', mark: 'present' }).catch(() => {})
    await new Promise((r) => setTimeout(r, 0))
    const kept = qc.getQueryData<AttendanceView>(adminKeys.attendance(MISSION))!
    expect(stAttendanceView.safeParse(kept).success).toBe(true)
    expect(kept.ignored).toEqual([])
    expect(kept.rows.map((r) => [r.member_name, r.by_hand, r.parts])).toEqual([
      ['Priya Nair', false, []],
      [null, false, []],
      ['Dev Mehta', true, []],
    ])
  })

  it('counts a copy the contract cannot read as a request that failed, and does not break the screen', () => {
    qc.setQueryData(adminKeys.overview(batch.id), { batch: 'not a batch' })
    const r = shown<unknown>(overviewQuery(batch.id))
    expect(r.isError).toBe(true)
    expect(r.data).toBeUndefined()
  })
})
