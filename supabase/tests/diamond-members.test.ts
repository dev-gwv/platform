import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'

/**
 * 0214: IPC Diamond members get 30 days and the member prices; everyone else
 * gets 7 days and one plan at Rs 1,00,000 + GST a year. A studio proves it is a
 * member by its phone number on the roster, or the platform owner grants it
 * (the screenshot claim was removed in 0314); the owner can revoke.
 */
const migDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations')

const ADMIN = 'd1000000-0000-4000-8000-000000000001'
const OWNER = 'd1000000-0000-4000-8000-000000000002'
const OLD_OWNER = 'd1000000-0000-4000-8000-000000000003'
const STUDIO = 'd1000000-0000-4000-8000-0000000000a1'
const OLD = 'd1000000-0000-4000-8000-0000000000a2'
const IMG = 'd1000000-0000-4000-8000-0000000000f1'
const PDF = 'd1000000-0000-4000-8000-0000000000f2'

let db: PGlite
const q = async <T>(sql: string) => (await db.query<T>(sql)).rows
const one = async <T>(sql: string) => (await q<T>(sql))[0]!
const as = (uid: string | null) => db.exec(`select set_config('request.jwt.claim.sub', '${uid ?? ''}', false)`)
const trialDays = async (id: string) =>
  (await one<{ d: number }>(`select round(extract(epoch from grandfathered_until - created_at) / 86400)::int as d from companies where id = '${id}'`)).d
const tier = async (id: string) => (await one<{ t: string }>(`select member_tier as t from companies where id = '${id}'`)).t

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema if not exists auth;`)
  await db.exec(`create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null, encrypted_password text);`)
  await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`)
  for (const r of ['authenticated', 'anon', 'service_role', 'authenticator']) await db.exec(`create role ${r};`)
  const files = readdirSync(migDir).filter((x) => x.endsWith('.sql') && !x.startsWith('0000_')).sort()
  const cut = files.findIndex((f) => f.startsWith('0214_'))
  expect(cut).toBeGreaterThan(0)
  for (const f of files.slice(0, cut)) await db.exec(readFileSync(join(migDir, f), 'utf8'))

  // A studio already on its 30-day trial before 0214 lands.
  await db.exec(`
    insert into auth.users (id, email) values ('${ADMIN}', 'a@s.test'), ('${OWNER}', 'o@s.test'), ('${OLD_OWNER}', 'x@s.test');
    insert into platform_admins (user_id) values ('${ADMIN}');
    insert into companies (id, name, owner_user_id) values ('${OLD}', 'Old', '${OLD_OWNER}');
  `)
  for (const f of files.slice(cut)) await db.exec(readFileSync(join(migDir, f), 'utf8'))

  await db.exec(`
    insert into companies (id, name, owner_user_id) values ('${STUDIO}', 'New', '${OWNER}');
    insert into users (user_id, company_id, role, name, email) values ('${OWNER}', '${STUDIO}', 'super_admin', 'Owner', 'o@s.test');
    insert into files (id, company_id, name, mime, size_bytes, bytes) values
      ('${IMG}', '${STUDIO}', 'group.png', 'image/png', 3, '\\x010203'),
      ('${PDF}', '${STUDIO}', 'doc.pdf', 'application/pdf', 3, '\\x010203');
  `)
})

describe('a new studio', () => {
  it('is an outsider on a 7-day trial', async () => {
    expect(await tier(STUDIO)).toBe('outsider')
    expect(await trialDays(STUDIO)).toBe(7)
  })

  it('leaves a studio already inside with the 30 days it had', async () => {
    expect(await trialDays(OLD)).toBe(30)
  })

  it('sees the regular Starter, Pro and Studio Max (0262), and cannot order a member plan', async () => {
    const outsider = await q<{ key: string }>(`select key from plans where audience = 'outsider' and is_active order by sort_order`)
    expect(outsider.map((p) => p.key)).toEqual([
      'starter_yearly_regular', 'starter_monthly_regular', 'pro_yearly_regular', 'pro_monthly_regular', 'max_yearly_regular', 'max_monthly_regular',
    ])
    await as(OWNER)
    const member = await one<{ id: string }>(`select id from plans where key = 'starter_yearly'`)
    await expect(db.query(`select * from create_payment_order('${member.id}')`)).rejects.toThrow(/unknown plan/)
    const own = await one<{ id: string }>(`select id from plans where key = 'starter_yearly_regular'`)
    const order = await one<{ amount: string }>(`select amount::text from create_payment_order('${own.id}')`)
    expect(Number(order.amount)).toBe(42465.84)
  })
})

describe('becoming a Diamond member', () => {
  // The screenshot claim (diamond_submit_claim) was removed in 0314: a studio is
  // made a member by its phone number on the roster (diamond_verify_phone) or by
  // the platform owner (platform_diamond_grant, 0277), and can be revoked.
  it('only a platform admin can grant it', async () => {
    await as(OWNER)
    await expect(db.query(`select platform_diamond_grant('${STUDIO}', '9876543210')`)).rejects.toThrow(/platform access only/)
  })

  it('once granted, makes the studio a member with 30 days from sign-up and member plans', async () => {
    await as(ADMIN)
    await db.query(`select platform_diamond_grant('${STUDIO}', '9876543210')`)
    expect(await tier(STUDIO)).toBe('diamond')
    expect(await trialDays(STUDIO)).toBe(30)
    await as(OWNER)
    const member = await one<{ id: string }>(`select id from plans where key = 'starter_monthly'`)
    const order = await one<{ amount: string }>(`select amount::text from create_payment_order('${member.id}')`)
    expect(Number(order.amount)).toBeCloseTo(1999 * 1.18, 2)
  })

  it('can be revoked by the platform owner: back to 7 days and the outsider price', async () => {
    await as(ADMIN)
    await db.query(`select platform_diamond_revoke('${STUDIO}', 'not in the group')`)
    expect(await tier(STUDIO)).toBe('outsider')
    expect(await trialDays(STUDIO)).toBe(7)
  })

  it('the old screenshot claim is gone', async () => {
    const fn = await q(`select 1 from pg_proc where proname = 'diamond_submit_claim'`)
    expect(fn).toHaveLength(0)
  })
})

describe('paying in the app with a personal offer (0320)', () => {
  it('takes the offer off the plan price before GST, and a paid order uses the offer up', async () => {
    await as(null)
    await db.exec(`
      insert into studio_offers (id, company_id, percent, tiers, ends_at)
      values ('d1000000-0000-4000-8000-0000000000e1', '${STUDIO}', 20, array['pro'], now() + interval '3 days')`)
    const pro = await one<{ id: string; price: string }>(`select id, price::text from plans where key = 'pro_monthly_regular'`)
    await as(OWNER)
    const order = await one<{ order_id: string; amount: string }>(`select order_id, amount::text from create_payment_order('${pro.id}')`)
    expect(Number(order.amount)).toBeCloseTo(Math.round(Number(pro.price) * 0.8) * 1.18, 2)

    // An offer for Pro only: Starter is the full price.
    const starter = await one<{ id: string; price: string }>(`select id, price::text from plans where key = 'starter_monthly_regular'`)
    const full = await one<{ amount: string }>(`select amount::text from create_payment_order('${starter.id}')`)
    expect(Number(full.amount)).toBeCloseTo(Number(starter.price) * 1.18, 2)

    await as(null)
    await db.exec(`update payment_orders set status = 'paid' where id = '${order.order_id}'`)
    const used = await one<{ used: boolean; plan: string | null }>(
      `select used_at is not null as used, used_plan as plan from studio_offers where id = 'd1000000-0000-4000-8000-0000000000e1'`)
    expect(used).toEqual({ used: true, plan: 'pro_monthly_regular' })
  })

  it('is off until the platform owner switches it on', async () => {
    expect((await one<{ on: boolean }>(`select plan_pay_online() as on`)).on).toBe(false)
    await as(OWNER)
    await expect(db.query(`select platform_set_plan_pay_online(true)`)).rejects.toThrow(/platform access only/)
  })
})

describe('paying from a brand (0321)', () => {
  const BRAND = 'd1000000-0000-4000-8000-0000000000b1'
  const BRAND_OWNER = 'd1000000-0000-4000-8000-0000000000b2'

  it('buys the plan for the first studio, and the brand follows it', async () => {
    await as(null)
    await db.exec(`
      insert into auth.users (id, email) values ('${BRAND_OWNER}', 'brand@s.test');
      insert into companies (id, name, owner_user_id, brand_of) values ('${BRAND}', 'Second brand', '${BRAND_OWNER}', '${STUDIO}');
      insert into users (user_id, company_id, role, name, email) values ('${BRAND_OWNER}', '${BRAND}', 'super_admin', 'Owner', 'brand@s.test');`)
    const pro = await one<{ id: string; key: string }>(`select id, key from plans where key = 'pro_yearly_regular'`)
    await as(BRAND_OWNER)
    const order = await one<{ order_id: string }>(`select order_id from create_payment_order('${pro.id}')`)
    await as(null)
    expect((await one<{ c: string }>(`select company_id::text as c from payment_orders where id = '${order.order_id}'`)).c).toBe(STUDIO)

    await db.query(`select * from activate_subscription('${order.order_id}', 'pay_test_1')`)
    const plans = await q<{ id: string; plan: string; live: boolean }>(
      `select id::text, plan, plan_expiry > now() as live from companies where id in ('${STUDIO}', '${BRAND}') order by id`)
    expect(plans).toEqual([
      { id: STUDIO, plan: pro.key, live: true },
      { id: BRAND, plan: pro.key, live: true },
    ])
  })
})

describe('phone push (0328)', () => {
  it('queues a bell notification for push only when the person has a phone registered', async () => {
    await as(null)
    const ring = (key: string) =>
      db.exec(`insert into notifications (company_id, recipient_uid, title, dedupe_key) values ('${STUDIO}', '${OWNER}', 'Hello', '${key}')`)
    const queued = async () => (await one<{ n: number }>(`select count(*)::int as n from push_outbox`)).n

    await ring('push-test-1')
    expect(await queued()).toBe(0)

    await db.exec(`insert into device_tokens (user_uid, company_id, platform, token) values ('${OWNER}', '${STUDIO}', 'android', '${'t'.repeat(40)}')`)
    // 0343: a phone whose login holds no live session gets nothing (signed out everywhere).
    await ring('push-test-2a')
    expect(await queued()).toBe(0)
    await db.exec(`insert into refresh_tokens (user_id, family_id, token_hash, expires_at)
                   values ('${OWNER}', gen_random_uuid(), 'push-test-hash', now() + interval '1 day')`)
    await ring('push-test-2')
    expect(await queued()).toBe(1)

    // A phone that was switched off (Firebase said it is gone) is not a reason to queue.
    await db.exec(`update device_tokens set disabled_at = now()`)
    await ring('push-test-3')
    expect(await queued()).toBe(1)
  })

  it('refuses a minimum version that is not a version', async () => {
    await expect(db.exec(`update platform_settings set app_min_version_android = 'latest'`)).rejects.toThrow()
    await db.exec(`update platform_settings set app_min_version_android = '1.4.0'`)
  })
})

describe('a paid order is priced again before its plan starts (0343)', () => {
  it('holds an old order paid below today\'s price, and the platform can still start it', async () => {
    await as(OWNER)
    const max = await one<{ id: string }>(`select id from plans where key = 'max_yearly_regular'`)
    const order = await one<{ order_id: string; amount: string }>(`select order_id, amount::text from create_payment_order('${max.id}')`)
    await as(null)
    // Made two hours ago, at a price lower than the plan costs now (an offer or a credit that has gone).
    await db.exec(`update payment_orders set created_at = now() - interval '2 hours', amount = amount - 5000 where id = '${order.order_id}'`)
    const before = await one<{ plan: string }>(`select plan from companies where id = '${STUDIO}'`)

    const held = await one<{ held: boolean; expires_at: string | null }>(`select held, expires_at::text from activate_subscription('${order.order_id}', 'pay_old')`)
    expect(held).toEqual({ held: true, expires_at: null })
    expect((await one<{ plan: string }>(`select plan from companies where id = '${STUDIO}'`)).plan).toBe(before.plan)
    const row = await one<{ status: string; why: string | null }>(`select status, held_reason as why from payment_orders where id = '${order.order_id}'`)
    expect(row.status).toBe('created')
    expect(row.why).toMatch(/costs .* now/)
    expect((await q(`select 1 from billing_events where kind = 'payment_held' and detail->>'order_id' = '${order.order_id}'`)).length).toBe(1)

    // A studio owner cannot force it; a platform admin can.
    await as(OWNER)
    expect((await one<{ held: boolean }>(`select held from activate_subscription('${order.order_id}', 'pay_old', true)`)).held).toBe(true)
    await as(ADMIN)
    const done = await one<{ held: boolean; duplicate: boolean }>(`select held, duplicate from activate_subscription('${order.order_id}', 'pay_old', true)`)
    expect(done).toEqual({ held: false, duplicate: false })
    expect((await one<{ plan: string }>(`select plan from companies where id = '${STUDIO}'`)).plan).toBe('max_yearly_regular')
  })

  it('starts a fresh order at once, as before', async () => {
    await as(OWNER)
    const max = await one<{ id: string }>(`select id from plans where key = 'max_yearly_regular'`)
    const order = await one<{ order_id: string }>(`select order_id from create_payment_order('${max.id}')`)
    const r = await one<{ held: boolean; duplicate: boolean }>(`select held, duplicate from activate_subscription('${order.order_id}', 'pay_new')`)
    expect(r).toEqual({ held: false, duplicate: false })
  })

  it('keeps the sheet secret where only the service reads it', async () => {
    const grants = await q<{ g: string }>(`select grantee as g from information_schema.role_table_grants where table_name = 'platform_secrets' and grantee in ('authenticated', 'anon')`)
    expect(grants).toEqual([])
  })
})

describe('Diamond plans are paid turn by turn: Razorpay, then the UPI QR (0350)', () => {
  const U = (n: number) => `d1000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`
  const C = (n: number) => `d1000000-0000-4000-8000-0000000002${String(n).padStart(2, '0')}`
  const F = (n: number) => `d1000000-0000-4000-8000-0000000003${String(n).padStart(2, '0')}`
  const order = async (n: number, key = 'starter_monthly') => {
    await as(U(n))
    const plan = await one<{ id: string }>(`select id from plans where key = '${key}'`)
    return one<{ order_id: string; amount: string; method: string }>(`select order_id, amount::text, method from create_payment_order('${plan.id}')`)
  }
  const studio = (n: number) => one<{ plan: string; exp: string | null; way: string | null }>(`select plan, plan_expiry::text as exp, plan_pay_method as way from companies where id = '${C(n)}'`)

  beforeAll(async () => {
    await as(null)
    for (const n of [1, 2, 3]) {
      await db.exec(`
        insert into auth.users (id, email) values ('${U(n)}', 'upi${n}@s.test');
        insert into companies (id, name, owner_user_id, member_tier) values ('${C(n)}', 'Diamond ${n}', '${U(n)}', 'diamond');
        insert into users (user_id, company_id, role, name, email) values ('${U(n)}', '${C(n)}', 'super_admin', 'Owner ${n}', 'upi${n}@s.test');
        insert into files (id, company_id, name, mime, size_bytes, bytes, created_by) values ('${F(n)}', '${C(n)}', 'paid.png', 'image/png', 3, '\\x010203', '${U(n)}');
      `)
    }
  })

  it('is all Razorpay until the owner adds a UPI ID and switches it on', async () => {
    expect((await order(1)).method).toBe('razorpay')
    expect((await studio(1)).way).toBeNull()
    await as(U(1))
    await expect(db.exec(`select platform_set_plan_upi(true, 'me@ybl', 'Me')`)).rejects.toThrow(/platform owner only/)
    // Not even another platform admin: only the owner's own account (the "my account" list, 0319).
    await as(ADMIN)
    await expect(db.exec(`select platform_set_plan_upi(true, 'me@ybl', 'Me')`)).rejects.toThrow(/platform owner only/)
    await expect(db.exec(`select * from platform_plan_upi()`)).rejects.toThrow(/platform owner only/)
    await expect(db.exec(`select * from platform_upi_payments()`)).rejects.toThrow(/platform owner only/)
    await as(null)
    await db.exec(`update platform_settings set sheet_track_emails = '{A@S.test}'`)
    expect((await q(`select 1 from information_schema.columns where table_name = 'platform_settings' and column_name like 'plan_upi%'`)).length).toBe(0)
    await as(ADMIN)
    await expect(db.exec(`select platform_set_plan_upi(true, '', '')`)).rejects.toThrow(/UPI ID/)
    await expect(db.exec(`select platform_set_plan_upi(true, 'not a upi id', 'Me')`)).rejects.toThrow()
    await db.exec(`select platform_set_plan_upi(true, 'studio@ybl', 'Studio AutoPilot')`)
  })

  it('is the way every studio pays once it is on (0351), on any plan', async () => {
    expect((await order(1)).method).toBe('upi_qr')
    expect((await order(2)).method).toBe('upi_qr')
    expect((await order(3, 'pro_monthly')).method).toBe('upi_qr')
    await as(OWNER)
    const max = await one<{ id: string }>(`select id from plans where key = 'max_yearly_regular'`)
    expect((await one<{ method: string }>(`select method from create_payment_order('${max.id}')`)).method).toBe('upi_qr')
  })

  it('stays Razorpay for a buyer who is a platform admin, and for a studio sent back to it', async () => {
    await as(null)
    await db.exec(`insert into platform_admins (user_id) values ('${U(3)}')`)
    expect((await order(3)).method).toBe('razorpay')
    await as(null)
    await db.exec(`delete from platform_admins where user_id = '${U(3)}'`)
    expect((await order(3)).method).toBe('upi_qr')
    await as(null)
    await db.exec(`update companies set plan_pay_method = 'razorpay' where id = '${C(1)}'`)
    expect((await order(1)).method).toBe('razorpay')
  })

  it("starts the plan on I've paid, only with the owner's own screenshot", async () => {
    const o = await order(2)
    const before = await studio(2)
    // Not without a picture of their own; not someone else's order.
    await expect(db.exec(`select * from claim_upi_payment('${o.order_id}', '${F(1)}')`)).rejects.toThrow(/screenshot/)
    await expect(db.exec(`select * from claim_upi_payment('${o.order_id}', '${PDF}')`)).rejects.toThrow(/screenshot/)
    await as(U(1))
    await expect(db.exec(`select * from claim_upi_payment('${o.order_id}', '${F(1)}')`)).rejects.toThrow(/unknown order/)
    const rz = await order(1)
    await expect(db.exec(`select * from claim_upi_payment('${rz.order_id}', '${F(1)}')`)).rejects.toThrow(/unknown order/)

    await as(U(2))
    const r = await one<{ held: boolean; expires_at: string | null }>(`select held, expires_at::text from claim_upi_payment('${o.order_id}', '${F(2)}')`)
    expect(r.held).toBe(false)
    expect(r.expires_at).not.toBeNull()
    const after = await studio(2)
    expect(after.plan).toBe('starter_monthly')
    expect(after.exp).not.toBe(before.exp)
    await expect(db.exec(`select * from claim_upi_payment('${o.order_id}', '${F(2)}')`)).rejects.toThrow(/already with us/)
    // One QR payment at a time, until it is looked at.
    await expect(order(2, 'pro_monthly')).rejects.toThrow(/checking your last payment/)

    // The platform sees it with its screenshot; a studio owner sees nothing.
    await expect(db.exec(`select * from platform_upi_payments()`)).rejects.toThrow(/platform owner only/)
    await expect(db.exec(`select * from platform_upi_payment_file('${o.order_id}')`)).rejects.toThrow(/platform owner only/)
    await as(ADMIN)
    const list = await q<{ order_id: string; has_proof: boolean; check_result: string | null }>(`select order_id, has_proof, check_result from platform_upi_payments()`)
    expect(list).toEqual([{ order_id: o.order_id, has_proof: true, check_result: null }])
    expect((await q(`select 1 from platform_upi_payment_file('${o.order_id}')`)).length).toBe(1)

    // Not received: the plan goes back to what it was, and the studio pays by Razorpay from now on.
    expect((await one<{ r: string }>(`select platform_check_upi_payment('${o.order_id}', false) as r`)).r).toBe('not_received')
    const back = await studio(2)
    expect({ plan: back.plan, exp: back.exp }).toEqual({ plan: before.plan, exp: before.exp })
    expect(back.way).toBe('razorpay')
    expect((await q(`select 1 from payment_transactions where order_id = '${o.order_id}'`)).length).toBe(0)
    expect((await q(`select 1 from company_subscriptions where order_id = '${o.order_id}'`)).length).toBe(0)
    expect((await one<{ status: string }>(`select status from payment_orders where id = '${o.order_id}'`)).status).toBe('failed')
    expect((await order(2)).method).toBe('razorpay')
    // Saying it twice changes nothing.
    await as(ADMIN)
    expect((await one<{ r: string }>(`select platform_check_upi_payment('${o.order_id}', true) as r`)).r).toBe('not_received')
  })

  it('keeps the plan when the owner says the money came', async () => {
    await as(null)
    await db.exec(`update companies set plan_pay_method = 'upi_qr' where id = '${C(3)}'`)
    const o = await order(3)
    expect(o.method).toBe('upi_qr')
    await one(`select held from claim_upi_payment('${o.order_id}', '${F(3)}')`)
    await as(ADMIN)
    expect((await one<{ r: string }>(`select platform_check_upi_payment('${o.order_id}', true) as r`)).r).toBe('received')
    expect((await studio(3)).plan).toBe('starter_monthly')
    expect((await one<{ status: string }>(`select status from payment_orders where id = '${o.order_id}'`)).status).toBe('paid')
    // Looked at, so the studio can buy again.
    expect((await order(3, 'pro_monthly')).method).toBe('upi_qr')
  })

  it('goes back to Razorpay for everyone when the owner switches the QR off', async () => {
    await as(ADMIN)
    await db.exec(`select platform_set_plan_upi(false, 'studio@ybl', 'Studio AutoPilot')`)
    expect((await order(3)).method).toBe('razorpay')
  })
})

