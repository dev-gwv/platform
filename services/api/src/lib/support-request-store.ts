import { normalizePhoneForWhatsApp, type SupportRequest } from '@ipc/contracts'
import type { Env } from '../context'
import { withService } from './db'
import { postToGroup, ticketLink } from './support-ticket-store'
import { FORMS_PER_DAY, isUrgent, urgentPost } from './support-request'

/**
 * The Book a support call form (0318): a ticket before the booking. Rules in
 * ./support-request.ts.
 */

export type SaveRequestResult = { ok: true; id: string; posted: boolean } | { ok: false; status: 404 | 429; error: string }

export async function saveSupportRequest(
  env: Env,
  who: { userId: string; companyId: string; displayName: string; email: string },
  req: SupportRequest,
): Promise<SaveRequestResult> {
  const saved = await withService(env, async (sql): Promise<SaveRequestResult | { ok: true; id: string; post: string | null }> => {
    // Only a picture this person just uploaded to their own studio rides along.
    if (req.screenshot_file_id) {
      const [f] = await sql`
        select id from files where id = ${req.screenshot_file_id} and company_id = ${who.companyId} and created_by = ${who.userId}
           -- A picture only: an SVG is a document that can carry script (audit, 22 Dec).
           and mime in ('image/png', 'image/jpeg', 'image/webp')`
      if (!f) return { ok: false, status: 404, error: 'That screenshot could not be found. Add it again, or send the form without it.' }
    }
    const [n] = await sql<{ n: number }[]>`
      select count(*)::int as n from support_tickets
       where source = 'form' and user_id = ${who.userId} and created_at > now() - interval '1 day'`
    if ((n?.n ?? 0) >= FORMS_PER_DAY)
      return { ok: false, status: 429, error: 'You have sent the form many times today. Pick a time for the call and we will talk it through.' }

    const typed = normalizePhoneForWhatsApp(req.phone ?? '')
    const [me] = await sql<{ phone: string | null; studio: string | null; plan: string | null }[]>`
      select u.phone, coalesce(c.display_name, c.name) as studio, p.name as plan
        from companies c
        left join users u on u.user_id = ${who.userId} and u.company_id = c.id
        left join plans p on p.key = c.plan
       where c.id = ${who.companyId}`
    const phone = /^\d{10,15}$/.test(typed) ? typed : normalizePhoneForWhatsApp(me?.phone ?? '') || null

    const [row] = await sql<{ id: string }[]>`
      insert into support_tickets (source, status, company_id, user_id, contact_name, email, phone,
                                   topic, urgency, page, problem, language, screenshot_file_id)
      values ('form', 'open', ${who.companyId}, ${who.userId}, ${who.displayName || null}, ${who.email || null}, ${phone},
              ${req.topic}, ${req.urgency}, ${req.page}, ${req.problem}, ${req.language}, ${req.screenshot_file_id})
      returning id`
    const id = row!.id
    const post = isUrgent(req)
      ? urgentPost({ name: who.displayName || 'Someone', studio: me?.studio ?? null, plan: me?.plan ?? null }, req, ticketLink(env, id))
      : null
    return { ok: true, id, post }
  })
  if (!saved.ok) return saved
  if (!('post' in saved)) return saved
  const posted = saved.post ? await postToGroup(env, null, saved.post, `form:${saved.id}`) : false
  return { ok: true, id: saved.id, posted }
}
