import { Hono } from 'hono'
import { phoneNorm, rosterFromPaste } from '@ipc/domain'
import { stImportRequest, stImportResult, stMember, stMemberPatch, stMemberRequest } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { requireAction } from '../../middleware/permissions'
import { fail } from '../../middleware/errors'
import { uuidParam } from '../../lib/params'
import { withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { loadBatch, memberOut, scoreBatch } from './shared'
import { applyRoster } from './sync'

const edit = requireAction('success_tracker', 'edit')
const BAD_PHONE = 'Enter a 10-digit Indian mobile number.'

/** A batch's students: the list with their scores, add one, paste many, mark paid (0324). */
export const membersRoutes = new Hono<AppEnv>()
  .get('/batches/:id/members', async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    const data = await attempt(c, 'success.members', () => withUser(c.env, auth.userId, (sql) => loadBatch(sql, id)))
    if (!data) fail(404, 'We could not find that batch.')
    return c.json(stMember.array().parse(scoreBatch(data, Date.now()).map(memberOut)))
  })

  .post('/batches/:id/members', edit, async (c) => {
    const batchId = uuidParam(c)
    const body = stMemberRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Enter the student’s name and mobile number.')
    const phone = phoneNorm(body.data.phone)
    if (!phone) fail(422, BAD_PHONE)
    const auth = c.get('auth')
    const out = await attempt(
      c,
      'success.member_create',
      () =>
        withUser(c.env, auth.userId, async (sql) =>
          (await sql<{ id: string }[]>`
            insert into st_members (company_id, batch_id, name, phone_norm, email, source, paid)
            values (${auth.companyId}, ${batchId}, ${body.data.name}, ${phone}, ${body.data.email}, 'manual', ${body.data.paid})
            returning id`)[0]?.id ?? null,
        ),
      { onCode: (code) => (code === '23505' ? ('taken' as const) : undefined) },
    )
    if (out === 'taken') fail(409, 'That number is already in this batch.')
    if (!out) fail(400, 'We could not add the student.')
    return c.json({ id: out }, 201)
  })

  .patch('/members/:id', edit, async (c) => {
    const id = uuidParam(c)
    const body = stMemberPatch.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Check the student’s details.')
    const d = body.data
    const phone = d.phone === undefined ? undefined : phoneNorm(d.phone)
    if (phone === null) fail(422, BAD_PHONE)
    const hasEmail = Object.prototype.hasOwnProperty.call(d, 'email')
    const auth = c.get('auth')
    const out = await attempt(
      c,
      'success.member_update',
      () =>
        withUser(c.env, auth.userId, async (sql) => {
          const rows = await sql`
            update st_members set
              name = coalesce(${d.name ?? null}, name),
              phone_norm = coalesce(${phone ?? null}, phone_norm),
              email = case when ${hasEmail} then ${d.email ?? null} else email end,
              paid = coalesce(${d.paid ?? null}, paid),
              archived_at = case when ${d.archived === undefined} then archived_at when ${!!d.archived} then now() else null end
             where id = ${id} and company_id = ${auth.companyId} returning id`
          return rows.length ? 'ok' : 'missing'
        }),
      { onCode: (code) => (code === '23505' ? ('taken' as const) : undefined) },
    )
    if (out === 'taken') fail(409, 'That number is already in this batch.')
    if (!out) fail(400, 'We could not save the student.')
    if (out === 'missing') fail(404, 'We could not find that student.')
    return c.json({ ok: true })
  })

  // A pasted list or a CSV: name, phone, email on each line, with or without a header.
  .post('/batches/:id/members/import', edit, async (c) => {
    const batchId = uuidParam(c)
    const body = stImportRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Paste the list of students.')
    const roster = rosterFromPaste(body.data.text)
    const lines = body.data.text.split(/\r?\n/).filter((l) => l.trim()).length
    if (!roster.length) fail(422, 'No mobile numbers found. Put one student on each line: name, phone, email.')
    if (roster.length > 2000) fail(422, 'At most 2,000 students at a time.')
    const auth = c.get('auth')
    const out = await attempt(c, 'success.members_import', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const [b] = await sql<{ id: string; company_id: string }[]>`select id, company_id from st_batches where id = ${batchId}`
        return b ? applyRoster(sql, b, roster, 'csv') : null
      }),
    )
    if (!out) fail(404, 'We could not find that batch.')
    const header = roster.length < lines ? 1 : 0
    return c.json(stImportResult.parse({ ...out, skipped: Math.max(0, lines - header - roster.length) }))
  })
