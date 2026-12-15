/**
 * What a native phone app needs from the API (0328): the rules, kept apart
 * from the database and the network so they can be tested. The sending and
 * the queue are in ./push-store.ts; the app-facing guide is docs/mobile-api.md.
 */

export type AppPlatform = 'android' | 'ios'

/** Phone apps send these on every request; the website never does. */
export const APP_PLATFORM_HEADER = 'x-app-platform'
export const APP_VERSION_HEADER = 'x-app-version'

export const VERSION_RE = /^\d{1,4}(\.\d{1,4}){0,3}$/

/** -1, 0 or 1, part by part: 1.10 is after 1.9, and 1.2 equals 1.2.0. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d < 0 ? -1 : 1
  }
  return 0
}

export interface AppMinimums {
  android: string | null
  ios: string | null
  updateUrlAndroid: string | null
  updateUrlIos: string | null
}

/**
 * Whether a request from an app is too old to be served. Only a request that
 * names a known platform and a well-formed version is ever refused: the
 * website, curl and an app that sends nothing pass as before.
 */
export function tooOld(
  platform: string | undefined,
  version: string | undefined,
  min: AppMinimums,
): { min: string; updateUrl: string | null } | null {
  if (platform !== 'android' && platform !== 'ios') return null
  if (!version || !VERSION_RE.test(version)) return null
  const floor = platform === 'android' ? min.android : min.ios
  if (!floor || compareVersions(version, floor) >= 0) return null
  return { min: floor, updateUrl: platform === 'android' ? min.updateUrlAndroid : min.updateUrlIos }
}

/** Paths an old app can still reach: the health check and what to update to. */
export const ALWAYS_OPEN = new Set(['/health', '/public/app-config'])

export interface PushNotice {
  id: string
  title: string
  body: string | null
  type: string
  entity_type: string | null
  entity_id: string | null
  deep_link: string | null
  severity: string
}

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/**
 * One Firebase Cloud Messaging (HTTP v1) message for one phone. Firebase
 * delivers it on Android and, through APNs, on iPhone. `data` carries what the
 * app needs to open the right screen; every value is a string, as FCM asks.
 */
export function fcmMessage(token: string, n: PushNotice, unread: number | null) {
  const data: Record<string, string> = { notification_id: n.id, type: n.type, severity: n.severity }
  if (n.entity_type) data.entity_type = n.entity_type
  if (n.entity_id) data.entity_id = n.entity_id
  if (n.deep_link) data.deep_link = n.deep_link
  return {
    message: {
      token,
      notification: { title: short(n.title, 120), ...(n.body ? { body: short(n.body, 400) } : {}) },
      data,
      android: { priority: 'high', notification: { channel_id: n.severity === 'critical' ? 'urgent' : 'alerts' } },
      apns: { payload: { aps: { sound: 'default', ...(unread !== null ? { badge: unread } : {}) } } },
    },
  }
}

/**
 * What Firebase's refusal means: a token that is gone is never tried again,
 * anything else is tried later.
 */
export function fcmVerdict(status: number, body: string): 'ok' | 'gone' | 'retry' {
  if (status >= 200 && status < 300) return 'ok'
  if (status === 404 || /UNREGISTERED|registration-token-not-registered/i.test(body)) return 'gone'
  if (status === 400 && /INVALID_ARGUMENT/.test(body) && /token/i.test(body)) return 'gone'
  return 'retry'
}

/** The service account's private key as written in .env: one line with \n, or real newlines. */
export function pemOf(raw: string): string {
  return raw.replace(/\\n/g, '\n').trim()
}

// ── iPhone push through Expo's push service (0328 follow-up) ─────────────
// An iPhone registers an Expo push token (ExponentPushToken[...]); Expo holds
// the studio's Apple push key and delivers through APNs. Android keeps going
// straight to FCM.

export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send'

export const isExpoToken = (token: string): boolean => /^Expo(nent)?PushToken\[[^\]]+\]$/.test(token)

/** One Expo push message: the same words and data as the FCM one. */
export function expoMessage(token: string, n: PushNotice, unread: number | null) {
  const m = fcmMessage(token, n, unread).message
  return {
    to: token,
    title: m.notification.title,
    ...(m.notification.body ? { body: m.notification.body } : {}),
    data: m.data,
    sound: 'default',
    priority: 'high',
    channelId: m.android.notification.channel_id,
    ...(unread !== null ? { badge: unread } : {}),
  }
}

/** Expo's ticket for one message: a token gone for good is DeviceNotRegistered. */
export function expoVerdict(status: number, ticket: { status?: string; details?: { error?: string } } | undefined): 'ok' | 'gone' | 'retry' {
  if (status < 200 || status >= 300 || !ticket) return 'retry'
  if (ticket.status === 'ok') return 'ok'
  return ticket.details?.error === 'DeviceNotRegistered' ? 'gone' : 'retry'
}
