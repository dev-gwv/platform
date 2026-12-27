import { Hono } from 'hono'
import { planQuote, planUsage, diamondPhoneRequest, diamondPhoneResult, brandsState, createBrandRequest, createBrandResponse,
  activateRequest,
  activateResponse,
  upiPaidRequest,
  upiPaidResponse,
  createOrderRequest,
  createOrderResponse,
  plan,
  subscriptionStatus,
} from '@ipc/contracts'
import { planSource } from '@ipc/domain'
import type { AppEnv } from '../../context'
import { requireAuth } from '../../middleware/auth'
import { requireOwner } from '../../middleware/permissions'
import { fail } from '../../middleware/errors'
import { withService, withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { audit } from '../../lib/audit'
import { isDevLike, razorpayConfigured } from '../../lib/env'
import { createRazorpayOrder, fetchOrderPayments, paymentState, verifyRazorpaySignature } from '../../lib/razorpay'
import { pushCover } from '../../lib/gallery-cover'
import { subscriptionOfferRouter } from './offer'

/** One plans row as the contract reads it; numerics arrive as strings from the driver. */
function planRow(r: Record<string, unknown>) {
  return {
    ...r,
    price: Number(r['price']),
    description: (r['description'] as string | null) ?? null,
    currency: (r['currency'] as string | null) ?? 'INR',
    duration_days: r['duration_days'] ?? null,
    features: Array.isArray(r['features']) ? r['features'] : null,
    is_active: true,
    badge: (r['badge'] as string | null) ?? null,
    billing_label: (r['billing_label'] as string | null) ?? null,
    savings_label: (r['savings_label'] as string | null) ?? null,
    monthly_equivalent:
      r['monthly_equivalent'] === null || r['monthly_equivalent'] === undefined ? null : Number(r['monthly_equivalent']),
    sort_order: r['sort_order'] === null || r['sort_order'] === undefined ? null : Number(r['sort_order']),
    free_emails_month: r['free_emails_month'] === null || r['free_emails_month'] === undefined ? null : Number(r['free_emails_month']),
  }
}

/**
 * The plans anyone can see: Starter, Pro and Studio Max at the regular price,
 * and with `?list=member` Diamond Starter, Diamond Pro and Diamond Studio Max
 * at the IPC Diamond member price (owner, 14 Oct: both lists on Plan & billing
 * and the home page, one above the other). Seeing a member price is not
 * buying it: Talk to us on WhatsApp checks the number first (0262).
 */
export const publicPlansRouter = new Hono<AppEnv>().get('/plans', async (c) => {
  const audience = c.req.query('list') === 'member' ? 'diamond' : 'outsider'
  const rows = await attempt(c, 'subscription.public_plans', () =>
    withService(
      c.env,
      (sql) => sql<Record<string, unknown>[]>`
        select id, key, name, price, billing_interval, description, currency, duration_days, features,
               badge, billing_label, savings_label, monthly_equivalent, sort_order, tier, limits, includes, free_emails_month
          from plans
         where is_active and audience = ${audience} and tier is not null
         order by sort_order, price`,
    ),
  )
  if (!rows) fail(503, 'Plans are not available right now.')
  c.header('Cache-Control', 'public, max-age=300')
  return c.json(plan.array().parse(rows.map(planRow)))
})

/**
 * Plans + checkout. The order is priced in SQL (create_payment_order); when
 * Razorpay is configured the same amount is registered with the provider and
 * activation demands the Checkout signature. Without a provider, activation is
 * allowed only on a dev-like bench — never in production.
 */
export const subscriptionRouter = new Hono<AppEnv>()
  .use('*', requireAuth)
  .route('/offer', subscriptionOfferRouter)

  .get('/plans', async (c) => {
    const rows = await attempt(c, 'subscription.plans', () =>
      withUser(
        c.env,
        c.get('auth').userId,
        (sql) => sql`
          select id, key, name, price, billing_interval,
                 description, currency, duration_days, features, is_active,
                 badge, billing_label, savings_label, monthly_equivalent, sort_order,
                 tier, limits, includes, free_emails_month
          from plans
         where is_active = true
           -- A studio sees only its own audience's plans: IPC Diamond members the
           -- member prices, everyone else the one outsider plan (0214).
           and audience = (select member_tier from companies where id = get_current_company_id())
         order by sort_order, price`,
      ),
    )
    if (!rows) fail(400, 'We could not load plans.')
    return c.json(plan.array().parse((rows as Record<string, unknown>[]).map(planRow)))
  })

  /** What paying for each plan would mean now: buy, renew, upgrade (the difference) or later (0242). */
  .get('/quotes', async (c) => {
    const rows = await attempt(c, 'subscription.quotes', () =>
      withUser(
        c.env,
        c.get('auth').userId,
        (sql) => sql<Record<string, unknown>[]>`
          select plan_id, kind, credit, amount, current_name, blocked_until::text as blocked_until
            from my_plan_quotes()`,
      ),
    )
    if (!rows) fail(400, 'We could not load plans.')
    return c.json(
      planQuote.array().parse(
        rows.map((r) => ({ ...r, credit: Number(r['credit'] ?? 0), amount: Number(r['amount'] ?? 0) })),
      ),
    )
  })

  /** Brands on one login (0276): how many there are and whether another may be added. */
  .get('/brands', async (c) => {
    const rows = await attempt(c, 'subscription.brands', () =>
      withUser(c.env, c.get('auth').userId, (sql) => sql<{ v: unknown }[]>`select my_brands() as v`),
    )
    if (!rows?.[0]) fail(400, 'We could not load your brands.')
    return c.json(brandsState.parse(rows[0].v))
  })

  /** A new brand: a studio of its own on this login and this plan. The app switches to it. */
  .post('/brands', requireOwner(), async (c) => {
    const parsed = createBrandRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, 'Give the brand a name of 2 to 80 letters.')
    const auth = c.get('auth')
    const rows = await attempt(c, 'subscription.brands.create', () =>
      withUser(c.env, auth.userId, (sql) => sql<{ id: string }[]>`select create_brand(${parsed.data.name}) as id`),
    )
    if (!rows?.[0]) fail(400, 'We could not add the brand. Please try again.')
    await audit(c, { action: 'company.brand_added', entityType: 'company', entityId: auth.companyId, after: { name: parsed.data.name } })
    return c.json(createBrandResponse.parse({ profile_id: rows[0].id }))
  })

  /** The studio's plan, its limits and this month's use, for the bars on its Subscription page. */
  .get('/usage', async (c) => {
    const rows = await attempt(c, 'subscription.usage', () =>
      withUser(c.env, c.get('auth').userId, (sql) => sql<{ v: unknown }[]>`select my_plan_usage() as v`),
    )
    if (!rows?.[0]) fail(400, 'We could not load your plan.')
    return c.json(planUsage.parse(rows[0].v))
  })

  // Lovable parity: extended status (current/latest/can_purchase/webhook + history + recovery).
  //
  // Every column here used to be invented: companies.plan_key / plan_name /
  // plan_gate, users.plan_gate / plan_expiry and payment_orders.expires_at
  // exist on no table, so this endpoint 400'd on every call and the screen
  // showed "This didn't load". The real facts: the key is companies.plan, the
  // name comes from plans, an order's expiry is on the company_subscriptions
  // row activation writes, and the gate is derived — with the same CASE
  // 0004_access_control uses, so this and the access payload cannot disagree
  // about whether a studio has paid.
  .get('/status', async (c) => {
    const auth = c.get('auth')
    const row = await attempt(c, 'subscription.status', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const comp = await sql<Record<string, unknown>[]>`
          select c.plan as plan_key,
                 p.name as plan_name,
                 c.plan_expiry::text as plan_expiry,
                 company_access_until(c.plan_expiry, c.grandfathered_until, c.grace_until)::text as access_until,
                 c.member_tier,
                 case
                   when coalesce(c.plan_expiry,         'epoch'::timestamptz) > now() then 'active'
                   when coalesce(c.grandfathered_until, 'epoch'::timestamptz) > now() then 'grandfathered'
                   when coalesce(c.grace_until,         'epoch'::timestamptz) > now() then 'grace'
                   else 'expired'
                 end as plan_gate
            from companies c
            left join plans p on p.key = c.plan
           where c.id = ${auth.companyId}`
        const orders = await sql<Record<string, unknown>[]>`
          select o.id, o.status, o.amount, pl.name as plan_name,
                 o.created_at::text as created_at,
                 cs.expires_at::text as expires_at
            from payment_orders o
            left join plans pl on pl.id = o.plan_id
            left join lateral (
              -- Linked from 0131 onward; older rows fall back to the
              -- subscription for the same plan that started right after.
              select s.expires_at from company_subscriptions s
               where s.company_id = o.company_id
                 and (s.order_id = o.id
                      or (s.order_id is null and s.plan_id = o.plan_id and s.started_at >= o.created_at))
               order by s.order_id nulls last, s.started_at
               limit 1
            ) cs on true
           where o.company_id = ${auth.companyId}
           order by o.created_at desc
           limit 10`
        const claim = await sql<{ status: string; reason: string | null; created_at: string }[]>`
          select status, reason, created_at::text as created_at from diamond_claims
           where company_id = ${auth.companyId} and decided_by is distinct from 'superseded'
           order by created_at desc limit 1`
        const link = await sql<{ l: string | null; pay: boolean }[]>`select diamond_group_link as l, plan_pay_online() as pay from platform_settings limit 1`
        return { comp: comp[0] ?? {}, orders, claim: claim[0] ?? null, groupLink: link[0]?.l ?? null, pay: link[0]?.pay ?? false }
      }),
    )
    if (!row) fail(400, 'We could not load subscription status.')
    const comp = row.comp as Record<string, unknown>
    const gate = (comp['plan_gate'] as string ?? 'expired') as 'active' | 'grandfathered' | 'grace' | 'expired'
    const orders = row.orders as Record<string, unknown>[]
    const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
    const accessUntil = str(comp['access_until'])
    const daysLeft = accessUntil ? Math.ceil((new Date(accessUntil).getTime() - Date.now()) / 86_400_000) : null
    // 0210: open access that ends within a couple of months is the 30-day
    // trial; the long grants a platform admin gives by hand stay
    // "grandfathered".
    const source = planSource(gate, orders, str(comp['plan_name']))
    return c.json(subscriptionStatus.parse({
      plan_key: str(comp['plan_key']),
      plan_name: str(comp['plan_name']),
      plan_gate: gate,
      plan_expiry: str(comp['plan_expiry']),
      access_until: accessUntil,
      days_left: daysLeft,
      can_purchase: gate !== 'active',
      plan_source: source === 'grandfathered' && daysLeft !== null && daysLeft <= 60 ? 'trial' : source,
      latest_order_id: (orders[0]?.['id'] as string | undefined) ?? null,
      latest_order_status: (orders[0]?.['status'] as string | undefined) ?? null,
      webhook_configured: Boolean(c.env.RAZORPAY_WEBHOOK_SECRET),
      pay_online: row.pay && razorpayConfigured(c.env),
      member_tier: comp['member_tier'] === 'diamond' ? 'diamond' : 'outsider',
      diamond_claim: row.claim,
      diamond_group_link: row.groupLink,
      history: orders.map((o) => ({
        id: String(o['id']),
        plan_name: str(o['plan_name']),
        // numeric(12,2) arrives as a string from the driver, not a number —
        // the old `typeof === 'number'` test nulled every amount.
        amount: o['amount'] === null || o['amount'] === undefined ? null : Number(o['amount']),
        status: str(o['status']),
        created_at: str(o['created_at']),
        expires_at: str(o['expires_at']),
      })),
    }))
  })

  .post('/order', requireOwner(), async (c) => {
    const parsed = createOrderRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, 'A plan is required.')
    // 0320: plans are paid here only while the platform owner has it on and the keys are set.
    if (!isDevLike(c.env)) {
      const on = await attempt(c, 'subscription.pay_online', () =>
        withService(c.env, async (sql) => (await sql<{ on: boolean }[]>`select plan_pay_online() as on`)[0]?.on ?? false),
      )
      if (!on || !razorpayConfigured(c.env)) fail(409, 'Paying here is not switched on yet. Talk to us on WhatsApp and we will set your plan up.')
    }
    const planId = parsed.data.plan_id

    const row = await attempt(c, 'subscription.order', () =>
      withUser(c.env, c.get('auth').userId, async (sql) => {
        const rows = await sql<{ order_id: string; amount: number; method: 'razorpay' | 'upi_qr' }[]>`
          select * from create_payment_order(p_plan_id => ${planId})`
        return rows[0] ?? null
      }),
      // A lower plan waits for the current one to end; the database says until when.
      { onCode: (code, err) => (code === '22023' ? fail(422, (err as { message?: string }).message ?? 'That plan is not available yet.') : undefined) },
    )
    if (!row) fail(400, 'We could not start checkout.')

    // 0350: this studio's turn is the platform's own UPI QR. No Razorpay order
    // is made; the app draws the QR with the amount in it.
    if (row.method === 'upi_qr') {
      const upi = await attempt(c, 'subscription.upi', () =>
        withService(c.env, async (sql) => (await sql<{ id: string | null; name: string | null }[]>`
          select plan_upi_id as id, plan_upi_name as name from platform_secrets limit 1`)[0] ?? null),
      )
      if (!upi?.id) fail(400, 'We could not start checkout.')
      await audit(c, {
        action: 'subscription.order_created',
        entityType: 'payment_order',
        entityId: row.order_id,
        after: { plan_id: planId, amount: row.amount, method: 'upi_qr' },
      })
      return c.json(
        createOrderResponse.parse({ order_id: row.order_id, amount: row.amount, currency: 'INR', method: 'upi_qr', upi_id: upi.id, upi_name: upi.name }),
        201,
      )
    }

    let razorpayOrderId: string | null = null
    if (razorpayConfigured(c.env)) {
      const provider = await attempt(c, 'subscription.razorpay_order', () =>
        createRazorpayOrder(c.env, {
          amountRupees: row.amount,
          receipt: row.order_id,
          notes: { company_id: c.get('auth').companyId, plan_id: planId },
        }),
      )
      if (!provider) fail(400, 'We could not reach the payment provider. Please try again.')
      razorpayOrderId = provider.id
      // payment_orders has no client write policy (0016); the provider id is
      // set by the API alone, under the service role.
      const stored = await attempt(c, 'subscription.store_provider_order', () =>
        withService(
          c.env,
          (sql) => sql`
            update payment_orders set razorpay_order_id = ${razorpayOrderId}
            where id = ${row.order_id}`,
        ),
      )
      if (!stored) fail(400, 'We could not start checkout.')
    }

    await audit(c, {
      action: 'subscription.order_created',
      entityType: 'payment_order',
      entityId: row.order_id,
      after: { plan_id: planId, amount: row.amount, razorpay_order_id: razorpayOrderId },
    })

    return c.json(
      createOrderResponse.parse({
        order_id: row.order_id,
        amount: row.amount,
        currency: 'INR',
        razorpay_order_id: razorpayOrderId,
        key_id: razorpayConfigured(c.env) ? c.env.RAZORPAY_KEY_ID : null,
      }),
      201,
    )
  })

  /**
   * 0350: "I've paid" on the UPI QR. The screenshot is required and is the
   * owner's own upload; the plan starts at once (owner, 28 Dec) and the
   * platform owner checks the money on Platform -> Payments afterwards.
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
    await audit(c, { action: row.held ? 'subscription.upi_held' : 'subscription.upi_paid', entityType: 'payment_order', entityId: parsed.data.order_id })
    return c.json(upiPaidResponse.parse({ expires_at: row.expires_at ? new Date(row.expires_at).toISOString() : null, held: row.held }))
  })

  // "I am an IPC Diamond member": the owner sends a screenshot of the IPC
  // Diamonds - Premium group (uploaded through /files first). Claude reads the
  // group name off it and a match approves at once; anything else is either
  // rejected with the reason or, when it could not be read, left for the
  // platform team. Every claim is in the platform inbox, revocable (0214).
  /**
   * "I am an IPC Diamond member": the owner's registered mobile number,
   * checked against the member list copied from the platform owner's sheet
   * (0262). A match gives member prices and 30 days from sign-up. Ten tries a
   * day, and one number opens one studio, so the list cannot be guessed.
   */
  .post('/diamond/verify', requireOwner(), async (c) => {
    const parsed = diamondPhoneRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, 'Type the mobile number you registered with IPC.')
    const auth = c.get('auth')
    const rows = await attempt(c, 'subscription.diamond_verify', () =>
      withService(c.env, (sql) => sql<{ r: string; u: string | null }[]>`
        select diamond_verify_phone(${auth.companyId}, ${parsed.data.phone}) as r,
               (select company_access_until(plan_expiry, grandfathered_until, grace_until)::text
                  from companies where id = ${auth.companyId}) as u`),
    )
    if (!rows?.[0]) fail(400, 'We could not check that number. Please try again.')
    const outcome = rows[0].r as 'verified' | 'already' | 'not_found' | 'taken' | 'too_many'
    await audit(c, { action: `subscription.diamond_phone_${outcome}`, entityType: 'company', entityId: auth.companyId })
    // The trial line is read after the update, so a match shows its 30 days.
    const after = outcome === 'verified'
      ? await attempt(c, 'subscription.diamond_until', () =>
          withService(c.env, (sql) => sql<{ u: string | null }[]>`
            select company_access_until(plan_expiry, grandfathered_until, grace_until)::text as u
              from companies where id = ${auth.companyId}`),
        )
      : null
    return c.json(diamondPhoneResult.parse({ outcome, access_until: after?.[0]?.u ?? rows[0].u }))
  })

  // The old screenshot claim (POST /diamond/claim) is gone (audit, 21 Nov):
  // membership is checked by the registered phone number alone (/diamond/verify).

  .post('/activate', requireOwner(), async (c) => {
    const parsed = activateRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, 'Invalid activation payload.')
    const { order_id, payment_id, signature } = parsed.data

    // The signature is the proof of payment. It is optional in the contract
    // only so a dev bench without a provider can exercise the flow; anywhere a
    // provider is configured, or that is not dev-like, its absence is a refusal.
    const providerOn = razorpayConfigured(c.env)
    if (providerOn || !isDevLike(c.env)) {
      if (!signature) fail(400, 'Payment verification failed.')
      // 0321: an order made from a brand belongs to the first studio, which a
      // brand's own session cannot read, so the order is read as the service,
      // held to the caller's first studio.
      const razorpayOrderId = await attempt(c, 'subscription.lookup_order', () =>
        withService(c.env, async (sql) => {
          const rows = await sql<{ razorpay_order_id: string | null }[]>`
            select razorpay_order_id from payment_orders
             where id = ${order_id} and company_id = brand_root(${c.get('auth').companyId})`
          return rows[0]?.razorpay_order_id ?? null
        }),
      )
      if (!razorpayOrderId) fail(400, 'Payment verification failed.')
      const ok = await verifyRazorpaySignature(
        `${razorpayOrderId}|${payment_id}`,
        signature,
        c.env.RAZORPAY_KEY_SECRET ?? '',
      )
      if (!ok) fail(400, 'Payment verification failed.')
      // The signature proves the payment is this order's, not that the money
      // was captured (audit, 22 Dec): Razorpay signs on authorization. Ask
      // Razorpay; a payment still pending, or Razorpay not answering, is left
      // to the webhook, and the page says the plan starts in a few minutes.
      if (providerOn) {
        const payments = await attempt(c, 'subscription.payment_state', () => fetchOrderPayments(c.env, razorpayOrderId))
        const state = payments ? paymentState(payments, payment_id) : 'pending'
        if (state === 'no') fail(400, 'Payment verification failed.')
        if (state === 'pending') return c.json({ error: 'We have your payment. Your plan starts in a few minutes.', pending: true }, 202)
      }
    }

    const row = await attempt(c, 'subscription.activate', () =>
      withUser(c.env, c.get('auth').userId, async (sql) => {
        const rows = await sql<{ duplicate: boolean; expires_at: string | null; held: boolean }[]>`
          select * from activate_subscription(
            p_order_id => ${order_id},
            p_payment_id => ${payment_id})`
        return rows[0] ?? null
      }),
    )
    if (!row) fail(400, 'We could not activate your plan.')
    // 0343: paid on an old price (an offer or a credit that no longer applies).
    // The money is safe; the platform team starts the plan or refunds it.
    if (row.held) {
      await audit(c, { action: 'subscription.payment_held', entityType: 'payment_order', entityId: order_id, after: { payment_id } })
      return c.json({ error: 'We have your payment. The price of this plan changed since you started, so our team will set your plan right within a day.', pending: true }, 202)
    }

    // What the plan covers in Frameline (Drive galleries) moves with it (0307), as when a plan is given by hand.
    void withService(c.env, async (sql) => (await sql<{ id: string }[]>`select company_id as id from payment_orders where id = ${order_id}`)[0]?.id)
      .then((id) => (id ? pushCover(c.env, id) : undefined))
      .catch(() => undefined)
    await audit(c, {
      action: row.duplicate ? 'subscription.activate_replayed' : 'subscription.activated',
      entityType: 'payment_order',
      entityId: order_id,
      after: { payment_id, expires_at: row.expires_at },
    })
    return c.json(activateResponse.parse(row))
  })
