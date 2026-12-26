import type { Env } from '../context'
import { withService } from './db'
import { open } from './secret-box'
import { sendWhatsAppTemplate } from './whatsapp'
import { recheckWasender, sendStudioText, studioNumber } from './studio-sender'
import { runPacedSequenceSends } from './sequence-sender'
import { WasenderError } from './wasender'
import { describeError, log } from './log'
import { CUT_OFF_NOTE, sendersStopping } from './sender-stop'
import { runStudentReminders } from '../modules/success/reminder-sender'

/** On a crew message that waited too long for the phone to be linked again. */
export const TOO_LATE_NOTE = 'Your WhatsApp was not linked in time, so this was not sent. Send it again if it is still needed.'

/** ...and when it waited that long for any other reason. */
export const WAITED_NOTE = 'This waited more than six hours and was not sent. Send it again if it is still needed.'

/** Wasender asking for longer than this is not waited for: the message says why and stops. */
export const LONGEST_WAIT_S = 3600

/**
 * Send the crew messages that are due (0339), from each studio's own number.
 *
 * crew_whatsapp_claim() gives at most one message per studio, and only once
 * its moment (send_after) has come, so the pauses set when they were queued
 * (15-20 s by default) hold: the sender runs every few seconds, never in a
 * burst. The claim commits on its own and so does each result, so a crash
 * can leave a row in 'sending' but never sends twice: releaseStranded() says
 * so on the row at the next start. A deploy (sendersStopping) gives back what
 * was taken but not started.
 */
export async function runCrewWhatsapp(env: Env): Promise<{ sent: number; failed: number }> {
  // Before anything is taken: a call-time message that has waited six hours is
  // not sent late, whatever kept it (the phone unlinked, a day's quota used
  // up, our own sender down). It says why in the words that fit.
  await withService(env, (sql) => sql`
    update crew_whatsapp_messages m
       set status = 'failed',
           error = case when exists (select 1 from company_whatsapp w
                                      where w.company_id = m.company_id and w.provider = 'wasender' and w.status <> 'connected')
                        then ${TOO_LATE_NOTE} else ${WAITED_NOTE} end
     where m.status = 'queued' and m.send_after <= now() - interval '6 hours'`).catch((err: unknown) =>
    log.warn({ ...describeError(err) }, 'crew WhatsApp: late messages not marked'),
  )
  const rows = await withService(env, (sql) => sql<
    { id: string; company_id: string; to_phone: string; template_name: string | null; template_lang: string | null; params: string[]; body: string | null; attempts: number }[]
  >`select id, company_id, to_phone, template_name, template_lang, params, body, attempts from crew_whatsapp_claim(20)`)
  const out = { sent: 0, failed: 0 }
  for (const [i, row] of rows.entries()) {
    if (sendersStopping()) {
      const rest = rows.slice(i).map((r) => r.id)
      await withService(env, (sql) => sql`
        update crew_whatsapp_messages set status = 'queued', error = null, attempts = greatest(0, attempts - 1)
         where id = any(${rest}::uuid[])
           -- also what a new process's sweep marked while this one still held it (a rolling deploy)
           and (status = 'sending' or (status = 'failed' and error = ${CUT_OFF_NOTE}))`).catch((err: unknown) =>
        log.warn({ ...describeError(err) }, 'crew WhatsApp: could not give messages back at shutdown'),
      )
      break
    }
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
        // ...unless it asks for hours (a day's quota used up): that is said, not waited for.
        result = err.fault === 'slow' && err.retryAfter <= LONGEST_WAIT_S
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
 * Messages a process that is gone left in 'sending': each was being sent when
 * it died, so it may or may not have gone. Each is shown as not sent, with
 * the reason, and is never sent again by itself nor offered in Send now for a
 * tap (the card there does not say why, and the lead may have replied or
 * booked since): the same end as a send Wasender never answered. Run once, as
 * the API starts.
 */
export async function releaseStranded(env: Env): Promise<{ crew: number; followUps: number; reminders: number }> {
  return withService(env, async (sql) => {
    const crew = await sql`
      update crew_whatsapp_messages set status = 'failed', error = ${CUT_OFF_NOTE} where status = 'sending' returning id`
    const followUps = await sql`
      update crm_sequence_sends set status = 'failed', error = ${CUT_OFF_NOTE} where status = 'sending' returning id`
    // 0349: a student's reminder left mid-send has the same end.
    const reminders = await sql`
      update st_reminders set status = 'failed', error = ${CUT_OFF_NOTE} where status = 'sending' returning id`
    return { crew: crew.length, followUps: followUps.length, reminders: reminders.length }
  })
}

/**
 * Run the sender every few seconds inside the API process. Off unless the
 * server can open the studios' sealed tokens, and never two runs at once.
 * The function it returns stops the timer and resolves when the run in
 * flight, if any, has finished.
 */
export function startCrewWhatsapp(env: Env, everyMs = 5_000): () => Promise<void> {
  if (!env.WHATSAPP_TOKEN_KEY || env.ENVIRONMENT === 'test') return () => Promise.resolve()
  let busy = false
  let running: Promise<void> = Promise.resolve()
  let swept = false
  const timer = setInterval(() => {
    if (busy) return
    busy = true
    const first = swept
      ? Promise.resolve()
      : releaseStranded(env).then(
          (r) => {
            swept = true
            if (r.crew || r.followUps || r.reminders) log.warn(r, 'messages left mid-send by the last process were marked')
          },
          (err: unknown) => log.warn({ ...describeError(err) }, 'stranded messages not looked at'),
        )
    running = first
      .then(() => runCrewWhatsapp(env))
      .catch((err: unknown) => log.warn({ ...describeError(err) }, 'crew WhatsApp run failed'))
      // 0346: follow-ups of studios on Wasender keep the same pause, so they
      // go from here one at a time, not in the hourly batch.
      .then(() => runPacedSequenceSends(env))
      .then(() => recheckWasender(env))
      .then(() => undefined)
      .catch((err: unknown) => log.warn({ ...describeError(err) }, 'paced WhatsApp run failed'))
      // 0349: the Success Tracker's reminders to students go last, so they never
      // hold up a crew message or a follow-up; after the catch above, so a
      // failure there never skips them, and with their own, so theirs skips nothing.
      .then(() => runStudentReminders(env))
      .then(() => undefined)
      .catch((err: unknown) => log.warn({ ...describeError(err) }, 'student reminders run failed'))
      .finally(() => {
        busy = false
      })
  }, everyMs)
  timer.unref?.()
  return () => {
    clearInterval(timer)
    return running
  }
}
