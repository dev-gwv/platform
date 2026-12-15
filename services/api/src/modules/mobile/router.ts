import { Hono } from 'hono'
import { appConfig, appSettings, appStatus } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { requireAuth } from '../../middleware/auth'
import { requirePlatformAdmin } from '../../middleware/permissions'
import { fail } from '../../middleware/errors'
import { attempt } from '../../lib/attempt'
import { audit } from '../../lib/audit'
import { appMinimums, pushConfigured, pushCounts, saveAppMinimums } from '../../lib/push-store'

/**
 * 0328: native phone apps. GET /public/app-config is what an app reads on
 * start (and is open to an app too old for everything else); Platform -> Help
 * console sets the oldest versions allowed and shows how push is doing.
 */
export const publicMobileRouter = new Hono<AppEnv>().get('/app-config', async (c) => {
  const m = await attempt(c, 'public.app_config', () => appMinimums(c.env))
  if (!m) fail(503, 'Try again in a moment.')
  return c.json(appConfig.parse({
    min_version: { android: m.android, ios: m.ios },
    update_url: { android: m.updateUrlAndroid, ios: m.updateUrlIos },
    push: pushConfigured(c.env),
  }))
})

export const platformMobileRouter = new Hono<AppEnv>()
  .use('/apps', requireAuth, requirePlatformAdmin())

  .get('/apps', async (c) => {
    const [m, n] = await Promise.all([
      attempt(c, 'platform.apps', () => appMinimums(c.env)),
      attempt(c, 'platform.apps_counts', () => pushCounts(c.env)),
    ])
    if (!m || !n) fail(400, 'We could not read the app settings.')
    return c.json(appStatus.parse({
      min_android: m.android,
      min_ios: m.ios,
      update_url_android: m.updateUrlAndroid,
      update_url_ios: m.updateUrlIos,
      push_ready: pushConfigured(c.env),
      google_mobile_ready: !!(c.env.GOOGLE_MOBILE_CLIENT_IDS ?? '').trim(),
      ...n,
    }))
  })

  .put('/apps', async (c) => {
    const parsed = appSettings.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, parsed.error.issues[0]?.message ?? 'Please check the versions.')
    const d = parsed.data
    const done = await attempt(c, 'platform.apps_save', () =>
      saveAppMinimums(c.env, { android: d.min_android, ios: d.min_ios, updateUrlAndroid: d.update_url_android, updateUrlIos: d.update_url_ios }).then(() => true),
    )
    if (!done) fail(400, 'We could not save that.')
    await audit(c, { action: 'platform.app_versions', entityType: 'platform_settings', after: { android: d.min_android, ios: d.min_ios } })
    return c.json({ ok: true })
  })
