import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

/**
 * 0338: the same terms go to more people, each signing their own copy, and
 * agreed terms can be sent again.
 */
const migDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations')
const OWNER = 'e3380000-0000-4000-8000-000000000001'
const OTHER_OWNER = 'e3380000-0000-4000-8000-000000000002'
const COMPANY = 'e3380000-0000-4000-8000-0000000000aa'
const OTHER = 'e3380000-0000-4000-8000-0000000000ab'
const CLIENT = 'e3380000-0000-4000-8000-0000000000c1'
const PROJECT = 'e3380000-0000-4000-8000-0000000000b1'

let db: PGlite
const q = async <T>(sql: string, p: unknown[] = []) => (await db.query<T>(sql, p)).rows
const one = async <T>(sql: string, p: unknown[] = []) => (await q<T>(sql, p))[0]!

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema if not exists auth;`)
  await db.exec(`create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null, encrypted_password text);`)
  await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`)
  for (const r of ['authenticated', 'anon', 'service_role', 'authenticator']) await db.exec(`create role ${r};`)
  for (const f of readdirSync(migDir).filter((x) => x.endsWith('.sql') && !x.startsWith('0000_')).sort()) await db.exec(readFileSync(join(migDir, f), 'utf8'))
  await db.exec(`
    insert into auth.users (id, email) values ('${OWNER}', 'o@s.test'), ('${OTHER_OWNER}', 'x@t.test');
    insert into companies (id, name, owner_user_id) values ('${COMPANY}', 'Mulberry', '${OWNER}'), ('${OTHER}', 'Other', '${OTHER_OWNER}');
    insert into users (user_id, company_id, role, name, email) values
      ('${OWNER}', '${COMPANY}', 'super_admin', 'Owner', 'o@s.test'),
      ('${OTHER_OWNER}', '${OTHER}', 'super_admin', 'Other', 'x@t.test');
    insert into clients (id, company_id, name, email) values ('${CLIENT}', '${COMPANY}', 'Priya', 'priya@example.com');
    insert into projects (id, company_id, client_id, name, package_cost) values ('${PROJECT}', '${COMPANY}', '${CLIENT}', 'Priya Wedding', 150000);
  `)
})

beforeEach(async () => {
  await db.exec(`set request.jwt.claim.sub = '${OWNER}';`)
  await db.exec(`delete from project_terms_documents; delete from access_tokens where purpose = 'terms_ack';`)
})

const issue = (body = 'Clause one') =>
  one<{ document_id: string; token: string }>(`select * from issue_client_terms('${PROJECT}', '${body}', 'Terms', null, 150000, null, 336)`)
const copy = (doc: string, name: string) => one<{ document_id: string; token: string }>(`select * from issue_terms_copy($1::uuid, $2)`, [doc, name])
const listed = () =>
  q<{ id: string; copy_of: string | null; signer_name: string | null; link_live: boolean; revoked_at: string | null }>(
    `select id, copy_of, signer_name, link_live, revoked_at from list_project_terms('${PROJECT}')`,
  )

describe('more people sign the same terms (0338)', () => {
  it('gives each person a copy with the same words and a link of their own, and leaves the client’s link working', async () => {
    const v = await issue('Clause one')
    const rahul = await copy(v.document_id, '  Rahul   Sharma ')
    expect(rahul.token).not.toBe(v.token)
    const doc = await one<{ rendered_body: string; total_cost: string; title: string }>(
      `select rendered_body, total_cost, title from project_terms_documents where id = $1`,
      [rahul.document_id],
    )
    expect(doc).toMatchObject({ rendered_body: 'Clause one', title: 'Terms' })
    expect(Number(doc.total_cost)).toBe(150000)
    const rows = await listed()
    expect(rows.find((r) => r.id === rahul.document_id)).toMatchObject({ copy_of: v.document_id, signer_name: 'Rahul Sharma', link_live: true })
    expect(rows.find((r) => r.id === v.document_id)).toMatchObject({ copy_of: null, link_live: true, revoked_at: null })
  })

  it('sends agreed terms again, and a copy of a copy still belongs to the version', async () => {
    const v = await issue()
    await db.exec(`update project_terms_documents set acknowledged_at = now(), acknowledged_by_name = 'Priya' where id = '${v.document_id}'`)
    const papa = await copy(v.document_id, 'Mr Sharma')
    const mummy = await copy(papa.document_id, 'Mrs Sharma')
    const r = await one<{ copy_of: string }>(`select copy_of from project_terms_documents where id = $1`, [mummy.document_id])
    expect(r.copy_of).toBe(v.document_id)
  })

  it('a new version withdraws unsigned copies too, and keeps the signed ones', async () => {
    const v = await issue('Old words')
    const signed = await copy(v.document_id, 'Rahul')
    const waiting = await copy(v.document_id, 'Mr Sharma')
    await db.exec(`update project_terms_documents set acknowledged_at = now() where id = '${signed.document_id}'`)
    await issue('New words')
    const rows = await listed()
    expect(rows.find((x) => x.id === waiting.document_id)!.revoked_at).not.toBeNull()
    expect(rows.find((x) => x.id === signed.document_id)!.revoked_at).toBeNull()
    // Replaced, unsigned words are not sent again.
    await expect(copy(waiting.document_id, 'Someone')).rejects.toThrow(/replaced/)
  })

  it('needs a name, and never copies another studio’s terms', async () => {
    const v = await issue()
    await expect(copy(v.document_id, ' ')).rejects.toThrow(/name of the person/)
    await db.exec(`set request.jwt.claim.sub = '${OTHER_OWNER}';`)
    await expect(copy(v.document_id, 'Rahul')).rejects.toThrow(/not found/)
  })
})
