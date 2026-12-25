import type { TransactionSql } from 'postgres'
import type { Env } from '../context'
import { withService } from './db'
import { open } from './secret-box'
import { sendWhatsAppText } from './whatsapp'
import { WasenderError, sendWasenderText, wasenderStatus, wasenderStatusWords } from './wasender'
import { describeError, log } from './log'

/**
 * The studio's own WhatsApp number, whichever service carries it: Meta's
 * Cloud API (0203) or the studio's WasenderAPI account (0346). Everything
 * that sends a plain text for a studio goes through sendStudioText.
 */
export interface StudioNumber {
  company_id: string
  provider: 'meta' | 'wasender'
  phone_number_id: string
  access_token_enc: string
  status: 'connected' | 'error'
}

export async function studioNumber(sql: TransactionSql, companyId: string): Promise<StudioNumber | null> {
  const [row] = await sql<StudioNumber[]>`
    select company_id, provider, phone_number_id, access_token_enc, status
      from company_whatsapp where company_id = ${companyId}`
  return row ?? null
}

/** `to` is the normalised number. A Wasender link that turns out broken is marked so. */
export async function sendStudioText(env: Env, number: StudioNumber, to: string, text: string): Promise<{ message_id: string }> {
  const secret = await open(env, number.access_token_enc)
  if (number.provider === 'meta') {
    return sendWhatsAppText({ WHATSAPP_PHONE_NUMBER_ID: number.phone_number_id, WHATSAPP_ACCESS_TOKEN: secret }, to, text)
  }
  try {
    return await sendWasenderText(secret, to, text)
  } catch (e) {
    if (e instanceof WasenderError) {
      if (e.fault === 'key' || e.fault === 'session') {
        // A real send found the link broken: the next "connected" post may bring the
        // recheck forward at once. A post cannot cause this, so its limit stands.
        broughtForward.delete(number.company_id)
        await markNumber(env, number.company_id, e.message)
      }
      // Nothing else of this studio's goes by itself until then either.
      if (e.fault === 'slow') await holdNumber(env, number.company_id, e.retryAfter)
    }
    throw e
  }
}

/** The link works (null), or what is wrong with it. Never fails the caller. */
export async function markNumber(env: Env, companyId: string, problem: string | null): Promise<void> {
  await withService(env, (sql) => sql`
    update company_whatsapp
       set status = ${problem ? 'error' : 'connected'}, last_error = ${problem?.slice(0, 300) ?? null}, checked_at = now()
     where company_id = ${companyId} and provider = 'wasender'`).catch((err: unknown) =>
    log.warn({ companyId, ...describeError(err) }, 'WhatsApp link state not saved'),
  )
}

/** Nothing goes by itself for this many seconds (Wasender studios). */
export async function holdNumber(env: Env, companyId: string, seconds: number): Promise<void> {
  await withService(env, (sql) => sql`
    update company_whatsapp
       set next_send_at = greatest(coalesce(next_send_at, now()), now() + make_interval(secs => ${seconds}))
     where company_id = ${companyId} and provider = 'wasender'`).catch((err: unknown) =>
    log.warn({ companyId, ...describeError(err) }, 'WhatsApp pause not saved'),
  )
}

/** When each studio's regular look was last brought forward by a "connected" post (this process). */
const broughtForward = new Map<string, number>()

/**
 * Ask Wasender itself how this studio's link is, at most once in `everySeconds`.
 * For a session.status post that carries no secret: what the post says is not
 * believed, only that it is worth a look (25 Dec review).
 */
export async function askWasender(env: Env, companyId: string, saysConnected = false, everySeconds = 60): Promise<void> {
  const [row] = await withService(env, (sql) => sql<{ access_token_enc: string }[]>`
    update company_whatsapp set checked_at = now()
     where company_id = ${companyId} and provider = 'wasender'
       and coalesce(checked_at, '-infinity'::timestamptz) < now() - make_interval(secs => ${everySeconds})
    returning access_token_enc`).catch(() => [])
  if (!row) {
    // Looked at a moment ago (the "logged out" before a quick re-scan stamps
    // the same clock). A post saying it is back is still not believed, but the
    // link's own regular look (recheckWasender, on the next tick) is brought
    // forward, so the studio does not wait fifteen minutes to send again.
    // At most once in `everySeconds` a studio, on a clock a post cannot rewind:
    // rewinding checked_at would otherwise reopen the guard above for the very next post.
    const last = broughtForward.get(companyId) ?? 0
    if (saysConnected && Date.now() - last >= everySeconds * 1000) {
      // Reserved before the wait (parallel posts must not all get through), and handed
      // back when nothing was rewound, so a turn is only ever spent on a real rewind.
      broughtForward.set(companyId, Date.now())
      const moved = await withService(env, (sql) => sql<{ ok: number }[]>`
        update company_whatsapp set checked_at = now() - interval '16 minutes'
         where company_id = ${companyId} and provider = 'wasender' and status = 'error'
        returning 1 as ok`).catch(() => [])
      if (!moved.length) {
        if (last) broughtForward.set(companyId, last)
        else broughtForward.delete(companyId)
      }
    }
    return
  }
  try {
    const status = await wasenderStatus(await open(env, row.access_token_enc))
    if (status !== 'connecting') await markNumber(env, companyId, status === 'connected' ? null : wasenderStatusWords(status))
  } catch (err) {
    if (err instanceof WasenderError && err.fault === 'key') await markNumber(env, companyId, err.message)
  }
}

/**
 * Look again at Wasender links that broke, a few at a time and each at most
 * once in 15 minutes, so a phone that was linked again starts sending again
 * without anybody pressing anything.
 */
export async function recheckWasender(env: Env): Promise<number> {
  const rows = await withService(env, (sql) => sql<{ company_id: string; access_token_enc: string }[]>`
    update company_whatsapp w set checked_at = now()
     where w.company_id in (
       select company_id from company_whatsapp
        where provider = 'wasender' and status = 'error' and coalesce(checked_at, '-infinity'::timestamptz) < now() - interval '15 minutes'
        order by checked_at nulls first limit 3 for update skip locked)
    returning w.company_id, w.access_token_enc`)
  let back = 0
  for (const r of rows) {
    try {
      const status = await wasenderStatus(await open(env, r.access_token_enc))
      if (status === 'connected') back += 1
      await markNumber(env, r.company_id, status === 'connected' ? null : wasenderStatusWords(status))
    } catch (err) {
      if (err instanceof WasenderError && err.fault === 'key') await markNumber(env, r.company_id, err.message)
    }
  }
  return back
}
