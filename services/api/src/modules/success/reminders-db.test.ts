import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite, type Transaction } from '@electric-sql/pglite'
import { Hono, type Context, type Next } from 'hono'
import type { TransactionSql } from 'postgres'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { STOP_LINE } from '@ipc/domain'
import { resolveAccess, type AccessInput } from '@ipc/permissions'
import { stRemindResponse, stReminderState, type StRemindResponse, type StReminderState } from '@ipc/contracts'
import type { AppEnv, AuthContext } from '../../context'
import type * as DbModule from '../../lib/db'
import { errorHandler } from '../../middleware/errors'
import { requestId } from '../../middleware/request-id'
import type { ReminderRow } from './reminders-look'

/**
 * WhatsApp reminders to a batch's students (0349): who gets one, lining them
 * up, the three routes and the last look, run as written against every
 * migration in PGlite with row security on for the studio's people. Only the
 * auth middleware and the postgres.js driver are stand-ins (as in
 * routes-db.test.ts). Nothing is sent: these rows are what the sender reads.
 */
const migDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..', 'supabase', 'migrations')

const id = (n: string) => `f3490000-0000-4000-8000-${n.padStart(12, '0')}`
const OWNER = id('1')
const OTHER = id('2')
const STUDIO = id('aa')
const ELSEWHERE = id('bb')
const PROGRAM = id('a1')
const THEIR_PROGRAM = id('b1')
const B7 = id('a7')
const BIG = id('a8')
const BX = id('b7')
const [M1, M2, M3, M4, M5, BIG_M, MX] = ['d1', 'd2', 'd3', 'd4', 'd5', 'd8', 'd9'].map(id) as [string, string, string, string, string, string, string]
const [PRIYA, ROHAN, SNEHA, GUEST, NINA, GONE, STRANGER] = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c9'].map(id) as [string, string, string, string, string, string, string]

/** India time, as the owner reads a clock. */
const at = (day: string, hm: string) => new Date(`${day}T${hm}:00+05:30`).getTime()
const ts = (t: number) => new Date(t).toISOString()
/** Saturday 26 Dec, 3 pm. Mission 3 ran last night; Mission 4 is tonight at 8. */
const NOW = at('2026-12-26', '15:00')
const TONIGHT = at('2026-12-26', '20:00')

const box = vi.hoisted(() => ({ db: null as PGlite | null }))

interface Fragment {
  readonly strings: readonly string[]
  readonly values: readonly unknown[]
}
interface Json {
  readonly json: unknown
}
const isFragment = (v: unknown): v is Fragment => typeof v === 'object' && v !== null && 'strings' in v && 'values' in v
const isJson = (v: unknown): v is Json => typeof v === 'object' && v !== null && 'json' in v

function render(f: Fragment, params: unknown[] = []): { text: string; params: unknown[] } {
  let text = f.strings[0] ?? ''
  f.values.forEach((v, i) => {
    if (isFragment(v)) text += render(v, params).text
    else {
      params.push(isJson(v) ? JSON.stringify(v.json) : v)
      text += `$${params.length}`
    }
    text += f.strings[i + 1] ?? ''
  })
  return { text, params }
}

/** A postgres.js-shaped tag over one PGlite transaction: awaited, a fragment runs; nested, it is spliced in. */
function txSql(tx: Transaction): TransactionSql {
  const tag = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const frag: Fragment & PromiseLike<unknown[]> = {
      strings,
      values,
      then(ok, bad) {
        const { text, params } = render(frag)
        return tx.query(text, params).then((r) => r.rows, undefined).then(ok, bad)
      },
    }
    return frag
  }
  return Object.assign(tag, { json: (v: unknown): Json => ({ json: v }) }) as unknown as TransactionSql
}

vi.mock('../../lib/db', async (importOriginal) => {
  const actual = await importOriginal<typeof DbModule>()
  return {
    ...actual,
    withUser: vi.fn(async (_env: unknown, uid: string, fn: (s: TransactionSql) => unknown) =>
      box.db!.transaction(async (tx) => {
        await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid])
        await tx.exec('set local role authenticated')
        return fn(txSql(tx))
      }),
    ),
    withService: vi.fn(async (_env: unknown, fn: (s: TransactionSql) => unknown) =>
      box.db!.transaction(async (tx) => {
        await tx.exec('set local role service_role')
        return fn(txSql(tx))
      }),
    ),
  }
})

const PEOPLE: Record<string, { userId: string; companyId: string; input: AccessInput }> = {
  owner: { userId: OWNER, companyId: STUDIO, input: { role: 'super_admin', isOwner: true } },
  other: { userId: OTHER, companyId: ELSEWHERE, input: { role: 'super_admin', isOwner: true } },
  // In the studio, without the tracker's edit action.
  staff: { userId: OWNER, companyId: STUDIO, input: { role: 'employee', isOwner: false } },
}

vi.mock('../../middleware/auth', () => ({
  requireAuth: async (c: Context<AppEnv>, next: Next) => {
    const who = PEOPLE[c.req.header('x-test-person') ?? '']
    if (!who) return c.json({ error: 'Sign in.' }, 401)
    c.set('auth', {
      userId: who.userId,
      companyId: who.companyId,
      role: who.input.role,
      isOwner: who.input.isOwner,
      isPlatformAdmin: false,
      displayName: 'Test',
      email: 'test@example.test',
      planExpiry: null,
      access: resolveAccess(who.input),
    } as unknown as AuthContext)
    await next()
  },
}))

const { requireAuth } = await import('../../middleware/auth')
const { withService } = await import('../../lib/db')
const { remindersRoutes } = await import('./routes-reminders')
const { queueDueReminders } = await import('./reminders-auto')
const { lookAgain } = await import('./reminders-look')

const app = new Hono<AppEnv>()
app.use('*', requestId)
app.use('/success/*', requireAuth)
app.route('/success', remindersRoutes)
app.onError(errorHandler)
const env = { ENVIRONMENT: 'test', APP_URL: 'https://app.test/' } as AppEnv['Bindings']

const iso = (v: string) => {
  let s = v.replace(' ', 'T')
  const m = s.match(/([+-]\d{2})(\d{2})?$/)
  if (m && m.index !== undefined) s = s.slice(0, m.index) + m[1] + ':' + (m[2] ?? '00')
  return s
}
const q = async <T>(text: string, params: unknown[] = []) => (await box.db!.query<T>(text, params)).rows

async function call<T>(path: string, method = 'GET', body?: unknown, who = 'owner'): Promise<{ status: number; body: T & { error?: string } }> {
  const res = await app.request(
    `/success${path}`,
    { method, headers: { 'x-test-person': who, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) },
    env,
  )
  const text = await res.text()
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as T & { error?: string } }
}
/** Send (or its dry run), answered as the contract has it. */
async function remind(body: Record<string, unknown>, batch = B7): Promise<StRemindResponse> {
  const r = await call<StRemindResponse>(`/batches/${batch}/reminders`, 'POST', body)
  expect(r.body.error, JSON.stringify(r.body)).toBeUndefined()
  expect(r.status).toBe(200)
  return stRemindResponse.parse(r.body)
}
const state = async (batch = B7) => stReminderState.parse((await call<StReminderState>(`/batches/${batch}/reminders`)).body)
const names = (rows: { name: string }[]) => rows.map((r) => r.name).sort()

interface Stored extends ReminderRow {
  name: string
  error: string | null
}
const rows = (where = 'true') =>
  q<Stored>(
    `select r.*, m.name from st_reminders r join st_members m on m.id = r.member_id where ${where} order by m.name, r.dedupe_key`,
  )
const rowOf = async (member: string, where = 'true') => (await rows(`r.member_id = '${member}' and ${where}`))[0]!
const look = (row: ReminderRow, now = NOW) => withService(env, (sql) => lookAgain(sql, env, row, now))
/** The assignment a mission got when it was made (0332). */
const workOf = async (mission: string) => (await q<{ id: string }>(`select id from st_assignments where mission_id = $1`, [mission]))[0]!.id
const sent = (member: string, assignment: string, status = 'needs_review') =>
  q(`insert into st_submissions (company_id, assignment_id, member_id, note, status) values ($1, $2, $3, 'Here', $4)`, [STUDIO, assignment, member, status])
const came = (member: string, mission: string) =>
  q(`insert into st_attendance (company_id, mission_id, member_id, zoom_name, minutes, stayed_to_end, matched_by) values ($1, $2, $3, 'x', 110, true, 'phone')`, [STUDIO, mission, member])
const switches = (on: Record<string, boolean>, batch = B7) => q(`update st_batches set reminders = $1::jsonb, reminders_checked_at = null where id = $2`, [JSON.stringify(on), batch])

beforeAll(async () => {
  const db = new PGlite({
    parsers: { 1082: (v: string) => v, 1184: iso, 1114: iso, 1700: (v: string) => Number(v), 20: (v: string) => Number(v) },
  })
  await db.exec(`create schema if not exists auth;`)
  await db.exec(`create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null, encrypted_password text);`)
  await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`)
  for (const r of ['authenticated', 'anon', 'authenticator']) await db.exec(`create role ${r};`)
  await db.exec(`create role service_role nologin noinherit bypassrls;`)
  await db.exec(`grant usage on schema public to anon, authenticated, service_role;`)
  await db.exec(`alter default privileges in schema public grant select, insert, update, delete on tables to authenticated, service_role;`)
  await db.exec(`alter default privileges in schema public grant usage, select on sequences to authenticated, service_role;`)
  await db.exec(`alter default privileges in schema public grant execute on functions to authenticated, service_role;`)
  for (const f of readdirSync(migDir).filter((x) => x.endsWith('.sql') && !x.startsWith('0000_')).sort()) {
    await db.exec(readFileSync(join(migDir, f), 'utf8'))
  }
  await db.exec(`grant usage on schema auth to authenticated, service_role; grant execute on all functions in schema auth to authenticated, service_role;`)
  await db.exec(`
    insert into auth.users (id, email) values ('${OWNER}', 'asha@studio.test'), ('${OTHER}', 'x@other.test');
    insert into companies (id, name, display_name, owner_user_id) values
      ('${STUDIO}', 'Asha Studio Pvt', 'Asha Studio', '${OWNER}'), ('${ELSEWHERE}', 'Other Studio', null, '${OTHER}');
    insert into users (user_id, company_id, role, name, email, status) values
      ('${OWNER}', '${STUDIO}', 'super_admin', 'Asha Rao', 'asha@studio.test', 'active'),
      ('${OTHER}', '${ELSEWHERE}', 'super_admin', 'Other', 'x@other.test', 'active');
    insert into st_programs (id, company_id, name, app_title) values
      ('${PROGRAM}', '${STUDIO}', 'Wedding Photography Mastery', 'Asha Success'),
      ('${THEIR_PROGRAM}', '${ELSEWHERE}', 'Other course', 'Tracker');
  `)
  box.db = db
  // The routes read the clock themselves: only Date is held still, so the database and the driver run as ever.
  vi.useFakeTimers({ toFake: ['Date'] })
}, 300_000)

afterAll(() => {
  vi.useRealTimers()
})

/**
 * Batch 7, Running, anyone on its list may open the app. Missions 1-3 have
 * run and their attendance is in; Mission 4 is tonight; Mission 5 next week.
 *   Priya   paid, came to all three
 *   Sneha   paid, came to Mission 1 only: missed the last two
 *   Rohan   not paid, never seen: missed all three
 *   Student 0002   joined by the link themselves, signed in, never seen
 *   Nina    paid, no number
 *   Gone    removed
 */
beforeEach(async () => {
  vi.setSystemTime(NOW)
  const live = (day: string) => ts(at(day, '20:00'))
  await box.db!.exec(`
    delete from st_batches where company_id in ('${STUDIO}', '${ELSEWHERE}');
    delete from company_whatsapp where company_id in ('${STUDIO}', '${ELSEWHERE}');
    update companies set plan_expiry = now() + interval '300 days', grandfathered_until = null, grace_until = null
     where id in ('${STUDIO}', '${ELSEWHERE}');
    insert into company_whatsapp (company_id, provider, phone_number_id, waba_id, access_token_enc, webhook_key, verify_token, display_phone, new_leads)
      values ('${STUDIO}', 'wasender', '919811112222', null, 'v1:secret', repeat('k', 32), 'verify-token-123456', '+91 98111 12222', false);
    insert into st_batches (id, company_id, program_id, name, status, mission_count, open_signin, join_code, join_url) values
      ('${B7}', '${STUDIO}', '${PROGRAM}', 'Batch 7', 'active', 5, true, 'JOINR777', 'https://zoom.us/j/777?pwd=batch'),
      ('${BIG}', '${STUDIO}', '${PROGRAM}', 'Batch 8', 'active', 1, true, 'JOINR888', null),
      ('${BX}', '${ELSEWHERE}', '${THEIR_PROGRAM}', 'Their batch', 'active', 1, true, 'JOINRXXX', null);
    insert into st_missions (id, company_id, batch_id, number, title, live_at, duration_min, attendance_source, recording_url) values
      ('${M1}', '${STUDIO}', '${B7}', 1, 'Light', '${live('2026-12-12')}', 120, 'csv', 'https://youtu.be/rec1'),
      ('${M2}', '${STUDIO}', '${B7}', 2, 'Posing', '${live('2026-12-19')}', 120, 'csv', null),
      ('${M3}', '${STUDIO}', '${B7}', 3, 'Mission 3', '${live('2026-12-25')}', 120, 'csv', 'https://youtu.be/rec3'),
      ('${M4}', '${STUDIO}', '${B7}', 4, 'Albums that sell', '${ts(TONIGHT)}', 120, null, null),
      ('${M5}', '${STUDIO}', '${B7}', 5, 'Pricing', '${live('2027-01-02')}', 120, null, null),
      ('${BIG_M}', '${STUDIO}', '${BIG}', 1, 'Kick-off', '${ts(TONIGHT)}', 120, null, null),
      ('${MX}', '${ELSEWHERE}', '${BX}', 1, 'Theirs', '${ts(TONIGHT)}', 120, null, null);
    insert into st_members (id, company_id, batch_id, name, phone_norm, source, paid, linked_at, archived_at, created_at) values
      ('${PRIYA}', '${STUDIO}', '${B7}', 'Priya Shah', '9876543210', 'sheet', true, null, null, '${ts(NOW - 60 * 86400000)}'),
      ('${ROHAN}', '${STUDIO}', '${B7}', 'Rohan Verma', '9811122233', 'sheet', false, null, null, '${ts(NOW - 60 * 86400000)}'),
      ('${SNEHA}', '${STUDIO}', '${B7}', 'Sneha Kapoor', '9000000001', 'sheet', true, null, null, '${ts(NOW - 60 * 86400000)}'),
      ('${GUEST}', '${STUDIO}', '${B7}', 'Student 0002', '9000000002', 'self', false, '${ts(NOW - 86400000)}', null, '${ts(NOW - 60 * 86400000)}'),
      ('${NINA}', '${STUDIO}', '${B7}', 'Nina Rao', null, 'manual', true, null, null, '${ts(NOW - 60 * 86400000)}'),
      ('${GONE}', '${STUDIO}', '${B7}', 'Gone Away', '9000000003', 'sheet', true, null, '${ts(NOW - 86400000)}', '${ts(NOW - 60 * 86400000)}'),
      ('${STRANGER}', '${ELSEWHERE}', '${BX}', 'Someone Else', '9000000009', 'sheet', true, null, null, '${ts(NOW - 60 * 86400000)}');
    -- The assignments were made with their missions, long before any deadline.
    update st_assignments set created_at = '${ts(NOW - 60 * 86400000)}' where company_id in ('${STUDIO}', '${ELSEWHERE}');
  `)
  for (const m of [M1, M2, M3]) await came(PRIYA, m)
  await came(SNEHA, M1)
})

/** 320 paid students in Batch 8, whose only class is tonight. */
const crowd = (n = 320) =>
  q(
    `insert into st_members (company_id, batch_id, name, phone_norm, source, paid, created_at)
     select $1, $2, 'Student ' || lpad(g::text, 3, '0') || ' Of Many', '7' || lpad(g::text, 9, '0'), 'sheet', true, $3::timestamptz from generate_series(1, $4::int) g`,
    [STUDIO, BIG, ts(NOW - 60 * 86400000), n],
  )

describe('who a pressed reminder goes to', () => {
  it('writes to everyone on the list who has a number, and says who is left out and why', async () => {
    const dry = await remind({ kind: 'class', mission_id: M4, dry: true })
    expect(dry.queued).toBe(4)
    expect(dry.left_out).toEqual([{ name: 'Nina Rao', reason: 'No mobile number' }])
    expect(await rows()).toHaveLength(0)

    const out = await remind({ kind: 'class', mission_id: M4 })
    // A dry run answers exactly what the Send then does.
    expect(out).toEqual(dry)
    const made = await rows()
    expect(names(made)).toEqual(['Priya Shah', 'Rohan Verma', 'Sneha Kapoor', 'Student 0002'])
    expect(made.every((r) => r.status === 'queued' && r.created_by === OWNER && r.kind === 'class' && r.mission_id === M4)).toBe(true)
    expect(new Set(made.map((r) => r.dedupe_key))).toEqual(new Set([`class:${M4}:2026-12-26T20:00`]))
    // A class reminder is no use once the class has begun.
    expect(new Date(made[0]!.expires_at).getTime()).toBe(TONIGHT)
    const priya = made.find((r) => r.name === 'Priya Shah')!
    expect(priya.body).toBe(
      'Hi Priya, Mission 4 · Albums that sell is today at 8 pm.\nJoin the live class here:\nhttps://zoom.us/j/777?pwd=batch\nYour app:\nhttps://app.test/success?j=JOINR777',
    )
    expect(out.sample).toBe(priya.body)
    // A stand-in name is nobody's name; a pressed reminder carries no STOP line.
    const guest = made.find((r) => r.name === 'Student 0002')!
    expect(guest.body.startsWith('Hi, Mission 4')).toBe(true)
    expect(guest.body).not.toContain(STOP_LINE)
    // One every pause (15-20 s), from now.
    expect(out.first_at).toBe(ts(NOW))
    expect(out.last_at).toBe(ts(NOW + 3 * 17_500))
  })

  it('leaves out a student the app itself keeps out, without a word about payment', async () => {
    await q(`update st_batches set open_signin = false where id = $1`, [B7])
    await came(GUEST, M1)
    const out = await remind({ kind: 'class', mission_id: M4, dry: true })
    // Paid (Priya, Sneha) or seen by Zoom (the guest) may open the app; Rohan is neither.
    expect(out.queued).toBe(3)
    expect(out.left_out).toContainEqual({ name: 'Rohan Verma', reason: 'Cannot open the app yet' })
    expect(JSON.stringify(out.left_out)).not.toMatch(/paid|pay/i)
    // A certificate opens the app too (st_sign_in).
    await q(
      `insert into st_certificates (company_id, batch_id, member_id, number, code, name, program_name, batch_name)
       values ($1, $2, $3, 'WPM-0001', 'ABCDEFGH23', 'Rohan Verma', 'Wedding Photography Mastery', 'Batch 7')`,
      [STUDIO, B7, ROHAN],
    )
    expect((await remind({ kind: 'class', mission_id: M4, dry: true })).queued).toBe(4)
  })

  it('never writes to a number that said STOP, on whichever row of the studio it was said', async () => {
    // Sneha's number is also a removed row of another batch, and that row carries the STOP.
    await q(
      `insert into st_members (company_id, batch_id, name, phone_norm, source, paid, archived_at, no_reminders_at, no_reminders_by)
       values ($1, $2, 'Sneha K', '9000000001', 'sheet', true, now(), now(), 'student')`,
      [STUDIO, BIG],
    )
    // The same number in another studio's tracker says nothing about this one.
    await q(`update st_members set phone_norm = '9876543210', no_reminders_at = now(), no_reminders_by = 'student' where id = $1`, [STRANGER])
    const out = await remind({ kind: 'class', mission_id: M4 })
    expect(out.left_out).toContainEqual({ name: 'Sneha Kapoor', reason: 'Asked for no WhatsApp reminders' })
    expect(names(await rows())).toEqual(['Priya Shah', 'Rohan Verma', 'Student 0002'])
  })

  it('reminds only those still to send an assignment, each with their own deadline', async () => {
    const a3 = await workOf(M3)
    await sent(PRIYA, a3)
    await sent(ROHAN, a3, 'needs_redo')
    // Sneha joined this morning: her days start today (4 days: Wed 30 Dec), everyone else's on the class day.
    await q(`update st_members set created_at = $2 where id = $1`, [SNEHA, ts(NOW - 3_600_000)])
    const out = await remind({ kind: 'assignment', assignment_id: a3 })
    expect(out.queued).toBe(3)
    // Priya has sent it, so she is on no list; Nina still owes it and cannot be written to.
    expect(out.left_out).toEqual([{ name: 'Nina Rao', reason: 'No mobile number' }])
    const made = await rows()
    expect(names(made)).toEqual(['Rohan Verma', 'Sneha Kapoor', 'Student 0002'])
    const body = (n: string) => made.find((r) => r.name === n)!.body
    const link = `https://app.test/success?j=JOINR777&next=/success/app/work/${a3}/send`
    expect(body('Sneha Kapoor')).toBe(`Hi Sneha, your Mission 3 assignment is still to send. It is due Wed 30 Dec. Send it here:\n${link}`)
    expect(body('Student 0002')).toBe(`Hi, your Mission 3 assignment is still to send. It is due Tue 29 Dec. Send it here:\n${link}`)
    expect(body('Rohan Verma')).toBe(`Hi Rohan, please send your Mission 3 assignment again. The note on what to change is in your app:\n${link}`)
    expect(made.every((r) => r.dedupe_key === `assignment:m:${M3}:2026-12-26` && r.assignment_id === a3 && r.mission_id === M3)).toBe(true)
    // Pressed: six hours and no longer.
    expect(new Date(made[0]!.expires_at).getTime()).toBe(NOW + 6 * 3_600_000)
  })

  it('reminds only those at risk who hold no certificate, and speaks of the recording that is there', async () => {
    await q(
      `insert into st_certificates (company_id, batch_id, member_id, number, code, name, program_name, batch_name)
       values ($1, $2, $3, 'WPM-0002', 'ABCDEFGH24', 'Student', 'Wedding Photography Mastery', 'Batch 7')`,
      [STUDIO, B7, GUEST],
    )
    const out = await remind({ kind: 'at_risk' })
    expect(out.left_out).toEqual([{ name: 'Nina Rao', reason: 'No mobile number' }])
    const made = await rows()
    expect(names(made)).toEqual(['Rohan Verma', 'Sneha Kapoor'])
    // Missions 2 and 3 were missed; only Mission 3 has a recording.
    expect(made[1]!.body).toBe(
      'Hi Sneha, we missed you at the last two live classes of Wedding Photography Mastery. A recording is waiting in your app:\nhttps://app.test/success?j=JOINR777\nSee you at the next live class!',
    )
    expect(made.every((r) => r.dedupe_key === `at_risk:${B7}:2026-12-26` && r.mission_id === null)).toBe(true)
  })

  it('takes only the students a sheet names, and says why a named one is left out', async () => {
    const a3 = await workOf(M3)
    await sent(PRIYA, a3)
    const out = await remind({ kind: 'assignment', assignment_id: a3, member_ids: [ROHAN, PRIYA, GONE, NINA] })
    expect(out.queued).toBe(1)
    expect(out.left_out).toEqual(
      expect.arrayContaining([
        { name: 'Priya Shah', reason: 'Has sent it' },
        { name: 'Gone Away', reason: 'Removed from the batch' },
        { name: 'Nina Rao', reason: 'No mobile number' },
      ]),
    )
    expect(names(await rows())).toEqual(['Rohan Verma'])
  })

  it('refuses what is not this batch’s, this studio’s, or not sendable yet', async () => {
    const post = (body: unknown, batch = B7, who = 'owner') => call(`/batches/${batch}/reminders`, 'POST', body, who)
    // Another studio's batch is not found, for reading, sending or stopping.
    expect((await post({ kind: 'class', mission_id: M4 }, B7, 'other')).status).toBe(404)
    expect((await call(`/batches/${B7}/reminders`, 'GET', undefined, 'other')).status).toBe(404)
    expect((await call(`/batches/${B7}/reminders/cancel`, 'POST', {}, 'other')).status).toBe(404)
    // A mission, an assignment or a student of another batch (or studio) is refused.
    expect((await post({ kind: 'class', mission_id: MX })).status).toBe(422)
    expect((await post({ kind: 'class', mission_id: BIG_M })).status).toBe(422)
    expect((await post({ kind: 'assignment', assignment_id: await workOf(BIG_M) })).status).toBe(422)
    expect((await post({ kind: 'at_risk', member_ids: [STRANGER] })).status).toBe(422)
    expect((await post({ kind: 'class' })).status).toBe(422)
    // An assignment that is not open yet has no Send button in the app.
    const notOpen = await post({ kind: 'assignment', assignment_id: await workOf(M4) })
    expect(notOpen.status).toBe(422)
    expect(notOpen.body.error).toBe('This assignment is not open yet.')
    // "…is today at 8 pm": only on the day, and only before it starts.
    expect((await post({ kind: 'class', mission_id: M5 })).body.error).toBe('A class reminder goes on the day of the class.')
    expect((await post({ kind: 'class', mission_id: M3 })).body.error).toBe('This class has already started.')
    expect(await rows()).toHaveLength(0)
  })

  it('only someone who may edit the tracker can send or stop', async () => {
    expect((await call(`/batches/${B7}/reminders`, 'POST', { kind: 'class', mission_id: M4 }, 'staff')).status).toBe(403)
    expect((await call(`/batches/${B7}/reminders/cancel`, 'POST', {}, 'staff')).status).toBe(403)
    expect(await rows()).toHaveLength(0)
  })

  it('lines nothing up for a batch that is not Running', async () => {
    await q(`update st_batches set status = 'finished' where id = $1`, [B7])
    const out = await remind({ kind: 'class', mission_id: M4 })
    expect(out.queued).toBe(0)
    expect(new Set(out.left_out.map((x) => x.reason))).toEqual(new Set(['The batch is not Running']))
    expect(await rows()).toHaveLength(0)
  })
})

describe('never twice', () => {
  it('a second press the same day reminds nobody again', async () => {
    expect((await remind({ kind: 'class', mission_id: M4 })).queued).toBe(4)
    const again = await remind({ kind: 'class', mission_id: M4 })
    expect(again).toMatchObject({ queued: 0, already: 4, sample: null, first_at: null })
    expect(await rows()).toHaveLength(4)
    // Sent, or tried and failed, still counts: a failure may have gone.
    await q(`update st_reminders set status = 'sent', sent_at = now() where member_id = $1`, [PRIYA])
    await q(`update st_reminders set status = 'failed', error = 'No answer' where member_id = $1`, [ROHAN])
    expect((await remind({ kind: 'class', mission_id: M4 })).already).toBe(4)
  })

  it('a press, then the reminder by itself: nobody is written to twice', async () => {
    await switches({ class: true })
    expect((await remind({ kind: 'class', mission_id: M4 })).queued).toBe(4)
    expect(await queueDueReminders(env, at('2026-12-26', '17:30'))).toEqual({ queued: 0, left_out: 0 })
    expect(await rows()).toHaveLength(4)
  })

  it('the reminder by itself, then a press: only those it did not reach are added', async () => {
    await switches({ class: true })
    // By itself it goes to Priya and Sneha (paid); not to Rohan or the guest.
    expect((await queueDueReminders(env, at('2026-12-26', '17:30'))).queued).toBe(2)
    vi.setSystemTime(at('2026-12-26', '17:40'))
    const out = await remind({ kind: 'class', mission_id: M4 })
    expect(out).toMatchObject({ queued: 2, already: 2 })
    expect(names(await rows(`r.created_by is not null`))).toEqual(['Rohan Verma', 'Student 0002'])
  })

  it('an assignment pressed today is not also sent by itself today', async () => {
    const a3 = await workOf(M3)
    await switches({ assignment: true })
    // Monday 28 Dec is the day before Mission 3's assignment is due.
    const eve = at('2026-12-28', '11:00')
    vi.setSystemTime(eve)
    expect((await remind({ kind: 'assignment', assignment_id: a3, member_ids: [PRIYA] })).queued).toBe(1)
    const out = await queueDueReminders(env, eve)
    // Sneha only: Priya was reminded by a person today, and the others are not written to by themselves.
    expect(out.queued).toBe(1)
    expect((await rows(`r.created_by is null`)).map((r) => r.name)).toEqual(['Sneha Kapoor'])
    // And the other way round: a press after it adds nobody already reminded today.
    expect(await remind({ kind: 'assignment', assignment_id: a3, member_ids: [PRIYA, SNEHA] })).toMatchObject({ queued: 0, already: 2 })
  })

  it('a class that moved is another reminder: everyone is told the new time', async () => {
    expect((await remind({ kind: 'class', mission_id: M4 })).queued).toBe(4)
    await q(`update st_reminders set status = 'sent', sent_at = now() where member_id = $1`, [PRIYA])
    await q(`update st_missions set live_at = $2 where id = $1`, [M4, ts(at('2026-12-26', '21:30'))])
    const out = await remind({ kind: 'class', mission_id: M4 })
    expect(out).toMatchObject({ queued: 4, already: 0 })
    expect(out.sample).toContain('is today at 9:30 pm.')
    const made = await rows(`r.dedupe_key = 'class:${M4}:2026-12-26T21:30'`)
    expect(made).toHaveLength(4)
    // The rows for the old time are stopped by the last look, not sent with the wrong hour.
    const old = await rowOf(SNEHA, `r.dedupe_key = 'class:${M4}:2026-12-26T20:00'`)
    expect(await look(old)).toEqual({ send: false, why: 'The class was moved' })
  })
})

describe('the limits', () => {
  it('takes 300 at a press and says who waits for the next one', async () => {
    await crowd(320)
    const dry = await remind({ kind: 'class', mission_id: BIG_M, dry: true }, BIG)
    expect(dry.queued).toBe(300)
    expect(dry.left_out).toHaveLength(20)
    expect(dry.left_out[0]!.reason).toBe('Only 300 go at a time; send again for the rest')
    expect(await remind({ kind: 'class', mission_id: BIG_M }, BIG)).toEqual(dry)
    expect((await q<{ n: number }>(`select count(*)::int as n from st_reminders where status = 'queued'`))[0]!.n).toBe(300)
    // 300 at 17.5 s is 87 minutes: the last leaves about 4:27 pm.
    expect(dry.last_at).toBe(ts(NOW + 299 * 17_500))
    // The next press takes the rest, behind the 300 that wait.
    const next = await remind({ kind: 'class', mission_id: BIG_M }, BIG)
    expect(next).toMatchObject({ queued: 20, already: 300, left_out: [] })
    expect(next.first_at).toBe(ts(NOW + 300 * 17_500))
  })

  it('stops at 500 reminders a studio a day, and says so', async () => {
    await crowd(320)
    // 497 already went today from this studio, in whichever batch.
    await q(
      `insert into st_reminders (company_id, batch_id, member_id, kind, dedupe_key, body, status, expires_at, created_at)
       select m.company_id, m.batch_id, m.id, 'at_risk', 'old:' || k, 'x', 'sent', $2::timestamptz, $3::timestamptz
         from st_members m cross join generate_series(1, 2) k where m.batch_id = $1 order by m.name, k limit 497`,
      [BIG, ts(NOW + 3_600_000), ts(NOW - 3_600_000)],
    )
    const out = await remind({ kind: 'class', mission_id: M4 })
    expect(out.queued).toBe(3)
    expect(out.left_out).toEqual([
      { name: 'Nina Rao', reason: 'No mobile number' },
      { name: 'Student 0002', reason: "Today's limit of 500 reminders is reached" },
    ])
    expect((await state()).today).toEqual({ sent: 497, waiting: 3, did_not_go: 0, left_out: 0, limit: 500 })
    // Yesterday's do not count.
    await q(`update st_reminders set created_at = $1 where dedupe_key like 'old:%'`, [ts(at('2026-12-25', '23:00'))])
    expect((await remind({ kind: 'class', mission_id: M4 })).queued).toBe(1)
  })

  it('by itself, those over the day’s limit are kept as "left out" rows the page can count', async () => {
    await crowd(320)
    await switches({ class: true }, BIG)
    await q(
      `insert into st_reminders (company_id, batch_id, member_id, kind, dedupe_key, body, status, expires_at, created_at)
       select m.company_id, m.batch_id, m.id, 'at_risk', 'old:' || k, 'x', 'sent', $2::timestamptz, $3::timestamptz
         from st_members m cross join generate_series(1, 2) k where m.batch_id = $1 order by m.name, k limit 490`,
      [BIG, ts(NOW + 3_600_000), ts(NOW - 3_600_000)],
    )
    const t = at('2026-12-26', '17:30')
    expect(await queueDueReminders(env, t)).toEqual({ queued: 10, left_out: 310 })
    const left = await rows(`r.status = 'skipped'`)
    expect(left).toHaveLength(310)
    expect(new Set(left.map((r) => r.error))).toEqual(new Set(["The day's limit of 500 was reached"]))
    vi.setSystemTime(t)
    expect((await state(BIG)).today).toMatchObject({ sent: 490, waiting: 10, left_out: 310, limit: 500 })
    // The next tick neither lines them up again nor counts them twice.
    expect(await queueDueReminders(env, t + 5 * 60_000)).toEqual({ queued: 0, left_out: 0 })
  })

  it('sends one number at most two assignment reminders a day, in whichever batch', async () => {
    const [a1, a2, a3] = [await workOf(M1), await workOf(M2), await workOf(M3)]
    expect((await remind({ kind: 'assignment', assignment_id: a1, member_ids: [SNEHA] })).queued).toBe(1)
    expect((await remind({ kind: 'assignment', assignment_id: a2, member_ids: [SNEHA] })).queued).toBe(1)
    const third = await remind({ kind: 'assignment', assignment_id: a3, member_ids: [SNEHA, ROHAN] })
    expect(third.queued).toBe(1)
    expect(third.left_out).toEqual([{ name: 'Sneha Kapoor', reason: 'Already reminded about 2 assignments today' }])
    // A class reminder is not counted in the two.
    expect((await remind({ kind: 'class', mission_id: M4, member_ids: [SNEHA] })).queued).toBe(1)
  })

  it('lines up only as many as can leave before the class starts', async () => {
    await crowd(60)
    // Ten minutes to go; one every 17.5 s: 35 leave in time.
    vi.setSystemTime(TONIGHT - 10 * 60_000)
    const out = await remind({ kind: 'class', mission_id: BIG_M }, BIG)
    expect(out.queued).toBe(35)
    expect(out.left_out).toHaveLength(25)
    expect(new Set(out.left_out.map((x) => x.reason))).toEqual(new Set(['Would not reach them in time']))
    expect(new Date(out.last_at!).getTime()).toBeLessThan(TONIGHT)
    // What already waits is in front: a second batch's class reminder now fits nobody.
    const behind = await remind({ kind: 'class', mission_id: M4, dry: true })
    expect(behind.queued).toBe(0)
    // A studio that set a shorter pause fits more.
    await q(`update st_reminders set status = 'cancelled'`)
    await q(`update company_whatsapp set crew_gap_min_s = 5, crew_gap_max_s = 5`)
    expect((await remind({ kind: 'class', mission_id: BIG_M, dry: true }, BIG)).queued).toBe(60)
    // And the studio's own next free moment is where the line starts.
    await q(`update company_whatsapp set next_send_at = $1`, [ts(TONIGHT - 60_000)])
    expect((await remind({ kind: 'class', mission_id: BIG_M, dry: true }, BIG)).queued).toBe(12)
  })

  it('a press late at night goes for two hours; what would leave after that is not lined up', async () => {
    await crowd(30)
    const a3 = await workOf(M3)
    // 10:05 pm, a studio that waits five minutes between messages.
    vi.setSystemTime(at('2026-12-26', '22:05'))
    await q(`update company_whatsapp set crew_gap_min_s = 300, crew_gap_max_s = 300`)
    const waiting = (n: number) =>
      box.db!.exec(`
        delete from st_reminders;
        insert into st_reminders (company_id, batch_id, member_id, kind, dedupe_key, body, status, expires_at, created_at)
        select m.company_id, m.batch_id, m.id, 'at_risk', 'w', 'x', 'queued', '${ts(at('2026-12-27', '09:00'))}', '${ts(at('2026-12-26', '22:00'))}'
          from st_members m where m.batch_id = '${BIG}' order by m.name limit ${n};`)
    const dry = async () => {
      const out = await remind({ kind: 'assignment', assignment_id: a3, dry: true })
      return { queued: out.queued, late: out.left_out.filter((x) => x.reason === 'Would not reach them in time').length }
    }
    // Four students, the last at 10:20 pm: all go.
    expect(await dry()).toEqual({ queued: 4, late: 0 })
    // Behind 22 that wait they would leave at 11:55, 12:00, 12:05 and 12:10: the last is past the two hours, and before 8 am.
    await waiting(22)
    expect(await dry()).toEqual({ queued: 3, late: 1 })
    await waiting(30)
    expect(await dry()).toEqual({ queued: 0, late: 4 })
  })
})

describe('Stop the rest, and sending again', () => {
  it('stops what waits, keeps what went, and a new press puts the stopped rows back', async () => {
    await remind({ kind: 'class', mission_id: M4 })
    await remind({ kind: 'at_risk' })
    await q(`update st_reminders set status = 'sent', sent_at = now() where member_id = $1 and kind = 'class'`, [PRIYA])
    await q(`update st_reminders set attempts = 2, error = 'slow' where member_id = $1 and kind = 'class'`, [SNEHA])
    const before = await rowOf(SNEHA, `r.kind = 'class'`)

    const stop = await call<{ stopped: number }>(`/batches/${B7}/reminders/cancel`, 'POST', { kind: 'class' })
    expect(stop.body).toEqual({ stopped: 3 })
    expect((await rows(`r.kind = 'class'`)).map((r) => r.status).sort()).toEqual(['cancelled', 'cancelled', 'cancelled', 'sent'])
    // The at-risk ones were not asked to stop.
    expect((await rows(`r.kind = 'at_risk' and r.status = 'queued'`)).length).toBe(3)
    // Stopped rows are on no row of the page and in no count.
    const s = await state()
    expect(s.recent.filter((r) => r.kind === 'class').map((r) => r.status)).toEqual(['sent'])
    expect(s.today).toMatchObject({ sent: 1, waiting: 3 })

    // By itself nothing stopped is ever put back...
    await switches({ class: true })
    expect((await queueDueReminders(env, at('2026-12-26', '17:30'))).queued).toBe(0)
    // ...a person's press is: the same rows, new words, counted afresh.
    vi.setSystemTime(NOW + 20 * 60_000)
    await q(`update st_batches set join_url = 'https://zoom.us/j/999' where id = $1`, [B7])
    const again = await remind({ kind: 'class', mission_id: M4 })
    expect(again).toMatchObject({ queued: 3, already: 1 })
    expect(await rows(`r.kind = 'class'`)).toHaveLength(4)
    const after = await rowOf(SNEHA, `r.kind = 'class'`)
    expect(after.id).toBe(before.id)
    expect(after).toMatchObject({ status: 'queued', attempts: 0, error: null, created_by: OWNER })
    expect(new Date(after.created_at).getTime()).toBe(NOW + 20 * 60_000)
    expect(after.body).toContain('https://zoom.us/j/999')

    // With no kind, everything waiting in the batch stops; another batch's is not touched.
    await crowd(3)
    await remind({ kind: 'class', mission_id: BIG_M }, BIG)
    expect((await call<{ stopped: number }>(`/batches/${B7}/reminders/cancel`, 'POST', {})).body).toEqual({ stopped: 6 })
    expect((await rows(`r.batch_id = '${BIG}' and r.status = 'queued'`)).length).toBe(3)
  })

  it('says the studio’s words, by itself and pressed, and a change goes into what still waits (0352)', async () => {
    await q(`update st_batches set reminder_words = '{"language":"hi","hi":{"class":"आइए {{first_name}} {{time}}"}}' where id = $1`, [B7])
    expect((await remind({ kind: 'class', mission_id: M4, dry: true })).sample).toMatch(/^आइए \S+ .* बजे$/)
    expect((await remind({ kind: 'at_risk', dry: true })).sample).toMatch(/^नमस्ते/)
    await switches({ class: true })
    await queueDueReminders(env, at('2026-12-26', '17:30'))
    expect((await rowOf(SNEHA, `r.kind = 'class'`)).body).toMatch(/^आइए [\s\S]*STOP लिखकर भेजें।$/)
    await q(`update st_batches set reminder_words = '{}' where id = $1`, [B7])
  })

  it('stops only the class or the assignment it was asked about', async () => {
    const a3 = await workOf(M3)
    await remind({ kind: 'class', mission_id: M4 })
    await remind({ kind: 'assignment', assignment_id: a3 })
    const waiting = async (kind: string) => (await rows(`r.kind = '${kind}' and r.status = 'queued'`)).length
    const sums = [await waiting('class'), await waiting('assignment')]
    expect(sums.every((n) => n > 0)).toBe(true)
    const none = '99999999-9999-4999-8999-999999999999'
    expect((await call<{ stopped: number }>(`/batches/${B7}/reminders/cancel`, 'POST', { kind: 'assignment', assignment_id: none })).body).toEqual({ stopped: 0 })
    expect((await call<{ stopped: number }>(`/batches/${B7}/reminders/cancel`, 'POST', { kind: 'assignment', assignment_id: a3 })).body).toEqual({ stopped: sums[1] })
    expect([await waiting('class'), await waiting('assignment')]).toEqual([sums[0], 0])
  })

  it('a dry run of a put-back answers what the Send does', async () => {
    await remind({ kind: 'at_risk' })
    await q(`update st_reminders set status = 'skipped', error = 'Not sent in time'`)
    const dry = await remind({ kind: 'at_risk', dry: true })
    expect(dry.queued).toBe(3)
    expect((await rows(`r.status = 'queued'`)).length).toBe(0)
    expect(await remind({ kind: 'at_risk' })).toEqual(dry)
    expect((await rows(`r.status = 'queued'`)).length).toBe(3)
  })
})

describe('what the page reads', () => {
  it('says whether reminders can go, and why not', async () => {
    const ok = await state()
    expect(ok).toMatchObject({ available: true, why: null, reason: null, number: '+91 98111 12222', pause: { min: 15, max: 20 } })
    expect(ok.auto).toEqual({ class: false, assignment: false, at_risk: false })
    await switches({ class: true, at_risk: true })
    expect((await state()).auto).toEqual({ class: true, assignment: false, at_risk: true })

    await q(`update company_whatsapp set status = 'error', last_error = 'The phone is not linked'`)
    expect(await state()).toMatchObject({ available: false, why: 'not_sending', reason: 'The phone is not linked' })
    // The sheet still shows what would go; only Send is refused.
    expect((await remind({ kind: 'class', mission_id: M4, dry: true })).queued).toBe(4)
    const refused = await call(`/batches/${B7}/reminders`, 'POST', { kind: 'class', mission_id: M4 })
    expect(refused.status).toBe(409)
    expect(await rows()).toHaveLength(0)

    // ('plan' -- a plan that may not use a Wasender number -- is in reminders.test.ts: today every running plan may, 0347.)
    await q(`update company_whatsapp set status = 'connected', last_error = null, provider = 'meta', waba_id = '12345678'`)
    expect(await state()).toMatchObject({ available: false, why: 'official' })
    expect((await call(`/batches/${B7}/reminders`, 'POST', { kind: 'class', mission_id: M4, dry: true })).status).toBe(409)

    await q(`delete from company_whatsapp`)
    expect(await state()).toMatchObject({ available: false, why: 'no_number', number: null, pause: { min: 15, max: 20 } })
    expect((await call(`/batches/${B7}/reminders`, 'POST', { kind: 'class', mission_id: M4 })).status).toBe(409)
  })

  it('lists the batch’s last 24 hours, newest first, each with what it was about', async () => {
    const a3 = await workOf(M3)
    await remind({ kind: 'assignment', assignment_id: a3, member_ids: [ROHAN] })
    vi.setSystemTime(NOW + 60_000)
    await remind({ kind: 'class', mission_id: M4, member_ids: [SNEHA] })
    vi.setSystemTime(NOW + 80_000)
    await remind({ kind: 'class', mission_id: M4, member_ids: [PRIYA] })
    vi.setSystemTime(NOW + 120_000)
    await remind({ kind: 'at_risk', member_ids: [SNEHA] })
    await q(`update st_reminders set status = 'failed', error = 'The number is not on WhatsApp' where member_id = $1 and kind = 'class'`, [SNEHA])
    await q(`update st_reminders set status = 'sent', sent_at = $2 where member_id = $1 and kind = 'class'`, [PRIYA, ts(NOW + 90_000)])
    const s = await state()
    expect(s.recent.map((r) => [r.kind, r.member_id, r.status, r.target_id, r.why])).toEqual([
      ['at_risk', SNEHA, 'queued', B7, null],
      ['class', PRIYA, 'sent', M4, null],
      ['class', SNEHA, 'failed', M4, 'The number is not on WhatsApp'],
      ['assignment', ROHAN, 'queued', a3, null],
    ])
    expect(new Date(s.recent[1]!.at).getTime()).toBe(NOW + 90_000)
    expect(s.today).toEqual({ sent: 1, waiting: 2, did_not_go: 1, left_out: 0, limit: 500 })
    // The coach writes the mission's own assignment: the automatic one is replaced, and the row is still about it.
    await q(`delete from st_assignments where id = $1`, [a3])
    const [mine] = await q<{ id: string }>(
      `insert into st_assignments (company_id, batch_id, mission_id, kind, title, instructions) values ($1, $2, $3, 'weekly', 'Mine', 'Do it') returning id`,
      [STUDIO, B7, M3],
    )
    expect((await state()).recent.find((r) => r.kind === 'assignment')!.target_id).toBe(mine!.id)
    // Another batch's page sees the studio's day, and none of these rows.
    const other = await state(BIG)
    expect(other.recent).toEqual([])
    expect(other.today.waiting).toBe(2)
    // Older than a day: gone from the rows.
    vi.setSystemTime(NOW + 25 * 3_600_000)
    expect((await state()).recent).toEqual([])
  })
})

describe('reminders that go by themselves', () => {
  const T = at('2026-12-26', '17:30')

  it('the class: from three hours before, only where switched on, only to numbers the studio knows', async () => {
    // Off until switched on.
    expect(await queueDueReminders(env, T)).toEqual({ queued: 0, left_out: 0 })
    await switches({ class: true })
    // 4:30 pm is more than three hours before; 7:40 pm is inside the last half hour.
    expect((await queueDueReminders(env, at('2026-12-26', '16:30'))).queued).toBe(0)
    expect((await queueDueReminders(env, at('2026-12-26', '19:40'))).queued).toBe(0)
    // The guest signed in from a number typed on the join link: not by itself. Rohan is neither paid nor seen.
    expect(await queueDueReminders(env, T)).toEqual({ queued: 2, left_out: 0 })
    const made = await rows()
    expect(names(made)).toEqual(['Priya Shah', 'Sneha Kapoor'])
    expect(made.every((r) => r.created_by === null && r.dedupe_key === `class:${M4}:2026-12-26T20:00`)).toBe(true)
    expect(new Date(made[0]!.expires_at).getTime()).toBe(TONIGHT)
    expect(made[0]!.body).toBe(
      `Hi Priya, Mission 4 · Albums that sell is today at 8 pm.\nJoin the live class here:\nhttps://zoom.us/j/777?pwd=batch\nYour app:\nhttps://app.test/success?j=JOINR777\n${STOP_LINE}`,
    )
    // Five minutes later the same students are not read again.
    expect((await queueDueReminders(env, T + 5 * 60_000)).queued).toBe(0)
    // A student the studio's own list signed in is written to; one seen by Zoom too.
    await q(`update st_members set linked_at = now() where id = $1`, [ROHAN])
    await came(GUEST, M1)
    expect((await queueDueReminders(env, T + 10 * 60_000)).queued).toBe(2)
  })

  it('the class: not for a studio that is not sending, a batch that is not Running, or a number that said STOP', async () => {
    await switches({ class: true })
    await q(`update company_whatsapp set status = 'error'`)
    expect((await queueDueReminders(env, T)).queued).toBe(0)
    await q(`update company_whatsapp set status = 'connected', provider = 'meta', waba_id = '12345678'`)
    expect((await queueDueReminders(env, T)).queued).toBe(0)
    await q(`update company_whatsapp set provider = 'wasender', waba_id = null`)
    await q(`update st_batches set status = 'draft' where id = $1`, [B7])
    expect((await queueDueReminders(env, T)).queued).toBe(0)
    await q(`update st_batches set status = 'active', open_signin = false where id = $1`, [B7])
    await q(`update st_members set no_reminders_at = now(), no_reminders_by = 'admin' where id = $1`, [PRIYA])
    expect((await queueDueReminders(env, T)).queued).toBe(1)
    expect(names(await rows())).toEqual(['Sneha Kapoor'])
  })

  it('made only between 8 am and 8 pm India time', async () => {
    await switches({ class: true, assignment: true, at_risk: true })
    await q(`update st_missions set live_at = $2 where id = $1`, [M4, ts(at('2026-12-26', '22:30'))])
    expect(await queueDueReminders(env, at('2026-12-26', '20:10'))).toEqual({ queued: 0, left_out: 0 })
    await q(`update st_missions set live_at = $2 where id = $1`, [M4, ts(at('2026-12-27', '09:00'))])
    expect(await queueDueReminders(env, at('2026-12-27', '07:30'))).toEqual({ queued: 0, left_out: 0 })
    // From 8 am the class reminder goes; the other two wait for 10.
    expect((await queueDueReminders(env, at('2026-12-27', '08:05'))).queued).toBe(2)
    expect((await rows()).every((r) => r.kind === 'class')).toBe(true)
  })

  it('the assignment: the day before each student’s own deadline, from 10 am, once', async () => {
    const a3 = await workOf(M3)
    await switches({ assignment: true })
    await sent(PRIYA, a3)
    await q(`update st_members set paid = true where id = $1`, [ROHAN])
    // Rohan joined on Saturday: his four days end on Wed 30 Dec, not Tue 29.
    await q(`update st_members set created_at = $2 where id = $1`, [ROHAN, ts(NOW - 3_600_000)])
    // (Mission 4's own assignment is given a later date, to keep this about one assignment.)
    await q(`update st_assignments set due_at = $2 where mission_id = $1`, [M4, ts(at('2027-01-09', '23:59'))])
    // Sunday: nobody's eve. Monday 9 am: too early.
    expect((await queueDueReminders(env, at('2026-12-27', '11:00'))).queued).toBe(0)
    await switches({ assignment: true })
    expect((await queueDueReminders(env, at('2026-12-28', '09:30'))).queued).toBe(0)
    // Monday 11 am: Sneha (due Tue). Priya has sent it.
    expect((await queueDueReminders(env, at('2026-12-28', '11:00'))).queued).toBe(1)
    const sneha = await rowOf(SNEHA)
    expect(sneha).toMatchObject({ kind: 'assignment', dedupe_key: `assignment:m:${M3}:eve`, assignment_id: a3, mission_id: M3, created_by: null })
    expect(new Date(sneha.expires_at).getTime()).toBe(at('2026-12-29', '23:59'))
    expect(sneha.body).toBe(
      `Hi Sneha, your Mission 3 assignment is still to send. It is due Tue 29 Dec. Send it here:\nhttps://app.test/success?j=JOINR777&next=/success/app/work/${a3}/send\n${STOP_LINE}`,
    )
    // The batch is looked at once an hour: a second tick in the hour does not load it again.
    const [b] = await q<{ reminders_checked_at: string | null }>(`select reminders_checked_at from st_batches where id = $1`, [B7])
    expect(b!.reminders_checked_at).not.toBeNull()
    await q(`delete from st_reminders`)
    expect((await queueDueReminders(env, at('2026-12-28', '11:05'))).queued).toBe(0)
    // Tuesday is Rohan's eve; Sneha's own key is taken, so she is not reminded again.
    await switches({ assignment: true })
    await q(
      `insert into st_reminders (company_id, batch_id, member_id, kind, mission_id, assignment_id, dedupe_key, body, status, expires_at, created_at)
       values ($1, $2, $3, 'assignment', $4, $5, $6, 'x', 'sent', $7, $8)`,
      [STUDIO, B7, SNEHA, M3, a3, `assignment:m:${M3}:eve`, ts(at('2026-12-29', '23:59')), ts(at('2026-12-28', '11:00'))],
    )
    // He owes all three assignments and all three are due on his own day: by itself too, a number gets two a day.
    expect((await queueDueReminders(env, at('2026-12-29', '10:30'))).queued).toBe(2)
    const his = await rows(`r.member_id = '${ROHAN}'`)
    expect(his).toHaveLength(2)
    expect(his.every((r) => r.body.includes('It is due Wed 30 Dec.') && r.dedupe_key.endsWith(':eve'))).toBe(true)
    expect(await rows(`r.member_id = '${SNEHA}' and r.status = 'queued'`)).toHaveLength(0)
  })

  it('the assignment: never one that is not open yet', async () => {
    await switches({ assignment: true })
    // Mission 5's assignment given its own early deadline: its eve is today, but its class has not run.
    await q(`update st_assignments set due_at = $2 where mission_id = $1`, [M5, ts(at('2026-12-27', '23:59'))])
    expect((await queueDueReminders(env, NOW)).queued).toBe(0)
    // Opened by hand, it is reminded about.
    await q(`update st_assignments set opens_at = $2 where mission_id = $1`, [M5, ts(NOW - 3_600_000)])
    await switches({ assignment: true })
    expect((await queueDueReminders(env, NOW)).queued).toBe(2)
  })

  it('at risk: once, the day after the second class missed', async () => {
    await switches({ at_risk: true })
    await q(`update st_members set paid = true where id = $1`, [ROHAN])
    // Sneha missed Missions 2 and 3 (and came to 1). Rohan has missed all three: he is not written to by itself.
    expect(await queueDueReminders(env, NOW)).toEqual({ queued: 1, left_out: 0 })
    const row = await rowOf(SNEHA)
    expect(row).toMatchObject({ kind: 'at_risk', dedupe_key: `at_risk:${M2}`, created_by: null, mission_id: null })
    expect(new Date(row.expires_at).getTime()).toBe(NOW + 24 * 3_600_000)
    expect(row.body).toBe(
      `Hi Sneha, we missed you at the last two live classes of Wedding Photography Mastery. A recording is waiting in your app:\nhttps://app.test/success?j=JOINR777\nSee you at the next live class!\n${STOP_LINE}`,
    )
    // She misses the next class too: the same run, so nothing more by itself.
    await q(`update st_reminders set status = 'sent', created_at = $1`, [ts(NOW)])
    await q(`update st_missions set attendance_source = 'csv' where id = $1`, [M4])
    await came(PRIYA, M4)
    await switches({ at_risk: true })
    expect((await queueDueReminders(env, at('2026-12-27', '11:00'))).queued).toBe(0)
  })

  it('at risk: held back while it could be untrue', async () => {
    await switches({ at_risk: true })
    const again = async (t: number) => {
      await q(`update st_batches set reminders_checked_at = null`)
      return (await queueDueReminders(env, t)).queued
    }
    // Before 10 am the day after: not yet (class reminders start at 8, this one at 10).
    expect(await again(at('2026-12-26', '09:30'))).toBe(0)
    // A Zoom name nobody has linked at one of the two classes: she may have been there.
    await q(`insert into st_attendance (company_id, mission_id, zoom_name, minutes) values ($1, $2, 'Redmi Note 9', 100)`, [STUDIO, M2])
    expect(await again(NOW)).toBe(0)
    await q(`update st_attendance set matched_by = 'ignored' where zoom_name = 'Redmi Note 9'`)
    // No live class still to come: "See you at the next live class!" would be untrue.
    await q(`update st_missions set live_at = null where id in ($1, $2)`, [M4, M5])
    expect(await again(NOW)).toBe(0)
    await q(`update st_missions set live_at = $2 where id = $1`, [M5, ts(at('2027-01-02', '20:00'))])
    await q(`update st_missions set live_at = $2 where id = $1`, [M4, ts(TONIGHT)])
    // Once tonight's class has begun, it is that class that decides.
    expect(await again(at('2026-12-26', '20:00') - 60_000 * 61)).toBe(1)
    await q(`delete from st_reminders`)
    expect(await again(at('2026-12-27', '10:30'))).toBe(0)
    // Switched off: nothing.
    await switches({ at_risk: false, assignment: true })
    expect(await again(NOW)).toBe(0)
  })
})

describe('the last look, the moment a reminder goes', () => {
  const classRow = async (member = PRIYA, byItself = false) => {
    if (byItself) {
      await switches({ class: true })
      await queueDueReminders(env, at('2026-12-26', '17:30'))
    } else await remind({ kind: 'class', mission_id: M4 })
    return rowOf(member, `r.kind = 'class'`)
  }

  it('makes the words again from the class, the batch and the student as they are now', async () => {
    const row = await classRow()
    expect(await look(row)).toEqual({ send: true, to: '919876543210', body: row.body })
    // The Zoom link was corrected, the join link replaced, the name fixed, the title changed.
    await q(`update st_missions set join_url = 'https://zoom.us/j/444?pwd=new', title = 'Albums' where id = $1`, [M4])
    await q(`update st_batches set join_code = 'NEWCODE9' where id = $1`, [B7])
    await q(`update st_members set name = 'Priyanka Shah', phone_norm = '9812345678' where id = $1`, [PRIYA])
    expect(await look(row)).toEqual({
      send: true,
      to: '919812345678',
      body: 'Hi Priyanka, Mission 4 · Albums is today at 8 pm.\nJoin the live class here:\nhttps://zoom.us/j/444?pwd=new\nYour app:\nhttps://app.test/success?j=NEWCODE9',
    })
    // With no address set, the app's own.
    const bare = await withService(env, (sql) => lookAgain(sql, { ...env, APP_URL: '' }, row, NOW))
    expect(bare.send && bare.body).toContain('\nhttps://studioautopilot.in/success?j=NEWCODE9')
  })

  it('a reminder that went by itself ends with the STOP line, and stops when its switch is off', async () => {
    const row = await classRow(PRIYA, true)
    const ok = await look(row, at('2026-12-26', '17:31'))
    expect(ok.send && ok.body.endsWith(`\n${STOP_LINE}`)).toBe(true)
    await switches({ class: false, assignment: true })
    expect(await look(row)).toEqual({ send: false, why: 'Switched off' })
    // A pressed one does not look at the switch.
    await q(`update st_reminders set created_by = $1`, [OWNER])
    expect((await look({ ...row, created_by: OWNER })).send).toBe(true)
  })

  it('skips a student who is removed, has no number, said STOP, or can no longer open the app', async () => {
    const row = await classRow(SNEHA)
    const skip = async (sqlText: string, undo: string) => {
      await q(sqlText, [SNEHA])
      const out = await look(row)
      await q(undo, [SNEHA])
      return out
    }
    expect(await skip(`update st_members set archived_at = now() where id = $1`, `update st_members set archived_at = null where id = $1`)).toEqual({ send: false, why: 'Removed from the batch' })
    expect(await skip(`update st_members set phone_norm = null where id = $1`, `update st_members set phone_norm = '9000000001' where id = $1`)).toEqual({ send: false, why: 'No mobile number' })
    expect(await skip(`update st_members set no_reminders_at = now(), no_reminders_by = 'student' where id = $1`, `update st_members set no_reminders_at = null, no_reminders_by = null where id = $1`)).toEqual({
      send: false,
      why: 'Asked for no WhatsApp reminders',
    })
    // STOP said on another row of the same number, in another batch, holds here too.
    await q(`insert into st_members (id, company_id, batch_id, name, phone_norm, no_reminders_at, no_reminders_by) values ($1, $2, $3, 'S', '9000000001', now(), 'student')`, [id('c7'), STUDIO, BIG])
    expect(await look(row)).toEqual({ send: false, why: 'Asked for no WhatsApp reminders' })
    await q(`delete from st_members where id = $1`, [id('c7')])
    // Shut out since it was lined up: no Zoom link for them.
    const rohan = await rowOf(ROHAN, `r.kind = 'class'`)
    expect((await look(rohan)).send).toBe(true)
    await q(`update st_batches set open_signin = false where id = $1`, [B7])
    expect(await look(rohan)).toEqual({ send: false, why: 'Cannot open the app yet' })
    expect((await look(row)).send).toBe(true)
    await q(`update st_batches set open_signin = true, status = 'finished' where id = $1`, [B7])
    expect(await look(row)).toEqual({ send: false, why: 'The batch is not Running' })
  })

  it('skips a class that moved, started, or is gone', async () => {
    const row = await classRow()
    expect(await look(row, TONIGHT)).toEqual({ send: false, why: 'The class has started' })
    await q(`update st_missions set live_at = $2 where id = $1`, [M4, ts(at('2026-12-26', '20:30'))])
    expect(await look(row)).toEqual({ send: false, why: 'The class was moved' })
    await q(`update st_missions set live_at = null where id = $1`, [M4])
    expect(await look(row)).toEqual({ send: false, why: 'The class was moved' })
    await q(`delete from st_missions where id = $1`, [M4])
    const gone = await rowOf(PRIYA, `r.kind = 'class'`)
    // The row outlives its class: it is the record of who was reminded.
    expect(gone.mission_id).toBeNull()
    expect(await look(gone)).toEqual({ send: false, why: 'The class was removed' })
  })

  it('an assignment: sent meanwhile, asked to send again, replaced, and each student’s own deadline', async () => {
    const a3 = await workOf(M3)
    await remind({ kind: 'assignment', assignment_id: a3 })
    const row = await rowOf(SNEHA)
    const link = `https://app.test/success?j=JOINR777&next=/success/app/work/${a3}/send`
    expect(await look(row)).toEqual({ send: true, to: '919000000001', body: `Hi Sneha, your Mission 3 assignment is still to send. It is due Tue 29 Dec. Send it here:\n${link}` })
    // The deadline has passed by the time it goes: the words say so.
    const late = await look(row, at('2026-12-30', '09:00'))
    expect(late.send && late.body).toContain('It was due Tue 29 Dec, and you can still send it.')
    // The batch gives more days now: her own deadline moves with it.
    await q(`update st_batches set settings = '{"deadline_days": 6}' where id = $1`, [B7])
    const more = await look(row)
    expect(more.send && more.body).toContain('It is due Thu 31 Dec.')
    await sent(SNEHA, a3)
    expect(await look(row)).toEqual({ send: false, why: 'Sent it meanwhile' })
    await q(`update st_submissions set status = 'passed' where member_id = $1`, [SNEHA])
    expect(await look(row)).toEqual({ send: false, why: 'Sent it meanwhile' })
    await q(`update st_submissions set status = 'needs_redo' where member_id = $1`, [SNEHA])
    expect(await look(row)).toEqual({ send: true, to: '919000000001', body: `Hi Sneha, please send your Mission 3 assignment again. The note on what to change is in your app:\n${link}` })
    // Closed again by its own opening time.
    await q(`update st_assignments set opens_at = $2 where id = $1`, [a3, ts(NOW + 86400000)])
    expect(await look(row)).toEqual({ send: false, why: 'The assignment is not open yet' })
    // Replaced by the coach's own: the row stays, about nothing that can be sent to.
    await q(`delete from st_assignments where id = $1`, [a3])
    const orphan = await rowOf(ROHAN)
    expect(orphan).toMatchObject({ assignment_id: null, mission_id: M3 })
    expect(await look(orphan)).toEqual({ send: false, why: 'The assignment was removed or replaced' })
  })

  it('at risk: not once they came back, or hold a certificate', async () => {
    await remind({ kind: 'at_risk' })
    const row = await rowOf(SNEHA)
    expect(await look(row)).toEqual({ send: true, to: '919000000001', body: row.body })
    // Mission 2 got its recording since: the words speak of both.
    await q(`update st_missions set recording_url = 'https://youtu.be/rec2' where id = $1`, [M2])
    const both = await look(row)
    expect(both.send && both.body).toContain('The recordings are waiting in your app:\nhttps://app.test/success?j=JOINR777\n')
    // Her Zoom name was linked after all: she was at Mission 3.
    await came(SNEHA, M3)
    expect(await look(row)).toEqual({ send: false, why: 'No longer at risk' })
    const rohan = await rowOf(ROHAN)
    expect((await look(rohan)).send).toBe(true)
    await q(
      `insert into st_certificates (company_id, batch_id, member_id, number, code, name, program_name, batch_name)
       values ($1, $2, $3, 'WPM-0003', 'ABCDEFGH25', 'Rohan Verma', 'Wedding Photography Mastery', 'Batch 7')`,
      [STUDIO, B7, ROHAN],
    )
    expect(await look(rohan)).toEqual({ send: false, why: 'Holds a certificate' })
  })
})
