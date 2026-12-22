import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { activityProvider, activityType, entitlementKey } from '../../packages/contracts/src'

/** 0342: an Instagram message becomes one lead, follows it, and stays in its own studio. */
const migDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations')
const id = (n: string) => `e3420000-0000-4000-8000-0000000000${n}`
let db: PGlite
const q = async <T>(sql: string, p: unknown[] = []) => (await db.query<T>(sql, p)).rows
const say = async (account: string, person: string, mid: string, body: string, o: { out?: boolean; name?: string; user?: string; ad?: object; at?: string } = {}) =>
  (await q<{ r: { matched: boolean; created?: boolean; duplicate?: boolean; lead_id?: string } }>(
    `select crm_instagram_message($1,$2,$3,$4,coalesce($5::timestamptz, now()),$6,$7,$8,$9::jsonb) as r`,
    [account, person, mid, body, o.at ?? null, o.out ?? false, o.name ?? null, o.user ?? null, o.ad ? JSON.stringify(o.ad) : null],
  ))[0]!.r

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema if not exists auth;`)
  await db.exec(`create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null, encrypted_password text);`)
  await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`)
  for (const r of ['authenticated', 'anon', 'service_role', 'authenticator']) await db.exec(`create role ${r};`)
  for (const f of readdirSync(migDir).filter((x) => x.endsWith('.sql') && !x.startsWith('0000_')).sort()) await db.exec(readFileSync(join(migDir, f), 'utf8'))
  for (const [k, acc] of [['a', '11111'], ['b', '22222']]) {
    await db.exec(`
      insert into auth.users (id, email) values ('${id(`${k}1`)}', '${k}@s.test');
      insert into companies (id, name, owner_user_id) values ('${id(`${k}0`)}', 'Studio ${k}', '${id(`${k}1`)}');
      insert into users (user_id, company_id, role, name, email, status) values ('${id(`${k}1`)}', '${id(`${k}0`)}', 'super_admin', 'Owner', '${k}@s.test', 'active');
      insert into company_instagram (company_id, ig_user_id, page_id, token_enc, is_connected) values ('${id(`${k}0`)}', '${acc}', '9${acc}', 'sealed', true);`)
  }
  await db.exec(`insert into company_entitlements (company_id, key, enabled) values ('${id('a0')}', 'instagram_dm', true);`)
})

describe('Instagram messages (0342)', () => {
  let lead = ''
  it('makes one lead from someone new, with no phone invented, and tells the studio', async () => {
    const r = await say('11111', '900', 'm1', 'Free on 12 Feb?', { name: 'Riya Shah', user: 'riya.shah', ad: { title: 'Wedding films', ad_id: '5' } })
    expect(r).toMatchObject({ matched: true, created: true })
    lead = r.lead_id!
    expect((await q(`select name, phone, source, source_meta->>'instagram' as handle, company_id from crm_leads where id = $1`, [lead]))[0]).toEqual({
      name: 'Riya Shah', phone: null, source: 'instagram_message', handle: 'riya.shah', company_id: id('a0'),
    })
    expect((await q<{ body: string }>(`select body from crm_activities where lead_id = $1 and type = 'instagram'`, [lead]))[0]!.body).toBe('From the ad: Wedding films\nFree on 12 Feb?')
    expect(await q(`select title from notifications where type = 'crm_instagram_in'`)).toEqual([{ title: 'Riya Shah messaged you on Instagram' }])
  })

  it('puts the next message on the same lead, and writes each message once', async () => {
    expect(await say('11111', '900', 'm2', 'And the price?')).toMatchObject({ created: false, lead_id: lead })
    expect(await say('11111', '900', 'm2', 'And the price?')).toMatchObject({ duplicate: true })
    expect((await q<{ n: number }>(`select count(*)::int as n from crm_leads where source = 'instagram_message'`))[0]!.n).toBe(1)
    expect((await q<{ n: number }>(`select count(*)::int as n from crm_activities where lead_id = $1 and type = 'instagram'`, [lead]))[0]!.n).toBe(2)
  })

  it('keeps an answer given in the Instagram app, without a bell and never as a new lead', async () => {
    expect(await say('11111', '900', 'm3', 'Yes, we are free', { out: true })).toMatchObject({ matched: true })
    expect(await say('11111', '901', 'm4', 'Hello there', { out: true })).toEqual({ matched: false })
    expect((await q<{ n: number }>(`select count(*)::int as n from notifications where type = 'crm_instagram_in'`))[0]!.n).toBe(2)
  })

  it('follows a lead that was joined into another', async () => {
    const other = (await q<{ id: string }>(`insert into crm_leads (company_id, name, phone) values ('${id('a0')}', 'Riya', '+919800000001') returning id`))[0]!.id
    await db.exec(`update crm_leads set merged_into = '${other}', is_archived = true where id = '${lead}';`)
    expect(await say('11111', '900', 'm5', 'Hi again')).toMatchObject({ created: false, lead_id: other })
    lead = other
  })

  it('answers only within 24 hours, and only to someone in the lead’s own studio', async () => {
    const state = async (u: string) => {
      await db.exec(`set request.jwt.claim.sub = '${u}';`)
      return (await q<{ can_reply: boolean }>(`select can_reply from crm_lead_instagram_state($1)`, [lead]))[0]
    }
    expect(await state(id('a1'))).toEqual({ can_reply: true })
    expect(await state(id('b1'))).toBeUndefined()
    await db.exec(`update crm_lead_instagram set last_in_at = now() - interval '25 hours';`)
    expect(await state(id('a1'))).toEqual({ can_reply: false })
  })

  it('does nothing for a studio it is not switched on for, or an account nobody connected', async () => {
    expect(await say('22222', '900', 'm6', 'Hello')).toEqual({ matched: false })
    expect(await say('33333', '900', 'm7', 'Hello')).toEqual({ matched: false })
    expect(await q(`select 1 from crm_instagram_account('22222', '900')`)).toEqual([])
    expect((await q<{ n: number }>(`select count(*)::int as n from crm_leads where company_id = '${id('b0')}'`))[0]!.n).toBe(0)
  })

  it('writes only words the shared types can read', async () => {
    // A provider the types did not know failed a lead's whole notes list.
    for (const [name, words] of [
      ['crm_activities_provider_check', activityProvider.options],
      ['crm_activities_type_check', activityType.options],
      ['company_entitlements_key_check', entitlementKey.options],
    ] as const) {
      const def = (await q<{ d: string }>(`select pg_get_constraintdef(oid) as d from pg_constraint where conname = $1`, [name]))[0]!.d
      expect([...def.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]).sort()).toEqual([...words].sort())
    }
  })

  it('lets no signed-in person read the tokens or the map', async () => {
    await db.exec(`set role authenticated;`)
    await expect(db.query(`select * from company_instagram`)).rejects.toThrow(/permission denied/)
    await expect(db.query(`select * from crm_lead_instagram`)).rejects.toThrow(/permission denied/)
    await expect(db.query(`select crm_instagram_message('11111','1','x','x',now())`)).rejects.toThrow(/permission denied/)
    await db.exec(`reset role;`)
  })
})
