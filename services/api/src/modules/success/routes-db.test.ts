import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite, type Transaction } from '@electric-sql/pglite'
import { Hono, type Context, type Next } from 'hono'
import type { TransactionSql } from 'postgres'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveAccess, type AccessInput } from '@ipc/permissions'
import { stCertificateDoc, stCertificateRow, stQueuePage, stStudentState, stVerify, type StStudentState, stCertificateDocs } from '@ipc/contracts'
import type { AppEnv, AuthContext } from '../../context'
import type * as DbModule from '../../lib/db'
import type { MessagesClient } from '../../lib/quotation-reader'
import { errorHandler } from '../../middleware/errors'
import { requestId } from '../../middleware/request-id'

/**
 * The Success Tracker's own routes (assignments, sends, certificates, the
 * student's sign-in) run as written against every migration in PGlite, with
 * row security on for the studio's people. Only the auth middleware, the
 * postgres.js driver and API-A's attendance module are stand-ins: the
 * driver's `sql` tag runs each statement on one PGlite transaction, as the
 * signed-in person (withUser) or as the service (withService).
 */
const migDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..', 'supabase', 'migrations')

const OWNER = 'f3430000-0000-4000-8000-000000000001'
const OTHER = 'f3430000-0000-4000-8000-000000000002'
const STUDIO = 'f3430000-0000-4000-8000-0000000000aa'
const ELSEWHERE = 'f3430000-0000-4000-8000-0000000000bb'
const PROGRAM = 'f3430000-0000-4000-8000-0000000000a1'
const B7 = 'f3430000-0000-4000-8000-0000000000a7'
const B8 = 'f3430000-0000-4000-8000-0000000000a8'
const BX = 'f3430000-0000-4000-8000-0000000000b7'
const PRIYA = 'f3430000-0000-4000-8000-0000000000c1'
const ROHAN = 'f3430000-0000-4000-8000-0000000000c2'
const SNEHA = 'f3430000-0000-4000-8000-0000000000c3'
const STRANGER = 'f3430000-0000-4000-8000-0000000000c9'

const box = vi.hoisted(() => ({
  db: null as PGlite | null,
  /** Set to make the database fail for the service, as an outage would. */
  down: false,
  relinked: [] as { batch: string; by: string }[],
}))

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
    withService: vi.fn(async (_env: unknown, fn: (s: TransactionSql) => unknown) => {
      if (box.down) throw Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' })
      return box.db!.transaction(async (tx) => {
        await tx.exec('set local role service_role')
        return fn(txSql(tx))
      })
    }),
  }
})

// API-A's module: here only its call is of interest (after a self-join, by phone and email alone).
vi.mock('./attendance', () => ({
  relinkUnmatched: vi.fn(async (_sql: unknown, batch: string, by: string) => {
    box.relinked.push({ batch, by })
    return 0
  }),
}))

const PEOPLE: Record<string, { userId: string; companyId: string; input: AccessInput }> = {
  owner: { userId: OWNER, companyId: STUDIO, input: { role: 'super_admin', isOwner: true } },
  other: { userId: OTHER, companyId: ELSEWHERE, input: { role: 'super_admin', isOwner: true } },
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
const { assignmentsRoutes } = await import('./routes-assignments')
const { certificatesRoutes } = await import('./routes-certificates')
const { studentRouter, resetSignInLimits, SIGN_IN_CAPS } = await import('./routes-student')
const { sendCounts } = await import('./routes-student-work')
const { aiCheckDeps, aiCounts, rerunStaleChecks, COACH_WILL_CHECK } = await import('./ai-check')
const { afterChange, sweepGraduations } = await import('./certificates')

const app = new Hono<AppEnv>()
app.use('*', requestId)
app.use('/success/*', requireAuth)
app.route('/success', assignmentsRoutes)
app.route('/success', certificatesRoutes)
app.route('/public', studentRouter)
app.onError(errorHandler)
const env = { ENVIRONMENT: 'test', APP_URL: 'https://app.test/' } as AppEnv['Bindings']

const q = async <T>(text: string, params: unknown[] = []) => (await box.db!.query<T>(text, params)).rows
const iso = (v: string) => {
  let s = v.replace(' ', 'T')
  const m = s.match(/([+-]\d{2})(\d{2})?$/)
  if (m && m.index !== undefined) s = s.slice(0, m.index) + m[1] + ':' + (m[2] ?? '00')
  return s
}

interface Reply<T = Record<string, unknown>> {
  status: number
  body: T & { error?: string }
  headers: Headers
}
async function call<T = Record<string, unknown>>(path: string, init: RequestInit & { ip?: string } = {}): Promise<Reply<T>> {
  const headers = new Headers(init.headers)
  if (init.ip) headers.set('X-Forwarded-For', init.ip)
  const res = await app.request(path, { ...init, headers }, env)
  const text = await res.text()
  let body: unknown = {}
  try {
    body = text ? JSON.parse(text) : {}
  } catch {
    body = { raw: text }
  }
  return { status: res.status, body: body as T & { error?: string }, headers: res.headers }
}
const admin = <T = Record<string, unknown>>(path: string, method = 'GET', body?: unknown, who = 'owner') =>
  call<T>(`/success${path}`, {
    method,
    headers: { 'x-test-person': who, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const student = <T = Record<string, unknown>>(token: string, path: string, method = 'GET', body?: unknown, extra: Record<string, string> = {}) =>
  call<T>(`/public/success${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json', 'X-Success-Client': '2', ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

let ipSeq = 0
const freshIp = () => `198.51.100.${(ipSeq++ % 200) + 1}`
async function signIn(phone: string, extra: Record<string, unknown> = {}, ip = freshIp()): Promise<Reply<{ status?: string; token?: string; batch_id?: string; batches?: unknown[]; known?: boolean }>> {
  return call('/public/success/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone, ...extra }), ip })
}
async function tokenOf(phone: string): Promise<string> {
  const r = await signIn(phone)
  expect(r.body.status).toBe('ok')
  return r.body.token!
}
/** A phone that signed in before a name was asked on the way in: its session, stored as sign-in stores one. */
async function signedInBefore(memberId: string): Promise<string> {
  const token = randomUUID() + randomUUID()
  await q(`insert into st_sessions (company_id, member_id, token_hash) select company_id, id, $2 from st_members where id = $1`, [
    memberId,
    createHash('sha256').update(token).digest('hex'),
  ])
  return token
}

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 3])
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 1])
const PDF = new TextEncoder().encode('%PDF-1.7 tiny')
const file = (bytes: Uint8Array, type: string, name = 'x') => new File([bytes], name, { type })

async function send(
  token: string,
  assignmentId: string,
  parts: { files?: File[]; links?: string[]; note?: string; send_id?: string } = { note: 'Here is my work' },
): Promise<Reply<{ ok?: boolean; status?: string }>> {
  const form = new FormData()
  for (const f of parts.files ?? []) form.append('photos', f)
  for (const l of parts.links ?? []) form.append('links', l)
  if (parts.note) form.set('note', parts.note)
  if (parts.send_id) form.set('send_id', parts.send_id)
  return call(`/public/success/assignments/${assignmentId}/submit`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'X-Success-Client': '2' },
    body: form,
    ip: freshIp(),
  })
}

/** The automatic assignment of a batch's mission, by its number. */
async function assignmentOf(batch: string, mission: number): Promise<string> {
  const [r] = await q<{ id: string }>(
    `select a.id from st_assignments a join st_missions m on m.id = a.mission_id where m.batch_id = $1 and m.number = $2`,
    [batch, mission],
  )
  return r!.id
}

function fakeAi(answer: Record<string, unknown> | Error, seen: unknown[] = []): MessagesClient {
  return {
    beta: {
      messages: {
        create: (async (req: unknown) => {
          seen.push(req)
          if (answer instanceof Error) throw answer
          return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(answer) }] }
        }) as unknown as MessagesClient['beta']['messages']['create'],
      },
    },
  }
}
/** Wait for work the route left running behind its answer (the AI check). */
async function until(check: () => Promise<boolean>, ms = 5000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await check()) return
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error('still waiting')
}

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
      ('f3430000-0000-4000-8000-0000000000b1', '${ELSEWHERE}', 'Other course', 'Tracker');
    -- Batch 7: two missions, both run and recorded; the certificate's design has been saved. It takes new numbers at the plain address.
    insert into st_batches (id, company_id, program_id, name, status, mission_count, bare_join, join_code, certificate) values
      ('${B7}', '${STUDIO}', '${PROGRAM}', 'Batch 7', 'active', 2, true, 'JOINB777', '{"title":"Certificate of Completion"}'),
      ('${B8}', '${STUDIO}', '${PROGRAM}', 'Batch 8', 'active', 2, false, 'JOINB888', '{}'),
      ('${BX}', '${ELSEWHERE}', 'f3430000-0000-4000-8000-0000000000b1', 'Their batch', 'active', 1, false, 'JOINBXXX', '{"title":"Theirs"}');
    insert into st_missions (company_id, batch_id, number, title, live_at, duration_min, attendance_source) values
      ('${STUDIO}', '${B7}', 1, 'Light', now() - interval '10 days', 120, 'csv'),
      ('${STUDIO}', '${B7}', 2, 'Albums', now() - interval '3 days', 120, 'csv'),
      ('${STUDIO}', '${B8}', 1, 'Light', now() + interval '4 days', 120, null),
      ('${ELSEWHERE}', '${BX}', 1, 'Theirs', now() - interval '3 days', 120, 'csv');
    insert into st_members (id, company_id, batch_id, name, phone_norm, source, paid, created_at) values
      ('${PRIYA}', '${STUDIO}', '${B7}', 'PRIYA SHAH', '9876543210', 'sheet', true, now() - interval '30 days'),
      ('${ROHAN}', '${STUDIO}', '${B7}', 'Rohan Verma', '9811122233', 'sheet', false, now() - interval '30 days'),
      ('${SNEHA}', '${STUDIO}', '${B7}', 'Sneha Kapoor', '9000000001', 'sheet', true, now() - interval '30 days'),
      ('${STRANGER}', '${ELSEWHERE}', '${BX}', 'Someone Else', '9000000009', 'sheet', true, now() - interval '30 days');
    -- The assignments were made with their missions, long before the deadlines (4 days after each live) passed.
    update st_assignments set created_at = now() - interval '30 days';
  `)
  box.db = db
}, 300_000)

beforeEach(() => {
  resetSignInLimits()
  // Small caps, to see that each holds; the real ones are far above any class.
  Object.assign(SIGN_IN_CAPS, { perNumber: 10, unknown: 8, joins: 10, joinsByLink: 60 })
  sendCounts.clear()
  aiCounts.clear()
  box.relinked = []
  box.down = false
})
afterEach(() => {
  aiCheckDeps.client = null
  aiCheckDeps.fetch = null
})

const UUID = (n: number) => `5e9d0000-0000-4000-8000-${String(n).padStart(12, '0')}`
const sub = async (member: string, assignment: string) =>
  (
    await q<{
      id: string
      status: string
      attempts: number
      files: string[]
      files_meta: { name: string; mime: string; size: number }[]
      files_removed: number
      files_removed_at: string | null
      last_send_id: string | null
      ai_score: number | null
      ai_summary: string | null
      ai_error: string | null
      on_time: boolean
      submitted_at: string
      decided_at: string | null
      reviewed_by: string | null
    }>(`select * from st_submissions where member_id = $1 and assignment_id = $2`, [member, assignment])
  )[0]
const certOf = async (member: string) =>
  (
    await q<{ id: string; number: string; code: string; name: string; name_before: string | null; name_fixes: number; issued_by: string | null; revoked_at: string | null; revoke_reason: string | null }>(
      `select * from st_certificates where member_id = $1`,
      [member],
    )
  )[0]
/**
 * A certificate as one printed before names were asked could read: under the
 * list's stand-in. Nothing makes one now, so it is written as it would stand.
 */
async function printedBefore(member: string, name: string) {
  await q(
    `insert into st_certificates (company_id, batch_id, member_id, number, code, name, program_name, batch_name)
     select m.company_id, m.batch_id, m.id, 'OLD-' || right(m.phone_norm, 4), st_code(10), $2, 'Wedding Photography Mastery', b.name
       from st_members m join st_batches b on b.id = m.batch_id where m.id = $1`,
    [member, name],
  )
}
const nameOf = async (member: string) => (await q<{ name: string }>(`select name from st_members where id = $1`, [member]))[0]!.name
const studioFiles = async () => (await q<{ n: number }>(`select count(*)::int as n from files where company_id = $1`, [STUDIO]))[0]!.n
/** A student put straight into a batch, with every mission of it already sent (waiting for the coach). */
async function finished(batch: string, name: string, phone: string, paid: boolean, only?: number): Promise<string> {
  const [m] = await q<{ id: string }>(
    `insert into st_members (company_id, batch_id, name, phone_norm, source, paid, created_at)
     values ($1, $2, $3, $4, 'sheet', $5, now() - interval '30 days') returning id`,
    [STUDIO, batch, name, phone, paid],
  )
  await q(
    `insert into st_submissions (company_id, assignment_id, member_id, note, status)
     select a.company_id, a.id, $2, 'done', 'needs_review' from st_assignments a
       left join st_missions m on m.id = a.mission_id
      where a.batch_id = $1 and ($3::int is null or m.number = $3)`,
    [batch, m!.id, only ?? null],
  )
  return m!.id
}

describe('signing in', () => {
  it('signs a known number in, and answers a database that cannot be read with "try again", never "sign in again"', async () => {
    const t = await tokenOf('+91 98765 43210')
    const me = await student<StStudentState>(t, '/me')
    expect(me.status).toBe(200)
    expect(stStudentState.parse(me.body).me).toMatchObject({ first_name: 'PRIYA', phone_masked: '•••••• 3210' })
    expect((await student('x'.repeat(30), '/me')).status).toBe(401)
    box.down = true
    const hiccup = await student(t, '/me')
    expect(hiccup.status).toBe(503)
    expect(hiccup.body.error).toMatch(/Try again/)
    box.down = false
    expect((await student(t, '/me')).status).toBe(200)
  })

  it('says a live is on in the new words, and in the old words to a phone that has not updated', async () => {
    await q(`insert into st_missions (company_id, batch_id, number, title, live_at, duration_min) values ($1, $2, 2, 'On now', now() - interval '10 minutes', 120)`, [STUDIO, B8])
    await q(`insert into st_members (company_id, batch_id, name, phone_norm, source, paid) values ($1, $2, 'Meera Iyer', '9000000008', 'sheet', true)`, [STUDIO, B8])
    await q(`update st_batches set join_url = 'https://zoom.us/j/81234567890' where id = $1`, [B8])
    const t = await tokenOf('9000000008')
    const now = stStudentState.parse((await student(t, '/me')).body)
    expect(now.missions.map((m) => [m.number, m.state, m.join_url])).toEqual([
      [1, 'next', 'https://zoom.us/j/81234567890'],
      [2, 'live', 'https://zoom.us/j/81234567890'],
    ])
    const old = stStudentState.parse((await student(t, '/me', 'GET', undefined, { 'X-Success-Client': '' })).body)
    expect(old.missions.map((m) => m.state)).toEqual(['next', 'next'])
    // Where a header cannot be sent, the address says it.
    expect(stStudentState.parse((await student(t, '/me?client=2', 'GET', undefined, { 'X-Success-Client': '' })).body).missions[1]!.state).toBe('live')
  })

  it('at the plain address a new number is asked its name (one unknown number), joins, and is then counted once -- as a join', async () => {
    const { recentMisses } = await import('./routes-student')
    const ip = '203.0.113.10'
    const ask = await signIn('9123456780', {}, ip)
    expect(ask.body).toMatchObject({ status: 'name', batch_id: B7, batch_name: 'Batch 7' })
    expect(Object.keys(ask.body).sort()).toEqual(['batch_id', 'batch_name', 'known', 'program_name', 'status'])
    expect(ask.body.known).toBe(false)
    // Asking again is the same unknown number, not a second one.
    await signIn('9123456780', {}, ip)
    expect(recentMisses(ip, Date.now())).toBe(1)
    const bad = await signIn('9123456780', { name: '98765 43210' }, ip)
    expect(bad.status).toBe(422)
    expect(bad.body.error).toMatch(/your name/)
    const joined = await signIn('9123456780', { name: '  Neha\u200b   Rao ' }, ip)
    expect(joined.body.status).toBe('ok')
    expect(await q(`select name, source, paid, batch_id from st_members where phone_norm = '9123456780'`)).toEqual([
      { name: 'Neha Rao', source: 'self', paid: false, batch_id: B7 },
    ])
    expect(recentMisses(ip, Date.now())).toBe(0)
    // Zoom may have seen this number already: its rows are looked for by phone and email alone.
    expect(box.relinked).toEqual([{ batch: B7, by: 'contact' }])
    // The same number again signs in; nobody is made twice.
    expect((await signIn('9123456780', { name: 'Neha Rao' }, ip)).body.status).toBe('ok')
    expect((await q(`select 1 from st_members where phone_norm = '9123456780'`)).length).toBe(1)
  })

  it('asks a student the list brought in without a name for it, counts nothing against the address, and looks for their Zoom name again', async () => {
    const { recentMisses } = await import('./routes-student')
    const ip = '203.0.113.40'
    const onList = (phone: string, name: string) =>
      q(`insert into st_members (company_id, batch_id, name, phone_norm, source, paid) values ($1, $2, $3, $4, 'sheet', true)`, [STUDIO, B7, name, phone])
    await onList('9123402210', 'Student 2210')
    const ask = await signIn('9123402210', {}, ip)
    expect(ask.body).toEqual({ status: 'name', batch_id: B7, batch_name: 'Batch 7', program_name: 'Wedding Photography Mastery', known: true })
    // A number the batch knows is never one of the address's unknown numbers.
    expect(recentMisses(ip, Date.now())).toBe(0)
    // The list's stand-in is not a name they can send back.
    for (const bad of ['Student', 'Student 2210', 'Neha2']) {
      const r = await signIn('9123402210', { name: bad }, ip)
      expect([bad, r.status]).toEqual([bad, 422])
      expect(r.body.error).toMatch(/your name/)
    }
    expect(box.relinked).toEqual([])
    const named = await signIn('9123402210', { name: ' Neha\u200b  Rao ' }, ip)
    expect(named.body.status).toBe('ok')
    expect(await q(`select name, source, paid from st_members where phone_norm = '9123402210'`)).toEqual([{ name: 'Neha Rao', source: 'sheet', paid: true }])
    // Last week's class may hold "Neha Rao" under Who is this?: looked at again by name too, as after the coach's own edit.
    expect(box.relinked).toEqual([{ batch: B7, by: 'all' }])
    expect(stStudentState.parse((await student(named.body.token!, '/me')).body).me).toMatchObject({ name: 'Neha Rao', first_name: 'Neha' })
    // From then on: straight in, nothing asked and nothing looked at again; a name sent again is not taken.
    box.relinked = []
    expect((await signIn('9123402210', {}, ip)).body.status).toBe('ok')
    expect((await signIn('9123402210', { name: 'Somebody Else' }, ip)).body.status).toBe('ok')
    expect(box.relinked).toEqual([])
    expect(await q(`select name from st_members where phone_norm = '9123402210'`)).toEqual([{ name: 'Neha Rao' }])
    // A name with a digit that the coach typed is a name: its student is not asked.
    await onList('9123402212', 'Priya 2')
    expect((await signIn('9123402212', {}, ip)).body.status).toBe('ok')
  })

  it('lets a student on the list give their name at an address that has used its joins, and still makes nobody new there', async () => {
    const { recordJoin, recentMisses } = await import('./routes-student')
    const ip = '203.0.113.41'
    await q(`insert into st_members (company_id, batch_id, name, phone_norm, source, paid) values ($1, $2, 'Student 2211', '9123402211', 'webhook', true)`, [STUDIO, B7])
    for (let i = 0; i < 10; i++) recordJoin(ip, Date.now())
    // A new number cannot join from here this hour; it is still one of the address's unknown numbers, and nobody is made.
    const stranger = await signIn('9123402299', { name: 'New Person' }, ip)
    expect(stranger.status).toBe(429)
    expect(stranger.body.error).toMatch(/Too many tries/)
    expect(await q(`select 1 from st_members where phone_norm = '9123402299'`)).toEqual([])
    expect(recentMisses(ip, Date.now())).toBe(1)
    // The student on the list is no join: they give their name and go in.
    const named = await signIn('9123402211', { name: 'Om Puri' }, ip)
    expect(named.body.status).toBe('ok')
    expect(await q(`select name from st_members where phone_norm = '9123402211'`)).toEqual([{ name: 'Om Puri' }])
    expect(recentMisses(ip, Date.now())).toBe(1)
    // The same through a batch's link, at its own limit of sixty.
    await q(`insert into st_members (company_id, batch_id, name, phone_norm, source, paid) values ($1, $2, 'Student 2213', '9123402213', 'sheet', true)`, [STUDIO, B8])
    for (let i = 0; i < 50; i++) recordJoin(ip, Date.now())
    expect((await signIn('9123402298', { name: 'New Person', join: 'JOINB888' }, ip)).status).toBe(429)
    expect((await signIn('9123402213', { name: 'Tara Sen', join: 'JOINB888' }, ip)).body.status).toBe('ok')
    expect(await q(`select name from st_members where phone_norm = '9123402213'`)).toEqual([{ name: 'Tara Sen' }])
  })

  it('stops an address after eight unknown numbers an hour -- but a batch’s own link is not walking the number space', async () => {
    const ip = '203.0.113.11'
    for (let i = 0; i < 8; i++) expect((await signIn(`91234500${String(i).padStart(2, '0')}`, {}, ip)).body.status).toBe('name')
    const ninth = await signIn('9123450099', {}, ip)
    expect(ninth.status).toBe(429)
    expect(ninth.body.error).toMatch(/Too many tries/)
    const class1 = '203.0.113.12'
    for (let i = 0; i < 12; i++) {
      const r = await signIn(`91234600${String(i).padStart(2, '0')}`, { join: 'joinb888' }, class1)
      expect(r.body).toMatchObject({ status: 'name', batch_id: B8 })
    }
    // A code no batch has is no code at all: the plain address's answer, counted as it is there.
    const stale = await signIn('9123470001', { join: 'ZZZZ9999' }, '203.0.113.13')
    expect(stale.body).toMatchObject({ status: 'name', batch_id: B7 })
    const { recentMisses } = await import('./routes-student')
    expect(recentMisses('203.0.113.13', Date.now())).toBe(1)
  })

  it('lets a number already at the name step finish joining when its address is at the limit, and still takes no new number', async () => {
    const { recentMisses } = await import('./routes-student')
    const ip = '203.0.113.14'
    const typed = Array.from({ length: 8 }, (_, i) => `91234800${String(i).padStart(2, '0')}`)
    // A class on one Wi-Fi: eight new numbers, each asked its name.
    for (const n of typed) expect((await signIn(n, {}, ip)).body.status).toBe('name')
    expect(recentMisses(ip, Date.now())).toBe(8)
    expect((await signIn('9123480099', {}, ip)).status).toBe(429)
    // One of the eight asks again and then sends its name: it joins, and is no longer one of the address's unknown numbers.
    expect((await signIn(typed[0]!, {}, ip)).body.status).toBe('name')
    expect((await signIn(typed[0]!, { name: 'Asha Menon' }, ip)).body.status).toBe('ok')
    expect(recentMisses(ip, Date.now())).toBe(7)
    expect(await q(`select name, batch_id from st_members where phone_norm = $1`, [typed[0]])).toEqual([{ name: 'Asha Menon', batch_id: B7 }])
    // That leaves room for one new number, and then the list is full again -- but the other seven can still finish.
    expect((await signIn('9123480098', {}, ip)).body.status).toBe('name')
    expect((await signIn('9123480097', {}, ip)).status).toBe(429)
    // Not even a registered number is told so at a full address: that would say which numbers are students.
    expect((await signIn('9876543210', {}, ip)).status).toBe(429)
    expect((await signIn(typed[7]!, { name: 'Dev Menon' }, ip)).body.status).toBe('ok')
    expect(recentMisses(ip, Date.now())).toBe(7)
  })

  it('a join link always means its batch: a member goes straight in, anyone else joins it', async () => {
    // Priya is in Batch 7; Batch 8's link asks her name to join Batch 8.
    expect((await signIn('9876543210', { join: 'JOINB888' })).body).toMatchObject({ status: 'name', batch_id: B8 })
    expect((await signIn('9876543210', { join: 'JOINB777' })).body.status).toBe('ok')
    const r = await signIn('9123456781', { join: 'JoinB888', name: 'Arjun Mehta' })
    expect(r.body.status).toBe('ok')
    expect(await q(`select batch_id, source from st_members where phone_norm = '9123456781'`)).toEqual([{ batch_id: B8, source: 'self' }])
    expect(box.relinked).toEqual([{ batch: B8, by: 'contact' }])
  })

  it('lets an address make 10 new students an hour at the plain address and 60 through a link, however the requests arrive', async () => {
    const { recordJoin } = await import('./routes-student')
    const plain = '203.0.113.20'
    const tries = await Promise.all(Array.from({ length: 12 }, (_, i) => signIn(`93000000${String(i).padStart(2, '0')}`, { name: 'Class Mate' }, plain)))
    expect(tries.filter((t) => t.body.status === 'ok')).toHaveLength(10)
    expect(tries.filter((t) => t.status === 429)).toHaveLength(2)
    expect((await q(`select 1 from st_members where phone_norm like '93000000%'`)).length).toBe(10)
    // The same address, through Batch 8's link: a class on one Wi-Fi.
    expect((await signIn('9300000100', { name: 'Class Mate', join: 'JOINB888' }, plain)).body.status).toBe('ok')
    for (let i = 0; i < 49; i++) recordJoin(plain, Date.now())
    expect((await signIn('9300000101', { name: 'Class Mate', join: 'JOINB888' }, plain)).status).toBe(429)
    // A join that made nobody (the number was already a student) is given back.
    const known = '203.0.113.21'
    for (let i = 0; i < 9; i++) recordJoin(known, Date.now())
    expect((await signIn('9876543210', { name: 'Priya Shah' }, known)).body.status).toBe('ok')
    expect((await signIn('9300000102', { name: 'New Person' }, known)).body.status).toBe('ok')
    expect((await signIn('9300000103', { name: 'New Person' }, known)).status).toBe(429)
  })

  it('tells a join link’s first screen whose batch it is, and an old link that it is old', async () => {
    const info = await call('/public/success/join/joinb777')
    expect(info.status).toBe(200)
    expect(info.body).toEqual({ app_title: 'Asha Success', program_name: 'Wedding Photography Mastery', batch_name: 'Batch 7', open: true })
    for (const code of ['ZZZZ9999', 'x', 'a b c d']) {
      const old = await call(`/public/success/join/${encodeURIComponent(code)}`)
      expect(old.status).toBe(404)
      expect(old.body.error).toBe('This link is old. Ask your coach for the new one.')
    }
  })
})

describe('sending work', () => {
  let sneha = ''
  let a1 = ''
  beforeAll(async () => {
    a1 = await assignmentOf(B7, 1)
  })
  beforeEach(async () => {
    sneha ||= await tokenOf('9000000001')
  })

  it('goes by what a file is, not by its label', async () => {
    const before = await studioFiles()
    const junk = await send(sneha, a1, { files: [file(new TextEncoder().encode('<script>alert(1)</script>'), 'image/jpeg')] })
    expect(junk.status).toBe(422)
    expect(junk.body.error).toMatch(/not a photo, a screenshot or a PDF/)
    expect(await studioFiles()).toBe(before)
    expect(await sub(SNEHA, a1)).toBeUndefined()

    const ok = await send(sneha, a1, { files: [file(PNG, 'image/jpeg'), file(PDF, 'application/octet-stream')], note: 'Two files', send_id: UUID(1) })
    expect(ok.status).toBe(201)
    // No AI on this server: it waits for the coach, and says so to the student.
    expect(ok.body).toEqual({ ok: true, status: 'needs_review' })
    const row = (await sub(SNEHA, a1))!
    expect(row).toMatchObject({ status: 'needs_review', attempts: 1, last_send_id: UUID(1), ai_summary: COACH_WILL_CHECK, files_removed: 0, files_removed_at: null, on_time: false })
    expect(row.files_meta).toEqual([
      { name: 'photo-1.png', mime: 'image/png', size: PNG.length },
      { name: 'file-2.pdf', mime: 'application/pdf', size: PDF.length },
    ])
    expect(await q(`select name, mime from files where id = any($1::uuid[]) order by name`, [row.files])).toEqual([
      { name: 'file-2.pdf', mime: 'application/pdf' },
      { name: 'photo-1.png', mime: 'image/png' },
    ])
  })

  it('takes the same press of Send once: a reply that was lost and tried again is the same send', async () => {
    const files = await studioFiles()
    const again = await send(sneha, a1, { files: [file(JPEG, 'image/jpeg')], note: 'Two files', send_id: UUID(1) })
    expect(again.status).toBe(200)
    expect(again.body).toEqual({ ok: true, status: 'needs_review' })
    expect((await sub(SNEHA, a1))!.attempts).toBe(1)
    expect(await studioFiles()).toBe(files)
    // The phone gave up waiting and tried again while the first was still being saved: one is stored,
    // the other is answered with it, and its photo is nobody's.
    const both = await Promise.all([1, 2].map(() => send(sneha, a1, { files: [file(JPEG, 'image/jpeg')], send_id: UUID(50) })))
    expect(both.map((r) => r.status).sort()).toEqual([200, 201])
    expect(both.map((r) => r.body.status)).toEqual(['needs_review', 'needs_review'])
    expect((await sub(SNEHA, a1))!).toMatchObject({ attempts: 2, last_send_id: UUID(50) })
    expect(await studioFiles()).toBe(1)
  })

  it('replaces the version before it, files and all, and starts the record of what was sent again', async () => {
    // As the hourly tick leaves a send whose files it removed.
    await q(`update st_submissions set files = '{}', files_removed = 2, files_removed_at = now() where member_id = $1`, [SNEHA])
    expect(await studioFiles()).toBe(0)
    const next = await send(sneha, a1, { files: [file(JPEG, 'image/jpeg')], send_id: UUID(2) })
    expect(next.status).toBe(201)
    const row = (await sub(SNEHA, a1))!
    expect(row).toMatchObject({ attempts: 3, last_send_id: UUID(2), files_removed: 0, files_removed_at: null })
    expect(row.files_meta).toEqual([{ name: 'photo-1.jpg', mime: 'image/jpeg', size: JPEG.length }])
    await send(sneha, a1, { files: [file(PNG, 'image/png')], send_id: UUID(3) })
    // The version it replaced took its photo with it.
    expect(await studioFiles()).toBe(1)
  })

  it('shows a student their own photo and nobody else’s; the studio sees its own students’', async () => {
    const [f] = (await sub(SNEHA, a1))!.files
    const mine = await app.request(`/public/success/files/${f}`, { headers: { Authorization: `Bearer ${sneha}` } }, env)
    expect(mine.status).toBe(200)
    expect(mine.headers.get('Content-Type')).toBe('image/png')
    const priya = await tokenOf('9876543210')
    expect((await app.request(`/public/success/files/${f}`, { headers: { Authorization: `Bearer ${priya}` } }, env)).status).toBe(404)
    expect((await app.request(`/success/files/${f}`, { headers: { 'x-test-person': 'owner' } }, env)).status).toBe(200)
    expect((await app.request(`/success/files/${f}`, { headers: { 'x-test-person': 'other' } }, env)).status).toBe(404)
  })

  it('takes one assignment from one student eight times a day, counted from the send itself', async () => {
    // Four so far today (the row says so, whatever this process remembers).
    expect((await sub(SNEHA, a1))!.attempts).toBe(4)
    for (let i = 5; i <= 8; i++) expect((await send(sneha, a1, { note: `Try ${i}` })).status).toBe(201)
    const ninth = await send(sneha, a1, { note: 'Try 9' })
    expect(ninth.status).toBe(429)
    expect(ninth.body.error).toBe('You have sent this one 8 times today. Try again tomorrow, or message your coach.')
    expect((await sub(SNEHA, a1))!.attempts).toBe(8)
  })

  it('refuses what the assignment does not take, another studio’s assignment, and says so when the studio’s space is full', async () => {
    expect((await send(sneha, a1, { links: ['not a link'] })).status).toBe(422)
    expect((await send(sneha, a1, { links: ['a.com/1', 'b.com/2', 'c.com/3', 'd.com/4'] })).status).toBe(422)
    expect((await send(sneha, a1, {})).body.error).toBe('Add at least one: photos, a link or a note.')
    const theirs = await assignmentOf(BX, 1)
    expect((await send(sneha, theirs)).status).toBe(404)
    await box.db!.exec(`
      create function test_full() returns trigger language plpgsql as $$ begin raise exception 'Your Starter plan keeps 2.0 GB of uploads. Upgrade to add more.' using errcode = '54000'; end $$;
      create trigger test_full before insert on files for each row execute function test_full();`)
    const rohan = await tokenOf('9811122233')
    const full = await send(rohan, a1, { files: [file(JPEG, 'image/jpeg')] })
    await box.db!.exec(`drop trigger test_full on files; drop function test_full();`)
    expect(full.status).toBe(409)
    expect(full.body.error).toBe('Your coach’s space for uploads is full. Send a Google Drive link for now.')
    expect(await sub(ROHAN, a1)).toBeUndefined()
  })
})

describe('the AI check and its cap', () => {
  it('checks a send behind the answer, and the pass is on the row', async () => {
    const seen: unknown[] = []
    aiCheckDeps.client = fakeAi({ verdict: 'passed', score: 8, criteria: [], summary: 'Lovely light.' }, seen)
    aiCheckDeps.fetch = async () => Response.json({ title: 'BTS', author_name: 'Rohan' })
    const rohan = await tokenOf('9811122233')
    const a1 = await assignmentOf(B7, 1)
    const r = await send(rohan, a1, { note: 'Shot at home', links: ['https://youtu.be/AbCdEf12345'] })
    expect(r.body).toEqual({ ok: true, status: 'ai_checking' })
    await until(async () => (await sub(ROHAN, a1))!.status === 'passed')
    const row = (await sub(ROHAN, a1))!
    expect(row).toMatchObject({ status: 'passed', ai_score: 8, ai_summary: 'Lovely light.', ai_error: null })
    expect(row.decided_at).not.toBeNull()
    expect(seen).toHaveLength(1)
    // A pass is final.
    expect((await send(rohan, a1, { note: 'Again' })).status).toBe(409)
  })

  it('asks the AI three times a day for one student’s assignment; the fourth waits for the coach', async () => {
    const seen: unknown[] = []
    aiCheckDeps.client = fakeAi({ verdict: 'needs_redo', score: 3, criteria: [], summary: 'Add your photos.' }, seen)
    const rohan = await tokenOf('9811122233')
    const a2 = await assignmentOf(B7, 2)
    for (let i = 1; i <= 3; i++) {
      expect((await send(rohan, a2, { note: `Try ${i}` })).body.status).toBe('ai_checking')
      await until(async () => (await sub(ROHAN, a2))!.status === 'needs_redo')
    }
    const fourth = await send(rohan, a2, { note: 'Try 4' })
    expect(fourth.body).toEqual({ ok: true, status: 'needs_review' })
    expect(seen).toHaveLength(3)
    expect((await sub(ROHAN, a2))!).toMatchObject({
      status: 'needs_review',
      ai_summary: 'Your coach will check this one.',
      ai_error: 'This student has used today’s three AI checks for this assignment, so this one waits for you.',
    })
  })

  it('gives the certificate with the answer: none while a send is sent back or being checked, one when the last is in', async () => {
    // Rohan passed mission 1 and was sent back three times on mission 2 (no certificate); his fourth send waits
    // for the coach, which counts as sent -- and the owner's rule asks nothing more, paid list or not.
    expect((await certOf(ROHAN))!).toMatchObject({ number: 'WPM-0001', name: 'Rohan Verma', issued_by: null })
    // A late joiner is never late for work that was due before they came: on time by their own deadline.
    const neha = await tokenOf('9123456780')
    const a1 = await assignmentOf(B7, 1)
    await send(neha, a1, { note: 'Catching up' })
    expect((await sub((await q<{ id: string }>(`select id from st_members where phone_norm = '9123456780'`))[0]!.id, a1))!.on_time).toBe(true)
  })

  it('runs a check that got stuck once more, sends it to the coach if that fails too, and leaves one that has just begun', async () => {
    const a2 = await assignmentOf(B7, 2)
    await q(`update st_submissions set status = 'ai_checking', submitted_at = now() - interval '20 minutes', ai_checked_at = null where member_id = $1 and assignment_id = $2`, [ROHAN, a2])
    aiCheckDeps.client = fakeAi(new Error('down'))
    expect(await rerunStaleChecks(env)).toBe(1)
    expect((await sub(ROHAN, a2))!).toMatchObject({ status: 'needs_review', ai_error: 'The AI could not be reached.' })
    // With nothing to ask at all, it still never stays "Checking...".
    aiCheckDeps.client = null
    await q(`update st_submissions set status = 'ai_checking', ai_checked_at = null where member_id = $1 and assignment_id = $2`, [ROHAN, a2])
    expect(await rerunStaleChecks(env)).toBe(1)
    expect((await sub(ROHAN, a2))!.status).toBe('needs_review')
    // A coach's "Check again with AI" a moment ago is not stale, however old the send.
    await q(`update st_submissions set status = 'ai_checking', ai_checked_at = now() where member_id = $1 and assignment_id = $2`, [ROHAN, a2])
    expect(await rerunStaleChecks(env)).toBe(0)
    await q(`update st_submissions set status = 'needs_review' where member_id = $1 and assignment_id = $2`, [ROHAN, a2])
  })
})

describe('the coach’s queue', () => {
  type Page = { items: { id: string; member_name: string; submitted_at: string; mission_number: number | null; status: string }[]; more: boolean }

  it('comes a page at a time, newest first, by mission -- and whole to the older screen', async () => {
    const all = await admin<Page['items']>(`/batches/${B7}/submissions?which=all`)
    expect(Array.isArray(all.body)).toBe(true)
    const total = all.body.length
    expect(total).toBeGreaterThanOrEqual(3)
    const first = stQueuePage.parse((await admin(`/batches/${B7}/submissions?which=all&limit=2`)).body)
    expect(first.items).toHaveLength(2)
    expect(first.more).toBe(true)
    const seen = [...first.items]
    let more: boolean = first.more
    while (more) {
      const next = stQueuePage.parse(
        (await admin(`/batches/${B7}/submissions?which=all&limit=2&before=${encodeURIComponent(seen[seen.length - 1]!.submitted_at)}`)).body,
      )
      seen.push(...next.items)
      more = next.more
    }
    expect(seen).toHaveLength(total)
    expect(new Set(seen.map((x) => x.id)).size).toBe(total)
    expect(seen.map((x) => Date.parse(x.submitted_at))).toEqual([...seen.map((x) => Date.parse(x.submitted_at))].sort((a, b) => b - a))
    const m2 = stQueuePage.parse((await admin(`/batches/${B7}/submissions?which=all&limit=30&mission=2`)).body)
    expect(m2.items.length).toBeGreaterThan(0)
    expect(m2.items.every((x) => x.mission_number === 2)).toBe(true)
    const waiting = stQueuePage.parse((await admin(`/batches/${B7}/submissions?which=to_check&limit=30`)).body)
    expect(waiting.items.every((x) => x.status === 'needs_review')).toBe(true)
    expect((await admin(`/batches/${B7}/submissions?limit=5`, 'GET', undefined, 'other')).status).toBe(404)
  })

  it('looks at the links even when there is no AI to ask, so the coach’s card says what was found', async () => {
    aiCheckDeps.fetch = async (url: string) =>
      url.includes('oembed') ? Response.json({ title: 'Behind the scenes', author_name: 'Sneha' }) : new Response('nope', { status: 404 })
    // Meera, in Batch 8, whose second live class is on right now: its assignment is open.
    const meera = await tokenOf('9000000008')
    const a2 = await assignmentOf(B8, 2)
    const r = await send(meera, a2, { note: 'My video', links: ['youtu.be/AbCdEf12345', 'https://example.com/portfolio'] })
    expect(r.body).toEqual({ ok: true, status: 'needs_review' })
    type Checks = { link_checks: { kind: string; opens: boolean | null; title: string | null }[] }
    const read = async () => (await q<Checks>(`select link_checks from st_submissions where assignment_id = $1`, [a2]))[0]!.link_checks
    await until(async () => (await read()).length === 2)
    expect(await read()).toMatchObject([
      { kind: 'youtube', opens: true, title: 'Behind the scenes' },
      // Any other page is never opened from the server.
      { kind: 'web', opens: null, title: null },
    ])
  })

  it('makes, changes and lists assignments as before, and nobody else’s', async () => {
    const made = await admin<{ id: string; kind: string; due_at: string }>(`/batches/${B8}/assignments`, 'POST', {
      kind: 'monthly',
      title: 'December portfolio',
      photos_max: 5,
      due_at: '2027-01-31T18:29:00.000Z',
    })
    expect(made.status).toBe(201)
    expect(made.body).toMatchObject({ kind: 'monthly', title: 'December portfolio', submitted: 0 })
    expect(Date.parse(made.body.due_at)).toBe(Date.parse('2027-01-31T18:29:00.000Z'))
    const changed = await admin(`/assignments/${made.body.id}`, 'PATCH', { kind: 'monthly', title: 'Year-end portfolio', photos_max: 8, due_at: '2027-01-31T18:29:00.000Z' })
    expect(changed.status).toBe(200)
    expect(changed.body).toMatchObject({ title: 'Year-end portfolio', photos_max: 8 })
    expect((await admin(`/assignments/${made.body.id}`, 'PATCH', { kind: 'monthly', title: 'Theirs now', photos_max: 1, due_at: '2027-01-31T18:29:00.000Z' }, 'other')).status).toBe(404)
    const list = await admin<{ title: string }[]>(`/batches/${B8}/assignments`)
    expect(list.body.map((a) => a.title)).toContain('Year-end portfolio')
    expect((await admin(`/batches/${B8}/assignments`, 'GET', undefined, 'other')).status).toBe(404)
    expect((await admin(`/assignments/${made.body.id}`, 'DELETE')).status).toBe(200)
  })

  it('decides the version on the coach’s screen, never a newer one; a pass with no score keeps what there is', async () => {
    const a1 = await assignmentOf(B7, 1)
    const row = (await sub(SNEHA, a1))!
    const stale = await admin(`/submissions/${row.id}/review`, 'POST', { decision: 'pass', submitted_at: new Date(Date.parse(row.submitted_at) - 60_000).toISOString() })
    expect(stale.status).toBe(409)
    expect(stale.body.error).toBe('They sent a new version. Refresh.')
    expect((await admin(`/submissions/${row.id}/review`, 'POST', { decision: 'pass' }, 'other')).status).toBe(404)
    expect((await admin(`/submissions/${row.id}/review`, 'POST', { decision: 'redo' })).status).toBe(422)
    const ok = await admin(`/submissions/${row.id}/review`, 'POST', { decision: 'pass', submitted_at: row.submitted_at })
    expect(ok.status).toBe(200)
    expect((await sub(SNEHA, a1))!).toMatchObject({ status: 'passed', ai_score: null, reviewed_by: OWNER })
    // Rohan's passed send keeps the AI's 8 when the coach passes it again with no score, and takes the coach's when given.
    const r = (await sub(ROHAN, a1))!
    await admin(`/submissions/${r.id}/review`, 'POST', { decision: 'pass' })
    expect((await sub(ROHAN, a1))!.ai_score).toBe(8)
    await admin(`/submissions/${r.id}/review`, 'POST', { decision: 'pass', score: 10 })
    expect((await sub(ROHAN, a1))!.ai_score).toBe(10)
  })

  it('asks the AI again only for a send that still waits, and never once its photos are gone', async () => {
    const a1 = await assignmentOf(B7, 1)
    const a2 = await assignmentOf(B7, 2)
    const passed = (await sub(SNEHA, a1))!
    const waiting = (await sub(ROHAN, a2))!
    expect((await admin(`/submissions/${waiting.id}/recheck`, 'POST')).body.error).toMatch(/not switched on/)
    const seen: unknown[] = []
    aiCheckDeps.client = fakeAi({ verdict: 'passed', score: 7, criteria: [], summary: 'Good.' }, seen)
    const no = await admin(`/submissions/${passed.id}/recheck`, 'POST')
    expect(no.status).toBe(409)
    expect(no.body.error).toBe('This one has passed already. Ask for a redo if you mean to take it back.')
    expect((await sub(SNEHA, a1))!.status).toBe('passed')
    await q(`update st_submissions set files_removed = 1, files_removed_at = now() where id = $1`, [waiting.id])
    const gone = await admin(`/submissions/${waiting.id}/recheck`, 'POST')
    expect(gone.status).toBe(409)
    expect(gone.body.error).toMatch(/have been removed/)
    await q(`update st_submissions set files_removed = 0, files_removed_at = null where id = $1`, [waiting.id])
    expect((await admin(`/submissions/${waiting.id}/recheck`, 'POST', undefined, 'other')).status).toBe(404)
    expect(seen).toHaveLength(0)
    // The database counts today's checks and then cannot mark the send: nothing is asked of the AI, so none of
    // the studio's checks for the day is used up, however often that happens.
    await q(`create function st_test_no_write() returns trigger language plpgsql as $$ begin raise exception 'no space left' using errcode = '53100'; end $$`)
    await q(`create trigger st_test_no_write before update on st_submissions for each row when (new.status = 'ai_checking') execute function st_test_no_write()`)
    const usedToday = () => aiCounts.get(`c|${STUDIO}`)
    const failed = await admin(`/submissions/${waiting.id}/recheck`, 'POST')
    expect(failed.status).toBe(400)
    expect(failed.body.error).toBe('We could not start the check.')
    const afterOne = usedToday()
    for (let i = 0; i < 3; i++) await admin(`/submissions/${waiting.id}/recheck`, 'POST')
    expect(usedToday()).toBe(afterOne)
    await q(`drop trigger st_test_no_write on st_submissions`)
    await q(`drop function st_test_no_write()`)
    expect(seen).toHaveLength(0)
    expect((await admin(`/submissions/${waiting.id}/recheck`, 'POST')).status).toBe(200)
    expect(usedToday()).toBe(afterOne + 1)
    await until(async () => (await sub(ROHAN, a2))!.status === 'passed')
    expect(seen).toHaveLength(1)
  })
})

describe('certificates', () => {
  let priya = ''
  let code = ''

  it('gives one by itself the moment the last assignment is sent -- once the course has run and the design is saved', async () => {
    priya = await tokenOf('9876543210')
    const [a1, a2] = [await assignmentOf(B7, 1), await assignmentOf(B7, 2)]
    expect((await student(priya, '/certificate')).body.error).toBe('No certificate yet.')
    await send(priya, a1, { note: 'Mission 1 work' })
    expect(await certOf(PRIYA)).toBeUndefined()
    const last = await send(priya, a2, { note: 'Mission 2 work' })
    expect(last.status).toBe(201)
    const cert = (await certOf(PRIYA))!
    // The name typed all in capitals is printed with its capitals; the number is the program's initials.
    expect(cert).toMatchObject({ number: 'WPM-0002', name: 'Priya Shah', issued_by: null, revoked_at: null, name_fixes: 0 })
    expect(cert.code).toMatch(/^[A-Z2-9]{10}$/)
    code = cert.code
    const me = stStudentState.parse((await student(priya, '/me')).body)
    expect(me.graduation).toMatchObject({ total: 2, done: 2, left: 0, pct: 100, blocked: null, name_fix_left: true })
    expect(me.graduation.certificate).toMatchObject({ number: 'WPM-0002', name: 'Priya Shah', revoked_at: null })
    // Everything again changes nothing: it is given once.
    expect(await afterChange(env, B7)).toBe(0)
    expect(await sweepGraduations(env)).toBe(0)
  })

  it('hands the student what drawing it needs, and lets them fix the spelling of their name once', async () => {
    const doc = stCertificateDoc.parse((await student(priya, '/certificate')).body)
    expect(doc).toMatchObject({
      program_name: 'Wedding Photography Mastery',
      batch_name: 'Batch 7',
      studio: 'Asha Studio',
      verify_url: `https://app.test/c/${code}`,
      design: { title: 'Certificate of Completion', look: 'classic', show_qr: true },
    })
    for (const bad of ['P', 'Priya 2', 'https://x.in', 'x'.repeat(61)]) {
      const r = await student(priya, '/certificate/name', 'POST', { name: bad })
      expect(r.status).toBe(422)
      expect(r.body.error).toMatch(/as it should be printed/)
    }
    // The same spelling uses nothing up.
    expect((await student(priya, '/certificate/name', 'POST', { name: 'Priya Shah' })).status).toBe(200)
    expect((await certOf(PRIYA))!.name_fixes).toBe(0)
    const fixed = stCertificateDoc.parse((await student(priya, '/certificate/name', 'POST', { name: '  priya  s. shah ' })).body)
    expect(fixed.certificate.name).toBe('Priya S. Shah')
    expect((await certOf(PRIYA))!).toMatchObject({ name: 'Priya S. Shah', name_before: 'Priya Shah', name_fixes: 1 })
    const twice = await student(priya, '/certificate/name', 'POST', { name: 'Priya Sharma' })
    expect(twice.status).toBe(409)
    expect(twice.body.error).toBe('You have already changed your name once. Message your coach to change it again.')
    expect(stStudentState.parse((await student(priya, '/me')).body).graduation.name_fix_left).toBe(false)
  })

  it('lets anyone check it by its code, and leaks nothing but the certificate', async () => {
    const real = await call(`/public/success/verify/${code.toLowerCase().replace(/(.{4})/, '$1-')}`)
    expect(real.status).toBe(200)
    expect(real.headers.get('Cache-Control')).toBe('no-store')
    const v = stVerify.parse(real.body)
    expect(v.status).toBe('valid')
    expect(v.doc!.certificate).toMatchObject({ number: 'WPM-0002', name: 'Priya S. Shah' })
    const text = JSON.stringify(real.body)
    for (const leak of ['9876543210', '3210', 'points', 'paid', 'email', 'phone', PRIYA]) expect(text).not.toContain(leak)
    for (const unknown of ['ABCDEFGH23', 'no', 'O0O0O0O0O0']) {
      const r = await call(`/public/success/verify/${unknown}`)
      expect(r.status).toBe(200)
      expect(r.body).toEqual({ status: 'unknown', doc: null })
    }
    // Thirty a minute from one address, then a wait.
    const ip = '203.0.113.40'
    let refused = 0
    for (let i = 0; i < 32; i++) if ((await call(`/public/success/verify/${code}`, { ip })).status === 429) refused++
    expect(refused).toBe(2)
  })

  it('is the studio’s to read, rename, take back with a reason and give back -- and nobody else’s', async () => {
    const list = stCertificateRow.array().parse((await admin(`/batches/${B7}/certificates`)).body)
    // Newest first.
    expect(list.map((r) => r.number)).toEqual(['WPM-0002', 'WPM-0001'])
    expect(list[0]).toMatchObject({ member_id: PRIYA, member_name: 'PRIYA SHAH', name: 'Priya S. Shah', name_before: 'Priya Shah' })
    expect(list[1]).toMatchObject({ member_id: ROHAN, name_before: null })
    const id = list[0]!.id
    expect((await admin(`/batches/${B7}/certificates`, 'GET', undefined, 'other')).status).toBe(404)
    expect((await admin(`/certificates/${id}/doc`, 'GET', undefined, 'other')).status).toBe(404)
    expect((await admin(`/certificates/${id}`, 'PATCH', { name: 'Hacked' }, 'other')).status).toBe(404)
    expect(stCertificateDoc.parse((await admin(`/certificates/${id}/doc`)).body).certificate.name).toBe('Priya S. Shah')

    // The admin's spelling is the name; the student's own correction is no longer flagged.
    const renamed = stCertificateRow.parse((await admin(`/certificates/${id}`, 'PATCH', { name: 'Priya Shah Nair' })).body)
    expect(renamed).toMatchObject({ name: 'Priya Shah Nair', name_before: null })
    expect((await admin(`/certificates/${id}`, 'PATCH', {})).status).toBe(422)
    // What the admin types is held to what may be printed, as the student's own correction is: said in a
    // sentence, and nothing saved. (Saved, it read as "no name yet" on the phone, where the student could replace it.)
    for (const bad of ['Priya Shah (Topper)', 'Priya Shah, Gold', 'Priya 2', 'Student 2210', 'Student', 'P', 'x'.repeat(61)]) {
      const r = await admin(`/certificates/${id}`, 'PATCH', { name: bad })
      expect([bad, r.status]).toEqual([bad, 422])
      expect(r.body.error).toBe('Type the student’s own name, in letters only: no numbers, commas or brackets, and 60 letters at most.')
    }
    expect((await certOf(PRIYA))!.name).toBe('Priya Shah Nair')
    expect(stStudentState.parse((await student(priya, '/me')).body).graduation.name_fix_left).toBe(false)
    // Tidied as the student's is: what a paste brought along unseen is not held against the name.
    expect(stCertificateRow.parse((await admin(`/certificates/${id}`, 'PATCH', { name: '\u202bDr.  Priya Shah-Nair\u202c' })).body).name).toBe('Dr. Priya Shah-Nair')
    expect(stCertificateRow.parse((await admin(`/certificates/${id}`, 'PATCH', { name: 'Priya Shah Nair' })).body).name).toBe('Priya Shah Nair')

    const noWhy = await admin(`/certificates/${id}`, 'PATCH', { revoked: true })
    expect(noWhy.status).toBe(422)
    expect(noWhy.body.error).toBe('Say why you are taking it back.')
    const back = stCertificateRow.parse((await admin(`/certificates/${id}`, 'PATCH', { revoked: true, reason: 'Sent someone else’s photos' })).body)
    expect(back.revoked_at).not.toBeNull()
    expect((await certOf(PRIYA))!).toMatchObject({ revoke_reason: 'Sent someone else’s photos' })
    // The next admin to open it reads why, and who took it back, before pressing Give back.
    const why = { revoke_reason: 'Sent someone else’s photos', revoked_by_name: 'Asha Rao' }
    expect(back).toMatchObject(why)
    expect(stCertificateRow.array().parse((await admin(`/batches/${B7}/certificates`)).body).find((r) => r.id === id)).toMatchObject(why)
    expect((await call(`/public/success/verify/${code}`)).body).toEqual({ status: 'revoked', doc: null })
    const mine = await student(priya, '/certificate')
    expect(mine.status).toBe(410)
    expect(mine.body.error).toBe('Your coach has taken back your certificate.')
    // The student is told that it was taken back, never why or by whom.
    const told = JSON.stringify([mine.body, (await student(priya, '/me')).body])
    expect(told).not.toContain('someone else')
    expect(told).not.toContain('Asha Rao')
    expect((await student(priya, '/certificate/name', 'POST', { name: 'Priya Shah' })).status).toBe(410)
    expect(stCertificateDocs.parse((await admin(`/batches/${B7}/certificates/docs`)).body).docs.map((d) => d.certificate.number)).toEqual(['WPM-0001'])
    // No sweep and no later send gives back what an admin took.
    expect(await afterChange(env, B7)).toBe(0)
    expect(await sweepGraduations(env)).toBe(0)
    expect((await certOf(PRIYA))!.revoked_at).not.toBeNull()
    const me = stStudentState.parse((await student(priya, '/me')).body)
    expect(me.graduation.certificate!.revoked_at).not.toBeNull()
    expect(me.graduation.name_fix_left).toBe(false)

    const given = stCertificateRow.parse((await admin(`/certificates/${id}`, 'PATCH', { revoked: false })).body)
    expect(given).toMatchObject({ revoked_at: null, revoke_reason: null, revoked_by_name: null })
    expect((await certOf(PRIYA))!).toMatchObject({ revoked_at: null, revoke_reason: null })
    expect(stCertificateDocs.parse((await admin(`/batches/${B7}/certificates/docs`)).body).docs.map((d) => d.certificate.number)).toEqual(['WPM-0001', 'WPM-0002'])
  })

  it('can be given by hand to any student of the studio, whatever the rule says', async () => {
    // Neha joined by herself and has sent one of the two; the admin gives it anyway, with the name to print.
    const NEHA = (await q<{ id: string }>(`select id from st_members where phone_norm = '9123456780'`))[0]!.id
    // The name to print is a name: nothing is given under one that is not.
    for (const bad of ['Neha Rao (joined herself)', 'Student 6780', 'N']) {
      const refused = await admin(`/members/${NEHA}/certificate`, 'POST', { name: bad })
      expect([bad, refused.status]).toEqual([bad, 422])
      expect(refused.body.error).toMatch(/in letters only/)
    }
    expect(await certOf(NEHA)).toBeUndefined()
    const made = await admin(`/members/${NEHA}/certificate`, 'POST', { name: '  Neha  R Rao ' })
    expect(made.status).toBe(201)
    expect(stCertificateRow.parse(made.body)).toMatchObject({ number: 'WPM-0003', name: 'Neha R Rao', member_id: NEHA })
    expect((await certOf(NEHA))!.issued_by).toBe(OWNER)
    // Pressed again: the one they hold, as it is.
    const again = await admin(`/members/${NEHA}/certificate`, 'POST', { name: 'Someone Else' })
    expect(again.status).toBe(200)
    expect(again.body).toMatchObject({ number: 'WPM-0003', name: 'Neha R Rao' })
    // One that was taken back is given back, with the name as asked.
    const id = (await certOf(NEHA))!.id
    await admin(`/certificates/${id}`, 'PATCH', { revoked: true, reason: 'By mistake' })
    const back = await admin(`/members/${NEHA}/certificate`, 'POST', { name: 'Neha Rao' })
    expect(back.status).toBe(200)
    expect(back.body).toMatchObject({ number: 'WPM-0003', name: 'Neha Rao', revoked_at: null })

    expect((await admin(`/members/${NEHA}/certificate`, 'POST', {}, 'other')).status).toBe(404)
    expect((await admin(`/members/${STRANGER}/certificate`, 'POST', {})).status).toBe(404)
    expect(await certOf(STRANGER)).toBeUndefined()
    // A removed student is brought back first; with no name asked, the student's own is printed.
    await q(`update st_members set archived_at = now() where id = $1`, [SNEHA])
    const removed = await admin(`/members/${SNEHA}/certificate`, 'POST', {})
    expect(removed.status).toBe(409)
    expect(removed.body.error).toBe('Bring this student back first.')
    await q(`update st_members set archived_at = null where id = $1`, [SNEHA])
    expect((await admin(`/members/${SNEHA}/certificate`, 'POST', {})).body).toMatchObject({ number: 'WPM-0004', name: 'Sneha Kapoor' })
  })

  it('waits for the admin when the rule says only the paid list, and "Give their certificates" gives them', async () => {
    await q(`update st_batches set settings = '{"graduation":{"paid_only":true}}'::jsonb where id = $1`, [B7])
    const meena = await finished(B7, 'Meena Pillai', '9000000021', false)
    const tara = await finished(B7, 'tara joshi', '9000000022', true)
    expect(await afterChange(env, B7)).toBe(1)
    expect((await certOf(tara))!).toMatchObject({ name: 'Tara Joshi', issued_by: null })
    expect(await certOf(meena)).toBeUndefined()
    expect((await admin(`/batches/${B7}/certificates/issue-ready`, 'POST', {}, 'other')).status).toBe(404)
    expect((await admin(`/batches/${B7}/certificates/issue-ready`, 'POST', {})).body).toEqual({ given: 0 })
    expect((await admin(`/batches/${B7}/certificates/issue-ready`, 'POST', { include_unpaid: true })).body).toEqual({ given: 1 })
    expect((await certOf(meena))!).toMatchObject({ name: 'Meena Pillai', issued_by: OWNER })
    expect((await admin(`/batches/${B7}/certificates/issue-ready`, 'POST', { include_unpaid: true })).body).toEqual({ given: 0 })
    await q(`update st_batches set settings = '{}'::jsonb where id = $1`, [B7])
  })

  it('gives none while the course runs, the design is unsaved or "by themselves" is off; the hourly sweep catches up', async () => {
    const B9 = 'f3430000-0000-4000-8000-0000000000a9'
    await q(
      `insert into st_batches (id, company_id, program_id, name, status, mission_count, certificate) values ($1, $2, $3, 'Batch 9', 'active', 2, '{}')`,
      [B9, STUDIO, PROGRAM],
    )
    await q(
      `insert into st_missions (company_id, batch_id, number, title, live_at, duration_min, attendance_source) values
         ($1, $2, 1, 'One', now() - interval '9 days', 120, 'csv'), ($1, $2, 2, 'Two', now() + interval '1 hour', 120, null)`,
      [STUDIO, B9],
    )
    const kavya = await finished(B9, 'Kavya Nair', '9000000031', true)
    // The design has never been saved.
    await q(`update st_missions set live_at = now() - interval '2 days', attendance_source = 'csv' where batch_id = $1 and number = 2`, [B9])
    expect(await afterChange(env, B9)).toBe(0)
    expect(await sweepGraduations(env)).toBe(0)
    // Saved, but the last live class is still to come.
    await q(`update st_batches set certificate = '{"look":"royal"}' where id = $1`, [B9])
    await q(`update st_missions set live_at = now() + interval '1 hour' where batch_id = $1 and number = 2`, [B9])
    expect(await afterChange(env, B9)).toBe(0)
    // The course has run, but the admin gives them by hand.
    await q(`update st_missions set live_at = now() - interval '2 days' where batch_id = $1 and number = 2`, [B9])
    await q(`update st_batches set settings = '{"graduation":{"auto_issue":false}}'::jsonb where id = $1`, [B9])
    expect(await afterChange(env, B9)).toBe(0)
    expect(await certOf(kavya)).toBeUndefined()
    await q(`update st_batches set settings = '{}'::jsonb where id = $1`, [B9])
    expect(await sweepGraduations(env)).toBe(1)
    expect((await certOf(kavya))!).toMatchObject({ name: 'Kavya Nair', issued_by: null })
    expect((await certOf(kavya))!.number).toMatch(/^WPM-\d{4}$/)
    expect(stCertificateDoc.parse((await admin(`/certificates/${(await certOf(kavya))!.id}/doc`)).body).design.look).toBe('royal')
  })

  it('follows a removed assignment: a student who has then sent everything gets theirs', async () => {
    const B10 = 'f3430000-0000-4000-8000-0000000000aa'.replace(/aa$/, 'ab')
    await q(
      `insert into st_batches (id, company_id, program_id, name, status, mission_count, certificate) values ($1, $2, $3, 'Batch 10', 'finished', 2, '{"look":"modern"}')`,
      [B10, STUDIO, PROGRAM],
    )
    await q(
      `insert into st_missions (company_id, batch_id, number, title, live_at, duration_min, attendance_source) values
         ($1, $2, 1, 'One', now() - interval '80 days', 120, 'csv'), ($1, $2, 2, 'Two', now() - interval '70 days', 120, 'csv')`,
      [STUDIO, B10],
    )
    const dev = await finished(B10, 'Dev Anand', '9000000041', true, 1)
    // A finished batch whose last live class was long ago is no longer swept.
    expect(await sweepGraduations(env)).toBe(0)
    const a2 = await assignmentOf(B10, 2)
    await q(`insert into files (id, company_id, name, mime, size_bytes, bytes, is_public) values ($1, $2, 'photo-1.jpg', 'image/jpeg', 3, '\x010203', false)`, [UUID(900), STUDIO])
    const other = await finished(B10, 'Half Done', '9000000042', true, 2)
    await q(`update st_submissions set files = array[$1::uuid] where member_id = $2`, [UUID(900), other])
    expect((await admin(`/assignments/${a2}`, 'DELETE', undefined, 'other')).status).toBe(404)
    expect((await admin(`/assignments/${a2}`, 'DELETE')).status).toBe(200)
    // Its sends went with it, and their photos with the sends.
    expect(await q(`select 1 from files where id = $1`, [UUID(900)])).toHaveLength(0)
    expect((await certOf(dev))!.name).toBe('Dev Anand')
    expect(await certOf(other)).toBeUndefined()
  })

  it('never lets a failure in the certificates undo what was saved', async () => {
    box.down = true
    expect(await afterChange(env, B7)).toBe(0)
    expect(await sweepGraduations(env)).toBe(0)
  })
})

describe('the AI check, when a send was not stored or has been sent too often', () => {
  const B11 = 'f3430000-0000-4000-8000-0000000000ac'
  const ISHA = 'f3430000-0000-4000-8000-0000000000d1'
  let isha = ''
  let a1 = ''
  const mine = () => aiCounts.get(`s|${ISHA}|${a1}`)

  beforeAll(async () => {
    // A batch in the middle of its course, its certificate never designed: nothing here can give one.
    await q(`insert into st_batches (id, company_id, program_id, name, status, mission_count, certificate) values ($1, $2, $3, 'Batch 11', 'active', 2, '{}')`, [B11, STUDIO, PROGRAM])
    await q(
      `insert into st_missions (company_id, batch_id, number, title, live_at, duration_min, attendance_source) values
         ($1, $2, 1, 'One', now() - interval '2 days', 120, 'csv'), ($1, $2, 2, 'Two', now() + interval '5 days', 120, null)`,
      [STUDIO, B11],
    )
    await q(
      `insert into st_members (id, company_id, batch_id, name, phone_norm, source, paid, created_at) values ($1, $2, $3, 'Isha Rao', '9000000051', 'sheet', true, now() - interval '30 days')`,
      [ISHA, STUDIO, B11],
    )
    a1 = await assignmentOf(B11, 1)
  })
  beforeEach(async () => {
    isha ||= await tokenOf('9000000051')
  })

  it('gives the check back when the studio’s space was full, so the link sent instead is still checked', async () => {
    const { indiaMidnight } = await import('./limits')
    const seen: unknown[] = []
    aiCheckDeps.client = fakeAi({ verdict: 'needs_redo', score: 3, criteria: [], summary: 'Add your photos.' }, seen)
    aiCheckDeps.fetch = async () => new Response('', { status: 200 })
    const [answered] = await q<{ n: number }>(`select count(*)::int as n from st_submissions where company_id = $1 and ai_checked_at >= $2::timestamptz`, [STUDIO, indiaMidnight()])
    await box.db!.exec(`
      create function test_full() returns trigger language plpgsql as $$ begin raise exception 'Your Starter plan keeps 2.0 GB of uploads. Upgrade to add more.' using errcode = '54000'; end $$;
      create trigger test_full before insert on files for each row execute function test_full();`)
    const refused: number[] = []
    for (let i = 0; i < 3; i++) refused.push((await send(isha, a1, { files: [file(JPEG, 'image/jpeg')] })).status)
    await box.db!.exec(`drop trigger test_full on files; drop function test_full();`)
    expect(refused).toEqual([409, 409, 409])
    expect(await sub(ISHA, a1)).toBeUndefined()
    // Nothing was sent, so nothing is counted: not one of her three, of the studio's day, or of her eight sends.
    expect(mine()).toBe(0)
    expect(aiCounts.get(`c|${STUDIO}`)).toBe(answered!.n)
    expect(sendCounts.get(`${ISHA}|${a1}`)).toBe(0)
    const link = await send(isha, a1, { links: ['https://drive.google.com/file/d/1abcDEF/view'] })
    expect(link.body).toEqual({ ok: true, status: 'ai_checking' })
    await until(async () => (await sub(ISHA, a1))!.status === 'needs_redo')
    expect(seen).toHaveLength(1)
    expect(mine()).toBe(1)
  })

  it('counts the same press of Send arriving twice as one check', async () => {
    const seen: unknown[] = []
    aiCheckDeps.client = fakeAi({ verdict: 'needs_redo', score: 3, criteria: [], summary: 'Add your photos.' }, seen)
    const both = await Promise.all([1, 2].map(() => send(isha, a1, { note: 'Second try', send_id: UUID(60) })))
    expect(both.map((r) => r.status).sort()).toEqual([200, 201])
    await until(async () => (await sub(ISHA, a1))!.status === 'needs_redo')
    expect((await sub(ISHA, a1))!.attempts).toBe(2)
    // One earlier today and this one: two of the day's three, not all of them.
    expect(mine()).toBe(2)
    expect((await send(isha, a1, { note: 'Third try' })).body).toEqual({ ok: true, status: 'ai_checking' })
    await until(async () => (await sub(ISHA, a1))!.status === 'needs_redo')
    expect(seen).toHaveLength(2)
  })

  it('says an sent more than five times is the coach’s for good -- not that today’s three checks are used', async () => {
    const seen: unknown[] = []
    aiCheckDeps.client = fakeAi({ verdict: 'passed', score: 8, criteria: [], summary: 'Lovely.' }, seen)
    // Five sends so far, the first of them days ago: none of today's checks has been used.
    await q(`update st_submissions set attempts = 5, first_submitted_at = now() - interval '3 days' where member_id = $1 and assignment_id = $2`, [ISHA, a1])
    const sixth = await send(isha, a1, { note: 'Sixth try' })
    expect(sixth.body).toEqual({ ok: true, status: 'needs_review' })
    expect((await sub(ISHA, a1))!).toMatchObject({
      status: 'needs_review',
      attempts: 6,
      ai_summary: COACH_WILL_CHECK,
      ai_error: 'This one has been sent more than five times, so the AI no longer checks it. It waits for you.',
    })
    expect(seen).toHaveLength(0)
    expect(mine()).toBe(0)
  })
})

describe('a student the list gave no name', () => {
  const NO_NAME = 'This student has no name yet. Type the name to print on the certificate.'
  const numbersUsed = async () => (await q<{ last: number }>(`select last from st_certificate_counters where company_id = $1`, [STUDIO]))[0]!.last

  it('gets no certificate under "Student 2209": the rule holds it, and by hand a name has to be typed', async () => {
    // A list row or a push with no name is stored as "Student 2209". Their phone was signed in before a name
    // was asked on the way in, so they have sent everything without anyone asking who they are.
    const id = await finished(B7, 'Student 2209', '9000002209', true)
    const t = await signedInBefore(id)
    const used = await numbersUsed()
    await afterChange(env, B7)
    await sweepGraduations(env)
    expect(await certOf(id)).toBeUndefined()
    // The phone hears what it hears for anything that is the studio's to do; nothing is theirs to send.
    expect(stStudentState.parse((await student(t, '/me')).body).graduation).toMatchObject({ left: 0, blocked: 'coach', certificate: null })
    // "Give their certificates" passes them over, and by hand the name to print is asked for.
    expect((await admin(`/batches/${B7}/certificates/issue-ready`, 'POST', { include_unpaid: true })).body).toEqual({ given: 0 })
    const none = await admin(`/members/${id}/certificate`, 'POST', {})
    expect(none.status).toBe(422)
    expect(none.body.error).toBe(NO_NAME)
    expect((await admin(`/members/${id}/certificate`, 'POST', { name: 'Student 2209' })).status).toBe(422)
    expect(await certOf(id)).toBeUndefined()
    expect(await numbersUsed()).toBe(used)
    // The coach types the name on the student's row: the rule gives the certificate by itself, under it.
    await q(`update st_members set name = 'meera das' where id = $1`, [id])
    expect(await afterChange(env, B7)).toBe(1)
    expect((await certOf(id))!).toMatchObject({ name: 'Meera Das', issued_by: null, name_fixes: 0 })
    // Or the name is typed as the certificate is given by hand.
    const other = await finished(B7, 'Student', '9000002208', true)
    expect(await afterChange(env, B7)).toBe(0)
    const made = await admin(`/members/${other}/certificate`, 'POST', { name: 'Nikhil Rao' })
    expect(made.status).toBe(201)
    expect((await certOf(other))!).toMatchObject({ name: 'Nikhil Rao', issued_by: OWNER })
  })

  it('names a certificate that still reads the stand-in without using up their one change, and their row too', async () => {
    const id = await finished(B7, 'Student 2210', '9000002210', true)
    await printedBefore(id, 'Student 2210')
    expect((await certOf(id))!).toMatchObject({ name: 'Student 2210', name_fixes: 0 })
    const t = await signedInBefore(id)
    for (const bad of ['Student 2210', 'Student', 'Rahul 🔥', 'Rahul Bose (Topper), Gold']) expect((await student(t, '/certificate/name', 'POST', { name: bad })).status).toBe(422)

    const named = stCertificateDoc.parse((await student(t, '/certificate/name', 'POST', { name: ' rahul  bose ' })).body)
    expect(named.certificate.name).toBe('Rahul Bose')
    expect((await certOf(id))!).toMatchObject({ name: 'Rahul Bose', name_before: null, name_fixes: 0 })
    expect(await q(`select name from st_members where id = $1`, [id])).toEqual([{ name: 'Rahul Bose' }])
    const me = stStudentState.parse((await student(t, '/me')).body)
    expect(me.me.first_name).toBe('Rahul')
    expect(me.graduation.name_fix_left).toBe(true)
    // The coach is not told of a "change": there was no name to change.
    const row = stCertificateRow.array().parse((await admin(`/batches/${B7}/certificates`)).body).find((r) => r.member_id === id)!
    expect(row).toMatchObject({ name: 'Rahul Bose', member_name: 'Rahul Bose', name_before: null })

    // From here it is the one spelling change everyone has.
    expect((await student(t, '/certificate/name', 'POST', { name: 'Rahul Bosé' })).status).toBe(200)
    expect((await certOf(id))!).toMatchObject({ name: 'Rahul Bosé', name_before: 'Rahul Bose', name_fixes: 1 })
    // ... which changes what is printed, not who they are on the coach's list.
    expect(await q(`select name from st_members where id = $1`, [id])).toEqual([{ name: 'Rahul Bose' }])
    expect((await student(t, '/certificate/name', 'POST', { name: 'Someone Else' })).status).toBe(409)
  })

  it('puts the name given at sign-in on a certificate that still read the stand-in, so the check page never says "Student 2216"', async () => {
    const id = await finished(B7, 'Student 2216', '9000002216', true)
    await printedBefore(id, 'Student 2216')
    const code = (await certOf(id))!.code
    expect((await signIn('9000002216')).body).toMatchObject({ status: 'name', known: true })
    const named = await signIn('9000002216', { name: 'farah khan' })
    expect(named.body.status).toBe('ok')
    expect(await nameOf(id)).toBe('Farah Khan')
    // Not a correction: nothing is used up, and nothing is kept as "what it read before".
    expect((await certOf(id))!).toMatchObject({ name: 'Farah Khan', name_fixes: 0, name_before: null })
    expect(stVerify.parse((await call(`/public/success/verify/${code}`)).body).doc!.certificate.name).toBe('Farah Khan')
    const me = stStudentState.parse((await student(named.body.token!, '/me')).body)
    expect(me.graduation.certificate?.name).toBe('Farah Khan')
    expect(me.graduation.name_fix_left).toBe(true)
  })

  it('is not given back under the stand-in either: the certificate takes the name on their row, or waits for one', async () => {
    const id = await finished(B7, 'Student 2217', '9000002217', true)
    await printedBefore(id, 'Student 2217')
    const cert = (await certOf(id))!
    await admin(`/certificates/${cert.id}`, 'PATCH', { revoked: true, reason: 'Printed with no name' })
    for (const back of [await admin(`/certificates/${cert.id}`, 'PATCH', { revoked: false }), await admin(`/members/${id}/certificate`, 'POST', {})]) {
      expect(back.status).toBe(422)
      expect(back.body.error).toBe(NO_NAME)
    }
    expect((await certOf(id))!).toMatchObject({ name: 'Student 2217' })
    expect((await certOf(id))!.revoked_at).not.toBeNull()
    // With the name on the student's row, Give back prints that.
    await q(`update st_members set name = 'gita rao' where id = $1`, [id])
    const given = stCertificateRow.parse((await admin(`/certificates/${cert.id}`, 'PATCH', { revoked: false })).body)
    expect(given).toMatchObject({ name: 'Gita Rao', revoked_at: null, name_before: null })
    // By the other button too: taken back again and still reading the stand-in, it comes back under the name on their row.
    await admin(`/certificates/${cert.id}`, 'PATCH', { revoked: true, reason: 'Again' })
    await q(`update st_certificates set name = 'Student 2217' where id = $1`, [cert.id])
    expect(stCertificateRow.parse((await admin(`/members/${id}/certificate`, 'POST', {})).body)).toMatchObject({ name: 'Gita Rao', revoked_at: null })
  })

  it('is still theirs to name when the one change is gone, and leaves a name the coach has typed on their row', async () => {
    const id = (await q<{ id: string }>(`select id from st_members where phone_norm = '9000002210'`))[0]!.id
    // As when someone typed the placeholder back onto the certificate after the student's own change.
    await q(`update st_certificates set name = 'Student 2210' where member_id = $1`, [id])
    await q(`update st_members set name = 'Rahul B' where id = $1`, [id])
    const t = await tokenOf('9000002210')
    expect(stStudentState.parse((await student(t, '/me')).body).graduation.name_fix_left).toBe(true)
    expect((await student(t, '/certificate/name', 'POST', { name: 'Rahul Bose' })).status).toBe(200)
    expect((await certOf(id))!).toMatchObject({ name: 'Rahul Bose', name_fixes: 1 })
    expect(await q(`select name from st_members where id = $1`, [id])).toEqual([{ name: 'Rahul B' }])
    expect((await student(t, '/certificate/name', 'POST', { name: 'Rahul Bosu' })).status).toBe(409)
  })

  it('does not come to that for a student who signs in today: their name is asked first, and is what gets printed', async () => {
    const id = await finished(B7, 'Student 2214', '9000002214', true)
    expect((await signIn('9000002214')).body).toMatchObject({ status: 'name', known: true })
    const named = await signIn('9000002214', { name: 'kavya iyer' })
    expect(named.body.status).toBe('ok')
    // Sent everything already, so saving the name is what lets the rule give the certificate -- with the name on it.
    expect((await certOf(id))!).toMatchObject({ name: 'Kavya Iyer', name_fixes: 0 })
    const me = stStudentState.parse((await student(named.body.token!, '/me')).body)
    // Typed in small letters: the list keeps it as a name.
    expect(me.me.name).toBe('Kavya Iyer')
    expect(me.graduation.certificate?.name).toBe('Kavya Iyer')
  })
})

describe('a certificate printed with a name the coach wrote', () => {
  it('is changed by the student once like any other, with the old one kept, and never changes the coach’s list', async () => {
    // Names a coach types to tell students apart. Neither could be typed on the phone; both are names all the same.
    for (const [written, phone] of [
      ['Ravi Kumar 2', '9000002301'],
      ['Vb Kiran (Pune)', '9000002302'],
    ] as const) {
      const id = await finished(B7, written, phone, true)
      await afterChange(env, B7)
      expect((await certOf(id))!, written).toMatchObject({ name: written, name_fixes: 0, name_before: null })
      // Not the list's stand-in, so nobody asked them for a name at sign-in.
      const t = await tokenOf(phone)
      const left = async () => stStudentState.parse((await student(t, '/me')).body).graduation.name_fix_left
      expect(await left(), written).toBe(true)

      const first = await student(t, '/certificate/name', 'POST', { name: 'Somebody Else' })
      expect(first.status, written).toBe(200)
      // The one correction: counted, with what it read kept for the coach.
      expect((await certOf(id))!, written).toMatchObject({ name: 'Somebody Else', name_before: written, name_fixes: 1 })
      // The coach's own row is not the student's to rewrite.
      expect(await nameOf(id), written).toBe(written)
      const row = stCertificateRow.array().parse((await admin(`/batches/${B7}/certificates`)).body).find((r) => r.member_id === id)!
      expect(row, written).toMatchObject({ name: 'Somebody Else', member_name: written, name_before: written })
      expect(await left(), written).toBe(false)
      const second = await student(t, '/certificate/name', 'POST', { name: 'Another Person' })
      expect(second.status, written).toBe(409)
      expect((await certOf(id))!.name, written).toBe('Somebody Else')
      expect(await nameOf(id), written).toBe(written)
    }
  })
})

describe('what a coach’s decision leaves on a send', () => {
  it('takes away "Your coach will check this one." once the coach has, and keeps what the AI itself wrote', async () => {
    const [m] = await q<{ id: string }>(
      `insert into st_members (company_id, batch_id, name, phone_norm, source, paid, created_at)
       values ($1, $2, 'Aarav Mehta', '9000002401', 'sheet', true, now() - interval '30 days') returning id`,
      [STUDIO, B7],
    )
    const id = m!.id
    const t = await tokenOf('9000002401')
    const [a1, a2] = [await assignmentOf(B7, 1), await assignmentOf(B7, 2)]
    const shown = async (a: string) => stStudentState.parse((await student(t, '/me')).body).assignments.find((x) => x.id === a)!.submission!

    // No AI to ask: the send waits for the coach, and the student is told so.
    expect((await send(t, a1, { note: 'Mission 1' })).body).toEqual({ ok: true, status: 'needs_review' })
    expect((await shown(a1)).ai_summary).toBe(COACH_WILL_CHECK)
    // The second the AI looked at and could not decide: the sentence is its own, about the work.
    aiCheckDeps.client = fakeAi({ verdict: 'unsure', score: 5, criteria: [], summary: 'I could not tell if these were shot indoors.' })
    expect((await send(t, a2, { note: 'Mission 2' })).body.status).toBe('ai_checking')
    await until(async () => (await sub(id, a2))!.status === 'needs_review')
    expect((await sub(id, a2))!.ai_summary).toBe('I could not tell if these were shot indoors.')

    // The coach passes the first with a score. "Will check" is no longer true, and is not said beside "Passed".
    expect((await admin(`/submissions/${(await sub(id, a1))!.id}/review`, 'POST', { decision: 'pass', score: 8 })).status).toBe(200)
    expect((await sub(id, a1))!).toMatchObject({ status: 'passed', ai_score: 8, ai_summary: null, reviewed_by: OWNER })
    expect(await shown(a1)).toMatchObject({ status: 'passed', ai_summary: null, reviewed_by_name: 'Asha' })
    // The second is sent back with a note: the AI's own sentence stays with it.
    expect((await admin(`/submissions/${(await sub(id, a2))!.id}/review`, 'POST', { decision: 'redo', note: 'Photo 3 is dark' })).status).toBe(200)
    expect((await sub(id, a2))!).toMatchObject({ status: 'needs_redo', ai_summary: 'I could not tell if these were shot indoors.' })
    expect(await shown(a2)).toMatchObject({ status: 'needs_redo', ai_summary: 'I could not tell if these were shot indoors.', review_note: 'Photo 3 is dark' })
    // Sent again with no AI to ask, the stand-in is back while it waits -- and goes again with the decision.
    aiCheckDeps.client = null
    expect((await send(t, a2, { note: 'Mission 2, brighter' })).body.status).toBe('needs_review')
    expect((await shown(a2)).ai_summary).toBe(COACH_WILL_CHECK)
    expect((await admin(`/submissions/${(await sub(id, a2))!.id}/review`, 'POST', { decision: 'redo', note: 'Still dark' })).status).toBe(200)
    expect((await shown(a2)).ai_summary).toBeNull()
  })
})
