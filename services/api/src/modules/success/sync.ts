import type { TransactionSql } from 'postgres'
import {
  aliasFor,
  attendanceRows,
  matchPeople,
  mergeVisits,
  parseCsv,
  rosterFromSheet,
  visitsFromApi,
  type AttendanceRow,
  type MatchedPerson,
  type Registrant,
  type SheetMap,
  type StudentRow,
  type ZoomVisit,
} from '@ipc/domain'
import type { StAttendanceRow } from '@ipc/contracts'
import type { Env } from '../../context'
import { withService } from '../../lib/db'
import { describeError, log } from '../../lib/log'
import { publishedCsvUrl, sheetRef } from '../../lib/diamond-sheet'
import { loadBatch, type BatchData, type MissionRow } from './shared'
import { rerunStaleChecks } from './ai-check'
import { zoomClient, zoomConfigured } from './zoom'

/**
 * Attendance in, paid list in (0324). Both the admin's buttons and the cron
 * tick come through here, so a mission synced from Zoom and one uploaded as a
 * CSV are stored the same way.
 */

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export interface Prepared {
  people: MatchedPerson[]
  rows: AttendanceRow[]
}

/**
 * Match Zoom's visits to the batch's students and work out each row.
 * `links` is what the admin picked for people nobody could match (key ->
 * student, or null to leave them unmatched).
 */
export function prepareAttendance(
  d: BatchData,
  mission: Pick<MissionRow, 'live_at' | 'duration_min'>,
  visits: ReadonlyArray<ZoomVisit>,
  registrants: ReadonlyArray<Registrant> = [],
  links: Record<string, string | null> = {},
): Prepared {
  // 'ignore' = not a student; null = back to "to link"; an id = that student.
  const valid = new Set(d.members.map((m) => m.id))
  const people = matchPeople(mergeVisits(visits), d.members, registrants, d.batch.zoom_ignore ?? []).map((p) => {
    if (!(p.key in links)) return p
    const to = links[p.key]
    if (to === null) return { ...p, member_id: null, matched_by: null }
    if (to === 'ignore') return { ...p, member_id: null, matched_by: 'ignored' as const }
    return to && valid.has(to) ? { ...p, member_id: to, matched_by: 'manual' as const } : p
  })
  return { people, rows: attendanceRows(people, mission, d.settings.stayed) }
}

/** Preview rows for the admin, named. */
export function previewRows(d: BatchData, p: Prepared): StAttendanceRow[] {
  const names = new Map(d.members.map((m) => [m.id, m.name]))
  return p.rows
    .map((r) => ({
        key: r.key,
        member_id: r.member_id,
        member_name: r.member_id ? names.get(r.member_id) ?? null : null,
        zoom_name: r.zoom_name,
        zoom_email: r.zoom_email,
        joined_at: r.joined_at,
        left_at: r.left_at,
        minutes: r.minutes,
        stayed_to_end: r.stayed_to_end,
        matched_by: r.matched_by,
      }))
    .sort((a, b) => Number(!!a.member_id) - Number(!!b.member_id) || a.zoom_name.localeCompare(b.zoom_name))
}

/** Replace a mission's attendance with these rows, and remember hand-made links for next week. */
export async function saveAttendance(
  sql: TransactionSql,
  companyId: string,
  missionId: string,
  p: Prepared,
  source: 'csv' | 'zoom',
): Promise<void> {
  await sql`delete from st_attendance where mission_id = ${missionId}`
  for (const r of p.rows) {
    await sql`
      insert into st_attendance (company_id, mission_id, member_id, zoom_name, zoom_email, zoom_phone, joined_at, left_at,
                                 minutes, stayed_to_end, matched_by, source)
      values (${companyId}, ${missionId}, ${r.member_id}, ${r.zoom_name.slice(0, 200)}, ${r.zoom_email?.slice(0, 200) ?? null},
              ${r.zoom_phone}, ${r.joined_at}, ${r.left_at}, ${r.minutes}, ${r.stayed_to_end}, ${r.matched_by}, ${source})`
  }
  for (const person of p.people) {
    if (person.matched_by === 'ignored') await rememberIgnored(sql, missionId, aliasFor(person))
    if (person.matched_by !== 'manual' || !person.member_id) continue
    await rememberAlias(sql, person.member_id, aliasFor(person))
  }
  await sql`
    update st_missions set attendance_source = ${source},
           zoom_synced_at = case when ${source} = 'zoom' then now() else zoom_synced_at end,
           zoom_sync_error = null
     where id = ${missionId}`
}

export async function rememberAlias(sql: TransactionSql, memberId: string, alias: string): Promise<void> {
  if (!alias) return
  await sql`
    update st_members set zoom_aliases = (select array_agg(distinct a) from unnest(zoom_aliases || ${[alias.slice(0, 200)]}::text[]) a)
     where id = ${memberId} and not (${alias} = any (zoom_aliases)) and cardinality(zoom_aliases) < 20`
}

/** A Zoom name an admin said is not a student: not offered for linking again in this batch. */
export async function rememberIgnored(sql: TransactionSql, missionId: string, alias: string): Promise<void> {
  if (!alias) return
  await sql`
    update st_batches b set zoom_ignore = (select array_agg(distinct a) from unnest(b.zoom_ignore || ${[alias.slice(0, 200)]}::text[]) a)
      from st_missions m
     where m.id = ${missionId} and b.id = m.batch_id and not (${alias} = any (b.zoom_ignore)) and cardinality(b.zoom_ignore) < 200`
}

/** Fetch one mission's participants and registrants from Zoom and store them. */
export async function syncMissionFromZoom(env: Env, missionId: string, fetchImpl?: Fetch): Promise<{ ok: boolean; message: string }> {
  if (!zoomConfigured(env)) return { ok: false, message: 'Add your Zoom keys to sync from Zoom. You can upload the CSV meanwhile.' }
  return withService(env, async (sql) => {
    const [m] = await sql<(MissionRow & { company_id: string })[]>`
      select id, batch_id, company_id, live_at, duration_min, zoom_meeting_id from st_missions where id = ${missionId}`
    if (!m?.zoom_meeting_id) return { ok: false, message: 'Add the Zoom meeting ID to this mission first.' }
    // The server's Zoom keys are the platform's own account (audit, 22 Dec):
    // they read meetings only for the platform's studios. Any other studio
    // typing a meeting id would have been handed that meeting's names and emails.
    const [own] = await sql<{ ok: boolean }[]>`select is_platform_studio(${m.company_id}) as ok`
    if (!own?.ok) return { ok: false, message: 'Zoom sync is not available for your studio yet. Upload the Zoom CSV instead.' }
    if (!m.live_at) return { ok: false, message: 'Add the live date and time to this mission first.' }
    const liveAt = new Date(m.live_at).getTime()
    const d = await loadBatch(sql, m.batch_id)
    if (!d) return { ok: false, message: 'That batch is gone.' }
    const zoom = zoomClient(env, fetchImpl)
    try {
      const [participants, registrants] = await Promise.all([zoom.participantsOn(m.zoom_meeting_id, liveAt), zoom.registrants(m.zoom_meeting_id)])
      const prepared = prepareAttendance(d, m, visitsFromApi(participants), registrants)
      await saveAttendance(sql, m.company_id, m.id, prepared, 'zoom')
      const matched = prepared.rows.filter((r) => r.member_id).length
      return { ok: true, message: `Zoom synced: ${matched} students matched, ${prepared.rows.length - matched} to link.` }
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Zoom could not be reached.'
      await sql`update st_missions set zoom_sync_error = ${message.slice(0, 300)} where id = ${m.id}`
      return { ok: false, message }
    }
  })
}

// ── The paid list ──────────────────────────────────────────────────────

/** The CSV address of a sheet link ("anyone with the link can view"), or null. */
export function sheetCsvUrl(url: string): string | null {
  const published = publishedCsvUrl(url)
  if (published) return published
  const ref = sheetRef(url)
  return ref ? `https://docs.google.com/spreadsheets/d/${ref.id}/export?format=csv&gid=${ref.gid ?? '0'}` : null
}

export class SheetError extends Error {}

/** The sheet's rows. No Google key: the sheet must be shared "anyone with the link can view". */
export async function fetchSheetRows(url: string, fetchImpl: Fetch = fetch): Promise<string[][]> {
  const csvUrl = sheetCsvUrl(url)
  if (!csvUrl) throw new SheetError('That is not a Google Sheets link.')
  const res = await fetchImpl(csvUrl, { redirect: 'follow', signal: AbortSignal.timeout(20_000) })
  const type = res.headers.get('content-type') ?? ''
  if (!res.ok || type.includes('text/html')) {
    throw new SheetError('Google would not share the sheet. Set it to "Anyone with the link can view" and try again.')
  }
  const text = await res.text()
  if (text.length > 5_000_000) throw new SheetError('That sheet is too big to read.')
  return parseCsv(text).filter((r) => r.some((c) => c.trim()))
}

/** Add or update students from the list, by phone. Paid is only ever turned on here. */
export async function applyRoster(
  sql: TransactionSql,
  batch: { id: string; company_id: string },
  roster: ReadonlyArray<StudentRow>,
  source: 'sheet' | 'csv' | 'manual',
): Promise<{ added: number; updated: number }> {
  let added = 0
  let updated = 0
  for (const r of roster) {
    const [row] = await sql<{ inserted: boolean }[]>`
      insert into st_members (company_id, batch_id, name, phone_norm, email, source, paid)
      values (${batch.company_id}, ${batch.id}, ${r.name}, ${r.phone}, ${r.email}, ${source}, ${r.paid})
      on conflict (batch_id, phone_norm) where phone_norm is not null do update
        set paid = st_members.paid or excluded.paid,
            email = coalesce(st_members.email, excluded.email),
            name = case when st_members.source = 'zoom' then excluded.name else st_members.name end,
            archived_at = null
      returning (xmax = 0) as inserted`
    if (row?.inserted) added++
    else updated++
  }
  return { added, updated }
}

export async function syncPaidList(env: Env, batchId: string, fetchImpl?: Fetch): Promise<{ ok: boolean; message: string }> {
  return withService(env, async (sql) => {
    const [b] = await sql<{ id: string; company_id: string; paid_sheet_url: string | null; paid_sheet_map: SheetMap | null }[]>`
      select id, company_id, paid_sheet_url, paid_sheet_map from st_batches where id = ${batchId}`
    if (!b?.paid_sheet_url) return { ok: false, message: 'Add the paid list sheet link first.' }
    try {
      const rows = await fetchSheetRows(b.paid_sheet_url, fetchImpl)
      if (!b.paid_sheet_map) throw new SheetError('Choose which column is the phone number first.')
      const roster = rosterFromSheet(rows, b.paid_sheet_map)
      const r = await applyRoster(sql, b, roster, 'sheet')
      await sql`update st_batches set paid_synced_at = now(), paid_sync_error = null where id = ${b.id}`
      return { ok: true, message: `Paid list synced: ${r.added} added, ${r.updated} already here.` }
    } catch (e) {
      const message = e instanceof SheetError ? e.message : 'The sheet could not be read just now.'
      if (!(e instanceof SheetError)) log.warn({ err: describeError(e), batchId }, 'success paid list sync failed')
      await sql`update st_batches set paid_sync_error = ${message} where id = ${b.id}`
      return { ok: false, message }
    }
  })
}

/**
 * The cron tick: every active batch's paid list (at most once an hour), and
 * every mission whose live ended 30+ minutes ago and has not been synced from
 * Zoom, for 14 days after it ran.
 */
export async function runSuccessSync(env: Env, fetchImpl?: Fetch): Promise<{ sheets: number; missions: number; pruned: number; rechecked: number }> {
  const due = await withService(env, async (sql) => {
    const batches = await sql<{ id: string }[]>`
      select id from st_batches
       where status = 'active' and paid_sheet_url is not null and paid_sheet_map is not null
         and (paid_synced_at is null or paid_synced_at < now() - interval '50 minutes')
       order by paid_synced_at nulls first limit 20`
    const missions = zoomConfigured(env)
      ? await sql<{ id: string }[]>`
          select m.id from st_missions m join st_batches b on b.id = m.batch_id
           where b.status = 'active' and m.zoom_meeting_id is not null and m.zoom_synced_at is null
             and m.attendance_source is distinct from 'csv'
             and m.live_at + make_interval(mins => m.duration_min + 30) < now()
             and m.live_at > now() - interval '14 days'
             and is_platform_studio(m.company_id)
           order by m.live_at limit 20`
      : []
    const pruned = (await sql<{ n: number }[]>`select st_prune_sessions() as n`)[0]?.n ?? 0
    return { batches, missions, pruned }
  })
  let sheets = 0
  let missions = 0
  for (const b of due.batches) if ((await syncPaidList(env, b.id, fetchImpl)).ok) sheets++
  for (const m of due.missions) if ((await syncMissionFromZoom(env, m.id, fetchImpl)).ok) missions++
  // An AI check that died with the process (0326) runs again.
  const rechecked = await rerunStaleChecks(env)
  return { sheets, missions, pruned: due.pruned, rechecked }
}
