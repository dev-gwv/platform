import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'

/**
 * 0336: a crew payout can name its project and its piece of work -- the
 * editor's payout set while giving out editing. The work fixes the project;
 * another studio's person, project or work is refused.
 */
const migDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations')
const OWNER = 'e3360000-0000-4000-8000-000000000001'
const EDITOR = 'e3360000-0000-4000-8000-000000000002'
const OTHER = 'e3360000-0000-4000-8000-000000000003'
const A = 'e3360000-0000-4000-8000-0000000000aa'
const B = 'e3360000-0000-4000-8000-0000000000bb'
const P1 = 'e3360000-0000-4000-8000-0000000000d1'
const P2 = 'e3360000-0000-4000-8000-0000000000d2'
const PB = 'e3360000-0000-4000-8000-0000000000d3'
const TEASER = 'e3360000-0000-4000-8000-0000000000e1'
const B_WORK = 'e3360000-0000-4000-8000-0000000000e2'

let db: PGlite
const pay = (user: string, project: string | null, work: string | null) =>
  db.query<{ id: string }>(
    `select create_team_payout($1::uuid, 5000, current_date, current_date, null, null, 'Editing: Teaser', $2::uuid, $3::uuid) as id`,
    [user, project, work],
  )

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema if not exists auth;`)
  await db.exec(`create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null, encrypted_password text);`)
  await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`)
  for (const r of ['authenticated', 'anon', 'service_role', 'authenticator']) await db.exec(`create role ${r};`)
  for (const f of readdirSync(migDir).filter((x) => x.endsWith('.sql') && !x.startsWith('0000_')).sort()) await db.exec(readFileSync(join(migDir, f), 'utf8'))
  await db.exec(`
    insert into auth.users (id, email) values ('${OWNER}', 'o@s.test'), ('${EDITOR}', 'e@s.test'), ('${OTHER}', 'x@s.test');
    insert into companies (id, name, owner_user_id) values ('${A}', 'Asha Studio', '${OWNER}'), ('${B}', 'Other Studio', '${OTHER}');
    insert into users (user_id, company_id, role, name, email, status) values
      ('${OWNER}', '${A}', 'super_admin', 'Owner', 'o@s.test', 'active'),
      ('${EDITOR}', '${A}', 'employee', 'Nitin', 'e@s.test', 'active'),
      ('${OTHER}', '${B}', 'super_admin', 'Other', 'x@s.test', 'active');
    with c as (insert into clients (company_id, name) values ('${A}', 'Sharma') returning id)
      insert into projects (id, company_id, client_id, name) select '${P1}', '${A}', c.id, 'Sharma Wedding' from c;
    with c as (insert into clients (company_id, name) values ('${A}', 'Gupta') returning id)
      insert into projects (id, company_id, client_id, name) select '${P2}', '${A}', c.id, 'Gupta Wedding' from c;
    with c as (insert into clients (company_id, name) values ('${B}', 'Rao') returning id)
      insert into projects (id, company_id, client_id, name) select '${PB}', '${B}', c.id, 'Rao Wedding' from c;
    insert into deliverables (id, company_id, project_id, title) values
      ('${TEASER}', '${A}', '${P1}', 'Wedding Teaser'), ('${B_WORK}', '${B}', '${PB}', 'Film');
  `)
  await db.exec(`set role authenticated; set request.jwt.claim.sub = '${OWNER}';`)
})

describe("an editor's payout (0336)", () => {
  it('keeps the project and the work, and the work decides the project', async () => {
    const id = (await pay(EDITOR, P2, TEASER)).rows[0]!.id
    // A second edit for the same editor on the same day is its own payout.
    await pay(EDITOR, P1, null)
    await db.exec(`reset role;`)
    const r = await db.query<{ project_id: string; deliverable_id: string; status: string }>(
      `select project_id, deliverable_id, status from team_payouts where id = $1`,
      [id],
    )
    expect(r.rows[0]).toEqual({ project_id: P1, deliverable_id: TEASER, status: 'pending' })
    const n = await db.query<{ n: number }>(`select count(*)::int as n from team_payouts where project_id = '${P1}'`)
    expect(n.rows[0]!.n).toBe(2)
    await db.exec(`set role authenticated;`)
  })

  it('still takes a payout with no project, as before', async () => {
    const id = (await db.query<{ id: string }>(`select create_team_payout('${EDITOR}', 800, current_date - 30, current_date) as id`)).rows[0]!.id
    // ... and a month's pay entered twice is still refused.
    await expect(db.query(`select create_team_payout('${EDITOR}', 800, current_date - 30, current_date)`)).rejects.toThrow(/duplicate key/)
    await db.exec(`reset role;`)
    const r = await db.query<{ project_id: string | null }>(`select project_id from team_payouts where id = $1`, [id])
    expect(r.rows[0]!.project_id).toBeNull()
    await db.exec(`set role authenticated;`)
  })

  it("refuses another studio's person, project or work", async () => {
    await expect(pay(OTHER, null, null)).rejects.toThrow(/not on your team/)
    await expect(pay(EDITOR, PB, null)).rejects.toThrow(/project was not found/)
    await expect(pay(EDITOR, null, B_WORK)).rejects.toThrow(/work was not found/)
  })
})
