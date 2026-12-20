import { Hono } from 'hono'
import { stAssignment, stAssignmentRequest, stQueueItem, stReviewRequest } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { requireAction } from '../../middleware/permissions'
import { fail } from '../../middleware/errors'
import { uuidParam } from '../../lib/params'
import { withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { serve } from '../files/router'
import { loadBatch } from './shared'
import { ASSIGNMENT_COLUMNS, assignmentOut, queueOf, type AssignmentRow } from './work'
import { aiConfigured, runAiCheck } from './ai-check'

const edit = requireAction('success_tracker', 'edit')

/**
 * Assignments (0326): made and edited per mission (weekly) or per batch
 * (monthly), always editable again; the "To check" queue, where a mentor's
 * Pass or Ask to redo overrides the AI and is shown to the student as
 * "Mentor <name> confirmed".
 */
export const assignmentsRoutes = new Hono<AppEnv>()
  .get('/batches/:id/assignments', async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    const out = await attempt(c, 'success.assignments', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const d = await loadBatch(sql, id)
        return d ? d.assignments.map((a) => assignmentOut(d, a)) : null
      }),
    )
    if (out === null) fail(404, 'We could not find that batch.')
    return c.json(stAssignment.array().parse(out))
  })

  .post('/batches/:id/assignments', edit, async (c) => {
    const batchId = uuidParam(c)
    const body = stAssignmentRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, body.error.issues[0]?.message ?? 'Give the assignment a title.')
    const auth = c.get('auth')
    const v = body.data
    const out = await attempt(
      c,
      'success.assignment_create',
      () =>
        withUser(c.env, auth.userId, async (sql) => {
          if (v.mission_id) {
            const [m] =
              await sql`select 1 from st_missions where id = ${v.mission_id} and batch_id = ${batchId}`
            if (!m) return 'no_mission' as const
            // 0332 made the mission an assignment nobody has touched or sent to:
            // the one written now takes its place.
            await sql`
              delete from st_assignments a
               where a.mission_id = ${v.mission_id} and a.auto
                 and not exists (select 1 from st_submissions s where s.assignment_id = a.id)`
          }
          const [row] = await sql<AssignmentRow[]>`
            insert into st_assignments (company_id, batch_id, mission_id, kind, title, instructions, photos_min, photos_max,
                                        link_rule, text_rule, criteria, opens_at, due_at, how_to_url, help_email)
            select ${auth.companyId}, b.id, ${v.mission_id ?? null}, ${v.kind}, ${v.title}, ${v.instructions}, ${v.photos_min},
                   ${v.photos_max}, ${v.link_rule}, ${v.text_rule}, ${v.criteria}, ${v.opens_at ?? null}, ${v.due_at ?? null},
                   ${v.how_to_url}, ${v.help_email}
              from st_batches b where b.id = ${batchId}
            returning ${ASSIGNMENT_COLUMNS(sql)}`
          if (!row) return null
          const d = await loadBatch(sql, batchId)
          return d ? assignmentOut(d, row) : null
        }),
      { onCode: (code) => (code === '23505' ? ('taken' as const) : undefined) },
    )
    if (out === 'taken') fail(409, 'This mission already has an assignment. Edit that one.')
    if (out === 'no_mission') fail(422, 'That mission is not in this batch.')
    if (!out) fail(404, 'We could not find that batch.')
    return c.json(stAssignment.parse(out), 201)
  })

  .patch('/assignments/:id', edit, async (c) => {
    const id = uuidParam(c)
    const body = stAssignmentRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, body.error.issues[0]?.message ?? 'Check the assignment’s details.')
    const auth = c.get('auth')
    const v = body.data
    const out = await attempt(
      c,
      'success.assignment_update',
      () =>
        withUser(c.env, auth.userId, async (sql) => {
          const [row] = await sql<AssignmentRow[]>`
            update st_assignments a
               set mission_id = ${v.mission_id ?? null}, kind = ${v.kind}, title = ${v.title}, instructions = ${v.instructions},
                   photos_min = ${v.photos_min}, photos_max = ${v.photos_max}, link_rule = ${v.link_rule}, text_rule = ${v.text_rule},
                   criteria = ${v.criteria}, opens_at = ${v.opens_at ?? null}, due_at = ${v.due_at ?? null},
                   how_to_url = ${v.how_to_url}, help_email = ${v.help_email}, auto = false, updated_at = now()
             where a.id = ${id} and a.company_id = ${auth.companyId}
               and (${v.mission_id ?? null}::uuid is null
                    or exists (select 1 from st_missions m where m.id = ${v.mission_id ?? null} and m.batch_id = a.batch_id))
            returning ${ASSIGNMENT_COLUMNS(sql)}`
          if (!row) return 'missing' as const
          const d = await loadBatch(sql, row.batch_id)
          return d ? assignmentOut(d, row) : null
        }),
      { onCode: (code) => (code === '23505' ? ('taken' as const) : undefined) },
    )
    if (out === 'taken') fail(409, 'That mission already has an assignment.')
    if (out === 'missing') fail(404, 'We could not find that assignment.')
    if (!out) fail(400, 'We could not save the assignment.')
    return c.json(stAssignment.parse(out))
  })

  .delete('/assignments/:id', edit, async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    const n = await attempt(c, 'success.assignment_delete', () =>
      withUser(c.env, auth.userId, async (sql) => {
        // The students' photos go with it.
        const gone = await sql<{ files: string[] }[]>`
          delete from st_submissions s using st_assignments a
           where a.id = s.assignment_id and a.id = ${id} and a.company_id = ${auth.companyId} returning s.files::text[] as files`
        const files = gone.flatMap((g) => g.files)
        if (files.length)
          await sql`delete from files where id = any(${files}::uuid[]) and company_id = ${auth.companyId}`
        return (
          await sql`delete from st_assignments where id = ${id} and company_id = ${auth.companyId} returning id`
        ).length
      }),
    )
    if (n === null) fail(400, 'We could not remove the assignment.')
    if (n === 0) fail(404, 'We could not find that assignment.')
    return c.json({ ok: true })
  })

  /** The queue: ?which=to_check (the AI was unsure, or no AI key) or all. */
  .get('/batches/:id/submissions', async (c) => {
    const id = uuidParam(c)
    const which = c.req.query('which') === 'all' ? 'all' : 'to_check'
    const auth = c.get('auth')
    const out = await attempt(c, 'success.queue', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const d = await loadBatch(sql, id)
        return d ? queueOf(d, which) : null
      }),
    )
    if (out === null) fail(404, 'We could not find that batch.')
    return c.json(stQueueItem.array().parse(out))
  })

  /** A mentor's decision: it overrides the AI's, and the student sees who confirmed it. */
  .post('/submissions/:id/review', edit, async (c) => {
    const id = uuidParam(c)
    const body = stReviewRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, body.error.issues[0]?.message ?? 'Pass it, or say what to redo.')
    const auth = c.get('auth')
    const v = body.data
    const n = await attempt(c, 'success.review', () =>
      withUser(
        c.env,
        auth.userId,
        async (sql) =>
          (
            await sql`
          update st_submissions
             set status = ${v.decision === 'pass' ? 'passed' : 'needs_redo'},
                 ai_score = coalesce(${v.score ?? null}::int, ai_score),
                 reviewed_by = ${auth.userId}, reviewed_at = now(), review_note = ${v.note}
           where id = ${id} and company_id = ${auth.companyId}
          returning id`
          ).length,
      ),
    )
    if (n === null) fail(400, 'We could not save that.')
    if (n === 0) fail(404, 'We could not find that send.')
    return c.json({ ok: true })
  })

  /** Ask the AI again (after a mentor fixed the criteria, say). */
  .post('/submissions/:id/recheck', edit, async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    if (!aiConfigured(c.env))
      fail(409, 'The AI check is not switched on: there is no AI key on the server.')
    const n = await attempt(c, 'success.recheck', () =>
      withUser(
        c.env,
        auth.userId,
        async (sql) =>
          (
            await sql`
          update st_submissions set status = 'ai_checking', reviewed_by = null, reviewed_at = null, review_note = null, ai_error = null
           where id = ${id} and company_id = ${auth.companyId} returning id`
          ).length,
      ),
    )
    if (n === null) fail(400, 'We could not start the check.')
    if (n === 0) fail(404, 'We could not find that send.')
    void runAiCheck(c.env, id)
    return c.json({ ok: true })
  })

  /** A photo a student sent, for the queue. Only files that belong to a send in this studio. */
  .get('/files/:id', async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    const rows = await attempt(c, 'success.file', () =>
      withUser(
        c.env,
        auth.userId,
        (sql) => sql<{ name: string; mime: string; bytes: Buffer }[]>`
        select f.name, f.mime, f.bytes from files f
         where f.id = ${id} and f.company_id = ${auth.companyId}
           and exists (select 1 from st_submissions s where s.company_id = f.company_id and f.id = any(s.files))`,
      ),
    )
    if (!rows) fail(400, 'We could not load that file.')
    if (!rows.length) fail(404, 'That file was not found.')
    return serve(rows[0]!)
  })
