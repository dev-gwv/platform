import { Hono } from 'hono'
import { planUpiSettings, planUpiRequest, upiPayment, upiCheckRequest } from '@ipc/contracts'
import { serve } from '../files/router'
import type { AppEnv } from '../../context'
import { fail } from '../../middleware/errors'
import { uuidParam } from '../../lib/params'
import { withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'

/**
 * The platform owner's side of plans paid the second way (0350, 0351): the
 * setting, the list to check and each screenshot. The owner's own login only
 * (is_plan_upi_owner): every other platform admin gets 404, as if none of it
 * were there. Mounted inside platformRouter (requireAuth, platform admin).
 */
export const platformUpiRouter = new Hono<AppEnv>()
  .get('/plans/upi', async (c) => {
    const row = await attempt(c, 'platform.plan_upi', () =>
      withUser(c.env, c.get('auth').userId, async (sql) => (await sql<{ on: boolean; upi_id: string | null; upi_name: string | null }[]>`
        select * from platform_plan_upi()`)[0] ?? null),
      { onCode: (code) => (code === '42501' ? fail(404, 'Not found.') : undefined) },
    )
    if (!row) fail(404, 'Not found.')
    return c.json(planUpiSettings.parse(row))
  })

  .put('/plans/upi', async (c) => {
    const parsed = planUpiRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, parsed.error.issues[0]?.message ?? 'Check the UPI ID.')
    const b = parsed.data
    const done = await attempt(c, 'platform.plan_upi_set', () =>
      withUser(c.env, c.get('auth').userId, (sql) => sql`select platform_set_plan_upi(${b.on}, ${b.upi_id}, ${b.upi_name})`).then(() => true),
      { onCode: (code, err) => (code === '42501' ? fail(404, 'Not found.') : code === '22023' ? fail(422, (err as { message?: string }).message ?? 'Add your UPI ID first.') : undefined) },
    )
    if (!done) fail(400, 'We could not save that.')
    return c.json(planUpiSettings.parse({ on: b.on, upi_id: b.upi_id || null, upi_name: b.upi_name || null }))
  })

  // 0350: plans paid on the QR, newest unchecked first.
  .get('/payments/upi', async (c) => {
    const rows = await attempt(c, 'platform.upi_payments', () =>
      withUser(c.env, c.get('auth').userId, (sql) => sql<Record<string, unknown>[]>`select * from platform_upi_payments()`),
      { onCode: (code) => (code === '42501' ? fail(404, 'Not found.') : undefined) },
    )
    if (!rows) fail(404, 'Not found.')
    const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null)
    return c.json(upiPayment.array().parse(rows.map((r) => ({ ...r, claimed_at: iso(r['claimed_at']), checked_at: iso(r['checked_at']), expires_at: iso(r['expires_at']) }))))
  })

  .get('/payments/:id/upi-file', async (c) => {
    const id = uuidParam(c)
    const rows = await attempt(c, 'platform.upi_file', () =>
      withUser(c.env, c.get('auth').userId, (sql) => sql<{ name: string; mime: string; bytes: Buffer }[]>`
        select * from platform_upi_payment_file(${id})`),
      { onCode: (code) => (code === '42501' ? fail(404, 'Not found.') : undefined) },
    )
    if (!rows) fail(404, 'Not found.')
    if (!rows.length) fail(404, 'That screenshot was not found.')
    return serve(rows[0]!)
  })

  .post('/payments/:id/upi-check', async (c) => {
    const parsed = upiCheckRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, 'Say received or not received.')
    const id = uuidParam(c)
    const rows = await attempt(c, 'platform.upi_check', () =>
      withUser(c.env, c.get('auth').userId, (sql) => sql<{ r: string }[]>`select platform_check_upi_payment(${id}, ${parsed.data.received}) as r`),
      { onCode: (code, err) => (code === '42501' ? fail(404, 'Not found.') : code === '22023' ? fail(409, (err as { message?: string }).message ?? 'We could not change that.') : undefined) },
    )
    if (!rows?.[0]) fail(400, 'We could not save that.')
    return c.json({ result: rows[0].r })
  })
