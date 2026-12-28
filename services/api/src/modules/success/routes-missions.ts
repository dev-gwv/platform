import { Hono } from 'hono'
import { stMission, stMissionPlan, stMissionPlanResult, stMissionRequest } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { requireAction } from '../../middleware/permissions'
import { fail } from '../../middleware/errors'
import { uuidParam } from '../../lib/params'
import { withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { MISSION_COLUMNS, missionOut, type MissionRow } from './shared'
import { attendanceRoutes } from './routes-attendance'
import { afterChange } from './certificates'

const edit = requireAction('success_tracker', 'edit')

/**
 * A batch's missions (0324): the list, one made or changed, one removed, and
 * the plan ("mission 8 on 15 Dec, weekly to 12"). A mission with no Zoom link
 * or meeting of its own uses the batch's (0344). Each mission's attendance is
 * in routes-attendance.ts, mounted at the foot.
 */
export const missionsRoutes = new Hono<AppEnv>()
  .get('/batches/:id/missions', async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    const rows = await attempt(c, 'success.missions', () =>
      withUser(
        c.env,
        auth.userId,
        (sql) => sql<MissionRow[]>`select ${MISSION_COLUMNS(sql)} from st_missions where batch_id = ${id} and company_id = ${auth.companyId} order by number`,
      ),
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
        withUser(c.env, auth.userId, async (sql) => {
          const [b] = await sql`select 1 from st_batches where id = ${batchId} and company_id = ${auth.companyId}`
          if (!b) return 'missing' as const
          const [made] = await sql<MissionRow[]>`
            insert into st_missions (company_id, batch_id, number, title, live_at, duration_min, zoom_meeting_id, join_url, recording_url, how_to_url, how_to_hi_url)
            values (${auth.companyId}, ${batchId}, ${d.number}, ${d.title}, ${d.live_at ?? null}, ${d.duration_min}, ${d.zoom_meeting_id},
                    ${d.join_url}, ${d.recording_url}, ${d.how_to_url}, ${d.how_to_hi_url})
            returning ${MISSION_COLUMNS(sql)}`
          // One more than the batch planned: the plan grows with it (it never shrinks here --
          // a course whose missions are added week by week is not over after the first).
          await sql`
            update st_batches set mission_count = least(60, (select count(*)::int from st_missions where batch_id = ${batchId}))
             where id = ${batchId} and mission_count < (select count(*)::int from st_missions where batch_id = ${batchId})`
          return made
        }),
      { onCode: (code) => (code === '23505' ? ('taken' as const) : undefined) },
    )
    if (row === 'taken') fail(409, `Mission ${d.number} is already in this batch.`)
    if (row === 'missing') fail(404, 'We could not find that batch.')
    if (!row) fail(400, 'We could not save the mission.')
    await afterChange(c.env, batchId)
    return c.json(stMission.parse(missionOut(row)), 201)
  })

  .patch('/missions/:id', edit, async (c) => {
    const id = uuidParam(c)
    const raw: unknown = await c.req.json().catch(() => ({}))
    const hiSent = !!raw && typeof raw === 'object' && 'how_to_hi_url' in raw
    const body = stMissionRequest.safeParse(raw)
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
                   -- A page from before 0353 does not send it: it must not clear the Hindi video.
                   how_to_hi_url = case when ${hiSent} then ${d.how_to_hi_url} else how_to_hi_url end,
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
    // A moved date can end the course (or not): certificates follow.
    await afterChange(c.env, row.batch_id)
    return c.json(stMission.parse(missionOut(row)))
  })

  // Its attendance, its assignment and the students' sent work go with it
  // (their files by a trigger, 0344). The batch plans one mission fewer, so a
  // course cut short can still end -- and students who have then sent
  // everything get their certificates.
  .delete('/missions/:id', edit, async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    const gone = await attempt(c, 'success.mission_delete', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const [m] = await sql<{ batch_id: string }[]>`delete from st_missions where id = ${id} and company_id = ${auth.companyId} returning batch_id`
        if (!m) return 'missing' as const
        await sql`update st_batches set mission_count = greatest(1, mission_count - 1) where id = ${m.batch_id}`
        return m
      }),
    )
    if (gone === null) fail(400, 'We could not remove the mission.')
    if (gone === 'missing') fail(404, 'We could not find that mission.')
    await afterChange(c.env, gone.batch_id)
    return c.json({ ok: true })
  })

  // Plan the missions again (0332): "mission 8 is on 15 Dec, then weekly to 12".
  // A mission in the range keeps its title, Zoom id and links and gets its new
  // time; one outside it goes; a missing one is made (with its assignment, by
  // 0332's trigger). A mission with attendance or sent work is never touched.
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
    await afterChange(c.env, batchId)
    return c.json(stMissionPlanResult.parse(out))
  })

  .route('/', attendanceRoutes)
