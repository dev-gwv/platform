import * as Device from 'expo-device'
import * as Notifications from 'expo-notifications'
import { Platform } from 'react-native'
import { api } from './api'
import { APP_VERSION } from './config'

/**
 * Phone push (0328, docs/mobile-api.md). The server sends through Firebase
 * Cloud Messaging, so it needs this phone's FCM token:
 *   - Android: expo-notifications' device token *is* the FCM token.
 *   - iPhone: it is an Apple (APNs) token, which FCM cannot use. iPhone push
 *     waits for Firebase's iOS setup (@react-native-firebase/messaging and
 *     GoogleService-Info.plist), Phase 1's one open item; until then an
 *     iPhone does not register, and alerts stay in the app's bell.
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

/** Ask once, then register this phone's token for the signed-in person and studio. */
export async function registerForPush(): Promise<'registered' | 'denied' | 'unsupported'> {
  if (!Device.isDevice || Platform.OS !== 'android') return 'unsupported'
  await makeChannels()
  const now = await Notifications.getPermissionsAsync()
  const granted = now.granted || (await Notifications.requestPermissionsAsync()).granted
  if (!granted) return 'denied'
  const { data } = await Notifications.getDevicePushTokenAsync()
  const token = typeof data === 'string' ? data : null
  if (!token) return 'unsupported'
  await api.request('/me/devices', { method: 'POST', body: { token, platform: 'android', app_version: APP_VERSION } })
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

/** Signing out: this phone stops getting this person's alerts. */
export async function forgetPush(): Promise<void> {
  if (!registered) return
  const token = registered
  registered = null
  await api.request('/me/devices', { method: 'DELETE', body: { token } })
}

/** The website path a tapped alert should open (the bell's deep_link), if any. */
export function pathOfResponse(r: Notifications.NotificationResponse | null): string | null {
  const data = r?.notification.request.content.data as Record<string, unknown> | undefined
  const link = typeof data?.deep_link === 'string' ? data.deep_link : null
  return link && link.startsWith('/') && !link.startsWith('//') ? link : null
}
