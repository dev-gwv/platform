import { publicName, rankMembers } from '@ipc/domain'
import type { StLeaders } from '@ipc/contracts'
import { initials, scoreBatch, type BatchData } from './shared'

/**
 * The leaderboard (0324), on its own so `shared.ts` stays readable: a first
 * name, a last initial and numbers -- nothing else about anyone leaves the
 * server.
 */

export interface LeaderInput {
  /** The same person across batches: their number, else their member id. */
  key: string
  name: string
  points: number
  attended: number
  past: number
  you: boolean
}

/**
 * The leaderboard as a student may see it: a first name and a last initial,
 * points and attendance. Nothing else about anyone leaves the server.
 */
export function leadersOf(
  inputs: ReadonlyArray<LeaderInput>,
  scope: 'batch' | 'all',
  batchName: string,
  howPoints: string[],
): StLeaders {
  const merged = new Map<string, LeaderInput>()
  for (const i of inputs) {
    const prev = merged.get(i.key)
    merged.set(
      i.key,
      prev
        ? {
            ...prev,
            points: prev.points + i.points,
            attended: prev.attended + i.attended,
            past: prev.past + i.past,
            you: prev.you || i.you,
          }
        : { ...i },
    )
  }
  const ranked = rankMembers([...merged.values()].map((m) => ({ ...m, id: m.key })))
  return {
    // The route says whether the program has run another batch.
    has_other: false,
    scope,
    batch_name: batchName,
    rows: ranked.map((r) => {
      const shown = publicName(r.name)
      return {
        rank: r.rank,
        name: shown,
        initials: initials(shown),
        points: r.points,
        attended: r.attended,
        past: r.past,
        you: r.you,
      }
    }),
    how_points: howPoints,
  }
}

/** One batch's students as leaderboard inputs. */
export function leaderInputs(d: BatchData, memberId: string | null, now: number): LeaderInput[] {
  const you = memberId ? (d.members.find((m) => m.id === memberId)?.phone_norm ?? null) : null
  return scoreBatch(d, now).map((s) => ({
    key: s.member.phone_norm ?? s.member.id,
    name: s.member.name,
    points: s.progress.points,
    attended: s.progress.attended,
    past: s.progress.past,
    you: s.member.id === memberId || (!!you && s.member.phone_norm === you),
  }))
}
