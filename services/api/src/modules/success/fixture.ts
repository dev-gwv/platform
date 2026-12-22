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
