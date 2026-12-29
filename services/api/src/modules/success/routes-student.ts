import { Hono } from 'hono'
import { howPointsWork, printedName, validPrintedName } from '@ipc/domain'
import { stLeaders, stSignInRequest, stSignInResponse, stStudentState, type StStudentState } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { fail } from '../../middleware/errors'
import { addressKey, HitStore } from '../../middleware/security'
import { resolveClientIp } from '../../lib/client-ip'
import { withService } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { describeError, log } from '../../lib/log'
import { newRawToken, sha256Hex } from '../../lib/auth-token'
import { loadBatch, studentStateOf, type BatchData } from './shared'
import { Together } from './together'
import { leaderInputs, leadersOf, type LeaderInput } from './leaders'
import { relinkUnmatched } from './attendance'
import { afterChange, tidyName } from './certificates'
import { bearerToken, studentBatch, studentMember } from './student-session'
import { studentWorkRoutes } from './routes-student-work'
import { studentCertificateRoutes } from './routes-student-certificate'

export { studentMember } from './student-session'

/**
 * The student app's API (0324), under /public/success. A student signs in
 * with only their registered mobile number -- the owner's choice, with these
 * limits (docs/decisions/success-tracker.md):
 *
 *   * per address: nothing a live class can reach (owner, 29 Dec: "hundreds of
 *     people ... Do not put any ban"). Hundreds sign in at the same minute,
 *     many behind one mobile carrier's address, so the numbers in
 *     `SIGN_IN_CAPS` only stop a script that floods the server;
 *   * per number: 60 sign-ins an hour, whatever the address;
 *   * open sign-in (0327, on by default per batch): a number no batch knows
 *     joins an open batch with a name;
 *   * a join link (0344, `/success?j=<code>`) always means its batch. With a
 *     good code the name step is not counted as an unknown number;
 *   * a student a list brought in without a name is asked for it on the way
 *     in. Their number is a known one: the name step is no unknown number,
 *     and sending the name takes none of the address's joins;
 *   * the answer to an unknown number says nothing about anyone;
 *   * a session is a random token the phone keeps; the server keeps its hash;
 *   * a student sees only their own details. Everyone else is a first name,
 *     a last initial and numbers -- never a phone or an email.
 */

/** The program's other batches, for the all-time board: a class opening it together is one read. */
const otherBatches = new Together<BatchData[]>()

const HOUR = 60 * 60_000
/** Test seam: a fresh store per test. */
export const signInLimits = { perNumber: new HitStore(5000) }
/**
 * What one address (and one number) may do in an hour. Far above any class:
 * the owner's rule is that nobody in a live class is ever turned away. An
 * object, so a test can make them small and see that each still holds.
 */
export const SIGN_IN_CAPS = { perNumber: 60, unknown: 5000, joins: 5000, joinsByLink: 5000 }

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

/** Is this number one of the unknown numbers the address typed in the last hour? */
function isRecentMiss(ip: string, now: number, digits: string): boolean {
  return (missesFrom.get(ip) ?? []).some((m) => m.n === digits && m.at > now - HOUR)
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
 * tidied, and a name typed all in small letters or all in capitals given its
 * capitals (a desktop keyboard does not do that by itself, and "neha rao"
 * would stand on the coach's list for good); null unless it is a name that
 * may be printed (`validPrintedName`: 2 to 60 letters of any script, nothing
 * else). The database keeps its own, looser floor for a caller that is not
 * this route.
 */
export function joinName(raw: string | null | undefined): string | null {
  const name = printedName(tidyName((raw ?? '').normalize('NFC')))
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

/**
 * What st_sign_in answers (0344). `unknown`: no batch knew the number;
 * `by_link`: it came with a good join code. `known` (with 'name'): the number
 * is a student's, on a list that had no name for them; `named` (with 'ok'):
 * the name they sent was saved over that stand-in.
 */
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
  known?: boolean
  named?: boolean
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
    // At the limit an address may type no new number. One already counted is let on: it learns nothing by
    // asking again, and it has to get past here to send its name -- the join is what takes it off the list.
    if (recentMisses(ip, now) >= SIGN_IN_CAPS.unknown && !isRecentMiss(ip, now, digits)) fail(429, TOO_MANY)
    const typed = parsed.data.name?.trim() ? parsed.data.name : null
    const name = typed === null ? null : joinName(typed)
    if (typed !== null && !name) fail(422, NAME_WORDS)
    const join = joinCode(parsed.data.join)
    if (!signInLimits.perNumber.hit(`n|${digits}`, now, HOUR, SIGN_IN_CAPS.perNumber).allowed) fail(429, TOO_MANY)

    // A name means a new student may be made: one of the address's joins for this hour is set aside
    // before anyone is. At the plain address that is known here and now; with a link's code, once
    // the database has said whether the code is a batch's.
    // `full`: the address has no join left, so this call may make nobody.
    let reserved = false
    let full = false
    if (name && !join) {
      reserved = reserveJoin(ip, now, SIGN_IN_CAPS.joins)
      full = !reserved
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
            reserved = reserveJoin(ip, now, byLink ? SIGN_IN_CAPS.joinsByLink : SIGN_IN_CAPS.joins)
            full = !reserved
          }
          const ask = async (as: string | null) =>
            (
              await sql<{ r: SignInAnswer | null }[]>`
                select st_sign_in(${digits}, ${parsed.data.batch_id ?? null}, ${hash}, ${as}, ${join}) as r`
            )[0]?.r ?? null
          if (!full) return ask(name)
          // Asked without the name, the database makes nobody. A number that would be joining stops
          // here; a student a list brought in without a name is no join, and goes on to give theirs.
          const first = await ask(null)
          if (first?.status !== 'name') return first
          return first.known === true ? ask(name) : { ...first, refused: true as const }
        }),
      // The database's own "a name is 2 to 60 letters".
      { onCode: (code) => (code === '22023' ? ('bad_name' as const) : undefined) },
    )
    const joined = !!out && typeof out === 'object' && out.status === 'ok' && out.joined === true
    // Only a student who was really made keeps the join that was set aside for them.
    if (reserved && !joined) releaseJoin(ip, now)
    if (out === 'bad_name') fail(422, NAME_WORDS)
    if (!out) fail(503, 'We could not sign you in just now. Try again in a minute.')
    if ('refused' in out) {
      // Still one of the address's unknown numbers, however it was asked.
      if (countsAsUnknown(out)) recordMiss(ip, now, digits)
      fail(429, TOO_MANY)
    }
    if (out.status === 'ok') {
      const batchId = out.batch_id
      if (out.named === true && batchId) {
        // Their own name over the list's stand-in: Zoom may have seen it at a class already. Looked at
        // again by name too, as when the coach types a student's name -- the number was on the list.
        // A certificate the rule held back for want of a name to print is given by `afterChange`, under it.
        await withService(c.env, (sql) => relinkUnmatched(sql, batchId, 'all')).catch((err: unknown) => {
          const d = describeError(err)
          log.warn({ batch: batchId, code: d.code, message: d.message }, 'success: attendance could not be linked after a name')
        })
        await afterChange(c.env, batchId)
      }
      if (joined) {
        // Counted once, as a join -- not also as the unknown number it was a moment ago.
        forgetMiss(ip, digits)
        // Zoom may have seen this number or email at a live already: those rows are theirs now.
        // By phone and email only -- a stranger typing a name Zoom saw must not take over its attendance.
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
      return c.json(stSignInResponse.parse({ status: 'name', batch_id, batch_name, program_name, known: out.known === true }))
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
        otherBatches.run(data.batch.id, () => withService(c.env, async (sql) => {
          const ids = await sql<{ id: string }[]>`
            select id from st_batches
             where program_id = ${data.batch.program_id} and id <> ${data.batch.id} and status in ('active', 'finished')
             order by starts_on desc nulls last limit 20`
          const all: BatchData[] = []
          for (const b of ids) {
            const d = await loadBatch(sql, b.id)
            if (d) all.push(d)
          }
          return all
        })),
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
