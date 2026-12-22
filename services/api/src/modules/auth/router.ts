import { Hono, type Context } from 'hono'
import type { TransactionSql } from 'postgres'
import {
  LEARN_SHAPED_HINTS,
  QUICK_WORDS_MAX,
  quickHintKey,
  quickWordRequest,
  registerRequest,
  registerResult,
  loginRequest,
  verifyEmailRequest,
  resendVerificationRequest,
  forgotPasswordRequest,
  forgotPasswordResult,
  resetPasswordRequest,
  changePasswordRequest,
  refreshRequest,
  logoutRequest,
  acceptInvitationRequest,
  invitationPreview,
  authToken,
  sessionState,
  type SessionState,
  completeSetupRequest,
  switchStudioRequest,
  studioMembership,
  hintKey,
  userHints,
  setHintRequest,
  learnSignals,
  type AuthToken,
  type PlanGate,
} from '@ipc/contracts'
import { serializeAccess, resolveAccess, type AppRole } from '@ipc/permissions'
import type { AppEnv, AuthContext } from '../../context'
import { authContextFor, requireAuth } from '../../middleware/auth'
import { welcomeRoutes } from './routes-welcome'
import { fail } from '../../middleware/errors'
import { withService, withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { audit } from '../../lib/audit'
import { isDevLike } from '../../lib/env'
import { issueToken, hashPassword, verifyPassword, verifyToken, TTL_SECONDS } from '../../lib/auth-token'
import { adoptLegacyPassword } from '../../lib/legacy-login'
import { clearRefreshCookie, cookieMode, readRefreshCookie, setRefreshCookie } from '../../lib/session-cookie'
import { originAllowed } from '../../lib/allowed-origins'
import { sendVerificationEmail, sendPasswordResetEmail } from '../../lib/email'
import { sendWelcomeFor } from '../../lib/onboarding'
import { inviteAcceptPath, NO_PASSWORD_MESSAGE } from '../../lib/invite-safety'
import { deletionPost, makeHandoff, redeemHandoff, requestAccountDeletion, verifyAppleToken } from '../../lib/app-auth'
import { postToGroup } from '../../lib/support-ticket-store'
import { drainSupportCalls } from '../../lib/support-call-store'

/**
 * A throwaway hash to verify against when no account matches, so a miss costs
 * the same argon2 work as a hit. Computed once, on first use.
 */
let decoy: string | null = null
async function decoyHash(): Promise<string> {
  decoy ??= await hashPassword(crypto.randomUUID())
  return decoy
}

/**
 * The version stamped into a freshly minted token (see issueToken). A studio
 * profile shares its login's version (0159), so one password change or
 * "sign out everywhere" strands every studio's tokens at once.
 */
async function passwordVersion(sql: TransactionSql, uid: string): Promise<number> {
  const [r] = await sql<{ password_version: number }[]>`
    select password_version from auth.users where id = auth_identity_of(${uid})`
  return r?.password_version ?? 0
}

/**
 * The one place a session is minted. Every sign-in path (login, verify, reset)
 * returns this pair: a short access token stamped with the caller's current
 * password_version, and a fresh refresh-token family.
 *
 * `uid` is a login; the session is for one of its studios. Which one is
 * `profile` when the caller already knows (a studio switch, accepting an
 * invitation into a particular studio), else the studio they were last in
 * (pick_login_profile). A person on one studio's team gets that studio, as
 * before.
 */
async function signIn(c: Context<AppEnv>, uid: string, profile?: string): Promise<AuthToken> {
  const env = c.env
  const minted = await withService(env, async (sql) => {
    const [p] = await sql<{ id: string | null }[]>`
      select pick_login_profile(${uid}, ${profile ?? null}) as id`
    const target = p?.id
    if (!target) return null
    await sql`select remember_login_profile(${target})`
    const pwv = await passwordVersion(sql, target)
    const [r] = await sql<{ token: string }[]>`select issue_refresh_token(${target}) as token`
    return { target, pwv, refresh: r!.token }
  })
  if (!minted) fail(403, 'You are not a member of that studio.')
  return pair(c, await issueToken(env, minted.target, minted.pwv), minted.refresh)
}

/**
 * Where the caller's studio is in its three-step setup (studio_setup_state,
 * 0191). A failure reads as "done": the worst case is a studio not walked
 * through setup, never an established one sent back to step 1.
 */
/** Whether this login has confirmed its email; a failed read never nags anyone. */
async function emailVerifiedOf(c: Context<AppEnv>, uid: string): Promise<boolean> {
  const v = await attempt(c, 'auth.session.email_verified', () =>
    withService(c.env, async (sql) => {
      const [r] = await sql<{ v: boolean }[]>`
        select au.email_verified as v from auth.users au where au.id = auth_identity_of(${uid})`
      return r?.v ?? true
    }),
  )
  return v ?? true
}

/**
 * A login whose email the owner named a platform admin (0291) becomes one, once
 * the inbox is proven theirs (a confirmation link, or Google). Never fails the
 * sign-in it rides on.
 */
async function claimPlatformAdmin(c: Context<AppEnv>, uid: string): Promise<void> {
  await withService(c.env, (sql) => sql`select claim_platform_admin(${uid})`).catch(() => undefined)
}

/**
 * The person has just shown the inbox is theirs (the confirmation link, a
 * password reset, or Google). email_verified alone never meant that: a
 * studio sets it on any team login it makes (0294).
 */
async function markInboxProven(c: Context<AppEnv>, uid: string): Promise<void> {
  await withService(c.env, (sql) => sql`
    update auth.users set email_proven_at = coalesce(email_proven_at, now())
     where id = auth_identity_of(${uid})`).catch(() => undefined)
}

async function setupStateOf(c: Context<AppEnv>, uid: string) {
  const row = await attempt(c, 'auth.session.setup', () =>
    withUser(c.env, uid, async (sql) => {
      const [r] = await sql<{ done: boolean; step: number | null }[]>`select * from studio_setup_state()`
      return r ?? null
    }),
  )
  return { setup_done: row?.done ?? true, setup_step: row?.done ? null : (row?.step ?? null) }
}

/**
 * The whole session for the app. The three reads after the auth context do not
 * depend on each other, so they run side by side (they used to run one after
 * another: four transactions in a row on every new tab).
 */
async function sessionOf(c: Context<AppEnv>, a: AuthContext): Promise<SessionState> {
  const [studios, emailVerified, setup] = await Promise.all([
    // A failure here costs the switcher, not the session.
    attempt(c, 'auth.session.studios', () => withService(c.env, (sql) => studiosOf(sql, a.userId))).then((r) => r ?? []),
    // Only the studio owner is ever asked to confirm an email. A team
    // member's email is a username the owner chose -- often a made-up one
    // -- and nothing on the team side waits on a mailbox.
    a.isOwner ? emailVerifiedOf(c, a.userId) : Promise.resolve(true),
    setupStateOf(c, a.userId),
  ])
  return sessionState.parse({
    user_id: a.userId,
    company_id: a.companyId,
    role: a.role,
    is_owner: a.isOwner,
    is_platform_admin: a.isPlatformAdmin,
    display_name: a.displayName,
    email: a.email,
    plan_gate: a.planGate,
    plan_expiry: a.planExpiry,
    permissions: serializeAccess(a.access),
    studios,
    email_verified: emailVerified,
    ...setup,
  })
}

/** The session to ride on a refresh, or null when it cannot be built. Never throws. */
async function sessionForRefresh(c: Context<AppEnv>, uid: string, pwv: number): Promise<SessionState | null> {
  try {
    return await sessionOf(c, await authContextFor(c, uid, pwv))
  } catch {
    return null
  }
}

/** Every studio the caller's login can open, for the switcher. */
async function studiosOf(sql: TransactionSql, uid: string) {
  const rows = await sql`
    select profile_id, company_id, company_name, role, is_owner
      from list_login_profiles(auth_identity_of(${uid}))`
  return studioMembership.array().parse(rows)
}

/**
 * The wire shape of a session. In cookie mode the refresh token goes into the
 * HttpOnly cookie and the body carries an empty string in its place, so no
 * script on the page ever sees the 30-day credential.
 */
function pair(c: Context<AppEnv>, accessToken: string, refresh: string): AuthToken {
  // A phone app keeps its own refresh token (secure storage) and has no cookie
  // jar to speak of: it always gets the token in the body, cookie mode or not.
  const viaCookie = cookieMode(c.env) && !c.req.header('x-app-platform')
  if (viaCookie) setRefreshCookie(c, refresh)
  return authToken.parse({
    access_token: accessToken,
    refresh_token: viaCookie ? '' : refresh,
    token_type: 'bearer',
    expires_in: TTL_SECONDS,
  })
}

/**
 * Whether it is safe to hand a raw token back in the response body, which the
 * automated suites rely on. Fails CLOSED: an unset or unrecognised ENVIRONMENT
 * withholds the token (see lib/env.ts).
 */
const echoesTokens = isDevLike

const verifyLink = (env: AppEnv['Bindings'], raw: string) => `${env.APP_URL}/verify?token=${raw}`
const resetLink = (env: AppEnv['Bindings'], raw: string) => `${env.APP_URL}/reset-password?token=${raw}`

/**
 * Auth router (self-issued, no GoTrue). Register creates the auth user + studio
 * and emails a verification link; sign-in is refused until the email is verified.
 */
/**
 * After a provider proved the email (Google, or Apple since 0328): sign in the
 * login with that email, or make one and send it to name its studio. The same
 * steps Google sign-in always took, shared so Apple takes them too.
 */
async function providerSignIn(c: Context<AppEnv>, email: string, via: 'google' | 'apple') {
  const rows = await attempt(c, `auth.${via}.lookup`, () =>
    withService(c.env, (sql) => sql<{ id: string; email_verified: boolean }[]>`select id, email_verified from auth.users where lower(email) = ${email}`),
  )
  if (!rows) fail(503, 'The service is temporarily unavailable. Please try again in a moment.')
  const row = rows[0]

  // No account with this email at all: Google already proved mailbox control,
  // so this is a first-time sign-in, not a dead end -- create the identity and
  // send them to /complete-setup to name their studio, the same as the original
  // app's Google flow. No company exists yet, so nothing else is created here.
  if (!row) {
    const created = await attempt(c, `auth.${via}.create`, () =>
      withService(c.env, async (sql) => {
        const [u] = await sql<{ id: string }[]>`
          insert into auth.users (email, encrypted_password, email_verified, email_verified_at)
          values (${email}, null, true, now())
          returning id`
        return u!.id
      }),
    )
    if (!created) fail(503, 'The service is temporarily unavailable. Please try again in a moment.')
    await markInboxProven(c, created)
    await claimPlatformAdmin(c, created)
    return c.json({ ...(await signIn(c, created)), needs_setup: true })
  }

  // Google proves mailbox control: auto-verify if still pending, and an
  // email the owner named a platform admin (0291) becomes one.
  //
  // A login whose inbox was never proven may have been made by a studio,
  // with a password that studio chose: once the real owner of the mailbox
  // arrives, that password stops working and its sessions end (0294), so
  // nobody else holds a way in.
  await attempt(c, `auth.${via}.adopt`, () =>
    withService(c.env, async (sql) => {
      const [u] = await sql<{ proven: boolean; has_pw: boolean }[]>`
        select email_proven_at is not null as proven, encrypted_password is not null as has_pw
          from auth.users where id = ${row.id}`
      if (u && !u.proven && u.has_pw) {
        await sql`update auth.users set encrypted_password = null where id = ${row.id}`
        await sql`select revoke_all_sessions(${row.id})`
      }
      return true
    }),
  )
  await markInboxProven(c, row.id)
  await claimPlatformAdmin(c, row.id)
  if (!row.email_verified) {
    await attempt(c, `auth.${via}.verify`, () =>
      withService(c.env, (sql) => sql`update auth.users set email_verified = true where id = ${row.id}`),
    )
  }

  // Someone who signed in with Google once but never named their studio has a
  // login and no studio. Without needs_setup the app took them as signed in,
  // found nothing to open and sent them back to sign in, every time.
  // Someone whose every studio has turned them off is told so, as /login does.
  const access = await attempt(c, `auth.${via}.access`, () =>
    withService(c.env, async (sql) => {
      const [r] = await sql<{ active: number; studios: number; studio: string | null }[]>`
        select (select count(*)::int from list_login_profiles(${row.id})) as active,
               (select count(*)::int
                  from users u
                  join auth.users p on p.id = u.user_id
                 where p.id = ${row.id} or p.identity_id = ${row.id}) as studios,
               (select c.name
                  from users u
                  join auth.users p on p.id = u.user_id
                  join companies c on c.id = u.company_id
                 where p.id = ${row.id} or p.identity_id = ${row.id}
                 order by u.deleted_at desc nulls first
                 limit 1) as studio`
      return r ?? null
    }),
  )
  if (access && access.studios === 0) {
    return c.json({ ...(await signIn(c, row.id)), needs_setup: true })
  }
  if (access && access.active === 0 && access.studio) {
    fail(403, `Your sign-in for ${access.studio} has been turned off. Ask ${access.studio} to turn it back on.`)
  }

  return c.json(await signIn(c, row.id))
}

export const authRouter = new Hono<AppEnv>()
  .route('/', welcomeRoutes)

  // 0329: Sign in with Apple, from the iPhone app (Apple requires it beside
  // Google). Apple proves the email; then the same steps as Google.
  .post('/apple', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { identity_token?: unknown }
    const token = typeof body.identity_token === 'string' ? body.identity_token.trim() : ''
    if (!token) fail(422, 'Missing Apple token.')
    const audiences = (c.env.APPLE_CLIENT_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    if (!audiences.length) fail(503, 'Sign in with Apple is not set up on this server.')
    const claims = await verifyAppleToken(token, audiences)
    if (!claims) fail(401, 'Could not verify the Apple sign-in. Please try again.')
    if (!claims.emailVerified) fail(401, 'Your Apple email is not verified.')
    return providerSignIn(c, claims.email, 'apple')
  })

  // 0329: open the website signed in from the app (the screens it shows as
  // the website). The code works once, within two minutes, for this login.
  // Token-only, like /complete-setup: a login just made with Google or Apple
  // has no studio yet (requireAuth would refuse it), and naming the studio is
  // done on the website, which the app opens through this very link.
  .post('/web-link', async (c) => {
    const [scheme, token] = (c.req.header('Authorization') ?? '').split(' ')
    if (scheme !== 'Bearer' || !token) fail(401, 'Please sign in to continue.')
    const claims = await verifyToken(c.env, token)
    if (!claims) fail(401, 'Your session has expired. Please sign in again.')
    const body = (await c.req.json().catch(() => ({}))) as { next?: unknown }
    const link = await attempt(c, 'auth.web_link', () => makeHandoff(c.env, claims.uid, typeof body.next === 'string' ? body.next : null))
    if (!link) fail(503, 'Try again in a moment.')
    return c.json({ url: link.url, expires_at: link.expiresAt })
  })

  .post('/handoff', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { code?: unknown }
    const got = await attempt(c, 'auth.handoff', () => redeemHandoff(c.env, typeof body.code === 'string' ? body.code : ''))
    if (!got) fail(401, 'This sign-in link has already been used or has run out. Open it again from the app.')
    // The same studio the app is signed into: the code was made for that login.
    // A login with no studio yet is sent to name one.
    const member = await attempt(c, 'auth.handoff_member', () =>
      withService(c.env, async (sql) => (await sql`select 1 from users where user_id = ${got.userId} and deleted_at is null limit 1`).length > 0),
    )
    if (!member) return c.json({ ...(await signIn(c, got.userId)), needs_setup: true, next: '/complete-setup' })
    return c.json({ ...(await signIn(c, got.userId, got.userId)), next: got.next })
  })

  // 0329: Delete my account (the stores require it in the app). The login stops
  // working now; the data goes within 30 days (the Data Deletion page).
  .post('/delete-account', requireAuth, async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { confirm?: unknown; reason?: unknown }
    if (body.confirm !== 'DELETE') fail(422, 'Type DELETE to confirm.')
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) || null : null
    const auth = c.get('auth')
    await audit(c, { action: 'account.deletion_requested', entityType: 'user', entityId: auth.userId, after: { owner: auth.isOwner } })
    const done = await attempt(c, 'auth.delete_account', () =>
      requestAccountDeletion(c.env, { userId: auth.userId, companyId: auth.companyId, email: auth.email, isOwner: auth.isOwner }, reason, c.req.header('x-app-platform') ? 'app' : 'web'),
    )
    if (!done) fail(503, 'That could not be done just now. Try again, or email us from the Data Deletion page.')
    const site = (c.env.APP_URL ?? '').replace(/\/+$/, '')
    await attempt(c, 'auth.delete_account_post', () =>
      postToGroup(c.env, null, deletionPost({ email: auth.email, studio: done.studio, isOwner: auth.isOwner, reason }, `${site}/platform/studios`), `deletion:${done.id}`),
    )
    void drainSupportCalls(c.env).catch(() => undefined)
    clearRefreshCookie(c)
    return c.json({ ok: true })
  })
  .post('/register', async (c) => {
    const parsed = registerRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, 'Please check the form and try again.')
    const { email, password, company_name, admin_name, phone, studio_ref } = parsed.data

    const pwHash = await hashPassword(password)

    // One transaction: create the auth user, bootstrap the studio, mint a
    // verification token. Rolls back together on any failure.
    const token = await attempt(
      c,
      'auth.register',
      () =>
        withService(c.env, async (sql) => {
          // Someone who has been invited to a studio must join it through their
          // link. Registering here would hand them a brand-new studio of their
          // own -- as its super_admin, on its own trial -- while the invitation
          // sat unaccepted and the studio that invited them saw nobody arrive.
          // We do not auto-accept: the emailed token is the only proof that the
          // person registering is the person who was invited.
          const [invited] = await sql<{ one: number }[]>`
            select 1 as one
              from user_invitations
             where email = ${email}
               and accepted_at is null
               and revoked_at is null
               and expires_at > now()
             limit 1`
          if (invited) return 'invited'

          const [u] = await sql<{ id: string }[]>`
            insert into auth.users (email, encrypted_password)
            values (${email}, ${pwHash})
            returning id`
          await sql`select set_config('request.jwt.claim.sub', ${u!.id}, true)`
          const [co] = await sql<{ company_id: string }[]>`
            select company_id from register_company_and_admin(${company_name}, ${admin_name}, ${phone ?? null})`
          // Who sent them (0237). Never fails sign-up: a wrong code is ignored.
          if (studio_ref && co) await sql`select claim_studio_referral(${co.company_id}, ${studio_ref})`
          const [t] = await sql<{ token: string }[]>`select issue_email_verification(${u!.id}) as token`
          return t!.token
        }),
      { onCode: (code) => (code === '23505' ? 'taken' : undefined) },
    )
    if (token === 'invited') {
      fail(
        409,
        'You have already been invited to a studio. Open the invitation link in your email to join it, rather than creating a new studio here.',
      )
    }
    if (token === 'taken') fail(409, 'An account with this email already exists.')
    if (!token) fail(400, 'We could not create your studio. Please try again.')

    await sendVerificationEmail(c.env, email, verifyLink(c.env, token))

    // In straight away. The owner signed up to use the studio, not to wait on
    // an inbox: when the confirmation email was slow or never came, they were
    // locked out of the account they had just made. Confirming the email is
    // asked for inside the app instead (session.email_verified).
    const uid = await attempt(c, 'auth.register_uid', () =>
      withService(c.env, async (sql) => {
        const [u] = await sql<{ id: string }[]>`select id from auth.users where email = ${email}`
        return u?.id ?? null
      }),
    )
    const session = uid ? await signIn(c, uid) : undefined

    return c.json(
      registerResult.parse({
        verification_required: true,
        email,
        ...(session ? { session } : {}),
        // Expose the token in test environments so automated suites can verify.
        ...(echoesTokens(c.env) ? { verification_token: token } : {}),
      }),
    )
  })

  .post('/verify', async (c) => {
    const parsed = verifyEmailRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, 'Invalid verification link.')

    const uid = await attempt(c, 'auth.verify', () =>
      withService(c.env, async (sql) => {
        const [r] = await sql<{ uid: string | null }[]>`
          select consume_email_verification(${parsed.data.token}) as uid`
        return r?.uid ?? null
      }),
    )
    if (!uid) fail(400, 'This verification link is invalid or has expired.')
    // The inbox is proven theirs: an email the owner named a platform admin
    // (0291) becomes one now.
    await markInboxProven(c, uid)
    await claimPlatformAdmin(c, uid)

    // The studio owner's welcome email goes out in the background; signing in
    // never waits on it.
    void sendWelcomeFor(c.env, uid)

    // Verified → sign them straight in.
    return c.json(await signIn(c, uid))
  })

  .post('/resend-verification', async (c) => {
    const parsed = resendVerificationRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, 'Please enter your email.')

    const raw = await attempt(c, 'auth.resend_verification', () =>
      withService(c.env, async (sql) => {
        const [u] = await sql<{ id: string; email_verified: boolean }[]>`
          select id, email_verified from auth.users where email = ${parsed.data.email}`
        if (!u || u.email_verified) return null
        const [t] = await sql<{ token: string }[]>`select issue_email_verification(${u.id}) as token`
        return t!.token
      }),
    )
    // Dispatched, not awaited: waiting on the mail provider only when the
    // account exists turns the uniform 200 into a timing oracle.
    if (raw) void sendVerificationEmail(c.env, parsed.data.email, verifyLink(c.env, raw))
    // Always 200 — never leak whether an account exists.
    return c.json({ ok: true })
  })

  .post('/login', async (c) => {
    const parsed = loginRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, 'Please enter your email and password.')
    const { email, password } = parsed.data

    const rows = await attempt(c, 'auth.login', () =>
      withService(
        c.env,
        (sql) =>
          sql<{ id: string; encrypted_password: string | null; email_verified: boolean }[]>`
            select id, encrypted_password, email_verified from auth.users where email = ${email}`,
      ),
    )
    if (!rows) fail(503, 'The service is temporarily unavailable. Please try again in a moment.')
    const row = rows[0]
    // Always spend a verification, even for an unknown address: short-circuiting
    // here made a miss answer an order of magnitude faster than a hit, which
    // enumerates the customer base by latency alone.
    let ok = await verifyPassword(password, row?.encrypted_password ?? (await decoyHash()))
    // Someone brought over from the old app signs in with the password they
    // had there (0249); it becomes their password here.
    if (row && !row.encrypted_password && (await adoptLegacyPassword(c.env, row.id, email, password))) {
      row.encrypted_password = 'adopted'
      ok = true
    }
    if (!row?.encrypted_password || !ok) {
      fail(401, 'Invalid email or password.')
    }
    // An unconfirmed email no longer locks the owner out: the app asks for
    // the confirmation from inside (session.email_verified). The password is
    // the proof of who they are; the email link proves the mailbox.

    // Someone whose every studio has removed them or turned their sign-in off
    // used to be signed in to nothing and dropped back here without a word.
    // Say why. (A login with no studio at all -- a sign-up that has not named
    // its studio yet -- is let through to finish setup, as before.)
    const gone = await attempt(c, 'auth.login.access', () =>
      withService(c.env, async (sql) => {
        const [r] = await sql<{ active: number; studio: string | null }[]>`
          select (select count(*)::int from list_login_profiles(${row.id})) as active,
                 (select c.name
                    from users u
                    join auth.users p on p.id = u.user_id
                    join companies c on c.id = u.company_id
                   where p.id = ${row.id} or p.identity_id = ${row.id}
                   order by u.deleted_at desc nulls first
                   limit 1) as studio`
        return r ?? null
      }),
    )
    if (gone && gone.active === 0 && gone.studio) {
      fail(403, `Your sign-in for ${gone.studio} has been turned off. Ask ${gone.studio} to turn it back on.`)
    }

    return c.json(await signIn(c, row.id))
  })

  .post('/google', async (c) => {
    const body = await c.req.json().catch(() => ({}))
    const token = typeof body.id_token === 'string' ? body.id_token.trim() : ''
    if (!token) fail(422, 'Missing Google token.')
    if (!c.env.GOOGLE_CLIENT_ID) fail(503, 'Google login is not configured on this server.')
    // 0328: the phone apps' own Google clients sign in too (GOOGLE_MOBILE_CLIENT_IDS).
    const audiences = [c.env.GOOGLE_CLIENT_ID, ...(c.env.GOOGLE_MOBILE_CLIENT_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean)]

    // Verify via Google tokeninfo (no secret needed for GIS id_token)
    let info: Record<string, string>
    try {
      const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(token)}`, {
        signal: AbortSignal.timeout(15_000),
      })
      if (!res.ok) fail(401, 'Invalid Google token. Please try again.')
      info = (await res.json()) as Record<string, string>
    } catch {
      fail(401, 'Could not verify Google token. Please try again.')
    }
    if (!audiences.includes(info.aud ?? '')) fail(401, 'Google token audience mismatch.')
    if (info.iss !== 'https://accounts.google.com' && info.iss !== 'accounts.google.com') {
      fail(401, 'Invalid Google token issuer.')
    }
    if (info.email_verified !== 'true') fail(401, 'Your Google email is not verified.')
    const email = (info.email ?? '').toLowerCase().trim()
    if (!email) fail(401, 'No email in Google token.')

    return providerSignIn(c, email, 'google')
  })

  // A login with no studio that was invited to one -- a team member who pressed
  // "Continue with Google" instead of opening their email link -- sees the
  // invitation on Complete setup and joins it there (0250). Bearer-checked by
  // hand like /complete-setup: requireAuth needs a studio, which is the point.
  .get('/pending-invite', async (c) => {
    const claims = await verifyToken(c.env, (c.req.header('Authorization') ?? '').replace(/^Bearer /, ''))
    if (!claims) fail(401, 'Please sign in to continue.')
    const rows = await attempt(c, 'auth.pending_invite', () =>
      withService(
        c.env,
        (sql) => sql<{ studio: string; role: string }[]>`
          select c.name as studio, i.role::text as role
            from auth.users a
            join user_invitations i on lower(i.email) = lower(a.email)
            join companies c on c.id = i.company_id
           where a.id = auth_identity_of(${claims.uid}) and a.email_verified
             and a.email_proven_at is not null
             and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
           order by i.created_at desc
           limit 1`,
      ),
    )
    if (!rows) fail(503, 'The service is temporarily unavailable. Please try again in a moment.')
    return c.json({ studio: rows[0]?.studio ?? null, role: rows[0]?.role ?? null })
  })

  .post('/join-invite', async (c) => {
    const claims = await verifyToken(c.env, (c.req.header('Authorization') ?? '').replace(/^Bearer /, ''))
    if (!claims) fail(401, 'Please sign in to continue.')
    const joined = await attempt(c, 'auth.join_invite', () =>
      withService(c.env, async (sql) => {
        const [r] = await sql<{ identity: string | null; uid: string | null }[]>`
          select auth_identity_of(${claims.uid}) as identity,
                 join_invitation_as(auth_identity_of(${claims.uid})) as uid`
        return r ?? null
      }),
    )
    if (!joined) fail(503, 'The service is temporarily unavailable. Please try again in a moment.')
    if (!joined.uid || !joined.identity) fail(410, 'This invitation has expired or was withdrawn. Ask the studio to send a new one.')
    return c.json(await signIn(c, joined.identity, joined.uid))
  })

  // Second half of the Google-signup path: the identity already exists (just
  // minted by /google above), but no studio does yet. Deliberately NOT behind
  // requireAuth -- that requires get_auth_context() to already resolve a
  // company, which is exactly what does not exist until this call succeeds.
  .post('/complete-setup', async (c) => {
    const auth = c.req.header('Authorization') ?? ''
    const [scheme, token] = auth.split(' ')
    if (scheme !== 'Bearer' || !token) fail(401, 'Please sign in to continue.')
    const claims = await verifyToken(c.env, token)
    if (!claims) fail(401, 'Your session has expired. Please sign in again.')

    const parsed = completeSetupRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, 'Please check the form and try again.')
    const { company_name, admin_name, phone } = parsed.data

    const result = await attempt(c, 'auth.complete_setup', () =>
      withService(c.env, async (sql) => {
        const [u] = await sql<{ email: string }[]>`select email from auth.users where id = ${claims.uid}`
        if (!u) return 'no_user'
        // Same guard as /register: someone already invited to a studio joins it
        // through their link, not by naming a brand-new one here.
        const [invited] = await sql<{ one: number }[]>`
          select 1 as one
            from user_invitations
           where email = ${u.email}
             and accepted_at is null
             and revoked_at is null
             and expires_at > now()
           limit 1`
        if (invited) return 'invited'
        await sql`select set_config('request.jwt.claim.sub', ${claims.uid}, true)`
        await sql`select register_company_and_admin(${company_name}, ${admin_name}, ${phone ?? null})`
        return 'ok'
      }),
    )
    if (result === 'no_user') fail(401, 'Your session has expired. Please sign in again.')
    if (result === 'invited') {
      fail(
        409,
        'You have been invited to a studio. Join it above, rather than creating a new one here.',
      )
    }
    if (!result) fail(400, 'We could not set up your studio. Please try again.')

    // The studio exists now -- hydrate the same session shape GET /session returns.
    const row = await attempt(c, 'auth.complete_setup_session', () =>
      withUser(c.env, claims.uid, async (sql) => {
        const rows = await sql<
          {
            company_id: string
            role: AppRole
            is_owner: boolean
            is_platform_admin: boolean
            display_name: string
            email: string
            plan_expiry: string | null
            plan_gate: PlanGate
            profile_key: string | null
            overrides: { permission_key: string; enabled: boolean }[] | null
          }[]
        >`select * from get_auth_context()`
        return rows[0]
      }),
    )
    if (!row) fail(400, 'Your studio was created, but we could not load your session. Please sign in again.')
    const access = resolveAccess({
      role: row.role,
      isOwner: row.is_owner,
      profileKey: row.profile_key,
      overrides: row.overrides ?? [],
    })
    return c.json(
      sessionState.parse({
        user_id: claims.uid,
        company_id: row.company_id,
        role: row.role,
        is_owner: row.is_owner,
        is_platform_admin: row.is_platform_admin ?? false,
        display_name: row.display_name,
        email: row.email,
        plan_gate: row.plan_gate,
        plan_expiry: row.plan_expiry,
        permissions: serializeAccess(access),
        ...(await setupStateOf(c, claims.uid)),
      }),
    )
  })

  .post('/forgot-password', async (c) => {
    const parsed = forgotPasswordRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, 'Please enter your email.')

    const raw = await attempt(c, 'auth.forgot_password', () =>
      withService(c.env, async (sql) => {
        const [u] = await sql<{ id: string }[]>`
          select id from auth.users where email = ${parsed.data.email}`
        if (!u) return null
        const [t] = await sql<{ token: string }[]>`select issue_password_reset(${u.id}) as token`
        return t!.token
      }),
    )
    // Dispatched, not awaited: waiting on the mail provider only when the
    // account exists turns the uniform 200 into a timing oracle.
    if (raw) void sendPasswordResetEmail(c.env, parsed.data.email, resetLink(c.env, raw))

    // Always 200 — never leak whether an account exists.
    return c.json(
      forgotPasswordResult.parse({
        ok: true,
        // Expose the token in test environments so automated suites can reset.
        ...(raw && echoesTokens(c.env) ? { reset_token: raw } : {}),
      }),
    )
  })

  .post('/reset-password', async (c) => {
    const parsed = resetPasswordRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, 'Please choose a password of at least 8 characters.')

    // Hash first (Bun-side argon2id), then swap it in as the token is consumed —
    // one transaction, so a half-done reset can't leave the account unusable.
    const pwHash = await hashPassword(parsed.data.password)
    const uid = await attempt(c, 'auth.reset_password', () =>
      withService(c.env, async (sql) => {
        const [r] = await sql<{ uid: string | null }[]>`
          select consume_password_reset(${parsed.data.token}, ${pwHash}) as uid`
        // Refresh tokens are revoked here, not in SQL: the reset RPC predates
        // them and stays focused on the password.
        if (r?.uid) await sql`select revoke_all_sessions(${r.uid})`
        return r?.uid ?? null
      }),
    )
    if (!uid) fail(400, 'This reset link is invalid or has expired. Please request a new one.')
    await markInboxProven(c, uid)

    // Reset proves mailbox control → sign them straight in. Every session issued
    // before it now carries a stale password_version and is refused.
    return c.json(await signIn(c, uid))
  })

  // Change the password from inside a signed-in session. The current password
  // is the proof; every other device is signed out, and this one gets a fresh
  // pair so it is not stranded by its own version bump.
  .post('/change-password', requireAuth, async (c) => {
    const parsed = changePasswordRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, 'Use at least 8 characters, and not the current password.')
    // The password belongs to the login, not to the studio this session is
    // in: a person on three studios' teams has one password.
    const uid = c.get('auth').userId

    const rows = await attempt(c, 'auth.change_password.lookup', () =>
      withService(
        c.env,
        (sql) => sql<{ encrypted_password: string | null }[]>`
          select encrypted_password from auth.users where id = auth_identity_of(${uid})`,
      ),
    )
    if (!rows) fail(503, 'The service is temporarily unavailable. Please try again in a moment.')
    const current = rows[0]?.encrypted_password
    const ok = await verifyPassword(parsed.data.current_password, current ?? (await decoyHash()))
    if (!current || !ok) fail(401, 'Your current password is incorrect.')

    const pwHash = await hashPassword(parsed.data.new_password)
    const done = await attempt(c, 'auth.change_password', () =>
      withService(c.env, async (sql) => {
        await sql`
          update auth.users
             set encrypted_password = ${pwHash}, password_changed_at = now()
           where id = auth_identity_of(${uid})`
        // Bumps password_version and revokes every refresh family, in every
        // studio this login belongs to.
        await sql`select revoke_all_sessions(${uid})`
        return true
      }),
    )
    if (!done) fail(400, 'We could not change your password. Please try again.')

    await audit(c, { action: 'account.password_changed', entityType: 'user', entityId: uid })
    return c.json(await signIn(c, uid, uid))
  })

  // ── Invitations ─────────────────────────────────────────────
  // Both halves are public: the invitee has no session until they accept. The
  // token in the link is the only credential, and it is matched against a hash.
  .get('/invite', async (c) => {
    const token = c.req.query('token')
    if (!token) fail(422, 'This invitation link is incomplete.')

    const rows = await attempt(c, 'auth.peek_invite', () =>
      withService(
        c.env,
        (sql) => sql<
          { email: string; name: string; company_name: string; role: string; expires_at: string }[]
        >`select * from peek_user_invitation(${token})`,
      ),
    )
    // A database failure is an outage, not a bad link.
    if (!rows) fail(503, 'The service is temporarily unavailable. Please try again in a moment.')
    const row = rows[0]
    if (!row) fail(404, 'This invitation is invalid, revoked, or has expired.')

    return c.json(invitationPreview.parse(row))
  })

  .post('/accept-invite', async (c) => {
    const parsed = acceptInvitationRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, 'Please enter a password.')

    // Someone already signing in to IPC -- on another studio's team, or with a
    // studio of their own -- joins with that login, not a second one. Their
    // existing password is the proof here, on top of the link: the link alone
    // proves the mailbox, and the page told them which password it wants.
    const existing = await attempt(c, 'auth.accept_invite.lookup', () =>
      withService(
        c.env,
        (sql) => sql<{ id: string; encrypted_password: string | null }[]>`
          select au.id, au.encrypted_password
            from peek_user_invitation(${parsed.data.token}) i
            join auth.users au on lower(au.email) = lower(i.email) and au.identity_id is null`,
      ),
    )
    if (!existing) fail(503, 'The service is temporarily unavailable. Please try again in a moment.')
    // The link alone only ever makes a NEW login: the studio that sent it can
    // hold it too. A login with no password (Google-only, imported, someone's
    // directory entry) is refused rather than handed to whoever has the link
    // (audit, 21 Nov) -- its owner sets a password through Forgot password,
    // which proves the inbox, and opens the link again.
    const login = existing[0]
    const path = inviteAcceptPath(login)
    if (path === 'no_password') fail(409, NO_PASSWORD_MESSAGE)
    if (path === 'check_password') {
      const ok = await verifyPassword(parsed.data.password, login!.encrypted_password!)
      if (!ok) fail(401, 'That is not the password for your existing IPC login.')
    } else if (parsed.data.password.length < 8) {
      fail(422, 'Please choose a password of at least 8 characters.')
    }

    // Hash first, then consume: the SQL side creates the identity and the tenant
    // row in one transaction, so a failure leaves no half-built member behind.
    // An existing login keeps its own password: the hash goes to the SQL side
    // only when a new login is being made.
    const pwHash = path === 'new' ? await hashPassword(parsed.data.password) : null
    const uid = await attempt(
      c,
      'auth.accept_invite',
      () =>
        withService(c.env, async (sql) => {
          const [r] = await sql<{ uid: string | null }[]>`
            select consume_user_invitation(${parsed.data.token}, ${pwHash}) as uid`
          return r?.uid ?? null
        }),
      { onCode: (code) => (code === '23505' ? 'taken' : undefined) },
    )
    if (uid === 'taken') fail(409, 'An account with this email already exists. Please sign in instead.')
    if (!uid) fail(400, 'This invitation is invalid, revoked, or has expired.')

    // Following the link proves mailbox control, so acceptance signs them in --
    // into the studio that invited them, whichever others they belong to.
    return c.json(await signIn(c, uid, uid))
  })

  .post('/refresh', async (c) => {
    const parsed = refreshRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, 'Missing refresh token.')
    // A cookie-presented token arrives without the page's involvement, so a
    // forged cross-site POST must not spend it: browsers always send Origin
    // on POST, and only allowlisted origins may rotate by cookie.
    const fromCookie = parsed.data.refresh_token == null && readRefreshCookie(c) != null
    if (fromCookie && !originAllowed(c.env, c.req.header('origin'))) {
      fail(403, 'Your session has expired. Please sign in again.')
    }
    // Body first (the client that holds one), else the HttpOnly cookie.
    const presented = parsed.data.refresh_token ?? readRefreshCookie(c)
    if (!presented) fail(422, 'Missing refresh token.')

    const rotated = await attempt(c, 'auth.refresh', () =>
      withService(c.env, async (sql) => {
        const [r] = await sql<{ user_id: string | null; token: string | null }[]>`
          select * from rotate_refresh_token(${presented})`
        if (!r?.user_id || !r.token) {
          // Another tab spent this token a moment ago: the session is fine.
          const [st] = await sql<{ s: string }[]>`select refresh_token_state(${presented}) as s`
          return st?.s === 'raced' ? ('raced' as const) : ('refused' as const)
        }
        return { uid: r.user_id, refresh: r.token, pwv: await passwordVersion(sql, r.user_id) }
      }),
    )
    // An outage must not read as "session over" — the client would drop
    // perfectly good tokens on a blip.
    if (!rotated) fail(503, 'The service is temporarily unavailable. Please try again in a moment.')
    // 409, not 401: the browser waits for the other tab's fresh token
    // instead of signing every tab out (0221).
    if (rotated === 'raced') fail(409, 'Your session was just refreshed in another tab.')
    if (rotated === 'refused') {
      if (cookieMode(c.env)) clearRefreshCookie(c)
      fail(401, 'Your session has expired. Please sign in again.')
    }

    const token = pair(c, await issueToken(c.env, rotated.uid, rotated.pwv), rotated.refresh)
    // `?with=session`: a new tab or a reload gets the session in the same
    // answer, so the app draws after one round trip instead of two. The token
    // is already spent, so nothing here may fail the refresh: a session that
    // cannot be built (no studio, a blip) is left out and the app asks
    // /auth/session as before.
    if (c.req.query('with') === 'session') {
      const session = await sessionForRefresh(c, rotated.uid, rotated.pwv)
      if (session) return c.json({ ...token, session })
    }
    return c.json(token)
  })

  .post('/logout', async (c) => {
    const parsed = logoutRequest.safeParse(await c.req.json().catch(() => ({})))
    // Sign-out never fails: the client has already dropped its tokens.
    const raw = (parsed.success ? parsed.data.refresh_token : undefined) ?? readRefreshCookie(c)
    if (raw) {
      await attempt(c, 'auth.logout', () =>
        withService(c.env, (sql) => sql`select revoke_refresh_family(${raw})`),
      )
    }
    if (cookieMode(c.env)) clearRefreshCookie(c)
    return c.json({ ok: true })
  })

  // Sign out everywhere, this device included: revokes every refresh family and
  // bumps password_version, which strands the access tokens already out there.
  .post('/logout-all', requireAuth, async (c) => {
    const uid = c.get('auth').userId
    // Unlike /logout, the server-side revocation IS the feature — a swallowed
    // error here would tell the user every device was signed out when none was.
    const revoked = await attempt(c, 'auth.logout_all', () =>
      withService(c.env, (sql) => sql`select revoke_all_sessions(${uid})`),
    )
    if (!revoked) fail(400, 'We could not sign out your other devices. Please try again.')
    if (cookieMode(c.env)) clearRefreshCookie(c)
    await audit(c, { action: 'account.signed_out_everywhere', entityType: 'user', entityId: uid })
    return c.json({ ok: true })
  })

  // Open another studio this login belongs to. A fresh pair for that studio's
  // profile; the session being left gives up its refresh family, so switching
  // back and forth does not pile up live tokens.
  .post('/switch', requireAuth, async (c) => {
    const parsed = switchStudioRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, 'Please choose a studio.')
    const uid = c.get('auth').userId
    const token = await signIn(c, uid, parsed.data.profile_id)
    const leaving = parsed.data.refresh_token ?? readRefreshCookie(c)
    if (leaving && parsed.data.profile_id !== uid) {
      await attempt(c, 'auth.switch.revoke', () =>
        withService(c.env, (sql) => sql`select revoke_refresh_family(${leaving})`),
      )
    }
    await audit(c, {
      action: 'account.studio_switched',
      entityType: 'user',
      entityId: uid,
      after: { to_profile: parsed.data.profile_id },
    })
    return c.json(token)
  })

  // Whole-session hydration for an established tenant.
  .get('/session', requireAuth, async (c) => c.json(await sessionOf(c, c.get('auth'))))

  // One-time notes (0216): how often a note has been shown to this person and
  // whether they closed it -- kept on their row so it follows them across
  // devices. Only ever the caller's own.
  .get('/hints', requireAuth, async (c) => {
    const a = c.get('auth')
    const rows = await attempt(c, 'auth.hints', () =>
      withUser(c.env, a.userId, (sql) => sql<{ hints: unknown }[]>`select hints from users where user_id = ${a.userId}`),
    )
    if (!rows) fail(400, 'We could not load your notes.')
    return c.json(userHints.parse(rows[0]?.hints ?? {}))
  })

  // What the how-to cards step back on (counts only, as the caller sees them).
  .get('/learn', requireAuth, async (c) => {
    const a = c.get('auth')
    const rows = await attempt(c, 'auth.learn', () =>
      withUser(c.env, a.userId, (sql) => sql<{ teammates: number; clients: number; projects: number; since: Date }[]>`
        select (select count(*)::int from users u where u.company_id = ${a.companyId}::uuid and u.user_id <> ${a.userId}::uuid) as teammates,
               (select count(*)::int from clients) as clients,
               (select count(*)::int from projects) as projects,
               (select created_at from users where user_id = ${a.userId}::uuid) as since`),
    )
    if (!rows?.[0]) fail(400, 'We could not load that.')
    return c.json(learnSignals.parse(rows[0]))
  })

  .put('/hints/:key', requireAuth, async (c) => {
    const key = hintKey.safeParse(c.req.param('key'))
    if (!key.success) fail(404, 'Unknown note.')
    const parsed = setHintRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, 'Invalid note.')
    const v = parsed.data.value
    // Each key takes its own shape: the videos list for 'learn', the language
    // for 'assistant_lang', and the plain shown/closed note for the rest.
    if (
      v !== null &&
      (LEARN_SHAPED_HINTS.includes(key.data) !== 'watched' in v ||
        (key.data === 'assistant_lang') !== 'lang' in v ||
        (key.data === 'requirements_choice') !== 'choice' in v)
    ) {
      fail(422, 'Invalid note.')
    }
    const a = c.get('auth')
    const rows = await attempt(c, 'auth.hint_set', () =>
      withUser(
        c.env,
        a.userId,
        (sql) => sql<{ hints: unknown }[]>`
          select set_user_hint(${key.data}, ${parsed.data.value === null ? null : sql.json(parsed.data.value)}) as hints`,
      ),
    )
    if (!rows) fail(400, 'We could not save that.')
    return c.json(userHints.parse(rows[0]?.hints ?? {}))
  })

  // A word joins the caller's own quick list for one studio list (owner,
  // 26 Oct): newest first, no repeats in other capitals, at most 30.
  .put('/quick-words', requireAuth, async (c) => {
    const parsed = quickWordRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, 'Invalid word.')
    const { category, word } = parsed.data
    const a = c.get('auth')
    const key = quickHintKey(category)
    const rows = await attempt(c, 'auth.quick_word', () =>
      withUser(c.env, a.userId, async (sql) => {
        const [me] = await sql<{ hints: Record<string, unknown> | null }[]>`select hints from users where user_id = ${a.userId}`
        const had = Array.isArray(me?.hints?.[key]) ? (me!.hints![key] as unknown[]).filter((x): x is string => typeof x === 'string') : []
        const next = [word, ...had.filter((w) => w.toLowerCase() !== word.toLowerCase())].slice(0, QUICK_WORDS_MAX)
        return sql<{ hints: unknown }[]>`select set_user_hint(${key}, ${sql.json(next)}) as hints`
      }),
    )
    if (!rows) fail(400, 'We could not save that word.')
    return c.json(userHints.parse(rows[0]?.hints ?? {}))
  })
