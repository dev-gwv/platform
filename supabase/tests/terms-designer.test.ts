import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'

/**
 * The Terms Designer (0354): a client signs once, on frozen words; the studio
 * is told; and only the server can read what clients were sent.
 */
const migDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations')

const OWNER = 'c0000000-0000-4000-8000-000000000001'
const OTHER_OWNER = 'c0000000-0000-4000-8000-000000000002'
const COMPANY = 'c0000000-0000-4000-8000-0000000000aa'
const OTHER = 'c0000000-0000-4000-8000-0000000000ab'
const CLIENT = 'c0000000-0000-4000-8000-0000000000c1'
const OTHER_CLIENT = 'c0000000-0000-4000-8000-0000000000c2'
const PROJECT = 'c0000000-0000-4000-8000-0000000000b1'
const OTHER_PROJECT = 'c0000000-0000-4000-8000-0000000000b2'

let db: PGlite
const q = async <T>(sql: string) => (await db.query<T>(sql)).rows
const one = async <T>(sql: string) => (await q<T>(sql))[0]!

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema if not exists auth;`)
  await db.exec(
    `create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null, encrypted_password text);`,
  )
  await db.exec(
    `create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`,
  )
  for (const r of ['authenticated', 'anon', 'service_role', 'authenticator']) await db.exec(`create role ${r};`)
  for (const f of readdirSync(migDir).filter((x) => x.endsWith('.sql') && !x.startsWith('0000_')).sort()) {
    await db.exec(readFileSync(join(migDir, f), 'utf8'))
  }
  await db.exec(`
    insert into auth.users (id, email) values ('${OWNER}', 'o@s.test'), ('${OTHER_OWNER}', 'x@t.test');
    insert into companies (id, name, owner_user_id) values
      ('${COMPANY}', 'Studio', '${OWNER}'), ('${OTHER}', 'Other', '${OTHER_OWNER}');
    insert into users (user_id, company_id, role, name, email) values
      ('${OWNER}', '${COMPANY}', 'super_admin', 'Owner', 'o@s.test'),
      ('${OTHER_OWNER}', '${OTHER}', 'super_admin', 'Other', 'x@t.test');
    insert into clients (id, company_id, name) values ('${CLIENT}', '${COMPANY}', 'Sharma'), ('${OTHER_CLIENT}', '${OTHER}', 'Them');
    insert into projects (id, company_id, client_id, name, package_cost) values
      ('${PROJECT}', '${COMPANY}', '${CLIENT}', 'Sharma Wedding', 200000),
      ('${OTHER_PROJECT}', '${OTHER}', '${OTHER_CLIENT}', 'Their wedding', 1);
  `)
}, 120_000)

const DOC = `'{"heading":{"en":"T","hi":""}}'`
let n = 0
const send = async (extra = '', values = '') => {
  n += 1
  const token = `token-token-token-token-${n}`
  await db.exec(`insert into terms_design_sends (company_id, number, token, title, doc, client_name, created_by${extra})
    values ('${COMPANY}', ${n}, '${token}', 'Wedding terms', ${DOC}, 'Priya', '${OWNER}'${values})`)
  return token
}
const sign = async (t: string, here = '') =>
  (await one<{ ok: boolean }>(`select terms_design_sign('${t}', ' Priya S ', 'data:image/png;base64,AA', 'hi', '1.1.1.1', 'ua'${here}) as ok`)).ok
const as = async (user: string, sql: string) => {
  await db.exec(`begin; select set_config('request.jwt.claim.sub', '${user}', true); set local role authenticated;`)
  try {
    return (await db.query<Record<string, unknown>>(sql)).rows
  } finally {
    await db.exec('rollback')
  }
}

describe('terms designer (0354)', () => {
  it('signs once, keeps a fingerprint of the words and rings the studio', async () => {
    const t = await send()
    expect(await sign(t)).toBe(true)
    expect(await sign(t)).toBe(false)
    const row = await one<Record<string, unknown>>(`select signed_name, signed_lang, signed_here, signed_hash = encode(sha256(convert_to(doc::text, 'UTF8')), 'hex') as same from terms_design_sends where token = '${t}'`)
    expect(row).toEqual({ signed_name: 'Priya S', signed_lang: 'hi', signed_here: false, same: true })
    const bells = await q<{ recipient_uid: string }>(`select recipient_uid from notifications where type = 'terms_agreed'`)
    expect(bells.map((b) => b.recipient_uid)).toEqual([OWNER])
  })
  it('will not sign a stopped or lapsed copy', async () => {
    expect(await sign(await send(', stopped_at', ', now()'))).toBe(false)
    expect(await sign(await send(', expires_at', `, now() - interval '1 minute'`))).toBe(false)
  })
  it('marks one signed in front of the studio', async () => {
    const t = await send()
    expect(await sign(t, ', true')).toBe(true)
    expect((await one<{ signed_here: boolean }>(`select signed_here from terms_design_sends where token = '${t}'`)).signed_here).toBe(true)
  })
  it('keeps a signed copy when its document is deleted', async () => {
    const d = await one<{ id: string }>(`insert into terms_designs (company_id, title) values ('${COMPANY}', 'X') returning id`)
    const t = await send(', design_id', `, '${d.id}'`)
    await sign(t)
    await db.exec(`delete from terms_designs where id = '${d.id}'`)
    expect(await one(`select design_id, signed_name from terms_design_sends where token = '${t}'`)).toEqual({ design_id: null, signed_name: 'Priya S' })
  })
  it('shows a studio its own documents and no other studio’s', async () => {
    await db.exec(`insert into terms_designs (company_id, title) values ('${COMPANY}', 'Mine')`)
    expect(await as(OWNER, `select title from terms_designs`)).toHaveLength(1)
    expect(await as(OTHER_OWNER, `select title from terms_designs`)).toHaveLength(0)
  })
  it('lets no login read the sent copies or sign directly', async () => {
    await expect(as(OWNER, `select token from terms_design_sends`)).rejects.toThrow(/permission denied/)
    await expect(as(OWNER, `select terms_design_sign('a','b','c','en','d','e')`)).rejects.toThrow(/permission denied/)
  })
  it('never gives two copies the same number', async () => {
    await expect(db.exec(`insert into terms_design_sends (company_id, number, token, title, doc, client_name) values ('${COMPANY}', 1, 'another-long-token-here-1', 'T', ${DOC}, 'P')`)).rejects.toThrow(/unique/)
  })
})
