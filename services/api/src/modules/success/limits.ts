import { todayInIndia } from '../../lib/dates'

/**
 * Counts that start again each India day (0344): how often a student has sent
 * one assignment today, how many AI checks a student and a studio have used.
 * Kept in this process, like the sign-in limits (the API is one process per
 * server), so a restart starts them again -- which is why the callers also
 * pass what the database already knows (`floor`).
 */
export class DayCounts {
  private day = ''
  private readonly counts = new Map<string, number>()

  constructor(private readonly maxKeys = 50_000) {}

  private roll(today: string) {
    if (today === this.day) return
    this.day = today
    this.counts.clear()
  }

  /** How many are counted today under this key. */
  get(key: string, today = todayInIndia()): number {
    this.roll(today)
    return this.counts.get(key) ?? 0
  }

  /**
   * Count one more under this key, unless that would pass `limit`. `floor` is
   * what is already known to have happened today from elsewhere. Checked and
   * counted in one step, so two requests at the same moment cannot both slip
   * under the limit.
   */
  take(key: string, limit: number, floor = 0, today = todayInIndia()): boolean {
    this.roll(today)
    const used = Math.max(this.counts.get(key) ?? 0, floor)
    if (used >= limit) return false
    this.counts.delete(key)
    this.counts.set(key, used + 1)
    if (this.counts.size > this.maxKeys) this.counts.delete(this.counts.keys().next().value!)
    return true
  }

  /** Give one back: what was counted did not happen after all. */
  release(key: string, today = todayInIndia()) {
    this.roll(today)
    const n = this.counts.get(key) ?? 0
    if (n <= 1) this.counts.delete(key)
    else this.counts.set(key, n - 1)
  }

  clear() {
    this.counts.clear()
  }
}

/** The India day (YYYY-MM-DD) an instant falls on. */
export const indiaDayOf = (iso: string | number | Date): string => todayInIndia(new Date(iso))

/** The first instant of an India day, as an ISO time. */
export const indiaMidnight = (day = todayInIndia()): string => `${day}T00:00:00+05:30`
