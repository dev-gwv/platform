import type { TransactionSql } from 'postgres'
import {
  assignmentCalled,
  assignmentDueAt,
  assignmentWords,
  atRisk,
  atRiskReminderWords,
  classKey,
  classWords,
  reminderLink,
  sendPath,
  successSettings,
  waNumber,
} from '@ipc/domain'
import type { Env } from '../../context'
import { CANNOT_OPEN, NOT_RUNNING, NO_NUMBER, REMOVED, STOPPED, appOrigin, recordingsMissed } from './reminders'
import { loadBatch, reminderSwitches, reminderWords, scoreBatch } from './shared'

/**
 * A reminder as the queue holds it (st_reminders, 0349).
 */
export interface ReminderRow {
  id: string
  company_id: string
  batch_id: string
  member_id: string
  kind: 'class' | 'assignment' | 'at_risk'
  mission_id: string | null
  assignment_id: string | null
  target_at: string | null
  dedupe_key: string
  body: string
  status: 'queued' | 'sending' | 'sent' | 'failed' | 'skipped' | 'cancelled'
  attempts: number
  send_after: string
  expires_at: string
  created_by: string | null
  created_at: string
}

/**
 * What the last look says, the moment a reminder is about to go: send these
 * words to this number, or do not send, and why (kept on the row as its
 * reason, in plain words: "Sent it meanwhile", "The class has started").
 */
export type LastLook = { send: true; to: string; body: string } | { send: false; why: string }

/** The reasons a reminder is not sent after all, as the row keeps them. */
export const SWITCHED_OFF_NOW = 'Switched off'
export const CLASS_GONE = 'The class was removed'
export const CLASS_MOVED = 'The class was moved'
export const CLASS_STARTED = 'The class has started'
export const WORK_GONE = 'The assignment was removed or replaced'
export const WORK_SENT = 'Sent it meanwhile'
export const WORK_NOT_OPEN = 'The assignment is not open yet'
export const NOT_AT_RISK = 'No longer at risk'
export const HAS_CERTIFICATE = 'Holds a certificate'

const no = (why: string): LastLook => ({ send: false, why })

interface Person {
  name: string
  phone_norm: string | null
  paid: boolean
  created_at: string
  archived_at: string | null
  status: string
  open_signin: boolean
  join_code: string
  join_url: string | null
  reminders: unknown
  reminder_words: unknown
  settings: unknown
  stopped: boolean
  seen: boolean
  certified: boolean
}

/**
 * Look at a claimed reminder again and make its words again, from the
 * mission, assignment, batch and student as they are now (the body stored
 * when it was queued is only the preview). `sql` is a service connection;
 * every statement carries the row's company_id and batch_id. `to` is the
 * number as `sendStudioText` takes it (`waNumber`).
 */
export async function lookAgain(sql: TransactionSql, env: Env, row: ReminderRow, now: number): Promise<LastLook> {
  // The student and their batch as they are now. Stopped = ANY row of the
  // studio with this number says so (another batch, a removed one); the app
  // opens as st_sign_in has it (0344).
  const [p] = await sql<Person[]>`
    select m.name, m.phone_norm, m.paid, m.created_at, m.archived_at,
           b.status, b.open_signin, b.join_code, b.join_url, b.reminders, b.reminder_words, b.settings,
           exists (select 1 from st_members o
                    where o.company_id = m.company_id and o.phone_norm = m.phone_norm and o.no_reminders_at is not null) as stopped,
           exists (select 1 from st_attendance a where a.member_id = m.id and (a.minutes > 0 or a.stayed_to_end)) as seen,
           exists (select 1 from st_certificates ct where ct.member_id = m.id) as certified
      from st_members m join st_batches b on b.id = m.batch_id
     where m.id = ${row.member_id} and m.company_id = ${row.company_id} and m.batch_id = ${row.batch_id}`
  if (!p || p.archived_at) return no(REMOVED)
  if (p.status !== 'active') return no(NOT_RUNNING)
  const to = waNumber(p.phone_norm)
  if (!to) return no(NO_NUMBER)
  if (p.stopped) return no(STOPPED)
  // A student shut out since it was lined up must not get the class's Zoom link, nor a link that will not open.
  if (!(p.open_signin || p.paid || p.seen || p.certified)) return no(CANNOT_OPEN)
  const byItself = row.created_by === null
  if (byItself && !reminderSwitches(p.reminders)[row.kind]) return no(SWITCHED_OFF_NOW)
  // The batch's CURRENT join code: "New link" makes the old one stop working at once.
  const origin = appOrigin(env)
  const home = reminderLink(origin, p.join_code)
  // The batch's words as they are now: a change goes into whatever still waits.
  const words = reminderWords(p.reminder_words)

  if (row.kind === 'class') {
    if (!row.mission_id) return no(CLASS_GONE)
    const [m] = await sql<{ number: number; title: string; live_at: string | null; join_url: string | null }[]>`
      select number, title, live_at, join_url from st_missions
       where id = ${row.mission_id} and batch_id = ${row.batch_id} and company_id = ${row.company_id}`
    if (!m) return no(CLASS_GONE)
    // The key is the class and its time to the minute: another time is another reminder, lined up afresh.
    if (!m.live_at || classKey(row.mission_id, m.live_at) !== row.dedupe_key) return no(CLASS_MOVED)
    if (new Date(m.live_at).getTime() <= now) return no(CLASS_STARTED)
    const about = { number: m.number, title: m.title, liveAt: m.live_at, joinUrl: m.join_url ?? p.join_url, link: home }
    return { send: true, to, body: classWords(p.name, about, byItself, words) }
  }

  if (row.kind === 'assignment') {
    if (!row.assignment_id) return no(WORK_GONE)
    const [a] = await sql<
      {
        mission_id: string | null
        kind: 'weekly' | 'monthly'
        title: string
        opens_at: string | null
        due_at: string | null
        created_at: string
        number: number | null
        live_at: string | null
        sent: string | null
      }[]
    >`
      select a.mission_id, a.kind, a.title, a.opens_at, a.due_at, a.created_at, mi.number, mi.live_at,
             (select s.status from st_submissions s where s.assignment_id = a.id and s.member_id = ${row.member_id}) as sent
        from st_assignments a left join st_missions mi on mi.id = a.mission_id
       where a.id = ${row.assignment_id} and a.batch_id = ${row.batch_id} and a.company_id = ${row.company_id}`
    if (!a) return no(WORK_GONE)
    if (a.sent && a.sent !== 'needs_redo') return no(WORK_SENT)
    // Open as the student app has it (isOpen in ./work.ts): its own opening time, else a weekly one once its class has begun.
    const open = a.opens_at
      ? new Date(a.opens_at).getTime() <= now
      : a.kind === 'monthly' || !a.mission_id || (!!a.live_at && new Date(a.live_at).getTime() <= now)
    if (!open) return no(WORK_NOT_OPEN)
    const about = {
      what: assignmentCalled(a.mission_id ? a.number : null, a.title),
      // This student's own deadline, as their app shows it.
      dueAt: assignmentDueAt(a, a.live_at, successSettings(p.settings).deadline_days, p.created_at),
      link: reminderLink(origin, p.join_code, sendPath(row.assignment_id)),
    }
    return { send: true, to, body: assignmentWords(p.name, a.sent === 'needs_redo' ? 'redo' : 'none', about, now, byItself, words) }
  }

  // At risk is worked out from the whole batch, exactly as the admin's list is.
  const d = await loadBatch(sql, row.batch_id)
  if (!d || d.batch.company_id !== row.company_id) return no(NOT_RUNNING)
  const s = scoreBatch(d, now).find((x) => x.member.id === row.member_id)
  if (!s) return no(REMOVED)
  if (s.certificate) return no(HAS_CERTIFICATE)
  if (!atRisk(s.progress)) return no(NOT_AT_RISK)
  const body = atRiskReminderWords(p.name, d.batch.program_name, recordingsMissed(d, s.progress.missions), home, byItself, words)
  return { send: true, to, body }
}
