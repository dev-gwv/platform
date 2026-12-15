/**
 * India times for the Success Tracker: a live is "Sat 19 Dec, 11 am"
 * wherever the phone thinks it is.
 */
const IST = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...o })

const lower = (s: string) => s.replace(/\s?([ap])\.?m\.?/i, ' $1m').toLowerCase()

/** "11 am", "11:02 am". */
export function istTime(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  const s = IST({ hour: 'numeric', minute: '2-digit', hour12: true }).format(d)
  return lower(s.replace(':00', ''))
}

/** "5 Dec". */
export const istDay = (iso: string | null | undefined): string => (iso ? IST({ day: 'numeric', month: 'short' }).format(new Date(iso)) : '')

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
