import { createHash, randomBytes } from 'node:crypto'
import type { Env } from '../context'
import { withService } from './db'
import { describeError, log } from './log'

/**
 * Sign-in pieces the store apps need (0329): Sign in with Apple, a one-time
 * link that opens the website signed in, and Delete my account.
 */

// ── Sign in with Apple ────────────────────────────────────────────────────

interface AppleKey { kid: string; kty: string; n: string; e: string; alg?: string }
let appleKeys: { at: number; keys: AppleKey[] } | null = null

async function appleKeySet(force = false): Promise<AppleKey[]> {
  if (!force && appleKeys && appleKeys.at > Date.now() - 3_600_000) return appleKeys.keys
  const res = await fetch('https://appleid.apple.com/auth/keys', { signal: AbortSignal.timeout(10_000) })
  if (!res.ok) throw new Error(`apple keys ${res.status}`)
  const keys = ((await res.json()) as { keys?: AppleKey[] }).keys ?? []
  appleKeys = { at: Date.now(), keys }
  return keys
}

const fromB64url = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')

export interface AppleClaims {
  email: string
  emailVerified: boolean
  /** Apple's hidden relay address (the person chose "Hide my email"). */
  privateRelay: boolean
}

/**
 * Check an Apple identity token: its signature against Apple's published
 * keys, Apple as issuer, one of our app ids as audience, not expired, and an
 * email in it. Null when any of that fails.
 */
export async function verifyAppleToken(token: string, audiences: string[], now = Date.now()): Promise<AppleClaims | null> {
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    const header = JSON.parse(fromB64url(parts[0]!).toString('utf8')) as { kid?: string; alg?: string }
    const claims = JSON.parse(fromB64url(parts[1]!).toString('utf8')) as Record<string, unknown>
    if (header.alg !== 'RS256' || !header.kid) return null
    let jwk = (await appleKeySet()).find((k) => k.kid === header.kid)
    // Apple rotates its keys: a kid we have not seen is read again once.
    if (!jwk) jwk = (await appleKeySet(true)).find((k) => k.kid === header.kid)
    if (!jwk) return null
    const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'])
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, fromB64url(parts[2]!), new TextEncoder().encode(`${parts[0]}.${parts[1]}`))
    if (!ok) return null
    return appleClaimsOk(claims, audiences, now)
  } catch (err) {
    log.warn({ err: describeError(err) }, 'apple sign-in: token could not be checked')
    return null
  }
}

/** The claims part of the check, kept apart so it can be tested without Apple's keys. */
export function appleClaimsOk(claims: Record<string, unknown>, audiences: string[], now = Date.now()): AppleClaims | null {
  if (claims.iss !== 'https://appleid.apple.com') return null
  const aud = typeof claims.aud === 'string' ? claims.aud : ''
  if (!aud || !audiences.includes(aud)) return null
  if (typeof claims.exp !== 'number' || claims.exp * 1000 < now) return null
  const email = typeof claims.email === 'string' ? claims.email.toLowerCase().trim() : ''
  if (!email) return null
  const verified = claims.email_verified === true || claims.email_verified === 'true'
  const relay = claims.is_private_email === true || claims.is_private_email === 'true' || email.endsWith('@privaterelay.appleid.com')
  return { email, emailVerified: verified, privateRelay: relay }
}

// ── opening the website signed in ─────────────────────────────────────────

export const HANDOFF_TTL_MS = 2 * 60_000
const hash = (code: string) => createHash('sha256').update(code).digest('hex')

/** Only a path on our own site: never another host, never "//evil.com". */
export function safeNext(next: string | null | undefined): string {
  const n = (next ?? '').trim()
  return /^\/(?!\/)[\w\-./?=&%#~+,:@]*$/.test(n) && !n.includes('\\') && n.length <= 300 ? n : '/dashboard'
}

/** A one-time code for this login and studio; the website trades it for a session. */
export async function makeHandoff(env: Env, userId: string, next: string | null): Promise<{ url: string; expiresAt: string }> {
  const code = randomBytes(32).toString('base64url')
  const expires = new Date(Date.now() + HANDOFF_TTL_MS)
  const path = safeNext(next)
  await withService(env, async (sql) => {
    await sql`delete from web_handoff_codes where expires_at < now() - interval '1 day'`
    await sql`insert into web_handoff_codes (code_hash, user_uid, next_path, expires_at) values (${hash(code)}, ${userId}, ${path}, ${expires})`
  })
  const site = (env.APP_URL ?? 'https://studioautopilot.in').replace(/\/+$/, '')
  return { url: `${site}/handoff#code=${code}`, expiresAt: expires.toISOString() }
}

/** The login a code was made for, once, while fresh; null otherwise. */
export async function redeemHandoff(env: Env, code: string): Promise<{ userId: string; next: string } | null> {
  if (!code || code.length > 100) return null
  return withService(env, async (sql) => {
    const [r] = await sql<{ user_uid: string; next_path: string }[]>`
      update web_handoff_codes set used_at = now()
       where code_hash = ${hash(code)} and used_at is null and expires_at > now()
      returning user_uid, next_path`
    return r ? { userId: r.user_uid, next: r.next_path } : null
  })
}

// ── Delete my account ─────────────────────────────────────────────────────

/**
 * The request is kept, and the login stops working now: no password, every
 * session ended, switched off in every studio. The data is removed by the
 * platform team within 30 days (the Data Deletion page).
 */
export async function requestAccountDeletion(
  env: Env,
  who: { userId: string; companyId: string; email: string; isOwner: boolean },
  reason: string | null,
  source: 'app' | 'web',
): Promise<{ id: string; studio: string | null }> {
  return withService(env, async (sql) => {
    const [c] = await sql<{ name: string | null }[]>`select coalesce(display_name, name) as name from companies where id = ${who.companyId}`
    const [row] = await sql<{ id: string }[]>`
      insert into account_deletion_requests (user_uid, email, company_id, studio_name, is_owner, reason, source)
      values (${who.userId}, ${who.email || null}, ${who.companyId}, ${c?.name ?? null}, ${who.isOwner}, ${reason}, ${source})
      returning id`
    const identity = (await sql<{ id: string }[]>`select auth_identity_of(${who.userId}) as id`)[0]?.id ?? who.userId
    await sql`
      update auth.users set encrypted_password = null, password_changed_at = now(), password_version = password_version + 1
       where id = ${identity} or identity_id = ${identity}`
    const logins = await sql<{ id: string }[]>`select id from auth.users where id = ${identity} or identity_id = ${identity}`
    for (const l of logins) await sql`select revoke_all_sessions(${l.id})`
    await sql`update users set status = 'inactive' where user_id = any(${logins.map((l) => l.id)}::uuid[])`
    await sql`delete from device_tokens where user_uid = any(${logins.map((l) => l.id)}::uuid[])`
    return { id: row!.id, studio: c?.name ?? null }
  })
}

/** The support group's line about it. Fixed words, no AI. */
export function deletionPost(r: { email: string; studio: string | null; isOwner: boolean; reason: string | null }, link: string): string {
  return [
    '🗑️ Account deletion requested',
    `${r.email || 'A login'}${r.studio ? ` · ${r.studio}` : ''}${r.isOwner ? ' (owner: the studio\'s data too)' : ''}`,
    r.reason ? `Why: ${r.reason.replace(/\s+/g, ' ').slice(0, 200)}` : null,
    'Their login is already off. Remove the data within 30 days.',
    link,
  ]
    .filter(Boolean)
    .join('\n')
}
