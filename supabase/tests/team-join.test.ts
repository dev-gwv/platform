import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'

/**
 * 0335: one join link per studio. A person sends their own details; they wait
 * for the studio; the owner is told; another studio never sees them.
 */
const migDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations')
const OWNER = 'e3350000-0000-4000-8000-000000000001'
const OTHER_OWNER = 'e3350000-0000-4000-8000-000000000002'
const A = 'e3350000-0000-4000-8000-0000000000aa'
const B = 'e3350000-0000-4000-8000-0000000000bb'
const ROLE = 'e3350000-0000-4000-8000-0000000000c1'
const B_ROLE = 'e3350000-0000-4000-8000-0000000000c2'
const TOKEN = 'joinTokenAAAAAAAAAAAAAAA'

let db: PGlite
const q = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
const one = async <T>(sql: string, params: unknown[] = []) => (await q<T>(sql, params))[0] as T
const submit = (token: string, name: string, phone: string, roles: string[] = [], other: string | null = null) =>
  one<{ r: { status: string; field?: string; again?: boolean } }>(
    `select team_join_submit($1, $2, $3, null, 'Jaipur', $4::uuid[], $5, 'Own drone') as r`,
    [token, name, phone, `{${roles.join(',')}}`, other],
  ).then((x) => x.r)

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema if not exists auth;`)
  await db.exec(`create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null, encrypted_password text);`)
  await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`)
  for (const r of ['authenticated', 'anon', 'service_role', 'authenticator']) await db.exec(`create role ${r};`)
  for (const f of readdirSync(migDir).filter((x) => x.endsWith('.sql') && !x.startsWith('0000_')).sort()) await db.exec(readFileSync(join(migDir, f), 'utf8'))
  await db.exec(`
    insert into auth.users (id, email) values ('${OWNER}', 'o@s.test'), ('${OTHER_OWNER}', 'x@s.test');
    insert into companies (id, name, owner_user_id) values ('${A}', 'Asha Studio', '${OWNER}'), ('${B}', 'Other Studio', '${OTHER_OWNER}');
    insert into users (user_id, company_id, role, name, email, status) values
      ('${OWNER}', '${A}', 'super_admin', 'Owner', 'o@s.test', 'active'),
      ('${OTHER_OWNER}', '${B}', 'super_admin', 'Other', 'x@s.test', 'active');
    insert into employee_roles (id, company_id, type_name, role_code) values
      ('${ROLE}', '${A}', 'Candid Photographer', 'candid'), ('${B_ROLE}', '${B}', 'Editor', 'editor');
    insert into team_join_links (company_id, token) values ('${A}', '${TOKEN}');
  `)
})

describe('one join link for the team (0335)', () => {
  it("shows the studio's name and its own job roles, and nothing for an unknown link", async () => {
    const d = await one<{ d: { studio: string; roles: { name: string }[] } }>(`select team_join_public($1) as d`, [TOKEN])
    expect(d.d.studio).toBe('Asha Studio')
    expect(d.d.roles.map((r) => r.name)).toEqual(['Candid Photographer'])
    expect((await one<{ d: unknown }>(`select team_join_public('nopeNOPEnopeNOPE') as d`)).d).toBeNull()
  })

  it('keeps a person waiting with only this studio’s roles, tells the owner, and updates on a second send', async () => {
    expect(await submit(TOKEN, 'R', '9876500001')).toMatchObject({ status: 'invalid', field: 'name' })
    expect(await submit(TOKEN, 'Ravi Kumar', '12345')).toMatchObject({ status: 'invalid', field: 'phone' })
    expect(await submit(TOKEN, '  Ravi   Kumar ', '+91 98765-00001', [ROLE, B_ROLE], 'Drone')).toEqual({ status: 'ok', again: false })
    const r = await one<{ name: string; phone: string; role_ids: string[]; status: string; city: string; note: string }>(
      `select name, phone, role_ids::text[] as role_ids, status, city, note from team_join_requests where company_id = $1`,
      [A],
    )
    expect(r).toEqual({ name: 'Ravi Kumar', phone: '+919876500001', role_ids: [ROLE], status: 'waiting', city: 'Jaipur', note: 'Own drone' })
    const n = await one<{ n: number }>(`select count(*)::int as n from notifications where type = 'team_join' and recipient_uid = $1`, [OWNER])
    expect(n.n).toBe(1)
    expect(await submit(TOKEN, 'Ravi K', '9876500001')).toEqual({ status: 'ok', again: true })
    expect((await one<{ n: number }>(`select count(*)::int as n from team_join_requests where company_id = $1`, [A])).n).toBe(1)
  })

  it('stops a link that is off or replaced', async () => {
    await db.exec(`update team_join_links set is_on = false where company_id = '${A}'`)
    expect(await submit(TOKEN, 'Neha Rao', '9876500002')).toEqual({ status: 'off' })
    await db.exec(`update team_join_links set is_on = true where company_id = '${A}'`)
  })

  it('lets each studio see only its own people, and keeps the functions from signed-in users', async () => {
    await db.exec(`set role authenticated; set request.jwt.claim.sub = '${OTHER_OWNER}';`)
    try {
      expect((await q(`select * from team_join_requests`)).length).toBe(0)
      await expect(q(`select team_join_submit('${TOKEN}', 'X Y', '9876500003', null, null, '{}', null, null)`)).rejects.toThrow(/permission denied/)
    } finally {
      await db.exec(`reset role;`)
    }
    await db.exec(`set role authenticated; set request.jwt.claim.sub = '${OWNER}';`)
    try {
      expect((await q(`select * from team_join_requests`)).length).toBe(1)
    } finally {
      await db.exec(`reset role;`)
    }
  })
})
