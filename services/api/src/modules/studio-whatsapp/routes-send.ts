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
import { studioWork } from '../../lib/scope'
import { CUT_OFF_NOTE } from '../../lib/sender-stop'
import { MANAGERS } from './shared'

type Kind = 'lead' | 'invoice' | 'project' | 'terms' | 'test'

/**
 * Who may write to a person from the studio's own number.
 *
 * Row security on projects and clients is the whole studio's; the line that
 * keeps a photographer from a client's phone is drawn in the API (lib/scope.ts,
 * studioWork). So a project's client is written to only by those who see the
 * studio's work -- whoever runs projects or handles billing or money -- which
 * is also what lets an accounts person send the payment reminder they are
 * shown (25 Dec review: it was refused for want of projects.edit; the first
 * fix opened it to anyone who can view projects, which is every team member).
 * A lead is written to by whoever may change leads, as its other senders ask.
 */
export function mayMessage(c: Pick<Context<AppEnv>, 'get'>, kind: Kind): boolean {
  const auth = c.get('auth')
  switch (kind) {
    case 'lead':
      // The module too: a profile with CRM switched off can keep "crm.edit" in its set, and every
      // other lead sender sits behind requireModule('crm') as well.
      return auth.isOwner || (auth.access.hasModule('crm') && auth.access.hasAction('crm', 'edit'))
    case 'invoice':
      return auth.isOwner || auth.access.hasAction('billing', 'view')
    case 'project':
      return studioWork(c as Context<AppEnv>)
    case 'terms':
      // Terms made in the Terms Designer (0354): whoever may send them.
      return studioWork(c as Context<AppEnv>) && auth.access.hasAction('projects', 'edit')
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
    const followUp = parsed.data.sequence_send ?? null
    const auth = c.get('auth')
    if (!mayMessage(c, kind)) fail(403, 'You do not have access to this action.')

    const seen = await attempt(c, 'whatsapp.send_see', () =>
      withUser(c.env, auth.userId, async (sql) => {
        const [can] = await sql<{ ok: boolean }[]>`select crm_whatsapp_connected(get_current_company_id()) as ok`
        if (!can?.ok) return 'off' as const
        if (kind === 'test' || kind === 'terms') return { phone: null }
        const rows =
          kind === 'lead'
            ? await sql<{ phone: string | null; norm: string | null }[]>`select phone, phone_norm as norm from crm_leads where id = ${id}`
            : kind === 'invoice'
              ? // The same client the Money lists show: the invoice's own, else its project's.
                await sql<{ phone: string | null }[]>`
                  select cl.phone from invoices i
                    left join projects pj on pj.id = i.project_id
                    left join clients cl on cl.id = coalesce(i.client_id, pj.client_id)
                   where i.id = ${id}`
              : await sql<{ phone: string | null }[]>`
                  select cl.phone from projects p left join clients cl on cl.id = p.client_id where p.id = ${id}`
        return rows[0] ?? ('missing' as const)
      }),
    )
    if (!seen) fail(400, 'We could not read who this is for.')
    // What went to a client is the server's own table (0354), so it is read by the caller's studio.
    const terms =
      kind === 'terms' && typeof seen === 'object'
        ? await attempt(c, 'whatsapp.send_terms', async () =>
            (await withService(c.env, (sql) => sql<{ phone: string | null }[]>`
              select client_phone as phone from terms_design_sends
               where id = ${id} and company_id = ${auth.companyId} and stopped_at is null`))[0] ?? ('missing' as const))
        : undefined
    if (terms === null) fail(400, 'We could not read who this is for.')
    if (terms === 'missing') fail(404, 'We could not find who this is for.')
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
    // As typed first ("098765 43210" is a number to wa.me too), then as the lead is matched by.
    const norm = 'norm' in seen ? seen.norm : null
    const to = kind === 'test' ? number.n.phone_number_id : (waNumber(terms ? terms.phone : seen.phone) ?? (norm ? waNumber(`+${norm}`) : null))
    if (!to) fail(422, 'There is no mobile number to send this to.')

    // A follow-up from Send now is taken off the list ('sending') before it
    // goes, so two people (or two taps) cannot both send it. It is 'sent' only
    // once the message has gone, and back in Send now if nothing went. If this
    // process dies in between, the next start says so on the row
    // (releaseStranded), like any other message cut off mid-send.
    let cadence: string | null = null
    if (followUp) {
      const claimed = await attempt(c, 'whatsapp.send_claim', () =>
        withUser(c.env, auth.userId, (sql) => sql<{ name: string | null }[]>`
          update crm_sequence_sends s
             set status = 'sending', error = null
           where s.id = ${followUp} and s.lead_id = ${id} and s.channel = 'whatsapp' and s.status = 'manual'
          returning (select ca.name from crm_cadences ca where ca.id = s.cadence_id) as name`),
      )
      if (!claimed) fail(400, 'We could not read that follow-up.')
      if (!claimed.length) {
        // Someone else is sending it this second, and that may yet fail: the box stays open with what was typed (409).
        const [now] = (await attempt(c, 'whatsapp.send_claim_state', () =>
          withUser(c.env, auth.userId, (sql) => sql<{ status: string }[]>`
            select status from crm_sequence_sends where id = ${followUp} and lead_id = ${id} and channel = 'whatsapp'`),
        )) ?? []
        if (now?.status === 'sending') fail(409, 'Someone is sending this one right now. Try again in a moment.')
        // Sent, skipped or gone: nothing is left to send, so the box closes on this one (410).
        fail(410, 'That follow-up is not waiting to be sent any more.')
      }
      cadence = claimed[0]!.name
    }
    // Also when a new process's sweep got to the row first (a rolling deploy).
    const giveBack = async () => {
      if (!followUp) return
      await withService(c.env, (sql) => sql`
        update crm_sequence_sends set status = 'manual', error = null
         where id = ${followUp} and company_id = ${auth.companyId}
           and (status = 'sending' or (status = 'failed' and error = ${CUT_OFF_NOTE}))`).catch(() => null)
    }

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
          return {
            problem: e.fault === 'slow' ? `Your Wasender plan sends one message at a time. Try again in ${inWords(e.retryAfter)}.` : e.message,
            fault: e.fault,
          }
        throw e
      }
    }).catch(async (e: unknown) => {
      // attempt() itself throws for a dropped connection (a 503): the follow-up still goes back.
      await giveBack()
      throw e
    })
    // Wasender never answered: the message may have gone. A follow-up is then NOT offered again in
    // Send now (anyone could tap it and the lead would get it twice): it is marked not sent with the
    // reason, as the automatic sender does, and the box closes (410).
    if (sent && 'problem' in sent && sent.fault === 'unsure' && followUp) {
      await withService(c.env, (sql) => sql`
        update crm_sequence_sends set status = 'failed', error = ${sent.problem}
         where id = ${followUp} and company_id = ${auth.companyId}
           and (status = 'sending' or (status = 'failed' and error = ${CUT_OFF_NOTE}))`).catch(() => null)
      fail(410, sent.problem)
    }
    if (!sent || 'problem' in sent) await giveBack()
    if (!sent) fail(400, 'WhatsApp did not take the message. Use Open WhatsApp instead.')
    if ('problem' in sent) fail(409, sent.problem ?? 'WhatsApp did not take the message.')

    // It has gone. Nothing below may say otherwise, or it would be sent twice.
    if (followUp) {
      // By id alone, as the automatic sender writes its results: whatever the row was turned into meanwhile, it went.
      await withService(c.env, (sql) => sql`
        update crm_sequence_sends
           set status = 'sent', sent_at = now(), done_by = null, error = null, delivery = 'sent', provider_id = ${sent.id || null}
         where id = ${followUp} and company_id = ${auth.companyId}`).catch(() => null)
    }
    await holdNumber(c.env, auth.companyId, PATIENCE_S)
    // A follow-up is always kept, with the words that really went.
    if (kind === 'lead' && (keep || followUp)) {
      await attempt(c, 'whatsapp.send_keep', () =>
        withService(c.env, (sql) => recordReply(sql, auth.companyId, id!, auth.userId, text, 'whatsapp', cadence ?? 'WhatsApp message')),
      ).catch(() => null)
    }
    await audit(c, {
      action: 'whatsapp.send',
      entityType: kind === 'lead' ? 'crm_lead' : kind === 'test' ? 'company' : kind,
      entityId: id ?? auth.companyId,
    })
    // `follow_up` tells the page the follow-up was marked here, so it does not mark it again.
    return c.json({ ok: true, ...(followUp ? { follow_up: true } : {}) })
  })
