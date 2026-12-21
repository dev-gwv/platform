import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'

/**
 * 0339: messages to the booked crew line up a pause apart (the studio's own
 * 15-20 s by default) and go one at a time per studio.
 */
const migDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations')
const OWNER = 'e3390000-0000-4000-8000-000000000001'
const CREW = 'e3390000-0000-4000-8000-000000000002'
const OTHER_OWNER = 'e3390000-0000-4000-8000-000000000003'
const A = 'e3390000-0000-4000-8000-0000000000aa'
const B = 'e3390000-0000-4000-8000-0000000000bb'
const P = 'e3390000-0000-4000-8000-0000000000d1'
const PB = 'e3390000-0000-4000-8000-0000000000d2'

let db: PGlite
const q = async <T>(sql: string, p: unknown[] = []) => (await db.query<T>(sql, p)).rows
const rows = (n: number) =>
  JSON.stringify(Array.from({ length: n }, (_, i) => ({ user_id: CREW, person_name: `Crew ${i + 1}`, to_phone: `9198765000${String(i).padStart(2, '0')}`, params: ['Ravi', 'Haldi'] })))
const queue = (project: string, n: number, template = 'crew_call') =>
  q<{ queued: number; first_at: string; last_at: string }>(`select * from crew_whatsapp_queue($1, $2, 'en', $3::jsonb)`, [project, template, rows(n)])

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema if not exists auth;`)
  await db.exec(`create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null, encrypted_password text);`)
  await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`)
  for (const r of ['authenticated', 'anon', 'service_role', 'authenticator']) await db.exec(`create role ${r};`)
  for (const f of readdirSync(migDir).filter((x) => x.endsWith('.sql') && !x.startsWith('0000_')).sort()) await db.exec(readFileSync(join(migDir, f), 'utf8'))
  await db.exec(`
    insert into auth.users (id, email) values ('${OWNER}', 'o@s.test'), ('${CREW}', 'c@s.test'), ('${OTHER_OWNER}', 'x@s.test');
    insert into companies (id, name, owner_user_id) values ('${A}', 'Asha Studio', '${OWNER}'), ('${B}', 'Other', '${OTHER_OWNER}');
    insert into users (user_id, company_id, role, name, email, status) values
      ('${OWNER}', '${A}', 'super_admin', 'Owner', 'o@s.test', 'active'),
      ('${CREW}', '${A}', 'employee', 'Ravi', 'c@s.test', 'active'),
      ('${OTHER_OWNER}', '${B}', 'super_admin', 'Other', 'x@s.test', 'active');
    with c as (insert into clients (company_id, name) values ('${A}', 'Sharma') returning id)
      insert into projects (id, company_id, client_id, name) select '${P}', '${A}', c.id, 'Sharma Wedding' from c;
    with c as (insert into clients (company_id, name) values ('${B}', 'Rao') returning id)
      insert into projects (id, company_id, client_id, name) select '${PB}', '${B}', c.id, 'Rao Wedding' from c;
    insert into company_whatsapp (company_id, phone_number_id, waba_id, access_token_enc, webhook_key, verify_token) values
      ('${A}', '1234567890', '9876543210', 'sealed', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'vvvvvvvvvvvvvvvvvv');
    insert into company_whatsapp_templates (company_id, name, language, status, body, param_count) values
      ('${A}', 'crew_call', 'en', 'APPROVED', 'Hi {{1}}, you are on {{2}}.', 2),
      ('${A}', 'not_yet', 'en', 'PENDING', 'Hi {{1}}', 1);
  `)
  await db.exec(`set role authenticated; set request.jwt.claim.sub = '${OWNER}';`)
})

describe('crew messages a pause apart (0339)', () => {
  it('lines people up 15-20 s apart by default, and the next send waits behind them', async () => {
    const [first] = await queue(P, 4)
    expect(first!.queued).toBe(4)
    const [again] = await queue(P, 1)
    await db.exec(`reset role;`)
    const at = (await q<{ t: string }>(`select send_after::text as t from crew_whatsapp_messages order by send_after`)).map((r) => new Date(r.t).getTime())
    expect(at).toHaveLength(5)
    for (let i = 1; i < at.length; i++) {
      const gap = (at[i]! - at[i - 1]!) / 1000
      expect(gap).toBeGreaterThanOrEqual(15)
      expect(gap).toBeLessThanOrEqual(20)
    }
    expect(new Date(again!.first_at).getTime()).toBe(at[4])
  })

  it('hands the sender one message per studio at a time, and only once its moment has come', async () => {
    await db.exec(`update crew_whatsapp_messages set send_after = now() - interval '1 minute'`)
    const one = await q<{ id: string }>(`select id from crew_whatsapp_claim(20)`)
    expect(one).toHaveLength(1)
    // Still sending: nothing else from this studio.
    expect(await q(`select id from crew_whatsapp_claim(20)`)).toHaveLength(0)
    await db.exec(`update crew_whatsapp_messages set status = 'sent' where id = '${one[0]!.id}'`)
    expect(await q(`select id from crew_whatsapp_claim(20)`)).toHaveLength(1)
  })

  it('stops what has not gone, and keeps what has', async () => {
    await db.exec(`update crew_whatsapp_messages set status = 'sent' where status = 'sending'`)
    await db.exec(`set role authenticated; set request.jwt.claim.sub = '${OWNER}';`)
    const [r] = await q<{ n: number }>(`select crew_whatsapp_cancel('${P}') as n`)
    expect(r!.n).toBe(3)
    await db.exec(`reset role;`)
    const left = await q<{ status: string; n: number }>(`select status, count(*)::int as n from crew_whatsapp_messages group by status order by status`)
    expect(left).toEqual([{ status: 'cancelled', n: 3 }, { status: 'sent', n: 2 }])
    await db.exec(`set role authenticated; set request.jwt.claim.sub = '${OWNER}';`)
  })

  it('takes only an approved template, a pause the studio sets, and no other studio', async () => {
    await expect(queue(P, 1, 'not_yet')).rejects.toThrow(/not approved/)
    await db.exec(`reset role; update company_whatsapp set crew_gap_min_s = 30, crew_gap_max_s = 30 where company_id = '${A}';`)
    await expect(db.exec(`update company_whatsapp set crew_gap_min_s = 2 where company_id = '${A}'`)).rejects.toThrow(/crew_gap_ok/)
    await db.exec(`delete from crew_whatsapp_messages; set role authenticated; set request.jwt.claim.sub = '${OWNER}';`)
    await queue(P, 2)
    await db.exec(`reset role;`)
    const at = (await q<{ t: string }>(`select send_after::text as t from crew_whatsapp_messages order by send_after`)).map((r) => new Date(r.t).getTime())
    expect((at[1]! - at[0]!) / 1000).toBe(30)
    await db.exec(`set role authenticated; set request.jwt.claim.sub = '${OTHER_OWNER}';`)
    await expect(queue(PB, 1)).rejects.toThrow(/Connect your WhatsApp number/)
    await expect(queue(P, 1)).rejects.toThrow(/project was not found/)
  })
})
