import { Hono, type Context } from 'hono'
import { howPointsWork } from '@ipc/domain'
import { stLeaders, stSignInRequest, stSignInResponse, stStudentState } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { fail } from '../../middleware/errors'
import { addressKey, HitStore } from '../../middleware/security'
import { resolveClientIp } from '../../lib/client-ip'
import { withService } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { newRawToken, sha256Hex } from '../../lib/auth-token'
import { loadBatch, studentStateOf } from './shared'
import { leaderInputs, leadersOf, type LeaderInput } from './leaders'
import { studentWorkRoutes } from './routes-student-work'

/**
 * The student app's API (0324), under /public/success. A student signs in
 * with only their registered mobile number -- the owner's choice, with these
 * limits (docs/decisions/success-tracker.md):
 *
 *   * per address: 20 sign-ins in 15 minutes (index.ts), and 8 numbers that
 *     no batch knows in an hour (here), so nobody can walk the number space;
 *   * per number: 10 sign-ins an hour, whatever the address;
 *   * open sign-in (0327, on by default per batch): a number no batch knows
 *     joins an open batch with a name; per address 10 new joins an hour;
 *   * the answer to an unknown number says nothing about anyone;
 *   * a session is a random token the phone keeps; the server keeps its hash;
 *   * a student sees only their own details. Everyone else is a first name,
 *     a last initial and numbers -- never a phone or an email.
 */

const HOUR = 60 * 60_000
/** Test seam: a fresh store per test. */
export const signInLimits = { perNumber: new HitStore(5000) }
const NUMBER_LIMIT = 10
const MISS_LIMIT = 8
const JOIN_LIMIT = 10
/** Misses seen from an address in the last hour, without counting a new one. */
const missesFrom = new Map<string, number[]>()

function recentMisses(ip: string, now: number): number {
  const list = (missesFrom.get(ip) ?? []).filter((t) => t > now - HOUR)
  if (list.length) missesFrom.set(ip, list)
  else missesFrom.delete(ip)
  return list.length
}

function recordMiss(ip: string, now: number) {
  missesFrom.set(ip, [...(missesFrom.get(ip) ?? []).filter((t) => t > now - HOUR), now])
  if (missesFrom.size > 10_000) missesFrom.delete(missesFrom.keys().next().value!)
}

/** New members an address has made in the last hour (0327), without counting a new one. */
const joinsFrom = new Map<string, number[]>()

function recentJoins(ip: string, now: number): number {
  const list = (joinsFrom.get(ip) ?? []).filter((t) => t > now - HOUR)
  if (list.length) joinsFrom.set(ip, list)
  else joinsFrom.delete(ip)
  return list.length
}

export function recordJoin(ip: string, now: number) {
  joinsFrom.set(ip, [...(joinsFrom.get(ip) ?? []).filter((t) => t > now - HOUR), now])
  if (joinsFrom.size > 10_000) joinsFrom.delete(joinsFrom.keys().next().value!)
}

/** Their name as they typed it, spaces tidied; null when it is not 2-60 letters. */
export function joinName(raw: string | null | undefined): string | null {
  const name = (raw ?? '').replace(/\s+/g, ' ').trim()
  return name.length >= 2 && name.length <= 60 ? name : null
}

/** Test seam. */
export function resetSignInLimits() {
  signInLimits.perNumber = new HitStore(5000)
  missesFrom.clear()
  joinsFrom.clear()
}

const TOO_MANY = 'Too many tries. Please wait a while and try again, or ask your coach to check your number.'

/** The signed-in student's member id, from `Authorization: Bearer <token>`. */
export async function studentMember(c: Context<AppEnv>): Promise<string> {
  const raw = /^Bearer\s+(\S{20,200})$/i.exec(c.req.header('Authorization') ?? '')?.[1]
  if (!raw) fail(401, 'Please sign in with your phone number.')
  const hash = await sha256Hex(raw)
  const id = await attempt(c, 'success.session', () =>
    withService(c.env, async (sql) => (await sql<{ id: string | null }[]>`select st_session_member(${hash}) as id`)[0]?.id ?? null),
  )
  if (!id) fail(401, 'Please sign in again with your phone number.')
  return id
}

async function batchOf(c: Context<AppEnv>, memberId: string) {
  const data = await attempt(c, 'success.student_batch', () =>
    withService(c.env, async (sql) => {
      const [row] = await sql<{ batch_id: string }[]>`select batch_id from st_members where id = ${memberId}`
      return row ? loadBatch(sql, row.batch_id) : null
    }),
  )
  if (!data) fail(404, 'We could not find your batch.')
  return data
}

export const studentRouter = new Hono<AppEnv>()
  .post('/success/sign-in', async (c) => {
    const parsed = stSignInRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, 'Enter your 10-digit mobile number.')
    const digits = parsed.data.phone.replace(/\D/g, '').slice(-10)
    if (!/^[6-9]\d{9}$/.test(digits)) fail(422, 'Enter your 10-digit mobile number.')
    const now = Date.now()
    const ip = addressKey(resolveClientIp(c.req.raw.headers, c.env.CLIENT_IP_HEADER))
    if (recentMisses(ip, now) >= MISS_LIMIT) fail(429, TOO_MANY)
    const typed = parsed.data.name?.trim() ? parsed.data.name : null
    const name = typed === null ? null : joinName(typed)
    if (typed !== null && !name) fail(422, 'Type your name: first and last, 2 to 60 letters.')
    if (name && recentJoins(ip, now) >= JOIN_LIMIT) fail(429, TOO_MANY)
    if (!signInLimits.perNumber.hit(`n|${digits}`, now, HOUR, NUMBER_LIMIT).allowed) fail(429, TOO_MANY)

    const token = newRawToken()
    const hash = await sha256Hex(token)
    type Out = { status: string; batches?: unknown; joined?: boolean; batch_id?: string; batch_name?: string; program_name?: string }
    const out = await attempt(c, 'success.sign_in', () =>
      withService(c.env, async (sql) =>
        (await sql<{ r: Out }[]>`select st_sign_in(${digits}, ${parsed.data.batch_id ?? null}, ${hash}, ${name}) as r`)[0]?.r ?? null,
      ),
    )
    if (!out) fail(503, 'We could not sign you in just now. Try again in a minute.')
    if (out.status === 'ok') {
      if (out.joined) recordJoin(ip, now)
      return c.json(stSignInResponse.parse({ status: 'ok', token }))
    }
    if (out.status === 'pick') return c.json(stSignInResponse.parse({ status: 'pick', batches: out.batches }))
    if (out.status === 'name') {
      const { batch_id, batch_name, program_name } = out
      return c.json(stSignInResponse.parse({ status: 'name', batch_id, batch_name, program_name }))
    }
    recordMiss(ip, now)
    fail(404, 'We could not find this number in a running batch. Use the number you registered with, or ask your coach.')
  })

  .post('/success/sign-out', async (c) => {
    const raw = /^Bearer\s+(\S{20,200})$/i.exec(c.req.header('Authorization') ?? '')?.[1]
    if (raw) {
      const hash = await sha256Hex(raw)
      await attempt(c, 'success.sign_out', () => withService(c.env, (sql) => sql`select st_sign_out(${hash})`))
    }
    return c.json({ ok: true })
  })

  .get('/success/me', async (c) => {
    const memberId = await studentMember(c)
    const data = await batchOf(c, memberId)
    const state = studentStateOf(data, memberId, Date.now())
    if (!state) fail(404, 'We could not find your batch.')
    return c.json(stStudentState.parse(state))
  })

  .get('/success/leaders', async (c) => {
    const memberId = await studentMember(c)
    const scope = c.req.query('scope') === 'all' ? 'all' : 'batch'
    const data = await batchOf(c, memberId)
    const now = Date.now()
    let inputs: LeaderInput[] = leaderInputs(data, memberId, now)
    if (scope === 'all') {
      // Every batch of the same program this studio has run, the student's
      // own included; one person across batches is one row (by number).
      const others = await attempt(c, 'success.leaders_all', () =>
        withService(c.env, async (sql) => {
          const ids = await sql<{ id: string }[]>`
            select id from st_batches
             where program_id = ${data.batch.program_id} and id <> ${data.batch.id} and status in ('active', 'finished')
             order by starts_on desc nulls last limit 20`
          const all = []
          for (const b of ids) {
            const d = await loadBatch(sql, b.id)
            if (d) all.push(d)
          }
          return all
        }),
      )
      const me = data.members.find((m) => m.id === memberId)?.phone_norm ?? null
      for (const d of others ?? []) {
        inputs = inputs.concat(leaderInputs(d, null, now).map((i) => ({ ...i, you: !!me && i.key === me })))
      }
    }
    return c.json(stLeaders.parse(leadersOf(inputs, scope, data.batch.name, howPointsWork(data.settings, data.assignments.length > 0))))
  })

  .route('/', studentWorkRoutes)
