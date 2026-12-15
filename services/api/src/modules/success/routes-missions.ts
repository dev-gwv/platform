import { Hono } from 'hono'
import { normName, parseZoomReport } from '@ipc/domain'
import { stAttendanceView, stCsvPreview, stCsvRequest, stLinkRequest, stMission, stMissionPlan, stMissionPlanResult, stMissionRequest, stSyncResult } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { requireAction } from '../../middleware/permissions'
import { fail } from '../../middleware/errors'
import { uuidParam } from '../../lib/params'
import { withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { loadBatch, MISSION_COLUMNS, missionOut, sessionMinutes, type MissionRow } from './shared'
import { prepareAttendance, previewRows, rememberAlias, rememberIgnored, saveAttendance, syncMissionFromZoom } from './sync'

const edit = requireAction('success_tracker', 'edit')

/** A batch's missions, and each mission's attendance: Zoom CSV, Zoom API, linking by hand (0324). */
export const missionsRoutes = new Hono<AppEnv>()
  .get('/batches/:id/missions', async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    const rows = await attempt(c, 'success.missions', () =>
      withUser(c.env, auth.userId, (sql) => sql<MissionRow[]>`select ${MISSION_COLUMNS(sql)} from st_missions where batch_id = ${id} order by number`),
    )
    if (!rows) fail(400, 'We could not load the missions.')
    return c.json(stMission.array().parse(rows.map(missionOut)))
  })

  .post('/batches/:id/missions', edit, async (c) => {
    const batchId = uuidParam(c)
    const body = stMissionRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, body.error.issues[0]?.message ?? 'Give the mission a number and a title.')
    const auth = c.get('auth')
    const d = body.data
    const row = await attempt(
      c,
      'success.mission_create',
      () =>
        withUser(c.env, auth.userId, async (sql) =>
          (await sql<MissionRow[]>`
            insert into st_missions (company_id, batch_id, number, title, live_at, duration_min, zoom_meeting_id, join_url, recording_url, how_to_url)
            values (${auth.companyId}, ${batchId}, ${d.number}, ${d.title}, ${d.live_at ?? null}, ${d.duration_min}, ${d.zoom_meeting_id},
                    ${d.join_url}, ${d.recording_url}, ${d.how_to_url})
            returning ${MISSION_COLUMNS(sql)}`)[0],
        ),
      { onCode: (code) => (code === '23505' ? ('taken' as const) : undefined) },
    )
    if (row === 'taken') fail(409, `Mission ${d.number} is already in this batch.`)
    if (!row) fail(400, 'We could not save the mission.')
    return c.json(stMission.parse(missionOut(row)), 201)
  })

  .patch('/missions/:id', edit, async (c) => {
    const id = uuidParam(c)
    const body = stMissionRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, body.error.issues[0]?.message ?? 'Check the mission’s details.')
    const auth = c.get('auth')
    const d = body.data
    const row = await attempt(
      c,
      'success.mission_update',
      () =>
        withUser(c.env, auth.userId, async (sql) =>
          (await sql<MissionRow[]>`
            update st_missions set number = ${d.number}, title = ${d.title}, live_at = ${d.live_at ?? null}, duration_min = ${d.duration_min},
                   zoom_meeting_id = ${d.zoom_meeting_id}, join_url = ${d.join_url}, recording_url = ${d.recording_url}, how_to_url = ${d.how_to_url},
                   -- A new meeting id means Zoom's report is another one: sync again.
                   zoom_synced_at = case when zoom_meeting_id is distinct from ${d.zoom_meeting_id} then null else zoom_synced_at end
             where id = ${id} and company_id = ${auth.companyId}
            returning ${MISSION_COLUMNS(sql)}`)[0] ?? 'missing',
        ),
      { onCode: (code) => (code === '23505' ? ('taken' as const) : undefined) },
    )
    if (row === 'taken') fail(409, `Mission ${d.number} is already in this batch.`)
    if (!row) fail(400, 'We could not save the mission.')
    if (row === 'missing') fail(404, 'We could not find that mission.')
    return c.json(stMission.parse(missionOut(row)))
  })

  .delete('/missions/:id', edit, async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    const n = await attempt(c, 'success.mission_delete', () =>
      withUser(c.env, auth.userId, async (sql) => (await sql`delete from st_missions where id = ${id} and company_id = ${auth.companyId} returning id`).length),
    )
    if (n === null) fail(400, 'We could not remove the mission.')
    if (n === 0) fail(404, 'We could not find that mission.')
    return c.json({ ok: true })
  })

  // Plan the missions again (0330): "mission 8 is on 15 Dec, then weekly to 12".
  // A mission in the range keeps its title, Zoom id and links and gets its new
  // time; one outside it goes; a missing one is made (with its assignment, by
  // 0330's trigger). A mission with attendance or sent work is never touched.
  .post('/batches/:id/missions/plan', edit, async (c) => {
    const batchId = uuidParam(c)
    const body = stMissionPlan.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, body.error.issues[0]?.message ?? 'Give the first and last mission and the first live.')
    const auth = c.get('auth')
    const d = body.data
    const out = await attempt(c, 'success.mission_plan', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const [b] = await sql<{ id: string }[]>`select id from st_batches where id = ${batchId} and company_id = ${auth.companyId}`
        if (!b) return 'missing' as const
        const rows = await sql<{ id: string; number: number; busy: boolean }[]>`
          select m.id, m.number,
                 (exists (select 1 from st_attendance t where t.mission_id = m.id)
                  or exists (select 1 from st_submissions s join st_assignments a on a.id = s.assignment_id where a.mission_id = m.id)) as busy
            from st_missions m where m.batch_id = ${batchId}`
        const first = new Date(d.first_live_at).getTime()
        const at = (n: number) => new Date(first + (n - d.first_number) * 7 * 86_400_000).toISOString()
        const inRange = (n: number) => n >= d.first_number && n <= d.last_number
        const kept = rows.filter((r) => r.busy).map((r) => r.number).sort((x, y) => x - y)
        const gone = rows.filter((r) => !r.busy && !inRange(r.number)).map((r) => r.id)
        if (gone.length) await sql`delete from st_missions where id = any(${gone}::uuid[])`
        let made = 0
        for (let n = d.first_number; n <= d.last_number; n++) {
          const row = rows.find((r) => r.number === n)
          if (row?.busy) continue
          if (row) {
            await sql`update st_missions set live_at = ${at(n)}, zoom_synced_at = null where id = ${row.id}`
          } else {
            await sql`
              insert into st_missions (company_id, batch_id, number, title, live_at)
              values (${auth.companyId}, ${batchId}, ${n}, ${`Mission ${n}`}, ${at(n)})`
            made++
          }
        }
        await sql`
          update st_batches set mission_count = greatest(1, least(60, (select count(*)::int from st_missions where batch_id = ${batchId})))
           where id = ${batchId}`
        return { made, kept }
      }),
    )
    if (out === 'missing') fail(404, 'We could not find that batch.')
    if (!out) fail(400, 'We could not plan the missions.')
    return c.json(stMissionPlanResult.parse(out))
  })

  .get('/missions/:id/attendance', async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    const out = await attempt(c, 'success.attendance', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const [m] = await sql<MissionRow[]>`select ${MISSION_COLUMNS(sql)} from st_missions where id = ${id}`
        if (!m) return 'missing' as const
        const d = await loadBatch(sql, m.batch_id)
        if (!d) return 'missing' as const
        const names = new Map(d.members.map((x) => [x.id, x.name]))
        const rows = d.attendance.filter((a) => a.mission_id === id && a.joined_at && a.left_at)
        const came = new Set(rows.map((a) => a.member_id))
        return {
          mission: missionOut(m),
          rows: rows
            .map((a) => ({
              key: a.id,
              member_id: a.member_id,
              member_name: a.member_id ? names.get(a.member_id) ?? null : null,
              zoom_name: a.zoom_name ?? '',
              zoom_email: a.zoom_email,
              joined_at: a.joined_at!,
              left_at: a.left_at!,
              minutes: a.minutes,
              stayed_to_end: a.stayed_to_end,
              matched_by: a.matched_by,
            }))
            .sort((a, b) => Number(!!a.member_id) - Number(!!b.member_id) || a.zoom_name.localeCompare(b.zoom_name)),
          absent: rows.length ? d.members.filter((x) => !came.has(x.id)).map((x) => ({ id: x.id, name: x.name })) : [],
          session_minutes: sessionMinutes(d).get(id) ?? null,
        }
      }),
    )
    if (!out) fail(400, 'We could not load the attendance.')
    if (out === 'missing') fail(404, 'We could not find that mission.')
    return c.json(stAttendanceView.parse(out))
  })

  // Zoom → Reports → Usage → Participants, exported as CSV. Without save it
  // is a preview: who matched whom, and who is left to link.
  .post('/missions/:id/attendance/csv', edit, async (c) => {
    const id = uuidParam(c)
    const body = stCsvRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Choose the participants CSV from Zoom.')
    const { visits, skipped } = parseZoomReport(body.data.csv, body.data.offset_min)
    if (!visits.length) fail(422, 'That file has no participants. Export Zoom → Reports → Usage → Participants as CSV.')
    const auth = c.get('auth')
    const out = await attempt(c, 'success.attendance_csv', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const [m] = await sql<MissionRow[]>`select ${MISSION_COLUMNS(sql)} from st_missions where id = ${id}`
        const d = m ? await loadBatch(sql, m.batch_id) : null
        if (!m || !d) return 'missing' as const
        const prepared = prepareAttendance(d, m, visits, [], body.data.links)
        if (body.data.save) await saveAttendance(sql, auth.companyId, id, prepared, 'csv')
        const all = prepared.people.flatMap((p) => p.visits)
        const start = m.live_at ? new Date(m.live_at).getTime() : Math.min(...all.map((v) => new Date(v.joined_at).getTime()))
        const end = Math.max(...all.map((v) => new Date(v.left_at).getTime()))
        return {
          rows: previewRows(d, prepared),
          skipped,
          session_minutes: Number.isFinite(end - start) && end > start ? Math.round((end - start) / 60_000) : null,
          saved: body.data.save,
        }
      }),
    )
    if (!out) fail(400, 'We could not read that file.')
    if (out === 'missing') fail(404, 'We could not find that mission.')
    return c.json(stCsvPreview.parse(out))
  })

  // Link one Zoom row to a student (or unlink it), and remember the name.
  .patch('/attendance/:id', edit, async (c) => {
    const id = uuidParam(c)
    const body = stLinkRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Choose a student.')
    const auth = c.get('auth')
    const to = body.data.member_id
    const out = await attempt(
      c,
      'success.attendance_link',
      () =>
        withUser(c.env, auth.userId, async (sql) => {
          const [a] = await sql<{ id: string; mission_id: string; zoom_name: string | null; zoom_email: string | null }[]>`
            select a.id, a.mission_id, a.zoom_name, a.zoom_email from st_attendance a where a.id = ${id}`
          if (!a) return 'missing' as const
          if (to) {
            const [same] = await sql`
              select 1 from st_members s join st_missions m on m.batch_id = s.batch_id
               where s.id = ${to} and m.id = ${a.mission_id} and s.archived_at is null`
            if (!same) return 'missing' as const
          }
          const how = to ? 'manual' : body.data.ignore ? 'ignored' : null
          await sql`update st_attendance set member_id = ${to}, matched_by = ${how} where id = ${id}`
          const alias = a.zoom_email ?? normName((a.zoom_name ?? '').replace(/\s*\([^()]*\)\s*$/, ''))
          if (to) await rememberAlias(sql, to, alias)
          else if (body.data.ignore) await rememberIgnored(sql, a.mission_id, alias)
          return 'ok' as const
        }),
      { onCode: (code) => (code === '23505' ? ('twice' as const) : undefined) },
    )
    if (out === 'twice') fail(409, 'That student already has a row for this mission.')
    if (!out) fail(400, 'We could not link that row.')
    if (out === 'missing') fail(404, 'We could not find that row or student.')
    return c.json({ ok: true })
  })

  .post('/missions/:id/zoom-sync', edit, async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    const mine = await attempt(c, 'success.zoom_owner', () =>
      withUser(c.env, auth.userId, async (sql) => (await sql`select 1 from st_missions where id = ${id}`).length > 0),
    )
    if (!mine) fail(404, 'We could not find that mission.')
    return c.json(stSyncResult.parse(await syncMissionFromZoom(c.env, id)))
  })
