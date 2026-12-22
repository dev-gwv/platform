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
