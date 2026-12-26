import type { TransactionSql } from 'postgres'
import type { Env } from '../../context'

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

/**
 * Look at a claimed reminder again and make its words again, from the
 * mission, assignment, batch and student as they are now (the body stored
 * when it was queued is only the preview). `sql` is a service connection;
 * every statement carries the row's company_id and batch_id. `to` is the
 * number as `sendStudioText` takes it (`waNumber`).
 */
export async function lookAgain(_sql: TransactionSql, _env: Env, _row: ReminderRow, _now: number): Promise<LastLook> {
  throw new Error('lookAgain is not built yet')
}
