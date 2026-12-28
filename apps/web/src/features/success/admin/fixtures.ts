import { stOverview, stBatch } from '@ipc/contracts'
import type { StBatch, StOverview } from '@ipc/contracts'

/**
 * A batch and its overview for the tracker's own tests: shaped by the
 * contract, so a test never invents a field. Not used by the app.
 */

type M = StOverview['missions'][number]

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

export function testBatch(over: Partial<StBatch> = {}): StBatch {
  return stBatch.parse({
    id: ID(1),
    program_id: ID(2),
    program_name: 'Wedding Photography Mastery',
    app_title: 'Success Tracker',
    name: 'Batch 7',
    starts_on: null,
    mission_count: 12,
    status: 'active',
    settings: {
      points: { live: 300, till_end: 100, assignment: 500, assignment_late_pct: 50, ai_bonus_max: 100, streak_bonus: 0 },
      stayed: { min_pct: 80, last_min: 10 },
      certificate_pct: 80,
    },
    paid_sheet_url: null,
    paid_sheet_map: null,
    paid_synced_at: null,
    paid_sync_error: null,
    open_signin: true,
    members: 14,
    zoom_meeting_id: null,
    join_url: null,
    join_code: 'ABCD2345',
    ingest_key: 'k',
    ingest_last_at: null,
    ingest_count: 0,
    certificate: {},
    ...over,
  })
}

/** A mission of the overview; `live` is its India-time start ("2026-12-20T20:00"), null for no date. */
export function testMission(number: number, live: string | null, over: Partial<M> = {}): M {
  return {
    id: ID(100 + number),
    number,
    title: `Title ${number}`,
    live_at: live ? new Date(`${live}:00+05:30`).toISOString() : null,
    duration_min: 120,
    zoom_meeting_id: null,
    join_url: null,
    recording_url: null,
    how_to_url: null,
    how_to_hi_url: null,
    attendance_source: null,
    zoom_synced_at: null,
    zoom_sync_error: null,
    recorded: false,
    registered: 14,
    came: null,
    till_end: null,
    unmatched: 0,
    past: false,
    work: { id: ID(200 + number), submitted: 0, passed: 0, to_check: 0, due_at: null },
    ...over,
  }
}

export function testOverview(over: Partial<StOverview> = {}): StOverview {
  return stOverview.parse({
    batch: testBatch(),
    week: 1,
    students: 14,
    linked: 3,
    last_live: null,
    average_success: 0,
    unmatched: 0,
    at_risk: [],
    missions: [],
    monthly: [],
    to_check: 0,
    zoom: { configured: false, last_synced_at: null },
    paid: { configured: false, matched: 0, synced_at: null, error: null },
    graduation: { graduated: 0, waiting: 0, close: 0, behind: 0, rule: 'To graduate, send every assignment.' },
    course: { done: false, last_live_at: null, planned: 12, made: 12 },
    ...over,
  })
}

export const at = (india: string): number => new Date(`${india}:00+05:30`).getTime()
export const testId = ID
