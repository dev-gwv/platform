import { randomBytes } from 'node:crypto'
import type { StudioApiKey } from '@ipc/contracts'
import type { Context } from 'hono'
import type { AppEnv, AuthContext, Env } from '../../context'
import { issueToken, sha256Hex } from '../../lib/auth-token'
import { withService } from '../../lib/db'
import { studioWork, seesMoney } from '../../lib/scope'
import { authContextFor } from '../../middleware/auth'
import { fail } from '../../middleware/errors'
import { callerFor, type Caller } from './caller'

/**
 * Studio AutoPilot API keys: what a studio puts into ChatGPT or Claude so that
 * its own AI can look at its studio.
 *
 * A key is the person who made it: the same rights, checked again on every
 * call, and it stops the day they leave or lose their access. Only its SHA-256
 * is kept.
 */
export const KEY_RE = /^sap_[A-Za-z0-9_-]{43}$/
export const MAX_KEYS = 10
export const newKey = (): string => `sap_${randomBytes(32).toString('base64url')}`

const COLS = `k.id, k.name, k.key_hint, k.can_act, u.name as made_by, k.uses, k.last_used_at, k.created_at`

export const listKeys = (env: Env, companyId: string) =>
  withService(env, (sql) => sql<StudioApiKey[]>`
    select ${sql.unsafe(COLS)} from studio_api_keys k join users u on u.user_id = k.user_id
     where k.company_id = ${companyId} and k.revoked_at is null order by k.created_at desc`)

export async function makeKey(env: Env, auth: AuthContext, v: { name: string; can_act: boolean }): Promise<{ row: StudioApiKey; key: string } | 'full'> {
  const key = newKey()
  const hash = await sha256Hex(key)
  return withService(env, async (sql) => {
    await sql`select pg_advisory_xact_lock(hashtextextended(${`api-keys:${auth.companyId}`}, 0))`
    const [n] = await sql<{ n: number }[]>`select count(*)::int as n from studio_api_keys where company_id = ${auth.companyId} and revoked_at is null`
    if (n!.n >= MAX_KEYS) return 'full' as const
    const [row] = await sql<StudioApiKey[]>`
      with k as (
        insert into studio_api_keys (company_id, user_id, name, key_hash, key_hint, can_act)
        values (${auth.companyId}, ${auth.userId}, ${v.name}, ${hash}, ${key.slice(-4)}, ${v.can_act}) returning *)
      select ${sql.unsafe(COLS)} from k join users u on u.user_id = k.user_id`
    return { row: row!, key }
  })
}

export const revokeKey = (env: Env, companyId: string, id: string) =>
  withService(env, async (sql) => (await sql`
    update studio_api_keys set revoked_at = now() where id = ${id} and company_id = ${companyId} and revoked_at is null`).count > 0)

/** 120 calls a minute a key: an AI looking around makes a few dozen. */
const PER_MINUTE = 120
const calls = new Map<string, { at: number; n: number }>()
export function overLimit(id: string, now = Date.now()): boolean {
  const c = calls.get(id)
  if (!c || now - c.at >= 60_000) {
    if (calls.size > 5_000) calls.clear()
    calls.set(id, { at: now, n: 1 })
    return false
  }
  return ++c.n > PER_MINUTE
}

export interface KeyUser {
  keyId: string
  canAct: boolean
  auth: AuthContext
  caller: Caller
}

const BAD = 'This Studio AutoPilot key does not work. Make a new one in Settings → AI.'

export async function userOfKey(c: Context<AppEnv>, key: string): Promise<KeyUser> {
  if (!KEY_RE.test(key)) fail(401, BAD)
  const hash = await sha256Hex(key)
  const row = await withService(c.env, async (sql) => {
    const [k] = await sql<{ id: string; company_id: string; user_id: string; can_act: boolean; pwv: number }[]>`
      select k.id, k.company_id, k.user_id, k.can_act, coalesce(idn.password_version, 0) as pwv
        from studio_api_keys k
        join auth.users au on au.id = k.user_id
        join auth.users idn on idn.id = coalesce(au.identity_id, au.id)
       where k.key_hash = ${hash} and k.revoked_at is null`
    return k
  }).catch(() => fail(503, 'Studio AutoPilot cannot be reached just now. Try again in a minute.'))
  if (!row) fail(401, BAD)
  if (overLimit(row.id)) fail(429, 'Too many calls with this key. Try again in a minute.')
  // Throws for someone who has left or whose sign-in is off.
  const auth = await authContextFor(c, row.user_id, row.pwv)
  if (auth.companyId !== row.company_id) fail(401, BAD)
  if (auth.planGate === 'expired') fail(403, 'The studio\'s Studio AutoPilot plan has ended.')
  c.set('auth', auth)
  if (!studioWork(c)) fail(403, 'The person who made this key no longer runs the studio.')
  void withService(c.env, (sql) => sql`update studio_api_keys set uses = uses + 1, last_used_at = now() where id = ${row.id}`).catch(() => undefined)
  return { keyId: row.id, canAct: row.can_act, auth, caller: callerFor(c.env, await issueToken(c.env, row.user_id, row.pwv), seesMoney(c)) }
}
