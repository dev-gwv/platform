import { Hono, type Context } from 'hono'
import { wasenderConnectRequest, wasenderSettingsRequest } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { requireAuth } from '../../middleware/auth'
import { fail } from '../../middleware/errors'
import { withService } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { audit } from '../../lib/audit'
import { open, seal } from '../../lib/secret-box'
import { WasenderError, wasenderStatus, wasenderStatusWords, wasenderUser } from '../../lib/wasender'
import { markNumber } from '../../lib/studio-sender'
import { guard, token } from './shared'

/**
 * A studio's own WasenderAPI account (0346), under /whatsapp/wasender. The
 * studio pastes the API key of its Wasender session; the key is tried
 * against Wasender, sealed, and never sent back.
 */

/** Ask Wasender about a key: is the phone linked, and which number is it. Fails with its reason. */
async function readSession(key: string): Promise<{ phone: string; name: string | null }> {
  try {
    const status = await wasenderStatus(key)
    if (status !== 'connected') fail(422, wasenderStatusWords(status))
    const user = await wasenderUser(key)
    if (!user.phone) fail(422, 'Wasender did not say which number this is. Check that your WhatsApp is linked there, then try again.')
    return { phone: user.phone, name: user.name }
  } catch (e) {
    if (!(e instanceof WasenderError)) throw e
    fail(422, e.fault === 'key' ? `Wasender did not accept this key: ${e.message}` : e.message)
  }
}

export const wasenderRoutes = new Hono<AppEnv>()
  .use('*', requireAuth)

  // Connect, or put in a new key.
  .post('/connect', async (c: Context<AppEnv>) => {
    await guard(c, 'wasender')
    const parsed = wasenderConnectRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, parsed.error.issues[0]?.message ?? 'Paste your Wasender API key.')
    const auth = c.get('auth')
    const user = await readSession(parsed.data.api_key)
    const keyEnc = await seal(c.env, parsed.data.api_key)
    const saved = await attempt(
      c,
      'whatsapp.wasender_connect',
      () =>
        withService(c.env, async (sql) => {
          // What belonged to a Meta number does not carry over; a new key for
          // the same Wasender link keeps its webhook secret and its choices.
          await sql`delete from company_whatsapp_templates where company_id = ${auth.companyId}`
          return sql`
            insert into company_whatsapp (company_id, provider, phone_number_id, waba_id, display_phone, verified_name, access_token_enc,
                                          webhook_key, verify_token, via, status, new_leads, connected_by, checked_at)
            values (${auth.companyId}, 'wasender', ${user.phone}, null, ${`+${user.phone}`}, ${user.name}, ${keyEnc},
                    ${token()}, ${token()}, 'manual', 'connected', false, ${auth.userId}, now())
            on conflict (company_id) do update
              set provider = 'wasender', phone_number_id = excluded.phone_number_id, waba_id = null,
                  display_phone = excluded.display_phone, verified_name = excluded.verified_name,
                  access_token_enc = excluded.access_token_enc,
                  app_secret_enc = case when company_whatsapp.provider = 'wasender' then company_whatsapp.app_secret_enc end,
                  new_leads = case when company_whatsapp.provider = 'wasender' then company_whatsapp.new_leads else false end,
                  via = 'manual', status = 'connected', last_error = null, templates_synced_at = null,
                  connected_at = now(), connected_by = excluded.connected_by, checked_at = now()
            returning company_id`
        }),
      { onCode: (code) => (code === '23505' ? ('taken' as const) : undefined) },
    )
    if (saved === 'taken') fail(409, 'That WhatsApp number is already connected to another studio.')
    if (!saved) fail(400, 'We could not save the connection.')
    await audit(c, { action: 'whatsapp.connect', entityType: 'company', entityId: auth.companyId, after: { provider: 'wasender', phone: user.phone } })
    return c.body(null, 204)
  })

  // Look at the link again, now ("I have scanned the QR").
  .post('/check', async (c) => {
    await guard(c, 'wasender')
    const companyId = c.get('auth').companyId
    const rows = await attempt(c, 'whatsapp.wasender_read', () =>
      withService(c.env, (sql) => sql<{ access_token_enc: string }[]>`
        select access_token_enc from company_whatsapp where company_id = ${companyId} and provider = 'wasender'`),
    )
    if (!rows) fail(400, 'We could not read your connection.')
    if (!rows[0]) fail(404, 'Connect your Wasender account first.')
    let problem: string | null
    try {
      const status = await wasenderStatus(await open(c.env, rows[0].access_token_enc))
      problem = status === 'connected' ? null : wasenderStatusWords(status)
    } catch (e) {
      if (!(e instanceof WasenderError)) throw e
      // Wasender being down says nothing about the link.
      if (e.fault !== 'key') fail(422, e.message)
      problem = e.message
    }
    await markNumber(c.env, companyId, problem)
    if (problem) fail(422, problem)
    return c.body(null, 204)
  })

  // The webhook secret, and whether unknown numbers become leads.
  .patch('/', async (c) => {
    await guard(c, 'wasender')
    const parsed = wasenderSettingsRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, parsed.error.issues[0]?.message ?? 'Please check the details.')
    const companyId = c.get('auth').companyId
    const { webhook_secret: secret, new_leads: newLeads } = parsed.data
    const secretEnc = secret ? await seal(c.env, secret) : null
    const rows = await attempt(c, 'whatsapp.wasender_settings', () =>
      withService(c.env, (sql) => sql`
        update company_whatsapp
           set app_secret_enc = case when ${secret !== undefined} then ${secretEnc} else app_secret_enc end,
               new_leads = coalesce(${newLeads ?? null}::boolean, new_leads)
         where company_id = ${companyId} and provider = 'wasender' returning company_id`),
    )
    if (!rows) fail(400, 'We could not save that.')
    if (!rows.length) fail(404, 'Connect your Wasender account first.')
    await audit(c, {
      action: 'whatsapp.wasender_settings',
      entityType: 'company',
      entityId: companyId,
      after: { ...(secret === undefined ? {} : { webhook_secret: secret ? 'set' : 'removed' }), ...(newLeads === undefined ? {} : { new_leads: newLeads }) },
    })
    return c.body(null, 204)
  })
