import { Hono } from 'hono'
import { randomBytes } from 'node:crypto'
import { z } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { fail } from '../../middleware/errors'
import { rateLimit } from '../../middleware/security'
import { textParam, uuidParam } from '../../lib/params'
import { withService, withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { teamGate } from './shared'

/**
 * One join link per studio (0335; owner, 21 Dec: "an invitation link ... just
 * one link ... sent into the group. All the details will be shared by the
 * team member only"). The studio copies the link; each person fills in their
 * own details; the studio presses Add (the app then adds them as a member the
 * usual way, POST /team/members) or Decline.
 */
const newToken = () => randomBytes(18).toString('base64url')
const linkOf = (appUrl: string, token: string) => `${appUrl.replace(/\/+$/, '')}/join/${token}`

interface LinkRow {
  token: string
  is_on: boolean
}

export const joinRoutes = new Hono<AppEnv>()
  .get('/join-link', teamGate('create'), async (c) => {
    const auth = c.get('auth')
    const out = await attempt(c, 'team.join_link', () =>
      withUser(c.env, auth.userId, async (sql) => {
        await sql`insert into team_join_links (company_id, token) values (${auth.companyId}, ${newToken()}) on conflict (company_id) do nothing`
        const [l] = await sql<LinkRow[]>`select token, is_on from team_join_links where company_id = ${auth.companyId}`
        const [n] = await sql<{ n: number }[]>`select count(*)::int as n from team_join_requests where company_id = ${auth.companyId} and status = 'waiting'`
        return l ? { url: linkOf(c.env.APP_URL, l.token), is_on: l.is_on, waiting: n?.n ?? 0 } : null
      }),
    )
    if (!out) fail(400, 'We could not load the join link.')
    return c.json(out)
  })

  .patch('/join-link', teamGate('create'), async (c) => {
    const body = z.object({ is_on: z.boolean().optional(), new_link: z.boolean().optional() }).safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Nothing to change.')
    const auth = c.get('auth')
    const out = await attempt(c, 'team.join_link_update', () =>
      withUser(c.env, auth.userId, async (sql) => {
        await sql`insert into team_join_links (company_id, token) values (${auth.companyId}, ${newToken()}) on conflict (company_id) do nothing`
        const [l] = await sql<LinkRow[]>`
          update team_join_links
             set is_on = coalesce(${body.data.is_on ?? null}, is_on),
                 token = case when ${body.data.new_link ?? false} then ${newToken()} else token end
           where company_id = ${auth.companyId}
          returning token, is_on`
        return l ? { url: linkOf(c.env.APP_URL, l.token), is_on: l.is_on } : null
      }),
    )
    if (!out) fail(400, 'We could not change the join link.')
    return c.json(out)
  })

  .get('/join-requests', teamGate('create'), async (c) => {
    const auth = c.get('auth')
    const rows = await attempt(c, 'team.join_requests', () =>
      withUser(c.env, auth.userId, (sql) => sql`
        select q.id, q.name, q.phone, q.email, q.city, q.role_ids::text[] as role_ids, q.other_roles, q.note,
               to_char(q.created_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as created_at,
               coalesce((select array_agg(r.type_name order by r.type_name) from employee_roles r where r.id = any(q.role_ids)), '{}') as role_names
          from team_join_requests q
         where q.company_id = ${auth.companyId} and q.status = 'waiting'
         order by q.created_at desc
         limit 200`),
    )
    if (!rows) fail(400, 'We could not load who is waiting.')
    return c.json(rows)
  })

  // The app has just added them (POST /team/members): mark the request done.
  .post('/join-requests/:id/added', teamGate('create'), async (c) => {
    const id = uuidParam(c)
    const body = z.object({ member_user_id: z.string().uuid().nullish() }).safeParse(await c.req.json().catch(() => ({})))
    const auth = c.get('auth')
    const n = await attempt(c, 'team.join_added', () =>
      withUser(c.env, auth.userId, async (sql) => (await sql`
        update team_join_requests set status = 'added',
               -- Only a person of this studio is kept as who they became (audit, 22 Dec).
               member_user_id = (select u.user_id from users u
                                  where u.user_id = ${body.success ? body.data.member_user_id ?? null : null}::uuid and u.company_id = ${auth.companyId}),
               decided_at = now(), updated_at = now()
         where id = ${id} and company_id = ${auth.companyId} and status = 'waiting' returning id`).length),
    )
    if (n === null) fail(400, 'We could not save that.')
    return c.json({ ok: n > 0 })
  })

  .post('/join-requests/:id/decline', teamGate('create'), async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    const n = await attempt(c, 'team.join_decline', () =>
      withUser(c.env, auth.userId, async (sql) => (await sql`
        update team_join_requests set status = 'declined', decided_at = now(), updated_at = now()
         where id = ${id} and company_id = ${auth.companyId} and status = 'waiting' returning id`).length),
    )
    if (n === null) fail(400, 'We could not save that.')
    if (n === 0) fail(404, 'That request was not found.')
    return c.json({ ok: true })
  })

/** The page a person opens from the group: /public/team-join/:token. */
export const publicJoinRoutes = new Hono<AppEnv>()
  .get('/team-join/:token', async (c) => {
    const token = textParam(c, 'token', 400)
    const rows = await attempt(c, 'team.join_public', () =>
      withService(c.env, (sql) => sql<{ doc: unknown }[]>`select team_join_public(${token}) as doc`),
    )
    if (!rows) fail(503, 'Please try again in a moment.')
    if (!rows[0]?.doc) fail(404, 'This join link is not working any more. Ask the studio for a new one.')
    return c.json(rows[0].doc)
  })

  .post('/team-join/:token', rateLimit({ windowMs: 60 * 60_000, limit: 10 }), async (c) => {
    const token = textParam(c, 'token', 400)
    const b = z
      .object({
        name: z.string().max(200).default(''),
        phone: z.string().max(40).default(''),
        email: z.string().max(300).nullish(),
        city: z.string().max(200).nullish(),
        role_ids: z.array(z.string().uuid()).max(20).default([]),
        other_roles: z.string().max(300).nullish(),
        note: z.string().max(1000).nullish(),
      })
      .safeParse(await c.req.json().catch(() => ({})))
    if (!b.success) fail(422, 'Please check your details.')
    const d = b.data
    const rows = await attempt(c, 'team.join_submit', () =>
      withService(c.env, (sql) => sql<{ r: { status: string; field?: string; again?: boolean } }[]>`
        select team_join_submit(${token}, ${d.name}, ${d.phone}, ${d.email ?? null}, ${d.city ?? null},
                                ${d.role_ids}::uuid[], ${d.other_roles ?? null}, ${d.note ?? null}) as r`),
    )
    const r = rows?.[0]?.r
    if (!r) fail(503, 'Please try again in a moment.')
    if (r.status === 'off') fail(404, 'This join link is not working any more. Ask the studio for a new one.')
    if (r.status === 'invalid') {
      const words: Record<string, string> = { name: 'Type your full name.', phone: 'Enter a valid 10-digit mobile number.', email: 'Check your email.' }
      return c.json({ error: words[r.field ?? ''] ?? 'Please check your details.', field: r.field ?? null }, 422)
    }
    return c.json({ ok: true, again: !!r.again })
  })
