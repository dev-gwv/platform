import type { TransactionSql } from 'postgres'
import { joinedOn, sendsBy } from './by-student'
import {
  LIVE_GRACE_MIN,
  qualityOf,
  type WorkInput,
  atRisk,
  howPointsWork,
  memberProgress,
  rankMembers,
  sessionWindow,
  successSettings,
  OUR_WORDS,
  type Graduation,
  type MissionInput,
  type Progress,
  type ReminderWords,
  type SuccessSettings,
} from '@ipc/domain'
import {
  stCertificateDesign,
  stReminderSwitches,
  stReminderWords,
  type StReminderSwitches,
  DEFAULT_ST_CERTIFICATE,
  type StBatch,
  type StMember,
  type StMission,
  type StStudentState,
} from '@ipc/contracts'
import {
  certificateBrief,
  designSaved,
  graduationFor,
  graduationNumbers,
  isCounting,
  overdueCount,
  stageOf,
  studentGraduation,
  waitsFor,
} from './graduation'
import {
  dueOf,
  loadWork,
  onTimeOf,
  studentAssignments,
  type AssignmentRow,
  type SubmissionRow,
} from './work'

/**
 * The Success Tracker's reads (0324), shared by the admin screens and the
 * student app. A batch is loaded whole -- a cohort is tens of students and a
 * dozen missions -- and every score is worked out here from @ipc/domain, so
 * the admin and the student always see the same numbers.
 */

export interface BatchRow {
  id: string
  company_id: string
  program_id: string
  program_name: string
  app_title: string
  name: string
  starts_on: string | null
  mission_count: number
  status: 'draft' | 'active' | 'finished' | 'archived'
  settings: unknown
  paid_sheet_url: string | null
  paid_sheet_map: StBatch['paid_sheet_map']
  paid_synced_at: string | null
  paid_sync_error: string | null
  open_signin: boolean
  zoom_ignore: string[]
  members: number
  /** 0344: the weekly class's Zoom, the join link's code, the list push, the certificate's design (as stored). */
  zoom_meeting_id: string | null
  join_url: string | null
  join_code: string
  ingest_key: string
  ingest_last_at: string | null
  ingest_count: number
  ingest_last_error: string | null
  ingest_last_error_at: string | null
  bare_join: boolean
  certificate: unknown
  /** 0349: which WhatsApp reminders go by themselves (as stored). */
  reminders: unknown
  /** 0352: what they say (as stored). */
  reminder_words: unknown
}

export type MissionRow = StMission & { batch_id: string }

export interface MemberRow {
  id: string
  name: string
  phone_norm: string | null
  email: string | null
  source: 'sheet' | 'zoom' | 'manual' | 'csv' | 'self' | 'webhook'
  paid: boolean
  zoom_aliases: string[]
  linked_at: string | null
  last_seen_at: string | null
  /** When they joined the batch: lives before it are not held against them (0344). */
  created_at: string
  /** Set on a removed student; only loaded when asked for (`removed`). */
  archived_at: string | null
  /** 0349: no WhatsApp reminders to this number, since when and who said so. Not set by rows made in tests. */
  no_reminders_at?: string | null
  no_reminders_by?: 'student' | 'admin' | null
}

/** A certificate as stored (0344). */
export interface CertificateRow {
  id: string
  member_id: string
  number: string
  code: string
  name: string
  program_name: string
  batch_name: string
  issued_at: string
  issued_by: string | null
  name_fixes: number
  name_before: string | null
  revoked_at: string | null
}

export interface AttendanceDbRow {
  id: string
  mission_id: string
  member_id: string | null
  zoom_name: string | null
  zoom_email: string | null
  joined_at: string | null
  left_at: string | null
  minutes: number
  stayed_to_end: boolean
  matched_by: 'phone' | 'email' | 'name' | 'manual' | 'ignored' | null
  /** Set by hand: a sync leaves it (0344). */
  by_hand: boolean
}

export interface BatchData {
  batch: BatchRow
  settings: SuccessSettings
  missions: MissionRow[]
  members: MemberRow[]
  attendance: AttendanceDbRow[]
  /** Part 2 (0326): its assignments and every student's latest send. */
  assignments: AssignmentRow[]
  submissions: SubmissionRow[]
  /** Names and types of the files those sends carry (never their bytes). */
  files: Map<string, { name: string; mime: string }>
  /** 0344: the batch's certificates, taken back or not. */
  certificates: CertificateRow[]
}

export const BATCH_COLUMNS = (sql: TransactionSql) => sql`
  b.id, b.company_id, b.program_id, p.name as program_name, p.app_title, b.name,
  to_char(b.starts_on, 'YYYY-MM-DD') as starts_on, b.mission_count, b.status, b.settings,
  b.paid_sheet_url, b.paid_sheet_map, b.paid_synced_at, b.paid_sync_error, b.open_signin, b.zoom_ignore,
  b.zoom_meeting_id, b.join_url, b.join_code, b.ingest_key, b.ingest_last_at, b.ingest_count,
  b.ingest_last_error, b.ingest_last_error_at, b.bare_join, b.certificate, b.reminders, b.reminder_words,
  (select count(*)::int from st_members m where m.batch_id = b.id and m.archived_at is null) as members`

export const MISSION_COLUMNS = (sql: TransactionSql) => sql`
  id, batch_id, number, title, live_at, duration_min, zoom_meeting_id, join_url, recording_url,
  how_to_url, how_to_hi_url, attendance_source, zoom_synced_at, zoom_sync_error,
  -- Recorded = the class's attendance is in (Zoom, a file, or "everyone else did not come"). One mark by hand is not.
  (attendance_source is not null) as recorded`

/**
 * Everything about one batch, or null. RLS decides whose under withUser; the caller does under withService.
 * `removed`: the removed students too (the admin's Removed list); everything else counts only those still in.
 */
export async function loadBatch(sql: TransactionSql, batchId: string, opts: { removed?: boolean } = {}): Promise<BatchData | null> {
  const [batch] = await sql<BatchRow[]>`
    select ${BATCH_COLUMNS(sql)} from st_batches b join st_programs p on p.id = b.program_id where b.id = ${batchId}`
  if (!batch) return null
  const missions = await sql<
    MissionRow[]
  >`select ${MISSION_COLUMNS(sql)} from st_missions where batch_id = ${batchId} order by number`
  const members = await sql<MemberRow[]>`
    select m.id, m.name, m.phone_norm, m.email, m.source, m.paid, m.zoom_aliases, m.linked_at, m.last_seen_at, m.created_at, m.archived_at,
           no.no_reminders_at, no.no_reminders_by
      from st_members m
      -- "No reminders" is about the number: a STOP said in an earlier batch shows on this one's row too (0349).
      left join lateral (
        select o.no_reminders_at, o.no_reminders_by from st_members o
         where o.company_id = m.company_id and o.no_reminders_at is not null
           and (o.id = m.id or o.phone_norm = m.phone_norm)
         order by o.no_reminders_by desc nulls last, o.no_reminders_at limit 1) no on true
     where m.batch_id = ${batchId} and (m.archived_at is null or ${!!opts.removed}) order by m.name`
  const attendance = await sql<AttendanceDbRow[]>`
    select a.id, a.mission_id, a.member_id, a.zoom_name, a.zoom_email, a.joined_at, a.left_at, a.minutes,
           a.stayed_to_end, a.matched_by, a.by_hand
      from st_attendance a join st_missions m on m.id = a.mission_id
     where m.batch_id = ${batchId}`
  const work = await loadWork(sql, batchId)
  const certificates = await sql<CertificateRow[]>`
    select id, member_id, number, code, name, program_name, batch_name, issued_at, issued_by, name_fixes, name_before, revoked_at
      from st_certificates where batch_id = ${batchId}`
  // Nothing may write to what was read: students who ask together share it, and lookups made from it are kept (by-student.ts).
  for (const rows of [missions, members, attendance, work.assignments, work.submissions, certificates]) Object.freeze(rows)
  return Object.freeze({
    batch,
    settings: successSettings(batch.settings),
    missions,
    members,
    attendance,
    ...work,
    certificates,
  })
}

/** The batch's certificate design: what is stored, mended, with every missing part at its default. */
export function certificateDesign(raw: unknown) {
  const parsed = stCertificateDesign.safeParse(raw && typeof raw === 'object' ? raw : {})
  return parsed.success ? parsed.data : DEFAULT_ST_CERTIFICATE
}

/** Which reminders a batch sends by itself (0349): what is stored, with every missing switch off. */
export function reminderSwitches(raw: unknown): StReminderSwitches {
  const parsed = stReminderSwitches.safeParse(raw && typeof raw === 'object' ? raw : {})
  return parsed.success ? parsed.data : { class: false, assignment: false, at_risk: false }
}

/** What a batch's reminders say (0352): what is stored, ours where nothing is. */
export function reminderWords(raw: unknown): ReminderWords {
  const parsed = stReminderWords.safeParse(raw && typeof raw === 'object' ? raw : {})
  return parsed.success ? (parsed.data as ReminderWords) : OUR_WORDS
}

export function batchOut(b: BatchRow): StBatch {
  return {
    id: b.id,
    program_id: b.program_id,
    program_name: b.program_name,
    app_title: b.app_title,
    name: b.name,
    starts_on: b.starts_on,
    mission_count: b.mission_count,
    status: b.status,
    settings: successSettings(b.settings),
    paid_sheet_url: b.paid_sheet_url,
    paid_sheet_map: b.paid_sheet_map,
    paid_synced_at: b.paid_synced_at,
    paid_sync_error: b.paid_sync_error,
    open_signin: b.open_signin,
    members: b.members,
    zoom_meeting_id: b.zoom_meeting_id,
    join_url: b.join_url,
    join_code: b.join_code,
    ingest_key: b.ingest_key,
    ingest_last_at: b.ingest_last_at,
    ingest_count: b.ingest_count,
    ingest_last_error: b.ingest_last_error,
    ingest_last_error_at: b.ingest_last_error_at,
    bare_join: b.bare_join,
    certificate: certificateDesign(b.certificate),
    certificate_saved: designSaved({ batch: b }),
    reminders: reminderSwitches(b.reminders),
    reminder_words: reminderWords(b.reminder_words),
  }
}

export function missionOut(m: MissionRow): StMission {
  const { batch_id: _b, ...rest } = m
  return rest
}

/** How long a recorded mission that still has Zoom names to link holds off "missed" for those with no row. */
const LINK_GRACE_MS = 48 * 3_600_000

/**
 * The missions as the engine reads them. A mission whose attendance is in but
 * still has Zoom names nobody has linked (a phone that joined as "Redmi Note
 * 9") is not final yet: for two days after the live, a student with no row
 * stays "being counted" instead of "missed".
 */
const missionInputs = (d: BatchData, now: number): MissionInput[] => {
  const toLink = new Set(d.attendance.filter((a) => !a.member_id && a.matched_by !== 'ignored').map((a) => a.mission_id))
  return d.missions.map((m) => {
    const end = m.live_at ? new Date(m.live_at).getTime() + m.duration_min * 60_000 : NaN
    return {
      id: m.id,
      number: m.number,
      live_at: m.live_at,
      duration_min: m.duration_min,
      recorded: m.recorded && !(toLink.has(m.id) && now < end + LINK_GRACE_MS),
    }
  })
}

/**
 * One student's assignments as the points engine reads them: due dates, and
 * their passed sends. The deadline is the student's own (never earlier than
 * the day they joined plus the batch's deadline days), so nothing counts
 * against someone for work that was due before they were here.
 */
export function workInputs(d: BatchData, memberId: string): WorkInput[] {
  const mine = new Map(
    sendsBy(d, memberId).map((x) => [x.assignment_id, x]),
  )
  const joinedAt = joinedOn(d, memberId)
  return d.assignments.map((a) => {
    const sub = mine.get(a.id)
    return {
      id: a.id,
      mission_id: a.mission_id,
      due_at: dueOf(d, a, joinedAt),
      passed:
        sub && sub.status === 'passed'
          ? { on_time: onTimeOf(d, a, sub, joinedAt), quality: qualityOf(sub.ai_score) }
          : null,
    }
  })
}

export interface Scored {
  member: MemberRow
  progress: Progress
  rank: number
  /** 0344: the way to graduating, open assignments past their deadline, and the certificate they hold. */
  graduation: Graduation
  overdue: number
  certificate: CertificateRow | null
  /** Everything is done and the certificate waits only for the last class's attendance to be counted (`isCounting`). */
  counting: boolean
}

/** Scores of a batch as it was read, kept for the moment they were worked out in. */
const scoresKept = new WeakMap<BatchData, { at: number; scored: Scored[] }>()
const SAME_MOMENT_MS = 1000

/**
 * Every student's progress and rank in a batch. Removed students (loaded only
 * on request) are left out. A class that shares one read of the batch shares
 * its scores too, for a second: hundreds opening Home together is one sum.
 */
export function scoreBatch(d: BatchData, now: number): Scored[] {
  const had = scoresKept.get(d)
  if (had && Math.abs(now - had.at) < SAME_MOMENT_MS) return [...had.scored]
  const scored = scoreAll(d, now)
  if (Object.isFrozen(d)) scoresKept.set(d, { at: now, scored })
  return [...scored]
}

function scoreAll(d: BatchData, now: number): Scored[] {
  const missions = missionInputs(d, now)
  const byMember = new Map<string, AttendanceDbRow[]>()
  for (const a of d.attendance)
    if (a.member_id) byMember.set(a.member_id, [...(byMember.get(a.member_id) ?? []), a])
  const certs = new Map(d.certificates.map((c) => [c.member_id, c]))
  const scored = d.members
    .filter((m) => !m.archived_at)
    .map((member) => {
      const progress = memberProgress(
        d.settings,
        missions,
        byMember.get(member.id) ?? [],
        now,
        workInputs(d, member.id),
        member.created_at,
      )
      const graduation = graduationFor(d, member, progress, now)
      const certificate = certs.get(member.id) ?? null
      return {
        member,
        progress,
        graduation,
        overdue: overdueCount(d, member.id, now),
        certificate,
        counting: isCounting(d, graduation, !!certificate, now),
      }
    })
  const ranks = new Map(
    rankMembers(
      scored.map((s) => ({
        id: s.member.id,
        name: s.member.name,
        points: s.progress.points,
        attended: s.progress.attended,
      })),
    ).map((r) => [r.id, r.rank]),
  )
  return scored
    .map((s) => ({ ...s, rank: ranks.get(s.member.id) ?? 0 }))
    .sort((a, b) => a.rank - b.rank)
}

/** How long each mission really ran, in minutes, from everyone's join and leave times. */
export function sessionMinutes(d: BatchData): Map<string, number | null> {
  const out = new Map<string, number | null>()
  for (const m of d.missions) {
    const visits = d.attendance
      .filter((a) => a.mission_id === m.id && a.joined_at && a.left_at)
      .map((a) => ({ joined_at: a.joined_at!, left_at: a.left_at! }))
    const w = visits.length ? sessionWindow(m.live_at, m.duration_min, visits) : null
    out.set(m.id, w ? Math.round((w.end - w.start) / 60_000) : null)
  }
  return out
}

export const initials = (name: string): string =>
  name
    .replace(/\./g, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?'

/** "98•••••210" -> only the last four: "•••••• 3210". */
export const maskPhone = (p: string | null): string => (p ? `•••••• ${p.slice(-4)}` : '')

export function memberOut(s: Scored): StMember {
  return {
    id: s.member.id,
    name: s.member.name,
    phone: s.member.phone_norm,
    email: s.member.email,
    source: s.member.source,
    paid: s.member.paid,
    linked_at: s.member.linked_at,
    last_seen_at: s.member.last_seen_at,
    points: s.progress.points,
    success_pct: s.progress.success_pct,
    attended: s.progress.attended,
    stayed: s.progress.stayed,
    at_risk: atRisk(s.progress),
    rank: s.rank,
    past: s.progress.past,
    ...graduationNumbers(s.graduation),
    stage: stageOf(s),
    waits_for: waitsFor(s),
    counting: s.counting,
    certificate: s.certificate ? certificateBrief(s.certificate) : null,
    removed_at: s.member.archived_at,
    no_reminders_at: s.member.no_reminders_at ?? null,
    no_reminders_by: s.member.no_reminders_by ?? null,
  }
}

export const isPastAt = (m: { live_at: string | null }, now: number) =>
  !!m.live_at && new Date(m.live_at).getTime() <= now

/** Is the class on by the clock: from its start until half an hour after its planned end? */
export const isOnNow = (m: { live_at: string | null; duration_min: number }, now: number): boolean => {
  if (!m.live_at) return false
  const start = new Date(m.live_at).getTime()
  return start <= now && now < start + (m.duration_min + LIVE_GRACE_MIN) * 60_000
}

// ── The student's own view ─────────────────────────────────────────────

/** What a signed-in student sees: their own numbers and nobody else's details. */
export function studentStateOf(d: BatchData, memberId: string, now: number): StStudentState | null {
  const scored = scoreBatch(d, now)
  const me = scored.find((s) => s.member.id === memberId)
  if (!me) return null
  const mins = sessionMinutes(d)
  const mine = new Map(
    d.attendance.filter((a) => a.member_id === memberId).map((a) => [a.mission_id, a]),
  )
  const byId = new Map(me.progress.missions.map((r) => [r.mission_id, r]))
  return {
    app_title: d.batch.app_title,
    program_name: d.batch.program_name,
    batch_name: d.batch.name,
    me: {
      name: me.member.name,
      first_name: me.member.name.trim().split(/\s+/)[0] ?? me.member.name,
      initials: initials(me.member.name),
      phone_masked: maskPhone(me.member.phone_norm),
    },
    progress: {
      points: me.progress.points,
      possible: me.progress.possible,
      success_pct: me.progress.success_pct,
      past: me.progress.past,
      attended: me.progress.attended,
      stayed: me.progress.stayed,
      streak: me.progress.streak,
      rank: me.rank,
      of: scored.length,
      certificate_pct: d.settings.certificate_pct,
      work_due: me.progress.work.due,
      work_passed: me.progress.work.passed,
    },
    graduation: studentGraduation(d, me, now),
    keep_files_days: d.settings.keep_files_days,
    help: { whatsapp: d.settings.help_whatsapp, email: d.settings.help_email },
    assignments: studentAssignments(d, memberId, now),
    missions: d.missions.map((m) => {
      const r = byId.get(m.id)!
      const a = mine.get(m.id)
      // The link to join stays while the class is on by the clock -- also for someone
      // already marked or seen by Zoom, who may have dropped off -- and falls back to the batch's own.
      const joinable = r.state === 'next' || r.state === 'later' || r.state === 'live' || isOnNow(m, now)
      return {
        number: m.number,
        title: m.title,
        live_at: m.live_at,
        duration_min: m.duration_min,
        state: r.state,
        join_url: joinable ? (m.join_url ?? d.batch.join_url) : null,
        recording_url: m.recording_url,
        how_to_url: m.how_to_url,
        how_to_hi_url: m.how_to_hi_url,
        points: r.points,
        possible: r.possible,
        attendance:
          a && a.joined_at && a.left_at
            ? {
                joined_at: a.joined_at,
                left_at: a.left_at,
                minutes: a.minutes,
                session_minutes: mins.get(m.id) ?? null,
                stayed: a.stayed_to_end,
              }
            : null,
      }
    }),
    how_points: howPointsWork(d.settings, d.assignments.length > 0),
  }
}
