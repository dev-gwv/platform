import type { StLeaders } from '@ipc/contracts'
import { W } from './words'

type Row = StLeaders['rows'][number]

/**
 * The line on top of Leaders: "You are 4th · 120 points behind Riya S." --
 * the person just above; at the top, the one just below. Before anyone has
 * points: "The board starts after the first live class."
 */
export function leadersLine(rows: ReadonlyArray<Row>): string | null {
  if (!rows.length || rows.every((r) => r.points === 0)) return W.leaders.notStarted
  const at = rows.findIndex((r) => r.you)
  const me = rows[at]
  if (!me) return null
  const above = rows.slice(0, at).reverse().find((r) => r.points > me.points)
  if (above) return W.leaders.behind(me.rank, above.points - me.points, above.name)
  const level = rows.find((r, i) => i !== at && r.points === me.points)
  if (level) return W.leaders.level(me.rank, level.name)
  const below = rows.slice(at + 1).find((r) => r.points < me.points)
  return below ? W.leaders.ahead(me.rank, me.points - below.points, below.name) : W.leaders.alone(me.rank)
}

/** Two boards that list the same people with the same points: there is no other batch to show. */
export function sameBoard(a: ReadonlyArray<Row>, b: ReadonlyArray<Row>): boolean {
  return a.length === b.length && a.every((r, i) => r.name === b[i]!.name && r.points === b[i]!.points && r.you === b[i]!.you)
}

/**
 * Whether this batch has another one beside it on the "All time" board, as
 * this phone last learnt it. Asking costs the server every batch of the
 * program, so it is asked once a day, not on every visit.
 */
const OTHER_KEY = (batch: string) => `success-other-batch:${batch}`
const DAY_MS = 86_400_000

export function knownOther(batch: string, now: number): boolean | null {
  try {
    const [flag, at] = (localStorage.getItem(OTHER_KEY(batch)) ?? '').split('|')
    if (!flag || !at || now - Number(at) > DAY_MS) return null
    return flag === '1'
  } catch {
    return null
  }
}

export function rememberOther(batch: string, other: boolean, now: number): void {
  try {
    localStorage.setItem(OTHER_KEY(batch), `${other ? '1' : '0'}|${now}`)
  } catch {
    /* asked again next time */
  }
}
