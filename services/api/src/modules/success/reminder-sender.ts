import type { TransactionSql } from 'postgres'
import type { Env } from '../../context'
import { withService } from '../../lib/db'
import { sendStudioText, studioNumber } from '../../lib/studio-sender'
import { WasenderError } from '../../lib/wasender'
import { describeError, log } from '../../lib/log'
import { CUT_OFF_NOTE, sendersStopping } from '../../lib/sender-stop'
import { NOT_RUNNING, NO_NUMBER, REMOVED, STOPPED } from './reminders'
import { CLASS_MOVED, lookAgain, type LastLook, type ReminderRow } from './reminders-look'

/** On a reminder that waited past its moment: a class reminder is no use once the class has begun. */
export const NOT_IN_TIME = 'Not sent in time'

/** On a reminder whose studio no longer has a Wasender number (disconnected, or moved to Meta's). */
export const DISCONNECTED = 'WhatsApp was disconnected'

/**
 * Wasender asking for longer than this is not waited for: the row says why
 * and stops. The same hour as crew messages (LONGEST_WAIT_S in
 * lib/crew-whatsapp.ts, which imports this file: the number is repeated here
 * and a test holds the two together).
 */
export const LONGEST_WAIT_S = 3600

/** Reminders come last in the tick and never hold up the next one: this many, or this long, and the rest wait. */
export const MOST_A_TICK = 20
export const TICK_BUDGET_MS = 10_000

/** A fault of Wasender's own, or of ours before anything left, is tried this many times in all. */
const MOST_TRIES = 3

type Outcome =
  | { kind: 'sent'; id: string; body: string }
  | { kind: 'skipped'; why: string }
  /** Told to wait: the same try again, a little later. */
  | { kind: 'wait'; error: string; seconds: number }
  /** Not sent, and worth another try in two minutes. */
  | { kind: 'again'; error: string }
  | { kind: 'failed'; error: string }

interface Counts {
  sent: number
  failed: number
  skipped: number
  /** Went back to the queue: told to wait, or to be tried again. */
  again: number
}

/**
 * Send the Success Tracker reminders that are due (0349), from each studio's
 * own Wasender number. The last step of the five-second tick, after crew
 * messages and follow-ups, which it never holds up.
 *
 * st_reminders_claim() gives ONE reminder, of a studio whose shared pause is
 * over, and starts that studio's next pause. So the only row this process
 * holds in 'sending' is the one in its hand: when a process dies, "this was
 * going out and may have gone" (releaseStranded) is true of the row it finds.
 *
 * A reminder is looked at again the moment it is to go (lookAgain): the
 * student may have sent the assignment, the class may have moved, the Zoom
 * link may have been corrected. The words are made again then, and what went
 * is what the row keeps. A reminder that is no longer needed is skipped and
 * the studio's pause is handed back, so the next one does not wait for it.
 *
 * Results are as for crew messages (0348): a send Wasender never answered is
 * not sent again; "too soon" waits without counting as a try; a fault of
 * Wasender's own is tried again in two minutes, three times in all.
 */
export async function runStudentReminders(env: Env): Promise<Counts> {
  await tidy(env)
  const out: Counts = { sent: 0, failed: 0, skipped: 0, again: 0 }
  const started = Date.now()
  for (let i = 0; i < MOST_A_TICK; i++) {
    if (sendersStopping() || Date.now() - started >= TICK_BUDGET_MS) break
    const taken = await withService(env, async (sql) => {
      const [row] = await sql<ReminderRow[]>`select * from st_reminders_claim()`
      if (!row) return null
      // The pause the claim just started, read while its lock on the studio's
      // row still holds: a skip hands back this pause and no later one.
      const [w] = await sql<{ next_send_at: string | null }[]>`select next_send_at from company_whatsapp where company_id = ${row.company_id}`
      return { row, pause: w?.next_send_at ?? null }
    })
    if (!taken) break
    const { row, pause } = taken
    // A deploy began while this one was being taken: it was not started, so it goes back.
    if (sendersStopping()) {
      await giveBack(env, row, pause)
      break
    }

    let result: Outcome
    try {
      const look: LastLook = await withService(env, (sql) => lookAgain(sql, env, row, Date.now()))
      if (!look.send) {
        result = { kind: 'skipped', why: look.why.slice(0, 300) || 'No longer needed' }
      } else if (!look.to || !look.body.trim()) {
        result = { kind: 'skipped', why: 'The message could not be made' }
      } else {
        const number = await withService(env, (sql) => studioNumber(sql, row.company_id))
        // Reminders go from a Wasender number only: one that was disconnected, or
        // swapped for Meta's official number since this was lined up, sends nothing.
        if (!number || number.provider !== 'wasender') {
          result = { kind: 'skipped', why: DISCONNECTED }
        } else if (sendersStopping()) {
          await giveBack(env, row, pause)
          break
        } else {
          const body = look.body.slice(0, 2000)
          result = { kind: 'sent', id: (await sendStudioText(env, number, look.to, body)).message_id, body }
        }
      }
    } catch (err) {
      const error = describeError(err).message.slice(0, 300) || 'Could not send'
      if (err instanceof WasenderError) {
        // "Too soon" is not a try; only a fault of Wasender's own is worth another.
        // ...unless it asks for hours (a day's quota used up): that is said, not waited for.
        if (err.fault === 'slow' && err.retryAfter <= LONGEST_WAIT_S) result = { kind: 'wait', error, seconds: err.retryAfter }
        else if (err.fault === 'down' && row.attempts < MOST_TRIES) result = { kind: 'again', error }
        // No answer ('unsure'): it may have gone, so it is never sent again by itself.
        else result = { kind: 'failed', error }
      } else {
        // Our own trouble (the database, the sealed key) before Wasender was asked: nothing went.
        result = row.attempts < MOST_TRIES ? { kind: 'again', error } : { kind: 'failed', error }
      }
    }

    try {
      // Written twice over if the first write fails: a reminder that went must not be left looking unsent.
      await withService(env, (sql) => record(sql, row, result, pause)).catch(() => withService(env, (sql) => record(sql, row, result, pause)))
      if (result.kind === 'sent') out.sent += 1
      else if (result.kind === 'skipped') out.skipped += 1
      else if (result.kind === 'failed') out.failed += 1
      else out.again += 1
    } catch (err) {
      // The row stays 'sending'; the next start says on it that it may have gone.
      log.error({ reminderId: row.id, outcome: result.kind, ...describeError(err) }, 'student reminder result not recorded')
    }
  }
  return out
}

/**
 * Before anything is taken, one statement each: reminders that can no longer
 * go, or are no longer wanted, leave the queue without using the studio's
 * pause. (Taken one by one they would each hold the number for 15-20 seconds
 * and send nothing: a class moved with 300 waiting was an hour of silence.)
 * The look after the claim stays as the last check.
 */
async function tidy(env: Env): Promise<void> {
  const quietly = (what: string) => (err: unknown) => log.warn({ ...describeError(err) }, `student reminders: ${what}`)
  await withService(env, (sql) => sql`
    update st_reminders set status = 'skipped', error = ${NOT_IN_TIME}
     where status = 'queued' and expires_at <= now()`).catch(quietly('late ones not marked'))
  // Disconnected, or now on Meta's official number: these would otherwise go
  // from whichever Wasender number the studio links next.
  await withService(env, (sql) => sql`
    update st_reminders r set status = 'skipped', error = ${DISCONNECTED}
     where r.status = 'queued'
       and not exists (select 1 from company_whatsapp w where w.company_id = r.company_id and w.provider = 'wasender')`).catch(
    quietly('those of a disconnected number not marked'),
  )
  // The same reasons, in the same words, as the last look gives. A class's key
  // is its live time to the minute, so "moved" is judged to the minute too.
  await withService(env, (sql) => sql`
    update st_reminders r set status = 'skipped', error = x.why
      from (
        select q.id,
               case when b.status <> 'active' then ${NOT_RUNNING}
                    when m.archived_at is not null then ${REMOVED}
                    when m.phone_norm is null then ${NO_NUMBER}
                    -- STOP holds for the number, whichever batch's row carries it.
                    when exists (select 1 from st_members o
                                  where o.company_id = m.company_id and o.phone_norm = m.phone_norm and o.no_reminders_at is not null)
                      then ${STOPPED}
                    when q.kind = 'class' and date_trunc('minute', mi.live_at) <> date_trunc('minute', q.target_at) then ${CLASS_MOVED}
               end as why
          from st_reminders q
          join st_batches b on b.id = q.batch_id
          join st_members m on m.id = q.member_id
          left join st_missions mi on mi.id = q.mission_id
         where q.status = 'queued'
      ) x
     where r.id = x.id and x.why is not null and r.status = 'queued'`).catch(quietly('those no longer wanted not marked'))
}

/**
 * Hand back the pause a claim started, when nothing left the number for it.
 * Only the claim's own pause: one made longer since (Wasender said "slow
 * down" to another message) stays.
 */
async function freeNumber(sql: TransactionSql, companyId: string, pause: string | null): Promise<void> {
  if (!pause) return
  await sql`
    update company_whatsapp set next_send_at = now()
     where company_id = ${companyId} and provider = 'wasender' and next_send_at <= ${pause}::timestamptz`
}

async function record(sql: TransactionSql, row: ReminderRow, result: Outcome, pause: string | null): Promise<void> {
  if (result.kind === 'sent') {
    await sql`
      update st_reminders
         set status = 'sent', sent_at = now(), wa_message_id = ${result.id || null}, error = null, body = ${result.body}
       where id = ${row.id}`
    return
  }
  if (result.kind === 'skipped') {
    await sql`update st_reminders set status = 'skipped', error = ${result.why} where id = ${row.id}`
  } else if (result.kind === 'wait') {
    await sql`
      update st_reminders
         set status = 'queued', error = ${result.error}, attempts = greatest(0, attempts - 1),
             send_after = now() + make_interval(secs => ${result.seconds})
       where id = ${row.id}`
  } else if (result.kind === 'again') {
    await sql`
      update st_reminders set status = 'queued', error = ${result.error}, send_after = now() + interval '2 minutes'
       where id = ${row.id}`
  } else {
    await sql`update st_reminders set status = 'failed', error = ${result.error} where id = ${row.id}`
  }
  // Nothing was handed to Wasender for this one: the next does not wait out its pause.
  if (result.kind === 'skipped') await freeNumber(sql, row.company_id, pause)
}

/** A deploy: what was taken but not started goes back, to go from the next process. */
async function giveBack(env: Env, row: ReminderRow, pause: string | null): Promise<void> {
  await withService(env, async (sql) => {
    await sql`
      update st_reminders set status = 'queued', error = null, attempts = greatest(0, attempts - 1)
       where id = ${row.id}
         -- also what a new process's sweep marked while this one still held it (a rolling deploy)
         and (status = 'sending' or (status = 'failed' and error = ${CUT_OFF_NOTE}))`
    await freeNumber(sql, row.company_id, pause)
  }).catch((err: unknown) => log.warn({ reminderId: row.id, ...describeError(err) }, 'student reminders: could not give one back at shutdown'))
}
