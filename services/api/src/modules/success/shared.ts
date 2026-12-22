import type { TransactionSql } from 'postgres'
import {
  qualityOf,
  type WorkInput,
  atRisk,
  howPointsWork,
  memberProgress,
  rankMembers,
  sessionWindow,
  successSettings,
  type Graduation,
  type MissionInput,
  type Progress,
  type SuccessSettings,
} from '@ipc/domain'
import {
  stCertificateDesign,
  DEFAULT_ST_CERTIFICATE,
  type StBatch,
  type StMember,
  type StMission,
  type StOverview,
  type StStudentState,
} from '@ipc/contracts'
import { certificateBrief, graduationFor, graduationNumbers, overdueCount, stageOf, studentGraduation } from './graduation'
import { graduationWords } from '@ipc/domain'
import {
  dueOf,
  loadWork,
  studentAssignments,
  workCounts,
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
  /** 0343: the weekly class's Zoom, the join link's code, the list push, the certificate's design (as stored). */
  zoom_meeting_id: string | null
  join_url: string | null
  join_code: string
  ingest_key: string
  ingest_last_at: string | null
  ingest_count: number
  certificate: unknown
}

export type MissionRow = StMission & { batch_id: string }

export interface MemberRow {
  id: string
  name: string
  phone_norm: string | null
  email: string | null
  source: 'sheet' | 'zoom' | 'manual' | 'csv' | 'self'
  paid: boolean
  zoom_aliases: string[]
  linked_at: string | null
  last_seen_at: string | null
  /** When they joined the batch: lives before it are not held against them (0343). */
  created_at: string
  /** Set on a removed student; only loaded when asked for (`removed`). */
  archived_at: string | null
}

/** A certificate as stored (0343). */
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
  /** Set by hand: a sync leaves it (0343). */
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
  /** 0343: the batch's certificates, taken back or not. */
  certificates: CertificateRow[]
}

export const BATCH_COLUMNS = (sql: TransactionSql) => sql`
  b.id, b.company_id, b.program_id, p.name as program_name, p.app_title, b.name,
  to_char(b.starts_on, 'YYYY-MM-DD') as starts_on, b.mission_count, b.status, b.settings,
  b.paid_sheet_url, b.paid_sheet_map, b.paid_synced_at, b.paid_sync_error, b.open_signin, b.zoom_ignore,
  b.zoom_meeting_id, b.join_url, b.join_code, b.ingest_key, b.ingest_last_at, b.ingest_count, b.certificate,
  (select count(*)::int from st_members m where m.batch_id = b.id and m.archived_at is null) as members`

export const MISSION_COLUMNS = (sql: TransactionSql) => sql`
  id, batch_id, number, title, live_at, duration_min, zoom_meeting_id, join_url, recording_url,
  how_to_url, attendance_source, zoom_synced_at, zoom_sync_error,
  (attendance_source is not null or exists (select 1 from st_attendance a where a.mission_id = st_missions.id)) as recorded`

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
    select id, name, phone_norm, email, source, paid, zoom_aliases, linked_at, last_seen_at, created_at, archived_at
      from st_members where batch_id = ${batchId} and (archived_at is null or ${!!opts.removed}) order by name`
  const attendance = await sql<AttendanceDbRow[]>`
    select a.id, a.mission_id, a.member_id, a.zoom_name, a.zoom_email, a.joined_at, a.left_at, a.minutes,
           a.stayed_to_end, a.matched_by, a.by_hand
      from st_attendance a join st_missions m on m.id = a.mission_id
     where m.batch_id = ${batchId}`
  const work = await loadWork(sql, batchId)
  const certificates = await sql<CertificateRow[]>`
    select id, member_id, number, code, name, program_name, batch_name, issued_at, issued_by, name_fixes, revoked_at
      from st_certificates where batch_id = ${batchId}`
  return {
    batch,
    settings: successSettings(batch.settings),
    missions,
    members,
    attendance,
    ...work,
    certificates,
  }
}

/** The batch's certificate design: what is stored, mended, with every missing part at its default. */
export function certificateDesign(raw: unknown) {
  const parsed = stCertificateDesign.safeParse(raw && typeof raw === 'object' ? raw : {})
  return parsed.success ? parsed.data : DEFAULT_ST_CERTIFICATE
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
    certificate: certificateDesign(b.certificate),
  }
}

export function missionOut(m: MissionRow): StMission {
  const { batch_id: _b, ...rest } = m
  return rest
}

const missionInputs = (d: BatchData): MissionInput[] =>
  d.missions.map((m) => ({
    id: m.id,
    number: m.number,
    live_at: m.live_at,
    duration_min: m.duration_min,
    recorded: m.recorded,
  }))

/** One student's assignments as the points engine reads them: due dates, and their passed sends. */
export function workInputs(d: BatchData, memberId: string): WorkInput[] {
  const mine = new Map(
    d.submissions.filter((x) => x.member_id === memberId).map((x) => [x.assignment_id, x]),
  )
  return d.assignments.map((a) => {
    const sub = mine.get(a.id)
    return {
      id: a.id,
      mission_id: a.mission_id,
      due_at: dueOf(d, a),
      passed:
        sub && sub.status === 'passed'
          ? { on_time: sub.on_time, quality: qualityOf(sub.ai_score) }
          : null,
    }
  })
}

export interface Scored {
  member: MemberRow
  progress: Progress
  rank: number
  /** 0343: the way to graduating, open assignments past their deadline, and the certificate they hold. */
  graduation: Graduation
  overdue: number
  certificate: CertificateRow | null
}

/** Every student's progress and rank in a batch. Removed students (loaded only on request) are left out. */
export function scoreBatch(d: BatchData, now: number): Scored[] {
  const missions = missionInputs(d)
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
      return {
        member,
        progress,
        graduation: graduationFor(d, member, progress),
        overdue: overdueCount(d, member.id, now),
        certificate: certs.get(member.id) ?? null,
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
    certificate: s.certificate ? certificateBrief(s.certificate) : null,
    removed_at: s.member.archived_at,
  }
}

const isPastAt = (m: { live_at: string | null }, now: number) =>
  !!m.live_at && new Date(m.live_at).getTime() <= now

/** The admin's overview of a batch. `sheetReader`: the address a private sheet is shared with, when the server has one. */
export function overviewOf(d: BatchData, now: number, zoomConfigured: boolean, sheetReader: string | null = null): StOverview {
  const scored = scoreBatch(d, now)
  const past = d.missions.filter((m) => isPastAt(m, now))
  const students = d.members.length
  const lastPast = past[past.length - 1]
  const rowsOf = (id: string) => d.attendance.filter((a) => a.mission_id === id)
  const last = lastPast
    ? (() => {
        // Came = as the engine counts it: a row marked absent by hand is not "came".
        const rows = rowsOf(lastPast.id).filter((a) => a.member_id && (a.minutes > 0 || a.stayed_to_end))
        const came = rows.length
        return {
          number: lastPast.number,
          came,
          stayed: rows.filter((a) => a.stayed_to_end).length,
          pct: students ? Math.round((came / students) * 100) : 0,
        }
      })()
    : null
  // At risk: missed the last two lives, or two or more assignments past their deadline. Graduates are not.
  const risk = scored
    .filter((s) => !s.certificate && (atRisk(s.progress) || s.overdue >= 2))
    .map((s) => {
      const missed = s.progress.missions
        .filter((m) => m.state === 'missed')
        .slice(-2)
        .map((m) => m.number)
      return {
        id: s.member.id,
        name: s.member.name,
        phone: s.member.phone_norm,
        reason: atRisk(s.progress) ? `Missed missions ${missed.join(' and ')}` : `${s.overdue} assignments overdue`,
      }
    })
  const stages = scored.map((s) => stageOf(s))
  const here = new Set(d.members.filter((m) => !m.archived_at).map((m) => m.id))
  const started = d.missions.filter((m) => isPastAt(m, now))
  const synced = d.missions
    .map((m) => m.zoom_synced_at)
    .filter((x): x is string => !!x)
    .sort()
  return {
    batch: batchOut({ ...d.batch, members: students }),
    week:
      Math.min(d.batch.mission_count, past.length + (past.length < d.missions.length ? 1 : 0)) || 1,
    students,
    linked: d.members.filter((m) => m.linked_at).length,
    last_live: last,
    average_success: scored.length
      ? Math.round(scored.reduce((n, s) => n + s.progress.success_pct, 0) / scored.length)
      : 0,
    unmatched: d.attendance.filter((a) => !a.member_id && a.matched_by !== 'ignored').length,
    at_risk: risk,
    missions: d.missions.map((m) => {
      const rows = rowsOf(m.id)
      const had = rows.length > 0
      return {
        ...missionOut(m),
        registered: students,
        came: had ? rows.filter((a) => a.member_id && (a.minutes > 0 || a.stayed_to_end)).length : null,
        till_end: had ? rows.filter((a) => a.member_id && a.stayed_to_end).length : null,
        unmatched: rows.filter((a) => !a.member_id && a.matched_by !== 'ignored').length,
        past: isPastAt(m, now),
        work: (() => {
          const a = d.assignments.find((x) => x.mission_id === m.id)
          return a ? { id: a.id, due_at: dueOf(d, a), ...workCounts(d, a.id) } : null
        })(),
      }
    }),
    monthly: d.assignments
      .filter((a) => a.kind === 'monthly')
      .map((a) => ({ id: a.id, title: a.title, due_at: dueOf(d, a), ...workCounts(d, a.id) })),
    to_check: d.submissions.filter((x) => x.status === 'needs_review' && here.has(x.member_id)).length,
    mission_now: started[started.length - 1]?.number ?? d.missions[0]?.number ?? null,
    mission_last: d.missions[d.missions.length - 1]?.number ?? null,
    graduation: {
      graduated: stages.filter((x) => x === 'graduated').length,
      waiting: stages.filter((x) => x === 'ready').length,
      close: stages.filter((x) => x === 'close').length,
      behind: stages.filter((x) => x === 'behind').length,
      rule: graduationWords(d.settings.graduation),
    },
    files_bytes: d.submissions
      .filter((x) => x.files.length > 0)
      .reduce((n, x) => n + (x.files_meta ?? []).reduce((m, f) => m + (Number(f.size) || 0), 0), 0),
    sheet_reader: sheetReader,
    zoom: { configured: zoomConfigured, last_synced_at: synced[synced.length - 1] ?? null },
    paid: {
      configured: !!d.batch.paid_sheet_url,
      matched: d.members.filter((m) => m.paid).length,
      synced_at: d.batch.paid_synced_at,
      error: d.batch.paid_sync_error,
    },
  }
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
    assignments: studentAssignments(d, memberId, now),
    missions: d.missions.map((m) => {
      const r = byId.get(m.id)!
      const a = mine.get(m.id)
      // The link to join stays while the live is on, and falls back to the batch's own.
      const joinable = r.state === 'next' || r.state === 'later' || r.state === 'live'
      return {
        number: m.number,
        title: m.title,
        live_at: m.live_at,
        duration_min: m.duration_min,
        state: r.state,
        join_url: joinable ? (m.join_url ?? d.batch.join_url) : null,
        recording_url: m.recording_url,
        how_to_url: m.how_to_url,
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
