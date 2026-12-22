import { successSettings } from '@ipc/domain'
import { dueCertificates } from './graduation'
import { scoreBatch, type BatchData } from './shared'
import { meetingIdFrom } from './zoom'

/**
 * What saving a batch's settings would set off at once (0344), worked out
 * without saving: the certificates the new rule gives now, and the sends
 * whose photos and files the new number of days removes at the next tick.
 * The screen asks first ("Saving this gives certificates to 9 students now").
 * Pure.
 */

export interface BatchChange {
  settings?: unknown
  certificate?: unknown
  status?: BatchData['batch']['status'] | undefined
  mission_count?: number | undefined
}

const DAY = 86_400_000

/**
 * The sends the hourly tick would empty with files kept `days` days: passed
 * that long ago, or waiting (for a check, or for the student to send again)
 * for 30 days or the kept days, whichever is longer. The same rule as
 * st_purge_files (0344).
 */
export function wouldRemove(subs: BatchData['submissions'], days: number, now: number): { sends: number; bytes: number } {
  if (days <= 0) return { sends: 0, bytes: 0 }
  const due = subs.filter((s) => {
    if (!s.files.length) return false
    const decided = s.decided_at ? new Date(s.decided_at).getTime() : null
    if (s.status === 'passed' && decided !== null && decided < now - days * DAY) return true
    return (decided ?? new Date(s.submitted_at).getTime()) < now - Math.max(days, 30) * DAY
  })
  const bytes = due.reduce((n, s) => n + (s.files_meta ?? []).reduce((m, f) => m + (Number(f.size) || 0), 0), 0)
  return { sends: due.length, bytes }
}

/** The batch as it would stand after this save. */
export function withChange(d: BatchData, change: BatchChange): BatchData {
  const settings = change.settings !== undefined ? change.settings : d.batch.settings
  return {
    ...d,
    batch: {
      ...d.batch,
      settings,
      certificate: change.certificate !== undefined ? change.certificate : d.batch.certificate,
      status: change.status ?? d.batch.status,
      mission_count: change.mission_count ?? d.batch.mission_count,
    },
    settings: successSettings(settings),
  }
}

export function dryRun(d: BatchData, change: BatchChange, now: number): { would_issue: number; would_remove: { sends: number; bytes: number } } {
  const next = withChange(d, change)
  return {
    would_issue: dueCertificates(scoreBatch(next, now)).length,
    would_remove: wouldRemove(d.submissions, next.settings.keep_files_days, now),
  }
}

/**
 * The weekly meeting ID a save stores. One the admin typed wins; else the one
 * inside the join link they pasted (`/j/81234567890`); a link with none, sent
 * with an emptied ID box, clears it; otherwise it is left as it was
 * (`undefined`).
 */
export function meetingIdToStore(sent: { id: boolean; url: boolean }, id: string | null, joinUrl: string | null): string | null | undefined {
  if (sent.id && id) return id
  const inLink = sent.url ? meetingIdFrom(joinUrl) : null
  if (inLink) return inLink
  return sent.id ? null : undefined
}
