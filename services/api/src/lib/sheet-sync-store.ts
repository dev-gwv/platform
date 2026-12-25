import { randomBytes } from 'node:crypto'
import type { SheetSyncSettings, SheetSyncStatus } from '@ipc/contracts'
import type { Env } from '../context'
import { withService } from './db'
import { describeError, log } from './log'
import { getTicket, ticketLink } from './support-ticket-store'
import {
  appsScript,
  paidRow,
  readScriptReply,
  saleRow,
  SALES_HEADERS,
  SHEET_BATCH,
  SHEET_TAB_NAME,
  SUPPORT_HEADERS,
  supportRow,
  type PaidSource,
  type SaleSource,
  type SheetTab,
} from './sheet-sync'

/**
 * The owner's Google Sheet (0319): settings, the queue and the posts to his
 * Apps Script. Rows are queued by database triggers (sales from audit_logs and,
 * since 0348, from payment_transactions; support from support_tickets) and
 * sent here on the five-minute tick.
 */

interface Row {
  sheet_on: boolean
  sheet_hook_url: string | null
  sheet_hook_secret: string | null
  sheet_track_emails: string[]
  sheet_checked_at: string | null
  sheet_error: string | null
}

const readRow = async (env: Env): Promise<Row> =>
  withService(env, async (sql) => {
    // The link and the secret live in platform_secrets (0343): platform_settings
    // is readable by every signed-in role, that table by the service alone.
    const [r] = await sql<Row[]>`
      select s.sheet_on, x.sheet_hook_url, x.sheet_hook_secret, s.sheet_track_emails,
             s.sheet_checked_at::text as sheet_checked_at, s.sheet_error
        from platform_settings s left join platform_secrets x on x.id
       limit 1`
    if (!r) throw new Error('platform_settings has no row')
    if (r.sheet_hook_secret) return r
    // The secret is made once, here, and lives only in the script and this row.
    const secret = randomBytes(24).toString('base64url')
    await sql`insert into platform_secrets (id, sheet_hook_secret) values (true, ${secret})
              on conflict (id) do update set sheet_hook_secret = coalesce(platform_secrets.sheet_hook_secret, excluded.sheet_hook_secret)`
    const [again] = await sql<{ s: string }[]>`select sheet_hook_secret as s from platform_secrets limit 1`
    return { ...r, sheet_hook_secret: again?.s ?? secret }
  })

export async function sheetStatus(env: Env): Promise<SheetSyncStatus> {
  const r = await readRow(env)
  const counts = await withService(env, (sql) => sql<{ tab: SheetTab; status: string; n: number }[]>`
    select tab, status, count(*)::int as n from sheet_outbox group by 1, 2`)
  const n = (tab: SheetTab, status: string) => counts.find((c) => c.tab === tab && c.status === status)?.n ?? 0
  return {
    on: r.sheet_on,
    url: r.sheet_hook_url,
    track_emails: r.sheet_track_emails,
    checked_at: r.sheet_checked_at,
    error: r.sheet_error,
    script: appsScript(r.sheet_hook_secret ?? ''),
    sales: { queued: n('sales', 'queued'), sent: n('sales', 'sent'), failed: n('sales', 'failed') },
    support: { queued: n('support', 'queued'), sent: n('support', 'sent'), failed: n('support', 'failed') },
  }
}

export async function saveSheetSettings(env: Env, s: SheetSyncSettings): Promise<void> {
  await withService(env, async (sql) => {
    await sql`update platform_settings set sheet_on = ${s.on},
                     sheet_track_emails = ${s.track_emails.map((e) => e.toLowerCase())}, sheet_error = null`
    await sql`insert into platform_secrets (id, sheet_hook_url) values (true, ${s.url})
              on conflict (id) do update set sheet_hook_url = excluded.sheet_hook_url`
  })
}

/** Post batches to the script. Apps Script answers through a redirect, which fetch follows as a GET. */
async function post(url: string, secret: string, batches: { name: string; headers: readonly string[]; rows: (string | number)[][] }[]) {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ secret, batches }),
      redirect: 'follow',
      signal: AbortSignal.timeout(45_000),
    })
    return readScriptReply(res.status, await res.text())
  } catch (err) {
    return { ok: false as const, error: `The sheet could not be reached: ${describeError(err).message.slice(0, 150)}` }
  }
}

/** A test post with no rows: proves the link, the access and the secret. */
export async function testSheet(env: Env): Promise<{ ok: boolean; error: string | null }> {
  const r = await readRow(env)
  if (!r.sheet_hook_url) return { ok: false, error: 'Paste the Web app link first.' }
  const res = await post(r.sheet_hook_url, r.sheet_hook_secret ?? '', [])
  await withService(env, (sql) => sql`
    update platform_settings set sheet_checked_at = now(), sheet_error = ${res.ok ? null : res.error}`)
  return { ok: res.ok, error: res.ok ? null : res.error }
}

/** The sales rows for these ids (an audit row, or a payment a studio made itself), read as they stand now. */
async function salesRows(env: Env, ids: string[]): Promise<Map<string, (string | number)[]>> {
  const paid = await withService(env, (sql) => sql<(Omit<PaidSource, 'at' | 'amount'> & { at: Date; amount: string | null })[]>`
    select t.id, t.created_at as at, o.kind, t.razorpay_payment_id as "paymentId", t.amount::text as amount,
           pp.name || case pp.billing_interval when 'yearly' then ', yearly' else ', monthly' end as "paidPlan",
           coalesce(c.display_name, c.name) as studio,
           nullif(btrim(u.name), '') as owner,
           coalesce(nullif(btrim(u.phone), ''), nullif(btrim(c.invoice_phone), '')) as phone,
           u.email,
           case when p.name is null then null
                else p.name || case p.billing_interval when 'yearly' then ', yearly' else ', monthly' end end as plan,
           company_access_until(c.plan_expiry, c.grandfathered_until, c.grace_until)::text as "accessUntil"
      from payment_transactions t
      join payment_orders o on o.id = t.order_id
      join companies c on c.id = t.company_id
      left join plans pp on pp.id = o.plan_id
      left join users u on u.user_id = c.owner_user_id and u.company_id = c.id
      left join plans p on p.key = c.plan
     where t.id = any(${ids}::uuid[])`)
  const out = new Map<string, (string | number)[]>(
    paid.map((r) => [r.id, paidRow({ ...r, at: new Date(r.at).toISOString(), amount: r.amount === null ? null : Number(r.amount) })]),
  )
  const rows = await withService(env, (sql) => sql<(Omit<SaleSource, 'at'> & { at: Date })[]>`
    select a.id, a.created_at as at, a.action, a.after,
           coalesce(c.display_name, c.name) as studio,
           nullif(btrim(o.name), '') as owner,
           coalesce(nullif(btrim(o.phone), ''), nullif(btrim(c.invoice_phone), '')) as phone,
           o.email,
           case when p.name is null then null
                else p.name || case p.billing_interval when 'yearly' then ', yearly' else ', monthly' end end as plan,
           gp.name as "givenPlan",
           company_access_until(c.plan_expiry, c.grandfathered_until, c.grace_until)::text as "accessUntil",
           coalesce(nullif(btrim(byu.name), ''), au.email) as "by"
      from audit_logs a
      left join companies c on a.entity_type = 'company' and c.id::text = a.entity_id
                            or a.action = 'platform.wallet_credit' and c.id::text = a.entity_id
      left join users o on o.user_id = c.owner_user_id and o.company_id = c.id
      left join plans p on p.key = c.plan
      left join plans gp on gp.key = a.after ->> 'plan_key'
      left join auth.users au on au.id = a.actor_user_id
      left join users byu on byu.user_id = a.actor_user_id and byu.company_id = a.company_id
     where a.id = any(${ids}::uuid[])`)
  for (const r of rows) out.set(r.id, saleRow({ ...r, at: new Date(r.at).toISOString() }))
  return out
}

/**
 * Send what waits, oldest first, a batch per tab. Off, or with no link, it
 * sends nothing and the rows wait. A failed post leaves them queued; after
 * five tries a row is marked failed (Platform shows how many).
 */
export async function drainSheet(env: Env): Promise<{ sent: number; failed: number } | null> {
  const r = await readRow(env)
  if (!r.sheet_on || !r.sheet_hook_url) return null
  const queued = await withService(env, (sql) => sql<{ id: string; tab: SheetTab; ref: string }[]>`
    select id, tab, ref from sheet_outbox where status = 'queued' order by created_at limit ${SHEET_BATCH * 2}`)
  if (!queued.length) return { sent: 0, failed: 0 }

  const sales = queued.filter((q) => q.tab === 'sales').slice(0, SHEET_BATCH)
  const support = queued.filter((q) => q.tab === 'support').slice(0, SHEET_BATCH)
  const saleMap = sales.length ? await salesRows(env, sales.map((s) => s.ref)) : new Map<string, (string | number)[]>()
  const supportRows: (string | number)[][] = []
  const gone: string[] = []
  for (const q of support) {
    const t = await getTicket(env, q.ref).catch(() => null)
    if (t) supportRows.push(supportRow(t, ticketLink(env, t.id)))
    else gone.push(q.id)
  }
  for (const q of sales) if (!saleMap.has(q.ref)) gone.push(q.id)

  const batches = [
    ...(saleMap.size ? [{ name: SHEET_TAB_NAME.sales, headers: SALES_HEADERS, rows: [...saleMap.values()] }] : []),
    ...(supportRows.length ? [{ name: SHEET_TAB_NAME.support, headers: SUPPORT_HEADERS, rows: supportRows }] : []),
  ]
  const ids = [...sales, ...support].map((q) => q.id).filter((id) => !gone.includes(id))
  const res = batches.length ? await post(r.sheet_hook_url, r.sheet_hook_secret ?? '', batches) : { ok: true as const, written: 0 }

  return withService(env, async (sql) => {
    // A row whose source is gone (a deleted ticket) has nothing to write.
    if (gone.length) await sql`update sheet_outbox set status = 'sent', sent_at = now(), last_error = 'Nothing to write any more.' where id = any(${gone}::uuid[])`
    if (res.ok) {
      await sql`update sheet_outbox set status = 'sent', sent_at = now(), last_error = null, updated_at = now() where id = any(${ids}::uuid[]) and status = 'queued'`
      await sql`update platform_settings set sheet_checked_at = now(), sheet_error = null`
      return { sent: ids.length, failed: 0 }
    }
    log.warn({ error: res.error }, 'sheet sync: post refused')
    const failed = await sql`
      update sheet_outbox set attempts = attempts + 1, last_error = ${res.error}, updated_at = now(),
             status = case when attempts + 1 >= 5 then 'failed' else 'queued' end
       where id = any(${ids}::uuid[]) and status = 'queued' and attempts + 1 >= 5 returning id`
    await sql`update sheet_outbox set attempts = attempts + 1, last_error = ${res.error}, updated_at = now()
               where id = any(${ids}::uuid[]) and status = 'queued'`
    await sql`update platform_settings set sheet_checked_at = now(), sheet_error = ${res.error}`
    return { sent: 0, failed: failed.length }
  })
}

/**
 * The last N days into the queue: sales from the audit trail (tracked
 * accounts only), plans studios paid for online, and every ticket touched since. Rows already sent are sent
 * again, which the script writes in place. Failed rows are tried again.
 */
export async function backfillSheet(env: Env, days: number): Promise<{ sales: number; support: number }> {
  return withService(env, async (sql) => {
    const s = await sql`
      insert into sheet_outbox (tab, ref, created_at)
      select 'sales', a.id, a.created_at from audit_logs a
        join auth.users u on u.id = a.actor_user_id, platform_settings ps
       where sheet_sales_action(a.action) and a.created_at > now() - make_interval(days => ${days})
         and lower(u.email) = any (select lower(e) from unnest(ps.sheet_track_emails) e)
      on conflict (tab, ref) do update set status = 'queued', attempts = 0, last_error = null, updated_at = now()
      returning id`
    const paid = await sql`
      insert into sheet_outbox (tab, ref, created_at)
      select 'sales', id, created_at from payment_transactions where created_at > now() - make_interval(days => ${days})
      on conflict (tab, ref) do update set status = 'queued', attempts = 0, last_error = null, updated_at = now()
      returning id`
    const t = await sql`
      insert into sheet_outbox (tab, ref, created_at)
      select 'support', id, created_at from support_tickets where updated_at > now() - make_interval(days => ${days})
      on conflict (tab, ref) do update set status = 'queued', attempts = 0, last_error = null, updated_at = now()
      returning id`
    return { sales: s.length + paid.length, support: t.length }
  })
}

/** Send now, without holding up whoever asked. */
export function drainSheetSoon(env: Env): void {
  void drainSheet(env).catch((err: unknown) => log.error({ err: describeError(err) }, 'sheet sync drain failed'))
}
