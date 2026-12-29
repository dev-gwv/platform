import type { BatchData } from './shared'
import type { SubmissionRow } from './work'

/**
 * One student's sends and joining day, looked up instead of searched for: a
 * batch is scored student by student, and going through every send for each
 * of them made a class of hundreds cost its square (29 Dec).
 *
 * The lookups are kept for as long as the list they were made from, and only
 * for a list that can no longer change (`loadBatch` freezes what it read);
 * any other list is read afresh each time.
 */
const sendsKept = new WeakMap<object, Map<string, SubmissionRow[]>>()
const joinedKept = new WeakMap<object, Map<string, string>>()

function kept<R, V>(store: WeakMap<object, V>, rows: R[], build: (rows: R[]) => V): V {
  const had = store.get(rows)
  if (had) return had
  const made = build(rows)
  if (Object.isFrozen(rows)) store.set(rows, made)
  return made
}

/** This student's sends in the batch. */
export const sendsBy = (d: Pick<BatchData, 'submissions'>, memberId: string): ReadonlyArray<SubmissionRow> =>
  kept(sendsKept, d.submissions, (rows) => {
    const by = new Map<string, SubmissionRow[]>()
    for (const s of rows) {
      const mine = by.get(s.member_id)
      if (mine) mine.push(s)
      else by.set(s.member_id, [s])
    }
    return by
  }).get(memberId) ?? []

/** When this student joined the batch, or null when they are not in it. */
export const joinedOn = (d: Pick<BatchData, 'members'>, memberId: string): string | null =>
  kept(joinedKept, d.members, (rows) => new Map(rows.map((m) => [m.id, m.created_at]))).get(memberId) ?? null
