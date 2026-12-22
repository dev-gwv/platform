import { atRisk, graduationWords } from '@ipc/domain'
import type { StOverview } from '@ipc/contracts'
import { courseDone, needsOf, stageOf } from './graduation'
import { batchOut, isPastAt, missionOut, scoreBatch, type BatchData } from './shared'
import { dueOf, workCounts } from './work'

/**
 * The admin's overview of a batch (0324, grown in 0344): this week's numbers,
 * what needs them, how the batch stands on graduating. On its own so
 * `shared.ts` stays readable.
 */

const bytesOf = (subs: ReadonlyArray<BatchData['submissions'][number]>) =>
  subs.reduce((n, x) => n + (x.files_meta ?? []).reduce((m, f) => m + (Number(f.size) || 0), 0), 0)

/** The admin's overview of a batch. `sheetReader`: the address a private sheet is shared with, when the server has a Google account and this studio may use it (`sheetAccountFor`). */
export function overviewOf(d: BatchData, now: number, zoomConfigured: boolean, sheetReader: string | null = null): StOverview {
  const scored = scoreBatch(d, now)
  const past = d.missions.filter((m) => isPastAt(m, now))
  // Students still in the batch: a removed one is in no count, and neither are their rows or sends.
  const members = d.members.filter((m) => !m.archived_at)
  const here = new Set(members.map((m) => m.id))
  const students = members.length
  const rowsOf = (id: string) => d.attendance.filter((a) => a.mission_id === id)
  // Came = as the engine counts it: a student still in the batch whose row is not "absent".
  const cameOf = (id: string) => rowsOf(id).filter((a) => !!a.member_id && here.has(a.member_id) && (a.minutes > 0 || a.stayed_to_end))
  // The last live whose attendance is in: a class that has just started is not "0 came".
  const lastPast = [...past].reverse().find((m) => m.recorded || cameOf(m.id).length > 0)
  const last = lastPast
    ? (() => {
        const rows = cameOf(lastPast.id)
        const came = rows.length
        return {
          number: lastPast.number,
          came,
          stayed: rows.filter((a) => a.stayed_to_end).length,
          pct: students ? Math.min(100, Math.round((came / students) * 100)) : 0,
        }
      })()
    : null
  // At risk = missed the last two lives (the owner's definition). Overdue work is the "Behind" stage.
  const risk = scored
    .filter((s) => !s.certificate && atRisk(s.progress))
    .map((s) => {
      const missed = s.progress.missions
        .filter((m) => m.state === 'missed')
        .slice(-2)
        .map((m) => m.number)
      return {
        id: s.member.id,
        name: s.member.name,
        phone: s.member.phone_norm,
        reason: `Missed missions ${missed.join(' and ')}`,
      }
    })
  const stages = scored.map((s) => stageOf(s))
  const synced = d.missions
    .map((m) => m.zoom_synced_at)
    .filter((x): x is string => !!x)
    .sort()
  return {
    batch: batchOut({ ...d.batch, members: students }),
    week:
      Math.min(d.batch.mission_count, past.length + (past.length < d.missions.length ? 1 : 0)) || 1,
    students,
    linked: members.filter((m) => m.linked_at).length,
    last_live: last,
    average_success: scored.length
      ? Math.round(scored.reduce((n, s) => n + s.progress.success_pct, 0) / scored.length)
      : 0,
    unmatched: d.attendance.filter((a) => !a.member_id && a.matched_by !== 'ignored').length,
    at_risk: risk,
    missions: d.missions.map((m) => {
      const rows = rowsOf(m.id)
      const had = rows.length > 0
      const came = cameOf(m.id)
      return {
        ...missionOut(m),
        registered: students,
        came: had ? came.length : null,
        till_end: had ? came.filter((a) => a.stayed_to_end).length : null,
        unmatched: rows.filter((a) => !a.member_id && a.matched_by !== 'ignored').length,
        past: isPastAt(m, now),
        work: (() => {
          const a = d.assignments.find((x) => x.mission_id === m.id)
          return a ? { id: a.id, due_at: dueOf(d, a), ...workCounts(d, a.id) } : null
        })(),
      }
    }),
    monthly: d.assignments
      .filter((a) => a.kind === 'monthly')
      .map((a) => ({ id: a.id, title: a.title, due_at: dueOf(d, a), ...workCounts(d, a.id) })),
    to_check: d.submissions.filter((x) => x.status === 'needs_review' && here.has(x.member_id)).length,
    mission_now: past[past.length - 1]?.number ?? d.missions[0]?.number ?? null,
    mission_last: d.missions[d.missions.length - 1]?.number ?? null,
    graduation: {
      graduated: stages.filter((x) => x === 'graduated').length,
      waiting: stages.filter((x) => x === 'ready').length,
      close: stages.filter((x) => x === 'close').length,
      behind: stages.filter((x) => x === 'behind').length,
      rule: graduationWords(d.settings.graduation),
      // Nothing left to send: their certificates come once the last class's attendance is counted.
      counting: scored.filter((s) => s.counting).length,
    },
    files_bytes: bytesOf(d.submissions.filter((x) => x.files.length > 0)),
    files_waiting_bytes: bytesOf(d.submissions.filter((x) => x.files.length > 0 && x.status !== 'passed')),
    course: {
      done: courseDone(d, now),
      last_live_at: d.missions.map((m) => m.live_at).filter((x): x is string => !!x).sort().pop() ?? null,
      planned: d.batch.mission_count,
      made: d.missions.length,
    },
    needs: needsOf(d, scored, risk.length, now),
    sheet_reader: sheetReader,
    zoom: { configured: zoomConfigured, last_synced_at: synced[synced.length - 1] ?? null },
    paid: {
      configured: !!d.batch.paid_sheet_url,
      matched: members.filter((m) => m.paid).length,
      synced_at: d.batch.paid_synced_at,
      error: d.batch.paid_sync_error,
    },
  }
}
