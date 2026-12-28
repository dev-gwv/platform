import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite, type Transaction } from '@electric-sql/pglite'
import { Hono, type Context, type Next } from 'hono'
import type { TransactionSql } from 'postgres'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveAccess, type AccessInput } from '@ipc/permissions'
import { stBatchList, stMember } from '@ipc/contracts'
import type { AppEnv, AuthContext } from '../../context'
import type * as DbModule from '../../lib/db'
import { errorHandler } from '../../middleware/errors'
import { requestId } from '../../middleware/request-id'
import type * as LookModule from './reminders-look'
import type { LastLook, ReminderRow } from './reminders-look'

/**
 * Sending what is queued (0349), a student's STOP, and the two saves that
 * switch reminders off, run as written against every migration in PGlite.
 * Only the auth middleware, the postgres.js driver, Wasender's own server
 * (a stand-in `fetch`) and the last look at a reminder (builder "queue"'s
 * module) are stand-ins: the driver's `sql` tag runs each statement on one
 * PGlite transaction, as the signed-in person (withUser) or as the service
 * (withService). Nothing here reaches WhatsApp.
 */
const migDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..', 'supabase', 'migrations')

const OWNER = 'f3490000-0000-4000-8000-000000000001'
const OTHER = 'f3490000-0000-4000-8000-000000000002'
const STUDIO = 'f3490000-0000-4000-8000-0000000000aa'
const ELSEWHERE = 'f3490000-0000-4000-8000-0000000000bb'
const PROGRAM = 'f3490000-0000-4000-8000-0000000000a1'
const THEIR_PROGRAM = 'f3490000-0000-4000-8000-0000000000b1'
const B7 = 'f3490000-0000-4000-8000-0000000000a7'
const B8 = 'f3490000-0000-4000-8000-0000000000a8'
const BX = 'f3490000-0000-4000-8000-0000000000b7'
const M1 = 'f3490000-0000-4000-8000-0000000000d1'
const MX = 'f3490000-0000-4000-8000-0000000000d9'
const PRIYA = 'f3490000-0000-4000-8000-0000000000c1'
const ROHAN = 'f3490000-0000-4000-8000-0000000000c2'
const SNEHA = 'f3490000-0000-4000-8000-0000000000c3'
/** Priya again, in the next batch: the same number on another row. */
const PRIYA8 = 'f3490000-0000-4000-8000-0000000000c4'
/** Removed from Batch 7. */
const GONE = 'f3490000-0000-4000-8000-0000000000c5'
/** Another studio's student who happens to have Priya's number. */
const STRANGER = 'f3490000-0000-4000-8000-0000000000c9'
const NUMBER = '919800000001'
const PRIYA_PHONE = '9876543210'

const box = vi.hoisted(() => ({
  db: null as PGlite | null,
  /** What the last look answers for a row; the real one is builder "queue"'s. */
  look: null as null | ((sql: TransactionSql, row: ReminderRow, now: number) => Promise<LastLook> | LastLook),
  looked: [] as string[],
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

let savepoints = 0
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
  const self = Object.assign(tag, {
    json: (v: unknown): Json => ({ json: v }),
    // As postgres.js: its own savepoint, undone alone when the work inside fails.
    savepoint: async (fn: (s: unknown) => unknown) => {
      const name = `sp_${++savepoints}`
      await tx.exec(`savepoint ${name}`)
      try {
        const out = await fn(self)
        await tx.exec(`release savepoint ${name}`)
        return out
      } catch (err) {
        await tx.exec(`rollback to savepoint ${name}`)
        throw err
      }
    },
  })
  return self as unknown as TransactionSql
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

// Builder "queue"'s module: here only what it answers is of interest.
vi.mock('./reminders-look', async (importOriginal) => ({
  ...(await importOriginal<typeof LookModule>()),
  lookAgain: vi.fn(async (sql: TransactionSql, _env: unknown, row: ReminderRow, now: number) => {
    box.looked.push(row.id)
    return box.look!(sql, row, now)
  }),
}))
// Certificates and Zoom names are other people's work: a save here must not set them off.
vi.mock('./certificates', () => ({ afterChange: vi.fn(async () => 0), sweepGraduations: vi.fn(async () => 0) }))
vi.mock('./attendance', () => ({ relinkUnmatched: vi.fn(async () => 0) }))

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
const { batchesRoutes, SWITCHED_OFF } = await import('./routes-batches')
const { membersRoutes } = await import('./routes-members')
const { runStudentReminders, NOT_IN_TIME, DISCONNECTED, LONGEST_WAIT_S, MOST_A_TICK } = await import('./reminder-sender')
const crew = await import('../../lib/crew-whatsapp')
const { routeWasenderMessages } = await import('../../lib/studio-whatsapp-inbound')
const { CUT_OFF_NOTE, resumeSenders, stopSenders } = await import('../../lib/sender-stop')
const { seal } = await import('../../lib/secret-box')

const app = new Hono<AppEnv>()
app.use('*', requestId)
app.use('/success/*', requireAuth)
app.route('/success', batchesRoutes)
app.route('/success', membersRoutes)
app.onError(errorHandler)
const env = { ENVIRONMENT: 'test', JWT_SECRET: 'test-secret', APP_URL: 'https://app.test/' } as AppEnv['Bindings']

const q = async <T>(text: string, params: unknown[] = []) => (await box.db!.query<T>(text, params)).rows
const iso = (v: string) => {
  let s = v.replace(' ', 'T')
  const m = s.match(/([+-]\d{2})(\d{2})?$/)
  if (m && m.index !== undefined) s = s.slice(0, m.index) + m[1] + ':' + (m[2] ?? '00')
  return s
}

async function admin<T = Record<string, unknown>>(path: string, method = 'GET', body?: unknown, who = 'owner'): Promise<{ status: number; body: T }> {
  const res = await app.request(
    `/success${path}`,
    { method, headers: { 'x-test-person': who, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) },
    env,
  )
  const text = await res.text()
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as T }
}

// ── Wasender's server, as a stand-in ───────────────────────────────────
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const wentOk = () => answer({ success: true, data: { msgId: 100000, status: 'in_progress' } })
let asked: { to: string; text: string; key: string }[] = []
/** Each send takes the next reply; a function that throws is a send nobody answered. */
function wasender(...replies: (() => Response)[]) {
  let i = 0
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const sent = JSON.parse(String(init.body)) as { to: string; text: string }
    asked.push({ ...sent, key: (init.headers as Record<string, string>)['Authorization'] ?? '' })
    const reply = replies[Math.min(i++, replies.length - 1)]
    if (!reply) throw new Error('nothing should have been sent')
    return reply()
  })
}

// ── the queue ──────────────────────────────────────────────────────────
interface Line {
  kind: 'class' | 'assignment' | 'at_risk'
  company: string
  batch: string
  /** null = it went by itself. */
  by: string | null
  /** Minutes from now. */
  expires: number
  attempts: number
  status: string
  target: string | null
}
let keys = 0
/** One reminder in the queue: pressed by the owner a moment ago, about Batch 7's class, good for an hour. */
async function line(member: string, extra: Partial<Line> = {}): Promise<string> {
  const l: Line = { kind: 'class', company: STUDIO, batch: B7, by: OWNER, expires: 60, attempts: 0, status: 'queued', target: null, ...extra }
  const [r] = await q<{ id: string }>(
    `insert into st_reminders (company_id, batch_id, member_id, kind, mission_id, target_at, dedupe_key, body, status, attempts, expires_at, created_by, send_after)
     select $1::uuid, $2::uuid, $3::uuid, $4::text, case when $4::text = 'class' then m.id end,
            case when $4::text = 'class' then coalesce($9::timestamptz, m.live_at) end,
            $5::text, 'The words as they were when it was lined up', $6::text, $7::int, now() + make_interval(mins => $8::int), $10::uuid,
            now() - interval '1 second'
       from (select id, live_at from st_missions where batch_id = $2::uuid order by number limit 1) m
     returning id`,
    [l.company, l.batch, member, l.kind, `test:${++keys}`, l.status, l.attempts, l.expires, l.target, l.by],
  )
  return r!.id
}
interface Kept {
  status: string
  error: string | null
  attempts: number
  body: string
  wa_message_id: string | null
  sent: boolean
  /** Seconds from now until it may be taken again. */
  wait: number
}
const kept = async (id: string) =>
  (
    await q<Kept>(
      `select status, error, attempts, body, wa_message_id, sent_at is not null as sent,
              round(extract(epoch from send_after - now()))::int as wait from st_reminders where id = $1`,
      [id],
    )
  )[0]!
/** Seconds until the studio's number may send by itself again; null = never held. */
const pause = async (company = STUDIO) =>
  (await q<{ s: number | null }>(`select extract(epoch from next_send_at - now())::float8 as s from company_whatsapp where company_id = $1`, [company]))[0]?.s ?? null
const pauseOver = () => q(`update company_whatsapp set next_send_at = now() - interval '1 second'`)
const send = (to = `91${PRIYA_PHONE}`, body = 'Hi Priya, Mission 1 · Light is today at 8 pm.'): LastLook => ({ send: true, to, body })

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
    insert into company_entitlements (company_id, key) values ('${STUDIO}', 'whatsapp_api'), ('${ELSEWHERE}', 'whatsapp_api');
    insert into st_programs (id, company_id, name, app_title) values
      ('${PROGRAM}', '${STUDIO}', 'Wedding Photography Mastery', 'Asha Success'),
      ('${THEIR_PROGRAM}', '${ELSEWHERE}', 'Other course', 'Tracker');
    insert into st_batches (id, company_id, program_id, name, status, mission_count, settings) values
      ('${B7}', '${STUDIO}', '${PROGRAM}', 'Batch 7', 'active', 1, '{"help_whatsapp":"9811100000"}'),
      ('${B8}', '${STUDIO}', '${PROGRAM}', 'Batch 8', 'active', 1, '{}'),
      ('${BX}', '${ELSEWHERE}', '${THEIR_PROGRAM}', 'Their batch', 'active', 1, '{}');
    insert into st_missions (id, company_id, batch_id, number, title, live_at, duration_min) values
      ('${M1}', '${STUDIO}', '${B7}', 1, 'Light', date_trunc('minute', now()) + interval '2 hours', 120),
      ('${MX}', '${ELSEWHERE}', '${BX}', 1, 'Theirs', date_trunc('minute', now()) + interval '2 hours', 120);
    insert into st_missions (company_id, batch_id, number, title, live_at, duration_min) values
      ('${STUDIO}', '${B8}', 1, 'Light', date_trunc('minute', now()) + interval '2 hours', 120);
    insert into st_members (id, company_id, batch_id, name, phone_norm, source, paid, archived_at) values
      ('${PRIYA}', '${STUDIO}', '${B7}', 'Priya Shah', '${PRIYA_PHONE}', 'sheet', true, null),
      ('${ROHAN}', '${STUDIO}', '${B7}', 'Rohan Verma', '9811122233', 'sheet', true, null),
      ('${SNEHA}', '${STUDIO}', '${B7}', 'Sneha Kapoor', '9000000001', 'sheet', true, null),
      ('${GONE}', '${STUDIO}', '${B7}', 'Gone Away', '9000000002', 'sheet', true, now() - interval '5 days'),
      ('${PRIYA8}', '${STUDIO}', '${B8}', 'Priya Shah', '${PRIYA_PHONE}', 'sheet', true, null),
      ('${STRANGER}', '${ELSEWHERE}', '${BX}', 'Someone Else', '${PRIYA_PHONE}', 'sheet', true, null);
  `)
  box.db = db
}, 300_000)

/** The studio's Wasender number, linked, with "a new number becomes a lead" on; the other studio has none. */
beforeEach(async () => {
  asked = []
  box.looked = []
  box.look = () => send()
  resumeSenders()
  await q(`delete from st_reminders`)
  await q(`delete from crm_activities`)
  await q(`delete from crm_leads`)
  await q(`delete from company_whatsapp`)
  await q(
    `insert into company_whatsapp (company_id, provider, phone_number_id, waba_id, access_token_enc, webhook_key, verify_token, new_leads)
     values ($1, 'wasender', $2, null, $3, repeat('k', 32), 'verify-token-123456', true)`,
    [STUDIO, NUMBER, await seal(env, 'wasender-key-1')],
  )
  await q(`update st_members set no_reminders_at = null, no_reminders_by = null`)
  await q(`update st_batches set status = 'active', reminders = '{}'`)
  await q(`update st_missions set live_at = date_trunc('minute', now()) + interval '2 hours'`)
  await q(`update st_members set phone_norm = '9000000001' where id = $1`, [SNEHA])
})
afterEach(() => {
  vi.unstubAllGlobals()
  resumeSenders()
})

describe('sending a reminder that is due', () => {
  it('looks again, sends the words as they are now from the studio’s own number, and keeps what went', async () => {
    wasender(wentOk)
    const id = await line(PRIYA)
    expect(await runStudentReminders(env)).toEqual({ sent: 1, failed: 0, skipped: 0, again: 0 })
    expect(box.looked).toEqual([id])
    // To the number the look gave, with the studio's own key; the words made at the last moment, not the preview.
    expect(asked).toEqual([{ to: `+91${PRIYA_PHONE}`, text: 'Hi Priya, Mission 1 · Light is today at 8 pm.', key: 'Bearer wasender-key-1' }])
    expect(await kept(id)).toMatchObject({
      status: 'sent',
      sent: true,
      error: null,
      wa_message_id: '100000',
      attempts: 1,
      body: 'Hi Priya, Mission 1 · Light is today at 8 pm.',
    })
  })

  it('sends one, then waits out the studio’s own pause before the next', async () => {
    wasender(wentOk)
    const first = await line(PRIYA, { expires: 30 })
    const second = await line(ROHAN, { expires: 60 })
    expect((await runStudentReminders(env)).sent).toBe(1)
    // The one that dies soonest went; the pause is the studio's own 15-20 seconds.
    expect((await kept(first)).status).toBe('sent')
    expect((await kept(second)).status).toBe('queued')
    const held = await pause()
    expect(held).toBeGreaterThan(13)
    expect(held).toBeLessThanOrEqual(21)
    // Run again inside the pause: nothing more goes.
    expect((await runStudentReminders(env)).sent).toBe(0)
    expect(asked).toHaveLength(1)
    await pauseOver()
    expect((await runStudentReminders(env)).sent).toBe(1)
    expect((await kept(second)).status).toBe('sent')
  })

  it('a pressed reminder goes before one that went by itself when both die together', async () => {
    wasender(wentOk)
    const byItself = await line(PRIYA, { by: null })
    const pressed = await line(ROHAN)
    await q(`update st_reminders set expires_at = date_trunc('minute', now()) + interval '1 hour', created_at = now() - interval '1 minute'`)
    await runStudentReminders(env)
    expect((await kept(pressed)).status).toBe('sent')
    expect((await kept(byItself)).status).toBe('queued')
  })

  it('skips one that is no longer needed, says why, and hands the pause back so the next goes at once', async () => {
    wasender(wentOk)
    const first = await line(PRIYA, { expires: 30 })
    const second = await line(ROHAN, { expires: 60 })
    box.look = (_sql, row) => (row.id === first ? { send: false, why: 'Sent it meanwhile' } : send('919811122233', 'Hi Rohan,'))
    expect(await runStudentReminders(env)).toEqual({ sent: 1, failed: 0, skipped: 1, again: 0 })
    expect(await kept(first)).toMatchObject({ status: 'skipped', error: 'Sent it meanwhile', sent: false })
    expect(await kept(second)).toMatchObject({ status: 'sent', body: 'Hi Rohan,' })
    expect(asked.map((a) => a.to)).toEqual(['+919811122233'])
  })

  it('keeps a pause somebody made longer meanwhile (Wasender said "slow down" to another message)', async () => {
    wasender()
    const first = await line(PRIYA, { expires: 30 })
    const second = await line(ROHAN, { expires: 60 })
    box.look = async (sql) => {
      await sql`update company_whatsapp set next_send_at = now() + interval '10 minutes'`
      return { send: false, why: 'The class has started' }
    }
    expect(await runStudentReminders(env)).toEqual({ sent: 0, failed: 0, skipped: 1, again: 0 })
    expect((await kept(first)).status).toBe('skipped')
    expect((await kept(second)).status).toBe('queued')
    expect(await pause()).toBeGreaterThan(500)
    expect(asked).toEqual([])
  })

  it('takes at most twenty in one tick, so the next tick’s crew messages are not kept waiting', async () => {
    wasender()
    box.look = () => ({ send: false, why: 'Sent it meanwhile' })
    await q(
      `insert into st_reminders (company_id, batch_id, member_id, kind, dedupe_key, body, expires_at, created_by, send_after)
       select $1::uuid, $2::uuid, $3::uuid, 'assignment', 'many:' || g, 'x', now() + interval '1 hour', $4::uuid, now() - interval '1 second'
         from generate_series(1, 25) g`,
      [STUDIO, B7, PRIYA, OWNER],
    )
    expect(MOST_A_TICK).toBe(20)
    expect((await runStudentReminders(env)).skipped).toBe(20)
    expect((await q<{ n: number }>(`select count(*)::int as n from st_reminders where status = 'queued'`))[0]!.n).toBe(5)
  })

  it('stops taking more once about ten seconds of the tick are used', async () => {
    wasender()
    const real = Date.now.bind(Date)
    let used = 0
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => real() + used)
    box.look = () => {
      used += 6_000
      return { send: false, why: 'Sent it meanwhile' }
    }
    try {
      for (const m of [PRIYA, ROHAN, SNEHA]) await line(m)
      expect((await runStudentReminders(env)).skipped).toBe(2)
    } finally {
      clock.mockRestore()
    }
    expect((await q<{ n: number }>(`select count(*)::int as n from st_reminders where status = 'queued'`))[0]!.n).toBe(1)
  })
})

describe('what Wasender answers (0348’s rules)', () => {
  it('"too soon" waits as long as asked and is not a try', async () => {
    wasender(() => answer({ message: 'slow down', retry_after: 42 }, 429))
    const id = await line(PRIYA)
    expect(await runStudentReminders(env)).toEqual({ sent: 0, failed: 0, skipped: 0, again: 1 })
    const r = await kept(id)
    expect(r).toMatchObject({ status: 'queued', error: 'slow down', attempts: 0, sent: false })
    expect(r.wait).toBeGreaterThanOrEqual(40)
    expect(r.wait).toBeLessThanOrEqual(42)
    // Nothing else of this studio's goes by itself until then either.
    expect(await pause()).toBeGreaterThan(40)
  })

  it('...unless it asks for hours: that is said, not waited for', async () => {
    expect(LONGEST_WAIT_S).toBe(crew.LONGEST_WAIT_S)
    wasender(() => answer({ message: 'Daily limit reached', retry_after: LONGEST_WAIT_S + 1 }, 429))
    const id = await line(PRIYA)
    expect(await runStudentReminders(env)).toEqual({ sent: 0, failed: 1, skipped: 0, again: 0 })
    expect(await kept(id)).toMatchObject({ status: 'failed', error: 'Daily limit reached', attempts: 1 })
  })

  it('a fault of Wasender’s own is tried again in two minutes, three times in all', async () => {
    wasender(() => answer({ success: false, message: 'Server error' }, 500))
    const id = await line(PRIYA)
    expect(await runStudentReminders(env)).toEqual({ sent: 0, failed: 0, skipped: 0, again: 1 })
    let r = await kept(id)
    expect(r).toMatchObject({ status: 'queued', attempts: 1, error: 'Wasender is not working just now. Try again in a few minutes.' })
    expect(r.wait).toBeGreaterThan(115)
    expect(r.wait).toBeLessThanOrEqual(120)
    // The third try is the last.
    await q(`update st_reminders set attempts = 2, send_after = now() - interval '1 second' where id = $1`, [id])
    await pauseOver()
    expect(await runStudentReminders(env)).toEqual({ sent: 0, failed: 1, skipped: 0, again: 0 })
    r = await kept(id)
    expect(r).toMatchObject({ status: 'failed', attempts: 3 })
    expect(asked).toHaveLength(2)
  })

  it('a send Wasender never answered may have gone: it is not sent again', async () => {
    wasender(() => {
      throw new Error('socket hang up')
    })
    const id = await line(PRIYA)
    expect(await runStudentReminders(env)).toEqual({ sent: 0, failed: 1, skipped: 0, again: 0 })
    expect(await kept(id)).toMatchObject({ status: 'failed', error: 'Wasender did not answer. Look at the chat before sending it again.', sent: false })
    await pauseOver()
    await runStudentReminders(env)
    expect(asked).toHaveLength(1)
  })

  it('a number WhatsApp does not know fails with Wasender’s own words', async () => {
    wasender(() => answer({ success: false, message: 'JID does not exist on WhatsApp.' }, 422))
    const id = await line(PRIYA)
    expect(await runStudentReminders(env)).toEqual({ sent: 0, failed: 1, skipped: 0, again: 0 })
    expect(await kept(id)).toMatchObject({ status: 'failed', error: 'JID does not exist on WhatsApp.' })
  })

  it('a phone that is not linked fails the one in hand, and the rest wait for it to be linked again', async () => {
    wasender(() => answer({ success: false, message: 'Your Whatsapp Session is not connected please connect your session first.' }, 400), wentOk)
    const first = await line(PRIYA, { expires: 30 })
    const second = await line(ROHAN, { expires: 60 })
    expect(await runStudentReminders(env)).toEqual({ sent: 0, failed: 1, skipped: 0, again: 0 })
    expect((await kept(first)).status).toBe('failed')
    expect((await q<{ status: string }>(`select status from company_whatsapp where company_id = $1`, [STUDIO]))[0]!.status).toBe('error')
    await pauseOver()
    expect(await runStudentReminders(env)).toEqual({ sent: 0, failed: 0, skipped: 0, again: 0 })
    expect((await kept(second)).status).toBe('queued')
    // Linked again: it goes.
    await q(`update company_whatsapp set status = 'connected', last_error = null`)
    expect((await runStudentReminders(env)).sent).toBe(1)
    expect((await kept(second)).status).toBe('sent')
  })

  it('our own trouble before Wasender was asked is tried again, and nothing went', async () => {
    wasender()
    box.look = () => {
      throw new Error('canceling statement due to statement timeout')
    }
    const id = await line(PRIYA)
    expect(await runStudentReminders(env)).toEqual({ sent: 0, failed: 0, skipped: 0, again: 1 })
    const r = await kept(id)
    expect(r).toMatchObject({ status: 'queued', attempts: 1, sent: false })
    expect(r.wait).toBeGreaterThan(115)
    expect(asked).toEqual([])
  })
})

describe('before anything is taken', () => {
  it('a reminder past its time is not sent late', async () => {
    wasender()
    const id = await line(PRIYA, { expires: -1 })
    expect(await runStudentReminders(env)).toEqual({ sent: 0, failed: 0, skipped: 0, again: 0 })
    expect(await kept(id)).toMatchObject({ status: 'skipped', error: NOT_IN_TIME, attempts: 0 })
    expect(box.looked).toEqual([])
  })

  it('a studio with no Wasender number any more sends nothing: disconnected, or moved to Meta’s', async () => {
    wasender()
    // The other studio never connected one.
    const theirs = await line(STRANGER, { company: ELSEWHERE, batch: BX, by: OTHER })
    const mine = await line(PRIYA)
    await q(`update company_whatsapp set provider = 'meta', waba_id = '205500000001' where company_id = $1`, [STUDIO])
    await runStudentReminders(env)
    expect(await kept(theirs)).toMatchObject({ status: 'skipped', error: DISCONNECTED })
    expect(await kept(mine)).toMatchObject({ status: 'skipped', error: DISCONNECTED })
    expect(asked).toEqual([])
  })

  it('a number swapped for Meta’s between the claim and the send sends nothing either', async () => {
    wasender()
    const id = await line(PRIYA)
    box.look = async (sql) => {
      await sql`update company_whatsapp set provider = 'meta', waba_id = '205500000001'`
      return send()
    }
    expect(await runStudentReminders(env)).toEqual({ sent: 0, failed: 0, skipped: 1, again: 0 })
    expect(await kept(id)).toMatchObject({ status: 'skipped', error: DISCONNECTED })
    expect(asked).toEqual([])
  })

  it('leaves the queue without using the pause: batch not running, removed, no number, opted out on any row of the number, class moved', async () => {
    wasender()
    box.look = () => {
      throw new Error('none of these should be looked at')
    }
    const removed = await line(GONE)
    const noNumber = await line(SNEHA)
    const stopped = await line(PRIYA)
    const moved = await line(ROHAN, { target: new Date(Date.now() + 26 * 3_600_000).toISOString() })
    const draft = await line(PRIYA8, { batch: B8 })
    await q(`update st_members set phone_norm = null where id = $1`, [SNEHA])
    // She said STOP while in Batch 8: it holds for her number, so for her Batch 7 row too.
    await q(`update st_members set no_reminders_at = now(), no_reminders_by = 'student' where id = $1`, [PRIYA8])
    await q(`update st_batches set status = 'draft' where id = $1`, [B8])
    expect(await runStudentReminders(env)).toEqual({ sent: 0, failed: 0, skipped: 0, again: 0 })
    // In the words the last look uses for the same thing.
    expect(await kept(removed)).toMatchObject({ status: 'skipped', error: 'Removed from the batch' })
    expect(await kept(noNumber)).toMatchObject({ status: 'skipped', error: 'No mobile number' })
    expect(await kept(stopped)).toMatchObject({ status: 'skipped', error: 'Asked for no WhatsApp reminders' })
    expect(await kept(moved)).toMatchObject({ status: 'skipped', error: 'The class was moved' })
    expect(await kept(draft)).toMatchObject({ status: 'skipped', error: 'The batch is not Running' })
    // Nothing was taken, so the number was never held.
    expect(await pause()).toBeNull()
    expect(asked).toEqual([])
  })

  it('another studio’s student with the same number said STOP: that is theirs, not ours', async () => {
    wasender(wentOk)
    await q(`update st_members set no_reminders_at = now(), no_reminders_by = 'student' where id = $1`, [STRANGER])
    const id = await line(PRIYA)
    expect((await runStudentReminders(env)).sent).toBe(1)
    expect((await kept(id)).status).toBe('sent')
  })
})

describe('a deploy', () => {
  it('takes nothing once the API is stopping', async () => {
    wasender()
    const id = await line(PRIYA)
    stopSenders()
    expect(await runStudentReminders(env)).toEqual({ sent: 0, failed: 0, skipped: 0, again: 0 })
    expect(await kept(id)).toMatchObject({ status: 'queued', attempts: 0 })
    expect(box.looked).toEqual([])
  })

  it('gives back the one in hand that was not started: queued, not a try, and no pause used', async () => {
    wasender()
    const id = await line(PRIYA)
    box.look = () => {
      stopSenders()
      return send()
    }
    expect(await runStudentReminders(env)).toEqual({ sent: 0, failed: 0, skipped: 0, again: 0 })
    expect(await kept(id)).toMatchObject({ status: 'queued', error: null, attempts: 0, sent: false })
    expect(asked).toEqual([])
    expect(await pause()).toBeLessThanOrEqual(0)
    // The next process sends it.
    resumeSenders()
    wasender(wentOk)
    box.look = () => send()
    expect((await runStudentReminders(env)).sent).toBe(1)
  })

  it('also gives back what a new process’s sweep already marked while this one still held it', async () => {
    wasender()
    const id = await line(PRIYA)
    box.look = async (sql) => {
      // The new process starts, finds the row 'sending' and marks it (releaseStranded's own statement); the old one is told to stop.
      await sql`update st_reminders set status = 'failed', error = ${CUT_OFF_NOTE} where status = 'sending'`
      stopSenders()
      return send()
    }
    await runStudentReminders(env)
    expect(await kept(id)).toMatchObject({ status: 'queued', error: null, attempts: 0 })
  })

  it('a reminder a dead process left mid-send is marked, and never sent again by itself', async () => {
    wasender()
    const stranded = await line(PRIYA, { status: 'sending', attempts: 1 })
    const waiting = await line(ROHAN, { by: null, kind: 'at_risk' })
    expect(await crew.releaseStranded(env)).toEqual({ crew: 0, followUps: 0, reminders: 1 })
    expect(await kept(stranded)).toMatchObject({ status: 'failed', error: CUT_OFF_NOTE, sent: false })
    expect((await kept(waiting)).status).toBe('queued')
    await q(`delete from st_reminders where id = $1`, [waiting])
    await runStudentReminders(env)
    expect(asked).toEqual([])
    expect((await kept(stranded)).status).toBe('failed')
  })
})

// ── a student writes back ──────────────────────────────────────────────
let wamid = 0
const post = (from: string, text: string, name = 'Somebody') => ({
  event: 'messages.received',
  data: { messages: { key: { fromMe: false, remoteJid: `${from}@s.whatsapp.net`, id: `WA${++wamid}` }, messageBody: text, pushName: name } },
})
const stamps = async () =>
  Object.fromEntries(
    (await q<{ id: string; by: string | null; at: string | null }>(`select id, no_reminders_by as by, no_reminders_at as at from st_members`)).map((m) => [
      m.id,
      m.at ? m.by : null,
    ]),
  )
const leads = () => q<{ name: string; phone_norm: string; source: string }>(`select name, phone_norm, source from crm_leads order by created_at`)

describe('a student replies to the studio’s number', () => {
  it('STOP ends reminders to that number on every row the studio has of it, removed ones too, and makes no lead', async () => {
    await q(`update st_members set archived_at = now() where id = $1`, [PRIYA8])
    try {
      expect(await routeWasenderMessages(env, post(`91${PRIYA_PHONE}`, 'Stop please.', 'Priya'), NUMBER)).toEqual({ messages: 1, matched: 0 })
      expect(await stamps()).toEqual({ [PRIYA]: 'student', [PRIYA8]: 'student', [ROHAN]: null, [SNEHA]: null, [GONE]: null, [STRANGER]: null })
      expect(await leads()).toEqual([])
    } finally {
      await q(`update st_members set archived_at = null where id = $1`, [PRIYA8])
    }
  })

  it('a STOP said in one batch shows on the same number’s row in every other', async () => {
    // Priya's number is stopped on the batch 8 row only, as when she joined batch 7 after saying it.
    await q(`update st_members set no_reminders_at = now(), no_reminders_by = 'student' where id = $1`, [PRIYA8])
    const list = (await admin<{ id: string; no_reminders_by: string | null; no_reminders_at: string | null }[]>(`/batches/${B7}/members`)).body
    expect(list.find((m) => m.id === PRIYA)).toMatchObject({ no_reminders_by: 'student', no_reminders_at: expect.any(String) })
    expect(list.find((m) => m.id === ROHAN)).toMatchObject({ no_reminders_by: null, no_reminders_at: null })
  })

  it('a number abroad that ends in a student’s ten digits is somebody else', async () => {
    expect(await routeWasenderMessages(env, post(`44${PRIYA_PHONE}`, 'STOP', 'Not Priya'), NUMBER)).toEqual({ messages: 1, matched: 1 })
    expect((await stamps())[PRIYA]).toBeNull()
    expect(await leads()).toHaveLength(1)
  })

  it('reads the usual ways of saying it, and nothing longer', async () => {
    for (const [i, said] of ['STOP', 'stop', 'Stop!', 'Unsubscribe', 'stop these messages please'].entries()) {
      await q(`update st_members set no_reminders_at = null, no_reminders_by = null`)
      await routeWasenderMessages(env, post('919811122233', said), NUMBER)
      expect((await stamps())[ROHAN], `${i}: ${said}`).toBe('student')
    }
    await q(`update st_members set no_reminders_at = null, no_reminders_by = null`)
    for (const said of ['ok', 'Please do not stop', 'stop sending me the wrong link please', 'When is the class?']) {
      await routeWasenderMessages(env, post('919811122233', said), NUMBER)
    }
    expect((await stamps())[ROHAN]).toBeNull()
  })

  it('a student’s reply never makes a new lead, with "a new number becomes a lead" on', async () => {
    expect(await routeWasenderMessages(env, post('919811122233', 'ok thanks', 'Rohan'), NUMBER)).toEqual({ messages: 1, matched: 0 })
    expect(await leads()).toEqual([])
    expect(await q(`select 1 from crm_activities`)).toEqual([])
    // Somebody who is no student still becomes one, exactly as before.
    expect(await routeWasenderMessages(env, post('919700000007', 'Do you shoot weddings in Pune?', 'Meera'), NUMBER)).toEqual({ messages: 1, matched: 1 })
    expect(await leads()).toEqual([{ name: 'Meera', phone_norm: '919700000007', source: 'whatsapp' }])
  })

  it('a student who already is a lead goes on to the lead as today; their STOP still counts', async () => {
    await q(`insert into crm_leads (company_id, name, phone) values ($1, 'Sneha Kapoor', '90000 00001')`, [STUDIO])
    expect(await routeWasenderMessages(env, post('919000000001', 'Stop', 'Sneha'), NUMBER)).toEqual({ messages: 1, matched: 1 })
    expect(await q<{ body: string }>(`select body from crm_activities where direction = 'in'`)).toEqual([{ body: 'Stop' }])
    expect(await leads()).toHaveLength(1)
    expect((await stamps())[SNEHA]).toBe('student')
  })

  it('a removed student is not a student any more: a message is a lead as before, and STOP is still kept on the row', async () => {
    expect(await routeWasenderMessages(env, post('919000000002', 'STOP', 'Gone'), NUMBER)).toEqual({ messages: 1, matched: 1 })
    expect((await leads()).map((l) => l.phone_norm)).toEqual(['919000000002'])
    expect((await stamps())[GONE]).toBe('student')
  })

  it('an admin’s switch becomes the student’s own word; the day they first said it is kept', async () => {
    await q(`update st_members set no_reminders_at = now() - interval '9 days', no_reminders_by = 'admin' where id = $1`, [PRIYA])
    await q(`update st_members set no_reminders_at = now() - interval '4 days', no_reminders_by = 'student' where id = $1`, [PRIYA8])
    await routeWasenderMessages(env, post(`91${PRIYA_PHONE}`, 'stop'), NUMBER)
    const rows = await q<{ id: string; by: string; days: number }>(
      `select id, no_reminders_by as by, round(extract(epoch from now() - no_reminders_at) / 86400)::int as days from st_members where id in ($1, $2)`,
      [PRIYA, PRIYA8],
    )
    expect(Object.fromEntries(rows.map((r) => [r.id, [r.by, r.days]]))).toEqual({ [PRIYA]: ['student', 0], [PRIYA8]: ['student', 4] })
  })

  it('the studio’s own number writing to itself, and a post to another number, change nothing', async () => {
    expect(await routeWasenderMessages(env, post(NUMBER, 'STOP'), NUMBER)).toEqual({ messages: 0, matched: 0 })
    // A number no studio has connected: the students of every studio are left alone.
    expect(await routeWasenderMessages(env, post(`91${PRIYA_PHONE}`, 'STOP'), '919899999999')).toEqual({ messages: 1, matched: 0 })
    expect(Object.values(await stamps()).every((v) => v === null)).toBe(true)
  })
})

// ── the two saves ──────────────────────────────────────────────────────
const switches = async (batch: string) => (await q<{ reminders: unknown }>(`select reminders from st_batches where id = $1`, [batch]))[0]!.reminders

describe('PATCH /batches/:id with reminders', () => {
  it('saves the three switches, and the batch says them back', async () => {
    expect((await admin(`/batches/${B7}`, 'PATCH', { reminders: { class: true, assignment: true, at_risk: false } })).status).toBe(200)
    expect(await switches(B7)).toEqual({ class: true, assignment: true, at_risk: false })
    const list = stBatchList.parse((await admin('/batches')).body)
    expect(list.batches.find((b) => b.id === B7)!.reminders).toEqual({ class: true, assignment: true, at_risk: false })
    expect(list.batches.find((b) => b.id === B8)!.reminders).toEqual({ class: false, assignment: false, at_risk: false })
  })

  it('a switch turned off stops that kind’s waiting reminders that went by themselves, and nothing else', async () => {
    await admin(`/batches/${B7}`, 'PATCH', { reminders: { class: true, assignment: true, at_risk: true } })
    const classOne = await line(PRIYA, { by: null })
    const eve = await line(PRIYA, { by: null, kind: 'assignment' })
    const risk = await line(ROHAN, { by: null, kind: 'at_risk' })
    const pressed = await line(ROHAN, { kind: 'assignment' })
    const gone = await line(SNEHA, { by: null, kind: 'assignment', status: 'sent' })
    const otherBatch = await line(PRIYA8, { by: null, kind: 'assignment', batch: B8 })
    // A switch left out of the three is off.
    expect((await admin(`/batches/${B7}`, 'PATCH', { reminders: { class: true, at_risk: true } })).status).toBe(200)
    expect(await switches(B7)).toEqual({ class: true, assignment: false, at_risk: true })
    expect(await kept(eve)).toMatchObject({ status: 'cancelled', error: SWITCHED_OFF })
    expect(SWITCHED_OFF).toBe('Switched off')
    for (const id of [classOne, risk, pressed, otherBatch]) expect((await kept(id)).status, id).toBe('queued')
    expect((await kept(gone)).status).toBe('sent')
  })

  it('a save that does not send the switches leaves them, and what waits, alone', async () => {
    await admin(`/batches/${B7}`, 'PATCH', { reminders: { class: true, assignment: true, at_risk: true } })
    const eve = await line(PRIYA, { by: null, kind: 'assignment' })
    expect((await admin(`/batches/${B7}`, 'PATCH', { name: 'Batch 7', open_signin: true })).status).toBe(200)
    expect(await switches(B7)).toEqual({ class: true, assignment: true, at_risk: true })
    expect((await kept(eve)).status).toBe('queued')
  })

  it('never reaches another studio’s batch or its queue', async () => {
    const theirs = await line(STRANGER, { company: ELSEWHERE, batch: BX, by: null, kind: 'assignment' })
    expect((await admin(`/batches/${BX}`, 'PATCH', { reminders: { class: false, assignment: false, at_risk: false } })).status).toBe(404)
    expect((await kept(theirs)).status).toBe('queued')
    expect(await switches(BX)).toEqual({})
  })

  it('keeps the words, refuses ones that cannot be filled, and a copy takes them along (0352)', async () => {
    const words = { language: 'hi', en: {}, hi: { class: 'आइए {{first_name}}, {{time}}' } }
    expect((await admin(`/batches/${B7}`, 'PATCH', { reminder_words: words })).status).toBe(200)
    const back = async (id: string) => stBatchList.parse((await admin('/batches')).body).batches.find((b) => b.id === id)!.reminder_words
    expect(await back(B7)).toEqual(words)
    expect(await back(B8)).toEqual({ language: 'en', en: {}, hi: {} })
    expect((await admin(`/batches/${B7}`, 'PATCH', { reminder_words: { language: 'en', en: { class: 'Hi {{name}}' } } })).status).toBe(422)
    expect((await admin(`/batches/${B7}`, 'PATCH', { name: 'Batch 7' })).status).toBe(200)
    expect(await back(B7)).toEqual(words)
    const made = await admin<{ id: string }>('/batches', 'POST', { program_id: PROGRAM, name: 'Batch 10', copy_from: B7 })
    expect(await back(made.body.id)).toEqual(words)
    await q(`delete from st_batches where id = $1`, [made.body.id])
    await q(`update st_batches set reminder_words = '{}' where id = $1`, [B7])
  })

  it('a batch made as a copy of another copies its settings, never its reminders', async () => {
    await admin(`/batches/${B7}`, 'PATCH', { reminders: { class: true, assignment: true, at_risk: true } })
    const made = await admin<{ id: string }>('/batches', 'POST', { program_id: PROGRAM, name: 'Batch 9', copy_from: B7 })
    expect(made.status).toBe(201)
    try {
      const [b] = await q<{ reminders: unknown; settings: { help_whatsapp?: string } }>(`select reminders, settings from st_batches where id = $1`, [made.body.id])
      expect(b!.settings.help_whatsapp).toBe('9811100000')
      expect(b!.reminders).toEqual({})
      const list = stBatchList.parse((await admin('/batches')).body)
      expect(list.batches.find((x) => x.id === made.body.id)!.reminders).toEqual({ class: false, assignment: false, at_risk: false })
    } finally {
      await q(`delete from st_batches where id = $1`, [made.body.id])
    }
  })
})

describe('PATCH /members/:id with no_reminders', () => {
  it('stops reminders on every row of that number in the studio, and lifts them on every row', async () => {
    expect((await admin(`/members/${PRIYA}`, 'PATCH', { no_reminders: true })).status).toBe(200)
    expect(await stamps()).toEqual({ [PRIYA]: 'admin', [PRIYA8]: 'admin', [ROHAN]: null, [SNEHA]: null, [GONE]: null, [STRANGER]: null })
    const members = stMember.array().parse((await admin(`/batches/${B7}/members`)).body)
    const priya = members.find((m) => m.id === PRIYA)!
    expect(priya.no_reminders_by).toBe('admin')
    expect(priya.no_reminders_at).not.toBeNull()
    expect(members.find((m) => m.id === ROHAN)!.no_reminders_at).toBeNull()

    expect((await admin(`/members/${PRIYA8}`, 'PATCH', { no_reminders: false })).status).toBe(200)
    expect(Object.values(await stamps()).every((v) => v === null)).toBe(true)
  })

  it('a removed row of the number is stamped too, so bringing them back does not start reminders again', async () => {
    await q(`update st_members set archived_at = now() where id = $1`, [PRIYA8])
    try {
      await admin(`/members/${PRIYA}`, 'PATCH', { no_reminders: true })
      expect((await stamps())[PRIYA8]).toBe('admin')
    } finally {
      await q(`update st_members set archived_at = null where id = $1`, [PRIYA8])
    }
  })

  it('a student’s own STOP keeps its name when the switch is only set again, and an admin can lift it', async () => {
    await routeWasenderMessages(env, post(`91${PRIYA_PHONE}`, 'STOP'), NUMBER)
    await admin(`/members/${PRIYA}`, 'PATCH', { no_reminders: true })
    expect(await stamps()).toMatchObject({ [PRIYA]: 'student', [PRIYA8]: 'student' })
    await admin(`/members/${PRIYA}`, 'PATCH', { no_reminders: false })
    expect(await stamps()).toMatchObject({ [PRIYA]: null, [PRIYA8]: null })
  })

  it('a save that does not send it leaves it alone; a student with no number is stopped on their own row', async () => {
    await admin(`/members/${ROHAN}`, 'PATCH', { no_reminders: true })
    expect((await admin(`/members/${ROHAN}`, 'PATCH', { paid: true })).status).toBe(200)
    expect((await stamps())[ROHAN]).toBe('admin')
    await q(`update st_members set phone_norm = null where id = $1`, [SNEHA])
    await admin(`/members/${SNEHA}`, 'PATCH', { no_reminders: true })
    expect(await stamps()).toMatchObject({ [SNEHA]: 'admin', [GONE]: null, [PRIYA]: null })
  })

  it('never reaches another studio’s student', async () => {
    expect((await admin(`/members/${STRANGER}`, 'PATCH', { no_reminders: true })).status).toBe(404)
    expect((await admin(`/members/${PRIYA}`, 'PATCH', { no_reminders: true }, 'other')).status).toBe(404)
    expect(Object.values(await stamps()).every((v) => v === null)).toBe(true)
  })
})
