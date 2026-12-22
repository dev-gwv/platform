import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'

/** 0341: six bell reminders to connect Facebook over about a month, none once it is connected. */
const migDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations')
const id = (n: string) => `e3410000-0000-4000-8000-0000000000${n}`
const START = Date.parse('2026-12-01T06:30:00Z') // noon in India
let db: PGlite
const run = async (day: number, hour = 0) =>
  (await db.query<{ r: { due: number; notifications_created: number } }>(`select run_facebook_connect_cron(false, $1::timestamptz) as r`, [new Date(START + day * 86_400_000 + hour * 3_600_000).toISOString()])).rows[0]!.r
const bells = async (company: string) =>
  (await db.query<{ title: string; recipient_uid: string; deep_link: string }>(`select title, recipient_uid, deep_link from notifications where company_id = $1 and type = 'facebook_connect'`, [company])).rows

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema if not exists auth;`)
  await db.exec(`create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null, encrypted_password text);`)
  await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`)
  for (const r of ['authenticated', 'anon', 'service_role', 'authenticator']) await db.exec(`create role ${r};`)
  for (const f of readdirSync(migDir).filter((x) => x.endsWith('.sql') && !x.startsWith('0000_')).sort()) await db.exec(readFileSync(join(migDir, f), 'utf8'))
  // a = not connected, b = connected, c = plan ended.
  for (const [k, plan] of [['a', '2027-12-31'], ['b', '2027-12-31'], ['c', '2026-11-01']] as const) {
    await db.exec(`
      insert into auth.users (id, email) values ('${id(`${k}1`)}', '${k}@s.test');
      insert into companies (id, name, owner_user_id, plan_expiry, grandfathered_until, grace_until, created_at)
        values ('${id(`${k}0`)}', 'Studio ${k}', '${id(`${k}1`)}', '${plan}', null, null, '2026-11-30T06:30:00Z');
      update companies set plan_expiry = '${plan}', grandfathered_until = null, grace_until = null where id = '${id(`${k}0`)}';
      insert into users (user_id, company_id, role, name, email, status) values ('${id(`${k}1`)}', '${id(`${k}0`)}', 'super_admin', 'Owner', '${k}@s.test', 'active');`)
  }
  await db.exec(`insert into fb_pages (company_id, page_id, page_name, is_connected, webhook_subscribed) values ('${id('b0')}', '123', 'Page', true, true);`)
})

describe('Facebook connect reminders (0341)', () => {
  it('waits two days, keeps to daytime, and tells only the owner of a studio not connected', async () => {
    expect((await run(0)).due).toBe(0)
    expect((await run(1, 10)).due).toBe(0) // 10 pm in India
    expect(await run(1)).toMatchObject({ due: 1, notifications_created: 1 })
    expect(await bells(id('a0'))).toEqual([{ title: 'Connect with Facebook to get your leads here', recipient_uid: id('a1'), deep_link: '/lead-sources' }])
    expect(await bells(id('b0'))).toEqual([])
    expect(await bells(id('c0'))).toEqual([])
  })

  it('sends six in all, spaced out and each in its own words, then stops', async () => {
    const days: number[] = []
    for (let d = 1; d <= 90; d++) if ((await run(d, 1)).notifications_created) days.push(d)
    expect(days).toEqual([4, 8, 14, 22, 32])
    const titles = (await bells(id('a0'))).map((b) => b.title)
    expect(titles).toHaveLength(6)
    expect(new Set(titles).size).toBe(6)
  })

  it('stops as soon as a page brings leads, and disconnecting does not start it again', async () => {
    await db.exec(`delete from notifications; update facebook_connect_nudges set sent = 2, last_at = '2026-12-01T06:30:00Z';`)
    await db.exec(`insert into fb_pages (company_id, page_id, page_name, is_connected, webhook_subscribed) values ('${id('a0')}', '456', 'Page', true, true);`)
    expect((await run(30)).due).toBe(0)
    await db.exec(`update facebook_connect_nudges set sent = 6; delete from fb_pages;`)
    expect((await run(60)).due).toBe(1) // only b, connected until now and never reminded
  })
})
