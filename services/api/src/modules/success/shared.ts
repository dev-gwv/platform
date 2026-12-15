import type { TransactionSql } from 'postgres'
import {
  qualityOf,
  type WorkInput,
  atRisk,
  howPointsWork,
  memberProgress,
  publicName,
  rankMembers,
  sessionWindow,
  successSettings,
  type MissionInput,
  type Progress,
  type SuccessSettings,
} from '@ipc/domain'
import type {
  StBatch,
  StLeaders,
  StMember,
  StMission,
  StOverview,
  StStudentState,
} from '@ipc/contracts'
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
}

export const BATCH_COLUMNS = (sql: TransactionSql) => sql`
  b.id, b.company_id, b.program_id, p.name as program_name, p.app_title, b.name,
  to_char(b.starts_on, 'YYYY-MM-DD') as starts_on, b.mission_count, b.status, b.settings,
  b.paid_sheet_url, b.paid_sheet_map, b.paid_synced_at, b.paid_sync_error, b.open_signin, b.zoom_ignore,
  (select count(*)::int from st_members m where m.batch_id = b.id and m.archived_at is null) as members`

export const MISSION_COLUMNS = (sql: TransactionSql) => sql`
  id, batch_id, number, title, live_at, duration_min, zoom_meeting_id, join_url, recording_url,
  how_to_url, attendance_source, zoom_synced_at, zoom_sync_error`

/** Everything about one batch, or null. RLS decides whose under withUser; the caller does under withService. */
export async function loadBatch(sql: TransactionSql, batchId: string): Promise<BatchData | null> {
  const [batch] = await sql<BatchRow[]>`
    select ${BATCH_COLUMNS(sql)} from st_batches b join st_programs p on p.id = b.program_id where b.id = ${batchId}`
  if (!batch) return null
  const missions = await sql<
    MissionRow[]
  >`select ${MISSION_COLUMNS(sql)} from st_missions where batch_id = ${batchId} order by number`
  const members = await sql<MemberRow[]>`
    select id, name, phone_norm, email, source, paid, zoom_aliases, linked_at, last_seen_at
      from st_members where batch_id = ${batchId} and archived_at is null order by name`
  const attendance = await sql<AttendanceDbRow[]>`
    select a.id, a.mission_id, a.member_id, a.zoom_name, a.zoom_email, a.joined_at, a.left_at, a.minutes,
           a.stayed_to_end, a.matched_by
      from st_attendance a join st_missions m on m.id = a.mission_id
     where m.batch_id = ${batchId}`
  const work = await loadWork(sql, batchId)
  return {
    batch,
    settings: successSettings(batch.settings),
    missions,
    members,
    attendance,
    ...work,
  }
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
}

/** Every student's progress and rank in a batch. */
export function scoreBatch(d: BatchData, now: number): Scored[] {
  const missions = missionInputs(d)
  const byMember = new Map<string, AttendanceDbRow[]>()
  for (const a of d.attendance)
    if (a.member_id) byMember.set(a.member_id, [...(byMember.get(a.member_id) ?? []), a])
  const scored = d.members.map((member) => ({
    member,
    progress: memberProgress(
      d.settings,
      missions,
      byMember.get(member.id) ?? [],
      now,
      workInputs(d, member.id),
    ),
  }))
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
  }
}

const isPastAt = (m: { live_at: string | null }, now: number) =>
  !!m.live_at && new Date(m.live_at).getTime() <= now

/** The admin's overview of a batch. */
export function overviewOf(d: BatchData, now: number, zoomConfigured: boolean): StOverview {
  const scored = scoreBatch(d, now)
  const past = d.missions.filter((m) => isPastAt(m, now))
  const students = d.members.length
  const lastPast = past[past.length - 1]
  const rowsOf = (id: string) => d.attendance.filter((a) => a.mission_id === id)
  const last = lastPast
    ? (() => {
        const rows = rowsOf(lastPast.id).filter((a) => a.member_id)
        const came = rows.length
        return {
          number: lastPast.number,
          came,
          stayed: rows.filter((a) => a.stayed_to_end).length,
          pct: students ? Math.round((came / students) * 100) : 0,
        }
      })()
    : null
  const risk = scored
    .filter((s) => atRisk(s.progress))
    .map((s) => {
      const missed = s.progress.missions
        .filter((m) => m.state === 'missed')
        .slice(-2)
        .map((m) => m.number)
      return {
        id: s.member.id,
        name: s.member.name,
        phone: s.member.phone_norm,
        reason: `Missed missions ${missed.join(' and ')}`,
      }
    })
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
        came: had ? rows.filter((a) => a.member_id).length : null,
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
    to_check: d.submissions.filter((x) => x.status === 'needs_review').length,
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
    assignments: studentAssignments(d, memberId, now),
    missions: d.missions.map((m) => {
      const r = byId.get(m.id)!
      const a = mine.get(m.id)
      const past = isPastAt(m, now)
      return {
        number: m.number,
        title: m.title,
        live_at: m.live_at,
        duration_min: m.duration_min,
        state: r.state,
        // The join link only while the live is still to come.
        join_url: past ? null : m.join_url,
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

export interface LeaderInput {
  /** The same person across batches: their number, else their member id. */
  key: string
  name: string
  points: number
  attended: number
  past: number
  you: boolean
}

/**
 * The leaderboard as a student may see it: a first name and a last initial,
 * points and attendance. Nothing else about anyone leaves the server.
 */
export function leadersOf(
  inputs: ReadonlyArray<LeaderInput>,
  scope: 'batch' | 'all',
  batchName: string,
  howPoints: string[],
): StLeaders {
  const merged = new Map<string, LeaderInput>()
  for (const i of inputs) {
    const prev = merged.get(i.key)
    merged.set(
      i.key,
      prev
        ? {
            ...prev,
            points: prev.points + i.points,
            attended: prev.attended + i.attended,
            past: prev.past + i.past,
            you: prev.you || i.you,
          }
        : { ...i },
    )
  }
  const ranked = rankMembers([...merged.values()].map((m) => ({ ...m, id: m.key })))
  return {
    scope,
    batch_name: batchName,
    rows: ranked.map((r) => {
      const shown = publicName(r.name)
      return {
        rank: r.rank,
        name: shown,
        initials: initials(shown),
        points: r.points,
        attended: r.attended,
        past: r.past,
        you: r.you,
      }
    }),
    how_points: howPoints,
  }
}

/** One batch's students as leaderboard inputs. */
export function leaderInputs(d: BatchData, memberId: string | null, now: number): LeaderInput[] {
  const you = memberId ? (d.members.find((m) => m.id === memberId)?.phone_norm ?? null) : null
  return scoreBatch(d, now).map((s) => ({
    key: s.member.phone_norm ?? s.member.id,
    name: s.member.name,
    points: s.progress.points,
    attended: s.progress.attended,
    past: s.progress.past,
    you: s.member.id === memberId || (!!you && s.member.phone_norm === you),
  }))
}
