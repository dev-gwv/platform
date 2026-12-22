import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { successSettings } from '../../packages/domain/src/success'
import { CERT_CODE_ALPHABET, certificateNumber, normalCertCode } from '../../packages/domain/src/success-graduation'
import { isPlaceholderName, placeholderName } from '../../packages/domain/src/success-roster'

/**
 * Success Tracker v2 (0344): certificates given once and kept, a send's files
 * that go by themselves, the join link, and who may sign in where.
 *
 * One database for the whole file. It is built the way production meets this
 * release: every migration before 0344, then rows as they were that day, then
 * 0344 on top of them -- so the backfills are tested on rows 0344 did not
 * make. A later test runs 0344 a second time.
 *
 * A test named "DEFECT in 0344" states what the migration should do and fails
 * until the migration is changed; the fix is in the comment above it.
 */
const migDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations')
const M0344 = '0344_success_graduation.sql'
const sql0344 = readFileSync(join(migDir, M0344), 'utf8')

const id = (n: string) => `f3430000-0000-4000-8000-${n.padStart(12, '0')}`
const A = id('a') // the studio whose students were on the tracker before the release
const B = id('b') // another studio
const C = id('c') // a studio with no batch
const UA = id('a1') // owner of A
const UE = id('a2') // an employee of A: may not delete files
const UB = id('b1')
const UC = id('c1')
const PA = id('a10')
const PB = id('b10')
const O7 = id('a7')
const O8 = id('a8')
const O2 = id('a6')
const OB = id('bb')
const M71 = id('a71')
const M72 = id('a72')
const M73 = id('a73')
const M81 = id('a81')
const M82 = id('a82')
const PRIYA = id('c1a')
const UMA = id('c2a')
const ZARA = id('c3a')
const F1 = id('f1')
const F2 = id('f2')
const F3 = id('f3')
const F4 = id('f4')
const GHOST = id('f9') // an id no file has
const S_PASS = id('d1')
const S_REDO = id('d2')
const S_WAIT = id('d3')
const S_LINK = id('d4')

/** What st_code may print: no 0/O, no 1/I/L. */
const CODE = /^[A-HJKMNP-Z2-9]+$/

let db: PGlite
const rows = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
const one = async <T>(sql: string, params: unknown[] = []) => (await rows<T>(sql, params))[0]!
const hash = (n: number) => n.toString(16).padStart(64, '0')
const list = (ids: string[]) => `{${ids.join(',')}}`

/** Run one statement as a signed-in person of a studio, as the browser key, or as the server. */
async function as<T>(role: 'authenticated' | 'anon' | 'service_role', uid: string | null, sql: string, params: unknown[] = []) {
  await db.exec(`set request.jwt.claim.sub = '${uid ?? ''}'; set role ${role};`)
  try {
    return (await db.query<T>(sql, params)).rows
  } finally {
    await db.exec(`reset role;`)
  }
}

let seq = 0
/** A student of a batch, with a number nobody else has. */
async function member(batch: string, o: { name?: string; paid?: boolean; phone?: string } = {}) {
  seq += 1
  const phone = o.phone ?? String(9400000000 + seq)
  const r = await one<{ id: string }>(
    `insert into st_members (company_id, batch_id, name, phone_norm, paid)
       select b.company_id, b.id, $2, $3, $4 from st_batches b where b.id = $1 returning id`,
    [batch, o.name ?? `Student ${seq}`, phone, o.paid ?? true],
  )
  return { id: r.id, phone }
}

async function addFiles(company: string, n: number, size = 1000) {
  const ids: string[] = []
  for (let i = 0; i < n; i++) {
    seq += 1
    const r = await one<{ id: string }>(
      `insert into files (company_id, name, mime, size_bytes, bytes) values ($1, $2, 'image/jpeg', $3, decode('00', 'hex')) returning id`,
      [company, `photo-${seq}.jpg`, size],
    )
    ids.push(r.id)
  }
  return ids
}
const filesLeft = async (ids: string[]) =>
  (await one<{ n: number }>(`select count(*)::int as n from files where id = any ($1::uuid[])`, [list(ids)])).n

type Send = { id: string; member: string; files: string[] }
/**
 * A send as the API stores it (files, and what was sent in files_meta).
 * `decided` and `submitted` are days ago; `decided` is written after the
 * insert, because the row's own trigger stamps a decision with now().
 */
async function send(
  assignment: string,
  o: { status?: string; files?: number; size?: number; decided?: number; submitted?: number; member?: string } = {},
): Promise<Send> {
  const a = await one<{ company_id: string; batch_id: string }>(`select company_id, batch_id from st_assignments where id = $1`, [assignment])
  const m = o.member ?? (await member(a.batch_id)).id
  const f = await addFiles(a.company_id, o.files ?? 1, o.size)
  const s = await one<{ id: string }>(
    `insert into st_submissions (company_id, assignment_id, member_id, files, files_meta, status, ai_score, first_submitted_at, submitted_at)
     select $1, $2, $3, $4::uuid[],
            coalesce((select jsonb_agg(jsonb_build_object('name', f.name, 'mime', f.mime, 'size', f.size_bytes)) from files f where f.id = any ($4::uuid[])), '[]'::jsonb),
            $5, 8, now() - make_interval(hours => $6::int), now() - make_interval(hours => $6::int)
     returning id`,
    [a.company_id, assignment, m, list(f), o.status ?? 'passed', Math.round((o.submitted ?? 0) * 24)],
  )
  if (o.decided !== undefined)
    await db.query(`update st_submissions set decided_at = now() - make_interval(hours => $2::int) where id = $1`, [s.id, Math.round(o.decided * 24)])
  return { id: s.id, member: m, files: f }
}

type SendState = { n: number; removed: number; gone: boolean; meta: number; status: string; ai_score: number | null; decided: boolean }
const sendState = (sid: string) =>
  one<SendState>(
    `select cardinality(files) as n, files_removed as removed, files_removed_at is not null as gone,
            jsonb_array_length(files_meta) as meta, status, ai_score, decided_at is not null as decided
       from st_submissions where id = $1`,
    [sid],
  )

/** A batch made after the release, with one monthly assignment to send to. */
async function batchWith(company: string, program: string, name: string, settings: string, status = 'active') {
  const b = await one<{ id: string }>(
    `insert into st_batches (company_id, program_id, name, settings, status) values ($1, $2, $3, $4::jsonb, $5) returning id`,
    [company, program, name, settings, status],
  )
  const a = await one<{ id: string }>(
    `insert into st_assignments (company_id, batch_id, kind, title, due_at) values ($1, $2, 'monthly', $3, now() + interval '9 days') returning id`,
    [company, b.id, `${name} work`],
  )
  return { id: b.id, assignment: a.id }
}

type Purged = { sends: number; files: number; bytes: number }
const purge = (limit: number | null = 200) =>
  one<Purged>(`select sends, files, bytes::int as bytes from st_purge_files($1)`, [limit])

const batchRows = () =>
  rows<{ id: string; join_code: string; ingest_key: string; bare_join: boolean; zoom_meeting_id: string | null; join_url: string | null }>(
    `select id, join_code, ingest_key, bare_join, zoom_meeting_id, join_url from st_batches order by id`,
  )

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema if not exists auth;`)
  await db.exec(
    `create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null, encrypted_password text);`,
  )
  await db.exec(
    `create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`,
  )
  // As deploy/db/00_bootstrap.sql makes them: the server's role skips row-level
  // security but still needs every grant, so the sign-in below runs as it.
  for (const r of ['authenticated', 'anon', 'authenticator']) await db.exec(`create role ${r};`)
  await db.exec(`create role service_role nologin noinherit bypassrls;`)
  await db.exec(`grant usage on schema public to anon, authenticated, service_role;`)
  await db.exec(`grant usage on schema auth to anon, authenticated, service_role;`)
  await db.exec(
    `alter default privileges in schema public grant select, insert, update, delete on tables to authenticated, service_role;`,
  )
  await db.exec(`alter default privileges in schema public grant execute on functions to authenticated, service_role;`)
  const files = readdirSync(migDir)
    .filter((x) => x.endsWith('.sql') && !x.startsWith('0000_'))
    .sort()
  for (const f of files.filter((x) => x < M0344)) await db.exec(readFileSync(join(migDir, f), 'utf8'))

  // ── The day before the release: rows as 0324-0332 made them ──────────
  await db.exec(`
    insert into auth.users (id, email) values ('${UA}', 'a@g.test'), ('${UE}', 'e@g.test'), ('${UB}', 'b@g.test'), ('${UC}', 'c@g.test');
    insert into companies (id, name, owner_user_id) values ('${A}', 'IPC', '${UA}'), ('${B}', 'Other studio', '${UB}'), ('${C}', 'No batch yet', '${UC}');
    insert into users (user_id, company_id, role, name, email) values
      ('${UA}', '${A}', 'super_admin', 'Asha', 'a@g.test'), ('${UE}', '${A}', 'employee', 'Esha', 'e@g.test'),
      ('${UB}', '${B}', 'super_admin', 'Bala', 'b@g.test'), ('${UC}', '${C}', 'super_admin', 'Chitra', 'c@g.test');
    insert into st_programs (id, company_id, name, app_title) values
      ('${PA}', '${A}', 'Wedding Photography Mastery', 'IPC Success Tracker'), ('${PB}', '${B}', 'Other course', 'Tracker');
    insert into st_batches (id, company_id, program_id, name, status, starts_on) values
      ('${O7}', '${A}', '${PA}', 'Batch 7', 'active', '2026-10-01'),
      ('${O8}', '${A}', '${PA}', 'Batch 8', 'active', '2026-12-01'),
      ('${O2}', '${A}', '${PA}', 'Batch 2', 'finished', '2025-01-01'),
      ('${OB}', '${B}', '${PB}', 'B batch', 'active', null);
    -- Batch 7: one weekly Zoom on every mission that has one. Batch 8: two
    -- meetings, one link. Batch 2: none.
    insert into st_missions (id, company_id, batch_id, number, title, live_at, zoom_meeting_id, join_url) values
      ('${M71}', '${A}', '${O7}', 1, 'Light', now() - interval '10 days', '81234567890', 'https://zoom.us/j/81234567890'),
      ('${M72}', '${A}', '${O7}', 2, 'Posing', now() - interval '3 days', '81234567890', 'https://zoom.us/j/81234567890'),
      ('${M73}', '${A}', '${O7}', 3, 'Albums', now() + interval '4 days', null, null),
      ('${M81}', '${A}', '${O8}', 1, 'Light', now() - interval '3 days', '81111111111', 'https://zoom.us/j/8-weekly'),
      ('${M82}', '${A}', '${O8}', 2, 'Posing', now() + interval '4 days', '82222222222', null);
    insert into st_missions (company_id, batch_id, number, title, live_at, zoom_meeting_id) values
      ('${A}', '${O2}', 1, 'Light', now() - interval '400 days', null),
      ('${B}', '${OB}', 1, 'Theirs', now() - interval '3 days', '89999999999');
    insert into st_members (id, company_id, batch_id, name, phone_norm, paid) values
      ('${PRIYA}', '${A}', '${O7}', 'Priya Shah', '9876543210', true),
      ('${UMA}', '${A}', '${O7}', 'Uma Rao', '9000000001', false),
      ('${ZARA}', '${A}', '${O7}', 'Zara Khan', '9000000002', false);
    insert into st_members (company_id, batch_id, name, phone_norm, paid) values
      ('${A}', '${O8}', 'Priya Shah', '9876543210', true),
      ('${A}', '${O2}', 'Old Timer', '9000000009', true),
      ('${B}', '${OB}', 'Other Student', '9000000003', true);
    -- Studio B has more rows, but all the others were removed.
    insert into st_members (company_id, batch_id, name, phone_norm, archived_at)
      select '${B}', '${OB}', 'Gone ' || g, (9300000000 + g)::text, now() from generate_series(1, 8) g;
    insert into st_attendance (company_id, mission_id, member_id, zoom_name, minutes) values ('${A}', '${M71}', '${ZARA}', 'Zara', 90);
    insert into files (id, company_id, name, mime, size_bytes, bytes) values
      ('${F1}', '${A}', 'one.jpg', 'image/jpeg', 1000, decode('00', 'hex')),
      ('${F2}', '${A}', 'two.png', 'image/png', 2000, decode('00', 'hex')),
      ('${F3}', '${A}', 'three.pdf', 'application/pdf', 3000, decode('00', 'hex')),
      ('${F4}', '${A}', 'four.jpg', 'image/jpeg', 4000, decode('00', 'hex'));
    -- Passed, sent back, waiting for a mentor, and a send with a link only.
    insert into st_submissions (id, company_id, assignment_id, member_id, files, status, submitted_at)
      select '${S_PASS}', '${A}', a.id, '${PRIYA}', array['${F2}', '${F1}']::uuid[], 'passed', now() - interval '9 days'
        from st_assignments a where a.mission_id = '${M71}';
    insert into st_submissions (id, company_id, assignment_id, member_id, files, status, submitted_at)
      select '${S_REDO}', '${A}', a.id, '${UMA}', array['${F3}']::uuid[], 'needs_redo', now() - interval '9 days'
        from st_assignments a where a.mission_id = '${M71}';
    insert into st_submissions (id, company_id, assignment_id, member_id, files, status, submitted_at)
      select '${S_WAIT}', '${A}', a.id, '${ZARA}', array['${F4}', '${GHOST}']::uuid[], 'needs_review', now() - interval '9 days'
        from st_assignments a where a.mission_id = '${M71}';
    insert into st_submissions (id, company_id, assignment_id, member_id, links, status, submitted_at)
      select '${S_LINK}', '${A}', a.id, '${PRIYA}', array['https://youtu.be/AbCdEf12345'], 'submitted', now() - interval '2 days'
        from st_assignments a where a.mission_id = '${M72}';
    insert into company_entitlements (company_id, key, enabled) values ('${A}', 'whatsapp_api', true);
  `)

  // ── The release, and anything numbered after it ──────────────────────
  for (const f of files.filter((x) => x >= M0344)) await db.exec(readFileSync(join(migDir, f), 'utf8'))
})

describe('0344 on the rows that were there before it', () => {
  it('gives every batch its own join code and list-push key, and makes both required', async () => {
    const b = await batchRows()
    expect(b).toHaveLength(4)
    for (const r of b) {
      expect(r.join_code).toMatch(/^[A-HJKMNP-Z2-9]{8}$/)
      expect(r.ingest_key).toMatch(/^[0-9a-f]{32}$/)
    }
    expect(new Set(b.map((r) => r.join_code)).size).toBe(4)
    expect(new Set(b.map((r) => r.ingest_key)).size).toBe(4)
    const cols = await rows<{ column_name: string; is_nullable: string }>(
      `select column_name, is_nullable from information_schema.columns
        where table_name = 'st_batches' and column_name in ('join_code', 'ingest_key', 'bare_join') order by 1`,
    )
    expect(cols).toEqual([
      { column_name: 'bare_join', is_nullable: 'NO' },
      { column_name: 'ingest_key', is_nullable: 'NO' },
      { column_name: 'join_code', is_nullable: 'NO' },
    ])
  })

  it('keeps the plain address for the studio whose students were on the tracker, and nobody else', async () => {
    // Studio B has more student rows (nine) but only one that was not removed; A has five.
    const b = Object.fromEntries((await batchRows()).map((r) => [r.id, r.bare_join]))
    expect(b).toEqual({ [O7]: true, [O8]: true, [O2]: true, [OB]: false })
  })

  it('moves the weekly Zoom to the batch when its missions all carry the same one', async () => {
    const b = Object.fromEntries((await batchRows()).map((r) => [r.id, [r.zoom_meeting_id, r.join_url]]))
    expect(b[O7]).toEqual(['81234567890', 'https://zoom.us/j/81234567890'])
    // Two meetings: the batch takes neither. One link: the batch takes it.
    expect(b[O8]).toEqual([null, 'https://zoom.us/j/8-weekly'])
    expect(b[O2]).toEqual([null, null])
    expect(b[OB]).toEqual(['89999999999', null])
  })

  it('starts the days of work already decided at the release, and leaves waiting work undecided', async () => {
    const s = await rows<{ id: string; fresh: boolean | null }>(
      `select id, decided_at > now() - interval '10 minutes' and decided_at <= now() as fresh from st_submissions order by id`,
    )
    expect(s).toEqual([
      { id: S_PASS, fresh: true },
      { id: S_REDO, fresh: true },
      { id: S_WAIT, fresh: null },
      { id: S_LINK, fresh: null },
    ])
    // So nothing decided earlier goes the hour this ships.
    expect(await purge()).toEqual({ sends: 0, files: 0, bytes: 0 })
  })

  it('writes down what each send held, in the order it was sent', async () => {
    const meta = async (sid: string) =>
      (await one<{ m: unknown; r: number; at: string | null; s: string | null }>(
        `select files_meta as m, files_removed as r, files_removed_at as at, last_send_id as s from st_submissions where id = $1`,
        [sid],
      ))
    expect(await meta(S_PASS)).toEqual({
      m: [
        { name: 'two.png', mime: 'image/png', size: 2000 },
        { name: 'one.jpg', mime: 'image/jpeg', size: 1000 },
      ],
      r: 0,
      at: null,
      s: null,
    })
    expect((await meta(S_REDO)).m).toEqual([{ name: 'three.pdf', mime: 'application/pdf', size: 3000 }])
    // A file that was already missing is left out; a send with no files stays empty.
    expect((await meta(S_WAIT)).m).toEqual([{ name: 'four.jpg', mime: 'image/jpeg', size: 4000 }])
    expect((await meta(S_LINK)).m).toEqual([])
  })

  it('lets the platform\'s own studios use Zoom, and any other only once it is switched on', async () => {
    // The migration switches nobody on: what was there stays as it was.
    const e = await rows<{ company_id: string; key: string; enabled: boolean }>(
      `select company_id, key, enabled from company_entitlements order by company_id, key`,
    )
    expect(e).toEqual([{ company_id: A, key: 'whatsapp_api', enabled: true }])
    const allowed = () =>
      one<{ a: boolean; b: boolean; c: boolean }>(
        `select st_zoom_allowed('${A}') as a, st_zoom_allowed('${B}') as b, st_zoom_allowed('${C}') as c`,
      )
    expect(await allowed()).toEqual({ a: false, b: false, c: false })
    // A studio a platform admin owns (0343's is_platform_studio) needs no switch.
    await db.exec(`insert into platform_admins (user_id) values ('${UA}')`)
    expect(await allowed()).toEqual({ a: true, b: false, c: false })
    // Any other studio: Platform -> the studio -> Zoom attendance.
    await db.exec(`insert into company_entitlements (company_id, key, enabled) values ('${B}', 'success_zoom', true)`)
    expect(await allowed()).toEqual({ a: true, b: true, c: false })
    await db.exec(`update company_entitlements set enabled = false where company_id = '${B}' and key = 'success_zoom'`)
    expect(await allowed()).toEqual({ a: true, b: false, c: false })
    // A signed-in person may ask (the screens do); the browser key may not.
    expect((await as<{ ok: boolean }>('authenticated', UA, `select st_zoom_allowed('${A}') as ok`))[0]!.ok).toBe(true)
    await expect(as('anon', null, `select st_zoom_allowed('${A}')`)).rejects.toThrow(/permission denied/)
    await db.exec(`delete from platform_admins where user_id = '${UA}'; delete from company_entitlements where key = 'success_zoom';`)
    await expect(db.exec(`insert into company_entitlements (company_id, key) values ('${C}', 'zoom_for_all')`)).rejects.toThrow(
      /company_entitlements_key_check/,
    )
  })

  it('leaves old attendance as Zoom wrote it, and takes the new words', async () => {
    expect((await one<{ h: boolean }>(`select by_hand as h from st_attendance where member_id = '${ZARA}'`)).h).toBe(false)
    await db.exec(`update st_missions set attendance_source = 'manual' where id = '${M73}'`)
    await expect(db.exec(`update st_missions set attendance_source = 'guess' where id = '${M73}'`)).rejects.toThrow(
      /st_missions_attendance_source_check/,
    )
    const w = await member(O8, { name: 'Pushed By Pabbly' })
    await db.exec(`update st_members set source = 'webhook', paid = false, paid_off_at = now() where id = '${w.id}'`)
    await expect(db.exec(`update st_members set source = 'tagmango' where id = '${w.id}'`)).rejects.toThrow(/st_members_source_check/)
    await db.exec(`delete from st_members where id = '${w.id}'`)
    await db.exec(`update st_missions set attendance_source = null where id = '${M73}'`)
  })

  it('lets a row that stands for two devices keep each of them, and nothing that is not a list of them', async () => {
    const zara = `member_id = '${ZARA}'`
    expect((await one<{ p: unknown }>(`select parts as p from st_attendance where ${zara}`)).p).toBeNull()
    const two = JSON.stringify([
      { zoom_name: 'Zara', zoom_email: null, zoom_phone: null, joined_at: null, left_at: null, minutes: 90, stayed_to_end: false },
      { zoom_name: 'iPhone', zoom_email: null, zoom_phone: null, joined_at: null, left_at: null, minutes: 20, stayed_to_end: false },
    ])
    await db.query(`update st_attendance set parts = $1::jsonb where ${zara}`, [two])
    expect((await one<{ n: number }>(`select jsonb_array_length(parts) as n from st_attendance where ${zara}`)).n).toBe(2)
    // One name alone is a plain row; anything but a list is refused.
    for (const bad of ['[{"zoom_name": "Zara"}]', '{"zoom_name": "Zara"}', '"Zara"']) {
      await expect(db.query(`update st_attendance set parts = $1::jsonb where ${zara}`, [bad]), bad).rejects.toThrow(/st_attendance_parts_check/)
    }
    await db.exec(`update st_attendance set parts = null where ${zara}`)
  })

  it('runs a second time and changes nothing', async () => {
    // What people did after the release has to survive it.
    const N9 = id('a9')
    await db.exec(`
      insert into company_entitlements (company_id, key, enabled) values ('${B}', 'success_zoom', false);
      update st_batches set zoom_meeting_id = '80000000001', join_url = 'https://zoom.us/j/80000000001' where id = '${O7}';
      update st_submissions set decided_at = now() - interval '5 days' where id = '${S_PASS}';
      update st_submissions set files_meta = '[{"name": "as-sent.pdf", "mime": "application/pdf", "size": 1}]' where id = '${S_REDO}';
      insert into st_batches (id, company_id, program_id, name) values ('${N9}', '${A}', '${PA}', 'Batch 9');
    `)
    const snap = async () => ({
      batches: await batchRows(),
      sends: await rows(`select id, decided_at::text as d, files, files_meta, files_removed from st_submissions order by id`),
      switches: await rows(`select company_id, key, enabled from company_entitlements order by 1, 2`),
    })
    const before = await snap()
    await db.exec(sql0344)
    expect(await snap()).toEqual(before)
    // A batch made after the release is joined by its link, whoever's it is.
    expect(before.batches.find((b) => b.id === N9)).toMatchObject({ bare_join: false, zoom_meeting_id: null })
    expect(before.batches.find((b) => b.id === N9)!.join_code).toMatch(/^[A-HJKMNP-Z2-9]{8}$/)

    // One of each: an old signature left beside the new one makes every call ambiguous.
    const fns = await rows<{ proname: string; args: string }>(
      `select proname, pg_get_function_identity_arguments(oid) as args from pg_proc
        where proname in ('st_sign_in', 'st_open_batches', 'st_join_info', 'st_issue_certificate', 'st_purge_files', 'st_code', 'st_keep_files_days', 'st_session_member')
        order by 1`,
    )
    expect(fns).toEqual([
      { proname: 'st_code', args: 'p_len integer' },
      { proname: 'st_issue_certificate', args: 'p_member uuid, p_name text, p_by uuid' },
      { proname: 'st_join_info', args: 'p_join text' },
      { proname: 'st_keep_files_days', args: 'p_settings jsonb' },
      { proname: 'st_open_batches', args: 'p_phone text, p_join text' },
      { proname: 'st_purge_files', args: 'p_limit integer' },
      { proname: 'st_session_member', args: 'p_token_hash text' },
      { proname: 'st_sign_in', args: 'p_phone text, p_batch uuid, p_token_hash text, p_name text, p_join text' },
    ])
    const once = await one<{ policies: number; triggers: number; checks: number }>(
      `select (select count(*)::int from pg_policies where tablename in ('st_certificates', 'st_certificate_counters')) as policies,
              (select count(*)::int from pg_trigger where tgname in ('st_submissions_decided', 'st_submissions_files_gone')) as triggers,
              (select count(*)::int from pg_constraint where conname in ('st_batches_zoom_meeting_id_check', 'st_batches_join_url_check',
                 'st_missions_attendance_source_check', 'st_members_source_check', 'company_entitlements_key_check')) as checks`,
    )
    expect(once).toEqual({ policies: 1, triggers: 2, checks: 5 })
    await db.exec(`update st_batches set zoom_meeting_id = '81234567890', join_url = 'https://zoom.us/j/81234567890' where id = '${O7}'`)
  })
})

describe('0344: st_code, and a batch made after the release', () => {
  it('makes a code of the length asked for, 26 at most', async () => {
    const r = await one<Record<string, string>>(
      `select st_code(8) as a, st_code(10) as b, st_code(26) as c, st_code(40) as d, st_code(1) as e, st_code(0) as f, st_code(null) as g`,
    )
    expect([r.a, r.b, r.c, r.d, r.e, r.f, r.g].map((c) => c!.length)).toEqual([8, 10, 26, 26, 1, 1, 1])
  })

  it('uses only letters and digits that cannot be misread, and never the same code twice', async () => {
    const codes = (await rows<{ c: string; d: string }>(`select st_code(8) as c, st_code(26) as d from generate_series(1, 300)`))
    for (const r of codes) {
      expect(r.c).toMatch(CODE)
      expect(r.d).toMatch(CODE)
      expect(r.c).not.toMatch(/[01OIL]/)
    }
    expect(new Set(codes.map((r) => r.c)).size).toBe(300)
    expect(new Set(codes.map((r) => r.d)).size).toBe(300)
    // Every letter of the alphabet turns up, and it is the one the API checks a typed code against.
    const seen = new Set(codes.flatMap((r) => [...r.d]))
    expect([...seen].sort().join('')).toBe([...CERT_CODE_ALPHABET].sort().join(''))
    expect(normalCertCode(codes[0]!.d.slice(0, 10).toLowerCase())).toBe(codes[0]!.d.slice(0, 10))
  })

  it('is for the studio and the server, not for the browser key', async () => {
    expect((await as<{ c: string }>('authenticated', UA, `select st_code(8) as c`))[0]!.c).toHaveLength(8)
    expect((await as<{ c: string }>('service_role', null, `select st_code(8) as c`))[0]!.c).toHaveLength(8)
    await expect(as('anon', null, `select st_code(8)`)).rejects.toThrow(/permission denied/)
  })

  it('gives a new batch its link and key the moment an admin makes it', async () => {
    const made = await as<{ id: string; join_code: string; ingest_key: string; bare_join: boolean; ingest_count: number; certificate: unknown }>(
      'authenticated',
      UA,
      `insert into st_batches (company_id, program_id, name) values ('${A}', '${PA}', 'Made by Asha')
       returning id, join_code, ingest_key, bare_join, ingest_count, certificate`,
    )
    expect(made[0]).toMatchObject({ bare_join: false, ingest_count: 0, certificate: {} })
    expect(made[0]!.join_code).toMatch(/^[A-HJKMNP-Z2-9]{8}$/)
    expect(made[0]!.ingest_key).toMatch(/^[0-9a-f]{32}$/)
    // "New link": the admin's own request can draw a new code.
    const fresh = await as<{ join_code: string }>(
      'authenticated',
      UA,
      `update st_batches set join_code = st_code(8) where id = $1 returning join_code`,
      [made[0]!.id],
    )
    expect(fresh[0]!.join_code).not.toBe(made[0]!.join_code)
    // Two batches never share a link or a key.
    const other = await one<{ join_code: string; ingest_key: string }>(`select join_code, ingest_key from st_batches where id = '${O7}'`)
    await expect(db.query(`update st_batches set join_code = $1 where id = $2`, [other.join_code, made[0]!.id])).rejects.toThrow(/st_batches_join_code_key/)
    await expect(db.query(`update st_batches set ingest_key = $1 where id = $2`, [other.ingest_key, made[0]!.id])).rejects.toThrow(/st_batches_ingest_key_key/)
    await db.query(`delete from st_batches where id = $1`, [made[0]!.id])
  })

  it('takes a Zoom meeting ID of 9 to 12 digits and a link of 500 letters at most', async () => {
    await expect(db.exec(`update st_batches set zoom_meeting_id = '812 3456 7890' where id = '${O8}'`)).rejects.toThrow(/st_batches_zoom_meeting_id_check/)
    await expect(db.exec(`update st_batches set zoom_meeting_id = '12345678' where id = '${O8}'`)).rejects.toThrow(/st_batches_zoom_meeting_id_check/)
    await expect(db.query(`update st_batches set join_url = $1 where id = '${O8}'`, [`https://zoom.us/j/${'9'.repeat(490)}`])).rejects.toThrow(
      /st_batches_join_url_check/,
    )
    await db.exec(`update st_batches set zoom_meeting_id = '812345678' where id = '${O8}'`)
    await db.exec(`update st_batches set zoom_meeting_id = null where id = '${O8}'`)
  })
})

describe('0344: the day a send is decided is kept on the row', () => {
  const decided = async (sid: string) =>
    (await one<{ d: string | null }>(`select case when decided_at is null then null when decided_at > now() - interval '1 hour' then 'now' else 'earlier' end as d from st_submissions where id = $1`, [sid])).d
  const set = (sid: string, sets: string) => db.exec(`update st_submissions set ${sets} where id = '${sid}'`)
  const backdate = (sid: string) => set(sid, `decided_at = now() - interval '3 days'`)
  let assignment: string
  beforeAll(async () => {
    assignment = (await one<{ id: string }>(`select id from st_assignments where mission_id = '${M81}'`)).id
  })

  it('follows a send through every status', async () => {
    const s = await send(assignment, { status: 'submitted' })
    expect(await decided(s.id)).toBeNull()
    await set(s.id, `status = 'ai_checking'`)
    expect(await decided(s.id)).toBeNull()
    await set(s.id, `status = 'needs_review'`)
    expect(await decided(s.id)).toBeNull()

    await set(s.id, `status = 'passed', ai_checked_at = now()`)
    expect(await decided(s.id)).toBe('now')
    // A mentor confirming what the AI passed, or a score on its own, does not start the days again.
    await backdate(s.id)
    await set(s.id, `status = 'passed', reviewed_by = '${UA}', reviewed_at = now()`)
    expect(await decided(s.id)).toBe('earlier')
    await set(s.id, `ai_score = 9`)
    expect(await decided(s.id)).toBe('earlier')

    // Sent back: a new decision, a new day.
    await set(s.id, `status = 'needs_redo', review_note = 'Photo 3 is dark'`)
    expect(await decided(s.id)).toBe('now')
    await backdate(s.id)
    await set(s.id, `status = 'needs_redo', review_note = 'Photo 3 is too dark'`)
    expect(await decided(s.id)).toBe('earlier')

    // The student sends again: undecided once more, whatever the write says.
    await set(s.id, `status = 'submitted', decided_at = now()`)
    expect(await decided(s.id)).toBeNull()
    await set(s.id, `status = 'needs_redo'`)
    expect(await decided(s.id)).toBe('now')
    await backdate(s.id)
    await set(s.id, `status = 'passed'`)
    expect(await decided(s.id)).toBe('now')
    // Emptied by hand, it comes back with the next write of the status.
    await set(s.id, `decided_at = null`)
    expect(await decided(s.id)).toBeNull()
    await set(s.id, `status = 'passed'`)
    expect(await decided(s.id)).toBe('now')
  })

  it('stamps a send that arrives already decided, and nothing that is still waiting', async () => {
    const m1 = await member(O8)
    const m2 = await member(O8)
    await db.query(
      `insert into st_submissions (company_id, assignment_id, member_id, status, decided_at) values
         ($1, $2, $3, 'passed', '2020-01-01'), ($1, $2, $4, 'needs_review', '2020-01-01')`,
      [A, assignment, m1.id, m2.id],
    )
    const r = await rows<{ member_id: string; d: string | null }>(
      `select member_id, case when decided_at is null then null when decided_at > now() - interval '1 hour' then 'now' else 'earlier' end as d
         from st_submissions where member_id in ($1, $2)`,
      [m1.id, m2.id],
    )
    expect(Object.fromEntries(r.map((x) => [x.member_id, x.d]))).toEqual({ [m1.id]: 'now', [m2.id]: null })
  })

  it('clears it when the API writes a new version over a send that was sent back', async () => {
    const s = await send(assignment, { status: 'needs_redo', decided: 3 })
    const [f] = await addFiles(A, 1)
    await db.query(
      `insert into st_submissions (company_id, assignment_id, member_id, files, status)
         select company_id, assignment_id, member_id, $2::uuid[], 'ai_checking' from st_submissions where id = $1
       on conflict (assignment_id, member_id) do update
         set files = excluded.files, status = excluded.status, submitted_at = now(), attempts = st_submissions.attempts + 1`,
      [s.id, list([f!])],
    )
    expect(await decided(s.id)).toBeNull()
    expect((await one<{ attempts: number }>(`select attempts from st_submissions where id = $1`, [s.id])).attempts).toBe(2)
    // The old version's file went with it; the new one is there.
    expect(await filesLeft(s.files)).toBe(0)
    expect(await filesLeft([f!])).toBe(1)
  })
})

describe('0344: a send takes its files with it', () => {
  it('removes them when the mission is removed, and nobody else’s', async () => {
    const m = await one<{ id: string }>(
      `insert into st_missions (company_id, batch_id, number, title, live_at) values ('${A}', '${O8}', 30, 'To remove', now() - interval '1 day') returning id`,
    )
    const a = (await one<{ id: string }>(`select id from st_assignments where mission_id = $1`, [m.id])).id
    const other = (await one<{ id: string }>(`select id from st_assignments where mission_id = '${M82}'`)).id
    const s1 = await send(a, { files: 3 })
    const s2 = await send(a, { status: 'needs_review', files: 2 })
    const keep = await send(other, { files: 2 })
    await db.query(`delete from st_missions where id = $1`, [m.id])
    expect((await one<{ n: number }>(`select count(*)::int as n from st_submissions where id in ($1, $2)`, [s1.id, s2.id])).n).toBe(0)
    expect(await filesLeft([...s1.files, ...s2.files])).toBe(0)
    expect(await filesLeft(keep.files)).toBe(2)
  })

  it('removes them when the assignment is removed', async () => {
    const k = await batchWith(A, PA, 'Monthly only', '{}')
    const s = await send(k.assignment, { files: 4 })
    await db.query(`delete from st_assignments where id = $1`, [k.assignment])
    expect(await filesLeft(s.files)).toBe(0)
    await db.query(`delete from st_batches where id = $1`, [k.id])
  })

  it('removes them for staff who could not delete a file themselves', async () => {
    const m = await one<{ id: string }>(
      `insert into st_missions (company_id, batch_id, number, title, live_at) values ('${A}', '${O8}', 31, 'Removed by Esha', now() - interval '1 day') returning id`,
    )
    const a = (await one<{ id: string }>(`select id from st_assignments where mission_id = $1`, [m.id])).id
    const s = await send(a, { files: 2 })
    // An employee is not the uploader and not a manager: files_delete (0183) leaves the rows.
    expect(await as('authenticated', UE, `delete from files where id = any ($1::uuid[]) returning id`, [list(s.files)])).toHaveLength(0)
    expect(await filesLeft(s.files)).toBe(2)
    expect(await as('authenticated', UE, `delete from st_missions where id = $1 returning id`, [m.id])).toHaveLength(1)
    expect(await filesLeft(s.files)).toBe(0)
  })

  it('removes only what a new version dropped', async () => {
    const a = (await one<{ id: string }>(`select id from st_assignments where mission_id = '${M82}'`)).id
    const s = await send(a, { status: 'needs_redo', files: 2 })
    const [added] = await addFiles(A, 1)
    await db.query(`update st_submissions set files = $2::uuid[], status = 'submitted' where id = $1`, [s.id, list([s.files[1]!, added!])])
    expect(await filesLeft([s.files[0]!])).toBe(0)
    expect(await filesLeft([s.files[1]!, added!])).toBe(2)
    // A write that does not touch the files leaves them.
    await db.query(`update st_submissions set status = 'passed', ai_score = 7 where id = $1`, [s.id])
    expect(await filesLeft([s.files[1]!, added!])).toBe(2)
  })

  it('goes with a student who is deleted, and never takes another studio’s file', async () => {
    const a = (await one<{ id: string }>(`select id from st_assignments where mission_id = '${M82}'`)).id
    const theirs = await addFiles(B, 1)
    const s = await send(a, { files: 1 })
    // A send of studio A that (wrongly) lists a file of studio B.
    await db.query(`update st_submissions set files = $2::uuid[] where id = $1`, [s.id, list([...s.files, ...theirs])])
    await db.query(`delete from st_members where id = $1`, [s.member])
    expect(await filesLeft(s.files)).toBe(0)
    expect(await filesLeft(theirs)).toBe(1)
  })
})

describe('0344: st_purge_files removes a send’s files N days after it passes', () => {
  let k7: { id: string; assignment: string }
  let k3: { id: string; assignment: string }
  let k0: { id: string; assignment: string }
  let k60: { id: string; assignment: string }
  let kb: { id: string; assignment: string }

  beforeAll(async () => {
    // The counts below are this block's own sends.
    await db.exec(`delete from st_submissions`)
    k7 = await batchWith(A, PA, 'Keeps 7', '{}')
    k3 = await batchWith(A, PA, 'Keeps 3', '{"keep_files_days": 3}')
    k0 = await batchWith(A, PA, 'Keeps for ever', '{"keep_files_days": 0}')
    k60 = await batchWith(A, PA, 'Keeps 60', '{"keep_files_days": 60}')
    kb = await batchWith(B, PB, 'B keeps 7', '{}')
  })

  it('reads the days from the batch: 7 when missing or not a number, 0 to 365', async () => {
    const days = async (settings: string) => (await one<{ d: number }>(`select st_keep_files_days($1::jsonb) as d`, [settings])).d
    const cases: [string, number][] = [
      ['{}', 7],
      ['{"keep_files_days": 0}', 0],
      ['{"keep_files_days": 3}', 3],
      ['{"keep_files_days": 14}', 14],
      ['{"keep_files_days": 2.5}', 3],
      ['{"keep_files_days": 2.4}', 2],
      ['{"keep_files_days": 1000}', 365],
      ['{"keep_files_days": 1000000000}', 365],
      ['{"keep_files_days": -5}', 0],
      ['{"keep_files_days": "abc"}', 7],
      ['{"keep_files_days": null}', 7],
      ['{"keep_files_days": true}', 7],
      ['{"keep_files_days": [3]}', 7],
      ['{"keep_files_days": {"days": 3}}', 7],
      ['[]', 7],
      ['"7 days"', 7],
      ['null', 7],
    ]
    for (const [settings, want] of cases) {
      expect([settings, await days(settings)]).toEqual([settings, want])
      // The screens say the same number: they read it through successSettings.
      expect([settings, successSettings(JSON.parse(settings)).keep_files_days]).toEqual([settings, want])
    }
    expect((await one<{ d: number }>(`select st_keep_files_days(null) as d`)).d).toBe(7)
  })

  // DEFECT in 0344: st_keep_files_days casts to int before it clamps, so a
  // number past 2,147,483,647 raises "integer out of range" -- and because
  // st_purge_files asks it about every send that has files, one such batch
  // stops the removal for every studio. Fix (clamp first, then cast):
  //   then least(365, greatest(0, round((p_settings ->> 'keep_files_days')::numeric)))::int
  it('DEFECT in 0344: a number too large to be days is 365, not an error that stops every studio’s removal', async () => {
    expect(successSettings({ keep_files_days: 3000000000 }).keep_files_days).toBe(365)
    const big = await batchWith(A, PA, 'Typed by hand', '{"keep_files_days": 3000000000}')
    try {
      const ours = await send(big.assignment, { decided: 400, submitted: 401 })
      const theirs = await send(kb.assignment, { decided: 8, submitted: 9 })
      // Today this call raises, and studio B's photos stay with it.
      expect(await purge()).toEqual({ sends: 2, files: 2, bytes: 2000 })
      expect(await filesLeft([...ours.files, ...theirs.files])).toBe(0)
      expect((await one<{ d: number }>(`select st_keep_files_days('{"keep_files_days": 1e30}'::jsonb) as d`)).d).toBe(365)
    } finally {
      await db.query(`delete from st_batches where id = $1`, [big.id])
      await db.query(`delete from st_submissions where assignment_id = $1`, [kb.assignment])
    }
  })

  it('7 days by default: passed 8 days ago goes, 6 days ago stays', async () => {
    const d8 = await send(k7.assignment, { files: 3, size: 1000, decided: 8, submitted: 9 })
    const d6 = await send(k7.assignment, { files: 2, size: 5000, decided: 6, submitted: 9 })
    const justOver = await send(k7.assignment, { files: 1, size: 700, decided: 7 + 2 / 24, submitted: 9 })
    const justUnder = await send(k7.assignment, { files: 1, size: 900, decided: 7 - 2 / 24, submitted: 9 })
    const linkOnly = await send(k7.assignment, { files: 0, decided: 8, submitted: 9 })

    expect(await purge()).toEqual({ sends: 2, files: 4, bytes: 3700 })

    // The photos are really gone; the send, its result and what it held stay.
    expect(await filesLeft([...d8.files, ...justOver.files])).toBe(0)
    expect(await sendState(d8.id)).toEqual({ n: 0, removed: 3, gone: true, meta: 3, status: 'passed', ai_score: 8, decided: true })
    expect(await sendState(justOver.id)).toMatchObject({ n: 0, removed: 1, gone: true, meta: 1 })
    expect(await filesLeft([...d6.files, ...justUnder.files])).toBe(3)
    expect(await sendState(d6.id)).toEqual({ n: 2, removed: 0, gone: false, meta: 2, status: 'passed', ai_score: 8, decided: true })
    // A send with a link only has nothing to remove, and is not marked.
    expect(await sendState(linkOnly.id)).toMatchObject({ n: 0, removed: 0, gone: false })
    // The day it passed did not move, and a second tick finds nothing.
    expect((await one<{ ok: boolean }>(`select decided_at < now() - interval '7 days' as ok from st_submissions where id = $1`, [d8.id])).ok).toBe(true)
    expect(await purge()).toEqual({ sends: 0, files: 0, bytes: 0 })
  })

  it('work still waiting keeps its files, 30 days at most', async () => {
    const wait29 = await send(k7.assignment, { status: 'needs_review', submitted: 29 })
    const wait31 = await send(k7.assignment, { status: 'needs_review', submitted: 31 })
    const checking29 = await send(k7.assignment, { status: 'ai_checking', submitted: 29 })
    const sent31 = await send(k7.assignment, { status: 'submitted', submitted: 31 })
    // Sent back 8 days ago: the student's 30 days run from the coach's note, not from the send.
    const redo8 = await send(k7.assignment, { status: 'needs_redo', decided: 8, submitted: 40 })
    const redo31 = await send(k7.assignment, { status: 'needs_redo', decided: 31, submitted: 40 })

    expect(await purge()).toEqual({ sends: 3, files: 3, bytes: 3000 })
    for (const s of [wait31, sent31, redo31]) expect([s.id, await filesLeft(s.files)]).toEqual([s.id, 0])
    for (const s of [wait29, checking29, redo8]) expect([s.id, await filesLeft(s.files)]).toEqual([s.id, 1])
    // Still waiting, still its status: only the photos went.
    expect(await sendState(wait31.id)).toMatchObject({ status: 'needs_review', removed: 1, gone: true, meta: 1, decided: false })
    expect(await sendState(redo31.id)).toMatchObject({ status: 'needs_redo', removed: 1, gone: true, decided: true })
    await db.query(`delete from st_submissions where id = any ($1::uuid[])`, [list([wait29.id, checking29.id, redo8.id])])
  })

  it('a batch set to 3 days: passed 4 days ago goes, 2 days ago stays, waiting work still has its 30', async () => {
    const d4 = await send(k3.assignment, { decided: 4, submitted: 5 })
    const d2 = await send(k3.assignment, { decided: 2, submitted: 5 })
    const wait29 = await send(k3.assignment, { status: 'needs_review', submitted: 29 })
    const wait31 = await send(k3.assignment, { status: 'needs_review', submitted: 31 })
    expect(await purge()).toEqual({ sends: 2, files: 2, bytes: 2000 })
    expect(await filesLeft([...d4.files, ...wait31.files])).toBe(0)
    expect(await filesLeft([...d2.files, ...wait29.files])).toBe(2)
    await db.query(`delete from st_submissions where id = any ($1::uuid[])`, [list([d2.id, wait29.id])])
  })

  it('a batch set to 0 keeps everything', async () => {
    const old = await send(k0.assignment, { files: 2, decided: 400, submitted: 401 })
    const waiting = await send(k0.assignment, { status: 'needs_review', submitted: 400 })
    expect(await purge()).toEqual({ sends: 0, files: 0, bytes: 0 })
    expect(await filesLeft([...old.files, ...waiting.files])).toBe(3)
    expect(await sendState(old.id)).toMatchObject({ n: 2, removed: 0, gone: false })
    await db.query(`delete from st_submissions where id = any ($1::uuid[])`, [list([old.id, waiting.id])])
  })

  it('a batch set to 60 days keeps waiting work 60 days too', async () => {
    const d45 = await send(k60.assignment, { decided: 45, submitted: 50 })
    const d61 = await send(k60.assignment, { decided: 61, submitted: 70 })
    const wait31 = await send(k60.assignment, { status: 'needs_review', submitted: 31 })
    const wait61 = await send(k60.assignment, { status: 'needs_review', submitted: 61 })
    expect(await purge()).toEqual({ sends: 2, files: 2, bytes: 2000 })
    expect(await filesLeft([...d61.files, ...wait61.files])).toBe(0)
    expect(await filesLeft([...d45.files, ...wait31.files])).toBe(2)
    await db.query(`delete from st_submissions where id = any ($1::uuid[])`, [list([d45.id, wait31.id])])
  })

  it('a batch whose number is not a number keeps 7 days', async () => {
    const odd = await batchWith(A, PA, 'Odd settings', '{"keep_files_days": "soon"}')
    const d8 = await send(odd.assignment, { decided: 8, submitted: 9 })
    const d6 = await send(odd.assignment, { decided: 6, submitted: 9 })
    expect(await purge()).toEqual({ sends: 1, files: 1, bytes: 1000 })
    expect(await filesLeft(d8.files)).toBe(0)
    expect(await filesLeft(d6.files)).toBe(1)
    await db.query(`delete from st_batches where id = $1`, [odd.id])
  })

  it('takes the oldest sends first and stops at the limit; the next tick takes the rest', async () => {
    const due: Send[] = []
    for (const submitted of [20, 24, 22, 28, 26]) due.push(await send(k7.assignment, { files: 2, size: 100, decided: 10, submitted }))
    const gone = async () => {
      const out: number[] = []
      for (const s of due) out.push(await filesLeft(s.files))
      return out
    }
    expect(await purge(2)).toEqual({ sends: 2, files: 4, bytes: 400 })
    // Sent 28 and 26 days ago went; the others wait.
    expect(await gone()).toEqual([2, 2, 2, 0, 0])
    // No limit worth the name still moves one send.
    expect(await purge(0)).toEqual({ sends: 1, files: 2, bytes: 200 })
    expect(await gone()).toEqual([2, 0, 2, 0, 0])
    // No number at all: the usual 200.
    expect(await purge(null)).toEqual({ sends: 2, files: 4, bytes: 400 })
    expect(await gone()).toEqual([0, 0, 0, 0, 0])
    expect(await purge(2)).toEqual({ sends: 0, files: 0, bytes: 0 })
  })

  it('works across studios in one call, and counts a send whose files were already missing', async () => {
    const theirs = await send(kb.assignment, { files: 2, size: 250, decided: 8, submitted: 9 })
    const ours = await send(k7.assignment, { files: 2, size: 400, decided: 8, submitted: 10 })
    await db.query(`delete from files where id = $1`, [ours.files[0]])
    expect(await purge()).toEqual({ sends: 2, files: 3, bytes: 900 })
    expect(await filesLeft([...theirs.files, ...ours.files])).toBe(0)
    // What the screen says is what was sent, not what happened to be left.
    expect(await sendState(ours.id)).toMatchObject({ n: 0, removed: 2, gone: true, meta: 2 })
  })

  it('still removes on time a send the API of the day before wrote, and keeps its count', async () => {
    // While the migration goes in the old API is still serving: its sends carry no note of what was sent.
    const m = await member(k7.id)
    const f = await addFiles(A, 2, 600)
    const s = await one<{ id: string }>(
      `insert into st_submissions (company_id, assignment_id, member_id, files, status, submitted_at)
       values ($1, $2, $3, $4::uuid[], 'passed', now() - interval '9 days') returning id`,
      [A, k7.assignment, m.id, list(f)],
    )
    await db.query(`update st_submissions set decided_at = now() - interval '8 days' where id = $1`, [s.id])
    expect(await purge()).toEqual({ sends: 1, files: 2, bytes: 1200 })
    expect(await filesLeft(f)).toBe(0)
    expect(await sendState(s.id)).toMatchObject({ n: 0, removed: 2, gone: true, status: 'passed' })
  })

  it('belongs to the server', async () => {
    await expect(as('authenticated', UA, `select * from st_purge_files(10)`)).rejects.toThrow(/permission denied/)
    await expect(as('anon', null, `select * from st_purge_files(10)`)).rejects.toThrow(/permission denied/)
    const due = await send(k7.assignment, { files: 1, decided: 8, submitted: 9 })
    expect(await as<Purged>('service_role', null, `select sends, files, bytes::int as bytes from st_purge_files(10)`)).toEqual([
      { sends: 1, files: 1, bytes: 1000 },
    ])
    expect(await filesLeft(due.files)).toBe(0)
  })
})

type Cert = {
  id: string
  company_id: string
  batch_id: string
  member_id: string
  number: string
  code: string
  name: string
  program_name: string
  batch_name: string
  issued_by: string | null
  name_fixes: number
  name_before: string | null
  revoked_at: string | null
  revoke_reason: string | null
}
const issue = async (m: string, name: string | null = null, by: string | null = null) =>
  (await one<{ c: Cert | null }>(`select to_jsonb(st_issue_certificate($1, $2, $3)) as c`, [m, name, by])).c
const counter = async (company: string) =>
  (await rows<{ last: number }>(`select last from st_certificate_counters where company_id = $1`, [company]))[0]?.last ?? 0
const certCount = async (m: string) =>
  (await one<{ n: number }>(`select count(*)::int as n from st_certificates where member_id = $1`, [m])).n

describe('0344: st_issue_certificate gives a certificate once', () => {
  let riya: { id: string; phone: string }
  let first: Cert

  it('prints the studio’s next number from the program’s initials, a code, and the names as they are that day', async () => {
    riya = await member(O7, { name: 'Riya Shah' })
    first = (await issue(riya.id, '  riya    shah  '))!
    expect(first).toMatchObject({
      company_id: A,
      batch_id: O7,
      member_id: riya.id,
      number: 'WPM-0001',
      name: 'riya shah',
      program_name: 'Wedding Photography Mastery',
      batch_name: 'Batch 7',
      issued_by: null,
      name_fixes: 0,
      name_before: null,
      revoked_at: null,
    })
    expect(first.code).toMatch(/^[A-HJKMNP-Z2-9]{10}$/)
    expect(normalCertCode(first.code)).toBe(first.code)
    expect(first.number).toBe(certificateNumber('Wedding Photography Mastery', 1))
    expect(await counter(A)).toBe(1)
  })

  it('gives the same one back when asked twice, whatever the second call says', async () => {
    const again = await issue(riya.id, 'Somebody Else', UA)
    expect(again).toEqual(first)
    expect(await issue(riya.id)).toEqual(first)
    expect(await certCount(riya.id)).toBe(1)
    expect(await counter(A)).toBe(1)
    // The table itself holds one a student.
    await expect(
      db.query(
        `insert into st_certificates (company_id, batch_id, member_id, number, code, name, program_name, batch_name)
         values ($1, $2, $3, 'WPM-0999', 'ABCDEFGH23', 'Riya Shah', 'x', 'y')`,
        [A, O7, riya.id],
      ),
    ).rejects.toThrow(/st_certificates_member_key/)
  })

  it('counts one run of numbers a studio, whatever the program, and each studio from 1', async () => {
    const second = await member(O7, { name: 'Anita Desai' })
    expect((await issue(second.id, null, UA))!).toMatchObject({ number: 'WPM-0002', name: 'Anita Desai', issued_by: UA })

    const numberFor = async (company: string, program: string, seqWanted: number) => {
      const p = await one<{ id: string }>(`insert into st_programs (company_id, name) values ($1, $2) returning id`, [company, program])
      const b = await one<{ id: string }>(`insert into st_batches (company_id, program_id, name) values ($1, $2, 'Batch 1') returning id`, [company, p.id])
      const c = (await issue((await member(b.id)).id))!
      // The number on the sample the designer shows is built the same way.
      expect(c.number).toBe(certificateNumber(program, seqWanted))
      return c.number
    }
    expect(await numberFor(A, 'album design', 3)).toBe('AD-0003')
    expect(await numberFor(A, 'The 5-day photo bootcamp for beginners', 4)).toBe('T5DP-0004')
    expect(await numberFor(A, 'फोटोग्राफी की कक्षा', 5)).toBe('C-0005')
    expect(await numberFor(A, '  ... ', 6)).toBe('C-0006')
    expect(await counter(A)).toBe(6)

    const theirs = (await issue((await member(OB)).id))!
    expect(theirs).toMatchObject({ number: 'OC-0001', company_id: B, program_name: 'Other course', batch_name: 'B batch' })
    expect(await counter(B)).toBe(1)
    expect(await counter(C)).toBe(0)

    // Past 9999 the number simply grows.
    await db.exec(`update st_certificate_counters set last = 9999 where company_id = '${A}'`)
    expect((await issue((await member(O7)).id))!.number).toBe('WPM-10000')
    expect(certificateNumber('Wedding Photography Mastery', 10000)).toBe('WPM-10000')
  })

  it('prints the name given, tidied; with none, the student’s own; 120 letters at most', async () => {
    const m = await member(O7, { name: 'Meera Nair' })
    expect((await issue(m.id, '   '))!.name).toBe('Meera Nair')
    const n = await member(O7, { name: 'Kavya Iyer' })
    expect((await issue(n.id, null))!.name).toBe('Kavya Iyer')
    const t = await member(O7, { name: 'Anita Desai' })
    expect((await issue(t.id, 'Anita \t\n  Desai'))!.name).toBe('Anita Desai')
    const long = await member(O7, { name: 'Long Name' })
    expect((await issue(long.id, 'Ab '.repeat(60)))!.name).toHaveLength(120)
  })

  // DEFECT in 0344: st_issue_certificate trims the name before it folds the
  // white space, and trim() takes spaces only. A name that starts or ends
  // with a tab or a new line (pasted from a sheet cell) is printed with a
  // stray space. Fix (fold first, then trim), in the declaration of v_name:
  //   v_name text := nullif(trim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), '');
  it('DEFECT in 0344: a name given with a tab or a new line at its ends is printed without a stray space', async () => {
    const m = await member(O7, { name: 'Sheet Paste' })
    expect((await issue(m.id, '\tDivya Menon\n'))!.name).toBe('Divya Menon')
  })

  // DEFECT in 0344: only p_name is tidied. With no name passed, the student's
  // stored name goes on the certificate as it was typed, double spaces and
  // all. Fix, in the insert into st_certificates:
  //   left(coalesce(v_name, trim(regexp_replace(m.name, '\s+', ' ', 'g'))), 120)
  it('DEFECT in 0344: the student’s own name is tidied too when no name is given', async () => {
    const m = await member(O7, { name: '  Sana   Khan ' })
    expect((await issue(m.id))!.name).toBe('Sana Khan')
  })

  it('gives nothing to a removed student or a stranger, and uses no number for them', async () => {
    const before = await counter(A)
    const gone = await member(O7, { name: 'Removed Rohan' })
    await db.query(`update st_members set archived_at = now() where id = $1`, [gone.id])
    expect(await issue(gone.id, 'Removed Rohan', UA)).toBeNull()
    expect(await certCount(gone.id)).toBe(0)
    expect(await issue(id('999'), 'Nobody')).toBeNull()
    expect(await counter(A)).toBe(before)
    // Removed after graduating: the certificate they hold is still theirs.
    await db.query(`update st_members set archived_at = now() where id = $1`, [riya.id])
    expect(await issue(riya.id)).toEqual(first)
    await db.query(`update st_members set archived_at = null where id = $1`, [riya.id])
  })

  it('makes none under the name a list wrote for a student who has none, and uses no number for it', async () => {
    const before = await counter(A)
    // "Student 2210": a sheet row or a push with only a number. Nothing to print, whoever asks.
    const m = await member(O7, { name: placeholderName('9876512210') })
    expect(await issue(m.id)).toBeNull()
    expect(await issue(m.id, null, UA)).toBeNull()
    // The stand-in is not a name to ask for either, in any spelling of it.
    for (const asked of ['Student 2210', ' student ', 'STUDENT 0007']) expect(await issue(m.id, asked, UA), asked).toBeNull()
    const old = await member(O7, { name: 'Student' })
    expect(await issue(old.id)).toBeNull()
    expect(await certCount(m.id)).toBe(0)
    expect(await counter(A)).toBe(before)
    // With a name typed for it, or once the student has one, it is made as any other.
    expect((await issue(m.id, 'Neha Rao', UA))!).toMatchObject({ name: 'Neha Rao', issued_by: UA })
    await db.query(`update st_members set name = 'Om Puri' where id = $1`, [old.id])
    expect((await issue(old.id))!.name).toBe('Om Puri')
    // A person whose name only starts like the stand-in is a person.
    const kumar = await member(O7, { name: 'Student Kumar' })
    expect((await issue(kumar.id))!.name).toBe('Student Kumar')
    expect(await counter(A)).toBe(before + 3)
  })

  it('never gives back one an admin took back', async () => {
    const before = await counter(A)
    await db.query(`update st_certificates set revoked_at = now(), revoked_by = $2, revoke_reason = 'Refunded' where id = $1`, [first.id, UA])
    const again = (await issue(riya.id, 'Riya Shah', UA))!
    expect(again).toMatchObject({ id: first.id, number: 'WPM-0001', code: first.code, name: first.name, revoke_reason: 'Refunded', issued_by: null })
    expect(again.revoked_at).not.toBeNull()
    expect(await certCount(riya.id)).toBe(1)
    expect(await counter(A)).toBe(before)
  })

  it('is made by the server alone', async () => {
    const m = await member(O7, { name: 'Server Only' })
    await expect(as('authenticated', UA, `select st_issue_certificate($1)`, [m.id])).rejects.toThrow(/permission denied/)
    await expect(as('anon', null, `select st_issue_certificate($1)`, [m.id])).rejects.toThrow(/permission denied/)
    expect(await certCount(m.id)).toBe(0)
    const made = await as<{ c: Cert }>('service_role', null, `select to_jsonb(st_issue_certificate($1, 'Server Only', null)) as c`, [m.id])
    expect(made[0]!.c).toMatchObject({ member_id: m.id, name: 'Server Only' })
  })
})

describe('0344: a studio sees and changes only its own certificates', () => {
  let mine: Cert
  let theirs: Cert
  beforeAll(async () => {
    mine = (await issue((await member(O7, { name: 'Tara Menon' })).id))!
    theirs = (await issue((await member(OB, { name: 'Their Graduate' })).id))!
  })

  it('reads its own, never another studio’s, and nothing without signing in', async () => {
    const a = await as<{ company_id: string }>('authenticated', UA, `select distinct company_id from st_certificates`)
    expect(a).toEqual([{ company_id: A }])
    const b = await as<{ id: string }>('authenticated', UB, `select id from st_certificates where id in ($1, $2)`, [mine.id, theirs.id])
    expect(b).toEqual([{ id: theirs.id }])
    await expect(as('anon', null, `select * from st_certificates`)).rejects.toThrow(/permission denied/)
  })

  it('corrects a name, takes one back with a reason and gives it back', async () => {
    const fixed = await as<{ name: string }>('authenticated', UA, `update st_certificates set name = 'Tara Menon Nair' where id = $1 returning name`, [mine.id])
    expect(fixed).toEqual([{ name: 'Tara Menon Nair' }])
    const back = await as<{ r: boolean }>(
      'authenticated',
      UA,
      `update st_certificates set revoked_at = now(), revoked_by = '${UA}', revoke_reason = 'Asked for a refund' where id = $1 returning revoked_at is not null as r`,
      [mine.id],
    )
    expect(back).toEqual([{ r: true }])
    await expect(
      as('authenticated', UA, `update st_certificates set revoke_reason = $2 where id = $1`, [mine.id, 'x'.repeat(301)]),
    ).rejects.toThrow(/revoke_reason/)
    await expect(as('authenticated', UA, `update st_certificates set name = '   ' where id = $1`, [mine.id])).rejects.toThrow(/name_check/)
    const given = await as<{ r: boolean }>(
      'authenticated',
      UA,
      `update st_certificates set revoked_at = null, revoked_by = null, revoke_reason = null where id = $1 returning revoked_at is null as r`,
      [mine.id],
    )
    expect(given).toEqual([{ r: true }])
  })

  it('cannot touch another studio’s, move its own away, make one or delete one', async () => {
    expect(await as('authenticated', UA, `update st_certificates set name = 'Hacked' where id = $1 returning id`, [theirs.id])).toHaveLength(0)
    expect((await one<{ name: string }>(`select name from st_certificates where id = $1`, [theirs.id])).name).toBe('Their Graduate')
    await expect(as('authenticated', UA, `update st_certificates set company_id = '${B}' where id = $1`, [mine.id])).rejects.toThrow(
      /row-level security/,
    )
    // Nor hang it on a batch the student is not in.
    await expect(as('authenticated', UA, `update st_certificates set batch_id = '${O8}' where id = $1`, [mine.id])).rejects.toThrow(
      /row-level security/,
    )
    const m = await member(O7, { name: 'No Shortcut' })
    await expect(
      as(
        'authenticated',
        UA,
        `insert into st_certificates (company_id, batch_id, member_id, number, code, name, program_name, batch_name)
         values ('${A}', '${O7}', $1, 'WPM-7777', 'HJKMNPQR23', 'No Shortcut', 'x', 'y')`,
        [m.id],
      ),
    ).rejects.toThrow(/permission denied/)
    await expect(as('authenticated', UA, `delete from st_certificates where id = $1`, [mine.id])).rejects.toThrow(/permission denied/)
  })

  it('keeps the count of numbers to the server', async () => {
    await expect(as('authenticated', UA, `select * from st_certificate_counters`)).rejects.toThrow(/permission denied/)
    await expect(as('authenticated', UA, `update st_certificate_counters set last = 0`)).rejects.toThrow(/permission denied/)
    await expect(
      as('authenticated', UA, `insert into st_certificate_counters (company_id, last) values ('${A}', 5)`),
    ).rejects.toThrow(/permission denied/)
    await expect(as('anon', null, `select * from st_certificate_counters`)).rejects.toThrow(/permission denied/)
  })

  it('keeps the code to letters a person can type, and a number once a studio', async () => {
    await expect(db.query(`update st_certificates set code = 'abcdefgh23' where id = $1`, [mine.id])).rejects.toThrow(/code_check/)
    await expect(db.query(`update st_certificates set code = $2 where id = $1`, [mine.id, theirs.code])).rejects.toThrow(/st_certificates_code_key/)
    const other = await one<{ number: string }>(`select number from st_certificates where company_id = $1 and id <> $2 limit 1`, [A, mine.id])
    await expect(db.query(`update st_certificates set number = $2 where id = $1`, [mine.id, other.number])).rejects.toThrow(/st_certificates_number_key/)
  })
})

type SignIn = {
  status: string
  member_id?: string
  batch_id?: string
  batch_name?: string
  program_name?: string
  joined?: boolean
  unknown?: boolean
  known?: boolean
  named?: boolean
  by_link?: boolean
  batches?: { batch_id: string; batch_name: string; program_name: string }[]
}

describe('0344: who may sign in, and where a join link leads', () => {
  const S7 = id('57')
  const S8 = id('58')
  const SN = id('59')
  const SF = id('5f')
  const SB = id('5b')
  const SD = id('5d')
  const SX = id('5e')
  let n = 1000
  /** As the API calls it for a student: under the server's role (withService). */
  const signIn = async (phone: string, o: { batch?: string; name?: string; join?: string } = {}) => {
    n += 1
    const r = (
      await as<{ r: SignIn }>('service_role', null, `select st_sign_in($1, $2, $3, $4, $5) as r`, [
        phone,
        o.batch ?? null,
        hash(n),
        o.name ?? null,
        o.join ?? null,
      ])
    )[0]!.r
    return { ...r, token: hash(n) }
  }
  const open = (...ids: string[]) =>
    db.exec(`update st_batches set open_signin = coalesce(id in (${ids.map((i) => `'${i}'`).join(', ') || 'null'}), false)`)
  const codes: Record<string, string> = {}
  /** The join code of a batch; a test that means a link must never run without one. */
  const code = (batch: string) => {
    const c = codes[batch]
    if (!c) throw new Error(`no join code for ${batch}`)
    return c
  }
  const membersOf = async (phone: string) =>
    (await rows<{ batch_id: string }>(`select batch_id from st_members where phone_norm = $1 order by created_at, id`, [phone])).map((r) => r.batch_id)
  const openList = async (phone: string | null, join: string | null) =>
    (await as<{ b: { batch_name: string }[] }>('service_role', null, `select st_open_batches($1, $2) as b`, [phone, join]))[0]!.b.map(
      (b) => b.batch_name,
    )
  const sessionOf = async (token: string) =>
    (await as<{ m: string | null }>('service_role', null, `select st_session_member($1) as m`, [token]))[0]!.m

  const PRIYA_N = '9876500001' // paid, in Sign 7 and Sign 8
  const UMA_N = '9876500002' // in Sign 7: not paid, never came
  const GITA_N = '9876500003' // paid graduate of the finished batch
  const HARI_N = '9876500004' // in the finished batch: not paid, never came
  const ISHA_N = '9876500005' // in the finished batch: not paid, holds a certificate
  const JAYA_N = '9876500006' // paid, in the finished batch and in Sign 7

  beforeAll(async () => {
    // Only this block's batches take sign-ins.
    await db.exec(`
      update st_batches set open_signin = false, bare_join = false;
      insert into st_batches (id, company_id, program_id, name, status, starts_on, bare_join) values
        ('${S7}', '${A}', '${PA}', 'Sign 7', 'active', '2026-10-01', true),
        ('${S8}', '${A}', '${PA}', 'Sign 8', 'active', '2026-12-01', true),
        ('${SN}', '${A}', '${PA}', 'Sign New', 'active', '2027-01-05', false),
        ('${SF}', '${A}', '${PA}', 'Sign Finished', 'finished', '2025-01-01', true),
        ('${SB}', '${B}', '${PB}', 'B Sign', 'active', null, false),
        ('${SD}', '${A}', '${PA}', 'Sign Draft', 'draft', null, false),
        ('${SX}', '${A}', '${PA}', 'Sign Archived', 'archived', null, false);
      -- A batch is made open: each test opens the ones it means.
      update st_batches set open_signin = false;
    `)
    for (const b of await rows<{ id: string; join_code: string }>(`select id, join_code from st_batches`)) codes[b.id] = b.join_code
    await member(S7, { name: 'Priya Nair', phone: PRIYA_N })
    await member(S8, { name: 'Priya Nair', phone: PRIYA_N })
    await member(S7, { name: 'Uma Rao', phone: UMA_N, paid: false })
    await member(SF, { name: 'Graduate Gita', phone: GITA_N })
    await member(SF, { name: 'Hari Das', phone: HARI_N, paid: false })
    const isha = await member(SF, { name: 'Isha Jain', phone: ISHA_N, paid: false })
    await issue(isha.id, 'Isha Jain')
    await member(SF, { name: 'Jaya Pillai', phone: JAYA_N })
    await member(S7, { name: 'Jaya Pillai', phone: JAYA_N })
  })

  it('lets a graduate back in to a finished batch, at the plain address', async () => {
    await open()
    const gita = await signIn(GITA_N)
    expect(gita).toMatchObject({ status: 'ok', batch_id: SF, joined: false, by_link: false })
    expect(gita.unknown).toBeUndefined()
    expect(await sessionOf(gita.token)).toBe(gita.member_id)
    // Closed, not paid, never came: no. Another in the same place who holds a certificate: yes.
    expect((await signIn(HARI_N)).status).toBe('none')
    expect(await signIn(ISHA_N)).toMatchObject({ status: 'ok', batch_id: SF })
    // In a finished batch and a running one: which? The running one first.
    const jaya = await signIn(JAYA_N)
    expect(jaya.status).toBe('pick')
    expect(jaya.unknown).toBeUndefined()
    expect(jaya.batches!.map((b) => b.batch_name)).toEqual(['Sign 7', 'Sign Finished'])
    expect(await signIn(JAYA_N, { batch: SF })).toMatchObject({ status: 'ok', batch_id: SF })
  })

  it('never takes a new student into a finished batch, link or not', async () => {
    await open(SF)
    expect((await signIn('9876511111', { join: code(SF), name: 'Late Comer' })).status).toBe('none')
    expect((await signIn('9876511111', { batch: SF, name: 'Late Comer' })).status).toBe('none')
    expect(await membersOf('9876511111')).toEqual([])
    // Its own student comes in by the link, and while it is open, paid or not.
    expect(await signIn(GITA_N, { join: code(SF) })).toMatchObject({ status: 'ok', batch_id: SF, joined: false, by_link: true })
    expect(await signIn(HARI_N)).toMatchObject({ status: 'ok', batch_id: SF })
  })

  it('counts only a student who really came: a mark of absent opens nothing', async () => {
    await open()
    const m = await one<{ id: string }>(
      `insert into st_missions (company_id, batch_id, number, title, live_at) values ('${A}', '${S7}', 1, 'Light', now() - interval '2 days') returning id`,
    )
    const uma = (await one<{ id: string }>(`select id from st_members where batch_id = '${S7}' and phone_norm = '${UMA_N}'`)).id
    await db.query(
      `insert into st_attendance (company_id, mission_id, member_id, minutes, stayed_to_end, by_hand, matched_by, source) values ($1, $2, $3, 0, false, true, 'manual', 'manual')`,
      [A, m.id, uma],
    )
    expect((await signIn(UMA_N)).status).toBe('none')
    await db.query(`update st_attendance set minutes = 45 where member_id = $1`, [uma])
    expect(await signIn(UMA_N)).toMatchObject({ status: 'ok', batch_id: S7 })
    await db.query(`delete from st_attendance where member_id = $1`, [uma])
    expect((await signIn(UMA_N)).status).toBe('none')
  })

  it('reads a join code in any case, and says whose batch the link is', async () => {
    await open(S7)
    const info = async (c: string | null) => (await as<{ i: unknown }>('service_role', null, `select st_join_info($1) as i`, [c]))[0]!.i
    const want = { app_title: 'IPC Success Tracker', program_name: 'Wedding Photography Mastery', batch_name: 'Sign 7', open: true }
    expect(await info(code(S7))).toEqual(want)
    expect(await info(code(S7).toLowerCase())).toEqual(want)
    expect(await info(`  ${code(S7).toLowerCase()} `)).toEqual(want)
    // Running but closed, and finished: the link is known, and takes nobody new.
    expect(await info(code(S8))).toMatchObject({ batch_name: 'Sign 8', open: false })
    await open(S7, SF)
    expect(await info(code(SF))).toMatchObject({ batch_name: 'Sign Finished', open: false })
    // A batch not started yet: the link is its link already, and takes nobody yet.
    expect(await info(code(SD))).toMatchObject({ batch_name: 'Sign Draft', open: false })
    // One put away, a code nobody has, nothing at all.
    for (const c of [code(SX), 'ZZZZ2222', '', null]) expect([c, await info(c)]).toEqual([c, null])

    await open(S7)
    for (const c of [code(S7).toLowerCase(), ` ${code(S7)} `]) {
      expect(await openList(null, c)).toEqual(['Sign 7'])
      expect(await signIn(UMA_N, { join: c })).toMatchObject({ status: 'ok', batch_id: S7, joined: false, by_link: true })
    }
  })

  it('takes a student straight in to the batch of their link, even when their number is in two', async () => {
    await open(S7, S8)
    const plain = await signIn(PRIYA_N)
    expect(plain.status).toBe('pick')
    expect(plain.unknown).toBeUndefined()
    expect(plain.batches!.map((b) => b.batch_name)).toEqual(['Sign 8', 'Sign 7'])
    const linked = await signIn(PRIYA_N, { join: code(S8) })
    expect(linked).toMatchObject({ status: 'ok', batch_id: S8, joined: false, by_link: true })
    expect(linked.unknown).toBeUndefined()
    expect(await membersOf(PRIYA_N)).toHaveLength(2)
  })

  it('adds a number to the batch of the link while it is open, even when the number is in another batch', async () => {
    await open(S7, SN)
    const ask = await signIn(UMA_N, { join: code(SN) })
    expect(ask).toMatchObject({
      status: 'name',
      batch_id: SN,
      batch_name: 'Sign New',
      program_name: 'Wedding Photography Mastery',
      unknown: true,
      by_link: true,
    })
    expect(await membersOf(UMA_N)).toEqual([S7])
    const joined = await signIn(UMA_N, { join: code(SN), name: '  Uma   Rao ' })
    expect(joined).toMatchObject({ status: 'ok', batch_id: SN, joined: true, by_link: true })
    expect(joined.unknown).toBeUndefined()
    expect(await membersOf(UMA_N)).toEqual([S7, SN])
    const row = await one<{ name: string; source: string; paid: boolean; company_id: string; linked: boolean }>(
      `select name, source, paid, company_id, linked_at is not null as linked from st_members where id = $1`,
      [joined.member_id],
    )
    expect(row).toEqual({ name: 'Uma Rao', source: 'self', paid: false, company_id: A, linked: true })
    // The link again: the same student, no second row.
    expect(await signIn(UMA_N, { join: code(SN), name: 'Uma Rao' })).toMatchObject({ status: 'ok', member_id: joined.member_id, joined: false })
    expect(await membersOf(UMA_N)).toEqual([S7, SN])
    // Closed since: the link takes nobody new, and a student who joined by themselves is out again.
    await open(S7)
    expect((await signIn('9876522222', { join: code(SN), name: 'Too Late' })).status).toBe('none')
    expect((await signIn(UMA_N, { join: code(SN) })).status).toBe('none')
  })

  it('offers a batch made after the release by its link only, and a link opens no other batch', async () => {
    await open(S7, SN, SB)
    const stranger = '9876533333'
    // The plain address shows the old batch; the new ones are not there to pick.
    expect(await openList(null, null)).toEqual(['Sign 7'])
    expect(await signIn(stranger)).toMatchObject({ status: 'name', batch_id: S7, unknown: true, by_link: false })
    expect((await signIn(stranger, { batch: SN, name: 'Guess Work' })).status).toBe('none')
    expect((await signIn(stranger, { batch: SB, name: 'Guess Work' })).status).toBe('none')
    // One batch's link does not open another, old or new.
    expect((await signIn(stranger, { join: code(SN), batch: S7, name: 'Guess Work' })).status).toBe('none')
    expect((await signIn(stranger, { join: code(S7), batch: SB, name: 'Guess Work' })).status).toBe('none')
    expect(await membersOf(stranger)).toEqual([])
    // Another studio's batch, by its own link: the student belongs to that studio.
    expect(await signIn(stranger, { join: code(SB) })).toMatchObject({ status: 'name', batch_id: SB, batch_name: 'B Sign', by_link: true })
    const theirs = await signIn(stranger, { join: code(SB), name: 'Kiran Das' })
    expect(theirs).toMatchObject({ status: 'ok', batch_id: SB, joined: true })
    expect((await one<{ c: string }>(`select company_id as c from st_members where id = $1`, [theirs.member_id])).c).toBe(B)
    // So does the sign-in itself, kept as a hash only.
    expect(await one<{ company_id: string; member_id: string }>(`select company_id, member_id from st_sessions where token_hash = $1`, [theirs.token])).toEqual({
      company_id: B,
      member_id: theirs.member_id,
    })
  })

  it('keeps the plain address to one studio: with two, a new number is offered nothing', async () => {
    await open(S7, S8)
    const stranger = '9876544444'
    const pick = await signIn(stranger)
    expect(pick).toMatchObject({ status: 'pick', unknown: true, by_link: false })
    expect(pick.batches!.map((b) => b.batch_name)).toEqual(['Sign 8', 'Sign 7'])
    expect(await signIn(stranger, { batch: S8 })).toMatchObject({ status: 'name', batch_id: S8, unknown: true, by_link: false })

    // A second studio's batch at the plain address: nobody is shown either studio's.
    await db.exec(`update st_batches set bare_join = true, open_signin = true where id = '${SB}'`)
    expect(await openList(null, null)).toEqual([])
    expect((await signIn(stranger)).status).toBe('none')
    expect((await signIn(stranger, { batch: S8, name: 'Neha Rao' })).status).toBe('none')
    expect((await signIn(stranger, { batch: SB, name: 'Neha Rao' })).status).toBe('none')
    expect(await membersOf(stranger)).toEqual([])
    // Its own students still sign in, and a link still works.
    expect(await signIn(PRIYA_N, { batch: S7 })).toMatchObject({ status: 'ok', batch_id: S7 })
    expect(await signIn(stranger, { join: code(S8) })).toMatchObject({ status: 'name', batch_id: S8, by_link: true })

    // One studio again -- and a closed batch of the other does not count.
    await db.exec(`update st_batches set open_signin = false where id = '${SB}'`)
    expect(await openList(null, null)).toEqual(['Sign 8', 'Sign 7'])
    await db.exec(`update st_batches set bare_join = false where id = '${SB}'`)
    const joined = await signIn(stranger, { batch: S8, name: 'Neha Rao' })
    expect(joined).toMatchObject({ status: 'ok', batch_id: S8, joined: true, by_link: false })
    expect(joined.unknown).toBeUndefined()
  })

  it('treats a code no running batch has as no code at all', async () => {
    await open(S7)
    const stranger = '9876555555'
    for (const old of ['ZZZZ2222', code(SX)]) {
      expect([old, await signIn(stranger, { join: old })]).toEqual([
        old,
        expect.objectContaining({ status: 'name', batch_id: S7, unknown: true, by_link: false }),
      ])
      expect(await signIn(PRIYA_N, { join: old, batch: S7 })).toMatchObject({ status: 'ok', batch_id: S7, by_link: false })
    }
    // A batch not started yet is not "no code": its link takes nobody anywhere -- not into it, not into another batch.
    expect((await signIn(stranger, { join: code(SD) })).status).toBe('none')
    expect((await signIn(stranger, { join: code(SD), name: 'Asha Early' })).status).toBe('none')
    expect((await signIn(PRIYA_N, { join: code(SD) })).status).toBe('none')
    expect(await membersOf(stranger)).toEqual([])
    await open()
    expect((await signIn(stranger, { join: 'ZZZZ2222', name: 'Asha Nobody' })).status).toBe('none')
    expect(await membersOf(stranger)).toEqual([])
  })

  it('takes a name that is words, in any script, and refuses the rest', async () => {
    await open(S7)
    let phone = 9876600000
    const join = (name: string) => signIn(String(++phone), { join: code(S7), name })
    for (const bad of [
      'N',
      '9 Lives',
      'Neha2',
      'http://x.in',
      'neha@x.in',
      '<b>Neha</b>',
      'Neha_Rao',
      'Neha; drop table',
      'Neha {Rao}',
      'Neha\u0007Rao',
      'N'.repeat(61),
    ]) {
      await expect(join(bad), bad).rejects.toThrow(/2 to 60/)
    }
    expect((await one<{ n: number }>(`select count(*)::int as n from st_members where phone_norm like '98766%'`)).n).toBe(0)

    const good: [string, string][] = [
      ['  Neha   Rao ', 'Neha Rao'],
      ['Anne-Marie D’Souza', 'Anne-Marie D’Souza'],
      ["Dr. O'Brien", "Dr. O'Brien"],
      ['नेहा राव', 'नेहा राव'],
      ['Li', 'Li'],
      ['N'.repeat(60), 'N'.repeat(60)],
    ]
    for (const [typed, kept] of good) {
      const r = await join(typed)
      expect([typed, r.status, r.joined]).toEqual([typed, 'ok', true])
      expect((await one<{ name: string }>(`select name from st_members where id = $1`, [r.member_id])).name).toBe(kept)
    }
    // A name is only asked of someone joining: a student signing in is not checked against it.
    expect(await signIn(PRIYA_N, { batch: S7, name: '12345' })).toMatchObject({ status: 'ok', joined: false })
  })

  // DEFECT in 0344 (the line is 0327's, copied): st_sign_in trims the name
  // before it folds the white space, and trim() takes spaces only, so a name
  // that starts or ends with a tab or a new line is stored with a stray
  // space. The API is meant to clean the name first; the database should not
  // depend on it. Fix (fold first, then trim), in the declaration of v_name:
  //   v_name text := trim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  it('DEFECT in 0344: a name typed with a tab or a new line at its ends is stored without a stray space', async () => {
    await open(S7)
    const r = await signIn('9876688888', { join: code(S7), name: '\tNeha Rao\n' })
    expect(r).toMatchObject({ status: 'ok', joined: true })
    expect((await one<{ name: string }>(`select name from st_members where id = $1`, [r.member_id])).name).toBe('Neha Rao')
  })

  it('knows the name a list writes for a student who has none, as the API and the screens know it', async () => {
    const names = [
      placeholderName('9876512210'),
      'Student 2210',
      'Student',
      'STUDENT',
      'student 0007',
      'Student 221',
      'Student 22100',
      'Student  2210',
      ' Student',
      'Student Kumar',
      'A Student',
      'Priya Nair',
      'Priya 2210',
      '',
    ]
    for (const name of names) {
      const inDb = (await one<{ p: boolean }>(`select st_placeholder_name($1) as p`, [name])).p
      expect([name, inDb]).toEqual([name, isPlaceholderName(name)])
    }
    expect(names.filter(isPlaceholderName)).toEqual(['Student 2210', 'Student 2210', 'Student', 'STUDENT', 'student 0007'])
    expect((await one<{ p: boolean }>(`select st_placeholder_name(null) as p`)).p).toBe(false)
    // The studio's own list writes use it too; the browser key has no use for it.
    expect((await as<{ p: boolean }>('authenticated', UA, `select st_placeholder_name('Student') as p`))[0]!.p).toBe(true)
    await expect(as('anon', null, `select st_placeholder_name('Student')`)).rejects.toThrow(/permission denied/)
  })

  it('asks a student the list brought in without a name for it, once, and lets them in with it', async () => {
    // Closed batches: only numbers already on a list get anywhere.
    await open()
    const nameOf = async (m: string) => (await one<{ name: string }>(`select name from st_members where id = $1`, [m])).name
    const phone = '9876512210'
    const m = await member(S7, { name: placeholderName(phone), phone })
    expect(await nameOf(m.id)).toBe('Student 2210')

    // A number the batch knows: asked for the name, never counted as an unknown number, and not let in yet.
    const asked = await signIn(phone)
    expect(asked).toEqual({
      status: 'name',
      batch_id: S7,
      batch_name: 'Sign 7',
      program_name: 'Wedding Photography Mastery',
      unknown: false,
      known: true,
      by_link: false,
      token: asked.token,
    })
    expect(await sessionOf(asked.token)).toBeNull()
    expect((await one<{ seen: boolean }>(`select linked_at is not null as seen from st_members where id = $1`, [m.id])).seen).toBe(false)
    expect(await signIn(phone, { join: code(S7) })).toMatchObject({ status: 'name', known: true, unknown: false, by_link: true })

    // Their name is held to the rule a new student's is, and cannot be the stand-in again.
    for (const bad of ['N', 'Neha2', 'neha@x.in', 'Student', 'student 2210', 'N'.repeat(61)]) {
      await expect(signIn(phone, { name: bad }), bad).rejects.toThrow(/2 to 60/)
    }
    expect(await nameOf(m.id)).toBe('Student 2210')

    const named = await signIn(phone, { name: '  Neha   Rao ' })
    expect(named).toMatchObject({ status: 'ok', member_id: m.id, batch_id: S7, joined: false, named: true })
    expect(await nameOf(m.id)).toBe('Neha Rao')
    expect(await sessionOf(named.token)).toBe(m.id)
    // Nobody new was made, and from now on they sign in as anyone does: a name sent again changes nothing.
    expect(await membersOf(phone)).toEqual([S7])
    expect(await signIn(phone)).toMatchObject({ status: 'ok', member_id: m.id, named: false })
    expect(await signIn(phone, { name: 'Somebody Else' })).toMatchObject({ status: 'ok', member_id: m.id, named: false })
    expect(await nameOf(m.id)).toBe('Neha Rao')
  })

  it('asks only where the name is the list’s stand-in, batch by batch', async () => {
    await open()
    // The bare "Student" a sheet row without a name was given before this release.
    const old = await member(S7, { name: 'Student', phone: '9876512211' })
    expect(await signIn('9876512211')).toMatchObject({ status: 'name', known: true, batch_id: S7 })
    expect(await signIn('9876512211', { name: 'Om Puri' })).toMatchObject({ status: 'ok', member_id: old.id, named: true })
    // A name the coach typed is a name, digits and all: nobody is asked to replace it.
    const typed = await member(S7, { name: 'Priya 2', phone: '9876512212' })
    expect(await signIn('9876512212')).toMatchObject({ status: 'ok', member_id: typed.id, named: false })
    expect(await signIn('9876512212', { name: 'Priya Two' })).toMatchObject({ status: 'ok', named: false })
    expect((await one<{ name: string }>(`select name from st_members where id = $1`, [typed.id])).name).toBe('Priya 2')

    // In two batches, named in one: which batch first, then the name only for the batch that lacks it.
    const both = '9876512213'
    const in7 = await member(S7, { name: placeholderName(both), phone: both })
    const in8 = await member(S8, { name: 'Tara Sen', phone: both })
    expect((await signIn(both)).status).toBe('pick')
    expect(await signIn(both, { batch: S8 })).toMatchObject({ status: 'ok', member_id: in8.id, named: false })
    expect(await signIn(both, { batch: S7 })).toMatchObject({ status: 'name', known: true, batch_id: S7 })
    expect(await signIn(both, { batch: S7, name: 'Tara Sen' })).toMatchObject({ status: 'ok', member_id: in7.id, named: true })
    expect((await rows<{ name: string }>(`select name from st_members where phone_norm = $1 order by name`, [both])).map((r) => r.name)).toEqual(['Tara Sen', 'Tara Sen'])
  })

  it('puts the name given at sign-in on a certificate that was printed with the stand-in, and on no other', async () => {
    await open()
    const certName = async (m: string) =>
      one<{ name: string; name_fixes: number; name_before: string | null }>(`select name, name_fixes, name_before from st_certificates where member_id = $1`, [m])
    // Certificates printed before anyone asked: the maker no longer prints a stand-in, so these are written as they were.
    const printed = async (phone: string, listName: string, onCertificate: string, revoked = false) => {
      const m = await member(S7, { name: listName, phone })
      await db.query(
        `insert into st_certificates (company_id, batch_id, member_id, number, code, name, program_name, batch_name, revoked_at)
         select company_id, batch_id, id, $2, st_code(10), $3, 'Wedding Photography Mastery', 'Sign 7', case when $4 then now() end
           from st_members where id = $1`,
        [m.id, `OLD-${phone.slice(-4)}`, onCertificate, revoked],
      )
      return m.id
    }
    const farah = await printed('9876512220', 'Student 2220', 'Student 2220')
    expect(await signIn('9876512220')).toMatchObject({ status: 'name', known: true })
    expect((await certName(farah)).name).toBe('Student 2220')
    expect(await signIn('9876512220', { name: 'Farah Khan' })).toMatchObject({ status: 'ok', named: true })
    // Not a correction: their one change is still theirs, and nothing is kept as "what it read before".
    expect(await certName(farah)).toEqual({ name: 'Farah Khan', name_fixes: 0, name_before: null })

    // One that was taken back gets it too, so giving it back never prints the stand-in.
    const taken = await printed('9876512221', 'Student', 'Student 2221', true)
    expect(await signIn('9876512221', { name: 'Gauri Rao' })).toMatchObject({ status: 'ok', named: true })
    expect((await certName(taken)).name).toBe('Gauri Rao')

    // A certificate that carries a name is left as printed, whatever the list row held.
    const named = await printed('9876512222', 'Student 2222', 'Hema Iyer')
    expect(await signIn('9876512222', { name: 'Hema S Iyer' })).toMatchObject({ status: 'ok', named: true })
    expect((await certName(named)).name).toBe('Hema Iyer')
    // And a student whose row has a name is asked nothing, so nothing of theirs changes.
    const coach = await printed('9876512223', 'Indu Menon', 'Student 2223')
    expect(await signIn('9876512223', { name: 'Somebody Else' })).toMatchObject({ status: 'ok', named: false })
    expect((await certName(coach)).name).toBe('Student 2223')
  })

  it('keeps a removed student out: no sign-in, no session, no joining that batch again', async () => {
    await open(S7, S8)
    const phone = '9876577777'
    const first = await signIn(phone, { join: code(S7), name: 'Rohan Removed' })
    expect(first).toMatchObject({ status: 'ok', joined: true })
    expect(await sessionOf(first.token)).toBe(first.member_id)

    await db.query(`update st_members set archived_at = now() where id = $1`, [first.member_id])
    expect(await sessionOf(first.token)).toBeNull()
    expect(await openList(phone, code(S7))).toEqual([])
    expect((await signIn(phone, { join: code(S7) })).status).toBe('none')
    expect((await signIn(phone, { join: code(S7), name: 'Rohan Removed' })).status).toBe('none')
    expect((await signIn(phone, { batch: S7, name: 'Rohan Removed' })).status).toBe('none')
    expect(await membersOf(phone)).toEqual([S7])
    // The plain address no longer lists that batch for this number; other batches are not theirs to lose.
    expect(await openList(phone, null)).toEqual(['Sign 8'])
    expect(await openList('+91 98765 77777', null)).toEqual(['Sign 8'])
    // Brought back by the admin: in again.
    await db.query(`update st_members set archived_at = null where id = $1`, [first.member_id])
    expect(await signIn(phone, { join: code(S7) })).toMatchObject({ status: 'ok', member_id: first.member_id, joined: false })
  })

  it('shuts the app for phones already signed in when the batch goes back to Draft, and opens it again when it runs', async () => {
    await open(S8)
    const phone = '9876588888'
    const dev = await signIn(phone, { join: code(S8), name: 'Dev Draft' })
    expect(dev).toMatchObject({ status: 'ok', batch_id: S8 })
    expect(await sessionOf(dev.token)).toBe(dev.member_id)
    const used = async () => (await one<{ y: number }>(`select extract(year from last_used_at)::int as y from st_sessions where token_hash = $1`, [dev.token])).y
    await db.query(`update st_sessions set last_used_at = '2020-01-01' where token_hash = $1`, [dev.token])

    // The Settings screen says "students cannot open the app": so they cannot.
    await db.exec(`update st_batches set status = 'draft' where id = '${S8}'`)
    expect(await sessionOf(dev.token)).toBeNull()
    expect(await used()).toBe(2020)
    expect((await signIn(phone, { join: code(S8) })).status).toBe('none')
    // Nothing was ended: the same sign-in works once the batch runs, and in a finished one (a graduate's certificate).
    await db.exec(`update st_batches set status = 'finished' where id = '${S8}'`)
    expect(await sessionOf(dev.token)).toBe(dev.member_id)
    await db.exec(`update st_batches set status = 'archived' where id = '${S8}'`)
    expect(await sessionOf(dev.token)).toBeNull()
    await db.exec(`update st_batches set status = 'active' where id = '${S8}'`)
    expect(await sessionOf(dev.token)).toBe(dev.member_id)
    expect(await used()).toBeGreaterThan(2020)
    // Still the server's alone.
    await expect(as('authenticated', UA, `select st_session_member('${dev.token}')`)).rejects.toThrow(/permission denied/)
    await expect(as('anon', null, `select st_session_member('${dev.token}')`)).rejects.toThrow(/permission denied/)
  })

  it('still answers a call made the old way, with four values', async () => {
    await open(S7)
    // The API that is still running while the migration goes in calls it like this.
    const r = (await as<{ r: SignIn }>('service_role', null, `select st_sign_in($1, $2, $3, $4) as r`, [PRIYA_N, S7, hash(5001), null]))[0]!.r
    expect(r).toMatchObject({ status: 'ok', batch_id: S7, by_link: false })
    expect((await as<{ b: unknown[] }>('service_role', null, `select st_open_batches() as b`))[0]!.b).toHaveLength(1)
    expect((await as<{ b: unknown[] }>('service_role', null, `select st_open_batches(null) as b`))[0]!.b).toHaveLength(1)
    expect((await signIn('12345', { join: code(S7) })).status).toBe('invalid')
    await expect(
      as('service_role', null, `select st_sign_in($1, null, 'not-a-hash', null, $2)`, [PRIYA_N, code(S7)]),
    ).rejects.toThrow(/needs a token/)
  })

  it('keeps sign-in, the open list and the link’s details to the server', async () => {
    for (const sql of [
      `select st_sign_in('${PRIYA_N}', null, '${hash(5002)}', null)`,
      `select st_sign_in('${PRIYA_N}', null, '${hash(5003)}', null, '${code(S7)}')`,
      `select st_open_batches()`,
      `select st_open_batches(null, '${code(S7)}')`,
      `select st_join_info('${code(S7)}')`,
    ]) {
      await expect(as('authenticated', UA, sql), sql).rejects.toThrow(/permission denied/)
      await expect(as('anon', null, sql), sql).rejects.toThrow(/permission denied/)
    }
  })
})

describe('0344 once more, over everything this file made', () => {
  it('runs again without touching a certificate, a send whose files went, or a studio’s switches', async () => {
    const snap = async () => ({
      certificates: await rows(`select id, number, code, name, revoked_at::text as r from st_certificates order by id`),
      counters: await rows(`select company_id, last from st_certificate_counters order by 1`),
      batches: await batchRows(),
      sends: await rows(`select id, status, decided_at::text as d, files, files_meta, files_removed, files_removed_at::text as at from st_submissions order by id`),
      students: await rows(`select id, source, paid, archived_at::text as a from st_members order by id`),
      switches: await rows(`select company_id, key, enabled from company_entitlements order by 1, 2`),
      files: (await one<{ n: number }>(`select count(*)::int as n from files`)).n,
    })
    const before = await snap()
    expect(before.certificates.length).toBeGreaterThan(5)
    expect(before.sends.some((s) => (s as { files_removed: number }).files_removed > 0)).toBe(true)
    await db.exec(sql0344)
    expect(await snap()).toEqual(before)
  })
})

describe('0344: dates', () => {
  it('never asks the database what day it is: the server’s day is not India’s until 5:30 am', () => {
    const sql = sql0344.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ')
    expect(sql).not.toMatch(/\bcurrent_date\b/i)
    expect(sql).not.toMatch(/\b(current_time|localtime|localtimestamp)\b/i)
    expect(sql).not.toMatch(/now\s*\(\s*\)\s*::\s*date/i)
    expect(sql).not.toMatch(/\bdate_trunc\s*\(\s*'day'/i)
    // The file still holds what this suite tests.
    expect(sql).toMatch(/create or replace function st_issue_certificate/)
  })
})
