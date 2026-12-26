import { Hono } from 'hono'
import { stRemindCancelRequest, stRemindCancelResponse, stRemindRequest, stRemindResponse, stReminderState } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { requireAction } from '../../middleware/permissions'
import { fail } from '../../middleware/errors'
import { uuidParam } from '../../lib/params'
import { withService, withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { appOrigin, pressAudience, queueReminders, reminderState, stopReminders } from './reminders'
import { loadBatch, reminderSwitches } from './shared'

const edit = requireAction('success_tracker', 'edit')

/** Why a Send was refused, for the person who pressed it. */
const CANNOT_SEND = {
  no_number: 'Connect your studio’s WhatsApp number first: reminders go from it.',
  official: 'Reminders cannot go from Meta’s official WhatsApp number yet.',
  plan: 'Your plan has ended, so nothing can be sent from your WhatsApp number.',
  not_sending: 'Your WhatsApp number is not sending just now. Link it again in Settings, under Messaging · WhatsApp.',
} as const

/**
 * WhatsApp reminders to a batch's students (part 3, 0349): what the page
 * reads, Send, and Stop the rest. The audience, the numbers and the words
 * are all made here; a page only says which reminder.
 *
 * No login may read the queue or the studio's WhatsApp number, so that part
 * runs as the service. Every route therefore reads the batch FIRST as the
 * signed-in person, in their own studio (404 otherwise); only then does the
 * service touch anything, and only that studio's and that batch's rows.
 */
export const remindersRoutes = new Hono<AppEnv>()
  .get('/batches/:id/reminders', async (c) => {
    const id = uuidParam(c)
    const auth = c.get('auth')
    const out = await attempt(c, 'success.reminders', async () => {
      const [b] = await withUser(c.env, auth.userId, (sql) => sql<{ reminders: unknown }[]>`
        select reminders from st_batches where id = ${id} and company_id = ${auth.companyId}`)
      if (!b) return 'missing' as const
      return withService(c.env, (sql) => reminderState(sql, auth.companyId, id, reminderSwitches(b.reminders), Date.now()))
    })
    if (out === 'missing') fail(404, 'We could not find that batch.')
    if (!out) fail(400, 'We could not load the reminders.')
    return c.json(stReminderState.parse(out))
  })

  // Literal path before the Send below, as the other groups keep theirs.
  .post('/batches/:id/reminders/cancel', edit, async (c) => {
    const id = uuidParam(c)
    const body = stRemindCancelRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, 'Which reminders should stop?')
    const auth = c.get('auth')
    const stopped = await attempt(c, 'success.reminders_stop', async () => {
      const [b] = await withUser(c.env, auth.userId, (sql) => sql`
        select 1 from st_batches where id = ${id} and company_id = ${auth.companyId}`)
      if (!b) return 'missing' as const
      return withService(c.env, (sql) => stopReminders(sql, auth.companyId, id, body.data.kind ?? null, body.data))
    })
    if (stopped === 'missing') fail(404, 'We could not find that batch.')
    if (stopped === null) fail(400, 'We could not stop them. Try again.')
    return c.json(stRemindCancelResponse.parse({ stopped }))
  })

  .post('/batches/:id/reminders', edit, async (c) => {
    const id = uuidParam(c)
    const body = stRemindRequest.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) fail(422, body.error.issues[0]?.message ?? 'Which reminder?')
    const ask = body.data
    const auth = c.get('auth')
    const now = Date.now()
    const out = await attempt(c, 'success.remind', async () => {
      // With its removed students, so one named by a page opened earlier is "removed", not a stranger.
      const d = await withUser(c.env, auth.userId, (sql) => loadBatch(sql, id, { removed: true }))
      if (!d || d.batch.company_id !== auth.companyId) return 'missing' as const
      return withService(c.env, async (sql) => {
        const who = await pressAudience(sql, d, ask, now, appOrigin(c.env))
        if ('error' in who) return who
        const done = await queueReminders(sql, {
          companyId: auth.companyId,
          batchId: id,
          kind: ask.kind,
          candidates: who.candidates,
          by: auth.userId,
          now,
          dry: ask.dry,
        })
        return { ...done, left_out: [...who.left_out, ...done.left_out] }
      })
    })
    if (out === 'missing') fail(404, 'We could not find that batch.')
    if (!out) fail(400, 'We could not line up the reminders. Try again.')
    if ('error' in out) fail(422, out.error)
    // The studio's number cannot send. A dry run still answers for a Wasender number that is only
    // unlinked just now (the sheet shows what would go, and Send is held back); a Send lines nothing up.
    if (out.why && (!ask.dry || out.why === 'no_number' || out.why === 'official')) fail(409, CANNOT_SEND[out.why])
    return c.json(stRemindResponse.parse(out))
  })
