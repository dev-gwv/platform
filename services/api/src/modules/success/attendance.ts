import type { TransactionSql } from 'postgres'
import {
  aliasFor,
  attendanceRows,
  deviceName,
  matchPeople,
  mergeVisits,
  minutesWithin,
  normName,
  rowPersonKeys,
  sessionWindow,
  stayedTillEnd,
  zoomNameParts,
  ZOOM_NAME_JOIN,
  type AttendanceRow,
  type MatchedBy,
  type MatchedPerson,
  type MatchMember,
  type Registrant,
  type SessionWindow,
  type StayedRule,
  type ZoomVisit,
} from '@ipc/domain'
import type { StAttendanceRow } from '@ipc/contracts'
import { loadBatch, MISSION_COLUMNS, missionOut, sessionMinutes, type BatchData, type MissionRow } from './shared'

/**
 * A mission's attendance (0324, rebuilt in 0343): what a Zoom read or a Zoom
 * file becomes, marks made by hand that every later read leaves alone, a
 * second device folded into the student's one row, and rows nobody could
 * match looked at again whenever the student list changes.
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
 * (also "for this mission only", and a device's name nobody remembers), or
 * marked not a student. A re-read keeps them.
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
    if (to === null) return { ...p, member_id: null, matched_by: null }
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
      }
    })
    .sort((a, b) => Number(!!a.member_id) - Number(!!b.member_id) || a.zoom_name.localeCompare(b.zoom_name))
}

/**
 * Replace a mission's attendance with these rows. Marks made by hand stay:
 * only rows that are not by hand are deleted, and nothing is added for a
 * student who has a hand mark (the Zoom part of their row -- the name and the
 * times -- follows the new read, so Undo goes back to what Zoom said).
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
    update st_attendance set zoom_name = null, zoom_email = null, zoom_phone = null, joined_at = null, left_at = null
     where mission_id = ${missionId} and by_hand`
  for (const r of p.rows) {
    if (r.member_id && marked.has(r.member_id)) {
      await sql`
        update st_attendance set zoom_name = ${r.zoom_name.slice(0, 200)}, zoom_email = ${r.zoom_email?.slice(0, 200) ?? null},
               zoom_phone = ${r.zoom_phone}, joined_at = ${r.joined_at}, left_at = ${r.left_at}
         where mission_id = ${missionId} and member_id = ${r.member_id} and by_hand`
      continue
    }
    await sql`
      insert into st_attendance (company_id, mission_id, member_id, zoom_name, zoom_email, zoom_phone, joined_at, left_at,
                                 minutes, stayed_to_end, matched_by, source)
      values (${companyId}, ${missionId}, ${r.member_id}, ${r.zoom_name.slice(0, 200)}, ${r.zoom_email?.slice(0, 200) ?? null},
              ${r.zoom_phone}, ${r.joined_at}, ${r.left_at}, ${r.minutes}, ${r.stayed_to_end}, ${r.matched_by}, ${source})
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

// ── Names remembered for next week ─────────────────────────────────────

export async function rememberAlias(sql: TransactionSql, memberId: string, alias: string): Promise<void> {
  if (!alias || deviceName(alias)) return
  await sql`
    update st_members set zoom_aliases = (select array_agg(distinct a) from unnest(zoom_aliases || ${[alias.slice(0, 200)]}::text[]) a)
     where id = ${memberId} and not (${alias} = any (zoom_aliases)) and cardinality(zoom_aliases) < 20`
}

async function forgetAlias(sql: TransactionSql, memberId: string, alias: string): Promise<void> {
  if (!alias) return
  await sql`update st_members set zoom_aliases = array_remove(zoom_aliases, ${alias}) where id = ${memberId} and ${alias} = any (zoom_aliases)`
}

/** A Zoom name an admin said is not a student: not offered for linking again in this batch. */
export async function rememberIgnored(sql: TransactionSql, missionId: string, alias: string): Promise<void> {
  if (!alias || deviceName(alias)) return
  await sql`
    update st_batches b set zoom_ignore = (select array_agg(distinct a) from unnest(b.zoom_ignore || ${[alias.slice(0, 200)]}::text[]) a)
      from st_missions m
     where m.id = ${missionId} and b.id = m.batch_id and not (${alias} = any (b.zoom_ignore)) and cardinality(b.zoom_ignore) < 200`
}

async function forgetIgnored(sql: TransactionSql, batchId: string, alias: string): Promise<void> {
  if (!alias) return
  await sql`update st_batches set zoom_ignore = array_remove(zoom_ignore, ${alias}) where id = ${batchId} and ${alias} = any (zoom_ignore)`
}

/** The name a stored row is remembered by: its email, else its (first) Zoom name. */
export function rowAlias(a: { zoom_name: string | null; zoom_email: string | null }): string {
  if (a.zoom_email?.trim()) return a.zoom_email.trim().toLowerCase()
  return normName(zoomNameParts((a.zoom_name ?? '').split(ZOOM_NAME_JOIN)[0] ?? '').name)
}

/**
 * Take a name back off the batch's "not a student" list: its rows go back to
 * "Who is this?" and are matched again. Returns the list as it now stands.
 */
export async function unignore(sql: TransactionSql, batchId: string, name: string): Promise<string[]> {
  const alias = name.trim().toLowerCase()
  await sql`
    update st_batches set zoom_ignore = array(select a from unnest(zoom_ignore) a where lower(trim(a)) <> ${alias})
     where id = ${batchId}`
  const rows = await sql<{ id: string; zoom_name: string | null; zoom_email: string | null }[]>`
    select a.id, a.zoom_name, a.zoom_email from st_attendance a join st_missions m on m.id = a.mission_id
     where m.batch_id = ${batchId} and a.member_id is null and a.matched_by = 'ignored'`
  const back = rows.filter((r) => rowAlias(r) === alias || normName(r.zoom_name) === alias).map((r) => r.id)
  if (back.length) {
    await sql`update st_attendance set matched_by = null where id = any(${back}::uuid[])`
    await relinkUnmatched(sql, batchId, 'all')
  }
  const [b] = await sql<{ zoom_ignore: string[] }[]>`select zoom_ignore from st_batches where id = ${batchId}`
  return b?.zoom_ignore ?? []
}

// ── Marks by hand, and one student on two devices ──────────────────────

/** Came (and stayed), left early, or absent, as the numbers a row holds. */
export function handValues(mark: 'present' | 'left' | 'absent', durationMin: number): { minutes: number; stayed_to_end: boolean } {
  if (mark === 'present') return { minutes: Math.min(1440, Math.max(1, durationMin)), stayed_to_end: true }
  if (mark === 'left') return { minutes: Math.max(1, Math.round(durationMin / 2)), stayed_to_end: false }
  return { minutes: 0, stayed_to_end: false }
}

export interface RowTimes {
  joined_at: string | null
  left_at: string | null
  minutes: number
  stayed_to_end: boolean
  by_hand: boolean
}

const ms = (iso: string | null) => (iso ? new Date(iso).getTime() : NaN)

/**
 * Two rows of one student in one class (a phone and a laptop) as one: from
 * the earliest join to the latest leave; the minutes of both, never more than
 * that span or than the class itself; stayed if either did. A mark made by
 * hand wins: its minutes and "stayed" stand (`keep` first, when both are).
 */
export function mergeRows(keep: RowTimes, other: RowTimes, sessionMin: number | null): RowTimes {
  const joins = [ms(keep.joined_at), ms(other.joined_at)].filter(Number.isFinite)
  const leaves = [ms(keep.left_at), ms(other.left_at)].filter(Number.isFinite)
  const from = joins.length ? Math.min(...joins) : null
  const to = leaves.length ? Math.max(...leaves) : null
  const times = { joined_at: from === null ? null : new Date(from).toISOString(), left_at: to === null ? null : new Date(to).toISOString() }
  const hand = keep.by_hand ? keep : other.by_hand ? other : null
  if (hand) return { ...times, minutes: hand.minutes, stayed_to_end: hand.stayed_to_end, by_hand: true }
  let minutes = keep.minutes + other.minutes
  if (from !== null && to !== null) minutes = Math.min(minutes, Math.max(0, Math.round((to - from) / 60_000)))
  if (sessionMin !== null && sessionMin > 0) minutes = Math.min(minutes, sessionMin)
  return { ...times, minutes: Math.min(1440, minutes), stayed_to_end: keep.stayed_to_end || other.stayed_to_end, by_hand: false }
}

/** A row's minutes and "stayed" worked out again from its own times (after a hand mark is undone). */
export function recount(row: { joined_at: string; left_at: string }, w: SessionWindow | null, rule: StayedRule): { minutes: number; stayed_to_end: boolean } {
  const visit = [{ joined_at: row.joined_at, left_at: row.left_at }]
  if (!w) return { minutes: Math.min(1440, Math.max(0, Math.round((ms(row.left_at) - ms(row.joined_at)) / 60_000))), stayed_to_end: false }
  return { minutes: Math.min(1440, minutesWithin(visit, w.start, w.end)), stayed_to_end: stayedTillEnd(visit, w, rule) }
}

/** Each mission's session as it really ran, from the times its rows hold. */
async function missionWindows(sql: TransactionSql, missionIds: string[]): Promise<Map<string, SessionWindow | null>> {
  const out = new Map<string, SessionWindow | null>()
  if (!missionIds.length) return out
  const missions = await sql<{ id: string; live_at: string | null; duration_min: number }[]>`
    select id, live_at, duration_min from st_missions where id = any(${missionIds}::uuid[])`
  const times = await sql<{ mission_id: string; joined_at: string; left_at: string }[]>`
    select mission_id, joined_at, left_at from st_attendance
     where mission_id = any(${missionIds}::uuid[]) and joined_at is not null and left_at is not null`
  for (const m of missions) {
    const visits = times.filter((t) => t.mission_id === m.id)
    out.set(m.id, visits.length ? sessionWindow(m.live_at, m.duration_min, visits) : null)
  }
  return out
}

const lengthOf = (w: SessionWindow | null | undefined): number | null => (w ? Math.round((w.end - w.start) / 60_000) : null)

interface StoredRow extends RowTimes {
  id: string
  mission_id: string
  zoom_name: string | null
  zoom_email: string | null
  zoom_phone: string | null
}

const joinNames = (a: string | null, b: string | null): string | null => {
  const names = [...new Set([...(a ?? '').split(ZOOM_NAME_JOIN), ...(b ?? '').split(ZOOM_NAME_JOIN)].map((s) => s.trim()).filter(Boolean))]
  return names.length ? names.join(ZOOM_NAME_JOIN).slice(0, 200) : null
}

/** Give a row to a student. When they already have one for that mission the two become one (see mergeRows). */
async function attach(sql: TransactionSql, a: StoredRow, memberId: string, how: MatchedBy, sessionMin: number | null): Promise<'linked' | 'merged'> {
  const [b] = await sql<StoredRow[]>`
    select id, mission_id, zoom_name, zoom_email, zoom_phone, joined_at, left_at, minutes, stayed_to_end, by_hand
      from st_attendance where mission_id = ${a.mission_id} and member_id = ${memberId} and id <> ${a.id}`
  if (!b) {
    await sql`update st_attendance set member_id = ${memberId}, matched_by = ${how} where id = ${a.id}`
    return 'linked'
  }
  const m = mergeRows(b, a, sessionMin)
  // The second device's name stays on the row ("Priya Shah + iPhone"), so a re-read knows whose it is.
  const email = b.zoom_email ?? a.zoom_email
  const extra = a.zoom_email && b.zoom_email && a.zoom_email !== b.zoom_email ? a.zoom_email : null
  await sql`delete from st_attendance where id = ${a.id}`
  await sql`
    update st_attendance set joined_at = ${m.joined_at}, left_at = ${m.left_at}, minutes = ${m.minutes}, stayed_to_end = ${m.stayed_to_end},
           by_hand = ${m.by_hand}, zoom_name = ${joinNames(joinNames(b.zoom_name, a.zoom_name), extra)}, zoom_email = ${email},
           zoom_phone = ${b.zoom_phone ?? a.zoom_phone}
     where id = ${b.id}`
  return 'merged'
}

/**
 * Link one row to a student, mark it "not a student", or put it back to
 * "Who is this?". `remember: false` = for this mission only. Moving a row
 * from one student to another takes the name off the first.
 */
export async function linkAttendance(
  sql: TransactionSql,
  companyId: string,
  rowId: string,
  to: string | null,
  opts: { ignore: boolean; remember: boolean },
  rule: (batchId: string) => Promise<StayedRule>,
): Promise<'missing' | { batch_id: string; merged: boolean }> {
  const [a] = await sql<(StoredRow & { member_id: string | null; matched_by: MatchedBy | null; batch_id: string })[]>`
    select a.id, a.mission_id, a.member_id, a.matched_by, a.zoom_name, a.zoom_email, a.zoom_phone, a.joined_at, a.left_at,
           a.minutes, a.stayed_to_end, a.by_hand, m.batch_id
      from st_attendance a join st_missions m on m.id = a.mission_id
     where a.id = ${rowId} and a.company_id = ${companyId}`
  if (!a) return 'missing'
  const alias = rowAlias(a)
  const keep = opts.remember && !!alias && !deviceName(alias)
  const was = a.member_id
  if (to) {
    const [s] = await sql`select 1 from st_members where id = ${to} and batch_id = ${a.batch_id} and archived_at is null`
    if (!s) return 'missing'
    let merged = false
    if (was !== to) {
      const w = (await missionWindows(sql, [a.mission_id])).get(a.mission_id)
      merged = (await attach(sql, a, to, 'manual', lengthOf(w))) === 'merged'
      if (was) await forgetAlias(sql, was, alias)
    }
    if (keep) {
      await rememberAlias(sql, to, alias)
      await forgetIgnored(sql, a.batch_id, alias)
    }
    return { batch_id: a.batch_id, merged }
  }
  if (a.by_hand && (!a.joined_at || !a.left_at)) {
    // A mark made by hand for someone Zoom never saw has nothing left once it is taken off the student.
    await sql`delete from st_attendance where id = ${a.id}`
  } else {
    let count = { minutes: a.minutes, stayed_to_end: a.stayed_to_end }
    if (a.by_hand && a.joined_at && a.left_at) {
      const w = (await missionWindows(sql, [a.mission_id])).get(a.mission_id) ?? null
      count = recount({ joined_at: a.joined_at, left_at: a.left_at }, w, await rule(a.batch_id))
    }
    await sql`
      update st_attendance set member_id = null, matched_by = ${opts.ignore ? 'ignored' : null}, by_hand = false,
             minutes = ${count.minutes}, stayed_to_end = ${count.stayed_to_end}
       where id = ${a.id}`
  }
  if (was) await forgetAlias(sql, was, alias)
  if (opts.ignore) {
    if (keep) await rememberIgnored(sql, a.mission_id, alias)
  } else if (keep && a.matched_by === 'ignored') await forgetIgnored(sql, a.batch_id, alias)
  return { batch_id: a.batch_id, merged: false }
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
 * absent by hand, and the mission's attendance counts as in. Returns how many.
 */
export async function closeByHand(sql: TransactionSql, m: Pick<MissionRow, 'id' | 'batch_id'> & { company_id: string }): Promise<number> {
  const rows = await sql`
    insert into st_attendance (company_id, mission_id, member_id, minutes, stayed_to_end, matched_by, source, by_hand)
    select ${m.company_id}, ${m.id}, s.id, 0, false, 'manual', 'manual', true
      from st_members s
     where s.batch_id = ${m.batch_id} and s.archived_at is null
       and not exists (select 1 from st_attendance a where a.mission_id = ${m.id} and a.member_id = s.id)
    on conflict do nothing
    returning id`
  await sql`update st_missions set attendance_source = coalesce(attendance_source, 'manual'), zoom_sync_error = null where id = ${m.id}`
  return rows.length
}

// ── Rows nobody could match, looked at again ───────────────────────────

interface Unmatched extends StoredRow {
  member_id: null
}

/** Which unmatched rows now belong to a student. `contact`: only by phone or email (a name someone typed for themselves claims nothing). */
export function relinks<R extends Pick<StoredRow, 'id' | 'zoom_name' | 'zoom_email' | 'zoom_phone'>>(
  rows: ReadonlyArray<R>,
  members: ReadonlyArray<MatchMember>,
  ignore: ReadonlyArray<string>,
  by: 'all' | 'contact',
): { row: R; member_id: string; how: MatchedBy }[] {
  const out: { row: R; member_id: string; how: MatchedBy }[] = []
  for (const row of rows) {
    const parts = zoomNameParts((row.zoom_name ?? '').split(ZOOM_NAME_JOIN)[0] ?? '')
    const person = { key: row.id, name: parts.name, alt_name: parts.alt, email: row.zoom_email?.trim().toLowerCase() || null, phone: row.zoom_phone, visits: [] }
    const [m] = matchPeople([person], members, [], ignore)
    if (!m?.member_id || !m.matched_by || m.matched_by === 'ignored') continue
    if (by === 'contact' && m.matched_by !== 'phone' && m.matched_by !== 'email') continue
    out.push({ row, member_id: m.member_id, how: m.matched_by })
  }
  return out
}

/**
 * Rows of this batch that nobody could match (and nobody said are not
 * students), matched again against today's students: by phone and email, and
 * with `all` also by a remembered name and a name only one student has. A
 * student who already has a row for that mission gets the two as one. Called
 * after the student list changes (`all`) and after someone joins by
 * themselves (`contact`). Returns how many rows found their student.
 */
export async function relinkUnmatched(sql: TransactionSql, batchId: string, by: 'all' | 'contact'): Promise<number> {
  const rows = await sql<Unmatched[]>`
    select a.id, a.mission_id, a.zoom_name, a.zoom_email, a.zoom_phone, a.joined_at, a.left_at, a.minutes, a.stayed_to_end, a.by_hand
      from st_attendance a join st_missions m on m.id = a.mission_id
     where m.batch_id = ${batchId} and a.member_id is null and a.matched_by is null
     order by a.mission_id, a.joined_at nulls last, a.id`
  if (!rows.length) return 0
  const members = await sql<(MatchMember & { zoom_aliases: string[] })[]>`
    select id, name, phone_norm, email, zoom_aliases from st_members where batch_id = ${batchId} and archived_at is null`
  if (!members.length) return 0
  const [b] = await sql<{ zoom_ignore: string[] | null }[]>`select zoom_ignore from st_batches where id = ${batchId}`
  const hits = relinks(rows, members, b?.zoom_ignore ?? [], by)
  if (!hits.length) return 0
  const windows = await missionWindows(sql, [...new Set(hits.map((h) => h.row.mission_id))])
  for (const h of hits) await attach(sql, h.row, h.member_id, h.how, lengthOf(windows.get(h.row.mission_id)))
  return hits.length
}

// ── The attendance view ────────────────────────────────────────────────

/** A mission's attendance as the admin's dialog reads it: every row, who has none, and the names set aside. */
export function viewOf(d: BatchData, m: MissionRow) {
  const names = new Map(d.members.filter((x) => !x.archived_at).map((x) => [x.id, x.name]))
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
      }))
      .sort((a, b) => rank(a) - rank(b) || (a.member_name ?? a.zoom_name).localeCompare(b.member_name ?? b.zoom_name)),
    absent: [...names].filter(([id]) => !has.has(id)).map(([id, name]) => ({ id, name })),
    session_minutes: sessionMinutes(d).get(m.id) ?? null,
    ignored: d.batch.zoom_ignore ?? [],
  }
}

/** The view for one mission of this studio, or null when it is not theirs. */
export async function attendanceView(sql: TransactionSql, missionId: string, companyId: string) {
  const [m] = await sql<MissionRow[]>`select ${MISSION_COLUMNS(sql)} from st_missions where id = ${missionId} and company_id = ${companyId}`
  const d = m ? await loadBatch(sql, m.batch_id) : null
  return m && d ? viewOf(d, m) : null
}
