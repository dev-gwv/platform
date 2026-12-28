import { z } from 'zod'
import { reminderTextProblem, type ReminderText } from '@ipc/domain'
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
const zoomId = z
  .string()
  .transform((v) => v.replace(/\D/g, ''))
  .refine((v) => v === '' || /^[0-9]{9,12}$/.test(v), 'A Zoom meeting ID is 9 to 12 digits.')
  .nullish()
  .transform((v) => (v ? v : null))

// ── The certificate's design (0344) ────────────────────────────────────
/** A small picture kept inside the design itself (logo, signature), so drawing it needs no second request. */
const picture = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, 'Upload a PNG, JPG or WEBP picture.')
    .nullish()
    .transform((v) => (v ? v : null))
export const stCertificateLook = z.enum(['classic', 'modern', 'royal'])
export const stCertificateDesign = z.object({
  look: stCertificateLook.default('classic'),
  /** The frame, title and seal colour; null = the look's own. */
  accent: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullish()
    .transform((v) => (v ? v.toLowerCase() : null)),
  title: z.string().trim().max(60).default('Certificate of Completion'),
  intro: z.string().trim().max(80).default('This is to certify that'),
  /** May hold {name} {program} {batch} {date} {studio}. */
  // Says only what the system checked; the studio adds any further claim in its own words.
  body: z.string().trim().max(300).default('has successfully completed {program} ({batch}).'),
  name_font: z.enum(['script', 'serif']).default('script'),
  signer_name: z.string().trim().max(60).default(''),
  signer_title: z.string().trim().max(80).default(''),
  /** About 40 KB and 80 KB of picture at most (600 px and 800 px wide): made small in the browser before it is saved. */
  signature: picture(60_000),
  logo: picture(115_000),
  show_seal: z.boolean().default(true),
  seal_word: z.string().trim().max(12).default('Graduate'),
  show_qr: z.boolean().default(true),
})
export type StCertificateDesign = z.infer<typeof stCertificateDesign>
export const DEFAULT_ST_CERTIFICATE: StCertificateDesign = stCertificateDesign.parse({})

// ── Settings ───────────────────────────────────────────────────────────
/**
 * The graduation rule (0344, owner 22 Dec: "once they upload all the
 * assignment, they will be graduated"). `sent` = sent and not waiting on a
 * redo; `passed` = passed by the AI or a mentor.
 */
export const stGraduationRule = z.object({
  work: z.enum(['sent', 'passed']).default('sent'),
  /** Assignments a student may leave out. 0 = every one. */
  may_miss: z.number().int().min(0).max(60).default(0),
  /** The least share of the lives they came to, 0-100. 0 = attendance is not asked. */
  min_attendance_pct: z.number().int().min(0).max(100).default(0),
  /** Only students marked paid get the certificate; the others wait for the admin. Off by default: the owner's sentence has no condition. */
  paid_only: z.boolean().default(false),
  /** Certificates are given by themselves the moment the rule is met; off = the admin presses Issue. */
  auto_issue: z.boolean().default(true),
})
export type StGraduationRule = z.infer<typeof stGraduationRule>
export const DEFAULT_ST_GRADUATION: StGraduationRule = { work: 'sent', may_miss: 0, min_attendance_pct: 0, paid_only: false, auto_issue: true }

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
  /** Who graduates (0344). The owner's rule by default: every assignment sent. */
  graduation: stGraduationRule.default(DEFAULT_ST_GRADUATION),
  /** A send's photos and files are removed this many days after it passes (0344). 0 = kept. */
  keep_files_days: z.number().int().min(0).max(365).default(7),
  /** The WhatsApp number a stuck student messages ("Message your coach"), ten digits (0344). */
  help_whatsapp: z
    .union([z.string().trim().regex(/^[6-9][0-9]{9}$/, 'A WhatsApp number is ten digits.'), z.literal('')])
    .nullish()
    .transform((v) => (v ? v : null)),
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

/**
 * What a batch's reminders say (0352): the language, and the studio's own
 * words in each; a text left out is ours. Read leniently; what is saved is
 * checked by `stReminderWordsPatch`.
 */
const reminderTexts = z.object({ class: z.string().optional(), assignment: z.string().optional(), redo: z.string().optional(), at_risk: z.string().optional() })
export const stReminderWords = z.object({
  language: z.enum(['en', 'hi']).default('en'),
  en: reminderTexts.default({}),
  hi: reminderTexts.default({}),
})
export type StReminderWords = z.infer<typeof stReminderWords>
export const stReminderWordsPatch = stReminderWords.superRefine((w, ctx) => {
  for (const l of ['en', 'hi'] as const)
    for (const [k, text] of Object.entries(w[l])) {
      const wrong = text?.trim() ? reminderTextProblem(k as ReminderText, text) : null
      if (wrong) ctx.addIssue({ code: 'custom', message: wrong, path: [l, k] })
    }
})

/** The three reminders a batch can send by itself (0349). A key left out reads as off. */
export const stReminderSwitches = z.object({
  class: z.boolean().default(false),
  assignment: z.boolean().default(false),
  at_risk: z.boolean().default(false),
})
export type StReminderSwitches = z.infer<typeof stReminderSwitches>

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
  // Everything from here has a default: the website updates before the API, and for those minutes an
  // answer from the older server (none of these) must still read (rule: old and new together).
  /** The weekly class's own Zoom meeting and join link (0344): every mission uses them unless it has its own. */
  zoom_meeting_id: z.string().nullable().default(null),
  join_url: z.string().nullable().default(null),
  /** `/success?j=<code>`: the link that opens this batch's sign-in (0344). '' = the server is not updated yet. */
  join_code: z.string().default(''),
  /** The address a TagMango / Pabbly workflow posts new buyers to (0344): its key, and what came last. */
  ingest_key: z.string().default(''),
  ingest_last_at: isoDateTime.nullable().default(null),
  ingest_count: z.number().int().default(0),
  /** Why the last push could not be read, and when (0344). */
  ingest_last_error: z.string().nullable().default(null),
  ingest_last_error_at: isoDateTime.nullable().default(null),
  /** New numbers can also join at the plain /success address (only the batches running before 0344). */
  bare_join: z.boolean().default(false),
  certificate: stCertificateDesign.default(DEFAULT_ST_CERTIFICATE),
  /** The studio has saved the certificate at least once (0344): until then none is given by itself. */
  certificate_saved: z.boolean().default(false),
  /** WhatsApp reminders that go by themselves (0349): all off until the studio switches one on. */
  reminders: stReminderSwitches.default({ class: false, assignment: false, at_risk: false }),
  /** What the reminders say (0352). null = an older server: the words cannot be changed yet. */
  reminder_words: stReminderWords.nullable().default(null),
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
  /** The number of the first mission made (0332): a course already at mission 8 starts there. */
  first_number: z.number().int().min(1).max(100).default(1),
  zoom_meeting_id: zoomId,
  join_url: optUrl,
  /** "Same settings and certificate as Batch 7" (0344): the batch to copy settings, certificate and Zoom link from. */
  copy_from: uuid.nullish(),
})
/**
 * Plan a batch's missions again (0332): mission `first_number` is live at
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
  zoom_meeting_id: zoomId,
  join_url: optUrl,
  certificate: stCertificateDesign.optional(),
  /**
   * Which reminders go by themselves (0349). Sent only by a page that knows the server has them
   * (GET …/reminders answered): an older server would drop it and answer as if it had saved.
   */
  reminders: stReminderSwitches.optional(),
  /** What the reminders say (0352). Sent only when the batch came with its words. */
  reminder_words: stReminderWordsPatch.optional(),
  /** Save nothing: answer what saving would do (certificates given, files removed), for the confirm (0344). */
  dry: z.boolean().optional(),
})
/** What a save would set off at once. */
export const stBatchDryRun = z.object({
  would_issue: z.number().int(),
  would_remove: z.object({ sends: z.number().int(), bytes: z.number().int() }),
})
/** Make a new join link or a new list-push address; the old one stops working at once. */
export const stNewKeyRequest = z.object({ which: z.enum(['join', 'ingest']) })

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
  /** The mission's own video in Hindi (0353); `how_to_url` is the English one. */
  how_to_hi_url: z.string().nullable().default(null),
  attendance_source: z.enum(['csv', 'zoom', 'manual']).nullable(),
  zoom_synced_at: isoDateTime.nullable(),
  zoom_sync_error: z.string().nullable(),
  /** Its attendance is in (0344). Until then nobody is counted as having missed it. */
  recorded: z.boolean().default(false),
})
export type StMission = z.infer<typeof stMission>

export const stMissionRequest = z.object({
  number: z.number().int().min(1).max(100),
  title: text(200),
  live_at: isoDateTime.nullish(),
  duration_min: z.number().int().min(5).max(600).default(120),
  zoom_meeting_id: zoomId,
  join_url: optUrl,
  recording_url: optUrl,
  how_to_url: optUrl,
  how_to_hi_url: optUrl,
})

// ── Graduation and certificates (0344) ─────────────────────────────────
/**
 * Where a student stands: `graduated` holds a certificate; `taken_back` held
 * one an admin took back; `ready` meets the rule and waits for it (not on the
 * paid list, the certificate is not designed, or the admin gives them by
 * hand); `close` has one or two assignments left; `behind` has an open one
 * past its deadline.
 */
export const stGraduationStage = z.enum(['graduated', 'taken_back', 'ready', 'close', 'on_way', 'behind'])
export type StGraduationStage = z.infer<typeof stGraduationStage>
export const stCertificateBrief = z.object({
  id: uuid,
  number: z.string(),
  code: z.string(),
  /** As printed. */
  name: z.string(),
  issued_at: isoDateTime,
  revoked_at: isoDateTime.nullable(),
})
export type StCertificateBrief = z.infer<typeof stCertificateBrief>
/** A certificate in the admin's list: whose it is, and whether the student changed the name themselves. */
export const stCertificateRow = stCertificateBrief.extend({
  member_id: uuid,
  member_name: z.string(),
  /** What it read before the student's own correction; null when they made none. */
  name_before: z.string().nullable(),
  /** Why it was taken back, in the admin's words, and by whom; null while it stands. Never sent to a student. */
  revoke_reason: z.string().nullable().default(null),
  revoked_by_name: z.string().nullable().default(null),
})
export type StCertificateRow = z.infer<typeof stCertificateRow>
/** "Give their certificates": to everyone ready, or only those marked paid. */
export const stIssueReadyRequest = z.object({ include_unpaid: z.boolean().default(false) })
export const stIssueReadyResult = z.object({ given: z.number().int() })
/** Give a student their certificate by hand, whatever the rule says; `name` = as it should be printed. */
export const stCertificateIssueRequest = z.object({ name: z.string().trim().min(2).max(80).optional() })
/** Correct the printed name, take a certificate back (with why), or give it back. */
export const stCertificatePatch = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    revoked: z.boolean().optional(),
    reason: z.string().trim().max(300).nullish(),
  })
  .refine((v) => v.name !== undefined || v.revoked !== undefined, { message: 'Nothing to change.' })
/** Everything needed to draw one certificate. */
export const stCertificateDoc = z.object({
  certificate: stCertificateBrief,
  program_name: z.string(),
  batch_name: z.string(),
  studio: z.string(),
  /** Where anyone can check it. */
  verify_url: z.string(),
  design: stCertificateDesign,
})
export type StCertificateDoc = z.infer<typeof stCertificateDoc>
/** Every standing certificate of a batch, for "Download all": the design (logo and signature) once, not once a certificate. */
export const stCertificateDocs = z.object({ design: stCertificateDesign, docs: z.array(stCertificateDoc.omit({ design: true })) })
/** What saving a batch answers: the student list's sentence when the save read the sheet, and certificates the save gave. */
export const stBatchSaved = z.object({
  ok: z.boolean(),
  sync: z.object({ ok: z.boolean(), message: z.string() }).nullable().default(null),
  issued: z.number().int().default(0),
})
/** The public "is this certificate real?" page. `doc` only while it is valid. */
export const stVerify = z.object({
  status: z.enum(['valid', 'revoked', 'unknown']),
  doc: stCertificateDoc.nullable(),
})
export type StVerify = z.infer<typeof stVerify>
/** A join link's first screen: whose batch it is and whether it still takes new students. */
export const stJoinInfo = z.object({ app_title: z.string(), program_name: z.string(), batch_name: z.string(), open: z.boolean() })
/** The student corrects the spelling of their own name on the certificate, once. */
export const stCertificateNameRequest = z.object({ name: z.string().trim().min(2).max(80) })

// ── Admin: students ────────────────────────────────────────────────────
export const stMember = z.object({
  id: uuid,
  name: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  /** 'self': joined themselves through open sign-in (0327). 'webhook': pushed by TagMango / Pabbly (0344). */
  source: z.enum(['sheet', 'zoom', 'manual', 'csv', 'self', 'webhook']),
  paid: z.boolean(),
  linked_at: isoDateTime.nullable(),
  last_seen_at: isoDateTime.nullable(),
  points: z.number().int(),
  success_pct: z.number().int(),
  attended: z.number().int(),
  stayed: z.number().int(),
  at_risk: z.boolean(),
  rank: z.number().int(),
  /** Lives that count for them so far (0344): the denominator of `attended`. */
  past: z.number().int().default(0),
  /** The way to graduating (0344): assignments done of those needed, and where they stand. */
  work_done: z.number().int().default(0),
  work_needed: z.number().int().default(0),
  stage: stGraduationStage.default('on_way'),
  /** Why a ready student has no certificate yet: not marked paid, the certificate not designed, or waiting for the admin. */
  waits_for: z.enum(['unpaid', 'design', 'coach']).nullable().default(null),
  /**
   * Everything is done and the certificate waits only for the last class's
   * attendance to be counted for them (attendance is asked for). A field of
   * its own, not a `waits_for` word, so an older screen still reads the list.
   */
  counting: z.boolean().default(false),
  certificate: stCertificateBrief.nullable().default(null),
  removed_at: isoDateTime.nullable().default(null),
  /** No WhatsApp reminders to this number (0349): since when, and whether the student said STOP or an admin set it. */
  no_reminders_at: isoDateTime.nullable().default(null),
  no_reminders_by: z.enum(['student', 'admin']).nullable().default(null),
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
  // Left out = left alone (it used to read as "clear the email"); '' or null clears it.
  email: z
    .union([z.string().trim().toLowerCase().email().max(200), z.literal(''), z.null()])
    .optional()
    .transform((v) => (v === undefined ? undefined : v ? v : null)),
  paid: z.boolean().optional(),
  archived: z.boolean().optional(),
  /** Stop, or allow again, WhatsApp reminders to this student's number (0349): every row of that number in the studio. */
  no_reminders: z.boolean().optional(),
})
export const stImportRequest = z.object({ text: z.string().min(1).max(500_000) })
export const stImportResult = z.object({
  added: z.number().int(),
  updated: z.number().int(),
  skipped: z.number().int(),
  /** On the list but removed here: left removed (0344). */
  removed: z.number().int().default(0),
  /** Marked not paid here by hand: left as they are (0344). */
  unpaid_kept: z.number().int().default(0),
  /** The whole result in one sentence. */
  message: z.string().default(''),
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
  /** Null on a row made by hand for someone Zoom never saw. */
  joined_at: isoDateTime.nullable(),
  left_at: isoDateTime.nullable(),
  minutes: z.number().int(),
  stayed_to_end: z.boolean(),
  matched_by: stMatchedBy.nullable(),
  /** Set by hand (0344): a sync leaves it as it is. */
  by_hand: z.boolean().default(false),
  /**
   * The Zoom names this row was joined from, when a second device was linked
   * to a student who already had a row (0344); empty for a row of one. Kept so
   * one device can be taken off again (`stLinkRequest.part`).
   */
  parts: z
    .array(
      z.object({
        name: z.string(),
        email: z.string().nullable(),
        joined_at: isoDateTime.nullable(),
        left_at: isoDateTime.nullable(),
        minutes: z.number().int(),
      }),
    )
    .default([]),
})
export type StAttendanceRow = z.infer<typeof stAttendanceRow>

export const stAttendanceView = z.object({
  mission: stMission,
  rows: z.array(stAttendanceRow),
  /** Students with no row: they did not come. */
  /** `joined_after`: they joined the batch after this class was over, so it never counts against them. */
  absent: z.array(z.object({ id: uuid, name: z.string(), joined_after: z.boolean().default(false) })),
  session_minutes: z.number().int().nullable(),
  /** Zoom names this batch was told are not students (0344), so a wrong one can be undone. */
  ignored: z.array(z.string()).default([]),
})
/**
 * Mark one student by hand (0344): came and stayed, came and left early, did
 * not come, or `clear` to go back to what Zoom said. A hand mark is kept when
 * Zoom is synced again.
 */
export const stManualMark = z.enum(['present', 'left', 'absent', 'clear'])
export const stManualAttendanceRequest = z.object({ member_id: uuid, mark: stManualMark })
/** Take a Zoom name back off the batch's "not a student" list. */
export const stIgnoreUndoRequest = z.object({ name: z.string().trim().min(1).max(200) })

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
  /** The class ran at another time than the mission says (0344): a sentence saying so, and the time used. */
  moved: z.object({ note: z.string(), live_at: isoDateTime }).nullable().default(null),
})

export const stLinkRequest = z.object({
  member_id: uuid.nullable(),
  ignore: z.boolean().default(false),
  /** False = for this mission only: the name is not remembered for next week ("Don't know", a shared device). */
  remember: z.boolean().default(true),
  /**
   * On a row joined from several Zoom names: act on this one name only (its
   * place in the row's `parts`). It is taken off into a row of its own, given
   * to `member_id` or left to link; the rest of the row stays where it is.
   */
  part: z.number().int().min(0).max(50).optional(),
  /**
   * The name the screen showed at that place. A place is only a number: on a
   * row of three or more, a screen read before someone else took a name off
   * would point at the next name along. With the name sent, a place that now
   * holds another name is refused (409) instead of taken off.
   */
  part_name: z.string().max(300).optional(),
})

// ── Admin: overview ────────────────────────────────────────────────────
/**
 * One thing that needs the admin. `list_error`: the student list could not be
 * read (`reason`). `no_attendance`: missions that ran and have none
 * (`missions`). `to_link`: Zoom names to link. `to_check`: sends waiting,
 * `days` = how long the oldest has waited. `finished`: students who have done
 * everything and wait for their certificate (`reason`: unpaid, design, coach, name = the list gave them none).
 * `at_risk`: missed the last two lives. `self_joined`: joined by themselves
 * in the last 7 days and not marked paid.
 */
export const stNeed = z.object({
  kind: z.enum(['list_error', 'no_attendance', 'to_link', 'to_check', 'finished', 'at_risk', 'self_joined']),
  count: z.number().int(),
  missions: z.array(z.number().int()).default([]),
  reason: z.string().nullable().default(null),
  days: z.number().int().nullable().default(null),
})
export type StNeed = z.infer<typeof stNeed>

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
  /** The latest mission whose live has started, and the last one planned (0344): "Mission 9 of 12". */
  mission_now: z.number().int().nullable().default(null),
  mission_last: z.number().int().nullable().default(null),
  /** How the batch stands on graduating (0344). `waiting` = ready but not yet given a certificate. */
  graduation: z
    .object({
      graduated: z.number().int(),
      waiting: z.number().int(),
      close: z.number().int(),
      behind: z.number().int(),
      rule: z.string(),
      /** Students with nothing left to do whose certificate waits for the last class's attendance. */
      counting: z.number().int().default(0),
    })
    .default({ graduated: 0, waiting: 0, close: 0, behind: 0, rule: '', counting: 0 }),
  /** Photos and files students have sent that are still stored, in bytes (0344), and the part waiting for a check. */
  files_bytes: z.number().int().default(0),
  files_waiting_bytes: z.number().int().default(0),
  /** Whether the course has run (0344): certificates are given only once it has. */
  course: z
    .object({ done: z.boolean(), last_live_at: isoDateTime.nullable(), planned: z.number().int(), made: z.number().int() })
    .default({ done: false, last_live_at: null, planned: 0, made: 0 }),
  /** What needs the admin, most pressing first (0344). The screen turns each into a sentence and one button. */
  needs: z.array(stNeed).default([]),
  zoom: z.object({ configured: z.boolean(), last_synced_at: isoDateTime.nullable() }),
  /** The address a private sheet is shared with, when the server can read one (0344). */
  sheet_reader: z.string().nullable().default(null),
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
/**
 * `moved`: a read made by a person found the class at another time that day,
 * and the mission was left where it is. The screen asks, then reads again with
 * `{ move: true }` to move the mission to `live_at`.
 */
export const stSyncResult = z.object({
  ok: z.boolean(),
  message: z.string(),
  moved: z.object({ note: z.string(), live_at: isoDateTime }).nullable().default(null),
})

// ── Student app (public, by phone) ─────────────────────────────────────
export const stSignInRequest = z.object({
  phone: z.string().trim().min(10).max(20),
  batch_id: uuid.nullish(),
  /** Their name, when a new number joins an open batch (0327). */
  name: z.string().max(200).nullish(),
  /** The batch's join code from `/success?j=` (0344): a new number joins that batch. */
  join: z.string().trim().max(40).nullish(),
})
export const stSignInResponse = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), token: z.string() }),
  z.object({
    status: z.literal('pick'),
    batches: z.array(
      z.object({ batch_id: uuid, batch_name: z.string(), program_name: z.string() }),
    ),
  }),
  /**
   * Ask their name, then send it with this batch. A new number and an open
   * batch (0327): they are joining it. `known` (0344): the number is a
   * student's already, brought in by a list that had no name for them -- they
   * are not joining anything, only saying who they are.
   */
  z.object({
    status: z.literal('name'),
    batch_id: uuid,
    batch_name: z.string(),
    program_name: z.string(),
    known: z.boolean().default(false),
  }),
])

/**
 * `live`: on now. `pending`: over, attendance not in yet. `before`: it ran before
 * this student joined. None of the three counts against anyone (0344).
 */
export const stWeekState = z.enum(['done', 'left', 'missed', 'next', 'later', 'live', 'pending', 'before'])

export const stStudentMission = z.object({
  number: z.number().int(),
  title: z.string(),
  live_at: isoDateTime.nullable(),
  duration_min: z.number().int(),
  state: stWeekState,
  join_url: z.string().nullable(),
  recording_url: z.string().nullable(),
  how_to_url: z.string().nullable(),
  /** The mission's own video in Hindi (0353). */
  how_to_hi_url: z.string().nullable().default(null),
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

export const stStudentGraduation = z.object({
  /** Assignments in the batch, how many count as done, and how many are needed. */
  total: z.number().int(),
  done: z.number().int(),
  needed: z.number().int(),
  left: z.number().int(),
  pct: z.number().int(),
  /** The rule in one sentence. */
  rule: z.string(),
  /** What is still to do, in order: not sent, or asked to redo. */
  missing: z.array(z.object({ assignment_id: uuid, title: z.string(), mission_number: z.number().int().nullable(), state: z.enum(['none', 'redo']), open: z.boolean() })),
  /** Sends still being checked: they count, and the certificate comes with the answer. */
  checking: z.number().int().default(0),
  /**
   * Everything is sent but the certificate waits: the course is still running,
   * a check is still running, attendance is short, or the coach has to give
   * it (which also stands for "not on the paid list" -- a student's payment
   * is never sent to the phone).
   */
  blocked: z.enum(['course', 'checking', 'attendance', 'coach']).nullable(),
  /**
   * With `blocked: 'course'`: every live class has run, and what the
   * certificate waits for is the last one's attendance being counted (up to
   * two days), not a class still to come.
   */
  counting: z.boolean().default(false),
  /** When attendance is asked: lives they came to, of those that count, and how many the rule needs. */
  attendance: z.object({ came: z.number().int(), of: z.number().int(), need: z.number().int() }).nullable().default(null),
  certificate: stCertificateBrief.nullable(),
  /** They may still correct the spelling of their name on it, once. */
  name_fix_left: z.boolean(),
})
export type StStudentGraduation = z.infer<typeof stStudentGraduation>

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
  /** The way to graduating (0344). */
  graduation: stStudentGraduation.default({ total: 0, done: 0, needed: 0, left: 0, pct: 0, rule: '', missing: [], checking: 0, blocked: null, counting: false, attendance: null, certificate: null, name_fix_left: false }),
  /** Photos and files are removed this many days after a send passes; 0 = kept (0344). */
  keep_files_days: z.number().int().default(0),
  /** Where "Message your coach" goes (0344): the batch's WhatsApp number, else its help email. */
  help: z.object({ whatsapp: z.string().nullable(), email: z.string().nullable() }).default({ whatsapp: null, email: null }),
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
  /** The program has run another batch (0344): only then is "All time" worth offering. */
  has_other: z.boolean().default(false),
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
  /** When it was passed or sent back (0344): the day the files' clock starts. */
  decided_at: isoDateTime.nullable().default(null),
  /** Its photos and files were removed to save space (0344): how many there were, and when. */
  files_removed: z.object({ count: z.number().int(), at: isoDateTime }).nullable().default(null),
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
/** The queue a page at a time (0344): `more` = there are older ones. */
export const stQueuePage = z.object({ items: z.array(stQueueItem), more: z.boolean() })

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
    /** When the version on the mentor's screen was sent (0344): a newer one is not decided by mistake. */
    submitted_at: isoDateTime.optional(),
  })
  .refine((v) => v.decision === 'pass' || !!v.note, {
    message: 'Say what to change, so the student can redo it.',
    path: ['note'],
  })
