import { Hono } from 'hono'
import { stAssignment, stAssignmentRequest, stQueueItem, stQueuePage, stReviewRequest } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { requireAction } from '../../middleware/permissions'
import { fail } from '../../middleware/errors'
import { uuidParam } from '../../lib/params'
import { withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { serve } from '../files/router'
import { loadBatch } from './shared'
import { ASSIGNMENT_COLUMNS, assignmentOut, missionFilter, queueOf, queuePage, type AssignmentRow } from './work'
import { COACH_WILL_CHECK, aiConfigured, releaseAiCheck, runAiCheck, takeAiCheck } from './ai-check'
import { afterChange } from './certificates'
import { indiaMidnight } from './limits'

const edit = requireAction('success_tracker', 'edit')

/**
 * Assignments (0326): made and edited per mission (weekly) or per batch
 * (monthly), always editable again; the "To check" queue, where a mentor's
 * Pass or Ask to redo overrides the AI and is shown to the student as
 * "<name> confirmed". Anything here that can make a student finish -- a new,
 * changed or removed assignment, a Pass -- is followed by the batch's
 * certificates (`afterChange`).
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
    await afterChange(c.env, batchId)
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
    await afterChange(c.env, out.batch_id)
    return c.json(stAssignment.parse(out))
  })

  .delete('/assignments/:id', edit, async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    const gone = await attempt(c, 'success.assignment_delete', () =>
      withUser(
        c.env,
        auth.userId,
        // The students' sends go with it, and their photos with the sends (0344's
        // trigger) -- whoever presses Remove, whatever they may do to `files`.
        (sql) => sql<{ batch_id: string }[]>`
          delete from st_assignments where id = ${id} and company_id = ${auth.companyId} returning batch_id`,
      ),
    )
    if (gone === null) fail(400, 'We could not remove the assignment.')
    if (!gone.length) fail(404, 'We could not find that assignment.')
    // One assignment fewer: students who have then sent everything get their certificates.
    await afterChange(c.env, gone[0]!.batch_id)
    return c.json({ ok: true })
  })

  /**
   * The queue: ?which=to_check (waiting for a coach) or all; ?mission=9 or
   * ?mission=monthly for one mission's sends. With ?limit it comes a page at
   * a time, newest first -- { items, more } -- and ?before=<submitted_at of
   * the last one shown> asks for the next. Without ?limit: the whole list, as
   * the older screen reads it.
   */
  .get('/batches/:id/submissions', async (c) => {
    const id = uuidParam(c)
    const which = c.req.query('which') === 'all' ? 'all' : 'to_check'
    const limit = c.req.query('limit')
    const auth = c.get('auth')
    const d = await attempt(c, 'success.queue', () => withUser(c.env, auth.userId, (sql) => loadBatch(sql, id)))
    if (!d) fail(404, 'We could not find that batch.')
    if (limit === undefined || limit === '') return c.json(stQueueItem.array().parse(queueOf(d, which)))
    return c.json(
      stQueuePage.parse(
        queuePage(d, {
          which,
          mission: missionFilter(c.req.query('mission')),
          limit: Number(limit),
          // A "+" in a time that was not escaped arrives as a space.
          before: c.req.query('before')?.replace(' ', '+') ?? null,
        }),
      ),
    )
  })

  /** A mentor's decision: it overrides the AI's, and the student sees who confirmed it. */
  .post('/submissions/:id/review', edit, async (c) => {
    const id = uuidParam(c)
    const body = stReviewRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, body.error.issues[0]?.message ?? 'Pass it, or say what to redo.')
    const auth = c.get('auth')
    const v = body.data
    const out = await attempt(c, 'success.review', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const [cur] = await sql<{ submitted_at: string; batch_id: string }[]>`
          select s.submitted_at, a.batch_id
            from st_submissions s join st_assignments a on a.id = s.assignment_id
           where s.id = ${id} and s.company_id = ${auth.companyId}
             for update of s`
        if (!cur) return 'missing' as const
        // The decision is for the version on the coach's screen: a newer one is looked at first.
        if (v.submitted_at && new Date(v.submitted_at).getTime() !== new Date(cur.submitted_at).getTime()) return 'newer' as const
        // A pass with no score keeps the AI's; with neither, it stays empty. "Your coach will check this one."
        // was what the student read while it waited: the coach has now, so that sentence goes (only that one --
        // what the AI itself wrote about the work stays).
        await sql`
          update st_submissions
             set status = ${v.decision === 'pass' ? 'passed' : 'needs_redo'},
                 ai_score = coalesce(${v.score ?? null}::int, ai_score),
                 ai_summary = nullif(ai_summary, ${COACH_WILL_CHECK}),
                 reviewed_by = ${auth.userId}, reviewed_at = now(), review_note = ${v.note}
           where id = ${id} and company_id = ${auth.companyId}`
        return { batch: cur.batch_id }
      }),
    )
    if (out === null) fail(400, 'We could not save that.')
    if (out === 'missing') fail(404, 'We could not find that send.')
    if (out === 'newer') fail(409, 'They sent a new version. Refresh.')
    await afterChange(c.env, out.batch)
    return c.json({ ok: true })
  })

  /**
   * Ask the AI again (after a mentor fixed the criteria, say). Only for a send
   * that waits for a coach or was sent back: a pass is final, and once the
   * photos have been removed there is nothing for the AI to look at.
   */
  .post('/submissions/:id/recheck', edit, async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    if (!aiConfigured(c.env)) fail(409, 'The AI check is not switched on. Check this one yourself.')
    let counted = false
    const out = await attempt(c, 'success.recheck', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const [cur] = await sql<{ status: string; files_removed_at: string | null }[]>`
          select status, files_removed_at from st_submissions
           where id = ${id} and company_id = ${auth.companyId} for update`
        if (!cur) return 'missing' as const
        if (cur.status === 'passed') return 'passed' as const
        if (cur.status !== 'needs_review' && cur.status !== 'needs_redo') return 'checking' as const
        if (cur.files_removed_at) return 'removed' as const
        const [today] = await sql<{ n: number }[]>`
          select count(*)::int as n from st_submissions
           where company_id = ${auth.companyId} and ai_checked_at >= ${indiaMidnight()}::timestamptz`
        if (takeAiCheck(auth.companyId, null, today?.n ?? 0) !== 'ok') return 'cap' as const
        counted = true
        // ai_checked_at = when this check began: the hourly tick leaves it alone for ten minutes.
        await sql`
          update st_submissions
             set status = 'ai_checking', reviewed_by = null, reviewed_at = null, review_note = null, ai_error = null,
                 ai_checked_at = now()
           where id = ${id} and company_id = ${auth.companyId}`
        return 'ok' as const
      }),
    )
    // Counted, and then the send could not be marked for checking: the AI is asked nothing, so the studio keeps that check.
    if (counted && out !== 'ok') releaseAiCheck(auth.companyId, null)
    if (out === null) fail(400, 'We could not start the check.')
    if (out === 'missing') fail(404, 'We could not find that send.')
    if (out === 'passed') fail(409, 'This one has passed already. Ask for a redo if you mean to take it back.')
    if (out === 'checking') fail(409, 'The AI is checking this one already.')
    if (out === 'removed') fail(409, 'Its photos and files have been removed, so the AI cannot look again. Check this one yourself.')
    if (out === 'cap') fail(409, 'Your studio has used today’s AI checks. Check this one yourself, or try again tomorrow.')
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
        // "Belongs to a send" is answered by the index on st_submissions.files (0344), not a scan of every send.
        (sql) => sql<{ name: string; mime: string; bytes: Buffer }[]>`
        select f.name, f.mime, f.bytes from files f
         where f.id = ${id} and f.company_id = ${auth.companyId}
           and exists (select 1 from st_submissions s where s.company_id = f.company_id and s.files @> array[${id}::uuid])`,
      ),
    )
    if (!rows) fail(400, 'We could not load that file.')
    if (!rows.length) fail(404, 'That file was not found.')
    return serve(rows[0]!)
  })
