import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

/**
 * 0346: a studio on WasenderAPI. Its messages carry their own words, go one
 * at a time with the studio's pause, and stop while the link is broken; a
 * stranger's message is a lead only when the studio says so.
 */
const migDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations')
const OWNER = 'e3460000-0000-4000-8000-000000000001'
const REP = 'e3460000-0000-4000-8000-000000000002'
const COMPANY = 'e3460000-0000-4000-8000-0000000000aa'
const PROJECT = 'e3460000-0000-4000-8000-0000000000b1'
const CLIENT = 'e3460000-0000-4000-8000-0000000000b2'
const CADENCE = 'e3460000-0000-4000-8000-0000000000c1'
const LEAD = 'e3460000-0000-4000-8000-0000000000d1'
const PHONE = '919811112222'

let db: PGlite
const q = async <T>(sql: string, p?: unknown[]) => (await db.query<T>(sql, p)).rows
const one = async <T>(sql: string) => (await q<T>(sql))[0] as T
const asOwner = () => db.exec(`set role authenticated; set request.jwt.claim.sub = '${OWNER}';`)
const asServer = () => db.exec(`reset role; reset request.jwt.claim.sub;`)
const followUps = (n: number) =>
  db.exec(`insert into crm_sequence_sends (company_id, lead_id, cadence_id, step_no, enrolled_at, channel, body, status, due_at)
           select '${COMPANY}', '${LEAD}', '${CADENCE}', g, now(), 'whatsapp', 'Hi', 'queued', now() - interval '1 minute' from generate_series(1, ${n}) g`)
const paced = () => q<{ step_no: number }>(`select step_no from crm_sequence_sends_claim_paced(20)`)
const pauseOver = () => db.exec(`update company_whatsapp set next_send_at = now() - interval '1 second'`)

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema if not exists auth;`)
  await db.exec(`create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null, encrypted_password text);`)
  await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`)
  for (const r of ['authenticated', 'anon', 'service_role', 'authenticator']) await db.exec(`create role ${r};`)
  for (const f of readdirSync(migDir).filter((x) => x.endsWith('.sql') && !x.startsWith('0000_')).sort()) {
    await db.exec(readFileSync(join(migDir, f), 'utf8'))
  }
  await db.exec(`
    insert into auth.users (id, email) values ('${OWNER}', 'o@w.test'), ('${REP}', 'r@w.test');
    insert into companies (id, name, owner_user_id) values ('${COMPANY}', 'Asha Studio', '${OWNER}');
    insert into users (user_id, company_id, role, name, email, status) values
      ('${OWNER}', '${COMPANY}', 'super_admin', 'Asha', 'o@w.test', 'active'),
      ('${REP}', '${COMPANY}', 'employee', 'Ravi', 'r@w.test', 'active');
    insert into clients (id, company_id, name) values ('${CLIENT}', '${COMPANY}', 'Sharma');
    insert into projects (id, company_id, client_id, name) values ('${PROJECT}', '${COMPANY}', '${CLIENT}', 'Sharma');
    grant usage on schema auth to authenticated;
  `)
})

beforeEach(async () => {
  await asServer()
  await db.exec(`
    delete from crew_whatsapp_messages; delete from crm_sequence_sends; delete from crm_activities; delete from crm_leads;
    delete from crm_cadences; delete from company_entitlements; delete from company_whatsapp;
    insert into company_entitlements (company_id, key) values ('${COMPANY}', 'whatsapp_api');
    insert into company_whatsapp (company_id, provider, phone_number_id, waba_id, access_token_enc, webhook_key, verify_token, new_leads)
      values ('${COMPANY}', 'wasender', '${PHONE}', null, 'v1:secret', repeat('k', 32), 'verify-token-123456', false);
    insert into crm_leads (id, company_id, name, phone) values ('${LEAD}', '${COMPANY}', 'Riya', '98765 43210');
    insert into crm_cadences (id, company_id, name) values ('${CADENCE}', '${COMPANY}', 'Chase');
  `)
})

describe('which plan has it (0347)', () => {
  const ok = () => one<{ ok: boolean }>(`select crm_whatsapp_connected('${COMPANY}') as ok`).then((r) => r.ok)
  const until = (trial: string, plan: string) =>
    db.exec(`update companies set grandfathered_until = ${trial}, plan_expiry = ${plan}, grace_until = null where id = '${COMPANY}'`)

  it('Wasender works on a trial and on any running plan, and stops when both have ended', async () => {
    await db.exec(`delete from company_entitlements`)
    await until(`now() + interval '5 days'`, 'null')
    expect(await ok()).toBe(true)
    await until(`now() - interval '5 days'`, `now() + interval '5 days'`)
    expect(await ok()).toBe(true)
    await until(`now() - interval '5 days'`, `now() - interval '1 day'`)
    expect(await ok()).toBe(false)
    await until(`now() + interval '30 days'`, 'null')
  })

  it("Meta's official number still needs the switch", async () => {
    await db.exec(`update company_whatsapp set provider = 'meta', waba_id = '1234567890'`)
    expect(await ok()).toBe(true)
    await db.exec(`delete from company_entitlements`)
    expect(await ok()).toBe(false)
  })
})

describe('what the 25 Dec review found (0348)', () => {
  const OTHER = 'e3460000-0000-4000-8000-0000000000ab'
  const send = (status: string) =>
    one<{ id: string }>(`insert into crm_sequence_sends (company_id, lead_id, cadence_id, step_no, enrolled_at, channel, body, status, provider_id, delivery)
                         values ('${COMPANY}', '${LEAD}', '${CADENCE}', 1, now(), 'whatsapp', 'Hi', '${status}', '100000', 'sent') returning id`)
  const state = (id: string) => one<{ status: string; delivery: string }>(`select status, delivery from crm_sequence_sends where id = '${id}'`)

  it('a receipt marks only a message of the studio whose number it is about', async () => {
    const mine = await send('sent')
    // Another studio, on its own Meta number, posts a made-up "failed" for our Wasender message id.
    await db.exec(`
      insert into companies (id, name, owner_user_id) values ('${OTHER}', 'Other Studio', '${OWNER}') on conflict do nothing;
      insert into company_whatsapp (company_id, provider, phone_number_id, waba_id, access_token_enc, webhook_key, verify_token)
        values ('${OTHER}', 'meta', '105500000001', '205500000001', 'v1:x', repeat('m', 32), 'verify-token-654321') on conflict do nothing;`)
    const forged = await one<{ ok: boolean }>(`select crm_whatsapp_receipt('100000', 'failed', 'made up', '105500000001') as ok`)
    expect(forged.ok).toBe(false)
    expect(await state(mine.id)).toEqual({ status: 'sent', delivery: 'sent' })
    // No number at all (an older caller) marks nothing either.
    expect((await one<{ ok: boolean }>(`select crm_whatsapp_receipt('100000', 'failed', 'x', null) as ok`)).ok).toBe(false)

    // The studio's own Meta number still marks its own.
    const theirs = await one<{ id: string }>(`
      with l as (insert into crm_leads (company_id, name, phone) values ('${OTHER}', 'Meera', '98111 22233') returning id),
           c as (insert into crm_cadences (company_id, name) values ('${OTHER}', 'Chase') returning id)
      insert into crm_sequence_sends (company_id, lead_id, cadence_id, step_no, enrolled_at, channel, body, status, provider_id, delivery)
      select '${OTHER}', l.id, c.id, 1, now(), 'whatsapp', 'Hi', 'sent', 'wamid.9', 'sent' from l, c returning id`)
    expect((await one<{ ok: boolean }>(`select crm_whatsapp_receipt('wamid.9', 'delivered', null, '105500000001') as ok`)).ok).toBe(true)
    expect((await state(theirs.id)).delivery).toBe('delivered')
    await db.exec(`delete from crm_leads where company_id = '${OTHER}'; delete from crm_cadences where company_id = '${OTHER}'; delete from company_whatsapp where company_id = '${OTHER}'`)
  })

  it('crew messages wait while the phone is unlinked, and go when it is linked again', async () => {
    await db.exec(`
      insert into crew_whatsapp_messages (company_id, project_id, to_phone, body, send_after, status)
      values ('${COMPANY}', '${PROJECT}', '919700000001', 'Call time 9 am', now() - interval '1 minute', 'queued');
      update company_whatsapp set status = 'error', last_error = 'Scan the QR code again', next_send_at = null;`)
    const claim = () => q<{ id: string }>(`select id from crew_whatsapp_claim(20)`)
    expect(await claim()).toHaveLength(0)
    expect((await one<{ status: string }>(`select status from crew_whatsapp_messages limit 1`)).status).toBe('queued')
    await db.exec(`update company_whatsapp set status = 'connected', last_error = null`)
    expect(await claim()).toHaveLength(1)
    expect(await claim()).toHaveLength(0)
  })

  it('counts what one studio has cost the brain today, apart from everyone else', async () => {
    await db.exec(`
      delete from brain_usage;
      insert into brain_usage (answer_id, company_id, user_id, own_key, cost_micros) values
        (gen_random_uuid(), '${COMPANY}', '${OWNER}', false, 400000),
        (gen_random_uuid(), '${COMPANY}', '${OWNER}', true, 0);`)
    const u = await one<{ platform_micros: string; studio_micros: string; platform_questions: number }>(`select * from brain_used_today('${COMPANY}')`)
    expect(Number(u.studio_micros)).toBe(400000)
    expect(Number(u.platform_micros)).toBe(400000)
    expect(u.platform_questions).toBe(1)
  })
})

describe('a studio on WasenderAPI', () => {
  it('may write any time with its own words, until the link breaks', async () => {
    const can = () => one<{ ok: boolean }>(`select crm_whatsapp_can_send('${COMPANY}', '${LEAD}', false) as ok`).then((r) => r.ok)
    expect(await can()).toBe(true)
    await db.exec(`update company_whatsapp set status = 'error'`)
    expect(await can()).toBe(false)
  })

  it('a Meta number still needs its business account', async () => {
    await expect(db.exec(`update company_whatsapp set provider = 'meta'`)).rejects.toThrow()
  })

  it('sends follow-ups one at a time, a pause apart, and never in the hourly batch', async () => {
    await followUps(3)
    expect(await q(`select id from crm_sequence_sends_claim(50)`)).toHaveLength(0)
    expect((await paced()).map((r) => r.step_no)).toEqual([1])
    expect(await paced()).toHaveLength(0)
    const [w] = await q<{ s: number }>(`select extract(epoch from next_send_at - now())::float as s from company_whatsapp`)
    expect(w!.s).toBeGreaterThan(13)
    expect(w!.s).toBeLessThan(21)
    await pauseOver()
    expect(await paced()).toHaveLength(1)
  })

  it('crew messages carry the words and share the same pause', async () => {
    await followUps(1)
    const people = JSON.stringify([{ user_id: REP, person_name: 'Ravi', to_phone: '919800000001', shoot_id: null, params: [], body: 'Hi Ravi' }])
    await asOwner()
    await q(`select * from crew_whatsapp_queue($1, null, null, $2::jsonb)`, [PROJECT, people])
    await asServer()
    const claimed = await q<{ body: string; template_name: string | null }>(`select body, template_name from crew_whatsapp_claim(20)`)
    expect(claimed).toEqual([{ body: 'Hi Ravi', template_name: null }])
    expect(await paced()).toHaveLength(0)
    await pauseOver()
    expect(await paced()).toHaveLength(1)
  })

  it('a known lead’s reply lands; a stranger is a lead only when the studio says so', async () => {
    const inbound = (from: string, id: string) =>
      one<{ r: { matched: boolean; created?: boolean } }>(`select crm_whatsapp_inbound('${PHONE}', '${from}', 'X', 'hello', '${id}') as r`).then((x) => x.r)
    expect(await inbound('919876543210', 'w1')).toMatchObject({ matched: true, created: false })
    expect(await inbound('919800000099', 'w2')).toMatchObject({ matched: false })
    expect(await q(`select 1 from crm_leads`)).toHaveLength(1)
    await db.exec(`update company_whatsapp set new_leads = true`)
    expect(await inbound('919800000099', 'w3')).toMatchObject({ matched: true, created: true })
  })

  it('the status says which service it is; the key stays unreadable', async () => {
    await asOwner()
    const s = await one<{ provider: string; new_leads: boolean }>(`select provider, new_leads from company_whatsapp_status()`)
    expect(s).toEqual({ provider: 'wasender', new_leads: false })
    await expect(db.query(`select access_token_enc from company_whatsapp`)).rejects.toThrow(/permission denied/)
    await asServer()
  })
})
