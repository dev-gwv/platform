import { Hono, type Context } from 'hono'
import { waNumber } from '@ipc/domain'
import { whatsappSendRequest } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { requireAuth } from '../../middleware/auth'
import { rateLimit } from '../../middleware/security'
import { fail } from '../../middleware/errors'
import { withService, withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { audit } from '../../lib/audit'
import { recordReply } from '../../lib/lead-reply'
import { holdNumber, sendStudioText, studioNumber } from '../../lib/studio-sender'
import { WasenderError } from '../../lib/wasender'
import { MANAGERS } from './shared'

type Kind = 'lead' | 'invoice' | 'project' | 'test'

/** The same right each screen's own WhatsApp button asks for. */
function mayMessage(c: Context<AppEnv>, kind: Kind): boolean {
  const auth = c.get('auth')
  switch (kind) {
    case 'lead':
      return auth.isOwner || auth.access.hasAction('crm', 'edit')
    case 'invoice':
      return auth.isOwner || auth.access.hasAction('billing', 'view')
    case 'project':
      return auth.isOwner || auth.access.hasAction('projects', 'edit')
    case 'test':
      return MANAGERS.has(auth.role)
  }
}

/** A person waits this long for Wasender's own "one every 5 seconds"; longer is said, not waited for. */
const PATIENCE_S = 6

const inWords = (s: number) =>
  s < 90 ? `${s} seconds` : s < 5400 ? `${Math.ceil(s / 60)} minutes` : `${Math.ceil(s / 3600)} hours`

/**
 * One message a person wrote and pressed Send on, from the studio's own
 * number (0346). The number it goes to is read here, from the lead, the
 * invoice or the project, with the caller's own rights.
 */
export const whatsappSendRoutes = new Hono<AppEnv>()
  .use('*', requireAuth)
  .post('/', rateLimit({ windowMs: 60_000, limit: 20 }), async (c) => {
    const parsed = whatsappSendRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) fail(422, parsed.error.issues[0]?.message ?? 'Please check the message.')
    const { kind, text, keep } = parsed.data
    const id = parsed.data.id ?? null
    const auth = c.get('auth')
    if (!mayMessage(c, kind)) fail(403, 'You do not have access to this action.')

    const seen = await attempt(c, 'whatsapp.send_see', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const [can] = await sql<{ ok: boolean }[]>`select crm_whatsapp_connected(get_current_company_id()) as ok`
        if (!can?.ok) return 'off' as const
        if (kind === 'test') return { phone: null }
        const rows =
          kind === 'lead'
            ? await sql<{ phone: string | null }[]>`select '+' || phone_norm as phone from crm_leads where id = ${id}`
            : kind === 'invoice'
              ? await sql<{ phone: string | null }[]>`
                  select cl.phone from invoices i left join clients cl on cl.id = i.client_id where i.id = ${id}`
              : await sql<{ phone: string | null }[]>`
                  select cl.phone from projects p left join clients cl on cl.id = p.client_id where p.id = ${id}`
        return rows[0] ?? ('missing' as const)
      }),
    )
    if (!seen) fail(400, 'We could not read who this is for.')
    if (seen === 'off') fail(409, 'Your WhatsApp number is not connected. Use Open WhatsApp instead.')
    if (seen === 'missing') fail(404, 'We could not find who this is for.')

    const number = await attempt(c, 'whatsapp.send_number', () =>
      withService(c.env, async (sql) => {
        const n = await studioNumber(sql, auth.companyId)
        if (!n || n.provider === 'wasender') return { n, open: true }
        // Meta's number may write first only with a template; plain text needs their open 24 hours.
        const [w] = kind === 'lead' ? await sql<{ ok: boolean }[]>`select crm_whatsapp_can_send(${auth.companyId}, ${id}, false) as ok` : []
        return { n, open: !!w?.ok }
      }),
    )
    if (!number?.n) fail(409, 'Your WhatsApp number is not connected. Use Open WhatsApp instead.')
    if (!number.open) fail(409, 'WhatsApp only lets your number write first within 24 hours of their last message. Use Open WhatsApp instead.')
    const to = kind === 'test' ? number.n.phone_number_id : waNumber(seen.phone)
    if (!to) fail(422, 'There is no mobile number to send this to.')

    const send = () => sendStudioText(c.env, number.n!, to, text)
    const sent = await attempt(c, 'whatsapp.send', async () => {
      try {
        try {
          return { id: (await send()).message_id }
        } catch (e) {
          if (!(e instanceof WasenderError) || e.fault !== 'slow' || e.retryAfter > PATIENCE_S) throw e
          await new Promise((r) => setTimeout(r, e.retryAfter * 1000))
          return { id: (await send()).message_id }
        }
      } catch (e) {
        // Wasender's reason is the useful one; anything else is logged and said plainly.
        if (e instanceof WasenderError)
          return { problem: e.fault === 'slow' ? `Your Wasender plan sends one message at a time. Try again in ${inWords(e.retryAfter)}.` : e.message }
        throw e
      }
    })
    if (!sent) fail(400, 'WhatsApp did not take the message. Use Open WhatsApp instead.')
    if ('problem' in sent) fail(409, sent.problem ?? 'WhatsApp did not take the message.')

    // It has gone. Nothing below may say otherwise, or it would be sent twice.
    await holdNumber(c.env, auth.companyId, PATIENCE_S)
    if (kind === 'lead' && keep) {
      await attempt(c, 'whatsapp.send_keep', () =>
        withService(c.env, (sql) => recordReply(sql, auth.companyId, id!, auth.userId, text, 'whatsapp', 'WhatsApp message')),
      ).catch(() => null)
    }
    await audit(c, {
      action: 'whatsapp.send',
      entityType: kind === 'lead' ? 'crm_lead' : kind === 'test' ? 'company' : kind,
      entityId: id ?? auth.companyId,
    })
    return c.json({ ok: true })
  })
