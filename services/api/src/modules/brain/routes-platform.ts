import { Hono } from 'hono'
import { brainPlatformSettings, saveBrainPlatformRequest } from '@ipc/contracts'
import type { Context } from 'hono'
import type { AppEnv } from '../../context'
import { attempt } from '../../lib/attempt'
import { audit } from '../../lib/audit'
import { withService } from '../../lib/db'
import { requireAuth } from '../../middleware/auth'
import { fail } from '../../middleware/errors'
import { requirePlatformAdmin } from '../../middleware/permissions'

async function answer(c: Context<AppEnv>) {
  const row = await attempt(c, 'platform.brain', () =>
    withService(c.env, async (sql) => {
      const [r] = await sql`
        with d as (select date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata' as today),
             u as (select * from brain_usage where started_at >= now() - interval '30 days'
                    and not exists (select 1 from companies c where c.id = brain_usage.company_id and c.hidden))
        select s.brain_enabled, s.brain_model, s.brain_daily_questions, s.brain_daily_usd::float8 as brain_daily_usd,
               (select coalesce(sum(cost_micros), 0)::float8 / 1000000 from u, d where u.started_at >= d.today) as spent_today_usd,
               (select coalesce(sum(cost_micros), 0)::float8 / 1000000 from u) as spent_30_days_usd,
               (select count(*)::int from u) as questions_30_days,
               (select count(distinct company_id)::int from u) as studios_30_days,
               (select count(*)::int from studio_ai where is_on
                  and not exists (select 1 from companies c where c.id = studio_ai.company_id and c.hidden)) as own_key_studios
          from platform_settings s limit 1`
      return r ?? null
    }),
  )
  if (!row) fail(400, 'We could not load the brain settings.')
  return c.json(brainPlatformSettings.parse({ ...row, ready: !!c.env.ANTHROPIC_API_KEY }))
}

/** Platform → Help console: the switch, the model and what the brain may cost us. */
export const platformBrainRouter = new Hono<AppEnv>()
  .use('*', requireAuth, requirePlatformAdmin())
  .get('/brain', answer)
  .put('/brain', async (c) => {
    const p = saveBrainPlatformRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!p.success) fail(422, p.error.issues[0]?.message ?? 'Please check the settings.')
    const d = p.data
    const ok = await attempt(c, 'platform.brain_save', () =>
      withService(c.env, (sql) => sql`
        update platform_settings set brain_enabled = ${d.brain_enabled}, brain_model = ${d.brain_model},
               brain_daily_questions = ${d.brain_daily_questions}, brain_daily_usd = ${d.brain_daily_usd}`))
    if (!ok) fail(400, 'We could not save that.')
    await audit(c, { action: 'platform.brain_save', entityType: 'platform_settings', after: d })
    return answer(c)
  })
