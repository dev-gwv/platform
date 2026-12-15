import { z } from 'zod'

/** 0328: what a native phone app sends and reads (docs/mobile-api.md). */
const version = z.string().trim().regex(/^\d{1,4}(\.\d{1,4}){0,3}$/, 'A version like 1.4.2.')

/** A phone's Firebase token, after sign-in and whenever Firebase gives a new one. */
export const registerDeviceRequest = z.object({
  token: z.string().trim().min(20).max(4096),
  platform: z.enum(['android', 'ios']),
  app_version: version.nullable().default(null),
})
export type RegisterDeviceRequest = z.infer<typeof registerDeviceRequest>

export const forgetDeviceRequest = z.object({ token: z.string().trim().min(20).max(4096) })

/** GET /public/app-config: the oldest version each platform may run, and where to update. */
export const appConfig = z.object({
  min_version: z.object({ android: z.string().nullable(), ios: z.string().nullable() }),
  update_url: z.object({ android: z.string().nullable(), ios: z.string().nullable() }),
  push: z.boolean(),
})
export type AppConfig = z.infer<typeof appConfig>

/** Platform -> Help console: the minimum versions, and how push is doing. */
export const appSettings = z.object({
  min_android: version.nullable(),
  min_ios: version.nullable(),
  update_url_android: z.string().trim().regex(/^https:\/\//, 'An https:// link.').nullable(),
  update_url_ios: z.string().trim().regex(/^https:\/\//, 'An https:// link.').nullable(),
})
export type AppSettings = z.infer<typeof appSettings>

export const appStatus = appSettings.extend({
  push_ready: z.boolean(),
  google_mobile_ready: z.boolean(),
  phones: z.object({ android: z.number(), ios: z.number() }),
  queued: z.number(),
  sent_24h: z.number(),
  failed_24h: z.number(),
})
export type AppStatus = z.infer<typeof appStatus>
