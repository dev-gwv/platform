import { z } from 'zod'
import { uuid, isoDate, isoDateTime } from './shared/primitives'

/**
 * The Success Tracker (0324): a studio's paid courses. Students sign in by
 * phone on /success; owners and admins run it from /ai/success.
 */

const url = z.string().trim().url().max(500).regex(/^https?:\/\//i, 'Use a web link (https://…).')
const optUrl = z.union([url, z.literal('')]).nullish().transform((v) => (v ? v : null))
const text = (max: number) => z.string().trim().min(1).max(max)

// ── Settings ───────────────────────────────────────────────────────────
const pts = z.number().int().min(0).max(10_000)
export const stSettings = z.object({
  points: z.object({
    live: pts,
    till_end: pts,
    assignment: pts,
    assignment_late_pct: z.number().int().min(0).max(100),
    ai_bonus_max: pts,
    streak_bonus: pts,
  }),
  stayed: z.object({ min_pct: z.number().int().min(1).max(100), last_min: z.number().int().min(0).max(120) }),
  certificate_pct: z.number().int().min(1).max(100),
})
export type StSettings = z.infer<typeof stSettings>

export const stSheetMap = z.object({
  name: z.number().int().min(-1).max(200),
  phone: z.number().int().min(0).max(200),
  email: z.number().int().min(-1).max(200),
  paid: z.number().int().min(-1).max(200),
})

// ── Admin: programs and batches ────────────────────────────────────────
export const stBatchStatus = z.enum(['draft', 'active', 'finished', 'archived'])

export const stProgram = z.object({ id: uuid, name: z.string(), app_title: z.string() })
export const stProgramRequest = z.object({ name: text(120), app_title: text(60).optional() })

export const stBatch = z.object({
  id: uuid,
  program_id: uuid,
  program_name: z.string(),
  app_title: z.string(),
  name: z.string(),
  starts_on: isoDate.nullable(),
  mission_count: z.number().int(),
  status: stBatchStatus,
  settings: stSettings,
  paid_sheet_url: z.string().nullable(),
  paid_sheet_map: stSheetMap.nullable(),
  paid_synced_at: isoDateTime.nullable(),
  paid_sync_error: z.string().nullable(),
  members: z.number().int(),
})
export type StBatch = z.infer<typeof stBatch>

export const stBatchList = z.object({ programs: z.array(stProgram), batches: z.array(stBatch) })

export const stBatchRequest = z.object({
  program_id: uuid,
  name: text(120),
  starts_on: isoDate.nullish(),
  mission_count: z.number().int().min(1).max(60).default(12),
  status: stBatchStatus.default('active'),
  /** Make the missions too: weekly from the first live time, "Mission 1"... */
  first_live_at: isoDateTime.nullish(),
})
export const stBatchPatch = z.object({
  program_id: uuid.optional(),
  name: text(120).optional(),
  starts_on: isoDate.nullish(),
  mission_count: z.number().int().min(1).max(60).optional(),
  status: stBatchStatus.optional(),
  settings: stSettings.optional(),
  paid_sheet_url: optUrl,
  paid_sheet_map: stSheetMap.nullish(),
})

// ── Admin: missions ────────────────────────────────────────────────────
export const stMission = z.object({
  id: uuid,
  number: z.number().int(),
  title: z.string(),
  live_at: isoDateTime.nullable(),
  duration_min: z.number().int(),
  zoom_meeting_id: z.string().nullable(),
  join_url: z.string().nullable(),
  recording_url: z.string().nullable(),
  how_to_url: z.string().nullable(),
  attendance_source: z.enum(['csv', 'zoom']).nullable(),
  zoom_synced_at: isoDateTime.nullable(),
  zoom_sync_error: z.string().nullable(),
})
export type StMission = z.infer<typeof stMission>

export const stMissionRequest = z.object({
  number: z.number().int().min(1).max(100),
  title: text(200),
  live_at: isoDateTime.nullish(),
  duration_min: z.number().int().min(5).max(600).default(120),
  zoom_meeting_id: z
    .string()
    .transform((v) => v.replace(/\D/g, ''))
    .refine((v) => v === '' || /^[0-9]{9,12}$/.test(v), 'A Zoom meeting ID is 9 to 12 digits.')
    .nullish()
    .transform((v) => (v ? v : null)),
  join_url: optUrl,
  recording_url: optUrl,
  how_to_url: optUrl,
})

// ── Admin: students ────────────────────────────────────────────────────
export const stMember = z.object({
  id: uuid,
  name: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  source: z.enum(['sheet', 'zoom', 'manual', 'csv']),
  paid: z.boolean(),
  linked_at: isoDateTime.nullable(),
  last_seen_at: isoDateTime.nullable(),
  points: z.number().int(),
  success_pct: z.number().int(),
  attended: z.number().int(),
  stayed: z.number().int(),
  at_risk: z.boolean(),
  rank: z.number().int(),
})
export type StMember = z.infer<typeof stMember>

export const stMemberRequest = z.object({
  name: text(120),
  phone: z.string().trim().min(10).max(20),
  email: z.union([z.string().trim().toLowerCase().email().max(200), z.literal('')]).nullish().transform((v) => (v ? v : null)),
  paid: z.boolean().default(true),
})
export const stMemberPatch = z.object({
  name: text(120).optional(),
  phone: z.string().trim().min(10).max(20).optional(),
  email: z.union([z.string().trim().toLowerCase().email().max(200), z.literal('')]).nullish().transform((v) => (v ? v : null)),
  paid: z.boolean().optional(),
  archived: z.boolean().optional(),
})
export const stImportRequest = z.object({ text: z.string().min(1).max(500_000) })
export const stImportResult = z.object({ added: z.number().int(), updated: z.number().int(), skipped: z.number().int() })

// ── Admin: attendance ──────────────────────────────────────────────────
export const stMatchedBy = z.enum(['phone', 'email', 'name', 'manual', 'ignored'])

export const stAttendanceRow = z.object({
  /** In a preview: the Zoom person's key; once saved: the row id. */
  key: z.string(),
  member_id: uuid.nullable(),
  member_name: z.string().nullable(),
  zoom_name: z.string(),
  zoom_email: z.string().nullable(),
  joined_at: isoDateTime,
  left_at: isoDateTime,
  minutes: z.number().int(),
  stayed_to_end: z.boolean(),
  matched_by: stMatchedBy.nullable(),
})
export type StAttendanceRow = z.infer<typeof stAttendanceRow>

export const stAttendanceView = z.object({
  mission: stMission,
  rows: z.array(stAttendanceRow),
  /** Students with no row: they did not come. */
  absent: z.array(z.object({ id: uuid, name: z.string() })),
  session_minutes: z.number().int().nullable(),
})

export const stCsvRequest = z.object({
  csv: z.string().min(1).max(3_000_000),
  /** The Zoom account's time zone, minutes east of UTC (India: 330). */
  offset_min: z.number().int().min(-720).max(840).default(330),
  /** Zoom person key -> the student an admin picked, 'ignore' (not a student), or null (leave to link). */
  links: z.record(z.string(), z.union([uuid, z.literal('ignore')]).nullable()).default({}),
  save: z.boolean().default(false),
})
export const stCsvPreview = z.object({
  rows: z.array(stAttendanceRow),
  skipped: z.number().int(),
  session_minutes: z.number().int().nullable(),
  saved: z.boolean(),
})

export const stLinkRequest = z.object({ member_id: uuid.nullable(), ignore: z.boolean().default(false) })

// ── Admin: overview ────────────────────────────────────────────────────
export const stOverview = z.object({
  batch: stBatch,
  week: z.number().int(),
  students: z.number().int(),
  linked: z.number().int(),
  last_live: z
    .object({ number: z.number().int(), came: z.number().int(), stayed: z.number().int(), pct: z.number().int() })
    .nullable(),
  average_success: z.number().int(),
  unmatched: z.number().int(),
  at_risk: z.array(z.object({ id: uuid, name: z.string(), phone: z.string().nullable(), reason: z.string() })),
  missions: z.array(
    stMission.extend({
      registered: z.number().int(),
      came: z.number().int().nullable(),
      till_end: z.number().int().nullable(),
      unmatched: z.number().int(),
      past: z.boolean(),
    }),
  ),
  zoom: z.object({ configured: z.boolean(), last_synced_at: isoDateTime.nullable() }),
  paid: z.object({ configured: z.boolean(), matched: z.number().int(), synced_at: isoDateTime.nullable(), error: z.string().nullable() }),
})
export type StOverview = z.infer<typeof stOverview>

export const stSheetPreviewRequest = z.object({ url })
export const stSheetPreview = z.object({ header: z.array(z.string()), rows: z.array(z.array(z.string())), guess: stSheetMap })
export const stSyncResult = z.object({ ok: z.boolean(), message: z.string() })

// ── Student app (public, by phone) ─────────────────────────────────────
export const stSignInRequest = z.object({ phone: z.string().trim().min(10).max(20), batch_id: uuid.nullish() })
export const stSignInResponse = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), token: z.string() }),
  z.object({
    status: z.literal('pick'),
    batches: z.array(z.object({ batch_id: uuid, batch_name: z.string(), program_name: z.string() })),
  }),
])

export const stWeekState = z.enum(['done', 'left', 'missed', 'next', 'later'])

export const stStudentMission = z.object({
  number: z.number().int(),
  title: z.string(),
  live_at: isoDateTime.nullable(),
  duration_min: z.number().int(),
  state: stWeekState,
  join_url: z.string().nullable(),
  recording_url: z.string().nullable(),
  how_to_url: z.string().nullable(),
  points: z.number().int(),
  possible: z.number().int(),
  attendance: z
    .object({
      joined_at: isoDateTime,
      left_at: isoDateTime,
      minutes: z.number().int(),
      session_minutes: z.number().int().nullable(),
      stayed: z.boolean(),
    })
    .nullable(),
})
export type StStudentMission = z.infer<typeof stStudentMission>

export const stStudentState = z.object({
  app_title: z.string(),
  program_name: z.string(),
  batch_name: z.string(),
  me: z.object({ name: z.string(), first_name: z.string(), initials: z.string(), phone_masked: z.string() }),
  progress: z.object({
    points: z.number().int(),
    possible: z.number().int(),
    success_pct: z.number().int(),
    past: z.number().int(),
    attended: z.number().int(),
    stayed: z.number().int(),
    streak: z.number().int(),
    rank: z.number().int(),
    of: z.number().int(),
    certificate_pct: z.number().int(),
  }),
  missions: z.array(stStudentMission),
  how_points: z.array(z.string()),
})
export type StStudentState = z.infer<typeof stStudentState>

/** Never a phone number or an email: a first name, a last initial and numbers. */
export const stLeaderRow = z.object({
  rank: z.number().int(),
  name: z.string(),
  initials: z.string(),
  points: z.number().int(),
  attended: z.number().int(),
  past: z.number().int(),
  you: z.boolean(),
})
export const stLeaders = z.object({
  scope: z.enum(['batch', 'all']),
  batch_name: z.string(),
  rows: z.array(stLeaderRow),
  how_points: z.array(z.string()),
})
export type StLeaders = z.infer<typeof stLeaders>
