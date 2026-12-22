/**
 * The time a period is compared with: the same number of whole months before
 * it, or the same number of days when it is not whole months. While the
 * period is still running it is cut at the same day, so 22 days of December
 * are set beside 22 days of November and never beside all of it.
 */
const DAY_MS = 86_400_000
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`)
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)

export function previousPeriod(from: string, to: string, today: string): { from: string; to: string } | null {
  // All time has nothing before it; a period not begun has nothing to compare.
  if (from <= '2000-01-01' || from > today || to < from) return null
  const elapsed = today < to ? (ms(today) - ms(from)) / DAY_MS : null
  const [fy, fm, fd] = from.split('-').map(Number) as [number, number, number]
  const [ty, tm, td] = to.split('-').map(Number) as [number, number, number]
  const wholeMonths = fd === 1 && td === new Date(Date.UTC(ty, tm, 0)).getUTCDate()
  if (wholeMonths) {
    const months = (ty - fy) * 12 + (tm - fm) + 1
    const start = Date.UTC(fy, fm - 1 - months, 1)
    const end = ms(from) - DAY_MS
    return { from: iso(start), to: iso(elapsed === null ? end : Math.min(end, start + elapsed * DAY_MS)) }
  }
  const days = (ms(to) - ms(from)) / DAY_MS + 1
  const start = ms(from) - days * DAY_MS
  return { from: iso(start), to: iso(elapsed === null ? ms(from) - DAY_MS : start + elapsed * DAY_MS) }
}

/** Up or down against the time before, in whole percent; null when there is nothing to compare with. */
export function changePct(now: number, before: number): number | null {
  return before > 0 ? Math.round(((now - before) / before) * 100) : null
}
