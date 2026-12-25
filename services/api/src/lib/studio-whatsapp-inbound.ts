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
  const r = await withService(env, (sql) => keepMessages(sql, messages, []))
  return { messages: r.messages, matched: r.matched }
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
