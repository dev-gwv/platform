import type { SessionWindow } from '@ipc/domain'
import type { MissionRow } from './shared'

/**
 * The sentences attendance speaks in (0343): India dates and times in words,
 * "the class ran at another time", "this file is from another day". Pure.
 */

const IST = 330 * 60_000
const DAY = 86_400_000
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const india = (t: number) => new Date(t + IST)

/** "22 Dec". */
export const indiaDate = (t: number): string => `${india(t).getUTCDate()} ${MONTHS[india(t).getUTCMonth()]}`
/** "Tue 22 Dec". */
export const indiaDay = (t: number): string => `${DAYS[india(t).getUTCDay()]} ${indiaDate(t)}`
export const sameIndiaDay = (a: number, b: number): boolean => Math.floor((a + IST) / DAY) === Math.floor((b + IST) / DAY)

/** "8 pm", "3:05 pm"; without `half`, "3:05". */
export function indiaClock(t: number, half = true): string {
  const d = india(t)
  const h = d.getUTCHours()
  const m = d.getUTCMinutes()
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${half ? (h < 12 ? ' am' : ' pm') : ''}`
}

/** "3:05–5:10 pm", "11:30 am–1:10 pm". */
export function indiaSpan(from: number, to: number): string {
  const sameHalf = india(from).getUTCHours() < 12 === india(to).getUTCHours() < 12
  return `${indiaClock(from, !sameHalf)}–${indiaClock(to)}`
}

/**
 * The class ran at another time than the mission says: one sentence saying
 * so, and the real start (to the minute) the mission can be moved to.
 */
export function movedOf(mission: Pick<MissionRow, 'live_at'>, w: SessionWindow | null): { note: string; live_at: string } | null {
  if (!w?.moved || !mission.live_at) return null
  const planned = new Date(mission.live_at).getTime()
  const start = Math.floor(w.start / 60_000) * 60_000
  const when = sameIndiaDay(start, planned)
    ? `The class ran ${indiaSpan(start, w.end)}, not ${indiaClock(planned)}.`
    : `The class ran on ${indiaDay(start)}, ${indiaSpan(start, w.end)}, not on ${indiaDay(planned)} at ${indiaClock(planned)}.`
  return { note: when, live_at: new Date(start).toISOString() }
}

/** "This file is from Tue 15 Dec. Mission 9 is on Tue 22 Dec. ..." -- another day's file is never saved. `first`: when the file's class began. */
export function otherDayWords(first: number, mission: Pick<MissionRow, 'number' | 'live_at'>): string {
  const live = new Date(mission.live_at ?? 0).getTime()
  return sameIndiaDay(first, live)
    ? `This file's class began at ${indiaClock(first)} on ${indiaDay(first)}. Mission ${mission.number} is at ${indiaClock(live)} that day. Pick the right file, or change the mission's time.`
    : `This file is from ${indiaDay(first)}. Mission ${mission.number} is on ${indiaDay(live)}. Pick that day's file, or change the mission's date.`
}
