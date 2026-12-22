import { Hono } from 'hono'
import { buyerFromPush, PUSH_PHONE_FIELDS } from '@ipc/domain'
import type { AppEnv } from '../../context'
import { fail } from '../../middleware/errors'
import { HitStore } from '../../middleware/security'
import { textParam } from '../../lib/params'
import { withService } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { log } from '../../lib/log'
import { applyRoster } from './sync'
import { relinkUnmatched } from './attendance'
import { afterChange } from './certificates'

/**
 * The student list, pushed (0344): TagMango has no API of its own, so a
 * Pabbly workflow posts each buyer to the batch's own address,
 * `POST /webhooks/success/<key>`: the trigger is "TagMango, New Order" and
 * the action "API by Pabbly, Execute API Request", method POST (Pabbly's own
 * "Webhook" app only receives, it cannot send). PUBLIC -- the key in the path
 * is the whole of the permission, so it is long and random, an admin can make
 * a new one at any time, and it is never written to a log whole. One buyer a
 * call; JSON (the fields at the top or inside `data`) or a posted form. The
 * student is added the same way as from the sheet: a removed one stays
 * removed, paid is only ever turned on.
 */

/** Per address the general webhook limit applies (index.ts); per key, 120 a minute. Test seam: a fresh store. */
export const ingestLimits = { perKey: new HitStore(2000) }
const PER_MINUTE = 120

const NO_PHONE = `No mobile number came with it. Send the buyer's number as ${PUSH_PHONE_FIELDS.slice(0, -1).join(', ')} or ${PUSH_PHONE_FIELDS.at(-1)}.`

/** The posted body as an object: JSON, or a form's fields. Null when it is neither. */
export function pushBody(raw: string, contentType: string): unknown {
  const text = raw.trim()
  if (!text) return null
  if (/application\/x-www-form-urlencoded/i.test(contentType) || (!/^[[{]/.test(text) && text.includes('='))) {
    return Object.fromEntries(new URLSearchParams(text))
  }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

export const successIngestRouter = new Hono<AppEnv>().post('/success/:key', async (c) => {
  const key = textParam(c, 'key', 64)
  // The same answer for a key of the wrong shape and one no batch has.
  if (!/^[0-9a-f]{32}$/.test(key)) fail(404, 'This address is not in use. Copy the new one from the batch’s student list settings.')
  if (!ingestLimits.perKey.hit(key, Date.now(), 60_000, PER_MINUTE).allowed) {
    c.header('Retry-After', '60')
    fail(429, 'Too many at once. Send the rest again in a minute.')
  }
  const body = pushBody(await c.req.text(), c.req.header('Content-Type') ?? '')
  const read = buyerFromPush(body)
  const out = await attempt(c, 'success.ingest', () =>
    withService(c.env, async (sql) => {
      const [b] = await sql<{ id: string; company_id: string }[]>`
        select id, company_id from st_batches where ingest_key = ${key} and status <> 'archived'`
      if (!b) return 'unknown' as const
      if (!read.ok) {
        // Kept for the admin: "The last one could not be read: <why> · 5 min ago".
        const why = read.reason === 'no_phone' ? NO_PHONE : 'Nothing that could be read came with it. Send the buyer as name, phone and email.'
        await sql`update st_batches set ingest_last_error = ${why}, ingest_last_error_at = now() where id = ${b.id}`
        return { batch_id: b.id, why }
      }
      const r = await applyRoster(sql, b, [read.student], 'webhook')
      await sql`
        update st_batches set ingest_last_at = now(), ingest_count = ingest_count + 1, ingest_last_error = null, ingest_last_error_at = null
         where id = ${b.id}`
      // Zoom may have seen them at a mission before they bought.
      await relinkUnmatched(sql, b.id, 'all')
      return { batch_id: b.id, result: r, paid: read.student.paid }
    }),
  )
  if (out === 'unknown') fail(404, 'This address is not in use. Copy the new one from the batch’s student list settings.')
  if (!out) fail(503, 'We could not take this just now. Send it again in a minute.')
  if ('why' in out) fail(422, out.why)
  // Never the whole key, never a number or a name.
  log.info({ key: key.slice(0, 6), batch: out.batch_id, ...out.result }, 'success: a student was pushed to the list')
  await afterChange(c.env, out.batch_id)
  const { added, updated, removed, unpaid_kept } = out.result
  // unpaid: on the list and not marked paid after this push -- it said so itself, or paid was switched off here by hand.
  return c.json({ ok: true, added, updated, removed, unpaid: unpaid_kept + (!out.paid && !removed ? 1 : 0) })
})
