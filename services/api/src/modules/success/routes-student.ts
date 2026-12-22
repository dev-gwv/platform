import { Hono } from 'hono'
import { howPointsWork, validPrintedName } from '@ipc/domain'
import { stLeaders, stSignInRequest, stSignInResponse, stStudentState, type StStudentState } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { fail } from '../../middleware/errors'
import { addressKey, HitStore } from '../../middleware/security'
import { resolveClientIp } from '../../lib/client-ip'
import { withService } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { describeError, log } from '../../lib/log'
import { newRawToken, sha256Hex } from '../../lib/auth-token'
import { loadBatch, studentStateOf } from './shared'
import { leaderInputs, leadersOf, type LeaderInput } from './leaders'
import { relinkUnmatched } from './attendance'
import { tidyName } from './certificates'
import { bearerToken, studentBatch, studentMember } from './student-session'
import { studentWorkRoutes } from './routes-student-work'
import { studentCertificateRoutes } from './routes-student-certificate'

export { studentMember } from './student-session'

/**
 * The student app's API (0324), under /public/success. A student signs in
 * with only their registered mobile number -- the owner's choice, with these
 * limits (docs/decisions/success-tracker.md):
 *
 *   * per address: 40 sign-ins in 15 minutes (index.ts), and 8 numbers that
 *     no batch knows in an hour (here), so nobody can walk the number space;
 *   * per number: 10 sign-ins an hour, whatever the address;
 *   * open sign-in (0327, on by default per batch): a number no batch knows
 *     joins an open batch with a name; per address 10 new joins an hour;
 *   * a join link (0344, `/success?j=<code>`) always means its batch. With a
 *     good code the name step is not counted as an unknown number, and an
 *     address may make 60 new joins an hour (a class on one Wi-Fi);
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
export const JOIN_LIMIT = 10
export const JOIN_LIMIT_BY_LINK = 60

/**
 * Numbers no batch knows that an address has typed in the last hour, each
 * number once (typing the same one again, or going on to its name step, is
 * not a second unknown number). Held in this process only, never written.
 */
const missesFrom = new Map<string, { at: number; n: string }[]>()

export function recentMisses(ip: string, now: number): number {
  const list = (missesFrom.get(ip) ?? []).filter((m) => m.at > now - HOUR)
  if (list.length) missesFrom.set(ip, list)
  else missesFrom.delete(ip)
  return list.length
}

export function recordMiss(ip: string, now: number, digits: string) {
  const list = (missesFrom.get(ip) ?? []).filter((m) => m.at > now - HOUR && m.n !== digits)
  missesFrom.set(ip, [...list, { at: now, n: digits }])
  if (missesFrom.size > 10_000) missesFrom.delete(missesFrom.keys().next().value!)
}

/** The number went on to join: it is counted as a join, not also as an unknown number. */
function forgetMiss(ip: string, digits: string) {
  const list = (missesFrom.get(ip) ?? []).filter((m) => m.n !== digits)
  if (list.length) missesFrom.set(ip, list)
  else missesFrom.delete(ip)
}

/** New members an address has made in the last hour (0327). */
const joinsFrom = new Map<string, number[]>()

/**
 * Take one of the address's joins for this hour, or say no. Checked and taken
 * in one step, before the database is asked to make anyone: twenty joins sent
 * at the same moment used to all see "under ten" and all go through.
 */
export function reserveJoin(ip: string, now: number, limit: number): boolean {
  const list = (joinsFrom.get(ip) ?? []).filter((t) => t > now - HOUR)
  if (list.length >= limit) {
    joinsFrom.set(ip, list)
    return false
  }
  joinsFrom.set(ip, [...list, now])
  if (joinsFrom.size > 10_000) joinsFrom.delete(joinsFrom.keys().next().value!)
  return true
}

/** Give a join back: nobody was made after all (the number was known, the batch closed, the call failed). */
export function releaseJoin(ip: string, at: number) {
  const list = joinsFrom.get(ip) ?? []
  const i = list.indexOf(at)
  if (i < 0) return
  const rest = [...list.slice(0, i), ...list.slice(i + 1)]
  if (rest.length) joinsFrom.set(ip, rest)
  else joinsFrom.delete(ip)
}

/** Test seam: count a join made from an address. */
export function recordJoin(ip: string, now: number) {
  reserveJoin(ip, now, Number.MAX_SAFE_INTEGER)
}

/**
 * Their name as they typed it: invisible and control characters out, spaces
 * tidied; null unless it is 2 to 60 letters (any script), with no digits,
 * links or symbols -- the same test the database makes.
 */
export function joinName(raw: string | null | undefined): string | null {
  const name = tidyName((raw ?? '').normalize('NFC'))
  return validPrintedName(name) ? name : null
}

/** A join link's code as typed or pasted: letters and digits only, upper case; null when it cannot be one. */
export function joinCode(raw: string | null | undefined): string | null {
  const code = (raw ?? '').trim().toUpperCase()
  return /^[A-Z0-9]{4,40}$/.test(code) ? code : null
}

/** Test seam. */
export function resetSignInLimits() {
  signInLimits.perNumber = new HitStore(5000)
  missesFrom.clear()
  joinsFrom.clear()
}

const TOO_MANY = 'Too many tries. Please wait a while and try again, or ask your coach to check your number.'
const NAME_WORDS = 'Type your name: first and last, 2 to 60 letters.'

/** What st_sign_in answers (0344). `unknown`: no batch knew the number; `by_link`: it came with a good join code. */
interface SignInAnswer {
  status: 'ok' | 'pick' | 'name' | 'none' | 'invalid'
  batches?: unknown
  joined?: boolean
  member_id?: string
  batch_id?: string
  batch_name?: string
  program_name?: string
  unknown?: boolean
  by_link?: boolean
}

/** Should this answer count as one of the address's unknown numbers? Not when it came through a batch's own link. */
export const countsAsUnknown = (r: Pick<SignInAnswer, 'status' | 'unknown' | 'by_link'>): boolean =>
  r.status === 'none' || r.status === 'invalid' || (r.unknown === true && r.by_link !== true)

/**
 * Rule 12: the website updates before the API, and phones keep an old page
 * open. A client that does not say it is the new one (`X-Success-Client: 2`)
 * is answered in the words it knows: a live that is on reads as the next one
 * (it keeps its Join link), and "being counted" and "before you joined" read
 * as later -- never as missed.
 */
export function oldWords(state: StStudentState): StStudentState {
  return {
    ...state,
    missions: state.missions.map((m) =>
      m.state === 'live' ? { ...m, state: 'next' as const } : m.state === 'pending' || m.state === 'before' ? { ...m, state: 'later' as const } : m,
    ),
  }
}

/** Does the request come from the new student app? By its header, or `?client=2` where a header cannot be sent. */
export const isNewClient = (header: string | undefined, query: string | undefined): boolean =>
  Number(header?.trim() || query?.trim() || 0) >= 2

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
    if (typed !== null && !name) fail(422, NAME_WORDS)
    const join = joinCode(parsed.data.join)
    if (!signInLimits.perNumber.hit(`n|${digits}`, now, HOUR, NUMBER_LIMIT).allowed) fail(429, TOO_MANY)

    // A name means a new student may be made: one of the address's joins for this hour is set aside
    // before anyone is. At the plain address that is known here and now; with a link's code, once
    // the database has said whether the code is a batch's (60 an hour then, 10 otherwise).
    let reserved = false
    if (name && !join) {
      if (!reserveJoin(ip, now, JOIN_LIMIT)) fail(429, TOO_MANY)
      reserved = true
    }
    const token = newRawToken()
    const hash = await sha256Hex(token)
    const out = await attempt(
      c,
      'success.sign_in',
      () =>
        withService(c.env, async (sql) => {
          if (name && join) {
            const byLink = !!(await sql<{ r: unknown }[]>`select st_join_info(${join}) as r`)[0]?.r
            if (!reserveJoin(ip, now, byLink ? JOIN_LIMIT_BY_LINK : JOIN_LIMIT)) return 'too_many' as const
            reserved = true
          }
          const [row] = await sql<{ r: SignInAnswer | null }[]>`
            select st_sign_in(${digits}, ${parsed.data.batch_id ?? null}, ${hash}, ${name}, ${join}) as r`
          return row?.r ?? null
        }),
      // The database's own "a name is 2 to 60 letters".
      { onCode: (code) => (code === '22023' ? ('bad_name' as const) : undefined) },
    )
    const joined = !!out && typeof out === 'object' && out.status === 'ok' && out.joined === true
    // Only a student who was really made keeps the join that was set aside for them.
    if (reserved && !joined) releaseJoin(ip, now)
    if (out === 'too_many') fail(429, TOO_MANY)
    if (out === 'bad_name') fail(422, NAME_WORDS)
    if (!out) fail(503, 'We could not sign you in just now. Try again in a minute.')
    if (out.status === 'ok') {
      if (joined) {
        // Counted once, as a join -- not also as the unknown number it was a moment ago.
        forgetMiss(ip, digits)
        // Zoom may have seen this number or email at a live already: those rows are theirs now.
        // By phone and email only -- a stranger typing a name Zoom saw must not take over its attendance.
        const batchId = out.batch_id
        if (batchId)
          await withService(c.env, (sql) => relinkUnmatched(sql, batchId, 'contact')).catch((err: unknown) => {
            const d = describeError(err)
            log.warn({ batch: batchId, code: d.code, message: d.message }, 'success: attendance could not be linked after a join')
          })
      }
      return c.json(stSignInResponse.parse({ status: 'ok', token }))
    }
    if (countsAsUnknown(out)) recordMiss(ip, now, digits)
    if (out.status === 'pick') return c.json(stSignInResponse.parse({ status: 'pick', batches: out.batches }))
    if (out.status === 'name') {
      const { batch_id, batch_name, program_name } = out
      return c.json(stSignInResponse.parse({ status: 'name', batch_id, batch_name, program_name }))
    }
    fail(404, 'We could not find this number. Use the number you registered with, or open the join link your coach sent you.')
  })

  .post('/success/sign-out', async (c) => {
    const raw = bearerToken(c)
    if (raw) {
      const hash = await sha256Hex(raw)
      await attempt(c, 'success.sign_out', () => withService(c.env, (sql) => sql`select st_sign_out(${hash})`))
    }
    return c.json({ ok: true })
  })

  .get('/success/me', async (c) => {
    const memberId = await studentMember(c)
    const data = await studentBatch(c, memberId)
    const state = studentStateOf(data, memberId, Date.now())
    if (!state) fail(404, 'We could not find your batch.')
    const modern = isNewClient(c.req.header('X-Success-Client'), c.req.query('client'))
    return c.json(stStudentState.parse(modern ? state : oldWords(state)))
  })

  .get('/success/leaders', async (c) => {
    const memberId = await studentMember(c)
    const scope = c.req.query('scope') === 'all' ? 'all' : 'batch'
    const data = await studentBatch(c, memberId)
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
    // "All time" is worth offering only when the program has run another batch.
    const other = await attempt(c, 'success.leaders_other', () =>
      withService(c.env, (sql) => sql<{ n: number }[]>`
        select count(*)::int as n from st_batches
         where program_id = ${data.batch.program_id} and id <> ${data.batch.id} and status in ('active', 'finished')`),
    )
    return c.json(
      stLeaders.parse({
        ...leadersOf(inputs, scope, data.batch.name, howPointsWork(data.settings, data.assignments.length > 0)),
        has_other: (other?.[0]?.n ?? 0) > 0,
      }),
    )
  })

  .route('/', studentWorkRoutes)
  .route('/', studentCertificateRoutes)
