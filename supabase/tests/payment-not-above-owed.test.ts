import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'

/**
 * 0337: money received stops at what is owed. Owner, 21 Dec: a ₹1,50,000
 * project took a ₹1,70,000 payment.
 */
const migDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations')
const OWNER = 'e3370000-0000-4000-8000-000000000001'
const A = 'e3370000-0000-4000-8000-0000000000aa'
const P = 'e3370000-0000-4000-8000-0000000000d1'
const NO_VALUE = 'e3370000-0000-4000-8000-0000000000d2'
const INV = 'e3370000-0000-4000-8000-0000000000f1'

let db: PGlite
const receive = (project: string | null, amount: number, invoice: string | null = null, status = 'paid') =>
  db.query<{ id: string }>(
    `insert into received_payments (company_id, project_id, invoice_id, amount, paid_on, status) values ($1, $2, $3, $4, india_today(), $5) returning id`,
    [A, project, invoice, amount, status],
  )

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema if not exists auth;`)
  await db.exec(`create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null, encrypted_password text);`)
  await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`)
  for (const r of ['authenticated', 'anon', 'service_role', 'authenticator']) await db.exec(`create role ${r};`)
  for (const f of readdirSync(migDir).filter((x) => x.endsWith('.sql') && !x.startsWith('0000_')).sort()) await db.exec(readFileSync(join(migDir, f), 'utf8'))
  await db.exec(`
    insert into auth.users (id, email) values ('${OWNER}', 'o@s.test');
    insert into companies (id, name, owner_user_id) values ('${A}', 'Asha Studio', '${OWNER}');
    insert into users (user_id, company_id, role, name, email, status) values ('${OWNER}', '${A}', 'super_admin', 'Owner', 'o@s.test', 'active');
    with c as (insert into clients (company_id, name) values ('${A}', 'Sharma') returning id)
      insert into projects (id, company_id, client_id, name, package_cost) select '${P}', '${A}', c.id, 'Sharma Wedding', 150000 from c;
    with c as (insert into clients (company_id, name) values ('${A}', 'Gupta') returning id)
      insert into projects (id, company_id, client_id, name) select '${NO_VALUE}', '${A}', c.id, 'Gupta Wedding' from c;
  `)
})

describe('money received stops at what is owed (0337)', () => {
  it('writes rupees the Indian way', async () => {
    const r = await db.query<{ a: string; b: string; c: string }>(`select inr_words(170000) as a, inr_words(12345678.5) as b, inr_words(999) as c`)
    expect(r.rows[0]).toEqual({ a: '₹1,70,000', b: '₹1,23,45,678.50', c: '₹999' })
  })

  it('refuses ₹1,70,000 on a ₹1,50,000 project, and says how much is left', async () => {
    await expect(receive(P, 170000)).rejects.toThrow('More than is still owed: only ₹1,50,000 is left to receive on this project (₹1,50,000 in all).')
    await receive(P, 100000)
    await expect(receive(P, 60000)).rejects.toThrow(/only ₹50,000 is left/)
    // A promise is not money (0146): it is not stopped.
    await receive(P, 60000, null, 'pending')
    await receive(P, 50000)
    await expect(receive(P, 1)).rejects.toThrow('More than is still owed: this project (₹1,50,000) is already fully paid.')
  })

  it('lets an edit keep its own amount, refuses raising it past the total, and never stops a note', async () => {
    const rows = await db.query<{ id: string }>(`select id from received_payments where project_id = $1 and amount = 100000`, [P])
    const id = rows.rows[0]!.id
    await db.query(`update received_payments set amount = 100000, description = 'Advance' where id = $1`, [id])
    await expect(db.query(`update received_payments set amount = 100001 where id = $1`, [id])).rejects.toThrow(/only ₹1,00,000 is left/)
    // Turning the promise into money would pass the total too.
    await expect(db.query(`update received_payments set status = 'paid' where project_id = $1 and status = 'pending'`, [P])).rejects.toThrow(
      /More than is still owed/,
    )
  })

  it("stops at an invoice's total, GST included, even when the payment names only the invoice", async () => {
    await db.exec(`
      insert into invoices (id, company_id, project_id, invoice_number, total, tax, subtotal, taxable, balance_due, status)
        values ('${INV}', '${A}', '${NO_VALUE}', 'INV-1', 11800, 1800, 10000, 10000, 11800, 'sent');
    `)
    await expect(receive(null, 12000, INV)).rejects.toThrow('More than is still owed: only ₹11,800 is left to receive on this invoice.')
    await receive(null, 11800, INV)
    await expect(receive(NO_VALUE, 500)).rejects.toThrow(/already fully paid/)
  })

  it('lets money in on a project with no value and no invoice: there is nothing to check against', async () => {
    await db.exec(`delete from received_payments where invoice_id = '${INV}'; delete from invoices where id = '${INV}';`)
    await receive(NO_VALUE, 25000)
  })
})
