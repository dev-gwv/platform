import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite, type Transaction } from '@electric-sql/pglite'
import { Hono, type Context, type Next } from 'hono'
import type { TransactionSql } from 'postgres'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { resolveAccess } from '@ipc/permissions'
import type { MoneyOverview, MoneyList } from '@ipc/contracts'
import type { AppEnv, AuthContext } from '../../context'
import type * as DbModule from '../../lib/db'
import { todayInIndia } from '../../lib/dates'
import { errorHandler } from '../../middleware/errors'
import { requestId } from '../../middleware/request-id'

/**
 * Money → Overview: the Filter (client, event type, lead source) and the lines
 * behind Booked, Invoiced and Received. The routes run as written
 * against the real migrations in PGlite, as the signed-in owner with row
 * security on. Each awaited `sql` statement runs in the request's one
 * transaction; a fragment inside another is rendered into it.
 */
const migDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..', 'supabase', 'migrations')

const OWNER = 'c3400000-0000-4000-8000-000000000001'
const OTHER = 'c3400000-0000-4000-8000-000000000002'
const STUDIO = 'c3400000-0000-4000-8000-0000000000aa'
const ELSEWHERE = 'c3400000-0000-4000-8000-0000000000bb'
const MEHTA = 'c3400000-0000-4000-8000-0000000000c1'
const KAPOOR = 'c3400000-0000-4000-8000-0000000000c2'
const P_MEHTA = 'c3400000-0000-4000-8000-0000000000d1' // Haldi, from Instagram, GST invoice
const P_KAPOOR = 'c3400000-0000-4000-8000-0000000000d2' // Engagement, a referral, no GST, 20 days late
const P_ELSE = 'c3400000-0000-4000-8000-0000000000d3'
const INV_MEHTA = 'c3400000-0000-4000-8000-0000000000e1'
const INV_KAPOOR = 'c3400000-0000-4000-8000-0000000000e2'

const box = vi.hoisted(() => ({ db: null as PGlite | null }))

interface Fragment {
  readonly strings: readonly string[]
  readonly values: readonly unknown[]
}
const isFragment = (v: unknown): v is Fragment => typeof v === 'object' && v !== null && 'strings' in v && 'values' in v

function render(f: Fragment, params: unknown[] = []): { text: string; params: unknown[] } {
  let text = f.strings[0] ?? ''
  f.values.forEach((v, i) => {
    if (isFragment(v)) text += render(v, params).text
    else {
      params.push(v)
      text += `$${params.length}`
    }
    text += f.strings[i + 1] ?? ''
  })
  return { text, params }
}

vi.mock('../../lib/db', async (importOriginal) => {
  const actual = await importOriginal<typeof DbModule>()
  return {
    ...actual,
    withUser: vi.fn(async (_env: unknown, uid: string, fn: (s: TransactionSql) => unknown) =>
      box.db!.transaction(async (tx: Transaction) => {
        await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid])
        await tx.exec('set local role authenticated')
        // A statement runs when it is awaited; one passed into another is only text.
        const tag = (strings: TemplateStringsArray, ...values: unknown[]) => ({
          strings,
          values,
          then(ok: (rows: unknown) => unknown, bad: (e: unknown) => unknown) {
            const { text, params } = render({ strings, values })
            return tx.query(text, params).then((r) => ok(r.rows), bad)
          },
        })
        // `sql.unsafe('p.id')` inside a statement is a column name, as text.
        const sql = Object.assign(tag, { unsafe: (text: string) => ({ strings: [text], values: [] }) })
        return fn(sql as unknown as TransactionSql)
      }),
    ),
    withService: vi.fn(async () => {
      throw new Error('the overview runs as the person, never as the service')
    }),
  }
})

const PEOPLE: Record<string, { userId: string; companyId: string }> = {
  owner: { userId: OWNER, companyId: STUDIO },
  other: { userId: OTHER, companyId: ELSEWHERE },
}

vi.mock('../../middleware/auth', () => ({
  requireAuth: async (c: Context<AppEnv>, next: Next) => {
    const who = PEOPLE[c.req.header('x-test-person') ?? 'owner']!
    c.set('auth', {
      userId: who.userId,
      companyId: who.companyId,
      role: 'super_admin',
      isOwner: true,
      isPlatformAdmin: false,
      displayName: 'Test',
      email: 'test@example.test',
      planExpiry: null,
      access: resolveAccess({ role: 'super_admin', isOwner: true }),
    } as unknown as AuthContext)
    await next()
  },
}))

const { billingRouter } = await import('./router')
const app = new Hono<AppEnv>()
app.use('*', requestId)
app.route('/billing', billingRouter)
app.onError(errorHandler)
const env = { ENVIRONMENT: 'test' } as AppEnv['Bindings']

const today = todayInIndia()
const daysAgo = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10)
const period = `from=${daysAgo(60)}&to=${today}`

async function get<T>(path: string, who = 'owner') {
  const res = await app.request(path, { headers: { 'x-test-person': who } }, env)
  return { status: res.status, body: (await res.json()) as T }
}
const overview = (q = '') => get<MoneyOverview>(`/billing/money-overview?${period}${q}`)
const list = (q: string) => get<MoneyList>(`/billing/money-overview/list?${period}&${q}`)

beforeAll(async () => {
  const db = new PGlite({ parsers: { 1082: (v: string) => v } })
  await db.exec(`create schema if not exists auth;`)
  await db.exec(`create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null, encrypted_password text);`)
  await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`)
  for (const r of ['authenticated', 'anon', 'service_role', 'authenticator']) await db.exec(`create role ${r};`)
  await db.exec(`grant usage on schema public to anon, authenticated, service_role;`)
  await db.exec(`alter default privileges in schema public grant select, insert, update, delete on tables to authenticated, service_role;`)
  await db.exec(`alter default privileges in schema public grant usage, select on sequences to authenticated, service_role;`)
  await db.exec(`alter default privileges in schema public grant execute on functions to authenticated, service_role;`)
  for (const f of readdirSync(migDir).filter((x) => x.endsWith('.sql') && !x.startsWith('0000_')).sort()) {
    await db.exec(readFileSync(join(migDir, f), 'utf8'))
  }
  await db.exec(`
    insert into auth.users (id, email) values ('${OWNER}', 'asha@ashastudio.in'), ('${OTHER}', 'x@other.in');
    insert into companies (id, name, owner_user_id) values
      ('${STUDIO}', 'Asha Studio', '${OWNER}'), ('${ELSEWHERE}', 'Other Studio', '${OTHER}');
    insert into users (user_id, company_id, role, name, email, status) values
      ('${OWNER}', '${STUDIO}', 'super_admin', 'Asha', 'asha@ashastudio.in', 'active'),
      ('${OTHER}', '${ELSEWHERE}', 'super_admin', 'Other', 'x@other.in', 'active');
    insert into clients (id, company_id, name, phone) values
      ('${MEHTA}', '${STUDIO}', 'Priya Mehta', '9800000001'), ('${KAPOOR}', '${STUDIO}', 'Riya Kapoor', '9800000002');
    insert into projects (id, company_id, client_id, name, package_cost, created_by, created_at) values
      ('${P_MEHTA}', '${STUDIO}', '${MEHTA}', 'Mehta Wedding', 100000, '${OWNER}', '${daysAgo(10)} 12:00+05:30'),
      ('${P_KAPOOR}', '${STUDIO}', '${KAPOOR}', 'Kapoor Engagement', 50000, '${OWNER}', '${daysAgo(40)} 12:00+05:30');
    insert into shoots (company_id, project_id, name, shoot_date) values
      ('${STUDIO}', '${P_MEHTA}', 'Haldi', '${daysAgo(5)}'),
      ('${STUDIO}', '${P_KAPOOR}', 'Engagement', '${daysAgo(30)}');
    insert into crm_leads (company_id, name, phone, source, event_type, converted_project_id) values
      ('${STUDIO}', 'Priya Mehta', '9800000001', 'Instagram', 'Haldi', '${P_MEHTA}'),
      ('${STUDIO}', 'Riya Kapoor', '9800000002', 'Referral', 'Engagement', '${P_KAPOOR}');
    insert into invoices (id, company_id, client_id, project_id, invoice_number, invoice_date, due_date, status, subtotal, taxable, tax, total)
    values
      ('${INV_MEHTA}', '${STUDIO}', '${MEHTA}', '${P_MEHTA}', 'INV-1', '${daysAgo(8)}', '${daysAgo(-7)}', 'sent', 50000, 50000, 9000, 59000),
      ('${INV_KAPOOR}', '${STUDIO}', '${KAPOOR}', '${P_KAPOOR}', 'INV-2', '${daysAgo(35)}', '${daysAgo(20)}', 'sent', 30000, 30000, 0, 30000);
    insert into received_payments (company_id, project_id, client_id, invoice_id, amount, paid_on, date_received, status, is_gst)
    values ('${STUDIO}', '${P_KAPOOR}', '${KAPOOR}', '${INV_KAPOOR}', 10000, '${daysAgo(25)}', '${daysAgo(25)}', 'paid', false);
    select recompute_invoice_totals('${INV_MEHTA}'), recompute_invoice_totals('${INV_KAPOOR}');
    insert into expenses (company_id, project_id, description, amount, expense_date)
    values ('${STUDIO}', '${P_MEHTA}', 'Haldi flowers', 4000, '${daysAgo(5)}');
  `)
  // Another studio's project, which no filter or list may reach.
  await db.exec(`
    insert into clients (id, company_id, name) values ('c3400000-0000-4000-8000-0000000000c9', '${ELSEWHERE}', 'Elsewhere client');
    insert into projects (id, company_id, client_id, name, package_cost, created_by) values
      ('${P_ELSE}', '${ELSEWHERE}', 'c3400000-0000-4000-8000-0000000000c9', 'Elsewhere', 77777, '${OTHER}');
  `)
  box.db = db
}, 120_000)

describe('Money → Overview: the lines behind a figure', () => {
  it('Booked is the projects signed in the period, newest first', async () => {
    const { status, body } = await list('kind=booked')
    expect(status).toBe(200)
    expect(body.rows.map((r) => r.project_name)).toEqual(['Mehta Wedding', 'Kapoor Engagement'])
    expect(body.rows[0]).toMatchObject({ client_name: 'Priya Mehta', amount: 100000, date: daysAgo(10), project_id: P_MEHTA })
  })

  it('Invoiced and Received name the invoice', async () => {
    expect((await list('kind=invoiced')).body.rows.map((r) => r.invoice_number)).toEqual(['INV-1', 'INV-2'])
    expect((await list('kind=received')).body.rows).toEqual([
      expect.objectContaining({ amount: 10000, invoice_number: 'INV-2', project_name: 'Kapoor Engagement', client_name: 'Riya Kapoor', date: daysAgo(25) }),
    ])
  })

  it('adds up to the figure, with and without the Filter', async () => {
    for (const q of ['', `&clients=${KAPOOR}`, '&events=haldi', '&sources=Referral', '&sources=Referral|Instagram', '&sources=Nobody']) {
      const o = (await overview(q)).body
      for (const kind of ['booked', 'invoiced', 'received'] as const) {
        const l = (await list(`kind=${kind}${q}`)).body
        expect({ q, kind, count: l.count, amount: l.amount }).toEqual({ q, kind, count: o[kind].count, amount: o[kind].amount })
        expect(l.rows.reduce((a, r) => a + r.amount, 0)).toBe(l.amount)
      }
    }
    expect((await overview('&events=haldi')).body.booked).toEqual({ amount: 100000, count: 1 })
  })

  it('never shows another studio’s lines', async () => {
    expect((await list('kind=booked')).body.rows.map((r) => r.id)).not.toContain(P_ELSE)
    const theirs = (await get<MoneyList>(`/billing/money-overview/list?${period}&kind=booked`, 'other')).body
    expect(theirs.rows.map((r) => r.id)).toEqual([P_ELSE])
  })

  it('refuses a kind, a client or dates it cannot read', async () => {
    expect((await list('kind=owed')).status).toBe(422)
    expect((await list('kind=booked&clients=nope')).status).toBe(422)
    expect((await get(`/billing/money-overview/list?kind=booked&from=${today}&to=${daysAgo(3)}`)).status).toBe(422)
  })
})
