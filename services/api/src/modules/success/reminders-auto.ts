import type { TransactionSql } from 'postgres'
import {
  assignmentCalled,
  assignmentKey,
  assignmentWords,
  atRisk,
  atRiskDueNow,
  atRiskKey,
  atRiskReminderWords,
  atRiskRun,
  autoHours,
  classDueNow,
  classKey,
  classWords,
  eveDueNow,
  indiaDayOf,
  indiaHour,
  reminderLink,
  sendPath,
} from '@ipc/domain'
import type { Env } from '../../context'
import { withService } from '../../lib/db'
import { describeError, log } from '../../lib/log'
import { appOrigin, queueReminders, recordingsMissed, sift, type Candidate } from './reminders'
import { isPastAt, loadBatch, reminderSwitches, reminderWords, scoreBatch, type BatchData } from './shared'
import { dueOf, isOpen, pendingForAssignment } from './work'

/**
 * The reminders a batch sends by itself (0349), lined up from the
 * five-minute tick (/cron/messages). Only for a Running batch that has
 * switched the reminder on, in a studio whose Wasender number is sending,
 * and only between 8 am and 8 pm India time (they are sent until 9 pm).
 *
 *   class       from three hours before it, never in its last half hour
 *   assignment  the India day before THE STUDENT'S OWN deadline, from 10 am
 *   at risk     once per run of misses, from 10 am the day after the second
 *
 * A reminder that goes by itself goes only to a number the studio has reason
 * to believe is the student's (`byItselfOk`), and ends "Reply STOP...".
 * Nothing here sends; ./reminder-sender.ts does, one at a time.
 */

const DAY = 86_400_000
const ms = (at: string): number => new Date(at).getTime()

interface ClassDue {
  company_id: string
  batch_id: string
  join_code: string
  reminder_words: unknown
  join_url: string | null
  mission_id: string
  number: number
  title: string
  live_at: string
  member_id: string
  name: string
  phone_norm: string
}

/**
 * Every student owed a class reminder now, in ONE statement and with no
 * batch loaded: this runs every five minutes for every studio. Who may be
 * written to is said here in SQL as ./reminders.ts says it in TypeScript
 * (st_sign_in's test, `byItselfOk`, STOP on any row of the number). A student
 * who already has a row for this class at this time is not read at all.
 */
const classesDue = (sql: TransactionSql, now: number) => sql<ClassDue[]>`
  select b.company_id, b.id as batch_id, b.join_code, b.reminder_words, coalesce(mi.join_url, b.join_url) as join_url,
         mi.id as mission_id, mi.number, mi.title, mi.live_at, m.id as member_id, m.name, m.phone_norm
    from st_missions mi
    join st_batches b on b.id = mi.batch_id
    join company_whatsapp w on w.company_id = b.company_id
    join st_members m on m.batch_id = b.id
   where mi.live_at > ${new Date(now + 30 * 60_000).toISOString()}::timestamptz
     and mi.live_at <= ${new Date(now + 3 * 3_600_000).toISOString()}::timestamptz
     and b.status = 'active' and b.reminders->>'class' = 'true'
     and w.provider = 'wasender' and w.status = 'connected' and company_can_wasender(w.company_id)
     and m.archived_at is null and m.phone_norm is not null
     and (b.open_signin or m.paid
          or exists (select 1 from st_attendance a where a.member_id = m.id and (a.minutes > 0 or a.stayed_to_end))
          or exists (select 1 from st_certificates ct where ct.member_id = m.id))
     and (m.paid or (m.linked_at is not null and m.source <> 'self')
          or exists (select 1 from st_attendance a where a.member_id = m.id and (a.minutes > 0 or a.stayed_to_end)))
     and not exists (select 1 from st_members o
                      where o.company_id = m.company_id and o.phone_norm = m.phone_norm and o.no_reminders_at is not null)
     and not exists (select 1 from st_reminders r
                      where r.member_id = m.id and r.kind = 'class' and r.mission_id = mi.id and r.target_at = mi.live_at)
   order by mi.live_at, b.id, m.name
   limit 3000`

/** The day before each student's own deadline: everyone still to send an open assignment (or asked to send it again). */
async function eveCandidates(sql: TransactionSql, d: BatchData, now: number, origin: string): Promise<Candidate[]> {
  const here = d.members.filter((m) => !m.archived_at)
  const wanted: { memberId: string; make: (name: string) => Omit<Candidate, 'member_id' | 'name' | 'phone'> }[] = []
  for (const a of d.assignments) {
    // Never one that is not open yet: its Send button is not there.
    if (!isOpen(d, a, now)) continue
    const onEve = here.filter((m) => eveDueNow(dueOf(d, a, m.created_at), now))
    if (!onEve.length) continue
    const pending = new Map((await pendingForAssignment(sql, a.id)).map((p) => [p.member_id, p.state]))
    const number = a.mission_id ? (d.missions.find((x) => x.id === a.mission_id)?.number ?? null) : null
    const about = { what: assignmentCalled(number, a.title), link: reminderLink(origin, d.batch.join_code, sendPath(a.id)) }
    for (const m of onEve) {
      const state = pending.get(m.id)
      if (!state) continue
      const dueAt = dueOf(d, a, m.created_at)!
      wanted.push({
        memberId: m.id,
        make: (name) => ({
          key: assignmentKey(a, 'eve'),
          body: assignmentWords(name, state === 'needs_redo' ? 'redo' : 'none', { ...about, dueAt }, now, true, reminderWords(d.batch.reminder_words)),
          // No use once their own deadline has passed: the words say "is due".
          expires_at: ms(dueAt),
          mission_id: a.mission_id,
          assignment_id: a.id,
          target_at: null,
        }),
      })
    }
  }
  if (!wanted.length) return []
  const ids = new Set(wanted.map((x) => x.memberId))
  const ok = new Map((await sift(sql, d, here.filter((m) => ids.has(m.id)), true)).ok.map((m) => [m.id, m]))
  return wanted.flatMap((x) => {
    const m = ok.get(x.memberId)
    return m ? [{ member_id: m.id, name: m.name, phone: m.phone_norm!, ...x.make(m.name) }] : []
  })
}

/**
 * Students who have just become at risk: the last two classes missed, and
 * the one before them not (a student who has stayed away for weeks is not
 * written to when the switch is turned on, nor again after every class).
 * Held back while it could be untrue or unkind:
 *   - until 10 am the day after the second class missed;
 *   - once a later class has begun (that class decides afresh);
 *   - while either missed class still has Zoom names nobody has linked: the
 *     student may have been there under a phone's name;
 *   - when no live class is still to come ("See you at the next live class!").
 */
async function riskCandidates(sql: TransactionSql, d: BatchData, now: number, origin: string): Promise<Candidate[]> {
  if (!d.missions.some((m) => m.live_at && ms(m.live_at) > now)) return []
  const started = d.missions.filter((m) => isPastAt(m, now)).sort((a, b) => ms(b.live_at!) - ms(a.live_at!))
  const latest = started[0]
  if (!latest) return []
  const toLink = new Set(d.attendance.filter((a) => !a.member_id && a.matched_by !== 'ignored').map((a) => a.mission_id))
  const day = indiaDayOf(now)
  const home = reminderLink(origin, d.batch.join_code)
  const due = scoreBatch(d, now).flatMap((s) => {
    if (s.certificate || !atRisk(s.progress)) return []
    const run = atRiskRun(s.progress.missions)
    if (!run || run.firstMissedMissionId !== run.lastTwo[0] || run.lastMissedMissionId !== latest.id) return []
    if (!atRiskDueNow(latest.live_at, now) || run.lastTwo.some((id) => toLink.has(id))) return []
    return [{ member: s.member, run, recordings: recordingsMissed(d, s.progress.missions) }]
  })
  if (!due.length) return []
  const ok = new Set((await sift(sql, d, due.map((x) => x.member), true)).ok.map((m) => m.id))
  return due
    .filter((x) => ok.has(x.member.id))
    .sort((a, b) => (a.member.name < b.member.name ? -1 : a.member.name > b.member.name ? 1 : 0))
    .map((x) => ({
      member_id: x.member.id,
      name: x.member.name,
      phone: x.member.phone_norm!,
      key: atRiskKey({ firstMissedMissionId: x.run.firstMissedMissionId }),
      // Left out for today's limit, the key itself stays free: tomorrow has its own 500.
      full_key: `${atRiskKey({ firstMissedMissionId: x.run.firstMissedMissionId })}:full:${day}`,
      body: atRiskReminderWords(x.member.name, d.batch.program_name, x.recordings, home, true, reminderWords(d.batch.reminder_words)),
      expires_at: now + DAY,
      mission_id: null,
      assignment_id: null,
      target_at: null,
    }))
}

/**
 * Line up every reminder that is due by itself. Called from /cron/messages
 * every five minutes; a second run finds the same students already have
 * their row. One batch failing stops nothing else.
 */
export async function queueDueReminders(env: Env, now: number): Promise<{ queued: number; left_out: number }> {
  const out = { queued: 0, left_out: 0 }
  // Made between 8 am and 8 pm India time; the sender goes on until 9 pm.
  if (!autoHours(now)) return out
  const origin = appOrigin(env)
  const add = (r: { queued: number; limited: number }) => {
    out.queued += r.queued
    out.left_out += r.limited
  }
  const safely = async (what: string, batchId: string, run: () => Promise<void>) => {
    try {
      await run()
    } catch (e) {
      log.warn({ err: describeError(e), what, batchId }, 'student reminders: one batch could not be lined up')
    }
  }

  // ── the live class is today ──
  const due = (await withService(env, (sql) => classesDue(sql, now))).filter((r) => classDueNow(r.live_at, now))
  const classes = new Map<string, ClassDue[]>()
  for (const r of due) classes.set(r.mission_id, [...(classes.get(r.mission_id) ?? []), r])
  for (const rows of classes.values()) {
    const c = rows[0]!
    const about = { number: c.number, title: c.title, liveAt: c.live_at, joinUrl: c.join_url, link: reminderLink(origin, c.join_code) }
    const candidates: Candidate[] = rows.map((r) => ({
      member_id: r.member_id,
      name: r.name,
      phone: r.phone_norm,
      key: classKey(c.mission_id, c.live_at),
      body: classWords(r.name, about, true, reminderWords(c.reminder_words)),
      expires_at: ms(c.live_at),
      mission_id: c.mission_id,
      assignment_id: null,
      target_at: c.live_at,
    }))
    await safely('class', c.batch_id, async () => {
      add(await withService(env, (sql) => queueReminders(sql, { companyId: c.company_id, batchId: c.batch_id, kind: 'class', candidates, by: null, now })))
    })
  }

  // ── the day before an assignment is due, and two classes missed: from 10 am, once an hour a batch ──
  if (indiaHour(now) < 10) return out
  // Taken in one statement, so a second run of the tick (a retry, two processes in a deploy) skips the batch.
  const batches = await withService(
    env,
    (sql) => sql<{ id: string; company_id: string }[]>`
      update st_batches b set reminders_checked_at = now()
       where b.status = 'active' and (b.reminders->>'assignment' = 'true' or b.reminders->>'at_risk' = 'true')
         and (b.reminders_checked_at is null or b.reminders_checked_at < now() - interval '55 minutes')
         and exists (select 1 from company_whatsapp w
                      where w.company_id = b.company_id and w.provider = 'wasender' and w.status = 'connected'
                        and company_can_wasender(w.company_id))
      returning b.id, b.company_id`,
  )
  for (const b of batches) {
    await safely('hourly', b.id, async () => {
      const done = await withService(env, async (sql) => {
        const d = await loadBatch(sql, b.id)
        // Looked at again inside this transaction: the batch may have been moved or switched off since it was taken.
        if (!d || d.batch.company_id !== b.company_id || d.batch.status !== 'active') return []
        const on = reminderSwitches(d.batch.reminders)
        const ask = { companyId: b.company_id, batchId: b.id, by: null, now }
        return [
          on.assignment ? await queueReminders(sql, { ...ask, kind: 'assignment', candidates: await eveCandidates(sql, d, now, origin) }) : null,
          on.at_risk ? await queueReminders(sql, { ...ask, kind: 'at_risk', candidates: await riskCandidates(sql, d, now, origin) }) : null,
        ]
      })
      for (const r of done) if (r) add(r)
    })
  }
  return out
}
