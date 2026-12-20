import { describe, expect, it } from 'vitest'
import { compareVersions, expoMessage, expoVerdict, fcmMessage, fcmVerdict, isExpoToken, pemOf, tooOld, type AppMinimums } from './push'

const min: AppMinimums = { android: '1.4.0', ios: '2.0', updateUrlAndroid: 'https://studioautopilot.in/app', updateUrlIos: null }

describe('app versions (0328)', () => {
  it('compares part by part', () => {
    expect(compareVersions('1.10', '1.9')).toBe(1)
    expect(compareVersions('1.2', '1.2.0')).toBe(0)
    expect(compareVersions('1.3.9', '1.4')).toBe(-1)
  })

  it('refuses only an app that names its platform and an older version', () => {
    expect(tooOld('android', '1.3.9', min)).toEqual({ min: '1.4.0', updateUrl: 'https://studioautopilot.in/app' })
    expect(tooOld('android', '1.4.0', min)).toBeNull()
    expect(tooOld('ios', '1.9', min)).toEqual({ min: '2.0', updateUrl: null })
    // The website, a script, a bad header: never refused.
    expect(tooOld(undefined, '0.1', min)).toBeNull()
    expect(tooOld('web', '0.1', min)).toBeNull()
    expect(tooOld('android', 'beta', min)).toBeNull()
    expect(tooOld('android', undefined, min)).toBeNull()
    expect(tooOld('android', '0.1', { ...min, android: null })).toBeNull()
  })
})

describe('phone push (0328)', () => {
  const n = { id: 'n1', title: 'New lead for you: Priya', body: 'Wedding · 14 Feb', type: 'crm_lead', entity_type: 'crm_lead', entity_id: 'l1', deep_link: '/my-leads?lead=l1', severity: 'info' }

  it('builds one FCM v1 message with the app data as strings and the badge', () => {
    const m = fcmMessage('tok', n, 3).message
    expect(m.token).toBe('tok')
    expect(m.notification).toEqual({ title: 'New lead for you: Priya', body: 'Wedding · 14 Feb' })
    expect(m.data).toEqual({ notification_id: 'n1', type: 'crm_lead', severity: 'info', entity_type: 'crm_lead', entity_id: 'l1', deep_link: '/my-leads?lead=l1' })
    expect(Object.values(m.data).every((v) => typeof v === 'string')).toBe(true)
    expect(m.apns.payload.aps).toEqual({ sound: 'default', badge: 3 })
    expect(m.android.notification.channel_id).toBe('alerts')
    expect(fcmMessage('t', { ...n, severity: 'critical', body: null }, null).message.android.notification.channel_id).toBe('urgent')
  })

  it('keeps a long title and body short', () => {
    const m = fcmMessage('t', { ...n, title: 'x'.repeat(500), body: 'y'.repeat(900) }, null).message
    expect(m.notification.title.length).toBe(120)
    expect(m.notification.body?.length).toBe(400)
  })

  it('reads what Firebase said', () => {
    expect(fcmVerdict(200, '')).toBe('ok')
    expect(fcmVerdict(404, '{"error":{"status":"NOT_FOUND","details":[{"errorCode":"UNREGISTERED"}]}}')).toBe('gone')
    expect(fcmVerdict(400, '{"error":{"status":"INVALID_ARGUMENT","message":"The registration token is not a valid FCM registration token"}}')).toBe('gone')
    expect(fcmVerdict(503, 'unavailable')).toBe('retry')
    expect(fcmVerdict(401, 'auth')).toBe('retry')
  })

  it('reads a private key written on one line', () => {
    expect(pemOf('-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----\\n')).toBe('-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----')
  })
})

describe('iPhone push through Expo', () => {
  const n = { id: 'n1', title: 'Hello', body: 'World', type: 't', entity_type: null, entity_id: null, deep_link: '/my-work?d=1', severity: 'info' }
  it('knows an Expo token from an FCM one', () => {
    expect(isExpoToken('ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]')).toBe(true)
    expect(isExpoToken('ExpoPushToken[abc]')).toBe(true)
    expect(isExpoToken('dQw4w9WgXcQ:APA91bH-some-fcm-token')).toBe(false)
  })
  it('sends the same words and data as the Android message, with the badge', () => {
    const m = expoMessage('ExponentPushToken[a]', n, 2)
    expect(m).toMatchObject({ to: 'ExponentPushToken[a]', title: 'Hello', body: 'World', sound: 'default', badge: 2, data: { notification_id: 'n1', deep_link: '/my-work?d=1' } })
  })
  it("reads Expo's ticket", () => {
    expect(expoVerdict(200, { status: 'ok' })).toBe('ok')
    expect(expoVerdict(200, { status: 'error', details: { error: 'DeviceNotRegistered' } })).toBe('gone')
    expect(expoVerdict(200, { status: 'error', details: { error: 'MessageRateExceeded' } })).toBe('retry')
    expect(expoVerdict(500, undefined)).toBe('retry')
  })
})
