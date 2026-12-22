import Constants from 'expo-constants'
import * as Device from 'expo-device'
import * as Notifications from 'expo-notifications'
import { Platform } from 'react-native'
import { api } from './api'
import { APP_VERSION } from './config'

/**
 * Phone push (0328, docs/mobile-api.md):
 *   - Android: expo-notifications' device token *is* the FCM token; the
 *     server sends to Firebase directly.
 *   - iPhone: an Expo push token (needs the Expo project id from `eas init`);
 *     the server sends through Expo's push service, which holds the Apple
 *     push key (uploaded with `eas credentials`). No Firebase on iOS.
 */

// A notification that arrives while the app is open shows as a banner too.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: true }),
})

let registered: string | null = null

/** Channels first: on Android 13+ the permission prompt waits for one (Expo docs). */
async function makeChannels() {
  if (Platform.OS !== 'android') return
  await Notifications.setNotificationChannelAsync('alerts', { name: 'Alerts', importance: Notifications.AndroidImportance.HIGH })
  await Notifications.setNotificationChannelAsync('urgent', { name: 'Urgent', importance: Notifications.AndroidImportance.MAX })
}

/** The Expo project id written by `eas init` (app.json extra.eas.projectId). */
const projectId = (): string | null =>
  ((Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId ?? null) || null

/** This phone's token for the server: FCM on Android, Expo's on iPhone. */
async function tokenForServer(): Promise<string | null> {
  if (Platform.OS === 'android') {
    const { data } = await Notifications.getDevicePushTokenAsync()
    return typeof data === 'string' ? data : null
  }
  const id = projectId()
  if (!id) return null
  return (await Notifications.getExpoPushTokenAsync({ projectId: id })).data
}

/** Ask once, then register this phone's token for the signed-in person and studio. */
export async function registerForPush(): Promise<'registered' | 'denied' | 'unsupported'> {
  if (!Device.isDevice || (Platform.OS !== 'android' && Platform.OS !== 'ios')) return 'unsupported'
  await makeChannels()
  const now = await Notifications.getPermissionsAsync()
  const granted = now.granted || (await Notifications.requestPermissionsAsync()).granted
  if (!granted) return 'denied'
  const token = await tokenForServer()
  if (!token) return 'unsupported'
  await api.request('/me/devices', { method: 'POST', body: { token, platform: Platform.OS === 'ios' ? 'ios' : 'android', app_version: APP_VERSION } })
  registered = token
  return 'registered'
}

/** Firebase can hand out a new token at any time: register that one too. */
export function watchPushToken(): () => void {
  const sub = Notifications.addPushTokenListener((t) => {
    if (Platform.OS !== 'android' || typeof t.data !== 'string') return
    registered = t.data
    void api.request('/me/devices', { method: 'POST', body: { token: t.data, platform: 'android', app_version: APP_VERSION } }).catch(() => undefined)
  })
  return () => sub.remove()
}

/**
 * Signing out: this phone stops getting this person's alerts. The token is
 * asked for again when this launch never registered (it was offline then), so
 * a phone registered on an earlier launch is still taken off (audit, 22 Dec).
 */
export async function forgetPush(): Promise<void> {
  const token = registered ?? (Device.isDevice ? await tokenForServer().catch(() => null) : null)
  registered = null
  if (!token) return
  await api.request('/me/devices', { method: 'DELETE', body: { token } })
}

/** The website path a tapped alert should open (the bell's deep_link), if any. */
export function pathOfResponse(r: Notifications.NotificationResponse | null): string | null {
  const data = r?.notification.request.content.data as Record<string, unknown> | undefined
  const link = typeof data?.deep_link === 'string' ? data.deep_link : null
  return link && link.startsWith('/') && !link.startsWith('//') ? link : null
}
