import { randomUUID } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite, type Transaction } from '@electric-sql/pglite'
import { Hono, type Context, type Next } from 'hono'
import type { TransactionSql } from 'postgres'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { resolveAccess, type AccessInput } from '@ipc/permissions'
import type { AppEnv, AuthContext } from '../../context'
import type * as DbModule from '../../lib/db'
import { errorHandler } from '../../middleware/errors'
import { requestId } from '../../middleware/request-id'

/**
 * POST /crm/leads/:id/after-call (CRM step 2), run as written against every
 * migration in PGlite as the signed-in person with row security on. Only the
 * auth middleware, the audit write and the postgres.js driver are stand-ins:
 * the driver's `sql` tag runs each statement on one PGlite transaction, so
 * the route's many statements commit or roll back together, as they do live.
 */
const migDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..', 'supabase', 'migrations')

const OWNER = 'a2300000-0000-4000-8000-000000000001'
const RAVI = 'a2300000-0000-4000-8000-000000000002' // a caller: CRM, his own leads, no money
const NITIN = 'a2300000-0000-4000-8000-000000000003' // another caller
const OTHER = 'a2300000-0000-4000-8000-000000000004'
const STUDIO = 'a2300000-0000-4000-8000-0000000000aa'
const ELSEWHERE = 'a2300000-0000-4000-8000-0000000000bb'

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
    withService: vi.fn(async () => {
      throw new Error('the after-call sheet runs as the person, never as the service')
    }),
  }
})
vi.mock('../../lib/audit', () => ({ audit: vi.fn(async () => undefined) }))

const PEOPLE: Record<string, { userId: string; companyId: string; input: AccessInput }> = {
  owner: { userId: OWNER, companyId: STUDIO, input: { role: 'super_admin', isOwner: true } },
  ravi: { userId: RAVI, companyId: STUDIO, input: { role: 'employee', isOwner: false, profileKey: 'crm_executive' } },
  nitin: { userId: NITIN, companyId: STUDIO, input: { role: 'employee', isOwner: false, profileKey: 'crm_executive' } },
  other: { userId: OTHER, companyId: ELSEWHERE, input: { role: 'super_admin', isOwner: true } },
}

vi.mock('../../middleware/auth', () => ({
  requireAuth: async (c: Context<AppEnv>, next: Next) => {
    const who = PEOPLE[c.req.header('x-test-person') ?? '']!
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
const { crmAfterCallRoutes } = await import('./routes-after-call')

const app = new Hono<AppEnv>()
app.use('*', requestId)
app.use('*', requireAuth)
app.route('/crm', crmAfterCallRoutes)
app.onError(errorHandler)
const env = { ENVIRONMENT: 'test' } as AppEnv['Bindings']

type Lead = { id: string; status: string; stage_name: string | null; lost_reason: string | null; follow_up_at: string | null; tags: { name: string }[]; converted_project_id: string | null }
type Reply = { status: number; body: { lead: Lead; activity_id: string; project_id: string | null; replay: boolean; error?: string; message?: string } }

async function save(who: keyof typeof PEOPLE, leadId: string, body: Record<string, unknown>): Promise<Reply> {
  const res = await app.request(
    `/crm/leads/${leadId}/after-call`,
    { method: 'POST', headers: { 'x-test-person': who, 'content-type': 'application/json' }, body: JSON.stringify({ id: randomUUID(), ...body }) },
    env,
  )
  return { status: res.status, body: (await res.json()) as Reply['body'] }
}

const q = async <T>(text: string, params: unknown[] = []) => (await box.db!.query<T>(text, params)).rows
const iso = (v: string) => {
  let s = v.replace(' ', 'T')
  const m = s.match(/([+-]\d{2})(\d{2})?$/)
  if (m && m.index !== undefined) s = s.slice(0, m.index) + m[1] + ':' + (m[2] ?? '00')
  return s
}

let n = 0
/** A fresh open lead in the first stage, given to `to`. */
async function lead(to: string | null = RAVI, extra = ''): Promise<string> {
  n += 1
  const [r] = await q<{ id: string }>(
    `insert into crm_leads (company_id, name, phone, source, assigned_to, deal_value ${extra ? ', city' : ''})
     values ($1, $2, $3, 'manual', $4, 250000 ${extra ? `, '${extra}'` : ''}) returning id`,
    [STUDIO, `Couple ${n}`, `98111${String(n).padStart(5, '0')}`, to],
  )
  return r!.id
}
const later = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()

beforeAll(async () => {
  const db = new PGlite({
    parsers: { 1082: (v: string) => v, 1184: iso, 1114: iso, 1700: (v: string) => Number(v), 20: (v: string) => Number(v) },
  })
  await db.exec(`create schema if not exists auth;`)
  await db.exec(`create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null, encrypted_password text);`)
  await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`)
  for (const r of ['authenticated', 'anon', 'service_role', 'authenticator']) await db.exec(`create role ${r};`)
  await db.exec(`grant usage on schema public to anon, authenticated, service_role;`)
  await db.exec(`alter default privileges in schema public grant select, insert, update, delete on tables to authenticated, service_role;`)
  await db.exec(`alter default privileges in schema public grant usage, select on sequences to authenticated, service_role;`)
  await db.exec(`alter default privileges in schema public grant execute on functions to authenticated, service_role;`)
  for (const f of readdirSync(migDir).filter((x) => x.endsWith('.sql') && !x.startsWith('0000_')).sort()) {
    await db.exec(readFileSync(join(migDir, f), 'utf8'))
  }
  await db.exec(`grant usage on schema auth to authenticated; grant execute on all functions in schema auth to authenticated;`)
  await db.exec(`
    insert into auth.users (id, email) values
      ('${OWNER}', 'asha@studio.test'), ('${RAVI}', 'ravi@studio.test'), ('${NITIN}', 'nitin@studio.test'), ('${OTHER}', 'x@other.test');
    insert into companies (id, name, owner_user_id) values
      ('${STUDIO}', 'Asha Studio', '${OWNER}'), ('${ELSEWHERE}', 'Other Studio', '${OTHER}');
    insert into users (user_id, company_id, role, name, email, status) values
      ('${OWNER}', '${STUDIO}', 'super_admin', 'Asha', 'asha@studio.test', 'active'),
      ('${RAVI}', '${STUDIO}', 'employee', 'Ravi', 'ravi@studio.test', 'active'),
      ('${NITIN}', '${STUDIO}', 'employee', 'Nitin', 'nitin@studio.test', 'active'),
      ('${OTHER}', '${ELSEWHERE}', 'super_admin', 'Other', 'x@other.test', 'active');
  `)
  box.db = db
}, 240_000)

describe('POST /crm/leads/:id/after-call', () => {
  it('Interested moves a new lead to Contacted, keeps the note on the same call row, and puts the labels on', async () => {
    const id = await lead()
    const [tag] = await q<{ id: string }>(`insert into crm_tags (company_id, name, color) values ($1, 'Wants drone', 'violet') returning id`, [STUDIO])
    const r = await save('ravi', id, { outcome: 'interested', duration_s: 372, note: 'Confirmed both days.', tag_ids: [tag!.id], next_at: later(3) })
    expect(r.status).toBe(201)
    expect(r.body.lead.stage_name).toBe('Contacted')
    expect(r.body.lead.tags.map((t) => t.name)).toEqual(['Wants drone'])
    const [call] = await q<{ body: string; outcome: string; duration_s: number; type: string; meta: { after_call: string } }>(
      `select body, outcome, duration_s, type, meta from crm_activities where id = $1`,
      [r.body.activity_id],
    )
    expect(call).toMatchObject({ type: 'call', body: 'Confirmed both days.', outcome: 'answered', duration_s: 372, meta: { after_call: 'interested' } })
    // The note is the call's body, never a second row.
    const notes = await q(`select 1 from crm_activities where lead_id = $1 and type = 'note'`, [id])
    expect(notes).toHaveLength(0)
    // One follow-up task, on the day picked.
    const tasks = await q<{ due_at: string }>(`select due_at from crm_activities where lead_id = $1 and type = 'task' and done_at is null`, [id])
    expect(tasks).toHaveLength(1)
  })

  it('never moves a lead backwards', async () => {
    const id = await lead()
    await q(
      `update crm_leads set stage_id = (select s.id from crm_pipeline_stages s join crm_pipelines p on p.id = s.pipeline_id
         where p.company_id = $1 and p.is_default and s.key = 'proposal_sent') where id = $2`,
      [STUDIO, id],
    )
    const r = await save('ravi', id, { outcome: 'interested' })
    expect(r.body.lead.stage_name).toBe('Proposal sent')
  })

  it('Send quote moves to the quote stage', async () => {
    const r = await save('ravi', await lead(), { outcome: 'send_quote', next_at: later(1) })
    expect(r.status).toBe(201)
    expect(r.body.lead.status).toBe('proposal_sent')
  })

  it('Booked makes the client and the project, and the advance is a paid payment on it', async () => {
    const id = await lead(RAVI, 'Jaipur')
    await q(`insert into crm_lead_functions (company_id, lead_id, event_type, event_date) values ($1, $2, 'Haldi', '2027-02-20'), ($1, $2, 'Wedding', '2027-02-21')`, [STUDIO, id])
    const r = await save('owner', id, { outcome: 'booked', advance: 100000, next_at: null })
    expect(r.status).toBe(201)
    expect(r.body.lead.status).toBe('converted')
    expect(r.body.project_id).toBeTruthy()
    expect(r.body.lead.converted_project_id).toBe(r.body.project_id)
    const [project] = await q<{ package_cost: number; city: string | null }>(
      `select p.package_cost, c.city from projects p join clients c on c.id = p.client_id where p.id = $1`,
      [r.body.project_id],
    )
    expect(project).toEqual({ package_cost: 250000, city: 'Jaipur' })
    const shoots = await q<{ name: string }>(`select name from shoots where project_id = $1 order by shoot_date`, [r.body.project_id])
    expect(shoots.map((s) => s.name)).toEqual(['Haldi', 'Wedding'])
    const pays = await q<{ amount: number; status: string; client_id: string | null }>(
      `select amount, status, client_id from received_payments where project_id = $1`,
      [r.body.project_id],
    )
    expect(pays).toHaveLength(1)
    expect(pays[0]).toMatchObject({ amount: 100000, status: 'paid' })
    expect(pays[0]!.client_id).toBeTruthy()
    // Booking it again is refused, and nothing is booked twice.
    const again = await save('owner', id, { outcome: 'booked' })
    expect(again.status).toBe(409)
  })

  it('Booked with no advance records no money; a caller without money access cannot enter one', async () => {
    const id = await lead()
    const r = await save('ravi', id, { outcome: 'booked' })
    expect(r.status).toBe(201)
    expect(await q(`select 1 from received_payments where project_id = $1`, [r.body.project_id])).toHaveLength(0)
    const other = await lead()
    const refused = await save('ravi', other, { outcome: 'booked', advance: 5000 })
    expect(refused.status).toBe(403)
    const [still] = await q<{ status: string }>(`select status from crm_leads where id = $1`, [other])
    expect(still!.status).toBe('new')
  })

  it('Call back needs a time; it is set as the next step and named "Call back"', async () => {
    const id = await lead()
    expect((await save('ravi', id, { outcome: 'call_back' })).status).toBe(422)
    const at = later(0.2)
    const r = await save('ravi', id, { outcome: 'call_back', next_at: at })
    expect(r.status).toBe(201)
    expect(Date.parse(r.body.lead.follow_up_at!)).toBe(Date.parse(at))
    const [task] = await q<{ subject: string }>(`select subject from crm_activities where lead_id = $1 and type = 'task' and done_at is null`, [id])
    expect(task!.subject).toBe('Call back')
  })

  it('Not now needs a date, leaves the stage alone, and brings the lead back as "Call again" on that day', async () => {
    const id = await lead()
    expect((await save('ravi', id, { outcome: 'not_now' })).status).toBe(422)
    const at = later(7)
    const r = await save('ravi', id, { outcome: 'not_now', next_at: at })
    expect(r.status).toBe(201)
    expect(r.body.lead.stage_name).toBe('New')
    const tasks = await q<{ subject: string; due_at: string }>(`select subject, due_at from crm_activities where lead_id = $1 and type = 'task' and done_at is null`, [id])
    expect(tasks).toHaveLength(1)
    expect(tasks[0]!.subject).toBe('Call again')
    expect(Date.parse(tasks[0]!.due_at)).toBe(Date.parse(at))
  })

  it('Not interested needs a reason and moves to Lost with it', async () => {
    const id = await lead()
    expect((await save('ravi', id, { outcome: 'not_interested' })).status).toBe(422)
    expect((await save('ravi', id, { outcome: 'not_interested', lost_reason: 'x' })).status).toBe(422)
    const r = await save('ravi', id, { outcome: 'not_interested', lost_reason: 'Budget', next_at: null })
    expect(r.status).toBe(201)
    expect(r.body.lead).toMatchObject({ status: 'lost', lost_reason: 'Budget' })
  })

  it('No answer counts a try and leaves the stage; Wrong number marks the number unreachable', async () => {
    const id = await lead()
    const r = await save('ravi', id, { outcome: 'no_answer', next_at: later(0.05) })
    expect(r.body.lead.stage_name).toBe('New')
    const [l] = await q<{ call_attempts: number; contacted_status: string }>(`select call_attempts, contacted_status from crm_leads where id = $1`, [id])
    expect(l!.call_attempts).toBe(1)
    const wrong = await lead()
    const w = await save('ravi', wrong, { outcome: 'wrong_number', next_at: null })
    expect(w.body.lead.stage_name).toBe('New')
    const [u] = await q<{ contacted_status: string }>(`select contacted_status from crm_leads where id = $1`, [wrong])
    expect(u!.contacted_status).toBe('unreachable')
  })

  it('is safe to press twice: the same id saves once', async () => {
    const id = await lead()
    const body = { id: randomUUID(), outcome: 'no_answer' }
    const send = () =>
      app.request(`/crm/leads/${id}/after-call`, { method: 'POST', headers: { 'x-test-person': 'ravi', 'content-type': 'application/json' }, body: JSON.stringify(body) }, env)
    const [a, b] = await Promise.all([send(), send()])
    expect([a.status, b.status].sort()).toEqual([200, 201])
    const calls = await q(`select 1 from crm_activities where lead_id = $1 and type = 'call'`, [id])
    expect(calls).toHaveLength(1)
    const [l] = await q<{ call_attempts: number }>(`select call_attempts from crm_leads where id = $1`, [id])
    expect(l!.call_attempts).toBe(1)
    // A booking pressed twice books once.
    const book = await lead()
    const bBody = { id: randomUUID(), outcome: 'booked' }
    const bSend = () =>
      app.request(`/crm/leads/${book}/after-call`, { method: 'POST', headers: { 'x-test-person': 'owner', 'content-type': 'application/json' }, body: JSON.stringify(bBody) }, env)
    const first = await bSend()
    const second = await bSend()
    expect([first.status, second.status]).toEqual([201, 200])
    expect(await q(`select 1 from projects p join crm_leads l on l.converted_project_id = p.id where l.id = $1`, [book])).toHaveLength(1)
  })

  it('keeps a caller to the leads given to them; the owner works any lead in the studio', async () => {
    const nitins = await lead(NITIN)
    const r = await save('ravi', nitins, { outcome: 'interested' })
    expect(r.status).toBe(403)
    expect(await q(`select 1 from crm_activities where lead_id = $1`, [nitins])).toHaveLength(0)
    const nobodys = await lead(null)
    expect((await save('ravi', nobodys, { outcome: 'interested' })).status).toBe(403)
    expect((await save('owner', nitins, { outcome: 'interested' })).status).toBe(201)
  })

  it('never reaches another studio’s lead', async () => {
    const id = await lead()
    const r = await save('other', id, { outcome: 'interested' })
    expect(r.status).toBe(404)
    expect(await q(`select 1 from crm_activities where lead_id = $1`, [id])).toHaveLength(0)
  })

  it('rolls everything back when one part is refused', async () => {
    const id = await lead()
    await q(`update crm_leads set phone = null where id = $1`, [id])
    const r = await save('owner', id, { outcome: 'booked', note: 'should not stay' })
    expect(r.status).toBe(422)
    expect(await q(`select 1 from crm_activities where lead_id = $1 and type = 'call'`, [id])).toHaveLength(0)
  })
})
