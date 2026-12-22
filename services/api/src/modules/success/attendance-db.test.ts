import { generateKeyPairSync } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite, type Transaction } from '@electric-sql/pglite'
import { Hono, type Context, type Next } from 'hono'
import type { TransactionSql } from 'postgres'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveAccess, type AccessInput } from '@ipc/permissions'
import { stAttendanceView, stBatchDryRun, stCsvPreview, stMember, stMission, stOverview, stSheetPreview, stSyncResult, type StSettings } from '@ipc/contracts'
import { DEFAULT_SUCCESS_SETTINGS } from '@ipc/domain'
import type { AppEnv, AuthContext } from '../../context'
import type * as DbModule from '../../lib/db'
import { errorHandler } from '../../middleware/errors'
import { requestId } from '../../middleware/request-id'
import { indiaClock, indiaDay } from './attendance-words'

/**
 * API-A's routes (attendance, the student list, batches, the list push) run
 * as written against every migration in PGlite, with row security on for the
 * studio's people. Only the auth middleware, the postgres.js driver, Zoom's
 * own servers and API-B's certificates module are stand-ins: the driver's
 * `sql` tag runs each statement on one PGlite transaction, as the signed-in
 * person (withUser) or as the service (withService).
 *
 * The tests run in order and share one database, as a week of a batch does.
 */
const migDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..', 'supabase', 'migrations')

const OWNER = 'f3440000-0000-4000-8000-000000000001'
const OTHER = 'f3440000-0000-4000-8000-000000000002'
const STUDIO = 'f3440000-0000-4000-8000-0000000000aa'
const ELSEWHERE = 'f3440000-0000-4000-8000-0000000000bb'
const PROGRAM = 'f3440000-0000-4000-8000-0000000000a1'
const THEIR_PROGRAM = 'f3440000-0000-4000-8000-0000000000b1'
const B7 = 'f3440000-0000-4000-8000-0000000000a7'
const BX = 'f3440000-0000-4000-8000-0000000000b7'
const M1 = 'f3440000-0000-4000-8000-0000000000d1'
const M2 = 'f3440000-0000-4000-8000-0000000000d2'
const M3 = 'f3440000-0000-4000-8000-0000000000d3'
const MX = 'f3440000-0000-4000-8000-0000000000d9'
const PRIYA = 'f3440000-0000-4000-8000-0000000000c1'
const ROHAN = 'f3440000-0000-4000-8000-0000000000c2'
const SNEHA = 'f3440000-0000-4000-8000-0000000000c3'
const STRANGER = 'f3440000-0000-4000-8000-0000000000c9'

const box = vi.hoisted(() => ({
  db: null as PGlite | null,
  /** Every batch API-B's afterChange was called for, in order. */
  changed: [] as string[],
}))

interface Fragment {
  readonly strings: readonly string[]
  readonly values: readonly unknown[]
}
const isFragment = (v: unknown): v is Fragment => typeof v === 'object' && v !== null && 'strings' in v && 'values' in v
const isJson = (v: unknown): v is { json: unknown } => typeof v === 'object' && v !== null && 'json' in v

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
  return Object.assign(tag, { json: (v: unknown) => ({ json: v }) }) as unknown as TransactionSql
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

// API-B's modules: here only that they are called, and with which batch.
vi.mock('./certificates', () => ({
  afterChange: vi.fn(async (_env: unknown, batch: string) => {
    box.changed.push(batch)
    return 0
  }),
  sweepGraduations: vi.fn(async () => 7),
}))
vi.mock('./ai-check', () => ({ rerunStaleChecks: vi.fn(async () => 0) }))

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
const { batchesRoutes } = await import('./routes-batches')
const { missionsRoutes } = await import('./routes-missions')
const { membersRoutes } = await import('./routes-members')
const { successIngestRouter, ingestLimits, pushBody } = await import('./routes-ingest')
const { HitStore } = await import('../../middleware/security')
const { runSuccessSync, syncMissionFromZoom, syncPaidList } = await import('./sync')
const { relinkUnmatched } = await import('./attendance')
const { ZOOM_OFF } = await import('./zoom')
const db = await import('../../lib/db')

const app = new Hono<AppEnv>()
app.use('*', requestId)
app.use('/success/*', requireAuth)
app.route('/success', batchesRoutes)
app.route('/success', missionsRoutes)
app.route('/success', membersRoutes)
app.route('/webhooks', successIngestRouter)
app.onError(errorHandler)
const env = { ENVIRONMENT: 'test', APP_URL: 'https://app.test/', ZOOM_ACCOUNT_ID: 'acc', ZOOM_CLIENT_ID: 'cid', ZOOM_CLIENT_SECRET: 'secret' } as AppEnv['Bindings']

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
}
async function call<T = Record<string, unknown>>(path: string, init: RequestInit = {}): Promise<Reply<T>> {
  const res = await app.request(path, init, env)
  const text = await res.text()
  let body: unknown = {}
  try {
    body = text ? JSON.parse(text) : {}
  } catch {
    body = { raw: text }
  }
  return { status: res.status, body: body as T & { error?: string } }
}
const admin = <T = Record<string, unknown>>(path: string, method = 'GET', body?: unknown, who = 'owner') =>
  call<T>(`/success${path}`, {
    method,
    headers: { 'x-test-person': who, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
const push = (key: string, body: unknown, type = 'application/json') =>
  call<{ ok?: boolean; added?: number; updated?: number; removed?: number; unpaid?: number }>(`/webhooks/success/${key}`, {
    method: 'POST',
    headers: { 'content-type': type },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

// ── Times: every mission is at a fixed India clock time, so the sentences are the same on any day ──
const IST = 330 * 60_000
const DAY = 86_400_000
/** `days` from today (India), at `hour` o'clock India time. */
const indiaAt = (days: number, hour: number): number => Math.floor((Date.now() + IST) / DAY) * DAY - IST + days * DAY + hour * 3_600_000
const LIVE1 = indiaAt(-10, 11)
const LIVE2 = indiaAt(-3, 11)
const LIVE3 = indiaAt(4, 11)
const p2 = (n: number) => String(n).padStart(2, '0')
/** A time as Zoom's report writes it for an India account: "12/22/2026 11:02:13 AM". */
function stamp(ms: number): string {
  const d = new Date(ms + IST)
  const h = d.getUTCHours()
  return `${p2(d.getUTCMonth() + 1)}/${p2(d.getUTCDate())}/${d.getUTCFullYear()} ${p2(h % 12 || 12)}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())} ${h < 12 ? 'AM' : 'PM'}`
}
type Person = [name: string, email: string, fromMin: number, toMin: number]
/** A participants report for a class at `live`: each person from and to so many minutes after it. */
const report = (live: number, people: Person[]): string =>
  [
    'Meeting ID,Topic,Start Time,End Time,User Email,Duration (Minutes),Participants',
    `81234567890,The class,${stamp(live)},${stamp(live + 120 * 60_000)},host@studio.test,120,${people.length}`,
    '',
    'Name (Original Name),User Email,Join Time,Leave Time,Duration (Minutes),Guest',
    ...people.map(([name, email, a, b]) => `${name},${email},${stamp(live + a * 60_000)},${stamp(live + b * 60_000)},${b - a},Yes`),
  ].join('\n')
const CLASS: Person[] = [
  ['Priya Shah', '', 0, 120],
  ['Sneha Kapoor', '', 1, 119],
  ['iPhone', '', 0, 60],
  ['IPC Host', '', -2, 121],
]

interface Row {
  id: string
  member_id: string | null
  zoom_name: string | null
  joined_at: string | null
  left_at: string | null
  minutes: number
  stayed_to_end: boolean
  matched_by: string | null
  by_hand: boolean
}
/** A mission's rows by Zoom name (capitals first, as plain code order has it), those without one last. */
const rowsOf = async (mission: string) => {
  const rows = await q<Row>(`select id, member_id, zoom_name, joined_at, left_at, minutes, stayed_to_end, matched_by, by_hand from st_attendance where mission_id = $1`, [mission])
  const name = (r: Row) => r.zoom_name ?? '\uffff'
  const cmp = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0)
  return rows.sort((a, b) => cmp(name(a), name(b)) || cmp(a.member_id ?? '', b.member_id ?? ''))
}
const rowOf = async (mission: string, member: string) => (await rowsOf(mission)).find((r) => r.member_id === member)
const memberRow = async (id: string) =>
  (await q<{ name: string; phone_norm: string; email: string | null; paid: boolean; paid_off_at: string | null; archived_at: string | null; source: string; zoom_aliases: string[] }>(
    `select name, phone_norm, email, paid, paid_off_at, archived_at, source, zoom_aliases from st_members where id = $1`,
    [id],
  ))[0]!
const batchRow = async (id: string) =>
  (await q<{ zoom_ignore: string[]; zoom_meeting_id: string | null; join_url: string | null; join_code: string; ingest_key: string; ingest_count: number; ingest_last_at: string | null; ingest_last_error: string | null; mission_count: number; settings: Record<string, unknown>; certificate: Record<string, unknown>; paid_sheet_url: string | null; bare_join: boolean; name: string }>(
    `select zoom_ignore, zoom_meeting_id, join_url, join_code, ingest_key, ingest_count, ingest_last_at, ingest_last_error, mission_count, settings, certificate, paid_sheet_url, bare_join, name from st_batches where id = $1`,
    [id],
  ))[0]!
const missionRow = async (id: string) =>
  (await q<{ live_at: string; attendance_source: string | null; zoom_synced_at: string | null; zoom_sync_error: string | null }>(
    `select live_at, attendance_source, zoom_synced_at, zoom_sync_error from st_missions where id = $1`,
    [id],
  ))[0]!

beforeAll(async () => {
  const pg = new PGlite({
    parsers: { 1082: (v: string) => v, 1184: iso, 1114: iso, 1700: (v: string) => Number(v), 20: (v: string) => Number(v) },
  })
  await pg.exec(`create schema if not exists auth;`)
  await pg.exec(`create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null, encrypted_password text);`)
  await pg.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`)
  for (const r of ['authenticated', 'anon', 'authenticator']) await pg.exec(`create role ${r};`)
  await pg.exec(`create role service_role nologin noinherit bypassrls;`)
  await pg.exec(`grant usage on schema public to anon, authenticated, service_role;`)
  await pg.exec(`alter default privileges in schema public grant select, insert, update, delete on tables to authenticated, service_role;`)
  await pg.exec(`alter default privileges in schema public grant usage, select on sequences to authenticated, service_role;`)
  await pg.exec(`alter default privileges in schema public grant execute on functions to authenticated, service_role;`)
  for (const f of readdirSync(migDir).filter((x) => x.endsWith('.sql') && !x.startsWith('0000_')).sort()) {
    await pg.exec(readFileSync(join(migDir, f), 'utf8'))
  }
  await pg.exec(`grant usage on schema auth to authenticated, service_role; grant execute on all functions in schema auth to authenticated, service_role;`)
  const at = (ms: number) => new Date(ms).toISOString()
  await pg.exec(`
    insert into auth.users (id, email) values ('${OWNER}', 'asha@studio.test'), ('${OTHER}', 'x@other.test');
    insert into companies (id, name, display_name, owner_user_id) values
      ('${STUDIO}', 'Asha Studio Pvt', 'Asha Studio', '${OWNER}'), ('${ELSEWHERE}', 'Other Studio', null, '${OTHER}');
    insert into users (user_id, company_id, role, name, email, status) values
      ('${OWNER}', '${STUDIO}', 'super_admin', 'Asha Rao', 'asha@studio.test', 'active'),
      ('${OTHER}', '${ELSEWHERE}', 'super_admin', 'Other', 'x@other.test', 'active');
    -- The first studio is switched on for the server's Zoom keys; the other is not.
    insert into company_entitlements (company_id, key, enabled) values ('${STUDIO}', 'success_zoom', true);
    insert into st_programs (id, company_id, name, app_title) values
      ('${PROGRAM}', '${STUDIO}', 'Wedding Photography Mastery', 'Asha Success'),
      ('${THEIR_PROGRAM}', '${ELSEWHERE}', 'Other course', 'Tracker');
    insert into st_batches (id, company_id, program_id, name, status, mission_count, zoom_meeting_id) values
      ('${B7}', '${STUDIO}', '${PROGRAM}', 'Batch 7', 'active', 3, null),
      ('${BX}', '${ELSEWHERE}', '${THEIR_PROGRAM}', 'Their batch', 'active', 1, '899999999');
    insert into st_missions (id, company_id, batch_id, number, title, live_at, duration_min) values
      ('${M1}', '${STUDIO}', '${B7}', 1, 'Light', '${at(LIVE1)}', 120),
      ('${M2}', '${STUDIO}', '${B7}', 2, 'Albums', '${at(LIVE2)}', 120),
      ('${M3}', '${STUDIO}', '${B7}', 3, 'Pricing', '${at(LIVE3)}', 120),
      ('${MX}', '${ELSEWHERE}', '${BX}', 1, 'Theirs', '${at(LIVE2)}', 120);
    insert into st_members (id, company_id, batch_id, name, phone_norm, email, source, paid, created_at) values
      ('${PRIYA}', '${STUDIO}', '${B7}', 'Priya Shah', '9876543210', 'priya@mail.test', 'sheet', true, now() - interval '30 days'),
      ('${ROHAN}', '${STUDIO}', '${B7}', 'Rohan Verma', '9811122233', null, 'sheet', false, now() - interval '30 days'),
      ('${SNEHA}', '${STUDIO}', '${B7}', 'Sneha Kapoor', '9000000001', null, 'sheet', true, now() - interval '30 days'),
      ('${STRANGER}', '${ELSEWHERE}', '${BX}', 'Someone Else', '9000000009', null, 'sheet', true, now() - interval '30 days');
  `)
  box.db = pg
}, 300_000)

beforeEach(() => {
  box.changed = []
  ingestLimits.perKey = new HitStore(2000)
})

describe('a Zoom file', () => {
  const csv = report(LIVE2, CLASS)

  it('is a preview first: who matched, who is left, and nothing saved', async () => {
    const r = await admin(`/missions/${M2}/attendance/csv`, 'POST', { csv })
    expect(r.status).toBe(200)
    const view = stCsvPreview.parse(r.body)
    expect(view).toMatchObject({ saved: false, skipped: 0, session_minutes: 120, moved: null })
    expect(view.rows.map((x) => [x.zoom_name, x.member_name, x.matched_by, x.minutes, x.stayed_to_end])).toEqual([
      ['IPC Host', null, null, 120, true],
      ['iPhone', null, null, 60, false],
      ['Priya Shah', 'Priya Shah', 'name', 120, true],
      ['Sneha Kapoor', 'Sneha Kapoor', 'name', 118, true],
    ])
    expect(await rowsOf(M2)).toEqual([])
    expect((await missionRow(M2)).attendance_source).toBeNull()
    expect(box.changed).toEqual([])
  })

  it('refuses another day’s file in one sentence naming both days, and a "Show unique users" export', async () => {
    const lastWeek = await admin(`/missions/${M2}/attendance/csv`, 'POST', { csv: report(LIVE2 - 7 * DAY, CLASS), save: true })
    expect(lastWeek.status).toBe(409)
    expect(lastWeek.body.error).toBe(`This file is from ${indiaDay(LIVE2 - 7 * DAY)}. Mission 2 is on ${indiaDay(LIVE2)}. Pick that day's file, or change the mission's date.`)
    const unique = await admin(`/missions/${M2}/attendance/csv`, 'POST', { csv: 'Name (Original Name),User Email,Total Duration (Minutes),Guest\nPriya Shah,,118,Yes', save: true })
    expect(unique.status).toBe(422)
    expect(unique.body.error).toBe('Export it again in Zoom with Show unique users unticked.')
    const empty = await admin(`/missions/${M2}/attendance/csv`, 'POST', { csv: 'a,b\n1,2' })
    expect(empty.status).toBe(422)
    expect(await rowsOf(M2)).toEqual([])
    // Somebody else's mission is not there at all.
    expect((await admin(`/missions/${MX}/attendance/csv`, 'POST', { csv })).status).toBe(404)
    expect((await admin(`/missions/${M2}/attendance`, 'GET', undefined, 'other')).status).toBe(404)
  })

  it('saves it: rows stored, "not a student" remembered for the batch, the mission recorded', async () => {
    const r = await admin(`/missions/${M2}/attendance/csv`, 'POST', { csv, save: true, links: { 'name:ipc host': 'ignore' } })
    expect(r.status).toBe(200)
    expect(stCsvPreview.parse(r.body).saved).toBe(true)
    expect((await rowsOf(M2)).map((x) => [x.zoom_name, x.member_id, x.matched_by, x.minutes, x.by_hand])).toEqual([
      ['IPC Host', null, 'ignored', 120, false],
      ['Priya Shah', PRIYA, 'name', 120, false],
      ['Sneha Kapoor', SNEHA, 'name', 118, false],
      ['iPhone', null, null, 60, false],
    ])
    expect((await missionRow(M2)).attendance_source).toBe('csv')
    expect((await batchRow(B7)).zoom_ignore).toEqual(['ipc host'])
    expect(box.changed).toEqual([B7])
  })

  it('shows every row, who has none, and the names set aside', async () => {
    const v = stAttendanceView.parse((await admin(`/missions/${M2}/attendance`)).body)
    expect(v.rows.map((x) => [x.member_name ?? x.zoom_name, x.matched_by])).toEqual([
      ['iPhone', null],
      ['Priya Shah', 'name'],
      ['Sneha Kapoor', 'name'],
      ['IPC Host', 'ignored'],
    ])
    expect(v.absent).toEqual([{ id: ROHAN, name: 'Rohan Verma', joined_after: false }])
    expect(v.ignored).toEqual(['ipc host'])
    expect(v.mission.recorded).toBe(true)
    expect(v.session_minutes).toBe(120)
  })
})

describe('linking a second device', () => {
  it('folds it into the student’s one row, and does not remember a device’s name', async () => {
    const iphone = (await rowsOf(M2)).find((x) => x.zoom_name === 'iPhone')!
    const r = await admin<{ ok: boolean; merged: boolean }>(`/attendance/${iphone.id}`, 'PATCH', { member_id: PRIYA })
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ ok: true, merged: true })
    const rows = await rowsOf(M2)
    expect(rows).toHaveLength(3)
    // 120 + 60 minutes, in a 120-minute span and class: 120.
    expect(await rowOf(M2, PRIYA)).toMatchObject({ zoom_name: 'Priya Shah + iPhone', minutes: 120, stayed_to_end: true, by_hand: false })
    expect((await memberRow(PRIYA)).zoom_aliases).toEqual([])
    expect(box.changed).toEqual([B7])
  })

  it('remembers a person’s own name for next week, unless told "this mission only"; a move takes it off the first student', async () => {
    // Two more people Zoom saw, straight into the table as a read would leave them.
    await q(
      `insert into st_attendance (company_id, mission_id, zoom_name, joined_at, left_at, minutes, stayed_to_end, source) values
         ($1, $2, 'Aunty Meera', $3, $4, 30, false, 'csv'), ($1, $2, 'Studio Two', $3, $4, 30, false, 'csv')`,
      [STUDIO, M1, new Date(LIVE1).toISOString(), new Date(LIVE1 + 30 * 60_000).toISOString()],
    )
    const [meera, two] = await rowsOf(M1)
    expect((await admin(`/attendance/${meera!.id}`, 'PATCH', { member_id: ROHAN })).body).toEqual({ ok: true, merged: false })
    expect((await memberRow(ROHAN)).zoom_aliases).toEqual(['aunty meera'])
    // Wrong student: move it. The name leaves Rohan and goes to Sneha.
    await admin(`/attendance/${meera!.id}`, 'PATCH', { member_id: SNEHA })
    expect((await memberRow(ROHAN)).zoom_aliases).toEqual([])
    expect((await memberRow(SNEHA)).zoom_aliases).toEqual(['aunty meera'])
    // "Don't know": set aside for this mission, not for the batch.
    await admin(`/attendance/${two!.id}`, 'PATCH', { member_id: null, ignore: true, remember: false })
    expect((await rowsOf(M1)).find((x) => x.id === two!.id)).toMatchObject({ member_id: null, matched_by: 'ignored' })
    expect((await batchRow(B7)).zoom_ignore).toEqual(['ipc host'])
    // "Not a student": for the batch.
    await admin(`/attendance/${two!.id}`, 'PATCH', { member_id: null, ignore: true })
    expect((await batchRow(B7)).zoom_ignore.sort()).toEqual(['ipc host', 'studio two'])
    // A row or a student of another studio is not there.
    expect((await admin(`/attendance/${meera!.id}`, 'PATCH', { member_id: STRANGER })).status).toBe(404)
    expect((await admin(`/attendance/${meera!.id}`, 'PATCH', { member_id: PRIYA }, 'other')).status).toBe(404)
  })

  it('takes a name back off the "not a student" list, and its rows go back to "Who is this?"', async () => {
    const r = await admin<{ ok: boolean; ignored: string[] }>(`/batches/${B7}/zoom-ignore/remove`, 'POST', { name: 'Studio Two' })
    expect(r.body).toEqual({ ok: true, ignored: ['ipc host'] })
    expect((await rowsOf(M1)).find((x) => x.zoom_name === 'Studio Two')).toMatchObject({ member_id: null, matched_by: null })
    expect((await admin(`/batches/${BX}/zoom-ignore/remove`, 'POST', { name: 'x' })).status).toBe(404)
    // Tidy up for the tests below: mission 1 starts with nothing.
    await q(`delete from st_attendance where mission_id = $1`, [M1])
    await q(`update st_members set zoom_aliases = '{}' where batch_id = $1`, [B7])
  })
})

describe('marks by hand', () => {
  it('marks a student Zoom never saw, and one it did (Zoom’s times kept)', async () => {
    const came = await admin(`/missions/${M2}/attendance/manual`, 'PUT', { member_id: ROHAN, mark: 'present' })
    expect(came.status).toBe(200)
    const v = stAttendanceView.parse(came.body)
    expect(v.rows.find((x) => x.member_id === ROHAN)).toMatchObject({ by_hand: true, minutes: 120, stayed_to_end: true, joined_at: null, matched_by: 'manual' })
    expect(v.absent).toEqual([])
    const before = (await rowOf(M2, SNEHA))!
    await admin(`/missions/${M2}/attendance/manual`, 'PUT', { member_id: SNEHA, mark: 'absent' })
    expect(await rowOf(M2, SNEHA)).toMatchObject({ id: before.id, by_hand: true, minutes: 0, stayed_to_end: false, joined_at: before.joined_at, left_at: before.left_at })
    await admin(`/missions/${M2}/attendance/manual`, 'PUT', { member_id: SNEHA, mark: 'left' })
    expect(await rowOf(M2, SNEHA)).toMatchObject({ by_hand: true, minutes: 60, stayed_to_end: false })
    // One mark records nothing for the class: the source is still the file's.
    expect((await missionRow(M2)).attendance_source).toBe('csv')
    expect(box.changed).toEqual([B7, B7, B7])
  })

  it('refuses a class that has not started, a student of another batch, and another studio’s mission', async () => {
    const early = await admin(`/missions/${M3}/attendance/manual`, 'PUT', { member_id: ROHAN, mark: 'present' })
    expect(early.status).toBe(409)
    expect(early.body.error).toBe('This live class has not started yet.')
    expect((await admin(`/missions/${M3}/attendance/close`, 'POST')).status).toBe(409)
    expect((await admin(`/missions/${M2}/attendance/manual`, 'PUT', { member_id: STRANGER, mark: 'present' })).status).toBe(404)
    expect((await admin(`/missions/${MX}/attendance/manual`, 'PUT', { member_id: ROHAN, mark: 'present' })).status).toBe(404)
    expect((await admin(`/missions/${M2}/attendance/manual`, 'PUT', { member_id: ROHAN, mark: 'maybe' })).status).toBe(422)
  })

  it('survive the file being saved again, and so does the device linked by hand', async () => {
    const r = await admin(`/missions/${M2}/attendance/csv`, 'POST', { csv: report(LIVE2, CLASS), save: true })
    expect(r.status).toBe(200)
    // The preview says whose mark stands.
    expect(stCsvPreview.parse(r.body).rows.find((x) => x.member_id === SNEHA)).toMatchObject({ by_hand: true, minutes: 60 })
    const rows = await rowsOf(M2)
    expect(rows.map((x) => [x.zoom_name, x.member_id, x.matched_by, x.minutes, x.by_hand])).toEqual([
      ['IPC Host', null, 'ignored', 120, false],
      ['Sneha Kapoor', SNEHA, 'manual', 60, true],
      ['iPhone + Priya Shah', PRIYA, 'manual', 120, false],
      [null, ROHAN, 'manual', 120, true],
    ])
    // Nothing went to next week from a re-read.
    expect((await memberRow(PRIYA)).zoom_aliases).toEqual([])
  })

  it('undo goes back to what Zoom said, or to no row at all', async () => {
    await admin(`/missions/${M2}/attendance/manual`, 'PUT', { member_id: SNEHA, mark: 'clear' })
    expect(await rowOf(M2, SNEHA)).toMatchObject({ by_hand: false, minutes: 118, stayed_to_end: true })
    const v = stAttendanceView.parse((await admin(`/missions/${M2}/attendance/manual`, 'PUT', { member_id: ROHAN, mark: 'clear' })).body)
    expect(await rowOf(M2, ROHAN)).toBeUndefined()
    expect(v.absent).toEqual([{ id: ROHAN, name: 'Rohan Verma', joined_after: false }])
    // Undoing where there is no mark changes nothing.
    await admin(`/missions/${M2}/attendance/manual`, 'PUT', { member_id: PRIYA, mark: 'clear' })
    expect(await rowOf(M2, PRIYA)).toMatchObject({ minutes: 120, by_hand: false })
  })

  it('"everyone else did not come" marks the rest absent and records the class', async () => {
    await admin(`/missions/${M1}/attendance/manual`, 'PUT', { member_id: PRIYA, mark: 'present' })
    expect((await missionRow(M1)).attendance_source).toBeNull()
    const v = stAttendanceView.parse((await admin(`/missions/${M1}/attendance/close`, 'POST')).body)
    expect(v.mission).toMatchObject({ attendance_source: 'manual', recorded: true })
    expect(v.rows.map((x) => [x.member_name, x.minutes, x.by_hand])).toEqual([
      ['Priya Shah', 120, true],
      ['Rohan Verma', 0, true],
      ['Sneha Kapoor', 0, true],
    ])
    expect(v.absent).toEqual([])
    // On a class a file already recorded, the source stays the file's.
    await admin(`/missions/${M2}/attendance/close`, 'POST')
    expect((await missionRow(M2)).attendance_source).toBe('csv')
    expect(await rowOf(M2, ROHAN)).toMatchObject({ minutes: 0, by_hand: true })
  })
})

describe('a class held at another time that day', () => {
  let m4 = ''
  const live = indiaAt(-2, 20)
  const ran: Person[] = [
    ['Priya Shah', '', -295, -170],
    ['Sneha Kapoor', '', -294, -170],
    ['Rohan Verma', '', -295, -240],
  ]

  it('a new mission joins the plan', async () => {
    const r = await admin(`/batches/${B7}/missions`, 'POST', { number: 4, title: 'Selling albums', live_at: new Date(live).toISOString() })
    expect(r.status).toBe(201)
    m4 = stMission.parse(r.body).id
    expect((await batchRow(B7)).mission_count).toBe(4)
    expect((await admin(`/batches/${B7}/missions`, 'POST', { number: 4, title: 'Again' })).status).toBe(409)
    expect((await admin(`/batches/${BX}/missions`, 'POST', { number: 2, title: 'Not mine' })).status).toBe(404)
    expect(box.changed).toEqual([B7])
  })

  it('is said in the preview, scored on its real time, and the mission moves when it is saved', async () => {
    const csv = report(live, ran)
    const preview = stCsvPreview.parse((await admin(`/missions/${m4}/attendance/csv`, 'POST', { csv })).body)
    const start = live - 295 * 60_000
    expect(preview.moved).toEqual({ note: 'The class ran 3:05–5:10 pm, not 8 pm.', live_at: new Date(start).toISOString() })
    expect(preview.rows.find((x) => x.member_id === PRIYA)).toMatchObject({ minutes: 125, stayed_to_end: true })
    expect(preview.rows.find((x) => x.member_id === ROHAN)).toMatchObject({ minutes: 55, stayed_to_end: false })
    expect(new Date((await missionRow(m4)).live_at).getTime()).toBe(live)
    const saved = stCsvPreview.parse((await admin(`/missions/${m4}/attendance/csv`, 'POST', { csv, save: true })).body)
    expect(saved.moved?.note).toBe(`The class ran 3:05–5:10 pm, not 8 pm. Mission 4 now starts at ${indiaClock(start)}.`)
    expect(new Date((await missionRow(m4)).live_at).getTime()).toBe(start)
    expect(await rowOf(m4, PRIYA)).toMatchObject({ minutes: 125, stayed_to_end: true })
    // Saved again on the moved mission: on time now, nothing more to say.
    expect(stCsvPreview.parse((await admin(`/missions/${m4}/attendance/csv`, 'POST', { csv })).body).moved).toBeNull()
  })

  it('a removed mission takes its attendance, and the batch plans one fewer', async () => {
    expect((await admin(`/missions/${m4}`, 'DELETE')).status).toBe(200)
    expect(await rowsOf(m4)).toEqual([])
    expect((await batchRow(B7)).mission_count).toBe(3)
    expect((await admin(`/missions/${MX}`, 'DELETE')).status).toBe(404)
    expect(box.changed).toEqual([B7])
  })
})

describe('the students', () => {
  let neha = ''

  it('adds one, once', async () => {
    const r = await admin<{ id: string }>(`/batches/${B7}/members`, 'POST', { name: ' Neha\u0000  Rao ', phone: '+91 90000 00007', paid: false })
    expect(r.status).toBe(201)
    neha = r.body.id
    expect(await memberRow(neha)).toMatchObject({ name: 'Neha Rao', phone_norm: '9000000007', source: 'manual', paid: false })
    const twice = await admin(`/batches/${B7}/members`, 'POST', { name: 'Neha', phone: '9000000007' })
    expect(twice.status).toBe(409)
    expect(twice.body.error).toBe('That number is already in this batch.')
    expect((await admin(`/batches/${BX}/members`, 'POST', { name: 'Neha', phone: '9000000007' })).status).toBe(404)
    expect(box.changed).toEqual([B7])
  })

  it('a removed student is out of the list, signed out, and listed under Removed', async () => {
    await q(`insert into st_sessions (company_id, member_id, token_hash) values ($1, $2, $3)`, [STUDIO, neha, 'a'.repeat(64)])
    expect((await admin(`/members/${neha}`, 'PATCH', { archived: true })).status).toBe(200)
    expect((await q<{ revoked_at: string | null }>(`select revoked_at from st_sessions where member_id = $1`, [neha]))[0]!.revoked_at).not.toBeNull()
    const list = stMember.array().parse((await admin(`/batches/${B7}/members`)).body)
    expect(list.map((m) => m.name).sort()).toEqual(['Priya Shah', 'Rohan Verma', 'Sneha Kapoor'])
    const all = stMember.array().parse((await admin(`/batches/${B7}/members?removed=1`)).body)
    expect(all).toHaveLength(4)
    expect(all.find((m) => m.id === neha)).toMatchObject({ name: 'Neha Rao', rank: 0, points: 0 })
    expect(all.find((m) => m.id === neha)!.removed_at).not.toBeNull()
    expect(all.filter((m) => m.removed_at === null)).toHaveLength(3)
  })

  it('stays removed: adding the number says so, and a pasted list leaves them out', async () => {
    const again = await admin(`/batches/${B7}/members`, 'POST', { name: 'Neha Rao', phone: '9000000007' })
    expect(again.status).toBe(409)
    expect(again.body.error).toBe('This number was removed from the batch. Bring them back from Removed.')
    const r = await admin<{ added: number; updated: number; skipped: number; removed: number; message: string }>(`/batches/${B7}/members/import`, 'POST', {
      text: 'Neha Rao, 9000000007\nAsha Devi, 9000000008, asha@mail.test\nNo number here\nPriya Shah, 9876543210',
    })
    expect(r.body).toMatchObject({ added: 1, updated: 1, skipped: 1, removed: 1, unpaid_kept: 0 })
    expect(r.body.message).toBe('3 students · 1 new · 1 row skipped (no mobile number) · 1 removed here, left out')
    expect((await memberRow(neha)).archived_at).not.toBeNull()
    expect((await q<{ n: number }>(`select count(*)::int as n from st_members where batch_id = $1 and phone_norm = '9000000008' and source = 'csv' and paid`, [B7]))[0]!.n).toBe(1)
  })

  it('only an admin brings them back; their old sign-in stays ended', async () => {
    expect((await admin(`/members/${neha}`, 'PATCH', { archived: false })).status).toBe(200)
    expect((await memberRow(neha)).archived_at).toBeNull()
    expect((await q<{ revoked_at: string | null }>(`select revoked_at from st_sessions where member_id = $1`, [neha]))[0]!.revoked_at).not.toBeNull()
    expect(stMember.array().parse((await admin(`/batches/${B7}/members`)).body).some((m) => m.id === neha)).toBe(true)
  })

  it('paid switched off by hand stays off whatever a list says, until it is switched on by hand; the email is left alone', async () => {
    expect((await admin(`/members/${PRIYA}`, 'PATCH', { paid: false })).status).toBe(200)
    const off = await memberRow(PRIYA)
    expect(off).toMatchObject({ paid: false, email: 'priya@mail.test' })
    expect(off.paid_off_at).not.toBeNull()
    const r = await admin<{ unpaid_kept: number; message: string }>(`/batches/${B7}/members/import`, 'POST', { text: 'Priya Shah, 9876543210' })
    expect(r.body.unpaid_kept).toBe(1)
    expect(r.body.message).toBe('1 student · no one new · 1 marked not paid here, left as is')
    expect((await memberRow(PRIYA)).paid).toBe(false)
    await admin(`/members/${PRIYA}`, 'PATCH', { paid: true })
    expect(await memberRow(PRIYA)).toMatchObject({ paid: true, paid_off_at: null, email: 'priya@mail.test' })
    // Never paid, "switched off": nothing to hold against a later list.
    await admin(`/members/${ROHAN}`, 'PATCH', { paid: false })
    expect((await memberRow(ROHAN)).paid_off_at).toBeNull()
    // The email goes only when it is sent empty.
    await admin(`/members/${PRIYA}`, 'PATCH', { email: '' })
    expect((await memberRow(PRIYA)).email).toBeNull()
    await admin(`/members/${PRIYA}`, 'PATCH', { email: 'Priya@Mail.test' })
    expect((await memberRow(PRIYA)).email).toBe('priya@mail.test')
  })

  it('a changed number ends their sign-ins; a taken one is refused; another studio’s student is not there', async () => {
    await q(`insert into st_sessions (company_id, member_id, token_hash) values ($1, $2, $3)`, [STUDIO, ROHAN, 'b'.repeat(64)])
    await admin(`/members/${ROHAN}`, 'PATCH', { name: 'Rohan K Verma' })
    expect((await q<{ revoked_at: string | null }>(`select revoked_at from st_sessions where member_id = $1`, [ROHAN]))[0]!.revoked_at).toBeNull()
    expect((await admin(`/members/${ROHAN}`, 'PATCH', { phone: '98111 22244' })).status).toBe(200)
    expect((await memberRow(ROHAN)).phone_norm).toBe('9811122244')
    expect((await q<{ revoked_at: string | null }>(`select revoked_at from st_sessions where member_id = $1`, [ROHAN]))[0]!.revoked_at).not.toBeNull()
    const taken = await admin(`/members/${ROHAN}`, 'PATCH', { phone: '9876543210' })
    expect(taken.status).toBe(409)
    expect((await admin(`/members/${ROHAN}`, 'PATCH', { phone: '12345' })).status).toBe(422)
    expect((await admin(`/members/${STRANGER}`, 'PATCH', { paid: false })).status).toBe(404)
    expect((await memberRow(STRANGER)).paid).toBe(true)
  })

  it('someone Zoom saw before they were on the list gets their row when they are added', async () => {
    await q(
      `insert into st_attendance (company_id, mission_id, zoom_name, zoom_phone, joined_at, left_at, minutes, stayed_to_end, source) values
         ($1, $2, 'Kabir 90000 00010', '9000000010', $3, $4, 100, true, 'csv'), ($1, $2, 'Meera Nair', null, $3, $4, 90, false, 'csv')`,
      [STUDIO, M2, new Date(LIVE2).toISOString(), new Date(LIVE2 + 100 * 60_000).toISOString()],
    )
    const kabir = (await admin<{ id: string }>(`/batches/${B7}/members`, 'POST', { name: 'Kabir Khan', phone: '9000000010' })).body.id
    expect(await rowOf(M2, kabir)).toMatchObject({ zoom_name: 'Kabir 90000 00010', matched_by: 'phone', minutes: 100 })
    // By a name they typed themselves nothing is claimed; by the list, a name only one student has is.
    const meera = (await q<{ id: string }>(`insert into st_members (company_id, batch_id, name, phone_norm, source) values ($1, $2, 'Meera Nair', '9000000011', 'self') returning id`, [STUDIO, B7]))[0]!.id
    expect(await db.withService(env, (sql) => relinkUnmatched(sql, B7, 'contact'))).toBe(0)
    expect(await rowOf(M2, meera)).toBeUndefined()
    expect(await db.withService(env, (sql) => relinkUnmatched(sql, B7, 'all'))).toBe(1)
    expect(await rowOf(M2, meera)).toMatchObject({ matched_by: 'name', minutes: 90 })
  })
})

describe('the list pushed by TagMango / Pabbly', () => {
  let key = ''

  it('reads a JSON body or a posted form', () => {
    expect(pushBody('{"phone":"9"}', 'application/json')).toEqual({ phone: '9' })
    expect(pushBody('name=Asha+Rao&phone=9000000003', 'application/x-www-form-urlencoded')).toEqual({ name: 'Asha Rao', phone: '9000000003' })
    expect(pushBody('name=Asha&phone=9000000003', '')).toEqual({ name: 'Asha', phone: '9000000003' })
    expect(pushBody('not json', 'application/json')).toBeNull()
    expect(pushBody('', 'application/json')).toBeNull()
  })

  it('answers 404 for a key no batch has, whatever its shape', async () => {
    key = (await batchRow(B7)).ingest_key
    expect(key).toMatch(/^[0-9a-f]{32}$/)
    expect((await push('nope', { phone: '9000000020' })).status).toBe(404)
    expect((await push('0'.repeat(32), { phone: '9000000020' })).status).toBe(404)
    expect((await q<{ n: number }>(`select count(*)::int as n from st_members where phone_norm = '9000000020'`))[0]!.n).toBe(0)
  })

  it('adds the buyer as paid, counts it, and gives them the row Zoom already had', async () => {
    await q(
      `insert into st_attendance (company_id, mission_id, zoom_name, zoom_email, joined_at, left_at, minutes, stayed_to_end, source)
       values ($1, $2, 'Z', 'buyer@mail.test', $3, $4, 80, false, 'csv')`,
      [STUDIO, M2, new Date(LIVE2).toISOString(), new Date(LIVE2 + 80 * 60_000).toISOString()],
    )
    const r = await push(key, { data: { 'Full Name': 'Zoya Buyer', mobile: '+91 90000 00020', email: 'Buyer@Mail.test', payment_status: 'success' } })
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ ok: true, added: 1, updated: 0, removed: 0, unpaid: 0 })
    const [m] = await q<{ id: string; name: string; source: string; paid: boolean; email: string }>(`select id, name, source, paid, email from st_members where phone_norm = '9000000020'`)
    expect(m).toMatchObject({ name: 'Zoya Buyer', source: 'webhook', paid: true, email: 'buyer@mail.test' })
    expect(await rowOf(M2, m!.id)).toMatchObject({ matched_by: 'email', minutes: 80 })
    const b = await batchRow(B7)
    expect(b).toMatchObject({ ingest_count: 1, ingest_last_error: null })
    expect(b.ingest_last_at).not.toBeNull()
    expect(box.changed).toEqual([B7])
    // The same buyer again: already here.
    expect((await push(key, 'name=Zoya&phone=9000000020', 'application/x-www-form-urlencoded')).body).toEqual({ ok: true, added: 0, updated: 1, removed: 0, unpaid: 0 })
  })

  it('a failed payment adds the student without turning paid on, and never turns a hand-switched one back on', async () => {
    expect((await push(key, { name: 'Pending Pal', phone: '9000000021', status: 'failed' })).body).toMatchObject({ added: 1 })
    expect((await q<{ paid: boolean }>(`select paid from st_members where phone_norm = '9000000021'`))[0]!.paid).toBe(false)
    // Later their payment goes through. The order's own stage ("confirmed") is not a word for paid, and is not asked to be.
    expect((await push(key, { phone: '9000000021', payment_status: 'paid', order_status: 'confirmed' })).body).toEqual({ ok: true, added: 0, updated: 1, removed: 0, unpaid: 0 })
    expect((await q<{ paid: boolean; name: string }>(`select paid, name from st_members where phone_norm = '9000000021'`))[0]).toEqual({ paid: true, name: 'Pending Pal' })
    await admin(`/members/${PRIYA}`, 'PATCH', { paid: false })
    expect((await push(key, { phone: '9876543210' })).body).toEqual({ ok: true, added: 0, updated: 1, removed: 0, unpaid: 1 })
    expect((await memberRow(PRIYA)).paid).toBe(false)
    await admin(`/members/${PRIYA}`, 'PATCH', { paid: true })
  })

  it('leaves a removed student removed, and names a student with no name by their number', async () => {
    const [gone] = await q<{ id: string }>(`select id from st_members where phone_norm = '9000000021'`)
    await admin(`/members/${gone!.id}`, 'PATCH', { archived: true })
    expect((await push(key, { phone: '9000000021' })).body).toEqual({ ok: true, added: 0, updated: 0, removed: 1, unpaid: 0 })
    expect((await memberRow(gone!.id)).archived_at).not.toBeNull()
    await push(key, { whatsapp: '9000003210' })
    expect((await q<{ name: string }>(`select name from st_members where phone_norm = '9000003210'`))[0]!.name).toBe('Student 3210')
    // The list's own name replaces the stand-in later.
    await admin(`/batches/${B7}/members/import`, 'POST', { text: 'Tara Sen, 9000003210' })
    expect((await q<{ name: string }>(`select name from st_members where phone_norm = '9000003210'`))[0]!.name).toBe('Tara Sen')
  })

  it('says which fields it read when none holds a number, and keeps why for the admin', async () => {
    const r = await push(key, { name: 'No Number', email: 'x@mail.test' })
    expect(r.status).toBe(422)
    expect(r.body.error).toBe("No mobile number came with it. Send the buyer's number as phone, mobile, whatsapp, contact, phone_number or mobile_number.")
    expect((await batchRow(B7)).ingest_last_error).toBe(r.body.error)
    expect((await push(key, 'hello')).status).toBe(422)
    // The next good one clears it.
    await push(key, { phone: '9000000020' })
    expect((await batchRow(B7)).ingest_last_error).toBeNull()
  })

  it('takes 120 a minute for one key, then asks to wait; a new address ends the old one', async () => {
    for (let i = 0; i < 120; i++) ingestLimits.perKey.hit(key, Date.now(), 60_000, 120)
    expect((await push(key, { phone: '9000000020' })).status).toBe(429)
    const made = await admin<{ ok: boolean; join_code: string; ingest_key: string }>(`/batches/${B7}/keys`, 'POST', { which: 'ingest' })
    expect(made.body.ingest_key).toMatch(/^[0-9a-f]{32}$/)
    expect(made.body.ingest_key).not.toBe(key)
    ingestLimits.perKey = new HitStore(2000)
    expect((await push(key, { phone: '9000000020' })).status).toBe(404)
    expect((await push(made.body.ingest_key, { phone: '9000000020' })).status).toBe(200)
  })
})

describe('a batch', () => {
  const settings = (over: Partial<StSettings> = {}): StSettings => ({ ...DEFAULT_SUCCESS_SETTINGS, ...over }) as StSettings

  it('reads the weekly meeting ID from the pasted join link, and changes only what is sent', async () => {
    await q(`update st_batches set paid_sheet_url = 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit' where id = $1`, [B7])
    const r = await admin(`/batches/${B7}`, 'PATCH', { join_url: 'https://us02web.zoom.us/j/81234567890?pwd=abc' })
    expect(r.status).toBe(200)
    expect(await batchRow(B7)).toMatchObject({ zoom_meeting_id: '81234567890', join_url: 'https://us02web.zoom.us/j/81234567890?pwd=abc' })
    // A save of something else leaves the link, the meeting and the sheet alone.
    await admin(`/batches/${B7}`, 'PATCH', { name: 'Batch 7 · evening' })
    const b = await batchRow(B7)
    expect(b).toMatchObject({ name: 'Batch 7 · evening', zoom_meeting_id: '81234567890', join_url: 'https://us02web.zoom.us/j/81234567890?pwd=abc' })
    expect(b.paid_sheet_url).toMatch(/^https:\/\/docs\.google\.com/)
    // A typed ID wins over the link's; an emptied box with a link that has none clears it.
    await admin(`/batches/${B7}`, 'PATCH', { zoom_meeting_id: '999 888 777' })
    expect((await batchRow(B7)).zoom_meeting_id).toBe('999888777')
    await admin(`/batches/${B7}`, 'PATCH', { zoom_meeting_id: '', join_url: 'https://us02web.zoom.us/j/81234567890' })
    expect((await batchRow(B7)).zoom_meeting_id).toBe('81234567890')
    expect((await admin(`/batches/${BX}`, 'PATCH', { name: 'Mine now' })).status).toBe(404)
    expect((await admin(`/batches/${B7}`, 'PATCH', { zoom_meeting_id: '12' })).status).toBe(422)
  })

  it('a dry run answers what a save would set off, and saves nothing', async () => {
    const r = await admin(`/batches/${B7}`, 'PATCH', { dry: true, settings: settings({ keep_files_days: 3 }), name: 'Not saved' })
    expect(r.status).toBe(200)
    expect(stBatchDryRun.parse(r.body)).toEqual({ would_issue: 0, would_remove: { sends: 0, bytes: 0 } })
    const b = await batchRow(B7)
    expect(b.settings).toEqual({})
    expect(b.name).toBe('Batch 7 · evening')
    expect(box.changed).toEqual([])
    expect((await admin(`/batches/${BX}`, 'PATCH', { dry: true })).status).toBe(404)
  })

  it('saves the rule and the certificate as sent, and then gives the certificates that are due', async () => {
    const r = await admin<{ ok: boolean; issued: number; sync: unknown }>(`/batches/${B7}`, 'PATCH', {
      settings: settings({ keep_files_days: 14, help_whatsapp: '9811100000' }),
      certificate: { look: 'royal', title: 'Certificate of Mastery', signer_name: 'Asha Rao' },
    })
    expect(r.body).toEqual({ ok: true, issued: 0, sync: null })
    const b = await batchRow(B7)
    expect(b.settings).toMatchObject({ keep_files_days: 14, help_whatsapp: '9811100000', graduation: { work: 'sent', paid_only: false } })
    expect(b.certificate).toMatchObject({ look: 'royal', title: 'Certificate of Mastery', signer_name: 'Asha Rao', show_qr: true })
    expect(box.changed).toEqual([B7])
    // A name alone gives nobody anything: no sweep.
    box.changed = []
    await admin(`/batches/${B7}`, 'PATCH', { name: 'Batch 7' })
    expect(box.changed).toEqual([])
  })

  it('a new batch can copy another’s settings, certificate and weekly Zoom, and gets its own links', async () => {
    const r = await admin<{ id: string }>(`/batches`, 'POST', { program_id: PROGRAM, name: 'Batch 8', copy_from: B7 })
    expect(r.status).toBe(201)
    const [from, made] = [await batchRow(B7), await batchRow(r.body.id)]
    expect(made).toMatchObject({ zoom_meeting_id: '81234567890', join_url: from.join_url, bare_join: false, ingest_count: 0 })
    expect(made.settings).toEqual(from.settings)
    expect(made.certificate).toEqual(from.certificate)
    expect(made.join_code).toMatch(/^[A-Z2-9]{8}$/)
    expect(made.join_code).not.toBe(from.join_code)
    expect(made.ingest_key).not.toBe(from.ingest_key)
    // Its own link with no ID in it does not inherit the other batch's meeting.
    const own = await admin<{ id: string }>(`/batches`, 'POST', { program_id: PROGRAM, name: 'Batch 9', copy_from: B7, join_url: 'https://meet.example.com/batch9' })
    expect(await batchRow(own.body.id)).toMatchObject({ zoom_meeting_id: null, join_url: 'https://meet.example.com/batch9' })
    const plain = await admin<{ id: string }>(`/batches`, 'POST', { program_id: PROGRAM, name: 'Batch 10', join_url: 'https://zoom.us/j/812345678' })
    expect(await batchRow(plain.body.id)).toMatchObject({ zoom_meeting_id: '812345678', settings: {}, certificate: {} })
    // Never from, or into, another studio.
    expect((await admin(`/batches`, 'POST', { program_id: PROGRAM, name: 'Copy', copy_from: BX })).status).toBe(404)
    expect((await admin(`/batches`, 'POST', { program_id: THEIR_PROGRAM, name: 'Theirs' })).status).toBe(404)
  })

  it('makes a new join link when asked; the old one is gone', async () => {
    const before = (await batchRow(B7)).join_code
    const r = await admin<{ ok: boolean; join_code: string; ingest_key: string }>(`/batches/${B7}/keys`, 'POST', { which: 'join' })
    expect(r.body.join_code).toMatch(/^[A-Z2-9]{8}$/)
    expect(r.body.join_code).not.toBe(before)
    expect((await batchRow(B7)).join_code).toBe(r.body.join_code)
    expect((await admin(`/batches/${BX}/keys`, 'POST', { which: 'join' })).status).toBe(404)
    expect((await admin(`/batches/${B7}/keys`, 'POST', { which: 'both' })).status).toBe(422)
  })
})

describe('the student list sheet', () => {
  const SHEET = [
    'Name,Phone,Email,Paid',
    'Priya Shah,+91 98765 43210,,yes',
    'New Girl,9000000030,new@mail.test,Paid',
    'No Phone,,x@mail.test,Paid',
    'Pending Pal,9000000021,,Paid',
    'Rohan,98111-22244,,Paid',
    'Sneha Kapoor,9000000001.0,,Paid',
  ].join('\n')
  const csv = (text: string) => async () => new Response(text, { headers: { 'content-type': 'text/csv' } })
  const map = { name: 0, phone: 1, email: 2, paid: 3 }
  afterEach(() => vi.unstubAllGlobals())

  it('saving the columns reads the sheet at once, and the answer is one sentence', async () => {
    // Sneha was switched to not paid by hand; "Pending Pal" was removed; the sheet says paid for both.
    await admin(`/members/${SNEHA}`, 'PATCH', { paid: false })
    box.changed = []
    vi.stubGlobal('fetch', csv(SHEET))
    const r = await admin<{ ok: boolean; sync: { ok: boolean; message: string } | null }>(`/batches/${B7}`, 'PATCH', { paid_sheet_map: map })
    expect(r.body.sync).toEqual({
      ok: true,
      message: '5 students · 1 new · 1 row skipped (no mobile number) · 1 removed here, left out · 1 marked not paid here, left as is',
    })
    expect((await q<{ name: string; source: string; paid: boolean; email: string }>(`select name, source, paid, email from st_members where phone_norm = '9000000030'`))[0]).toEqual({ name: 'New Girl', source: 'sheet', paid: true, email: 'new@mail.test' })
    // Paid is turned on for Rohan (nobody ever switched him off), left off for Sneha, and the removed one stays removed.
    expect((await memberRow(ROHAN)).paid).toBe(true)
    expect((await memberRow(SNEHA)).paid).toBe(false)
    expect((await q<{ gone: boolean }>(`select archived_at is not null as gone from st_members where phone_norm = '9000000021'`))[0]!.gone).toBe(true)
    expect((await q<{ e: string | null; at: string | null }>(`select paid_sync_error as e, paid_synced_at as at from st_batches where id = $1`, [B7]))[0]).toMatchObject({ e: null, at: expect.any(String) })
    // Someone newly paid may have been waiting only for that.
    expect(box.changed).toEqual([B7])
    await admin(`/members/${SNEHA}`, 'PATCH', { paid: true })
  })

  it('says why when the sheet cannot be read, and keeps the reason for the admin', async () => {
    const login = async () => new Response('<html>Sign in</html>', { headers: { 'content-type': 'text/html' } })
    const shut = await syncPaidList(env, B7, login)
    expect(shut).toEqual({ ok: false, message: 'Google would not share the sheet. Set it to "Anyone with the link can view" and try again.' })
    expect((await q<{ e: string | null }>(`select paid_sync_error as e from st_batches where id = $1`, [B7]))[0]!.e).toBe(shut.message)
    // The wrong column: nobody found is not "synced".
    await q(`update st_batches set paid_sheet_map = '{"name":0,"phone":2,"email":-1,"paid":-1}' where id = $1`, [B7])
    expect(await syncPaidList(env, B7, csv(SHEET))).toEqual({ ok: false, message: 'No mobile numbers found in that column. Check which column is which.' })
    await q(`update st_batches set paid_sheet_map = $1 where id = $2`, [JSON.stringify(map), B7])
    const again = await syncPaidList(env, B7, csv(SHEET))
    expect(again).toEqual({ ok: true, message: '5 students · no one new · 1 row skipped (no mobile number) · 1 removed here, left out' })
    expect((await q<{ e: string | null }>(`select paid_sync_error as e from st_batches where id = $1`, [B7]))[0]!.e).toBeNull()
    expect((await syncPaidList(env, BX)).message).toBe('Add the Google Sheet’s link first.')
    // Taking the sheet off takes its last trouble with it.
    await q(`update st_batches set paid_sync_error = 'old trouble' where id = $1`, [B7])
    await admin(`/batches/${B7}`, 'PATCH', { paid_sheet_url: null })
    expect((await q<{ e: string | null; u: string | null }>(`select paid_sync_error as e, paid_sheet_url as u from st_batches where id = $1`, [B7]))[0]).toEqual({ e: null, u: null })
  })
})

describe('Zoom', () => {
  /** Zoom, for the studio's weekly meeting: a class at `live`, and no list of earlier sessions. */
  const zoom = (live: number) => async (url: string) => {
    if (url.includes('oauth')) return Response.json({ access_token: 't', expires_in: 3600 })
    if (url.includes('/registrants')) return Response.json({ registrants: [{ email: 'zoomer@mail.test', phone: '+91 98111 22244' }] })
    if (url.includes('/instances')) return Response.json({ meetings: [] })
    if (!url.includes('/report/meetings/81234567890/')) return Response.json({ code: 3001 }, { status: 404 })
    const t = (min: number) => new Date(live + min * 60_000).toISOString()
    return Response.json({
      participants: [
        { name: 'Priya Shah', join_time: t(0), leave_time: t(120) },
        { name: 'R', user_email: 'zoomer@mail.test', join_time: t(3), leave_time: t(118) },
        { name: 'Redmi Note 9', join_time: t(0), leave_time: t(40) },
      ],
    })
  }
  let m5 = ''
  const live5 = indiaAt(-1, 11)

  it('is on only for a studio switched on for the server’s keys', async () => {
    const mine = stOverview.parse((await admin(`/batches/${B7}/overview`)).body)
    expect(mine.zoom.configured).toBe(true)
    expect(mine.sheet_reader).toBeNull()
    expect(mine.batch.zoom_meeting_id).toBe('81234567890')
    const theirs = stOverview.parse((await admin(`/batches/${BX}/overview`, 'GET', undefined, 'other')).body)
    expect(theirs.zoom.configured).toBe(false)
    // They have a meeting ID and the server has keys: still no read, and no key is named.
    const r = await admin<{ ok: boolean; message: string }>(`/missions/${MX}/zoom-sync`, 'POST', undefined, 'other')
    expect(r.body).toEqual({ ok: false, message: ZOOM_OFF, moved: null })
    expect(await syncMissionFromZoom(env, MX, zoom(LIVE2))).toEqual({ ok: false, message: ZOOM_OFF })
    expect(await rowsOf(MX)).toEqual([])
    expect((await admin(`/missions/${MX}/zoom-sync`, 'POST')).status).toBe(404)
  })

  /** What the attendance dialog shows for the class as it is stored, in the sentence's own words. */
  const asStored = async (mission: string) => {
    const { rows } = await viewOfMission(mission)
    const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
    const came = rows.filter((x) => x.member_id && (x.minutes > 0 || x.stayed_to_end)).length
    const toLink = rows.filter((x) => !x.member_id && x.matched_by !== 'ignored').length
    const kept = rows.filter((x) => x.member_id && x.by_hand).length
    return `Zoom is in: ${n(came, 'student', 'students')} came${toLink ? `, ${n(toLink, 'name', 'names')} to link` : ''}.${kept ? ` ${n(kept, 'mark', 'marks')} made by hand stayed as ${kept === 1 ? 'it was' : 'they were'}.` : ''}`
  }

  it('reads a mission with no meeting of its own from the batch’s weekly one, and keeps marks made by hand', async () => {
    m5 = stMission.parse((await admin(`/batches/${B7}/missions`, 'POST', { number: 5, title: 'Light two', live_at: new Date(live5).toISOString() })).body).id
    await admin(`/missions/${m5}/attendance/manual`, 'PUT', { member_id: SNEHA, mark: 'present' })
    const r = await syncMissionFromZoom(env, m5, zoom(live5))
    // Zoom never saw Sneha. She came, by her mark: she is one of the three, and hers is the mark that stayed.
    expect(r).toEqual({ ok: true, message: 'Zoom is in: 3 students came, 1 name to link. 1 mark made by hand stayed as it was.', moved: null })
    expect(r.message).toBe(await asStored(m5))
    expect((await rowsOf(m5)).map((x) => [x.zoom_name, x.member_id, x.matched_by, x.by_hand])).toEqual([
      ['Priya Shah', PRIYA, 'name', false],
      // His email registered with his number: matched by phone.
      ['R', ROHAN, 'phone', false],
      ['Redmi Note 9', null, null, false],
      [null, SNEHA, 'manual', true],
    ])
    expect(await missionRow(m5)).toMatchObject({ attendance_source: 'zoom', zoom_sync_error: null })
    expect((await missionRow(m5)).zoom_synced_at).not.toBeNull()
  })

  it('counts a student by the mark made by hand, not by what Zoom saw of them, and says how many marks stayed', async () => {
    // Zoom has Priya in the room for the two hours. Her coach marks her absent by hand: it was not her on that phone.
    await admin(`/missions/${m5}/attendance/manual`, 'PUT', { member_id: PRIYA, mark: 'absent' })
    const one = await syncMissionFromZoom(env, m5, zoom(live5))
    // Rohan by Zoom and Sneha by her mark came; Priya's mark and Sneha's stood.
    expect(one).toEqual({ ok: true, message: 'Zoom is in: 2 students came, 1 name to link. 2 marks made by hand stayed as they were.', moved: null })
    expect(one.message).toBe(await asStored(m5))
    expect(await rowOf(m5, PRIYA)).toMatchObject({ by_hand: true, minutes: 0, stayed_to_end: false, zoom_name: 'Priya Shah' })
    // A third mark, "left early": he still came, by his mark.
    await admin(`/missions/${m5}/attendance/manual`, 'PUT', { member_id: ROHAN, mark: 'left' })
    const two = await syncMissionFromZoom(env, m5, zoom(live5))
    expect(two.message).toBe('Zoom is in: 2 students came, 1 name to link. 3 marks made by hand stayed as they were.')
    expect(two.message).toBe(await asStored(m5))
    // Undone, both are counted as Zoom saw them again; Sneha's mark is still the one that stayed.
    await admin(`/missions/${m5}/attendance/manual`, 'PUT', { member_id: PRIYA, mark: 'clear' })
    await admin(`/missions/${m5}/attendance/manual`, 'PUT', { member_id: ROHAN, mark: 'clear' })
    expect((await syncMissionFromZoom(env, m5, zoom(live5))).message).toBe('Zoom is in: 3 students came, 1 name to link. 1 mark made by hand stayed as it was.')
    // A student who was taken off the list is in neither number, as in the dialog.
    await q(`update st_members set archived_at = now() where id = $1`, [SNEHA])
    const without = await syncMissionFromZoom(env, m5, zoom(live5))
    expect(without.message).toBe('Zoom is in: 2 students came, 1 name to link.')
    expect(without.message).toBe(await asStored(m5))
    await q(`update st_members set archived_at = null where id = $1`, [SNEHA])
  })

  it('says the class ran at another time, scores it on that time, and leaves the mission where it is', async () => {
    const r = await syncMissionFromZoom(env, m5, zoom(live5 + 245 * 60_000))
    // The room emptied when the second-last person left, at 5:03. The answer carries the real start, for the screen to offer the move.
    const offer = { note: 'The class ran 3:05–5:03 pm, not 11 am.', live_at: new Date(live5 + 245 * 60_000).toISOString() }
    expect(r).toEqual({ ok: true, message: 'Zoom is in: 3 students came, 1 name to link. 1 mark made by hand stayed as it was. The class ran 3:05–5:03 pm, not 11 am.', moved: offer })
    expect(await rowOf(m5, PRIYA)).toMatchObject({ minutes: 118, stayed_to_end: true })
    expect(new Date((await missionRow(m5)).live_at).getTime()).toBe(live5)
    // Asked to follow it (the admin's own button, never the cron), the mission moves to the real start.
    const moved = await syncMissionFromZoom(env, m5, zoom(live5 + 245 * 60_000), { move: true })
    expect(moved.message).toBe('Zoom is in: 3 students came, 1 name to link. 1 mark made by hand stayed as it was. The class ran 3:05–5:03 pm, not 11 am. Mission 5 now starts at 3:05 pm.')
    expect(moved.moved).toBeNull()
    expect(new Date((await missionRow(m5)).live_at).getTime()).toBe(live5 + 245 * 60_000)
    await q(`update st_missions set live_at = $1 where id = $2`, [new Date(live5).toISOString(), m5])
    // The same through the button: first the offer, the mission left alone; pressed again with "move", it moves and nothing is left to ask.
    vi.stubGlobal('fetch', zoom(live5 + 245 * 60_000))
    const asked = stSyncResult.parse((await admin(`/missions/${m5}/zoom-sync`, 'POST')).body)
    expect(asked).toMatchObject({ ok: true, moved: offer })
    expect(new Date((await missionRow(m5)).live_at).getTime()).toBe(live5)
    const yes = stSyncResult.parse((await admin(`/missions/${m5}/zoom-sync`, 'POST', { move: true })).body)
    expect(yes).toMatchObject({ ok: true, moved: null })
    expect(new Date((await missionRow(m5)).live_at).getTime()).toBe(live5 + 245 * 60_000)
    vi.unstubAllGlobals()
    await q(`update st_missions set live_at = $1 where id = $2`, [new Date(live5).toISOString(), m5])
    // Another day's session is never saved: the reason is kept for the admin, the rows stay.
    const wrong = await syncMissionFromZoom(env, m5, zoom(live5 - 7 * DAY))
    expect(wrong.ok).toBe(false)
    expect(wrong.message).toMatch(/^Zoom's last class on this link was on \d+ \w{3}, not \d+ \w{3}\. Upload that day's Zoom file, or change the mission's date\.$/)
    expect((await missionRow(m5)).zoom_sync_error).toBe(wrong.message)
    expect(await rowsOf(m5)).toHaveLength(4)
  })

  it('the hourly tick reads the missions that are due, only for studios with Zoom, and reports files and certificates', async () => {
    await q(`update st_missions set zoom_synced_at = null where id = $1`, [m5])
    const tick = await runSuccessSync(env, zoom(live5))
    // Mission 5 is read again. Mission 1 (closed by hand) is asked for too: Zoom has no class that day, and says so.
    expect(tick).toEqual({ sheets: 0, missions: 1, pruned: expect.any(Number), rechecked: 0, purged: { sends: 0, files: 0, bytes: 0 }, certificates: 7 })
    expect((await missionRow(m5)).zoom_synced_at).not.toBeNull()
    expect((await missionRow(M1)).zoom_sync_error).toMatch(/^Zoom's last class on this link was on /)
    expect((await missionRow(M1)).attendance_source).toBe('manual')
    // Mission 2 came from a file: not asked. The other studio's mission: never asked, whatever its meeting ID.
    expect((await missionRow(M2)).zoom_sync_error).toBeNull()
    expect(await missionRow(MX)).toMatchObject({ zoom_synced_at: null, zoom_sync_error: null, attendance_source: null })
    // Mission 3 has not run yet.
    expect((await missionRow(M3)).zoom_sync_error).toBeNull()
  })

  it('reads the class alone when another class ran on the same link half an hour before it', async () => {
    // 9:00-10:30 am, another batch's four on the weekly link. This class: 11:00 am-12:30 pm.
    const t = (min: number) => new Date(live5 + min * 60_000).toISOString()
    const theirs = ['Other One', 'Other Two', 'Other Three', 'Other Four'].map((name) => ({ name, join_time: t(-120), leave_time: t(-30) }))
    const ours = [
      { name: 'Priya Shah', join_time: t(0), leave_time: t(90) },
      { name: 'R', user_email: 'zoomer@mail.test', join_time: t(0), leave_time: t(90) },
      { name: 'Redmi Note 9', join_time: t(0), leave_time: t(90) },
    ]
    const twoClasses = async (url: string) => {
      if (url.includes('oauth')) return Response.json({ access_token: 't', expires_in: 3600 })
      if (url.includes('/registrants')) return Response.json({ registrants: [{ email: 'zoomer@mail.test', phone: '+91 98111 22244' }] })
      if (url.includes('/instances')) return Response.json({ meetings: [{ uuid: 'theirs', start_time: t(-121) }, { uuid: 'ours', start_time: t(-1) }] })
      // The meeting ID alone answers with the latest session, which is this class.
      return Response.json({ participants: url.includes('/report/meetings/theirs/') ? theirs : ours })
    }
    const r = await syncMissionFromZoom(env, m5, twoClasses)
    // Not "The class ran 9 am–12:30 pm": on its planned clock, nobody of the other class to link, and nothing to move.
    expect(r).toEqual({ ok: true, message: 'Zoom is in: 3 students came, 1 name to link. 1 mark made by hand stayed as it was.', moved: null })
    expect((await rowsOf(m5)).map((x) => x.zoom_name)).toEqual(['Priya Shah', 'R', 'Redmi Note 9', null])
    // In class for all of its 90 minutes: stayed.
    expect(await rowOf(m5, PRIYA)).toMatchObject({ minutes: 90, stayed_to_end: true })
    expect(await rowOf(m5, ROHAN)).toMatchObject({ minutes: 90, stayed_to_end: true })
  })
})

// ── A batch of its own for the tests below: six students, two classes that have run ──
const BN = 'f3440000-0000-4000-8000-0000000000e7'
const N1 = 'f3440000-0000-4000-8000-0000000000e1'
const N2 = 'f3440000-0000-4000-8000-0000000000e2'
const ASHA = 'f3440000-0000-4000-8000-0000000000ea'
const CHITRA = 'f3440000-0000-4000-8000-0000000000ec'
const LIVE_N1 = indiaAt(-9, 20)
const LIVE_N2 = indiaAt(-2, 20)
const viewOfMission = async (mission: string) => stAttendanceView.parse((await admin(`/missions/${mission}/attendance`)).body)

describe('a name taken off a student, and a second device taken off again', () => {
  // The class ran 8-10 pm. Asha's laptop says "Asha R (Asha Rao)"; an "iPhone" was in for 55 minutes.
  const csv = report(LIVE_N1, [
    ['Asha R (Asha Rao)', '', 1, 118],
    ['Chitra Nair', '', 0, 120],
    ['Esha Jain', '', 0, 120],
    ['Farid Khan', '', 0, 120],
    ['iPhone', '', 5, 60],
  ])
  const HERS = 'Asha R (Asha Rao)'
  const named = async (name: string) => (await rowsOf(N1)).find((r) => r.zoom_name === name)
  const partsOf = async (member: string) => (await viewOfMission(N1)).rows.find((r) => r.member_id === member)!.parts.map((p) => [p.name, p.minutes])

  beforeAll(async () => {
    await q(`insert into st_batches (id, company_id, program_id, name, status, mission_count) values ($1, $2, $3, 'Batch N', 'active', 2)`, [BN, STUDIO, PROGRAM])
    await q(
      `insert into st_missions (id, company_id, batch_id, number, title, live_at, duration_min) values ($1, $3, $4, 1, 'One', $5, 120), ($2, $3, $4, 2, 'Two', $6, 120)`,
      [N1, N2, STUDIO, BN, new Date(LIVE_N1).toISOString(), new Date(LIVE_N2).toISOString()],
    )
    await q(
      `insert into st_members (id, company_id, batch_id, name, phone_norm, source, created_at) values
         ($1, $3, $4, 'Asha Rao', '9100000001', 'sheet', now() - interval '30 days'), ($2, $3, $4, 'Chitra Nair', '9100000002', 'sheet', now() - interval '30 days')`,
      [ASHA, CHITRA, STUDIO, BN],
    )
    await q(
      `insert into st_members (company_id, batch_id, name, phone_norm, source, created_at) values
         ($1, $2, 'Esha Jain', '9100000004', 'sheet', now() - interval '30 days'), ($1, $2, 'Farid Khan', '9100000005', 'sheet', now() - interval '30 days')`,
      [STUDIO, BN],
    )
  })

  it('"Not this student" holds when the student list changes, and when the file is saved again', async () => {
    expect((await admin(`/missions/${N1}/attendance/csv`, 'POST', { csv, save: true })).status).toBe(200)
    const row = (await named(HERS))!
    // Matched all by itself, by the name in brackets.
    expect(row).toMatchObject({ member_id: ASHA, matched_by: 'name', minutes: 117 })
    expect((await admin(`/attendance/${row.id}`, 'PATCH', { member_id: null })).body).toEqual({ ok: true, merged: false })
    expect(await named(HERS)).toMatchObject({ id: row.id, member_id: null, matched_by: 'manual', minutes: 117 })
    // It waits under "Who is this?", and Asha reads as not there.
    const v = await viewOfMission(N1)
    expect(v.rows.filter((r) => !r.member_id && r.matched_by !== 'ignored').map((r) => r.zoom_name).sort()).toEqual([HERS, 'iPhone'])
    expect(v.absent.map((a) => a.name)).toEqual(['Asha Rao'])
    // Adding any student looks at unmatched rows again: this one is a person's "no", and stays.
    expect((await admin(`/batches/${BN}/members`, 'POST', { name: 'Dev Mehta', phone: '9100000003' })).status).toBe(201)
    expect(await db.withService(env, (sql) => relinkUnmatched(sql, BN, 'all'))).toBe(0)
    expect(await rowOf(N1, ASHA)).toBeUndefined()
    // So does the file saved again.
    await admin(`/missions/${N1}/attendance/csv`, 'POST', { csv, save: true })
    expect(await named(HERS)).toMatchObject({ member_id: null, matched_by: 'manual' })
    expect(await rowOf(N1, ASHA)).toBeUndefined()
    // Said twice, it is still a "no". A person's pick links it, and her name is remembered.
    const again = (await named(HERS))!
    await admin(`/attendance/${again.id}`, 'PATCH', { member_id: null })
    expect(await named(HERS)).toMatchObject({ member_id: null, matched_by: 'manual' })
    expect((await admin(`/attendance/${again.id}`, 'PATCH', { member_id: ASHA })).body).toEqual({ ok: true, merged: false })
    expect(await rowOf(N1, ASHA)).toMatchObject({ matched_by: 'manual', minutes: 117, stayed_to_end: true })
    expect((await memberRow(ASHA)).zoom_aliases).toEqual(['asha r'])
  })

  it('keeps each name of a row joined from two devices, and still does after the file is saved again', async () => {
    const iphone = (await named('iPhone'))!
    expect((await admin(`/attendance/${iphone.id}`, 'PATCH', { member_id: ASHA })).body).toEqual({ ok: true, merged: true })
    expect(await rowOf(N1, ASHA)).toMatchObject({ zoom_name: `${HERS} + iPhone`, minutes: 117 })
    expect(await partsOf(ASHA)).toEqual([[HERS, 117], ['iPhone', 55]])
    // A row of one name carries none.
    expect(await partsOf(CHITRA)).toEqual([])
    await admin(`/missions/${N1}/attendance/csv`, 'POST', { csv, save: true })
    expect(await rowOf(N1, ASHA)).toMatchObject({ zoom_name: `${HERS} + iPhone`, minutes: 117 })
    expect(await partsOf(ASHA)).toEqual([[HERS, 117], ['iPhone', 55]])
  })

  it('moved whole, a joined row teaches nobody a name; taken apart one name at a time, everyone has their own again', async () => {
    const joined = (await rowOf(N1, ASHA))!
    // The whole row to Chitra: Asha's own 8:01-9:58 goes with it.
    expect((await admin(`/attendance/${joined.id}`, 'PATCH', { member_id: CHITRA })).body).toEqual({ ok: true, merged: true })
    expect(await rowOf(N1, ASHA)).toBeUndefined()
    // "asha r" is still Asha's and never became Chitra's: next week's "Asha R" is Asha.
    expect((await memberRow(ASHA)).zoom_aliases).toEqual(['asha r'])
    expect((await memberRow(CHITRA)).zoom_aliases).toEqual([])
    const chitra = (await rowOf(N1, CHITRA))!
    expect(chitra.zoom_name).toBe(`Chitra Nair + ${HERS} + iPhone`)
    expect(await partsOf(CHITRA)).toEqual([['Chitra Nair', 120], [HERS, 117], ['iPhone', 55]])

    // Asha's own name goes back to her, as Zoom counted it; the rest of Chitra's row stays.
    expect((await admin(`/attendance/${chitra.id}`, 'PATCH', { member_id: ASHA, part: 1 })).body).toEqual({ ok: true, merged: false })
    expect(await rowOf(N1, ASHA)).toMatchObject({
      zoom_name: HERS,
      matched_by: 'manual',
      minutes: 117,
      stayed_to_end: true,
      joined_at: new Date(LIVE_N1 + 60_000).toISOString().replace('.000Z', '+00:00'),
    })
    expect(await rowOf(N1, CHITRA)).toMatchObject({ id: chitra.id, zoom_name: 'Chitra Nair + iPhone', minutes: 120, stayed_to_end: true })
    expect(await partsOf(CHITRA)).toEqual([['Chitra Nair', 120], ['iPhone', 55]])
    expect((await memberRow(ASHA)).zoom_aliases).toEqual(['asha r'])

    // A screen read before that still shows three names, Asha's own in second place. The same press sent from it
    // now points at the iPhone: with the name it showed, it is refused, and nothing is taken off or given away.
    const late = await admin(`/attendance/${chitra.id}`, 'PATCH', { member_id: ASHA, part: 1, part_name: HERS })
    expect(late.status).toBe(409)
    expect(late.body.error).toBe('Someone else changed this row just now. Check it and try again.')
    expect(await partsOf(CHITRA)).toEqual([['Chitra Nair', 120], ['iPhone', 55]])
    expect(await rowOf(N1, ASHA)).toMatchObject({ zoom_name: HERS, minutes: 117 })
    expect(await rowsOf(N1)).toHaveLength(4)

    // The phone was not Chitra's either: left to link, and nothing hands it back. Named as the screen now shows it.
    expect((await admin(`/attendance/${chitra.id}`, 'PATCH', { member_id: null, part: 1, part_name: ' iPhone ' })).body).toEqual({ ok: true, merged: false })
    expect(await rowOf(N1, CHITRA)).toMatchObject({ id: chitra.id, zoom_name: 'Chitra Nair', minutes: 120, stayed_to_end: true, matched_by: 'name' })
    expect(await named('iPhone')).toMatchObject({ member_id: null, matched_by: 'manual', minutes: 55, stayed_to_end: false, by_hand: false })
    expect((await viewOfMission(N1)).rows.every((r) => r.parts.length === 0)).toBe(true)
    expect((await memberRow(CHITRA)).zoom_aliases).toEqual([])

    // A name that is no longer on the row: said so, nothing guessed. Another studio never reaches the row.
    const stale = await admin(`/attendance/${chitra.id}`, 'PATCH', { member_id: null, part: 1 })
    expect(stale.status).toBe(409)
    expect(stale.body.error).toBe('Someone else changed this row just now. Check it and try again.')
    expect((await admin(`/attendance/${chitra.id}`, 'PATCH', { member_id: null, part: 0 }, 'other')).status).toBe(404)
    expect(await rowsOf(N1)).toHaveLength(5)
  })

  it('takes one name off as "not a student", and a mark made by hand stands through it', async () => {
    const iphone = (await named('iPhone'))!
    expect((await admin(`/attendance/${iphone.id}`, 'PATCH', { member_id: ASHA })).body).toEqual({ ok: true, merged: true })
    await admin(`/missions/${N1}/attendance/manual`, 'PUT', { member_id: ASHA, mark: 'left' })
    const asha = (await rowOf(N1, ASHA))!
    expect(asha).toMatchObject({ zoom_name: `${HERS} + iPhone`, by_hand: true, minutes: 60 })
    expect((await admin(`/attendance/${asha.id}`, 'PATCH', { member_id: null, ignore: true, remember: false, part: 1 })).body).toEqual({ ok: true, merged: false })
    expect(await rowOf(N1, ASHA)).toMatchObject({ id: asha.id, zoom_name: HERS, by_hand: true, minutes: 60, stayed_to_end: false })
    expect(await named('iPhone')).toMatchObject({ member_id: null, matched_by: 'ignored', minutes: 55, by_hand: false })
    expect((await batchRow(BN)).zoom_ignore).toEqual([])
    // Undo of the mark goes back to what Zoom said of her own name alone.
    await admin(`/missions/${N1}/attendance/manual`, 'PUT', { member_id: ASHA, mark: 'clear' })
    expect(await rowOf(N1, ASHA)).toMatchObject({ by_hand: false, minutes: 117, stayed_to_end: true })

    // Joined while she is marked absent by hand: each name is kept as Zoom counted it, not as the mark says.
    await admin(`/missions/${N1}/attendance/manual`, 'PUT', { member_id: ASHA, mark: 'absent' })
    const set = (await named('iPhone'))!
    expect((await admin(`/attendance/${set.id}`, 'PATCH', { member_id: ASHA })).body).toEqual({ ok: true, merged: true })
    expect(await rowOf(N1, ASHA)).toMatchObject({ by_hand: true, minutes: 0 })
    expect(await partsOf(ASHA)).toEqual([[HERS, 117], ['iPhone', 55]])
    await admin(`/attendance/${asha.id}`, 'PATCH', { member_id: CHITRA, part: 1 })
    expect(await rowOf(N1, ASHA)).toMatchObject({ zoom_name: HERS, by_hand: true, minutes: 0 })
    expect(await rowOf(N1, CHITRA)).toMatchObject({ zoom_name: 'Chitra Nair + iPhone', minutes: 120 })
    await admin(`/missions/${N1}/attendance/manual`, 'PUT', { member_id: ASHA, mark: 'clear' })
    expect(await rowOf(N1, ASHA)).toMatchObject({ by_hand: false, minutes: 117 })
  })
})

describe('two people under one Zoom name, and a device on a row that holds a mark made by hand', () => {
  // The class ran 8-10 pm. Two people came as "iPhone": one signed in to Zoom with Asha's email, one with none.
  const csv = report(LIVE_N2, [
    ['iPhone', 'asha@mail.test', 0, 120],
    ['iPhone', '', 5, 100],
    ['Esha Jain', '', 0, 120],
    ['Farid Khan', '', 0, 120],
    ['Galaxy S21', '', 10, 70],
  ])
  const STALE = 'Someone else changed this row just now. Check it and try again.'
  const loose = async (name: string) => (await rowsOf(N2)).find((r) => r.zoom_name === name && !r.member_id)
  const emailOf = async (id: string) => (await q<{ zoom_email: string | null }>(`select zoom_email from st_attendance where id = $1`, [id]))[0]?.zoom_email

  beforeAll(async () => {
    await q(`update st_members set email = 'asha@mail.test' where id = $1`, [ASHA])
  })
  // Mission two is left as the next tests expect it: nothing recorded, nobody marked.
  afterAll(async () => {
    await q(`delete from st_attendance where mission_id = $1`, [N2])
    await q(`update st_missions set attendance_source = null where id = $1`, [N2])
    await q(`update st_members set email = null where id = $1`, [ASHA])
  })

  it('"Not this student" on the one with an email leaves the other student’s device with her when the file is saved again', async () => {
    expect((await admin(`/missions/${N2}/attendance/csv`, 'POST', { csv, save: true })).status).toBe(200)
    const hers = (await rowOf(N2, ASHA))!
    expect(hers).toMatchObject({ zoom_name: 'iPhone', matched_by: 'email', minutes: 120 })
    const other = (await loose('iPhone'))!
    expect((await admin(`/attendance/${other.id}`, 'PATCH', { member_id: CHITRA })).body).toEqual({ ok: true, merged: false })
    expect((await admin(`/attendance/${hers.id}`, 'PATCH', { member_id: null })).body).toEqual({ ok: true, merged: false })
    expect(await rowOf(N2, CHITRA)).toMatchObject({ zoom_name: 'iPhone', matched_by: 'manual', minutes: 95 })

    expect((await admin(`/missions/${N2}/attendance/csv`, 'POST', { csv, save: true })).status).toBe(200)
    // Chitra still has her phone, and the "no" is still only about the one that came with Asha's email.
    const chitra = (await rowOf(N2, CHITRA))!
    expect(chitra).toMatchObject({ zoom_name: 'iPhone', matched_by: 'manual', minutes: 95 })
    expect(await emailOf(chitra.id)).toBeNull()
    const refused = (await loose('iPhone'))!
    expect(refused).toMatchObject({ matched_by: 'manual', minutes: 120 })
    expect(await emailOf(refused.id)).toBe('asha@mail.test')
    expect(await rowOf(N2, ASHA)).toBeUndefined()
    expect((await viewOfMission(N2)).absent.map((a) => a.name)).toEqual(['Asha Rao', 'Dev Mehta'])
  })

  it('a device linked by mistake to a student who holds only a mark made by hand comes off, and her mark stays', async () => {
    // Asha came; her coach marks her by hand. Then the "Galaxy S21" is given to her by mistake.
    await admin(`/missions/${N2}/attendance/manual`, 'PUT', { member_id: ASHA, mark: 'present' })
    const galaxy = (await loose('Galaxy S21'))!
    expect((await admin(`/attendance/${galaxy.id}`, 'PATCH', { member_id: ASHA })).body).toEqual({ ok: true, merged: true })
    const joined = (await rowOf(N2, ASHA))!
    expect(joined).toMatchObject({ zoom_name: 'Galaxy S21', by_hand: true, minutes: 120, stayed_to_end: true })

    // "Not this student": only what Zoom saw goes back under "Who is this?", as Zoom counted it.
    expect((await admin(`/attendance/${joined.id}`, 'PATCH', { member_id: null })).body).toEqual({ ok: true, merged: false })
    const mark = (await rowOf(N2, ASHA))!
    expect(mark).toMatchObject({ by_hand: true, minutes: 120, stayed_to_end: true, matched_by: 'manual', zoom_name: null, joined_at: null, left_at: null })
    // The Zoom name keeps the row the screen pressed, so the next pick for it finds it.
    expect(await loose('Galaxy S21')).toMatchObject({ id: joined.id, matched_by: 'manual', by_hand: false, minutes: 60, stayed_to_end: false })
    const v = await viewOfMission(N2)
    expect(v.rows.find((r) => r.member_id === ASHA)).toMatchObject({ by_hand: true, minutes: 120, zoom_name: '', parts: [] })
    expect(v.absent.map((a) => a.name)).toEqual(['Dev Mehta'])
    // Undo on her mark still works, and leaves no row: Zoom never saw her.
    await admin(`/missions/${N2}/attendance/manual`, 'PUT', { member_id: ASHA, mark: 'clear' })
    expect(await rowOf(N2, ASHA)).toBeUndefined()
  })

  it('"Change" gives the next student only what Zoom saw, never the first student’s mark', async () => {
    const dev = (await q<{ id: string }>(`select id from st_members where batch_id = $1 and phone_norm = '9100000003'`, [BN]))[0]!.id
    await admin(`/missions/${N2}/attendance/manual`, 'PUT', { member_id: ASHA, mark: 'left' })
    const galaxy = (await loose('Galaxy S21'))!
    await admin(`/attendance/${galaxy.id}`, 'PATCH', { member_id: ASHA })
    const joined = (await rowOf(N2, ASHA))!
    expect(joined).toMatchObject({ zoom_name: 'Galaxy S21', by_hand: true, minutes: 60, stayed_to_end: false })

    // To a student with no row: he gets the Galaxy's own hour, not by hand.
    expect((await admin(`/attendance/${joined.id}`, 'PATCH', { member_id: dev })).body).toEqual({ ok: true, merged: false })
    expect(await rowOf(N2, dev)).toMatchObject({ id: joined.id, zoom_name: 'Galaxy S21', by_hand: false, matched_by: 'manual', minutes: 60 })
    expect(await rowOf(N2, ASHA)).toMatchObject({ by_hand: true, minutes: 60, stayed_to_end: false, zoom_name: null, joined_at: null })

    // To a student who has a row: joined into hers, which is not marked by hand for it.
    await admin(`/attendance/${joined.id}`, 'PATCH', { member_id: ASHA })
    const again = (await rowOf(N2, ASHA))!
    expect(again).toMatchObject({ zoom_name: 'Galaxy S21', by_hand: true, minutes: 60 })
    expect((await admin(`/attendance/${again.id}`, 'PATCH', { member_id: CHITRA })).body).toEqual({ ok: true, merged: true })
    expect(await rowOf(N2, CHITRA)).toMatchObject({ zoom_name: 'iPhone + Galaxy S21', by_hand: false, minutes: 95 })
    expect(await rowOf(N2, ASHA)).toMatchObject({ by_hand: true, minutes: 60, stayed_to_end: false, zoom_name: null })
    expect(await rowOf(N2, dev)).toBeUndefined()

    // A row that holds the mark alone has no Zoom name to take off or to give away: refused, and the mark is still hers.
    const mark = (await rowOf(N2, ASHA))!
    for (const body of [{ member_id: null }, { member_id: null, ignore: true }, { member_id: CHITRA }]) {
      const no = await admin(`/attendance/${mark.id}`, 'PATCH', body)
      expect(no.status).toBe(409)
      expect(no.body.error).toBe(STALE)
    }
    expect(await rowOf(N2, ASHA)).toMatchObject({ id: mark.id, by_hand: true, minutes: 60 })
    expect(await rowOf(N2, CHITRA)).toMatchObject({ by_hand: false, minutes: 95 })
  })
})

describe('"everyone else did not come", and a student who joined after that class', () => {
  it('leaves the class as "before you joined" for them: no row, nothing held against them', async () => {
    // Dev was added today; mission two ran two days ago.
    const dev = (await q<{ id: string }>(`select id from st_members where batch_id = $1 and phone_norm = '9100000003'`, [BN]))[0]!.id
    await admin(`/missions/${N2}/attendance/manual`, 'PUT', { member_id: ASHA, mark: 'present' })
    const before = await viewOfMission(N2)
    expect(before.absent.filter((a) => a.joined_after).map((a) => a.name)).toEqual(['Dev Mehta'])
    expect(before.absent.filter((a) => !a.joined_after).map((a) => a.name)).toEqual(['Chitra Nair', 'Esha Jain', 'Farid Khan'])

    const v = stAttendanceView.parse((await admin(`/missions/${N2}/attendance/close`, 'POST')).body)
    expect(v.mission).toMatchObject({ attendance_source: 'manual', recorded: true })
    expect(v.rows.map((r) => [r.member_name, r.minutes, r.by_hand])).toEqual([
      ['Asha Rao', 120, true],
      ['Chitra Nair', 0, true],
      ['Esha Jain', 0, true],
      ['Farid Khan', 0, true],
    ])
    expect(await rowOf(N2, dev)).toBeUndefined()
    expect(v.absent).toEqual([{ id: dev, name: 'Dev Mehta', joined_after: true }])
    // Both classes ran before Dev joined: none counts for him, and he is not at risk. Chitra missed one.
    const list = stMember.array().parse((await admin(`/batches/${BN}/members`)).body)
    expect(list.find((m) => m.id === dev)).toMatchObject({ past: 0, attended: 0, at_risk: false })
    expect(list.find((m) => m.id === CHITRA)).toMatchObject({ past: 2, attended: 1 })
  })
})

describe('a new weekly Zoom link on the batch', () => {
  const OLD = 'https://zoom.us/j/81111111111'
  const OWN = 'https://zoom.us/j/82222222222'
  const NEW = 'https://zoom.us/j/83333333333?pwd=x'
  const zoomOf = async (mission: string) =>
    (await q<{ join_url: string | null; zoom_meeting_id: string | null }>(`select join_url, zoom_meeting_id from st_missions where id = $1`, [mission]))[0]!

  it('reaches the missions that only repeated the old one, and leaves a mission its own', async () => {
    // As 0344 leaves a batch set up before it: the weekly link moved up to the batch, and still on each mission.
    await q(`update st_batches set join_url = $2, zoom_meeting_id = '81111111111' where id = $1`, [BN, OLD])
    await q(`update st_missions set join_url = $2, zoom_meeting_id = '81111111111' where id = $1`, [N1, OLD])
    await q(`update st_missions set join_url = $2, zoom_meeting_id = '82222222222' where id = $1`, [N2, OWN])
    // A save of something else touches no mission.
    await admin(`/batches/${BN}`, 'PATCH', { name: 'Batch N · evening' })
    expect(await zoomOf(N1)).toEqual({ join_url: OLD, zoom_meeting_id: '81111111111' })

    expect((await admin(`/batches/${BN}`, 'PATCH', { join_url: NEW })).status).toBe(200)
    expect(await batchRow(BN)).toMatchObject({ join_url: NEW, zoom_meeting_id: '83333333333' })
    // Mission one follows the batch now (it holds none of its own); mission two keeps the link it was given.
    expect(await zoomOf(N1)).toEqual({ join_url: null, zoom_meeting_id: null })
    expect(await zoomOf(N2)).toEqual({ join_url: OWN, zoom_meeting_id: '82222222222' })
    // Another studio's save reaches nobody's missions.
    await q(`update st_missions set join_url = $2 where id = $1`, [N1, NEW])
    expect((await admin(`/batches/${BN}`, 'PATCH', { join_url: 'https://zoom.us/j/84444444444' }, 'other')).status).toBe(404)
    expect((await zoomOf(N1)).join_url).toBe(NEW)
  })
})

describe('the server’s own Google account', () => {
  const LINK = 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=7'
  const READER = 'reader@project.iam.gserviceaccount.com'
  const NOT_SHARED = 'Google would not share the sheet. Set it to "Anyone with the link can view" and try again.'
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })
  const google = env as unknown as Record<string, string | undefined>
  /** Every address asked. The sheet is private: the account can read it, the public link cannot. */
  let asked: string[] = []

  beforeAll(() => {
    google['GOOGLE_SA_EMAIL'] = READER
    google['GOOGLE_SA_PRIVATE_KEY'] = privateKey
  })
  beforeEach(() => {
    asked = []
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url)
      if (url.includes('oauth2.googleapis.com')) return Response.json({ access_token: 't' })
      if (url.includes('fields=sheets.properties')) return Response.json({ sheets: [{ properties: { sheetId: 7, title: 'Students' } }] })
      if (url.includes('sheets.googleapis.com')) return Response.json({ values: [['Name', 'Mobile'], ['Private Person', 9100000099]] })
      return new Response('<html>Sign in</html>', { headers: { 'content-type': 'text/html' } })
    })
  })
  afterEach(() => vi.unstubAllGlobals())
  afterAll(async () => {
    delete google['GOOGLE_SA_EMAIL']
    delete google['GOOGLE_SA_PRIVATE_KEY']
    await q(`delete from platform_admins where user_id = $1`, [OWNER])
    await q(`update st_batches set paid_sheet_url = null, paid_sheet_map = null, paid_sync_error = null where id = $1`, [BN])
  })

  it('reads a private sheet for the platform’s own studios only; any other studio gets the public link, and is not shown the address', async () => {
    // Asha's studio is not one of the platform's own: a private sheet shared with the server's account is not hers to read through it.
    const r = await admin(`/batches/${B7}/sheet/preview`, 'POST', { url: LINK })
    expect(r.status).toBe(422)
    expect(r.body.error).toBe(NOT_SHARED)
    expect(asked).toEqual(['https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/export?format=csv&gid=7'])
    expect(stOverview.parse((await admin(`/batches/${B7}/overview`)).body).sheet_reader).toBeNull()
    // A batch that is not theirs is not there, and nothing is read for it.
    asked = []
    expect((await admin(`/batches/${BX}/sheet/preview`, 'POST', { url: LINK })).status).toBe(404)
    expect(asked).toEqual([])
    // The sync of a saved link holds to the same rule.
    await q(`update st_batches set paid_sheet_url = $2, paid_sheet_map = '{"name":0,"phone":1,"email":-1,"paid":-1}' where id = $1`, [BN, LINK])
    expect(await syncPaidList(env, BN)).toEqual({ ok: false, message: NOT_SHARED })
    expect(asked.some((u) => u.includes('googleapis.com'))).toBe(false)

    // One of the platform's own studios: the account reads it, the whole tab, and the screen shows the address to share with.
    await q(`insert into platform_admins (user_id) values ($1)`, [OWNER])
    asked = []
    const mine = await admin(`/batches/${B7}/sheet/preview`, 'POST', { url: LINK })
    expect(mine.status).toBe(200)
    expect(stSheetPreview.parse(mine.body)).toMatchObject({ header: ['Name', 'Mobile'], rows: [['Private Person', '9100000099']] })
    expect(asked.filter((u) => u.includes('/values/'))).toEqual([
      `https://sheets.googleapis.com/v4/spreadsheets/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/values/${encodeURIComponent("'Students'")}?valueRenderOption=UNFORMATTED_VALUE`,
    ])
    expect(stOverview.parse((await admin(`/batches/${B7}/overview`)).body).sheet_reader).toBe(READER)
    expect(await syncPaidList(env, BN)).toEqual({ ok: true, message: '1 student · 1 new' })
    // The other studio is still told nothing.
    expect(stOverview.parse((await admin(`/batches/${BX}/overview`, 'GET', undefined, 'other')).body).sheet_reader).toBeNull()
  })
})

