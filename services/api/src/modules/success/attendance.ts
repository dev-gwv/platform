import type { TransactionSql } from 'postgres'
import {
  aliasFor,
  attendanceRows,
  deviceName,
  matchPeople,
  mergeVisits,
  rowPersonKeys,
  sessionWindow,
  ZOOM_NAME_JOIN,
  type AttendancePart,
  type AttendanceRow,
  type MatchedPerson,
  type Registrant,
  type SessionWindow,
  type StayedRule,
  type ZoomVisit,
} from '@ipc/domain'
import type { StAttendanceRow } from '@ipc/contracts'
import { loadBatch, MISSION_COLUMNS, missionOut, sessionMinutes, type BatchData, type MissionRow } from './shared'
import { missionWindows, recount, rememberAlias, rememberIgnored } from './attendance-link'

export {
  linkAttendance,
  mergeRows,
  recount,
  relinks,
  relinkUnmatched,
  rememberAlias,
  rememberIgnored,
  rowAlias,
  unignore,
  type LinkOptions,
  type RowTimes,
} from './attendance-link'

/**
 * A mission's attendance (0324, rebuilt in 0344): what a Zoom read or a Zoom
 * file becomes, marks made by hand that every later read leaves alone, and
 * the view the admin's dialog reads. Whose row is whose -- linking a name, a
 * second device folded into the student's one row, rows nobody could match
 * looked at again -- is in attendance-link.ts.
 */

// ── A Zoom read or file, made ready ────────────────────────────────────

export interface Prepared {
  people: MatchedPerson[]
  rows: AttendanceRow[]
  /** The session as it really ran; `moved` when the class was held at another time than the mission says. */
  window: SessionWindow | null
  /** What this save should remember for next week: only links the admin made just now, never a device's name. */
  remember: { aliases: { member_id: string; alias: string }[]; ignores: string[] }
}

type Link = string | null

/**
 * Links made by hand on this mission before: a Zoom name linked to a student
 * (also "for this mission only", and a device's name nobody remembers),
 * marked not a student, or taken off a student ("Not this student · ask me
 * again": `ask`). A re-read keeps them, each for the very person the row
 * stands for (`rowPersonKeys`): a "no" said to "iPhone" with an email is not
 * said to another student's "iPhone" in the same class.
 */
export function carriedLinks(d: Pick<BatchData, 'attendance' | 'members'>, missionId: string | undefined): Map<string, string> {
  const out = new Map<string, string>()
  if (!missionId) return out
  const here = new Set(d.members.filter((m) => !m.archived_at).map((m) => m.id))
  for (const a of d.attendance) {
    if (a.mission_id !== missionId) continue
    const byName = (a.zoom_name ?? '').includes(ZOOM_NAME_JOIN)
    const to =
      a.member_id && here.has(a.member_id) && (a.matched_by === 'manual' || byName)
        ? a.member_id
        : !a.member_id && a.matched_by === 'ignored'
          ? 'ignore'
          : !a.member_id && a.matched_by === 'manual'
            ? 'ask'
            : null
    if (to) for (const key of rowPersonKeys(a.zoom_name, a.zoom_email)) out.set(key, to)
  }
  return out
}

/**
 * Match Zoom's visits to the batch's students and work out each row.
 * `links` is what the admin picked for people nobody could match (key ->
 * student, 'ignore' = not a student, null = leave them to link); links made
 * on this mission before are kept unless the admin picks again.
 */
export function prepareAttendance(
  d: BatchData,
  mission: Pick<MissionRow, 'live_at' | 'duration_min'> & { id?: string },
  visits: ReadonlyArray<ZoomVisit>,
  registrants: ReadonlyArray<Registrant> = [],
  links: Record<string, Link> = {},
): Prepared {
  const valid = new Set(d.members.filter((m) => !m.archived_at).map((m) => m.id))
  const carried = carriedLinks(d, mission.id)
  const remember: Prepared['remember'] = { aliases: [], ignores: [] }
  const people = matchPeople(mergeVisits(visits), d.members, registrants, d.batch.zoom_ignore ?? []).map((p): MatchedPerson => {
    const picked = Object.prototype.hasOwnProperty.call(links, p.key)
    const to = picked ? links[p.key] : carried.get(p.key)
    if (to === undefined) return p
    // Someone said "not this student" (before, or just now for a name that matched by itself): it
    // stays to link as 'manual' with no student, so nothing gives it back until a person picks again.
    if (!picked && to === 'ask') return { ...p, member_id: null, matched_by: 'manual' }
    if (to === null) return { ...p, member_id: null, matched_by: p.member_id ? 'manual' : null }
    const alias = aliasFor(p)
    const keep = picked && !!alias && !deviceName(alias)
    if (to === 'ignore') {
      if (keep) remember.ignores.push(alias)
      return { ...p, member_id: null, matched_by: 'ignored' }
    }
    if (!valid.has(to)) return p
    if (keep) remember.aliases.push({ member_id: to, alias })
    return { ...p, member_id: to, matched_by: 'manual' }
  })
  return {
    people,
    rows: attendanceRows(people, mission, d.settings.stayed),
    window: sessionWindow(
      mission.live_at,
      mission.duration_min,
      people.flatMap((p) => p.visits),
    ),
    remember,
  }
}

/** The Zoom names a row was joined from, as the dialog reads them (none for a row of one). */
export const partsOut = (parts: ReadonlyArray<AttendancePart> | null | undefined): StAttendanceRow['parts'] =>
  (parts ?? []).map((p) => ({ name: p.zoom_name, email: p.zoom_email, joined_at: p.joined_at, left_at: p.left_at, minutes: p.minutes }))

/** Preview rows for the admin, named. A student marked by hand keeps their mark: the row says so. */
export function previewRows(d: BatchData, p: Prepared, missionId?: string): StAttendanceRow[] {
  const names = new Map(d.members.map((m) => [m.id, m.name]))
  const hand = new Map(d.attendance.filter((a) => a.by_hand && a.member_id && a.mission_id === missionId).map((a) => [a.member_id!, a]))
  return p.rows
    .map((r) => {
      const mark = r.member_id ? hand.get(r.member_id) : undefined
      return {
        key: r.key,
        member_id: r.member_id,
        member_name: r.member_id ? (names.get(r.member_id) ?? null) : null,
        zoom_name: r.zoom_name,
        zoom_email: r.zoom_email,
        joined_at: r.joined_at,
        left_at: r.left_at,
        minutes: mark ? mark.minutes : r.minutes,
        stayed_to_end: mark ? mark.stayed_to_end : r.stayed_to_end,
        matched_by: r.matched_by,
        by_hand: !!mark,
        parts: partsOut(r.parts),
      }
    })
    .sort((a, b) => Number(!!a.member_id) - Number(!!b.member_id) || a.zoom_name.localeCompare(b.zoom_name))
}

/**
 * Replace a mission's attendance with these rows. Marks made by hand stay:
 * only rows that are not by hand are deleted, and nothing is added for a
 * student who has a hand mark (the Zoom part of their row -- the name, the
 * times and the names it was joined from -- follows the new read, so Undo
 * goes back to what Zoom said).
 */
export async function saveAttendance(
  sql: TransactionSql,
  companyId: string,
  missionId: string,
  p: Prepared,
  source: 'csv' | 'zoom',
): Promise<void> {
  const marked = new Set(
    (await sql<{ member_id: string | null }[]>`select member_id from st_attendance where mission_id = ${missionId} and by_hand`)
      .map((r) => r.member_id)
      .filter((id): id is string => !!id),
  )
  await sql`delete from st_attendance where mission_id = ${missionId} and not by_hand`
  await sql`
    update st_attendance set zoom_name = null, zoom_email = null, zoom_phone = null, joined_at = null, left_at = null, parts = null
     where mission_id = ${missionId} and by_hand`
  for (const r of p.rows) {
    // A phone and a laptop on one row: each is kept, so a wrong one can be taken off again.
    const parts = r.parts && r.parts.length > 1 ? sql.json(r.parts.slice(0, 50) as never) : null
    if (r.member_id && marked.has(r.member_id)) {
      await sql`
        update st_attendance set zoom_name = ${r.zoom_name.slice(0, 200)}, zoom_email = ${r.zoom_email?.slice(0, 200) ?? null},
               zoom_phone = ${r.zoom_phone}, joined_at = ${r.joined_at}, left_at = ${r.left_at}, parts = ${parts}::jsonb
         where mission_id = ${missionId} and member_id = ${r.member_id} and by_hand`
      continue
    }
    await sql`
      insert into st_attendance (company_id, mission_id, member_id, zoom_name, zoom_email, zoom_phone, joined_at, left_at,
                                 minutes, stayed_to_end, matched_by, source, parts)
      values (${companyId}, ${missionId}, ${r.member_id}, ${r.zoom_name.slice(0, 200)}, ${r.zoom_email?.slice(0, 200) ?? null},
              ${r.zoom_phone}, ${r.joined_at}, ${r.left_at}, ${r.minutes}, ${r.stayed_to_end}, ${r.matched_by}, ${source}, ${parts}::jsonb)
      -- Marked by hand by someone else in this very moment: their mark stands.
      on conflict do nothing`
  }
  for (const alias of p.remember.ignores) await rememberIgnored(sql, missionId, alias)
  for (const a of p.remember.aliases) await rememberAlias(sql, a.member_id, a.alias)
  await sql`
    update st_missions set attendance_source = ${source},
           zoom_synced_at = case when ${source} = 'zoom' then now() else zoom_synced_at end,
           zoom_sync_error = null
     where id = ${missionId}`
}

// ── Marks by hand ──────────────────────────────────────────────────────

/** Came (and stayed), left early, or absent, as the numbers a row holds. */
export function handValues(mark: 'present' | 'left' | 'absent', durationMin: number): { minutes: number; stayed_to_end: boolean } {
  if (mark === 'present') return { minutes: Math.min(1440, Math.max(1, durationMin)), stayed_to_end: true }
  if (mark === 'left') return { minutes: Math.max(1, Math.round(durationMin / 2)), stayed_to_end: false }
  return { minutes: 0, stayed_to_end: false }
}

/** Mark one student by hand, or undo the mark. `false` when the student is not in this mission's batch. */
export async function markByHand(
  sql: TransactionSql,
  m: Pick<MissionRow, 'id' | 'batch_id' | 'duration_min'> & { company_id: string },
  memberId: string,
  mark: 'present' | 'left' | 'absent' | 'clear',
  rule: StayedRule,
): Promise<boolean> {
  const [s] = await sql`select 1 from st_members where id = ${memberId} and batch_id = ${m.batch_id} and archived_at is null`
  if (!s) return false
  if (mark === 'clear') {
    const [row] = await sql<{ id: string; joined_at: string | null; left_at: string | null }[]>`
      select id, joined_at, left_at from st_attendance where mission_id = ${m.id} and member_id = ${memberId} and by_hand`
    if (!row) return true
    if (!row.joined_at || !row.left_at) {
      await sql`delete from st_attendance where id = ${row.id}`
      return true
    }
    const w = (await missionWindows(sql, [m.id])).get(m.id) ?? null
    const c = recount({ joined_at: row.joined_at, left_at: row.left_at }, w, rule)
    await sql`update st_attendance set minutes = ${c.minutes}, stayed_to_end = ${c.stayed_to_end}, by_hand = false where id = ${row.id}`
    return true
  }
  const v = handValues(mark, m.duration_min)
  // A student Zoom saw keeps their row and Zoom's times; only the mark changes.
  await sql`
    insert into st_attendance (company_id, mission_id, member_id, minutes, stayed_to_end, matched_by, source, by_hand)
    values (${m.company_id}, ${m.id}, ${memberId}, ${v.minutes}, ${v.stayed_to_end}, 'manual', 'manual', true)
    on conflict (mission_id, member_id) where member_id is not null do update
      set minutes = excluded.minutes, stayed_to_end = excluded.stayed_to_end, matched_by = 'manual', by_hand = true`
  return true
}

/**
 * "Done · everyone else did not come": every student without a row is marked
 * absent by hand, and the mission's attendance counts as in. Not a student
 * who joined the batch after the class was over: for them it is "Before you
 * joined", and a row here would turn it into a miss (their own row always
 * counts). Returns how many were marked.
 */
export async function closeByHand(
  sql: TransactionSql,
  m: Pick<MissionRow, 'id' | 'batch_id' | 'live_at' | 'duration_min'> & { company_id: string },
): Promise<number> {
  const rows = await sql`
    insert into st_attendance (company_id, mission_id, member_id, minutes, stayed_to_end, matched_by, source, by_hand)
    select ${m.company_id}, ${m.id}, s.id, 0, false, 'manual', 'manual', true
      from st_members s
     where s.batch_id = ${m.batch_id} and s.archived_at is null
       and s.created_at <= ${m.live_at}::timestamptz + make_interval(mins => ${m.duration_min})
       and not exists (select 1 from st_attendance a where a.mission_id = ${m.id} and a.member_id = s.id)
    on conflict do nothing
    returning id`
  await sql`update st_missions set attendance_source = coalesce(attendance_source, 'manual'), zoom_sync_error = null where id = ${m.id}`
  return rows.length
}

// ── The attendance view ────────────────────────────────────────────────

/** Did this student join the batch after the class was over? Then it never counts against them (the engine's own test). */
export const joinedAfter = (m: Pick<MissionRow, 'live_at' | 'duration_min'>, joinedAt: string): boolean =>
  !!m.live_at && new Date(joinedAt).getTime() > new Date(m.live_at).getTime() + m.duration_min * 60_000

/**
 * A mission's attendance as the admin's dialog reads it: every row, who has
 * none (and whether the class was before they joined), and the names set
 * aside. `parts`: the Zoom names each joined row keeps, by row id.
 */
export function viewOf(d: BatchData, m: MissionRow, parts: ReadonlyMap<string, AttendancePart[]> = new Map()) {
  const here = d.members.filter((x) => !x.archived_at)
  const names = new Map(here.map((x) => [x.id, x.name]))
  const rows = d.attendance.filter((a) => a.mission_id === m.id && (!a.member_id || names.has(a.member_id)))
  const has = new Set(rows.map((a) => a.member_id))
  const rank = (a: { member_id: string | null; matched_by: string | null }) => (a.member_id ? 1 : a.matched_by === 'ignored' ? 2 : 0)
  return {
    mission: missionOut(m),
    rows: rows
      .map((a) => ({
        key: a.id,
        member_id: a.member_id,
        member_name: a.member_id ? (names.get(a.member_id) ?? null) : null,
        zoom_name: a.zoom_name ?? '',
        zoom_email: a.zoom_email,
        joined_at: a.joined_at,
        left_at: a.left_at,
        minutes: a.minutes,
        stayed_to_end: a.stayed_to_end,
        matched_by: a.matched_by,
        by_hand: a.by_hand,
        parts: partsOut(parts.get(a.id)),
      }))
      .sort((a, b) => rank(a) - rank(b) || (a.member_name ?? a.zoom_name).localeCompare(b.member_name ?? b.zoom_name)),
    absent: here.filter((x) => !has.has(x.id)).map((x) => ({ id: x.id, name: x.name, joined_after: joinedAfter(m, x.created_at) })),
    session_minutes: sessionMinutes(d).get(m.id) ?? null,
    ignored: d.batch.zoom_ignore ?? [],
  }
}

/** The view for one mission of this studio, or null when it is not theirs. */
export async function attendanceView(sql: TransactionSql, missionId: string, companyId: string) {
  const [m] = await sql<MissionRow[]>`select ${MISSION_COLUMNS(sql)} from st_missions where id = ${missionId} and company_id = ${companyId}`
  const d = m ? await loadBatch(sql, m.batch_id) : null
  if (!m || !d) return null
  const joined = await sql<{ id: string; parts: AttendancePart[] }[]>`
    select id, parts from st_attendance where mission_id = ${missionId} and parts is not null`
  return viewOf(d, m, new Map(joined.map((r) => [r.id, r.parts])))
}
