import { Hono, type Context } from 'hono'
import { fbExchangeRequest, instagramAccount, instagramConnectRequest, instagramReplyRequest, instagramStatus, leadInstagram } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { requireAuth } from '../../middleware/auth'
import { requireAction } from '../../middleware/permissions'
import { fail } from '../../middleware/errors'
import { uuidParam } from '../../lib/params'
import { withService, withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { audit } from '../../lib/audit'
import { open, seal, secretBoxReady } from '../../lib/secret-box'
import { GRAPH_VERSION } from '../../lib/whatsapp'
import { MetaError, exchangeUserCode, installOnPage, unsubscribePage } from '../../lib/meta'
import { readInstagramAccounts, replyOnInstagram, type FoundInstagram } from '../../lib/instagram'

/**
 * The studio's own Instagram (0342), under /instagram. Its own sign-in with
 * its own permissions, apart from lead ads, so nothing the lead-ads approval
 * covers can change with it. Off for every studio until the platform switches
 * instagram_dm on for it.
 */
const MANAGERS = new Set(['super_admin', 'admin'])
const SCOPES = 'pages_show_list,pages_manage_metadata,pages_read_engagement,business_management,instagram_basic,instagram_manage_messages'

const redirectUri = (env: AppEnv['Bindings']) => `${(env.APP_URL ?? '').replace(/\/+$/, '')}/settings/whatsapp`

export function instagramConnectUrl(env: Pick<AppEnv['Bindings'], 'META_APP_ID' | 'META_APP_SECRET' | 'APP_URL' | 'META_INSTAGRAM_CONFIG_ID'>): string | null {
  if (!env.META_APP_ID || !env.META_APP_SECRET || !env.APP_URL) return null
  const base =
    `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth?client_id=${encodeURIComponent(env.META_APP_ID)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri(env as AppEnv['Bindings']))}`
  return env.META_INSTAGRAM_CONFIG_ID
    ? `${base}&config_id=${encodeURIComponent(env.META_INSTAGRAM_CONFIG_ID)}&response_type=code&override_default_response_type=true&auth_type=rerequest`
    : `${base}&scope=${encodeURIComponent(SCOPES)}&auth_type=rerequest`
}

async function entitled(c: Context<AppEnv>): Promise<boolean> {
  const rows = await attempt(c, 'instagram.entitled', () =>
    withUser(c.env, c.get('auth').userId, (sql) => sql<{ ok: boolean }[]>`select company_can(get_current_company_id(), 'instagram_dm') as ok`),
  )
  return !!rows?.[0]?.ok
}
async function guard(c: Context<AppEnv>) {
  if (!MANAGERS.has(c.get('auth').role)) fail(403, 'Only the owner or an admin can change this.')
  if (!(await entitled(c))) fail(403, 'Instagram messages are not switched on for your studio yet.')
  if (!secretBoxReady(c.env)) fail(503, 'Instagram connections are not set up on this server yet.')
}

const accounts = (c: Context<AppEnv>) =>
  withService(c.env, (sql) => sql`
    select ig_user_id, username, page_name, is_connected, last_error, connected_at
      from company_instagram where company_id = ${c.get('auth').companyId}
     order by is_connected desc, username`)

/** Connect one found account: the app goes on its Page, and a former one lets go. */
async function connect(c: Context<AppEnv>, igUserId: string) {
  const companyId = c.get('auth').companyId
  const rows = await attempt(c, 'instagram.connect_read', () =>
    withService(c.env, (sql) => sql<{ page_id: string; token_enc: string; leads: boolean; taken: boolean }[]>`
      select a.page_id, a.token_enc,
             exists (select 1 from fb_pages p where p.page_id = a.page_id and p.webhook_subscribed) as leads,
             exists (select 1 from company_instagram o where o.ig_user_id = a.ig_user_id and o.is_connected and o.company_id <> a.company_id) as taken
        from company_instagram a where a.company_id = ${companyId} and a.ig_user_id = ${igUserId}`),
  )
  const a = rows?.[0]
  if (!a) fail(404, 'Connect with Instagram first, then pick the account.')
  if (a.taken) fail(409, 'That Instagram account is connected to another studio. Disconnect it there first.')
  // A page keeps one list of subscriptions: one already sending leads is left as it is.
  if (!a.leads) {
    try {
      await installOnPage(await open(c.env, a.token_enc), a.page_id)
    } catch (e) {
      fail(422, e instanceof MetaError ? `Facebook said: ${e.message}` : 'We could not reach Facebook. Please try again.')
    }
  }
  const done = await attempt(c, 'instagram.connect', () =>
    withService(c.env, async (sql) => {
      await sql`update company_instagram set is_connected = false where company_id = ${companyId} and is_connected and ig_user_id <> ${igUserId}`
      await sql`update company_instagram set is_connected = true, connected_at = now(), last_error = null where company_id = ${companyId} and ig_user_id = ${igUserId}`
      // The accounts not picked are access held for nothing.
      await sql`delete from company_instagram where company_id = ${companyId} and not is_connected`
      return true
    }),
  )
  if (!done) fail(400, 'We could not connect that account.')
  await audit(c, { action: 'instagram.connect', entityType: 'company', entityId: companyId, after: { ig_user_id: igUserId } })
}

export const instagramRouter = new Hono<AppEnv>()
  .use('*', requireAuth)

  .get('/', async (c) => {
    const on = await entitled(c)
    const list = on ? await attempt(c, 'instagram.status', () => accounts(c)) : []
    if (!list) fail(400, 'We could not load your Instagram connection.')
    return c.json(
      instagramStatus.parse({
        entitled: on,
        ready: secretBoxReady(c.env) && !!instagramConnectUrl(c.env),
        connect_url: on && MANAGERS.has(c.get('auth').role) ? instagramConnectUrl(c.env) : null,
        accounts: instagramAccount.array().parse(list),
      }),
    )
  })

  // Back from Facebook with a code: keep the accounts found; one alone is connected at once.
  .post('/exchange', async (c) => {
    await guard(c)
    const { META_APP_ID: appId, META_APP_SECRET: secret } = c.env
    if (!appId || !secret) fail(503, 'Instagram connections are not set up on this server yet.')
    const parsed = fbExchangeRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, 'Facebook did not finish the connection. Please try again.')
    let found: FoundInstagram[]
    try {
      found = await readInstagramAccounts(await exchangeUserCode(appId, secret, parsed.data.code, redirectUri(c.env)))
    } catch (e) {
      fail(422, e instanceof MetaError ? `Facebook said: ${e.message}` : 'We could not reach Facebook. Please try again.')
    }
    if (!found.length) fail(422, 'No Instagram professional account was found on your Pages. Join your Instagram to your Facebook Page, then try again.')
    const auth = c.get('auth')
    const sealed = await Promise.all(found.map((f) => seal(c.env, f.access_token)))
    const saved = await attempt(c, 'instagram.save', () =>
      withService(c.env, async (sql) => {
        await sql`delete from company_instagram where company_id = ${auth.companyId} and not is_connected`
        for (const [i, f] of found.entries()) {
          await sql`
            insert into company_instagram (company_id, ig_user_id, username, page_id, page_name, token_enc, found_by)
            values (${auth.companyId}, ${f.ig_user_id}, ${f.username}, ${f.page_id}, ${f.page_name}, ${sealed[i]!}, ${auth.userId})
            on conflict (company_id, ig_user_id) do update
              set username = excluded.username, page_id = excluded.page_id, page_name = excluded.page_name,
                  token_enc = excluded.token_enc, found_by = excluded.found_by, found_at = now(), last_error = null`
        }
        return true
      }),
    )
    if (!saved) fail(400, 'We could not save your Instagram account.')
    if (found.length === 1) await connect(c, found[0]!.ig_user_id)
    return c.json({ ok: true as const, found: found.length })
  })

  .post('/connect', async (c) => {
    await guard(c)
    const parsed = instagramConnectRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, 'Pick an Instagram account.')
    await connect(c, parsed.data.ig_user_id)
    return c.json({ ok: true as const })
  })

  // Forget everything we hold. Leads and their messages stay.
  .post('/disconnect', async (c) => {
    if (!MANAGERS.has(c.get('auth').role)) fail(403, 'Only the owner or an admin can change this.')
    const companyId = c.get('auth').companyId
    const held = await attempt(c, 'instagram.disconnect', () =>
      withService(c.env, (sql) => sql<{ page_id: string; token_enc: string; is_connected: boolean; leads: boolean }[]>`
        delete from company_instagram a where a.company_id = ${companyId}
        returning a.page_id, a.token_enc, a.is_connected,
                  exists (select 1 from fb_pages p where p.page_id = a.page_id and p.webhook_subscribed) as leads`),
    )
    if (!held) fail(400, 'We could not disconnect. Please try again.')
    for (const h of held) {
      // The Page's lead ads stay connected: only a page nothing else uses lets the app go.
      if (!h.is_connected || h.leads) continue
      const token = await open(c.env, h.token_enc).catch(() => null)
      if (token) await unsubscribePage(token, h.page_id).catch(() => undefined)
    }
    await audit(c, { action: 'instagram.disconnect', entityType: 'company', entityId: companyId })
    return c.json({ ok: true as const })
  })

  .get('/leads/:id', requireAction('crm', 'view'), async (c) => {
    const id = uuidParam(c)
    const rows = await attempt(c, 'instagram.lead', () =>
      withUser(c.env, c.get('auth').userId, (sql) => sql`
        select s.username, s.last_in_at, s.can_reply from crm_leads l, crm_lead_instagram_state(l.id) s where l.id = ${id}`),
    )
    if (!rows) fail(400, 'We could not read this lead.')
    return c.json({ instagram: rows[0] ? leadInstagram.parse(rows[0]) : null })
  })

  .post('/leads/:id/reply', requireAction('crm', 'edit'), async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    const parsed = instagramReplyRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, parsed.error.issues[0]?.message ?? 'There is no message to send.')
    const seen = await attempt(c, 'instagram.reply_see', () =>
      withUser(c.env, auth.userId, async (sql) => (await sql`select 1 from crm_leads where id = ${id}`).length > 0),
    )
    if (!seen) fail(404, 'That lead was not found.')
    const out = await attempt(c, 'instagram.reply', () =>
      withService(c.env, (sql) => replyOnInstagram(c.env, sql, auth.companyId, id, auth.userId, parsed.data.text)),
    )
    if (!out) fail(400, 'We could not send it. Please try again.')
    if (!out.ok) {
      if (out.reason === 'closed') fail(409, 'Instagram lets you answer within 24 hours of their last message. Open Instagram to write to them.')
      if (out.reason === 'not_connected') fail(409, 'Your Instagram is not connected.')
      fail(422, `Instagram said: ${out.message}`)
    }
    await audit(c, { action: 'lead.instagram_reply', entityType: 'crm_lead', entityId: id })
    return c.json({ ok: true as const })
  })
