import { Hono, type Context } from 'hono'
import { createOrderResponse, upiPaidRequest, upiPaidResponse } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { requireOwner } from '../../middleware/permissions'
import { fail } from '../../middleware/errors'
import { withService, withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { audit } from '../../lib/audit'

/**
 * Paying for a plan the second way (0350, 0351). Everything the API does for
 * it is in this file: what /subscription/order answers when the order is not
 * a Razorpay one, and "I've paid". Mounted inside subscriptionRouter
 * (requireAuth).
 */

/** The answer to POST /subscription/order for an order paid this way: who to pay, no Razorpay order. */
export async function upiOrderAnswer(c: Context<AppEnv>, row: { order_id: string; amount: number }, planId: string) {
  const upi = await attempt(c, 'subscription.upi', () =>
    withService(c.env, async (sql) => (await sql<{ id: string | null; name: string | null }[]>`
      select plan_upi_id as id, plan_upi_name as name from platform_secrets limit 1`)[0] ?? null),
  )
  if (!upi?.id) fail(400, 'We could not start checkout.')
  await audit(c, { action: 'subscription.order_created', entityType: 'payment_order', entityId: row.order_id, after: { plan_id: planId, amount: row.amount } })
  return c.json(
    createOrderResponse.parse({ order_id: row.order_id, amount: row.amount, currency: 'INR', method: 'upi_qr', upi_id: upi.id, upi_name: upi.name }),
    201,
  )
}

/** The buyer would rather pay by Razorpay: the order becomes a Razorpay one (the caller makes the provider order). */
export async function orderToRazorpay(c: Context<AppEnv>, orderId: string): Promise<boolean> {
  const done = await attempt(c, 'subscription.order_to_razorpay', () =>
    withService(c.env, (sql) => sql`
      update payment_orders set method = 'razorpay' where id = ${orderId} and status = 'created' and claimed_at is null`).then(() => true),
  )
  return !!done
}

export const subscriptionUpiRouter = new Hono<AppEnv>()
  /**
   * "I've paid". The screenshot is required and is the owner's own upload;
   * the plan starts at once and the platform owner checks the money later.
   */
  .post('/upi-paid', requireOwner(), async (c) => {
    const parsed = upiPaidRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, 'Add the payment screenshot first.')
    const row = await attempt(c, 'subscription.upi_paid', () =>
      withUser(c.env, c.get('auth').userId, async (sql) => {
        const rows = await sql<{ expires_at: string | null; held: boolean }[]>`
          select expires_at::text, held from claim_upi_payment(${parsed.data.order_id}, ${parsed.data.file_id})`
        return rows[0] ?? null
      }),
      { onCode: (code, err) => (code === '22023' ? fail(422, (err as { message?: string }).message ?? 'We could not take that payment.') : undefined) },
    )
    if (!row) fail(400, 'We could not take that payment. Please try again.')
    await audit(c, { action: row.held ? 'subscription.plan_held' : 'subscription.plan_paid', entityType: 'payment_order', entityId: parsed.data.order_id })
    return c.json(upiPaidResponse.parse({ expires_at: row.expires_at ? new Date(row.expires_at).toISOString() : null, held: row.held }))
  })
