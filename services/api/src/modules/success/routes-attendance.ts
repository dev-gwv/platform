import { Hono } from 'hono'
import { parseZoomReport, pickSession, successSettings } from '@ipc/domain'
import {
  stAttendanceView,
  stCsvPreview,
  stCsvRequest,
  stIgnoreUndoRequest,
  stLinkRequest,
  stManualAttendanceRequest,
  stSyncResult,
} from '@ipc/contracts'
import type { TransactionSql } from 'postgres'
import type { AppEnv } from '../../context'
import { requireAction } from '../../middleware/permissions'
import { fail } from '../../middleware/errors'
import { uuidParam } from '../../lib/params'
import { withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { loadBatch, MISSION_COLUMNS, type MissionRow } from './shared'
import { attendanceView, closeByHand, linkAttendance, markByHand, prepareAttendance, previewRows, saveAttendance, unignore } from './attendance'
import { indiaClock, movedOf, otherDayWords } from './attendance-words'
import { syncMissionFromZoom } from './sync'
import { ZOOM_OFF, zoomAllowed } from './zoom'
import { afterChange } from './certificates'

const edit = requireAction('success_tracker', 'edit')

const missionOf = async (sql: TransactionSql, id: string, companyId: string): Promise<MissionRow | null> =>
  (await sql<MissionRow[]>`select ${MISSION_COLUMNS(sql)} from st_missions where id = ${id} and company_id = ${companyId}`)[0] ?? null

const stayedRule = async (sql: TransactionSql, batchId: string) =>
  successSettings((await sql<{ settings: unknown }[]>`select settings from st_batches where id = ${batchId}`)[0]?.settings).stayed

/** Said when a link meets a row that is no longer as the screen showed it. */
export const STALE_ROW = 'Someone else changed this row just now. Check it and try again.'

/** A plain "no": the status and the sentence. */
const no = (status: 404 | 409 | 422, why: string) => ({ no: status, why }) as const

/**
 * A mission's attendance (0324, 0344): the view, a Zoom file (previewed, then
 * saved), a read from Zoom, marks by hand, "everyone else did not come", and
 * linking a Zoom name to a student. Mounted from routes-missions.ts.
 */
export const attendanceRoutes = new Hono<AppEnv>()
  .get('/missions/:id/attendance', async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    const out = await attempt(c, 'success.attendance', () =>
      withUser(c.env, auth.userId, async (sql) => (await attendanceView(sql, id, auth.companyId)) ?? ('missing' as const)),
    )
    if (!out) fail(400, 'We could not load the attendance.')
    if (out === 'missing') fail(404, 'We could not find that mission.')
    return c.json(stAttendanceView.parse(out))
  })

  // Zoom › Reports › Usage › Participants, exported. Without save it is a
  // preview: who matched whom, who is left to link, and whether the class ran
  // at another time than the mission says. Another day's file is never saved.
  .post('/missions/:id/attendance/csv', edit, async (c) => {
    const id = uuidParam(c)
    const body = stCsvRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Choose the participants file from Zoom.')
    const auth = c.get('auth')
    const out = await attempt(c, 'success.attendance_csv', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const m = await missionOf(sql, id, auth.companyId)
        const d = m ? await loadBatch(sql, m.batch_id) : null
        if (!m || !d) return no(404, 'We could not find that mission.')
        const report = parseZoomReport(body.data.csv, body.data.offset_min, m.live_at)
        if (report.unique) return no(422, 'Export it again in Zoom with Show unique users unticked.')
        if (!report.visits.length) return no(422, 'That file has no participants. In Zoom: Reports › Usage › this meeting › Participants › Export.')
        const picked = pickSession(report.visits, m.live_at, m.duration_min)
        if (!picked.ok) return no(409, otherDayWords(picked.first ?? 0, m))
        const prepared = prepareAttendance(d, m, picked.session.visits, [], body.data.links)
        const moved = movedOf(m, prepared.window)
        if (body.data.save) {
          await saveAttendance(sql, auth.companyId, id, prepared, 'csv')
          // The class ran at another time that day: the mission follows it (the admin saw this before saving).
          if (moved) await sql`update st_missions set live_at = ${moved.live_at} where id = ${id}`
        }
        const w = prepared.window
        return {
          batch_id: m.batch_id,
          view: {
            rows: previewRows(d, prepared, id),
            skipped: report.skipped,
            session_minutes: w && w.end > w.start ? Math.round((w.end - w.start) / 60_000) : null,
            saved: body.data.save,
            moved:
              moved && body.data.save
                ? { ...moved, note: `${moved.note} Mission ${m.number} now starts at ${indiaClock(new Date(moved.live_at).getTime())}.` }
                : moved,
          },
        }
      }),
    )
    if (!out) fail(400, 'We could not read that file.')
    if ('no' in out) fail(out.no, out.why)
    if (out.view.saved) await afterChange(c.env, out.batch_id)
    return c.json(stCsvPreview.parse(out.view))
  })

  // Came, left early, absent, or undo: one student, by hand. Every later read from Zoom leaves the mark alone.
  .put('/missions/:id/attendance/manual', edit, async (c) => {
    const id = uuidParam(c)
    const body = stManualAttendanceRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Choose a student, and whether they came.')
    const auth = c.get('auth')
    const out = await attempt(c, 'success.attendance_manual', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const m = await missionOf(sql, id, auth.companyId)
        if (!m) return no(404, 'We could not find that mission.')
        if (!m.live_at) return no(409, 'Give this mission its date and time first.')
        if (new Date(m.live_at).getTime() > Date.now()) return no(409, 'This live class has not started yet.')
        const done = await markByHand(sql, { ...m, company_id: auth.companyId }, body.data.member_id, body.data.mark, await stayedRule(sql, m.batch_id))
        if (!done) return no(404, 'We could not find that student in this batch.')
        const view = await attendanceView(sql, id, auth.companyId)
        return view ? { batch_id: m.batch_id, view } : no(404, 'We could not find that mission.')
      }),
    )
    if (!out) fail(400, 'We could not save that.')
    if ('no' in out) fail(out.no, out.why)
    await afterChange(c.env, out.batch_id)
    return c.json(stAttendanceView.parse(out.view))
  })

  // "Done · everyone else did not come": the mission's attendance counts as in.
  .post('/missions/:id/attendance/close', edit, async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    const out = await attempt(c, 'success.attendance_close', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const m = await missionOf(sql, id, auth.companyId)
        if (!m) return no(404, 'We could not find that mission.')
        if (!m.live_at) return no(409, 'Give this mission its date and time first.')
        if (new Date(m.live_at).getTime() + m.duration_min * 60_000 > Date.now()) return no(409, 'This live class is not over yet. Do this once it is.')
        await closeByHand(sql, { ...m, company_id: auth.companyId })
        const view = await attendanceView(sql, id, auth.companyId)
        return view ? { batch_id: m.batch_id, view } : no(404, 'We could not find that mission.')
      }),
    )
    if (!out) fail(400, 'We could not save that.')
    if ('no' in out) fail(out.no, out.why)
    await afterChange(c.env, out.batch_id)
    return c.json(stAttendanceView.parse(out.view))
  })

  // Link one Zoom row to a student, say it is not a student, or put it back.
  // A student who already has a row for the mission gets the two as one.
  // A mark made by hand stays with the student it was made for: only what
  // Zoom saw is taken off them or given to someone else.
  // With `part`, only that one name of a row joined from several is taken off
  // and dealt with; the rest of the row stays where it is. `part_name` is the
  // name the screen showed there: when the row has changed since, it is
  // refused rather than the next name along taken off.
  .patch('/attendance/:id', edit, async (c) => {
    const id = uuidParam(c)
    const body = stLinkRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Choose a student.')
    const auth = c.get('auth')
    const { member_id, ignore, remember, part, part_name } = body.data
    const out = await attempt(
      c,
      'success.attendance_link',
      () =>
        withUser(c.env, auth.userId, (sql) =>
          linkAttendance(sql, auth.companyId, id, member_id, { ignore, remember, part, partName: part_name }, (batchId) => stayedRule(sql, batchId)),
        ),
      { onCode: (code) => (code === '23505' ? ('twice' as const) : undefined) },
    )
    // `stale`: the row no longer holds that name (someone took it off, or the class was read again and only a hand mark is left on it).
    // The dialog reads the class again by itself when it hears this, so nobody is told to refresh.
    if (out === 'twice' || out === 'stale') fail(409, STALE_ROW)
    if (!out) fail(400, 'We could not link that row.')
    if (out === 'missing') fail(404, 'We could not find that row or student.')
    await afterChange(c.env, out.batch_id)
    return c.json({ ok: true, merged: out.merged })
  })

  // Take a name back off the batch's "not a student" list.
  .post('/batches/:id/zoom-ignore/remove', edit, async (c) => {
    const id = uuidParam(c)
    const body = stIgnoreUndoRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Choose the name to bring back.')
    const auth = c.get('auth')
    const out = await attempt(c, 'success.zoom_unignore', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const [b] = await sql`select 1 from st_batches where id = ${id} and company_id = ${auth.companyId}`
        return b ? { ignored: await unignore(sql, id, body.data.name) } : ('missing' as const)
      }),
    )
    if (!out) fail(400, 'We could not save that.')
    if (out === 'missing') fail(404, 'We could not find that batch.')
    await afterChange(c.env, id)
    return c.json({ ok: true, ignored: out.ignored })
  })

  // "Get from Zoom": only for a studio switched on for the server's Zoom keys.
  // A class that ran at another time that day is scored on its real time and
  // the answer says so, with `moved` (the sentence and the real start) for
  // the screen to offer; sent again with `move: true`, the mission moves to it.
  .post('/missions/:id/zoom-sync', edit, async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    const asked: unknown = await c.req.json().catch(() => null)
    const move = !!asked && typeof asked === 'object' && (asked as { move?: unknown }).move === true
    const mine = await attempt(c, 'success.zoom_owner', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const m = await missionOf(sql, id, auth.companyId)
        return m ? { batch_id: m.batch_id, zoom: await zoomAllowed(c.env, sql, auth.companyId) } : null
      }),
    )
    if (!mine) fail(404, 'We could not find that mission.')
    if (!mine.zoom) return c.json(stSyncResult.parse({ ok: false, message: ZOOM_OFF }))
    const result = await syncMissionFromZoom(c.env, id, undefined, { move })
    if (result.ok) await afterChange(c.env, mine.batch_id)
    return c.json(stSyncResult.parse(result))
  })
