import { isPlaceholderName } from '@ipc/domain'

/**
 * India times for the Success Tracker: a live is "Sat 19 Dec, 11 am"
 * wherever the phone thinks it is.
 */
const IST = (o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...o })

const lower = (s: string) => s.replace(/\s?([ap])\.?m\.?/i, ' $1m').toLowerCase()

/** "11 am", "11:02 am". */
export function istTime(iso: string | number | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  const s = IST({ hour: 'numeric', minute: '2-digit', hour12: true }).format(d)
  return lower(s.replace(':00', ''))
}

/** "5 Dec". */
export const istDay = (iso: string | number | null | undefined): string =>
  iso ? IST({ day: 'numeric', month: 'short' }).format(new Date(iso)) : ''

/** "Sun 20 Dec": the day with its weekday, no time. */
export const istDayLong = (iso: string | number | null | undefined): string =>
  iso ? `${IST({ weekday: 'short' }).format(new Date(iso))} ${istDay(iso)}` : ''

/** "Thu": just the weekday. */
export const istWeekday = (iso: string | number | null | undefined): string =>
  iso ? IST({ weekday: 'short' }).format(new Date(iso)) : ''

/** "Sat 19 Dec, 11 am". */
export function istWhen(iso: string | null | undefined): string {
  if (!iso) return 'Time to be set'
  const d = new Date(iso)
  return `${IST({ weekday: 'short' }).format(d)} ${istDay(iso)}, ${istTime(iso)}`
}

/** "1 h 56 min", "45 min", "2 h". */
export function minutesText(n: number): string {
  const h = Math.floor(n / 60)
  const m = n % 60
  if (!h) return `${m} min`
  return m ? `${h} h ${m} min` : `${h} h`
}

/** "YYYY-MM-DD" and "HH:MM" of an instant, in India. */
export function istParts(iso: string | null | undefined): { date: string; time: string } {
  if (!iso) return { date: '', time: '' }
  const t = new Date(new Date(iso).getTime() + 330 * 60_000).toISOString()
  return { date: t.slice(0, 10), time: t.slice(11, 16) }
}

/** The instant a date and a time in India name. */
export const istInstant = (date: string, time: string): string | null =>
  date ? new Date(`${date}T${time || '11:00'}:00+05:30`).toISOString() : null

/** "4 min ago", "3 h ago", "2 days ago". */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return ''
  const m = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000))
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24)
  return `${d} day${d === 1 ? '' : 's'} ago`
}

/** Whole India days from now to an instant's day (negative = past). */
export function istDayGap(iso: string | number, now: number): number {
  const day = (t: number) => Math.floor((t + 330 * 60_000) / 86_400_000)
  return day(new Date(iso).getTime()) - day(now)
}

/** "1 student", "3 students"; `many` for a plural that is not just an s ("person", "people"). */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

/** "8", "8 and 9", "7, 8 and 9". */
export function listWords(items: ReadonlyArray<string | number>): string {
  const a = items.map(String)
  if (a.length <= 1) return a[0] ?? ''
  return `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`
}

/** A live class still to come: "Today at 8 pm", "Tomorrow at 8 pm", "In 3 days" -- by the India calendar. */
export function comingWords(iso: string, now = Date.now()): string {
  const d = istDayGap(iso, now)
  if (d <= 0) return `Today at ${istTime(iso)}`
  if (d === 1) return `Tomorrow at ${istTime(iso)}`
  return `In ${d} days`
}

/**
 * A deadline inside a sentence: "due Thu 24 Dec" before it, "was due Thu 24
 * Dec" after; '' without one. Never "closed": a late send is still taken
 * (for half the points) and still counts for graduating.
 */
export function dueShort(dueAt: string | null | undefined, now = Date.now()): string {
  if (!dueAt) return ''
  return `${new Date(dueAt).getTime() > now ? 'due' : 'was due'} ${istDayLong(dueAt)}`
}

/** "Due today", "Due tomorrow", "Due in 2 days", "1 day late" -- by the India calendar. */
export function dueWords(dueAt: string | null | undefined, now = Date.now()): string {
  if (!dueAt) return 'No deadline yet'
  if (new Date(dueAt).getTime() < now) {
    const late = Math.max(1, -istDayGap(dueAt, now))
    return `${late} day${late === 1 ? '' : 's'} late`
  }
  const d = istDayGap(dueAt, now)
  if (d <= 0) return 'Due today'
  if (d === 1) return 'Due tomorrow'
  return `Due in ${d} days`
}

/** "Sent Mon 7 Dec, 8:14 pm · 2 days before the deadline". */
export function sentWords(sentAt: string, dueAt: string | null | undefined): string {
  const head = `Sent ${istWhen(sentAt)}`
  if (!dueAt) return head
  const gap = istDayGap(dueAt, new Date(sentAt).getTime())
  const late = new Date(sentAt).getTime() > new Date(dueAt).getTime() + 59_999
  if (late) {
    const n = Math.max(1, -gap)
    return `${head} · ${n} day${n === 1 ? '' : 's'} after the deadline`
  }
  if (gap <= 0) return `${head} · on the deadline day`
  return `${head} · ${gap} day${gap === 1 ? '' : 's'} before the deadline`
}

/** A student's first name, or '' for one the list gave no name: "Student 0006" is a stand-in, not what anyone is called. */
export function firstName(name: string): string {
  const whole = name.trim()
  return isPlaceholderName(whole) ? '' : (whole.split(/\s+/)[0] ?? '')
}

/** How a message to a student opens: "Hi Priya," -- and plain "Hi," when their name is not known yet. */
export const hi = (name: string): string => {
  const first = firstName(name)
  return first ? `Hi ${first},` : 'Hi,'
}

/** How the admin's own screens call a student in a sentence: the first name, or the whole stand-in ("Student 0006"). */
export const callName = (name: string): string => firstName(name) || name.trim()
