import { z } from 'zod'
import { uuid, isoDate, isoDateTime } from './shared/primitives'

/**
 * The Success Tracker (0324): a studio's paid courses. Students sign in by
 * phone on /success; owners and admins run it from /ai/success.
 */

const url = z
  .string()
  .trim()
  .url()
  .max(500)
  .regex(/^https?:\/\//i, 'Use a web link (https://…).')
const optUrl = z
  .union([url, z.literal('')])
  .nullish()
  .transform((v) => (v ? v : null))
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
  stayed: z.object({
    min_pct: z.number().int().min(1).max(100),
    last_min: z.number().int().min(0).max(120),
  }),
  certificate_pct: z.number().int().min(1).max(100),
  /** A weekly assignment is due this many days after its live, 11:59 pm India time (0326). */
  deadline_days: z.number().int().min(0).max(60).default(4),
  help_email: z
    .union([z.string().trim().toLowerCase().email().max(200), z.literal('')])
    .nullish()
    .transform((v) => (v ? v : null)),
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
  /** Anyone with a mobile number can join (0327, on by default); off: only the student list. */
  open_signin: z.boolean(),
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
  /** The number of the first mission made (0330): a course already at mission 8 starts there. */
  first_number: z.number().int().min(1).max(100).default(1),
})
/**
 * Plan a batch's missions again (0330): mission `first_number` is live at
 * `first_live_at`, then one a week up to `last_number`. Missions that already
 * have attendance or sent work stay as they are; the rest are made again.
 */
export const stMissionPlan = z
  .object({
    first_number: z.number().int().min(1).max(100),
    last_number: z.number().int().min(1).max(100),
    first_live_at: isoDateTime,
  })
  .refine((v) => v.last_number >= v.first_number && v.last_number - v.first_number < 60, {
    message: 'The last mission comes after the first, and a plan is at most 60 missions.',
  })
export type StMissionPlan = z.infer<typeof stMissionPlan>
export const stMissionPlanResult = z.object({ made: z.number().int(), kept: z.array(z.number().int()) })
export const stBatchPatch = z.object({
  program_id: uuid.optional(),
  name: text(120).optional(),
  starts_on: isoDate.nullish(),
  mission_count: z.number().int().min(1).max(60).optional(),
  status: stBatchStatus.optional(),
  settings: stSettings.optional(),
  paid_sheet_url: optUrl,
  paid_sheet_map: stSheetMap.nullish(),
  open_signin: z.boolean().optional(),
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
  /** 'self': joined themselves through open sign-in (0327). */
  source: z.enum(['sheet', 'zoom', 'manual', 'csv', 'self']),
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
  email: z
    .union([z.string().trim().toLowerCase().email().max(200), z.literal('')])
    .nullish()
    .transform((v) => (v ? v : null)),
  paid: z.boolean().default(true),
})
export const stMemberPatch = z.object({
  name: text(120).optional(),
  phone: z.string().trim().min(10).max(20).optional(),
  email: z
    .union([z.string().trim().toLowerCase().email().max(200), z.literal('')])
    .nullish()
    .transform((v) => (v ? v : null)),
  paid: z.boolean().optional(),
  archived: z.boolean().optional(),
})
export const stImportRequest = z.object({ text: z.string().min(1).max(500_000) })
export const stImportResult = z.object({
  added: z.number().int(),
  updated: z.number().int(),
  skipped: z.number().int(),
})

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

export const stLinkRequest = z.object({
  member_id: uuid.nullable(),
  ignore: z.boolean().default(false),
})

// ── Admin: overview ────────────────────────────────────────────────────
export const stOverview = z.object({
  batch: stBatch,
  week: z.number().int(),
  students: z.number().int(),
  linked: z.number().int(),
  last_live: z
    .object({
      number: z.number().int(),
      came: z.number().int(),
      stayed: z.number().int(),
      pct: z.number().int(),
    })
    .nullable(),
  average_success: z.number().int(),
  unmatched: z.number().int(),
  at_risk: z.array(
    z.object({ id: uuid, name: z.string(), phone: z.string().nullable(), reason: z.string() }),
  ),
  missions: z.array(
    stMission.extend({
      registered: z.number().int(),
      came: z.number().int().nullable(),
      till_end: z.number().int().nullable(),
      unmatched: z.number().int(),
      past: z.boolean(),
      /** Its weekly assignment (0326): sent, passed, when due; null when it has none. */
      work: z
        .object({
          id: uuid,
          submitted: z.number().int(),
          passed: z.number().int(),
          to_check: z.number().int(),
          due_at: isoDateTime.nullable(),
        })
        .nullable(),
    }),
  ),
  /** Monthly assignments (0326). */
  monthly: z.array(
    z.object({
      id: uuid,
      title: z.string(),
      due_at: isoDateTime.nullable(),
      submitted: z.number().int(),
      passed: z.number().int(),
      to_check: z.number().int(),
    }),
  ),
  /** Sends waiting for a mentor: the AI was unsure, or there is no AI key. */
  to_check: z.number().int(),
  zoom: z.object({ configured: z.boolean(), last_synced_at: isoDateTime.nullable() }),
  paid: z.object({
    configured: z.boolean(),
    matched: z.number().int(),
    synced_at: isoDateTime.nullable(),
    error: z.string().nullable(),
  }),
})
export type StOverview = z.infer<typeof stOverview>

export const stSheetPreviewRequest = z.object({ url })
export const stSheetPreview = z.object({
  header: z.array(z.string()),
  rows: z.array(z.array(z.string())),
  guess: stSheetMap,
})
export const stSyncResult = z.object({ ok: z.boolean(), message: z.string() })

// ── Student app (public, by phone) ─────────────────────────────────────
export const stSignInRequest = z.object({
  phone: z.string().trim().min(10).max(20),
  batch_id: uuid.nullish(),
  /** Their name, when a new number joins an open batch (0327). */
  name: z.string().max(200).nullish(),
})
export const stSignInResponse = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), token: z.string() }),
  z.object({
    status: z.literal('pick'),
    batches: z.array(
      z.object({ batch_id: uuid, batch_name: z.string(), program_name: z.string() }),
    ),
  }),
  /** A new number and an open batch: ask their name, then send it with this batch (0327). */
  z.object({
    status: z.literal('name'),
    batch_id: uuid,
    batch_name: z.string(),
    program_name: z.string(),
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
  me: z.object({
    name: z.string(),
    first_name: z.string(),
    initials: z.string(),
    phone_masked: z.string(),
  }),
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
    /** Assignments that count so far, and how many passed (0326). */
    work_due: z.number().int(),
    work_passed: z.number().int(),
  }),
  missions: z.array(stStudentMission),
  assignments: z.array(z.lazy(() => stStudentAssignment)),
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

// ── Assignments and the AI check (0326) ────────────────────────────────
export const stLinkRule = z.enum(['none', 'optional', 'required'])
export const stSubmissionStatus = z.enum([
  'submitted',
  'ai_checking',
  'passed',
  'needs_redo',
  'needs_review',
])
export type StSubmissionStatus = z.infer<typeof stSubmissionStatus>

export const stAiCheck = z.object({ criterion: z.string(), ok: z.boolean(), note: z.string() })
/** What the server found at a link. For a video it is the link and its title -- never the video itself. */
export const stLinkCheck = z.object({
  url: z.string(),
  kind: z.enum(['youtube', 'drive', 'web']),
  opens: z.boolean().nullable(),
  title: z.string().nullable(),
  note: z.string().nullable(),
})
export type StLinkCheck = z.infer<typeof stLinkCheck>

const proofFields = {
  photos_min: z.number().int().min(0).max(10),
  photos_max: z.number().int().min(0).max(10),
  link_rule: stLinkRule,
  text_rule: stLinkRule,
}

export const stAssignment = z.object({
  id: uuid,
  batch_id: uuid,
  mission_id: uuid.nullable(),
  mission_number: z.number().int().nullable(),
  kind: z.enum(['weekly', 'monthly']),
  title: z.string(),
  instructions: z.string(),
  ...proofFields,
  criteria: z.array(z.string()),
  opens_at: isoDateTime.nullable(),
  /** The deadline in force: its own, else the mission's live + the batch's deadline days. */
  due_at: isoDateTime.nullable(),
  /** True when this assignment has its own deadline rather than the batch's default. */
  due_custom: z.boolean(),
  how_to_url: z.string().nullable(),
  help_email: z.string().nullable(),
  submitted: z.number().int(),
  passed: z.number().int(),
  to_check: z.number().int(),
})
export type StAssignment = z.infer<typeof stAssignment>

export const stAssignmentRequest = z
  .object({
    mission_id: uuid.nullish(),
    kind: z.enum(['weekly', 'monthly']).default('weekly'),
    title: text(200),
    instructions: z.string().trim().max(4000).default(''),
    photos_min: proofFields.photos_min.default(0),
    photos_max: proofFields.photos_max.default(0),
    link_rule: stLinkRule.default('none'),
    text_rule: stLinkRule.default('optional'),
    criteria: z.array(z.string().trim().min(1).max(300)).max(12).default([]),
    opens_at: isoDateTime.nullish(),
    /** Null on a weekly one: the batch's default deadline. */
    due_at: isoDateTime.nullish(),
    how_to_url: optUrl,
    help_email: z
      .union([z.string().trim().toLowerCase().email().max(200), z.literal('')])
      .nullish()
      .transform((v) => (v ? v : null)),
  })
  .refine((v) => v.photos_max >= v.photos_min, {
    message: 'The most photos cannot be fewer than the fewest.',
    path: ['photos_max'],
  })
  .refine((v) => (v.kind === 'weekly' ? !!v.mission_id : !v.mission_id), {
    message: 'A weekly assignment belongs to a mission.',
    path: ['mission_id'],
  })
  .refine((v) => v.kind === 'weekly' || !!v.due_at, {
    message: 'A monthly assignment needs a deadline.',
    path: ['due_at'],
  })
  .refine((v) => v.photos_max > 0 || v.link_rule !== 'none' || v.text_rule !== 'none', {
    message: 'Ask for at least one thing: photos, a link or a written answer.',
  })

export const stFileRef = z.object({ id: uuid, name: z.string(), mime: z.string() })

const submissionCore = {
  id: uuid,
  status: stSubmissionStatus,
  files: z.array(stFileRef),
  links: z.array(z.string()),
  note: z.string().nullable(),
  submitted_at: isoDateTime,
  first_submitted_at: isoDateTime,
  on_time: z.boolean(),
  attempts: z.number().int(),
  link_checks: z.array(stLinkCheck),
  ai_score: z.number().int().nullable(),
  ai_checks: z.array(stAiCheck),
  ai_summary: z.string().nullable(),
  ai_checked_at: isoDateTime.nullable(),
  /** The mentor's first name when a mentor decided. */
  reviewed_by_name: z.string().nullable(),
  reviewed_at: isoDateTime.nullable(),
  review_note: z.string().nullable(),
}

export const stStudentSubmission = z.object(submissionCore)
export type StStudentSubmission = z.infer<typeof stStudentSubmission>

export const stStudentAssignment = z.object({
  id: uuid,
  kind: z.enum(['weekly', 'monthly']),
  mission_number: z.number().int().nullable(),
  title: z.string(),
  instructions: z.string(),
  ...proofFields,
  criteria: z.array(z.string()),
  opens_at: isoDateTime.nullable(),
  due_at: isoDateTime.nullable(),
  how_to_url: z.string().nullable(),
  help_email: z.string().nullable(),
  /** False before it opens (and for a weekly one, before its live has run). */
  open: z.boolean(),
  submission: stStudentSubmission.nullable(),
})
export type StStudentAssignment = z.infer<typeof stStudentAssignment>

/** The admin's queue: one student's send, with everything to decide on it. */
export const stQueueItem = z.object({
  ...submissionCore,
  ai_error: z.string().nullable(),
  assignment_id: uuid,
  assignment_title: z.string(),
  kind: z.enum(['weekly', 'monthly']),
  mission_number: z.number().int().nullable(),
  criteria: z.array(z.string()),
  due_at: isoDateTime.nullable(),
  member_id: uuid,
  member_name: z.string(),
})
export type StQueueItem = z.infer<typeof stQueueItem>

export const stReviewRequest = z
  .object({
    decision: z.enum(['pass', 'redo']),
    note: z
      .string()
      .trim()
      .max(1000)
      .nullish()
      .transform((v) => (v ? v : null)),
    /** 0-10; on a pass, the quality bonus. Left out: the AI's score stays. */
    score: z.number().int().min(0).max(10).nullish(),
  })
  .refine((v) => v.decision === 'pass' || !!v.note, {
    message: 'Say what to change, so the student can redo it.',
    path: ['note'],
  })
