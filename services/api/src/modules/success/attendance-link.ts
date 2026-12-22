import type { TransactionSql } from 'postgres'
import {
  deviceName,
  matchPeople,
  minutesWithin,
  normName,
  sessionWindow,
  stayedTillEnd,
  successSettings,
  zoomNameParts,
  ZOOM_NAME_JOIN,
  type AttendancePart,
  type MatchedBy,
  type MatchMember,
  type SessionWindow,
  type StayedRule,
} from '@ipc/domain'

/**
 * Whose row is it (0344): a Zoom name linked to a student, a second device
 * folded into the student's one row and taken off again, the names remembered
 * for next week, and rows nobody could match looked at again whenever the
 * student list changes. Apart from attendance.ts (a read or a file made
 * ready, marks by hand, the view) so both stay readable.
 */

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

// ── One student on two devices ─────────────────────────────────────────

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
export async function missionWindows(sql: TransactionSql, missionIds: string[]): Promise<Map<string, SessionWindow | null>> {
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
  /** Each Zoom name the row stands for, when it was joined from several (`st_attendance.parts`). */
  parts: AttendancePart[] | null
}

/** What a merge is scored by: the session as it ran, and the batch's "stayed" rule (asked for only when a mark by hand hides what Zoom counted). */
interface Scoring {
  w: SessionWindow | null
  rule: () => Promise<StayedRule>
}

const joinNames = (a: string | null, b: string | null): string | null => {
  const names = [...new Set([...(a ?? '').split(ZOOM_NAME_JOIN), ...(b ?? '').split(ZOOM_NAME_JOIN)].map((s) => s.trim()).filter(Boolean))]
  return names.length ? names.join(ZOOM_NAME_JOIN).slice(0, 200) : null
}

/**
 * The Zoom names a stored row stands for: the parts it keeps, else itself as
 * one. A mark by hand hides what Zoom counted, so that is worked out again
 * from the row's own times; a mark for someone Zoom never saw stands for no
 * name at all.
 */
async function partsOf(r: StoredRow, s: Scoring): Promise<AttendancePart[]> {
  if (r.parts?.length) return r.parts
  if (!r.zoom_name && !r.joined_at) return []
  let count = { minutes: r.minutes, stayed_to_end: r.stayed_to_end }
  if (r.by_hand) {
    count = r.joined_at && r.left_at ? recount({ joined_at: r.joined_at, left_at: r.left_at }, s.w, await s.rule()) : { minutes: 0, stayed_to_end: false }
  }
  return [{ zoom_name: r.zoom_name ?? '', zoom_email: r.zoom_email, zoom_phone: r.zoom_phone, joined_at: r.joined_at, left_at: r.left_at, ...count }]
}

/** The times and score of a row that stands for these names (see mergeRows). */
const foldParts = (parts: ReadonlyArray<AttendancePart>, sessionMin: number | null): RowTimes =>
  parts
    .map((p): RowTimes => ({ joined_at: p.joined_at, left_at: p.left_at, minutes: p.minutes, stayed_to_end: p.stayed_to_end, by_hand: false }))
    .reduce((all, p) => mergeRows(all, p, sessionMin))

/** The name, email and phone of a row that stands for these names. A second email is kept among the names, so a re-read knows whose it is. */
function namesOf(parts: ReadonlyArray<AttendancePart>): { zoom_name: string | null; zoom_email: string | null; zoom_phone: string | null } {
  const email = parts.find((p) => p.zoom_email)?.zoom_email ?? null
  const others = parts.map((p) => p.zoom_email).filter((e): e is string => !!e && e !== email)
  const names = [...new Set([...parts.map((p) => p.zoom_name.trim()), ...others].filter(Boolean))]
  return {
    zoom_name: names.length ? names.join(ZOOM_NAME_JOIN).slice(0, 200) : null,
    zoom_email: email,
    zoom_phone: parts.find((p) => p.zoom_phone)?.zoom_phone ?? null,
  }
}

/**
 * Give a row to a student. When they already have one for that mission the
 * two become one (see mergeRows), and each name is kept in `parts` as it was
 * on its own, so a wrong one can be taken off again without the student's own
 * attendance going with it.
 */
async function attach(sql: TransactionSql, a: StoredRow, memberId: string, how: MatchedBy, s: Scoring): Promise<'linked' | 'merged'> {
  const [b] = await sql<StoredRow[]>`
    select id, mission_id, zoom_name, zoom_email, zoom_phone, joined_at, left_at, minutes, stayed_to_end, by_hand, parts
      from st_attendance where mission_id = ${a.mission_id} and member_id = ${memberId} and id <> ${a.id}`
  if (!b) {
    await sql`update st_attendance set member_id = ${memberId}, matched_by = ${how} where id = ${a.id}`
    return 'linked'
  }
  const m = mergeRows(b, a, lengthOf(s.w))
  const parts = [...(await partsOf(b, s)), ...(await partsOf(a, s))].slice(0, 50)
  // The second device's name stays on the row ("Priya Shah + iPhone"), so a re-read knows whose it is.
  const email = b.zoom_email ?? a.zoom_email
  const extra = a.zoom_email && b.zoom_email && a.zoom_email !== b.zoom_email ? a.zoom_email : null
  await sql`delete from st_attendance where id = ${a.id}`
  await sql`
    update st_attendance set joined_at = ${m.joined_at}, left_at = ${m.left_at}, minutes = ${m.minutes}, stayed_to_end = ${m.stayed_to_end},
           by_hand = ${m.by_hand}, zoom_name = ${joinNames(joinNames(b.zoom_name, a.zoom_name), extra)}, zoom_email = ${email},
           zoom_phone = ${b.zoom_phone ?? a.zoom_phone}, parts = ${parts.length > 1 ? sql.json(parts as never) : null}::jsonb
     where id = ${b.id}`
  return 'merged'
}

// ── Linking a row, and taking one name off it ──────────────────────────

type LinkedRow = StoredRow & { member_id: string | null; matched_by: MatchedBy | null; source: 'csv' | 'zoom' | 'manual'; batch_id: string }

export interface LinkOptions {
  ignore: boolean
  remember: boolean
  /** On a row that stands for several names: act on this one only (its place in `parts`). */
  part?: number | undefined
  /**
   * The name the screen showed at that place. A place alone says nothing of
   * who was meant once the row has changed: with the name, a place that now
   * holds someone else is `stale`, never the wrong name taken off.
   */
  partName?: string | undefined
}

/**
 * Link one row to a student, mark it "not a student", or put it back to
 * "Who is this?". `remember: false` = for this mission only. Moving a row
 * from one student to another takes the name off the first; a mark made by
 * hand stays with them (see leaveMark). With `part`, only that one name of a
 * joined row is acted on (see takePartOff). `stale`: the row no longer holds
 * that part, holds another name where it was, or holds no Zoom name at all.
 */
export async function linkAttendance(
  sql: TransactionSql,
  companyId: string,
  rowId: string,
  to: string | null,
  opts: LinkOptions,
  rule: (batchId: string) => Promise<StayedRule>,
): Promise<'missing' | 'stale' | { batch_id: string; merged: boolean }> {
  // Held for the save: the same press sent twice waits here, then finds the name already taken off (`stale`), not a row to split again.
  const [a] = await sql<LinkedRow[]>`
    select a.id, a.mission_id, a.member_id, a.matched_by, a.zoom_name, a.zoom_email, a.zoom_phone, a.joined_at, a.left_at,
           a.minutes, a.stayed_to_end, a.by_hand, a.parts, a.source, m.batch_id
      from st_attendance a join st_missions m on m.id = a.mission_id
     where a.id = ${rowId} and a.company_id = ${companyId}
       for update of a`
  if (!a) return 'missing'
  if (to) {
    const [s] = await sql`select 1 from st_members where id = ${to} and batch_id = ${a.batch_id} and archived_at is null`
    if (!s) return 'missing'
  }
  let scored: Scoring | null = null
  const scoring = async (): Promise<Scoring> =>
    (scored ??= { w: (await missionWindows(sql, [a.mission_id])).get(a.mission_id) ?? null, rule: () => rule(a.batch_id) })
  if (opts.part !== undefined) return takePartOff(sql, companyId, a, opts.part, to, opts, await scoring())
  const was = a.member_id
  let row = a
  if (a.by_hand && was && to !== was) {
    // Only the mark is on it: nothing Zoom saw is left to take off or to give
    // away (a later read took the name the screen still shows), and the mark
    // is the student's until someone presses Undo.
    if (!a.zoom_name && !a.joined_at) return 'stale'
    row = await leaveMark(sql, companyId, a, was, await scoring())
  }
  const alias = rowAlias(row)
  // A row that stands for several names ("Asha Rao + iPhone") says nothing
  // about any one of them: moved to Chitra, its first name would have made
  // "asha rao" Chitra's for every week after. It never teaches or forgets a name.
  const several = (row.zoom_name ?? '').includes(ZOOM_NAME_JOIN)
  const keep = opts.remember && !!alias && !deviceName(alias) && !several
  if (to) {
    let merged = false
    if (was !== to) {
      merged = (await attach(sql, row, to, 'manual', await scoring())) === 'merged'
      if (was && !several) await forgetAlias(sql, was, alias)
    }
    if (keep) {
      await rememberAlias(sql, to, alias)
      await forgetIgnored(sql, a.batch_id, alias)
    }
    return { batch_id: a.batch_id, merged }
  }
  // Taken off a student by a person: 'manual' with no student. It waits
  // under "Who is this?" for a person to pick again -- the next change to
  // the student list, or a re-read, must not hand it back to the same
  // student by name. Undoing "not a student" goes back to plain unmatched.
  const refused = was || row.matched_by === 'manual'
  await sql`update st_attendance set member_id = null, matched_by = ${opts.ignore ? 'ignored' : refused ? 'manual' : null} where id = ${row.id}`
  if (was && !several) await forgetAlias(sql, was, alias)
  if (opts.ignore) {
    if (keep) await rememberIgnored(sql, a.mission_id, alias)
  } else if (keep && a.matched_by === 'ignored') await forgetIgnored(sql, a.batch_id, alias)
  return { batch_id: a.batch_id, merged: false }
}

/**
 * A mark made by hand belongs to the student it was made for. When the Zoom
 * name on their row is taken off them or given to someone else -- a device
 * linked to them by mistake -- only what Zoom saw goes: the student gets a
 * row of their own that holds the mark alone (no Zoom name, no times), and
 * this row carries on as the Zoom name, counted from its own times again.
 * Before this the mark went with the name: the student read "did not come",
 * or the next student was handed a mark nobody gave them. The Zoom name
 * keeps the row's id, so the screen's next press on that name finds it.
 */
async function leaveMark(sql: TransactionSql, companyId: string, a: LinkedRow, memberId: string, s: Scoring): Promise<LinkedRow> {
  const count = a.parts?.length
    ? foldParts(a.parts, lengthOf(s.w))
    : a.joined_at && a.left_at
      ? recount({ joined_at: a.joined_at, left_at: a.left_at }, s.w, await s.rule())
      : { minutes: 0, stayed_to_end: false }
  const zoom = { member_id: null, matched_by: 'manual' as const, by_hand: false, minutes: count.minutes, stayed_to_end: count.stayed_to_end }
  await sql`
    update st_attendance set member_id = null, matched_by = ${zoom.matched_by}, by_hand = false, minutes = ${zoom.minutes}, stayed_to_end = ${zoom.stayed_to_end}
     where id = ${a.id}`
  await sql`
    insert into st_attendance (company_id, mission_id, member_id, minutes, stayed_to_end, matched_by, source, by_hand)
    values (${companyId}, ${a.mission_id}, ${memberId}, ${a.minutes}, ${a.stayed_to_end}, 'manual', 'manual', true)`
  return { ...a, ...zoom }
}

/**
 * One name taken off a row that stands for several ("Asha Rao + iPhone", and
 * the iPhone was Chitra's). It becomes a row of its own -- given to `to`,
 * left under "Who is this?", or set aside as not a student -- and what stays
 * is worked out again from the names that stay; a mark by hand on the row
 * stands. The student's own attendance never moves with it, and only this
 * one name is remembered or forgotten.
 */
async function takePartOff(
  sql: TransactionSql,
  companyId: string,
  a: LinkedRow,
  index: number,
  to: string | null,
  opts: LinkOptions,
  s: Scoring,
): Promise<'stale' | { batch_id: string; merged: boolean }> {
  const parts = a.parts ?? []
  const part = parts[index]
  if (parts.length < 2 || !part) return 'stale'
  // Read before someone else took a name off this row: the place now holds the next name along.
  if (opts.partName !== undefined && part.zoom_name.trim() !== opts.partName.trim()) return 'stale'
  // Already this student's name: nothing to take off.
  if (to && to === a.member_id) return { batch_id: a.batch_id, merged: false }
  const rest = parts.filter((_, i) => i !== index)
  const left = foldParts(rest, lengthOf(s.w))
  const names = namesOf(rest)
  await sql`
    update st_attendance set zoom_name = ${names.zoom_name}, zoom_email = ${names.zoom_email}, zoom_phone = ${names.zoom_phone},
           joined_at = ${left.joined_at}, left_at = ${left.left_at},
           minutes = ${a.by_hand ? a.minutes : left.minutes}, stayed_to_end = ${a.by_hand ? a.stayed_to_end : left.stayed_to_end},
           parts = ${rest.length > 1 ? sql.json(rest as never) : null}::jsonb
     where id = ${a.id}`
  // Left to link, it is a name a person took off a student: never matched again by itself (see linkAttendance).
  const refused = opts.ignore ? 'ignored' : a.member_id || a.matched_by === 'manual' ? 'manual' : null
  const own: StoredRow = {
    id: '',
    mission_id: a.mission_id,
    zoom_name: part.zoom_name.trim().slice(0, 200) || null,
    zoom_email: part.zoom_email,
    zoom_phone: part.zoom_phone,
    joined_at: part.joined_at,
    left_at: part.left_at,
    minutes: part.minutes,
    stayed_to_end: part.stayed_to_end,
    by_hand: false,
    parts: null,
  }
  const [made] = await sql<{ id: string }[]>`
    insert into st_attendance (company_id, mission_id, zoom_name, zoom_email, zoom_phone, joined_at, left_at, minutes, stayed_to_end, matched_by, source)
    values (${companyId}, ${a.mission_id}, ${own.zoom_name}, ${own.zoom_email}, ${own.zoom_phone}, ${own.joined_at}, ${own.left_at},
            ${own.minutes}, ${own.stayed_to_end}, ${to ? null : refused}, ${a.source})
    returning id`
  const alias = rowAlias(own)
  const keep = opts.remember && !!alias && !deviceName(alias)
  if (a.member_id) await forgetAlias(sql, a.member_id, alias)
  if (to && made) {
    const merged = (await attach(sql, { ...own, id: made.id }, to, 'manual', s)) === 'merged'
    if (keep) {
      await rememberAlias(sql, to, alias)
      await forgetIgnored(sql, a.batch_id, alias)
    }
    return { batch_id: a.batch_id, merged }
  }
  if (opts.ignore && keep) await rememberIgnored(sql, a.mission_id, alias)
  return { batch_id: a.batch_id, merged: false }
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
 * students, and nobody took off a student by hand), matched again against
 * today's students: by phone and email, and with `all` also by a remembered
 * name and a name only one student has. A student who already has a row for
 * that mission gets the two as one. Called after the student list changes
 * (`all`) and after someone joins by themselves (`contact`). Returns how many
 * rows found their student.
 */
export async function relinkUnmatched(sql: TransactionSql, batchId: string, by: 'all' | 'contact'): Promise<number> {
  const rows = await sql<Unmatched[]>`
    select a.id, a.mission_id, a.zoom_name, a.zoom_email, a.zoom_phone, a.joined_at, a.left_at, a.minutes, a.stayed_to_end, a.by_hand, a.parts
      from st_attendance a join st_missions m on m.id = a.mission_id
     where m.batch_id = ${batchId} and a.member_id is null and a.matched_by is null
     order by a.mission_id, a.joined_at nulls last, a.id`
  if (!rows.length) return 0
  const members = await sql<(MatchMember & { zoom_aliases: string[] })[]>`
    select id, name, phone_norm, email, zoom_aliases from st_members where batch_id = ${batchId} and archived_at is null`
  if (!members.length) return 0
  const [b] = await sql<{ zoom_ignore: string[] | null; settings: unknown }[]>`select zoom_ignore, settings from st_batches where id = ${batchId}`
  const hits = relinks(rows, members, b?.zoom_ignore ?? [], by)
  if (!hits.length) return 0
  const windows = await missionWindows(sql, [...new Set(hits.map((h) => h.row.mission_id))])
  const rule = async () => successSettings(b?.settings).stayed
  for (const h of hits) await attach(sql, h.row, h.member_id, h.how, { w: windows.get(h.row.mission_id) ?? null, rule })
  return hits.length
}
