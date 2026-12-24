import type { Env } from '../context'
import { withService } from './db'
import { open } from './secret-box'
import { sendWhatsAppTemplate } from './whatsapp'
import { recheckWasender, sendStudioText, studioNumber } from './studio-sender'
import { runPacedSequenceSends } from './sequence-sender'
import { WasenderError } from './wasender'
import { describeError, log } from './log'

/**
 * Send the crew messages that are due (0339), from each studio's own number.
 *
 * crew_whatsapp_claim() gives at most one message per studio, and only once
 * its moment (send_after) has come, so the pauses set when they were queued
 * (15-20 s by default) hold: the sender runs every few seconds, never in a
 * burst. The claim commits on its own and so does each result, so a crash
 * can leave a row in 'sending' (shown, never resent) but never sends twice.
 */
export async function runCrewWhatsapp(env: Env): Promise<{ sent: number; failed: number }> {
  const rows = await withService(env, (sql) => sql<
    { id: string; company_id: string; to_phone: string; template_name: string | null; template_lang: string | null; params: string[]; body: string | null; attempts: number }[]
  >`select id, company_id, to_phone, template_name, template_lang, params, body, attempts from crew_whatsapp_claim(20)`)
  const out = { sent: 0, failed: 0 }
  for (const row of rows) {
    let result: { ok: true; id: string } | { ok: false; error: string; again: boolean; wait?: number }
    try {
      const number = await withService(env, (sql) => studioNumber(sql, row.company_id))
      if (!number) {
        result = { ok: false, error: 'WhatsApp is no longer connected', again: false }
      } else if (number.provider === 'wasender') {
        // Queued for Meta, then the studio moved to Wasender: the words are Meta's template, not ours to rebuild.
        if (!row.body) result = { ok: false, error: 'Your WhatsApp connection changed. Send it again.', again: false }
        else result = { ok: true, id: (await sendStudioText(env, number, row.to_phone, row.body)).message_id }
      } else if (!row.template_name || !row.template_lang) {
        result = { ok: false, error: 'Your WhatsApp connection changed. Send it again.', again: false }
      } else {
        const meta = { WHATSAPP_PHONE_NUMBER_ID: number.phone_number_id, WHATSAPP_ACCESS_TOKEN: await open(env, number.access_token_enc) }
        const sent = await sendWhatsAppTemplate(meta, row.to_phone, { name: row.template_name, language: row.template_lang }, row.params)
        result = { ok: true, id: sent.message_id }
      }
    } catch (err) {
      const message = describeError(err).message.slice(0, 300) || 'Could not send'
      if (err instanceof WasenderError) {
        // "Too soon" is not a try; only a fault of Wasender's own is worth another.
        result = err.fault === 'slow'
          ? { ok: false, error: message, again: true, wait: err.retryAfter }
          : { ok: false, error: message, again: err.fault === 'down' && row.attempts < 3 }
      } else {
        // Meta saying no to the number or the template will not change on a
        // retry; a timeout or a 5xx might.
        const again = row.attempts < 3 && !/\((400|401|403|404)\)/.test(message)
        result = { ok: false, error: message, again }
      }
    }
    try {
      await withService(env, async (sql) => {
        if (result.ok) {
          await sql`update crew_whatsapp_messages set status = 'sent', sent_at = now(), wa_message_id = ${result.id || null}, error = null where id = ${row.id}`
        } else if (result.wait) {
          await sql`
            update crew_whatsapp_messages
               set status = 'queued', error = ${result.error}, attempts = greatest(0, attempts - 1),
                   send_after = now() + make_interval(secs => ${result.wait})
             where id = ${row.id}`
        } else {
          await sql`
            update crew_whatsapp_messages
               set status = ${result.again ? 'queued' : 'failed'}, error = ${result.error},
                   send_after = case when ${result.again} then now() + interval '2 minutes' else send_after end
             where id = ${row.id}`
        }
      })
      if (result.ok) out.sent += 1
      else out.failed += 1
    } catch (err) {
      log.error({ messageId: row.id, ...describeError(err) }, 'crew WhatsApp result not recorded')
    }
  }
  return out
}

/**
 * Run the sender every few seconds inside the API process. Off unless the
 * server can open the studios' sealed tokens, and never two runs at once.
 */
export function startCrewWhatsapp(env: Env, everyMs = 5_000): () => void {
  if (!env.WHATSAPP_TOKEN_KEY || env.ENVIRONMENT === 'test') return () => undefined
  let busy = false
  const timer = setInterval(() => {
    if (busy) return
    busy = true
    runCrewWhatsapp(env)
      .catch((err: unknown) => log.warn({ ...describeError(err) }, 'crew WhatsApp run failed'))
      // 0346: follow-ups of studios on Wasender keep the same pause, so they
      // go from here one at a time, not in the hourly batch.
      .then(() => runPacedSequenceSends(env))
      .then(() => recheckWasender(env))
      .catch((err: unknown) => log.warn({ ...describeError(err) }, 'paced WhatsApp run failed'))
      .finally(() => {
        busy = false
      })
  }, everyMs)
  timer.unref?.()
  return () => clearInterval(timer)
}
