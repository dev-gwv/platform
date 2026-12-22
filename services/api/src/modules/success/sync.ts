import type { TransactionSql } from 'postgres'
import { parseCsv, pickZoomSession, rosterFromSheet, rosterSentence, visitsFromApi, type SheetMap, type StudentRow } from '@ipc/domain'
import type { Env } from '../../context'
import { withService } from '../../lib/db'
import { describeError, log } from '../../lib/log'
import { publishedCsvUrl, readSheet, sheetRef } from '../../lib/diamond-sheet'
import { loadBatch } from './shared'
import { rerunStaleChecks } from './ai-check'
import { sweepGraduations } from './certificates'
import { indiaClock, indiaDate, movedOf } from './attendance-words'
import { prepareAttendance, relinkUnmatched, saveAttendance } from './attendance'
import { ZOOM_OFF, ZoomError, zoomClient, zoomConfigured } from './zoom'

export { prepareAttendance, previewRows, rememberAlias, rememberIgnored, saveAttendance, type Prepared } from './attendance'

/**
 * Attendance in, the student list in (0324, 0344). Both the admin's buttons
 * and the cron tick come through here, so a mission read from Zoom and one
 * uploaded as a file are stored the same way, and a student from the sheet,
 * a paste or a push is added the same way.
 */

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

/** What the sentence about a read is counted from: a row as Zoom gave it, or as it is stored (`by_hand`: their mark stands). */
interface ReadRow {
  member_id: string | null
  minutes: number
  stayed_to_end: boolean
  matched_by: string | null
  by_hand?: boolean
}

/**
 * A mission's rows as they are stored, the ones the attendance dialog lists:
 * every student still on the list who has a row, and the Zoom names nobody
 * has placed. Read after the save, so a mark made by hand for a student Zoom
 * never saw is there too -- counted from the read alone, a class closed by
 * hand and then read from Zoom said fewer came, and fewer marks stayed, than
 * the dialog showed.
 */
async function storedRows(sql: TransactionSql, missionId: string): Promise<ReadRow[]> {
  return sql<ReadRow[]>`
    select a.member_id, a.minutes, a.stayed_to_end, a.matched_by, a.by_hand
      from st_attendance a left join st_members s on s.id = a.member_id
     where a.mission_id = ${missionId} and (a.member_id is null or s.archived_at is null)`
}

/**
 * "12 students came, 3 names to link. 4 marks made by hand stayed as they
 * were." Given the class as it is stored (`storedRows`): everyone stored as
 * having come, by Zoom or by a mark made by hand (a student whose mark stands
 * is counted by it, not by what Zoom saw of them), and every hand mark that
 * stood -- in the words the screen uses after a Zoom file is saved.
 */
export function cameWords(p: { rows: ReadonlyArray<ReadRow> }): string {
  const came = p.rows.filter((r) => r.member_id && (r.minutes > 0 || r.stayed_to_end)).length
  const toLink = p.rows.filter((r) => !r.member_id && r.matched_by !== 'ignored').length
  const kept = p.rows.filter((r) => r.member_id && r.by_hand).length
  const stayed = kept ? ` ${kept} ${kept === 1 ? 'mark' : 'marks'} made by hand stayed as ${kept === 1 ? 'it was' : 'they were'}.` : ''
  return `${came} ${came === 1 ? 'student' : 'students'} came${toLink ? `, ${toLink} ${toLink === 1 ? 'name' : 'names'} to link` : ''}.${stayed}`
}

interface ZoomMission {
  id: string
  batch_id: string
  company_id: string
  number: number
  live_at: string | null
  duration_min: number
  /** The mission's own meeting, else the batch's weekly one. */
  meeting_id: string | null
  zoom_on: boolean
}

/**
 * Read one mission's participants and registrants from Zoom and store them.
 * A class held at another time that day is scored on its real time, and the
 * answer says so; the mission's own time is left as it is unless the admin
 * asked for it to follow (`move`: the cron never does). While it is left,
 * the answer carries `moved` (the sentence and the real start), so the
 * screen can offer to move it. Nothing is held open on the database while
 * Zoom is being asked.
 */
export async function syncMissionFromZoom(
  env: Env,
  missionId: string,
  fetchImpl?: Fetch,
  opts: { move?: boolean } = {},
): Promise<{ ok: boolean; message: string; moved?: { note: string; live_at: string } | null }> {
  const m = await withService(
    env,
    async (sql) =>
      (
        await sql<ZoomMission[]>`
          select m.id, m.batch_id, m.company_id, m.number, m.live_at, m.duration_min,
                 coalesce(m.zoom_meeting_id, b.zoom_meeting_id) as meeting_id,
                 st_zoom_allowed(m.company_id) as zoom_on
            from st_missions m join st_batches b on b.id = m.batch_id
           where m.id = ${missionId}`
      )[0] ?? null,
  )
  if (!m) return { ok: false, message: 'We could not find that mission.' }
  if (!zoomConfigured(env) || !m.zoom_on) return { ok: false, message: ZOOM_OFF }
  if (!m.meeting_id) return { ok: false, message: 'Add the weekly Zoom link in Settings first, or upload the Zoom file.' }
  if (!m.live_at) return { ok: false, message: 'Give this mission its date and time first.' }
  const liveAt = new Date(m.live_at).getTime()
  try {
    const zoom = zoomClient(env, fetchImpl)
    const [sessions, registrants] = await Promise.all([zoom.sessionsOn(m.meeting_id, liveAt), zoom.registrants(m.meeting_id)])
    // Each opening of the link stays the session Zoom has it as: only the class, and what is the same class picked up again, is read.
    const picked = pickZoomSession(sessions.map(visitsFromApi), m.live_at, m.duration_min)
    if (!picked.ok) {
      throw new ZoomError(
        picked.first === null
          ? 'Zoom has nobody listed for this class yet. The report comes about 30 minutes after the class ends.'
          : `Zoom's last class on this link was on ${indiaDate(picked.first)}, not ${indiaDate(liveAt)}. Upload that day's Zoom file, or change the mission's date.`,
        404,
      )
    }
    return await withService(env, async (sql) => {
      const d = await loadBatch(sql, m.batch_id)
      if (!d) return { ok: false, message: 'That batch is gone.' }
      const prepared = prepareAttendance(d, m, picked.session.visits, registrants)
      await saveAttendance(sql, m.company_id, m.id, prepared, 'zoom')
      const stored = await storedRows(sql, m.id)
      const moved = movedOf(m, prepared.window)
      let note = moved ? ` ${moved.note}` : ''
      if (moved && opts.move) {
        await sql`update st_missions set live_at = ${moved.live_at} where id = ${m.id}`
        note += ` Mission ${m.number} now starts at ${indiaClock(new Date(moved.live_at).getTime())}.`
      }
      return { ok: true, message: `Zoom is in: ${cameWords({ rows: stored })}${note}`, moved: moved && !opts.move ? moved : null }
    })
  } catch (e) {
    const message = e instanceof ZoomError ? e.message : 'Zoom could not be reached. Try again in a minute, or upload the Zoom file.'
    if (!(e instanceof ZoomError)) log.warn({ err: describeError(e), mission: missionId }, 'success zoom sync failed')
    // In its own transaction: whatever failed above cannot stop the reason being kept.
    await withService(env, (sql) => sql`update st_missions set zoom_sync_error = ${message.slice(0, 300)} where id = ${m.id}`).catch(() => undefined)
    return { ok: false, message }
  }
}

// ── The student list: a Google Sheet ───────────────────────────────────

/** The CSV address of a sheet link ("anyone with the link can view"), or null. */
export function sheetCsvUrl(url: string): string | null {
  const published = publishedCsvUrl(url)
  if (published) return published
  const ref = sheetRef(url)
  return ref ? `https://docs.google.com/spreadsheets/d/${ref.id}/export?format=csv&gid=${ref.gid ?? '0'}` : null
}

export class SheetError extends Error {}

/** The sheet's rows as a public CSV. No Google key: the sheet must be shared "anyone with the link can view". */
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

/** The address a private sheet is shared with, when the server has its own Google account; else null. */
export const sheetReader = (env: Pick<Env, 'GOOGLE_SA_EMAIL' | 'GOOGLE_SA_PRIVATE_KEY'>): string | null =>
  env.GOOGLE_SA_EMAIL?.trim() && env.GOOGLE_SA_PRIVATE_KEY?.trim() ? env.GOOGLE_SA_EMAIL.trim() : null

/**
 * May this studio's student list be read with the server's own Google
 * account? Only the platform's own studios (`is_platform_studio`, as for the
 * Zoom keys in 0343). The one account reads every sheet that was ever shared
 * with it, so any other studio could have read a private sheet that is not
 * theirs by pasting its link. When it cannot be told, the answer is no: the
 * sheet is then read the public way.
 */
export async function sheetAccountFor(env: Env, companyId: string): Promise<boolean> {
  if (!sheetReader(env)) return false
  try {
    const [r] = await withService(env, (sql) => sql<{ ok: boolean }[]>`select is_platform_studio(${companyId}) as ok`)
    return !!r?.ok
  } catch (e) {
    log.warn({ err: describeError(e), companyId }, 'success: could not tell whether this studio may use the Google account')
    return false
  }
}

/**
 * The student list's rows. `account`: this studio may use the server's own
 * Google account (`sheetAccountFor`). With it the sheet can stay private,
 * shared with that address (students' numbers are not on an open link), and
 * the whole tab is read, whatever its width. For every other studio, without
 * an account, or when the sheet is not shared with it, the sheet is read as
 * a public CSV as before. The link's own tab, else the first.
 */
export async function readStudentSheet(env: Env, url: string, account: boolean, fetchImpl?: Fetch): Promise<string[][]> {
  const reader = account ? sheetReader(env) : null
  if (fetchImpl || !reader) return fetchSheetRows(url, fetchImpl)
  if (!sheetCsvUrl(url)) throw new SheetError('That is not a Google Sheets link.')
  let tabs: string[][][]
  try {
    tabs = await readSheet(env, url, true)
  } catch (e) {
    if (e instanceof Error && /^Google would not share/.test(e.message)) {
      throw new SheetError(`Google would not share the sheet. Share it with ${reader} as a Viewer, then try again.`)
    }
    throw e
  }
  const rows = (tabs[0] ?? []).filter((r) => r.some((c) => String(c ?? '').trim()))
  if (rows.length > 20_000) throw new SheetError('That sheet is too big to read.')
  return rows
}

export interface RosterResult {
  added: number
  updated: number
  /** On the list, removed here: left removed. */
  removed: number
  /** On the list as paid, switched to not paid here by hand: left not paid. */
  unpaid_kept: number
}

/**
 * Add or update students from a list, by phone. A removed student stays
 * removed (only an admin brings one back), paid is only ever turned on, and
 * never for a student an admin switched to not paid by hand.
 */
export async function applyRoster(
  sql: TransactionSql,
  batch: { id: string; company_id: string },
  roster: ReadonlyArray<StudentRow>,
  source: 'sheet' | 'csv' | 'manual' | 'webhook',
): Promise<RosterResult> {
  const out: RosterResult = { added: 0, updated: 0, removed: 0, unpaid_kept: 0 }
  for (const r of roster) {
    const [row] = await sql<{ inserted: boolean; kept_off: boolean }[]>`
      insert into st_members (company_id, batch_id, name, phone_norm, email, source, paid)
      values (${batch.company_id}, ${batch.id}, ${r.name}, ${r.phone}, ${r.email}, ${source}, ${r.paid})
      on conflict (batch_id, phone_norm) where phone_norm is not null do update
        set paid = st_members.paid or (excluded.paid and st_members.paid_off_at is null),
            email = coalesce(st_members.email, excluded.email),
            -- A name Zoom gave, or "Student 3210", makes way for the list's own; a name a person typed stays.
            name = case when (st_members.source = 'zoom' or st_placeholder_name(st_members.name))
                             and not st_placeholder_name(excluded.name)
                        then excluded.name else st_members.name end
        where st_members.archived_at is null
      returning (xmax = 0) as inserted, (not paid and paid_off_at is not null and ${r.paid}) as kept_off`
    if (!row) out.removed++
    else if (row.inserted) out.added++
    else {
      out.updated++
      if (row.kept_off) out.unpaid_kept++
    }
  }
  return out
}

/**
 * Read the batch's sheet and bring its students in. The answer is one
 * sentence: "84 students · 5 new · 3 rows skipped (no mobile number) · 1
 * removed here, left out · 1 marked not paid here, left as is". Rows nobody
 * could match at a mission are looked at again with the new list.
 */
export async function syncPaidList(env: Env, batchId: string, fetchImpl?: Fetch): Promise<{ ok: boolean; message: string }> {
  const b = await withService(
    env,
    async (sql) =>
      (
        await sql<{ id: string; company_id: string; paid_sheet_url: string | null; paid_sheet_map: SheetMap | null; account: boolean }[]>`
          select id, company_id, paid_sheet_url, paid_sheet_map, is_platform_studio(company_id) as account from st_batches where id = ${batchId}`
      )[0] ?? null,
  )
  if (!b?.paid_sheet_url) return { ok: false, message: 'Add the Google Sheet’s link first.' }
  try {
    const rows = await readStudentSheet(env, b.paid_sheet_url, b.account, fetchImpl)
    const map = b.paid_sheet_map
    if (!map) throw new SheetError('Choose which column is the mobile number first.')
    const roster = rosterFromSheet(rows, map)
    if (!roster.students.length && rows.length > 1) {
      throw new SheetError('No mobile numbers found in that column. Check which column is which.')
    }
    return await withService(env, async (sql) => {
      const r = await applyRoster(sql, b, roster.students, 'sheet')
      await sql`update st_batches set paid_synced_at = now(), paid_sync_error = null where id = ${b.id}`
      await relinkUnmatched(sql, b.id, 'all')
      return { ok: true, message: rosterSentence({ total: roster.students.length, skipped: roster.skipped, ...r }) }
    })
  } catch (e) {
    const message = e instanceof SheetError ? e.message : 'The sheet could not be read just now.'
    if (!(e instanceof SheetError)) log.warn({ err: describeError(e), batchId }, 'success student list sync failed')
    await withService(env, (sql) => sql`update st_batches set paid_sync_error = ${message.slice(0, 300)} where id = ${b.id}`).catch(() => undefined)
    return { ok: false, message }
  }
}

// ── The hourly tick ────────────────────────────────────────────────────

export interface SuccessTick {
  sheets: number
  missions: number
  pruned: number
  rechecked: number
  /** Sends whose photos and files were removed this tick (0344), with how many files and bytes. */
  purged: { sends: number; files: number; bytes: number }
  /** Certificates given by the rule this tick. */
  certificates: number
}

/**
 * The cron tick: every active batch's student list (at most once an hour);
 * every mission whose live ended 30+ minutes ago and has not been read from
 * Zoom, for 14 days after it ran, for studios switched on for Zoom (a mission
 * with no meeting of its own uses the batch's); old sign-ins cleared; photos
 * and files past their days removed; AI checks that died run again; and the
 * certificates the rule now gives. One batch or mission failing stops nothing
 * else.
 */
export async function runSuccessSync(env: Env, fetchImpl?: Fetch): Promise<SuccessTick> {
  const due = await withService(env, async (sql) => {
    const batches = await sql<{ id: string }[]>`
      select id from st_batches
       where status = 'active' and paid_sheet_url is not null and paid_sheet_map is not null
         and (paid_synced_at is null or paid_synced_at < now() - interval '50 minutes')
       order by paid_synced_at nulls first limit 20`
    const missions = zoomConfigured(env)
      ? await sql<{ id: string }[]>`
          select m.id from st_missions m join st_batches b on b.id = m.batch_id
           where b.status = 'active' and coalesce(m.zoom_meeting_id, b.zoom_meeting_id) is not null
             and m.zoom_synced_at is null and m.attendance_source is distinct from 'csv'
             and st_zoom_allowed(b.company_id)
             and m.live_at + make_interval(mins => m.duration_min + 30) < now()
             and m.live_at > now() - interval '14 days'
           order by m.live_at desc limit 20`
      : []
    const pruned = (await sql<{ n: number }[]>`select st_prune_sessions() as n`)[0]?.n ?? 0
    return { batches, missions, pruned }
  })
  const safely = async (what: string, id: string, run: () => Promise<{ ok: boolean }>): Promise<boolean> => {
    try {
      return (await run()).ok
    } catch (e) {
      log.warn({ err: describeError(e), what, id }, 'success tick: one item failed')
      return false
    }
  }
  let sheets = 0
  let missions = 0
  for (const b of due.batches) if (await safely('list', b.id, () => syncPaidList(env, b.id, fetchImpl))) sheets++
  for (const m of due.missions) if (await safely('zoom', m.id, () => syncMissionFromZoom(env, m.id, fetchImpl))) missions++
  // Photos and files past their days go (0344); the send, its result and its points stay.
  const purged = await withService(
    env,
    async (sql) =>
      (await sql<{ sends: number; files: number; bytes: number }[]>`select sends, files, bytes from st_purge_files(200)`)[0] ?? null,
  ).catch((e: unknown) => {
    log.warn({ err: describeError(e) }, 'success tick: files could not be removed')
    return null
  })
  // An AI check that died with the process (0326) runs again.
  const rechecked = await rerunStaleChecks(env).catch((e: unknown) => {
    log.warn({ err: describeError(e) }, 'success tick: stale checks could not be run')
    return 0
  })
  const certificates = await sweepGraduations(env)
  return {
    sheets,
    missions,
    pruned: due.pruned,
    rechecked,
    purged: { sends: Number(purged?.sends ?? 0), files: Number(purged?.files ?? 0), bytes: Number(purged?.bytes ?? 0) },
    certificates,
  }
}
