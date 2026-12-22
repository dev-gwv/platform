/**
 * Two small signals on a lead card (CRM step 1, owner-approved design 12 Dec):
 * where the lead came from, and whether it is stuck.
 *
 * Pure, so the card, the list row and the tests read them the same way. The
 * server works out `stuck_days` with crm_working_days() (0322), the SQL twin of
 * `workingDaysBetween`.
 */

const DAY_MS = 86_400_000
const IST_MS = 330 * 60_000

/** A calendar day (YYYY-MM-DD) as a whole day number, so differences are exact. */
function dayNumber(iso: string): number {
  return Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY_MS)
}

/** India's calendar day of a moment. */
export function indiaDay(at: Date | string): string {
  const t = typeof at === 'string' ? Date.parse(at) : at.getTime()
  return new Date(t + IST_MS).toISOString().slice(0, 10)
}

/**
 * The days after `from` up to and including `to` that are not a Sunday. A
 * lead moved on Saturday is not stuck on Monday: only Monday counts.
 */
export function workingDaysBetween(from: string, to: string): number {
  const a = dayNumber(from)
  const b = dayNumber(to)
  if (!(b > a)) return 0
  // Day 0 (1 Jan 1970) was a Thursday, so a Sunday is a day number ≡ 3 (mod 7).
  const sundaysUpTo = (n: number) => Math.floor((n - 3) / 7)
  return b - a - (sundaysUpTo(b) - sundaysUpTo(a))
}

/** Working days without a stage change that make a lead stuck. */
export const STUCK_AFTER_WORKING_DAYS = 2

/**
 * How many working days an open lead has sat in its stage, when that makes it
 * stuck; null otherwise (booked, lost, archived, or still moving).
 */
export function stuckDays(
  lead: { status: string; is_archived?: boolean | null; stage_changed_at?: string | null; created_at: string },
  now: Date = new Date(),
): number | null {
  if (lead.status === 'converted' || lead.status === 'lost' || lead.is_archived) return null
  const n = workingDaysBetween(indiaDay(lead.stage_changed_at ?? lead.created_at), indiaDay(now))
  return n >= STUCK_AFTER_WORKING_DAYS ? n : null
}

/** What the card's gold line is built from: fields every card already carries. */
export interface CameFromParts {
  source: string | null
  source_label?: string | null | undefined
  partner_name?: string | null | undefined
  partner_kind?: 'partner' | 'wedding' | null | undefined
  referred_by_name?: string | null | undefined
  created_via?: string | null | undefined
}

/** The studio's source words as a person says them; anything else is shown as the studio typed it. */
const SOURCE_WORDS: Record<string, string> = {
  instagram: 'Instagram ad',
  instagram_message: 'Instagram message',
  facebook: 'Facebook lead ad',
  meta: 'Facebook lead ad',
  website: 'Website form',
  webform: 'Website form',
  enquiry: 'Enquiry form',
  google: 'Google',
  whatsapp: 'WhatsApp',
  whatsapp_ad: 'WhatsApp ad',
  referral: 'Referral card',
  walk_in: 'Walk-in',
}

function sourceWords(source: string): string {
  const known = SOURCE_WORDS[source.toLowerCase()]
  if (known) return known
  if (!/^[a-z0-9_]+$/.test(source)) return source
  const s = source.replace(/_/g, ' ')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/**
 * Where the lead came from, in words: "QR · Royal Banquets", "Referred by
 * Sharma family", "Instagram ad", "Website form". Null for a lead typed in by
 * hand with no source worth naming.
 */
export function cameFromWhere(p: CameFromParts): string | null {
  if (p.partner_name) return p.partner_kind === 'wedding' ? `${p.partner_name} QR` : `QR · ${p.partner_name}`
  if (p.referred_by_name) return `Referred by ${p.referred_by_name}`
  if (p.source_label) return p.source_label
  if (p.created_via === 'import') return 'Imported'
  if (!p.source || p.source === 'manual') return null
  return sourceWords(p.source)
}

/** "2 hours ago", "yesterday", "3 days ago", "14 Nov". */
export function agoText(at: string, now: Date = new Date()): string {
  const t = Date.parse(at)
  if (Number.isNaN(t)) return ''
  const mins = Math.floor((now.getTime() - t) / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const days = dayNumber(indiaDay(now)) - dayNumber(indiaDay(new Date(t)))
  if (days <= 0) {
    const hours = Math.floor(mins / 60)
    return `${hours} hour${hours === 1 ? '' : 's'} ago`
  }
  if (days === 1) return 'yesterday'
  if (days < 30) return `${days} days ago`
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(t))
}

/**
 * The whole gold line: where, then when. A referral names who sent them and
 * stops there; a booked lead says when it was booked.
 */
export function cameFromLine(
  lead: CameFromParts & { created_at: string; status?: string | undefined; converted_at?: string | null | undefined },
  now: Date = new Date(),
): string {
  const where = cameFromWhere(lead)
  if (lead.status === 'converted' && lead.converted_at) return [where, `booked ${agoText(lead.converted_at, now)}`].filter(Boolean).join(' · ')
  if (where && lead.referred_by_name && !lead.partner_name) return where
  const when = agoText(lead.created_at, now)
  return where ? `${where} · ${when}` : `Added ${when}`
}

export type NextStep =
  | { kind: 'none'; text: string }
  | { kind: 'late'; text: string; days: number }
  | { kind: 'today' | 'soon' | 'later'; text: string }

const IN = 'Asia/Kolkata'
const clock = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: IN })
const weekday = new Intl.DateTimeFormat('en-IN', { weekday: 'short', timeZone: IN })
const dayMonth = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: IN })

/** "5 pm", "11:30 am": no ":00", lower case. */
function timeText(at: Date): string {
  return clock.format(at).replace(':00', '').replace(/\s?([AP]M)$/i, (_, m: string) => ` ${m.toLowerCase()}`)
}

/**
 * The card's next step from when the next call is due: "Call today 5 pm",
 * "Call back Sat 11 am", "Overdue 2 days", or "No next step". Days are India's.
 */
export function nextStep(followUpAt: string | null, now: Date = new Date(), callback = false): NextStep {
  if (!followUpAt) return { kind: 'none', text: 'No next step' }
  const at = new Date(followUpAt)
  if (Number.isNaN(at.getTime())) return { kind: 'none', text: 'No next step' }
  const diff = dayNumber(indiaDay(at)) - dayNumber(indiaDay(now))
  const verb = callback ? 'Call back' : 'Call'
  if (diff < 0) {
    const days = -diff
    return { kind: 'late', days, text: `Overdue ${days} day${days === 1 ? '' : 's'}` }
  }
  if (diff === 0) return { kind: 'today', text: `${verb} today ${timeText(at)}` }
  if (diff === 1) return { kind: 'soon', text: `${verb} tomorrow ${timeText(at)}` }
  if (diff < 7) return { kind: 'soon', text: `${verb} ${weekday.format(at)} ${timeText(at)}` }
  return { kind: 'later', text: `${verb} ${dayMonth.format(at)}` }
}
