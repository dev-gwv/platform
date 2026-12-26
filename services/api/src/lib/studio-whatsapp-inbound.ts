import { isStopMessage } from '@ipc/domain'
import type { TransactionSql } from 'postgres'
import type { Env } from '../context'
import { withService } from './db'
import { whatsappInboundMessages, whatsappStatusUpdates, type WhatsAppInbound } from './whatsapp'
import { wasenderInboundMessages } from './wasender'

/**
 * What Meta posts about studios' own numbers (0203): a client's message goes
 * to the lead with that number in the studio that owns the receiving number
 * (or becomes a new lead), and a receipt lands on the message a sequence
 * sent. A post about a number nobody connected changes nothing.
 *
 * `onlyPhoneNumberId` limits a studio's own webhook to its own number, so a
 * post to one studio's address can never write into another's.
 */
export async function routeStudioWhatsapp(
  env: Env,
  body: unknown,
  onlyPhoneNumberId?: string,
): Promise<{ messages: number; matched: number; receipts: number }> {
  const messages = whatsappInboundMessages(body).filter((m) => !onlyPhoneNumberId || m.phoneNumberId === onlyPhoneNumberId)
  // A receipt marks only a message of the studio whose number it is about
  // (0348). It used to be matched by the message id alone, which was safe
  // while every id was Meta's long one; Wasender's ids are small numbers, so
  // one studio's post could have marked another studio's follow-up failed.
  const receipts = whatsappStatusUpdates(body).filter((r) => !onlyPhoneNumberId || r.phoneNumberId === onlyPhoneNumberId)
  if (!messages.length && !receipts.length) return { messages: 0, matched: 0, receipts: 0 }
  return withService(env, (sql) => keepMessages(sql, messages, receipts))
}

/** The same for a studio on WasenderAPI (0346): `number` is its own number, from its webhook address. */
export async function routeWasenderMessages(env: Env, body: unknown, number: string): Promise<{ messages: number; matched: number }> {
  // The studio's own number writing to itself (a test, a note to self) is nobody's message.
  const messages = wasenderInboundMessages(body)
    .filter((m) => m.from !== number)
    .map((m) => ({ ...m, phoneNumberId: number, ad: null }))
  if (!messages.length) return { messages: 0, matched: 0 }
  const r = await withService(env, async (sql) => keepMessages(sql, await notFromStudents(sql, number, messages), []))
  return { messages: messages.length, matched: r.matched }
}

/**
 * The Success Tracker's students write to this number too, since their
 * reminders come from it (0349). Two rules, before a message goes on to the
 * leads:
 *
 *   - "STOP" ("Stop.", "stop please", "Unsubscribe") ends reminders to that
 *     number in this studio: every row that carries it, in any batch, removed
 *     or not, so joining the next batch does not start them again.
 *   - A student's reply never makes a new lead. With "a new number becomes a
 *     lead" on, sixty students answering "ok" to a class reminder were sixty
 *     leads. A number that already is a lead goes on exactly as before.
 *
 * The tracker keeps ten digits and reminders go to +91 numbers only, so only
 * an Indian number is a student here: a number abroad that ends in the same
 * ten digits is somebody else.
 */
async function notFromStudents(sql: TransactionSql, number: string, messages: WhatsAppInbound[]): Promise<WhatsAppInbound[]> {
  const [w] = await sql<{ company_id: string }[]>`select company_id from company_whatsapp where phone_number_id = ${number}`
  if (!w) return messages
  const rest: WhatsAppInbound[] = []
  for (const m of messages) {
    const ten = /^(?:91)?(\d{10})$/.exec(m.from.replace(/\D/g, ''))?.[1]
    if (!ten) {
      rest.push(m)
      continue
    }
    if (isStopMessage(m.text)) {
      // The day the student first said so is kept; an admin's own switch becomes the student's word.
      await sql`
        update st_members
           set no_reminders_at = case when no_reminders_by = 'student' and no_reminders_at is not null then no_reminders_at else now() end,
               no_reminders_by = 'student'
         where company_id = ${w.company_id} and phone_norm = ${ten}`
    }
    const [who] = await sql<{ student: boolean; lead: boolean }[]>`
      select exists (select 1 from st_members
                      where company_id = ${w.company_id} and phone_norm = ${ten} and archived_at is null) as student,
             -- the same match crm_whatsapp_inbound makes
             exists (select 1 from crm_leads
                      where company_id = ${w.company_id} and phone_norm = crm_normalize_phone(${m.from}) and merged_into is null) as lead`
    if (who?.student && !who.lead) continue
    rest.push(m)
  }
  return rest
}

async function keepMessages(sql: TransactionSql, messages: WhatsAppInbound[], receipts: ReturnType<typeof whatsappStatusUpdates>) {
  let matched = 0
  let marked = 0
  for (const m of messages) {
    try {
      // Its own savepoint: a studio whose plan holds no more leads (0289)
      // must not lose the other messages and receipts in this post.
      const [r] = await sql.savepoint((sp) => sp<{ r: { matched?: boolean } }[]>`
        select crm_whatsapp_inbound(${m.phoneNumberId}, ${m.from}, ${m.name}, ${m.text}, ${m.id}, ${m.at},
                                    ${m.ad ? sql.json(m.ad as never) : null}::jsonb) as r`)
      if (r?.r?.matched) matched += 1
    } catch (err) {
      if ((err as { code?: string }).code !== '54000') throw err
      await sql`
        select plan_full_notice(w.company_id, ${`${m.name ?? 'A new number'} (${m.ad ? 'WhatsApp ad' : 'WhatsApp'})`})
          from company_whatsapp w where w.phone_number_id = ${m.phoneNumberId}`
    }
  }
  for (const u of receipts) {
    const [r] = await sql<{ ok: boolean }[]>`select crm_whatsapp_receipt(${u.id}, ${u.status}, ${u.error}, ${u.phoneNumberId}) as ok`
    if (r?.ok) marked += 1
  }
  return { messages: messages.length, matched, receipts: marked }
}
