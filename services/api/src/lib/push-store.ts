import { createSign } from 'node:crypto'
import type { Env } from '../context'
import { db, withService } from './db'
import { describeError, log } from './log'
import { EXPO_PUSH_URL, expoMessage, expoVerdict, fcmMessage, fcmVerdict, isExpoToken, pemOf, type AppMinimums, type AppPlatform, type PushNotice } from './push'

/**
 * Phone push notifications (0328): the phones people register, the queue the
 * bell feeds, and the sending. Android tokens go to Firebase Cloud Messaging
 * (FCM_PROJECT_ID, FCM_CLIENT_EMAIL, FCM_PRIVATE_KEY on the server); iPhone
 * tokens (ExponentPushToken[...]) go through Expo's push service, which holds
 * the Apple push key (EXPO_ACCESS_TOKEN optional, for Expo's enhanced security).
 */

export const pushConfigured = (env: Env): boolean => !!env.FCM_PROJECT_ID && !!env.FCM_CLIENT_EMAIL && !!env.FCM_PRIVATE_KEY

// ── registering a phone ───────────────────────────────────────────────────

/** The phone's token now belongs to this person and studio; seen again, it is just refreshed. */
export async function registerDevice(
  env: Env,
  who: { userId: string; companyId: string },
  d: { token: string; platform: AppPlatform; app_version: string | null },
): Promise<void> {
  await withService(env, (sql) => sql`
    insert into device_tokens (user_uid, company_id, platform, token, app_version)
    values (${who.userId}, ${who.companyId}, ${d.platform}, ${d.token}, ${d.app_version})
    on conflict (token) do update set
      user_uid = excluded.user_uid, company_id = excluded.company_id, platform = excluded.platform,
      app_version = excluded.app_version, last_seen_at = now(), disabled_at = null`)
}

/** Signing out on the phone: this token stops getting this person's alerts. */
export async function forgetDevice(env: Env, userId: string, token: string): Promise<boolean> {
  const rows = await withService(env, (sql) => sql`delete from device_tokens where token = ${token} and user_uid = ${userId} returning id`)
  return rows.length > 0
}

// ── Firebase ──────────────────────────────────────────────────────────────

let cached: { token: string; until: number } | null = null

/** An OAuth token for FCM from the service account, kept until five minutes before it ends. */
async function fcmAccessToken(env: Env): Promise<string | null> {
  if (cached && cached.until > Date.now()) return cached.token
  const now = Math.floor(Date.now() / 1000)
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: env.FCM_CLIENT_EMAIL,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })}`
  const sig = createSign('RSA-SHA256').update(unsigned).sign(pemOf(env.FCM_PRIVATE_KEY ?? '')).toString('base64url')
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${unsigned}.${sig}`,
    signal: AbortSignal.timeout(15_000),
  })
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number }
  if (!j.access_token) {
    log.warn({ status: res.status }, 'push: Firebase refused the service account')
    return null
  }
  cached = { token: j.access_token, until: Date.now() + ((j.expires_in ?? 3600) - 300) * 1000 }
  return j.access_token
}

async function sendExpo(env: Env, token: string, n: PushNotice, unread: number | null): Promise<'ok' | 'gone' | 'retry'> {
  try {
    const res = await fetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        ...(env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${env.EXPO_ACCESS_TOKEN}` } : {}),
      },
      body: JSON.stringify(expoMessage(token, n, unread)),
      signal: AbortSignal.timeout(15_000),
    })
    const body = (await res.json().catch(() => ({}))) as { data?: { status?: string; details?: { error?: string } } }
    const verdict = expoVerdict(res.status, body.data)
    if (verdict === 'retry') log.warn({ status: res.status }, 'push: Expo did not take a message')
    return verdict
  } catch (err) {
    log.warn({ err: describeError(err) }, 'push: Expo could not be reached')
    return 'retry'
  }
}

async function sendOne(env: Env, access: string, message: unknown): Promise<'ok' | 'gone' | 'retry'> {
  try {
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${env.FCM_PROJECT_ID}/messages:send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${access}`, 'content-type': 'application/json' },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(15_000),
    })
    const verdict = fcmVerdict(res.status, res.ok ? '' : await res.text().catch(() => ''))
    if (verdict === 'retry') log.warn({ status: res.status }, 'push: Firebase did not take a message')
    return verdict
  } catch (err) {
    log.warn({ err: describeError(err) }, 'push: Firebase could not be reached')
    return 'retry'
  }
}

// ── the queue ─────────────────────────────────────────────────────────────

/**
 * Send what waits: each notification to every phone of its person in its
 * studio. A row is taken for a minute so a second sender leaves it; five
 * failed tries mark it failed. A gone token is switched off for good.
 */
export async function drainPush(env: Env): Promise<{ sent: number; skipped: number; failed: number } | null> {
  const rows = await withService(env, (sql) => sql<(PushNotice & { outbox_id: string; user_uid: string; company_id: string })[]>`
    with taken as (
      update push_outbox set attempts = attempts + 1, tried_at = now()
       where id in (select id from push_outbox
                     where status = 'queued' and (tried_at is null or tried_at < now() - interval '1 minute')
                     order by created_at limit 50 for update skip locked)
      returning id, notification_id)
    select t.id as outbox_id, n.id, n.title, n.body, n.type, n.entity_type, n.entity_id::text as entity_id, n.deep_link, n.severity,
           n.recipient_uid as user_uid, n.company_id
      from taken t join notifications n on n.id = t.notification_id`)
  if (!rows.length) return { sent: 0, skipped: 0, failed: 0 }
  // FCM only when the server has its keys; iPhone (Expo) tokens need none of ours.
  const access = pushConfigured(env) ? await fcmAccessToken(env) : null

  let sent = 0
  let skipped = 0
  let failed = 0
  for (const r of rows) {
    const { tokens, unread } = await withService(env, async (sql) => ({
      // Only while the login can still sign in here and holds a live session
      // (audit, 22 Dec): a phone signed out everywhere, or of someone removed
      // or switched off, gets nothing more on its lock screen.
      tokens: await sql<{ token: string }[]>`
        select d.token from device_tokens d
         where d.user_uid = ${r.user_uid} and d.company_id = ${r.company_id} and d.disabled_at is null
           and exists (select 1 from users u where u.user_id = d.user_uid and u.company_id = d.company_id
                          and u.deleted_at is null and u.status = 'active')
           and exists (select 1 from refresh_tokens rt where rt.user_id = d.user_uid and rt.revoked_at is null and rt.expires_at > now())`,
      unread: (await sql<{ n: number }[]>`
        select count(*)::int as n from notifications
         where recipient_uid = ${r.user_uid} and company_id = ${r.company_id} and read_at is null and dismissed_at is null`)[0]?.n ?? null,
    }))
    if (!tokens.length) {
      await withService(env, (sql) => sql`update push_outbox set status = 'skipped', last_error = 'No phone registered any more.' where id = ${r.outbox_id}`)
      skipped++
      continue
    }
    const verdicts = await Promise.all(
      tokens.map(async (t) => {
        if (isExpoToken(t.token)) return [t.token, await sendExpo(env, t.token, r, unread)] as const
        // An Android token waits (retry) while the server has no Firebase keys.
        return [t.token, access ? await sendOne(env, access, fcmMessage(t.token, r, unread)) : ('retry' as const)] as const
      }),
    )
    const gone = verdicts.filter(([, v]) => v === 'gone').map(([t]) => t)
    const ok = verdicts.some(([, v]) => v === 'ok')
    const retry = verdicts.some(([, v]) => v === 'retry')
    await withService(env, async (sql) => {
      if (gone.length) await sql`update device_tokens set disabled_at = now() where token = any(${gone})`
      if (ok || !retry) {
        await sql`update push_outbox set status = ${ok ? 'sent' : 'skipped'}, sent_at = now(),
                         last_error = ${ok ? null : 'Every phone of this person has gone.'} where id = ${r.outbox_id}`
      } else {
        await sql`update push_outbox set last_error = 'Firebase did not take it.',
                         status = case when attempts >= 5 then 'failed' else 'queued' end where id = ${r.outbox_id}`
      }
    })
    if (ok) sent++
    else if (retry) failed++
    else skipped++
  }
  return { sent, skipped, failed }
}

let draining = false
let again = false

/** Send soon, once at a time: a burst of notices is one drain, then one more if any came in meanwhile. */
export function drainPushSoon(env: Env): void {
  if (draining) {
    again = true
    return
  }
  draining = true
  void drainPush(env)
    .catch((err: unknown) => log.error({ err: describeError(err) }, 'push drain failed'))
    .finally(() => {
      draining = false
      if (again) {
        again = false
        drainPushSoon(env)
      }
    })
}

/**
 * The API process hears each new push the moment the bell rings
 * (pg_notify('push_outbox') in 0328) and sends it. The five-minute tick is the
 * backstop for anything missed while the API was restarting.
 */
export async function listenForPush(env: Env): Promise<void> {
  if (!pushConfigured(env)) log.info({}, 'push: Firebase is not set up (FCM_* unset): Android push waits; iPhone push goes through Expo')
  try {
    await db(env).listen('push_outbox', () => drainPushSoon(env), () => drainPushSoon(env))
    log.info({}, 'push: listening for new notifications')
  } catch (err) {
    log.error({ err: describeError(err) }, 'push: could not listen; the five-minute tick will send instead')
  }
}

// ── app versions ──────────────────────────────────────────────────────────

let minimums: { at: number; value: AppMinimums } | null = null

/** The oldest app versions allowed, read at most once a minute. */
export async function appMinimums(env: Env): Promise<AppMinimums> {
  if (minimums && minimums.at > Date.now() - 60_000) return minimums.value
  const [r] = await withService(env, (sql) => sql<{ a: string | null; i: string | null; ua: string | null; ui: string | null }[]>`
    select app_min_version_android as a, app_min_version_ios as i, app_update_url_android as ua, app_update_url_ios as ui
      from platform_settings limit 1`)
  const value: AppMinimums = { android: r?.a ?? null, ios: r?.i ?? null, updateUrlAndroid: r?.ua ?? null, updateUrlIos: r?.ui ?? null }
  minimums = { at: Date.now(), value }
  return value
}

export async function saveAppMinimums(env: Env, m: AppMinimums): Promise<void> {
  await withService(env, (sql) => sql`
    update platform_settings set app_min_version_android = ${m.android}, app_min_version_ios = ${m.ios},
           app_update_url_android = ${m.updateUrlAndroid}, app_update_url_ios = ${m.updateUrlIos}`)
  minimums = null
}

export async function pushCounts(env: Env): Promise<{ phones: { android: number; ios: number }; queued: number; sent_24h: number; failed_24h: number }> {
  return withService(env, async (sql) => {
    const [p] = await sql<{ a: number; i: number }[]>`
      select count(*) filter (where platform = 'android')::int as a, count(*) filter (where platform = 'ios')::int as i
        from device_tokens where disabled_at is null`
    const [o] = await sql<{ q: number; s: number; f: number }[]>`
      select count(*) filter (where status = 'queued')::int as q,
             count(*) filter (where status = 'sent' and sent_at > now() - interval '24 hours')::int as s,
             count(*) filter (where status = 'failed' and created_at > now() - interval '24 hours')::int as f
        from push_outbox`
    return { phones: { android: p?.a ?? 0, ios: p?.i ?? 0 }, queued: o?.q ?? 0, sent_24h: o?.s ?? 0, failed_24h: o?.f ?? 0 }
  })
}
