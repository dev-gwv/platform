import { LIVE_GRACE_MIN } from '@ipc/domain'

/**
 * India time, in the student app's own words: every date reads "Sun 27 Dec,
 * 8 pm", with "Today" and "Tomorrow" where they are true, wherever the phone
 * thinks it is. Pure: `now` is always passed in.
 */
const IST_MS = 330 * 60_000
const DAY_MS = 86_400_000

const ist = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...o })
const at = (iso: string) => new Date(iso)

/** "8 pm", "8:05 pm". */
export function clock(iso: string): string {
  const s = ist({ hour: 'numeric', minute: '2-digit', hour12: true }).format(at(iso))
  return s
    .replace(':00', '')
    .replace(/\s?([ap])\.?m\.?/i, ' $1m')
    .toLowerCase()
}

/** "27 Dec". */
export const shortDay = (iso: string): string => ist({ day: 'numeric', month: 'short' }).format(at(iso))

/** "Sun 27 Dec". */
export const weekDay = (iso: string): string => `${ist({ weekday: 'short' }).format(at(iso))} ${shortDay(iso)}`

/** "December". */
export const monthName = (iso: string): string => ist({ month: 'long' }).format(at(iso))

/** "22 Dec 2026": the day printed on a certificate. */
export const longDay = (iso: string): string => ist({ day: 'numeric', month: 'short', year: 'numeric' }).format(at(iso))

const indiaDayNumber = (t: number) => Math.floor((t + IST_MS) / DAY_MS)

/** Whole India days from now to that instant's day: 0 today, 1 tomorrow, -1 yesterday. */
export const dayGap = (iso: string, now: number): number => indiaDayNumber(at(iso).getTime()) - indiaDayNumber(now)

/** The same India month as now? */
export function sameMonth(iso: string, now: number): boolean {
  const key = (t: number) => new Date(t + IST_MS).toISOString().slice(0, 7)
  return key(at(iso).getTime()) === key(now)
}

/** "Today", "Tomorrow", else "Sun 27 Dec". */
export function dayWords(iso: string, now: number): string {
  const gap = dayGap(iso, now)
  return gap === 0 ? 'Today' : gap === 1 ? 'Tomorrow' : weekDay(iso)
}

/** "Today 8 pm", "Tomorrow 8 pm", "Sun 27 Dec, 8 pm". */
export function whenWords(iso: string, now: number): string {
  const gap = dayGap(iso, now)
  return gap === 0 ? `Today ${clock(iso)}` : gap === 1 ? `Tomorrow ${clock(iso)}` : `${weekDay(iso)}, ${clock(iso)}`
}

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** How far off something still to come is: "in 20 minutes", "in 2 hours", "in 5 days". Past or within a minute: "now". */
export function inWords(iso: string, now: number): string {
  const ms = at(iso).getTime() - now
  if (ms < 60_000) return 'now'
  const min = Math.round(ms / 60_000)
  if (min < 60) return `in ${many(min, 'minute')}`
  const gap = dayGap(iso, now)
  if (gap <= 0 || min < 24 * 60) return `in ${many(Math.round(min / 60), 'hour')}`
  return gap === 1 ? 'tomorrow' : `in ${many(gap, 'day')}`
}

/** A deadline still ahead, by the India calendar: "due today", "due tomorrow", "due in 2 days". */
export function dueWords(iso: string, now: number): string {
  const gap = dayGap(iso, now)
  return gap <= 0 ? 'due today' : gap === 1 ? 'due tomorrow' : `due in ${gap} days`
}

/** Has this instant passed? */
export const isOver = (iso: string | null | undefined, now: number): boolean => !!iso && at(iso).getTime() < now

/**
 * Can this live class be joined this minute? The server keeps the link while
 * the class is on by the clock (to half an hour past its planned end),
 * whatever the student's own state: someone already marked "came" or "left
 * early" may have dropped off and wants back in.
 */
export const joinableNow = (m: { join_url: string | null; live_at: string | null; duration_min: number }, now: number): boolean => {
  if (!m.join_url || !m.live_at) return false
  const start = at(m.live_at).getTime()
  return start <= now && now < start + (m.duration_min + LIVE_GRACE_MIN) * 60_000
}

/** "1 h 52 min", "45 min", "2 h". */
export function minutesWords(n: number): string {
  const h = Math.floor(n / 60)
  const m = n % 60
  if (!h) return `${m} min`
  return m ? `${h} h ${m} min` : `${h} h`
}

/** "2.1 MB", "860 KB". */
export const sizeWords = (bytes: number): string =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`

/** 4 -> "4th", 21 -> "21st". */
export function ordinal(n: number): string {
  const tens = n % 100
  if (tens >= 11 && tens <= 13) return `${n}th`
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
}
