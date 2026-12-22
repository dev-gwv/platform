import type { StStudentAssignment, StStudentMission, StStudentState, StStudentSubmission } from '@ipc/contracts'

/** Small builders for the student app's tests (imported by tests only). */
export const istMs = (day: string, time = '12:00') => new Date(`${day}T${time}:00+05:30`).getTime()
export const ist = (day: string, time = '12:00') => new Date(istMs(day, time)).toISOString()

let seq = 0
const id = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`

export function mission(number: number, state: StStudentMission['state'], over: Partial<StStudentMission> = {}): StStudentMission {
  return {
    number,
    title: `Mission ${number}`,
    live_at: null,
    duration_min: 120,
    state,
    join_url: null,
    recording_url: null,
    how_to_url: null,
    points: 0,
    possible: 0,
    attendance: null,
    ...over,
  }
}

export function sub(status: StStudentSubmission['status'], over: Partial<StStudentSubmission> = {}): StStudentSubmission {
  return {
    id: id(),
    status,
    files: [],
    links: [],
    note: null,
    submitted_at: ist('2026-12-20'),
    first_submitted_at: ist('2026-12-20'),
    on_time: true,
    attempts: 1,
    link_checks: [],
    ai_score: null,
    ai_checks: [],
    ai_summary: null,
    ai_checked_at: null,
    reviewed_by_name: null,
    reviewed_at: null,
    review_note: null,
    decided_at: null,
    files_removed: null,
    ...over,
  }
}

export function work(missionNumber: number | null, over: Partial<StStudentAssignment> = {}): StStudentAssignment {
  return {
    id: id(),
    kind: missionNumber === null ? 'monthly' : 'weekly',
    mission_number: missionNumber,
    title: missionNumber === null ? 'A full mock album' : `Mission ${missionNumber} assignment`,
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
    open: true,
    submission: null,
    ...over,
  }
}

export function graduation(over: Partial<StStudentState['graduation']> = {}): StStudentState['graduation'] {
  return {
    total: 12,
    done: 7,
    needed: 12,
    left: 5,
    pct: 58,
    rule: 'To graduate, send every assignment.',
    missing: [],
    checking: 0,
    blocked: null,
    attendance: null,
    certificate: null,
    name_fix_left: false,
    ...over,
  }
}

export function certificate(over: Partial<NonNullable<StStudentState['graduation']['certificate']>> = {}) {
  return { id: id(), number: 'WPM-0042', code: 'ABCDEFGHJK', name: 'Priya Nair', issued_at: ist('2026-12-22'), revoked_at: null, ...over }
}

export function state(over: Partial<StStudentState> = {}): StStudentState {
  return {
    app_title: 'IPC Success Tracker',
    program_name: 'Wedding Photography Mastery',
    batch_name: 'Batch 7',
    me: { name: 'Priya Nair', first_name: 'Priya', initials: 'PN', phone_masked: 'XXXXXX0002' },
    progress: { points: 7650, possible: 8400, success_pct: 91, past: 9, attended: 8, stayed: 8, streak: 3, rank: 3, of: 14, certificate_pct: 80, work_due: 8, work_passed: 7 },
    graduation: graduation(),
    keep_files_days: 7,
    help: { whatsapp: '9811122233', email: 'help@example.com' },
    missions: [],
    assignments: [],
    how_points: ['Come to the live 300', 'Stay till the end +100', 'Assignment on time 500 (late 250)', 'Quality bonus up to +100'],
    ...over,
  }
}
