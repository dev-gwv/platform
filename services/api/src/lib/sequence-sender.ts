import { fillSequenceText } from '@ipc/domain'
import type { TransactionSql } from 'postgres'
import type { Env } from '../context'
import { withService } from './db'
import { AUTOMATIC_OFF_NOTE, sendStudioEmail } from './email'
import { loadStudioBrand } from './studio-brand'
import { open } from './secret-box'
import { sendWhatsAppTemplate } from './whatsapp'
import { sendStudioText, studioNumber } from './studio-sender'
import { WasenderError } from './wasender'
import { describeError, log } from './log'
import { CUT_OFF_NOTE, sendersStopping } from './sender-stop'

interface SequenceSendSummary {
  claimed: number
  sent: number
  failed: number
}

interface Claimed {
  id: string
  company_id: string
  lead_id: string
  channel: 'whatsapp' | 'email'
  subject: string | null
  body: string
  attempts: number
  wa_template_name: string | null
  wa_template_lang: string | null
  wa_params: string[] | null
}

type Result =
  | { ok: true; id: string | null; subject: string | null; text: string }
  | { ok: false; error: string; final?: boolean; wait?: number }
  | { manual: true; reason: string }

interface LeadRow {
  name: string | null
  email: string | null
  phone_norm: string | null
  city: string | null
  event_type: string | null
  event_date: string | null
}

const MAX_ATTEMPTS = 3

/**
 * Send what sequences queued (0202). The claim commits on its own, marking
 * each row 'sending', and each result commits on its own -- so a crash half
 * way can leave a row in 'sending' but can never send one twice; the next
 * start marks such a row not sent, with the reason (releaseStranded). A provider failure goes back to the queue for the
 * next tick, three tries in all.
 *
 * WhatsApp (0203) goes from the studio's own number: with the step's
 * approved template, or as plain text while the client's 24 hours are open.
 * If the window closed between queueing and sending, the message goes back
 * to "Send now" for a tap rather than failing.
 */
export async function runSequenceSends(env: Env, dryRun: boolean): Promise<SequenceSendSummary> {
  if (dryRun) return { claimed: 0, sent: 0, failed: 0 }
  return oneAtATime(env, 50, (sql) => sql<Claimed[]>`
    select id, company_id, lead_id, channel, subject, body, attempts, wa_template_name, wa_template_lang, wa_params
      from crm_sequence_sends_claim(1)`)
}

/**
 * Take one, send it, take the next. The only row a process holds in 'sending'
 * is then the one in its hand, so when a process dies, "this was going out
 * and may have gone" (releaseStranded) is true of every row it finds. Taking
 * fifty at once left forty-nine that were never started marked the same way,
 * with no way to send them (25 Dec review).
 */
async function oneAtATime(env: Env, most: number, claim: (sql: TransactionSql) => Promise<Claimed[]>): Promise<SequenceSendSummary> {
  const out: SequenceSendSummary = { claimed: 0, sent: 0, failed: 0 }
  for (let i = 0; i < most; i++) {
    if (sendersStopping()) break
    let rows: Claimed[]
    try {
      rows = await withService(env, claim)
    } catch (err) {
      // Nothing taken yet: the caller hears of a run that could not start. After that,
      // what already went is still counted, and the rest waits for the next run.
      if (!out.claimed) throw err
      log.error({ ...describeError(err), ...out }, 'sequence sends: a claim failed part-way; the rest waits for the next run')
      break
    }
    if (!rows.length) break
    const r = await sendClaimed(env, rows)
    out.claimed += r.claimed
    out.sent += r.sent
    out.failed += r.failed
  }
  return out
}

/**
 * A studio on WasenderAPI (0346) sends from an ordinary WhatsApp, where a
 * burst gets a number blocked: its follow-ups go one at a time with the
 * studio's own pause between them. Called every few seconds.
 */
export async function runPacedSequenceSends(env: Env): Promise<SequenceSendSummary> {
  // Each call takes one studio's next message and sets that studio's pause, so the next call takes another studio's.
  return oneAtATime(env, 20, (sql) => sql<Claimed[]>`
    select id, company_id, lead_id, channel, subject, body, attempts, wa_template_name, wa_template_lang, wa_params
      from crm_sequence_sends_claim_paced(1)`)
}

async function sendClaimed(env: Env, rows: Claimed[]): Promise<SequenceSendSummary> {
  const out: SequenceSendSummary = { claimed: rows.length, sent: 0, failed: 0 }
  for (const [i, row] of rows.entries()) {
    // A deploy: what was taken but not started goes back, to go from the next process.
    if (sendersStopping()) {
      const rest = rows.slice(i).map((r) => r.id)
      await withService(env, (sql) => sql`
        update crm_sequence_sends set status = 'queued', error = null, attempts = greatest(0, attempts - 1)
         where id = any(${rest}::uuid[])
           -- also what a new process's sweep marked while this one still held it (a rolling deploy)
           and (status = 'sending' or (status = 'failed' and error = ${CUT_OFF_NOTE}))`).catch((err: unknown) =>
        log.warn({ ...describeError(err) }, 'sequence sends: could not give messages back at shutdown'),
      )
      break
    }
    let result: Result
    try {
      result = await withService(env, async (sql) => {
        const [lead] = await sql<LeadRow[]>`
          select name, email, phone_norm, city, event_type, event_date::text as event_date from crm_leads where id = ${row.lead_id}`
        if (!lead) return { ok: false as const, error: 'The lead is gone', final: true }
        const brand = await loadStudioBrand(sql, row.company_id)
        const studio = { name: brand.name, website: brand.website }
        const text = fillSequenceText(row.body, lead, studio)

        if (row.channel === 'whatsapp') {
          if (!lead.phone_norm) return { ok: false as const, error: 'No phone number', final: true }
          const conn = await studioNumber(sql, row.company_id)
          if (!conn || conn.status !== 'connected') return { manual: true as const, reason: 'WhatsApp is not connected' }
          // Wasender has no templates: the step's own words go as they are.
          const template = conn.provider === 'meta' ? row.wa_template_name : null
          const [can] = await sql<{ ok: boolean }[]>`select crm_whatsapp_can_send(${row.company_id}, ${row.lead_id}, ${!!template}) as ok`
          if (!can?.ok)
            return {
              manual: true as const,
              reason: conn.provider === 'meta' ? 'WhatsApp only allows a template after 24 hours' : 'WhatsApp is not connected',
            }
          // A template's {{1}}.. are filled from our words; WhatsApp refuses a blank one.
          const sent = template
            ? await sendWhatsAppTemplate(
                { WHATSAPP_PHONE_NUMBER_ID: conn.phone_number_id, WHATSAPP_ACCESS_TOKEN: await open(env, conn.access_token_enc) },
                lead.phone_norm,
                { name: template, language: row.wa_template_lang ?? 'en' },
                (row.wa_params ?? []).map((k) => fillSequenceText(`{{${k}}}`, lead, studio) || '-'),
              )
            : await sendStudioText(env, conn, lead.phone_norm, text)
          return { ok: true as const, id: sent.message_id || null, subject: null, text }
        }

        if (!lead.email) return { ok: false as const, error: 'No email address', final: true }
        const subject = fillSequenceText(row.subject ?? `A note from ${brand.name}`, lead, studio)
        const r = await sendStudioEmail(env, { to: lead.email, subject, text, brand })
        if (r.status === 'sent') return { ok: true as const, id: r.id ?? null, subject, text }
        // No email goes out by itself (owner, 26 Oct): the step waits in Send now for a tap, not "failed".
        if (r.error === AUTOMATIC_OFF_NOTE) return { manual: true as const, reason: 'Emails wait for a tap in Send now' }
        return { ok: false as const, error: r.status === 'provider_missing' ? 'Email is not set up on the server' : (r.error ?? 'Email could not be sent') }
      })
    } catch (err) {
      const error = describeError(err).message.slice(0, 300) || 'Could not send'
      if (!(err instanceof WasenderError)) result = { ok: false, error }
      else if (err.fault === 'key' || err.fault === 'session') result = { manual: true, reason: error }
      // Asked to wait for hours (a day's quota used up): it waits in Send now with the reason instead.
      else if (err.fault === 'slow') result = err.retryAfter <= 3600 ? { ok: false, error, wait: err.retryAfter } : { manual: true, reason: error }
      else result = { ok: false, error, final: err.fault !== 'down' }
    }

    // The outcome first, on its own: whatever happens to the timeline entry
    // below, a sent message is never left looking unsent (and resent).
    try {
      await withService(env, async (sql) => {
        if ('manual' in result) {
          await sql`update crm_sequence_sends set status = 'manual', error = ${result.reason} where id = ${row.id}`
        } else if (result.ok) {
          await sql`
            update crm_sequence_sends
               set status = 'sent', sent_at = now(), provider_id = ${result.id}, error = null,
                   delivery = case when channel = 'whatsapp' then 'sent' end
             where id = ${row.id}`
        } else if (result.wait) {
          // Told to wait: the same try again, a little later.
          await sql`
            update crm_sequence_sends
               set status = 'queued', error = ${result.error}, attempts = greatest(0, attempts - 1),
                   due_at = now() + make_interval(secs => ${result.wait})
             where id = ${row.id}`
        } else {
          // A missing address will not fix itself; a provider hiccup might.
          const final = result.final === true || row.attempts >= MAX_ATTEMPTS
          await sql`
            update crm_sequence_sends
               set status = ${final ? 'failed' : 'queued'}, error = ${result.error},
                   due_at = case when ${final} then due_at else now() + interval '50 minutes' end
             where id = ${row.id}`
        }
      })
      if ('manual' in result) continue
      if (result.ok) out.sent += 1
      else out.failed += 1
    } catch (err) {
      const d = describeError(err)
      log.error({ sendId: row.id, code: d.code, message: d.message }, 'sequence send result not recorded')
      out.failed += 1
      continue
    }

    if ('ok' in result && result.ok) {
      const sent = result
      await withService(env, (sql) => sql`
        insert into crm_activities (company_id, lead_id, type, direction, subject, body, provider, external_id, started_at)
        values (${row.company_id}, ${row.lead_id}, ${row.channel}, 'out', ${sent.subject}, ${sent.text},
                ${row.channel === 'whatsapp' ? 'whatsapp' : 'manual'}, ${sent.id}, now())
        on conflict do nothing`).catch((err: unknown) => {
        const d = describeError(err)
        log.warn({ sendId: row.id, code: d.code, message: d.message }, 'sequence send not added to the timeline')
      })
    }
  }
  return out
}
