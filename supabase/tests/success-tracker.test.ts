import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'

/**
 * The Success Tracker (0324): a student signs in with their number alone, to
 * an active batch where they are on the paid list or Zoom has seen them; the
 * session is only a hash; and each studio sees only its own courses.
 *
 * Sign-in is 0343's since Success Tracker v2: a graduate of a finished batch
 * gets back in, and a new number at the plain address is offered only the
 * batches of the studio that was on the tracker before 0343 (`bare_join`) --
 * every other batch is joined by its own link. The rest of 0343 (certificates,
 * files, the link in depth) is in success-graduation.test.ts.
 */
const migDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations')
const A = 'f3240000-0000-4000-8000-00000000000a'
const B = 'f3240000-0000-4000-8000-00000000000b'
const UA = 'f3240000-0000-4000-8000-0000000000a1'
const UB = 'f3240000-0000-4000-8000-0000000000b1'
const PA = 'f3240000-0000-4000-8000-0000000000a2'
const PB = 'f3240000-0000-4000-8000-0000000000b2'
const B7 = 'f3240000-0000-4000-8000-0000000000a7'
const B8 = 'f3240000-0000-4000-8000-0000000000a8'
const OLD = 'f3240000-0000-4000-8000-0000000000a6'
const BB = 'f3240000-0000-4000-8000-0000000000bb'
const M1 = 'f3240000-0000-4000-8000-0000000000c1'

let db: PGlite
const one = async <T>(sql: string, params: unknown[] = []) =>
  (await db.query<T>(sql, params)).rows[0]!
const hash = (n: number) => n.toString(16).padStart(64, '0')

async function asUser<T>(uid: string, sql: string) {
  await db.exec(`set role authenticated;`)
  await db.exec(`set request.jwt.claim.sub = '${uid}';`)
  try {
    return await db.query<T>(sql)
  } finally {
    await db.exec(`reset role;`)
  }
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema if not exists auth;`)
  await db.exec(
    `create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null, encrypted_password text);`,
  )
  await db.exec(
    `create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`,
  )
  for (const r of ['authenticated', 'anon', 'service_role', 'authenticator'])
    await db.exec(`create role ${r};`)
  await db.exec(`grant usage on schema public to anon, authenticated, service_role;`)
  await db.exec(`grant usage on schema auth to anon, authenticated, service_role;`)
  await db.exec(
    `alter default privileges in schema public grant select, insert, update, delete on tables to authenticated, service_role;`,
  )
  await db.exec(
    `alter default privileges in schema public grant execute on functions to authenticated, service_role;`,
  )
  const files = readdirSync(migDir)
    .filter((x) => x.endsWith('.sql') && !x.startsWith('0000_'))
    .sort()
  for (const f of files) await db.exec(readFileSync(join(migDir, f), 'utf8'))
  // Safe to run twice. 0343 goes last, as it does on a real database: 0324 and
  // 0327 put their own st_sign_in and st_open_batches back, and with those
  // beside 0343's every call is "not unique" until 0343 drops them again.
  await db.exec(readFileSync(join(migDir, '0324_success_tracker.sql'), 'utf8'))
  await db.exec(readFileSync(join(migDir, '0326_success_assignments.sql'), 'utf8'))
  await db.exec(readFileSync(join(migDir, '0327_success_open_signin.sql'), 'utf8'))
  await db.exec(readFileSync(join(migDir, '0343_success_graduation.sql'), 'utf8'))
  await db.exec(`
    insert into auth.users (id, email) values ('${UA}', 'a@st.test'), ('${UB}', 'b@st.test');
    insert into companies (id, name, owner_user_id) values ('${A}', 'IPC', '${UA}'), ('${B}', 'Other', '${UB}');
    insert into users (user_id, company_id, role, name, email) values
      ('${UA}', '${A}', 'super_admin', 'Asha', 'a@st.test'), ('${UB}', '${B}', 'super_admin', 'Bala', 'b@st.test');
    insert into st_programs (id, company_id, name, app_title) values
      ('${PA}', '${A}', 'Wedding Photography Mastery', 'IPC Success Tracker'), ('${PB}', '${B}', 'Other course', 'Tracker');
    insert into st_batches (id, company_id, program_id, name, status, starts_on) values
      ('${B7}', '${A}', '${PA}', 'Batch 7', 'active', '2026-10-01'),
      ('${B8}', '${A}', '${PA}', 'Batch 8', 'active', '2026-12-01'),
      ('${OLD}', '${A}', '${PA}', 'Batch 2', 'finished', '2025-01-01'),
      ('${BB}', '${B}', '${PB}', 'B batch', 'active', null);
    insert into st_missions (company_id, batch_id, number, title, live_at) values
      ('${A}', '${B7}', 1, 'Light', now() - interval '3 days');
    insert into st_members (id, company_id, batch_id, name, phone_norm, paid) values
      ('${M1}', '${A}', '${B7}', 'Priya Shah', '9876543210', true);
    insert into st_members (company_id, batch_id, name, phone_norm, paid) values
      ('${A}', '${B8}', 'Priya Shah', '9876543210', true),
      ('${A}', '${OLD}', 'Old Timer', '9000000009', true),
      ('${A}', '${B7}', 'Unpaid Uma', '9000000001', false),
      ('${A}', '${B7}', 'Zoom Zara', '9000000002', false),
      ('${B}', '${BB}', 'Other Student', '9000000003', true);
    insert into st_attendance (company_id, mission_id, member_id, zoom_name, minutes)
      select '${A}', m.id, s.id, 'Zara', 90 from st_missions m, st_members s where s.name = 'Zoom Zara';
    -- The 0324 tests are the closed rule; 0327's open batches come last.
    update st_batches set open_signin = false;
    -- Studio A is the one that was on the tracker before 0343: its batches
    -- still take a new number at the plain address. Studio B's never did.
    update st_batches set bare_join = (company_id = '${A}');
  `)
})

type SignIn = {
  status: string
  member_id?: string
  batch_id?: string
  batch_name?: string
  joined?: boolean
  unknown?: boolean
  by_link?: boolean
  batches?: { batch_id: string; batch_name: string }[]
}
/** `join`: the code of the join link the student opened, if any (0343). */
const signIn = (phone: string, batch: string | null, n: number, name: string | null = null, join: string | null = null) =>
  one<{ r: SignIn }>(`select st_sign_in($1, $2, $3, $4, $5) as r`, [phone, batch, hash(n), name, join])

describe('0324: a student signs in by phone', () => {
  it('asks which batch when the number is in two running batches', async () => {
    const r = (await signIn('+91 98765 43210', null, 1)).r
    expect(r.status).toBe('pick')
    expect(r.batches!.map((b) => b.batch_name).sort()).toEqual(['Batch 7', 'Batch 8'])
    expect((await one<{ n: number }>(`select count(*)::int as n from st_sessions`)).n).toBe(0)
  })

  it('signs in to the batch picked, keeps only the hash, and marks the student linked', async () => {
    const r = (await signIn('9876543210', B7, 2)).r
    expect(r).toMatchObject({ status: 'ok', member_id: M1 })
    const s = await one<{ token_hash: string; company_id: string; days: number }>(
      `select token_hash, company_id, round(extract(epoch from expires_at - now()) / 86400)::int as days from st_sessions`,
    )
    expect(s).toEqual({ token_hash: hash(2), company_id: A, days: 180 })
    expect(
      (
        await one<{ linked: boolean }>(
          `select linked_at is not null as linked from st_members where id = '${M1}'`,
        )
      ).linked,
    ).toBe(true)
    expect((await one<{ id: string }>(`select st_session_member($1) as id`, [hash(2)])).id).toBe(M1)
  })

  it('lets in someone Zoom has seen and a graduate of a finished batch, not an unpaid stranger or a bad number', async () => {
    expect((await signIn('9000000002', null, 3)).r.status).toBe('ok')
    expect((await signIn('9000000001', null, 4)).r.status).toBe('none')
    // 0343: a paid student of a finished batch comes back (for the certificate). Before it: 'none'.
    expect((await signIn('9000000009', null, 5)).r).toMatchObject({ status: 'ok', batch_id: OLD, joined: false })
    expect((await signIn('12345', null, 6)).r.status).toBe('invalid')
    expect((await signIn('9111111111', null, 7)).r.status).toBe('none')
  })

  it('stops a token that was signed out, has expired, or whose batch was archived', async () => {
    await signIn('9876543210', B8, 8)
    await db.query(`select st_sign_out($1)`, [hash(8)])
    expect(
      (await one<{ id: string | null }>(`select st_session_member($1) as id`, [hash(8)])).id,
    ).toBeNull()
    await db.exec(
      `update st_sessions set expires_at = now() - interval '1 minute' where token_hash = '${hash(3)}'`,
    )
    expect(
      (await one<{ id: string | null }>(`select st_session_member($1) as id`, [hash(3)])).id,
    ).toBeNull()
    await db.exec(`update st_batches set status = 'archived' where id = '${B7}'`)
    expect(
      (await one<{ id: string | null }>(`select st_session_member($1) as id`, [hash(2)])).id,
    ).toBeNull()
    await db.exec(`update st_batches set status = 'active' where id = '${B7}'`)
    expect(
      (await one<{ id: string | null }>(`select st_session_member($1) as id`, [hash(2)])).id,
    ).toBe(M1)
    expect(
      (await one<{ id: string | null }>(`select st_session_member('not-a-hash') as id`)).id,
    ).toBeNull()
  })

  it('keeps sign-ins away from signed-in staff and from the browser', async () => {
    await expect(asUser(UA, `select count(*) from st_sessions`)).rejects.toThrow(
      /permission denied/,
    )
    await expect(asUser(UA, `select st_sign_in('9876543210', null, '${hash(9)}', null)`)).rejects.toThrow(
      /permission denied/,
    )
    await expect(asUser(UA, `select st_session_member('${hash(2)}')`)).rejects.toThrow(
      /permission denied/,
    )
  })
})

describe('0324: each studio sees only its own courses', () => {
  it('reads and writes only its own programs, batches and students', async () => {
    const mine = await asUser<{ name: string }>(UA, `select name from st_members order by name`)
    expect(mine.rows.map((r) => r.name)).not.toContain('Other Student')
    const theirs = await asUser<{ n: number }>(UB, `select count(*)::int as n from st_batches`)
    expect(theirs.rows[0]!.n).toBe(1)
    const moved = await asUser<{ id: string }>(
      UB,
      `update st_members set paid = false where id = '${M1}' returning id`,
    )
    expect(moved.rows).toHaveLength(0)
    // Studio B cannot hang a batch on studio A's program.
    await expect(
      asUser(
        UB,
        `insert into st_batches (company_id, program_id, name) values ('${B}', '${PA}', 'Sneaky')`,
      ),
    ).rejects.toThrow(/row-level security/)
  })

  it('keeps a number once per batch', async () => {
    await expect(
      db.query(
        `insert into st_members (company_id, batch_id, name, phone_norm) values ($1, $2, 'Dup', '9876543210')`,
        [A, B7],
      ),
    ).rejects.toThrow(/duplicate key/)
  })
})

describe('0326: assignments and sends', () => {
  const AS = 'f3250000-0000-4000-8000-0000000000a1'
  const ABB = 'f3250000-0000-4000-8000-0000000000b1'

  it('takes one weekly assignment a mission, needs a deadline on a monthly one, and keeps it in its studio', async () => {
    // 0332 gives every mission its assignment; these tests write their own.
    await db.exec(`delete from st_assignments where mission_id is not null`)
    await db.exec(`
      insert into st_assignments (id, company_id, batch_id, mission_id, kind, title, photos_min, photos_max, criteria)
        select '${AS}', '${A}', '${B7}', m.id, 'weekly', 'Three portraits', 1, 3, array['3 portraits, all indoors']
          from st_missions m where m.batch_id = '${B7}' and m.number = 1;
      insert into st_assignments (id, company_id, batch_id, kind, title, due_at) values ('${ABB}', '${B}', '${BB}', 'monthly', 'Theirs', now() + interval '9 days');`)
    await expect(
      db.exec(`insert into st_assignments (company_id, batch_id, mission_id, kind, title)
                 select '${A}', '${B7}', m.id, 'weekly', 'Second' from st_missions m where m.batch_id = '${B7}' and m.number = 1`),
    ).rejects.toThrow(/duplicate key/)
    await expect(
      db.exec(
        `insert into st_assignments (company_id, batch_id, kind, title) values ('${A}', '${B7}', 'monthly', 'No date')`,
      ),
    ).rejects.toThrow(/st_assignments_kind_shape/)
    const mine = await asUser<{ title: string }>(
      UA,
      `select title from st_assignments order by title`,
    )
    expect(mine.rows.map((r) => r.title)).toEqual(['Three portraits'])
    // Studio B cannot hang an assignment on studio A's batch.
    await expect(
      asUser(
        UB,
        `insert into st_assignments (company_id, batch_id, kind, title, due_at) values ('${B}', '${B7}', 'monthly', 'x', now())`,
      ),
    ).rejects.toThrow(/row-level security/)
  })

  it('keeps one send per student, and a studio reads and decides only its own', async () => {
    await db.exec(
      `insert into st_submissions (company_id, assignment_id, member_id, links, status) values ('${A}', '${AS}', '${M1}', array['https://youtu.be/AbCdEf12345'], 'needs_review')`,
    )
    await expect(
      db.exec(
        `insert into st_submissions (company_id, assignment_id, member_id) values ('${A}', '${AS}', '${M1}')`,
      ),
    ).rejects.toThrow(/duplicate key/)
    const queue = await asUser<{ status: string }>(UA, `select status from st_submissions`)
    expect(queue.rows).toEqual([{ status: 'needs_review' }])
    expect(
      (await asUser<{ n: number }>(UB, `select count(*)::int as n from st_submissions`)).rows[0]!.n,
    ).toBe(0)
    const passed = await asUser<{ id: string }>(
      UB,
      `update st_submissions set status = 'passed' returning id`,
    )
    expect(passed.rows).toHaveLength(0)
    const mentor = await asUser<{ status: string }>(
      UA,
      `update st_submissions set status = 'passed', reviewed_by = '${UA}', reviewed_at = now() returning status`,
    )
    expect(mentor.rows).toEqual([{ status: 'passed' }])
    // A send cannot be filed under another batch's student.
    await expect(
      asUser(
        UA,
        `insert into st_submissions (company_id, assignment_id, member_id) select '${A}', '${AS}', id from st_members where name = 'Old Timer'`,
      ),
    ).rejects.toThrow(/row-level security/)
  })

  it('lists who still owes an assignment for part 3, to the server alone', async () => {
    const rows = (
      await db.query<{ first_name: string; phone: string; state: string }>(
        `select first_name, phone, state from st_assignment_pending('${AS}')`,
      )
    ).rows
    expect(rows).toEqual([
      { first_name: 'Unpaid', phone: '9000000001', state: 'not_sent' },
      { first_name: 'Zoom', phone: '9000000002', state: 'not_sent' },
    ])
    await db.exec(`update st_submissions set status = 'needs_redo' where assignment_id = '${AS}'`)
    expect((await db.query(`select * from st_assignment_pending('${AS}')`)).rows).toHaveLength(3)
    await expect(asUser(UA, `select * from st_assignment_pending('${AS}')`)).rejects.toThrow(
      /permission denied/,
    )
  })
})

describe('0327: open sign-in -- any number joins an open batch', () => {
  const open = (...ids: string[]) =>
    db.exec(
      `update st_batches set open_signin = coalesce(id in (${ids.map((i) => `'${i}'`).join(', ') || 'null'}), false)`,
    )

  it('is on by default for every batch', async () => {
    const r = await one<{ d: string }>(
      `select column_default as d from information_schema.columns where table_name = 'st_batches' and column_name = 'open_signin'`,
    )
    expect(r.d).toBe('true')
  })

  it('refuses a number nobody knows while every batch is closed', async () => {
    await open()
    expect((await signIn('9222222222', null, 101, 'Neha Rao')).r.status).toBe('none')
    expect((await signIn('9000000001', null, 102)).r.status).toBe('none')
  })

  it('asks a new number for a name, then adds them to the open batch and signs in', async () => {
    await open(B8)
    const ask = (await signIn('9222222222', null, 103)).r
    // 0343: the answer says the number is new and did not come by a join link, so the API can count it.
    expect(ask).toMatchObject({ status: 'name', batch_id: B8, batch_name: 'Batch 8', unknown: true, by_link: false })
    expect((await one<{ n: number }>(`select count(*)::int as n from st_members where phone_norm = '9222222222'`)).n).toBe(0)
    const r = (await signIn('9222222222', null, 104, '  Neha   Rao ')).r
    expect(r).toMatchObject({ status: 'ok', batch_id: B8, joined: true })
    const m = await one<{ name: string; source: string; paid: boolean; company_id: string }>(
      `select name, source, paid, company_id from st_members where id = $1`,
      [r.member_id],
    )
    expect(m).toEqual({ name: 'Neha Rao', source: 'self', paid: false, company_id: A })
    expect((await one<{ id: string }>(`select st_session_member($1) as id`, [hash(104)])).id).toBe(r.member_id)
  })

  it('lets a member of an open batch in even when unpaid, and a second join makes no duplicate', async () => {
    await open(B7, B8)
    expect((await signIn('9000000001', null, 105)).r.status).toBe('ok')
    const again = (await signIn('9222222222', B8, 106, 'Neha Rao')).r
    expect(again).toMatchObject({ status: 'ok', joined: false })
    expect((await one<{ n: number }>(`select count(*)::int as n from st_members where phone_norm = '9222222222'`)).n).toBe(1)
    await expect(signIn('9333333333', B8, 107, 'N')).rejects.toThrow(/2 to 60/)
  })

  it('shows the picker when several batches are open, and never another studio’s batch', async () => {
    await open(B7, B8, BB)
    const pick = (await signIn('9444444444', null, 108)).r
    expect(pick).toMatchObject({ status: 'pick', unknown: true, by_link: false })
    // 0343: studio B's open batch is not offered to a stranger at the plain
    // address (before it the picker listed every studio's), nor can it be
    // picked by its id.
    expect(pick.batches!.map((b) => b.batch_name).sort()).toEqual(['Batch 7', 'Batch 8'])
    expect((await signIn('9444444444', BB, 109)).r.status).toBe('none')
    // Its own join link opens it, in any case, and the member joins that batch's studio.
    const code = (await one<{ c: string }>(`select join_code as c from st_batches where id = '${BB}'`)).c
    expect((await signIn('9444444444', null, 114, null, code)).r).toMatchObject({
      status: 'name',
      batch_id: BB,
      batch_name: 'B batch',
      unknown: true,
      by_link: true,
    })
    const r = (await signIn('9444444444', null, 110, 'Kiran Das', code.toLowerCase())).r
    expect(r).toMatchObject({ status: 'ok', batch_id: BB, joined: true, by_link: true })
    expect(
      (await one<{ c: string }>(`select company_id as c from st_members where id = $1`, [r.member_id])).c,
    ).toBe(B)
    // A closed batch cannot be picked by hand, nor joined by its link.
    await open(B8)
    expect((await signIn('9555555555', BB, 111, 'Sneaky Sam')).r.status).toBe('none')
    expect((await signIn('9555555555', null, 115, 'Sneaky Sam', code)).r.status).toBe('none')
  })

  it('keeps an archived member out: no sign-in, and no joining that batch again', async () => {
    await open(B8)
    await db.exec(`update st_members set archived_at = now() where phone_norm = '9222222222' and batch_id = '${B8}'`)
    expect((await one<{ id: string | null }>(`select st_session_member($1) as id`, [hash(104)])).id).toBeNull()
    expect((await signIn('9222222222', null, 112, 'Neha Rao')).r.status).toBe('none')
    expect((await one<{ n: number }>(`select count(*)::int as n from st_members where phone_norm = '9222222222'`)).n).toBe(1)
  })

  it('keeps the open list to the server', async () => {
    expect((await one<{ b: unknown[] }>(`select st_open_batches(null) as b`)).b).toHaveLength(1)
    // 0343: the list takes a join code too; one function answers both calls.
    expect((await one<{ b: unknown[] }>(`select st_open_batches(null, null) as b`)).b).toHaveLength(1)
    expect(
      (await one<{ n: number }>(`select count(*)::int as n from pg_proc where proname in ('st_open_batches', 'st_sign_in')`)).n,
    ).toBe(2)
    await expect(asUser(UA, `select st_open_batches(null)`)).rejects.toThrow(/permission denied/)
    await expect(asUser(UA, `select st_open_batches(null, 'ABCDEFGH')`)).rejects.toThrow(/permission denied/)
    await expect(asUser(UA, `select st_sign_in('9666666666', null, '${hash(113)}', 'X Y')`)).rejects.toThrow(
      /permission denied/,
    )
  })
})

describe('0332: every mission carries an assignment', () => {
  it('makes one with a new mission, open to files, a link and a note', async () => {
    const m = await one<{ id: string }>(
      `insert into st_missions (company_id, batch_id, number, title) values ('${A}', '${B8}', 50, 'Mission 50') returning id`,
    )
    const a = await one<{ title: string; kind: string; photos_max: number; link_rule: string; text_rule: string; company_id: string }>(
      `select title, kind, photos_max, link_rule, text_rule, company_id from st_assignments where mission_id = $1`,
      [m.id],
    )
    expect(a).toEqual({
      title: 'Mission 50 assignment',
      kind: 'weekly',
      photos_max: 10,
      link_rule: 'optional',
      text_rule: 'optional',
      company_id: A,
    })
  })

  it('leaves an assignment someone already wrote alone', async () => {
    await expect(
      db.exec(`insert into st_assignments (company_id, batch_id, mission_id, kind, title)
                 select '${A}', '${B8}', m.id, 'weekly', 'Second' from st_missions m where m.batch_id = '${B8}' and m.number = 50`),
    ).rejects.toThrow(/st_assignments_mission_key/)
    expect(
      (await one<{ n: number }>(
        `select count(*)::int as n from st_assignments a join st_missions m on m.id = a.mission_id where m.batch_id = '${B8}' and m.number = 50`,
      )).n,
    ).toBe(1)
  })
})
