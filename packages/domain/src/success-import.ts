import { parseCsv } from './csv'
import { mergeIntervals, minutesWithin, phoneNorm, sessionWindow, stayedTillEnd, type Interval, type StayedRule } from './success'

/**
 * Getting people into the Success Tracker (0324, grown in 0344): Zoom's
 * participants report (an uploaded CSV, or the same rows from Zoom's API),
 * matched to the batch's students. The student list itself (a Google Sheet,
 * a paste, a push from TagMango / Pabbly) is in success-roster.ts, and is
 * exported from here too. Pure, so every rule here is tested without Zoom
 * or Google.
 */

// ── Zoom participants ──────────────────────────────────────────────────

/** One person as Zoom saw them, every visit merged in. */
export interface ZoomPerson {
  /** Their email, or their name when Zoom has no email. */
  key: string
  name: string
  /** The name in brackets in "Name (Original Name)", when it differs. */
  alt_name: string | null
  email: string | null
  /** Ten digits when they typed their number into their Zoom name. */
  phone: string | null
  visits: Interval[]
  /** 2, 3...: another person in the same class under the very same name ("iPhone (2)"). */
  nth?: number
}

/** One raw row: a single join-to-leave, from the CSV or the API. */
export interface ZoomVisit {
  name: string
  email: string | null
  joined_at: string
  left_at: string
}

/** How a report writes "5 December": month first (Zoom's default) or day first. */
export type DateOrder = 'mdy' | 'dmy'

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const CLOCK = String.raw`(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp])?\.?\s*[Mm]?\.?`

interface DateParts {
  /** The three numbers of the date as written; `first` and `second` are day and month in the file's own order. */
  year: number
  first: number
  second: number
  /** The order is not in doubt: the year came first, or the month was a word. */
  fixed: 'ymd' | 'named' | null
  h: number
  mi: number
  se: number
}

/** The numbers in a report time, before deciding which of the first two is the day. */
function dateParts(raw: string): DateParts | null {
  const s = raw.trim()
  const clock = (m: RegExpExecArray, at: number) => {
    let h = Number(m[at])
    const half = m[at + 3]?.toLowerCase()
    if (half === 'p' && h < 12) h += 12
    if (half === 'a' && h === 12) h = 0
    return { h, mi: Number(m[at + 1]), se: Number(m[at + 2] ?? 0) }
  }
  const year = (y: string) => (y.length <= 2 ? 2000 + Number(y) : Number(y))
  // 2026-12-05 11:02:13, 2026/12/05 11:02
  let m = new RegExp(String.raw`^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})[ T,]+${CLOCK}$`).exec(s)
  if (m) return { year: Number(m[1]), first: Number(m[2]), second: Number(m[3]), fixed: 'ymd', ...clock(m, 4) }
  // 12/05/2026 11:02:13 AM, 05/12/26 11:02, 05-12-2026 11:02
  m = new RegExp(String.raw`^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})[ T,]+${CLOCK}$`).exec(s)
  if (m) return { year: year(m[3]!), first: Number(m[1]), second: Number(m[2]), fixed: null, ...clock(m, 4) }
  // Dec 5, 2026 11:02 AM
  m = new RegExp(String.raw`^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})[ T,]+${CLOCK}$`).exec(s)
  if (m) {
    const mo = MONTHS.indexOf(m[1]!.slice(0, 3).toLowerCase()) + 1
    return mo ? { year: Number(m[3]), first: mo, second: Number(m[2]), fixed: 'named', ...clock(m, 4) } : null
  }
  // 5 Dec 2026 11:02
  m = new RegExp(String.raw`^(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})[ T,]+${CLOCK}$`).exec(s)
  if (m) {
    const mo = MONTHS.indexOf(m[2]!.slice(0, 3).toLowerCase()) + 1
    return mo ? { year: Number(m[3]), first: mo, second: Number(m[1]), fixed: 'named', ...clock(m, 4) } : null
  }
  return null
}

/**
 * A Zoom report time as an ISO instant. The report is in the Zoom account's
 * time zone, which the admin confirms (India by default: +330 minutes).
 * Reads "12/05/2026 11:02:13 AM", "12/05/26 23:02", "2026-12-05 11:02:13",
 * "2026/12/05 11:02", "Dec 5, 2026 11:02 AM" and an ISO time that already
 * carries its zone. `order` says which of the first two numbers is the day in
 * a slash date; a report decides it once for the whole file (parseZoomReport).
 */
export function zoomTime(raw: string, offsetMin = 330, order: DateOrder = 'mdy'): string | null {
  const s = raw.trim()
  if (!s) return null
  if (/T.*(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    const d = new Date(s)
    return Number.isNaN(d.getTime()) ? null : d.toISOString()
  }
  const p = dateParts(s)
  if (!p) return null
  const [mo, d] = p.fixed || order === 'mdy' ? [p.first, p.second] : [p.second, p.first]
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || p.h > 23 || p.mi > 59 || p.se > 59) return null
  const local = Date.UTC(p.year, mo - 1, d, p.h, p.mi, p.se)
  return new Date(local - offsetMin * 60_000).toISOString()
}

/**
 * Month first or day first? A first number over 12 can only be a day, a
 * second number over 12 only a day too; when every date reads both ways, the
 * order that lands nearest the mission's own live time (the same India day,
 * when the file is the right one). With nothing to go by: month first, as
 * Zoom writes it unless the account says otherwise.
 */
export function dateOrderOf(cells: ReadonlyArray<string>, liveAt: string | null = null, offsetMin = 330): DateOrder {
  const dates = cells.map(dateParts).filter((p): p is DateParts => !!p && !p.fixed)
  if (dates.some((p) => p.first > 12)) return 'dmy'
  if (dates.some((p) => p.second > 12)) return 'mdy'
  const live = liveAt ? new Date(liveAt).getTime() : NaN
  const sample = cells.find((c) => {
    const p = dateParts(c)
    return !!p && !p.fixed
  })
  if (!sample || !Number.isFinite(live)) return 'mdy'
  const far = (order: DateOrder) => {
    const t = zoomTime(sample, offsetMin, order)
    return t ? Math.abs(new Date(t).getTime() - live) : Infinity
  }
  return far('dmy') < far('mdy') ? 'dmy' : 'mdy'
}

/** "Priya S (Priya Shah)" -> shown "Priya S", original "Priya Shah". */
export function splitZoomName(raw: string): { name: string; alt: string | null } {
  const s = raw.trim()
  const m = /^(.*?)\s*\(([^()]+)\)\s*$/.exec(s)
  if (!m || !m[1]) return { name: s, alt: null }
  const alt = m[2]!.trim()
  return { name: m[1].trim(), alt: alt && alt.toLowerCase() !== m[1].trim().toLowerCase() ? alt : null }
}

/**
 * A Zoom name in its parts: the name shown, the original name in brackets,
 * and the count when it is the second or third person under the same name in
 * one class ("iPhone (2)", "Priya S (2) (Priya Shah)").
 */
export function zoomNameParts(raw: string): { name: string; alt: string | null; nth: number | null } {
  let { name, alt } = splitZoomName(raw)
  let nth: number | null = null
  if (alt && /^\d{1,2}$/.test(alt)) {
    nth = Number(alt)
    alt = null
  } else {
    const m = /^(.+?)\s*\((\d{1,2})\)$/.exec(name)
    if (m) {
      name = m[1]!.trim()
      nth = Number(m[2])
    }
  }
  return { name, alt, nth: nth && nth > 1 ? nth : null }
}

/** Lower case, letters and digits only, single spaces. */
export function normName(s: string | null | undefined): string {
  return (s ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * How one Zoom person is told from another: their email, else their name
 * (the original one when Zoom shows both), with the count for a second person
 * under the same name. The same for a fresh report and for a stored row, so
 * a link made by hand finds its person again after a re-read.
 */
export function personKey(zoomName: string | null | undefined, email: string | null | undefined): string {
  const mail = email?.trim().toLowerCase()
  if (mail) return mail
  const { name, alt, nth } = zoomNameParts(zoomName ?? '')
  return `name:${normName(alt ?? name)}${nth ? `#${nth}` : ''}`
}

const DEVICE_WORDS = new Set([
  'iphone', 'ipad', 'ipod', 'android', 'galaxy', 'redmi', 'vivo', 'oppo', 'realme', 'oneplus', 'samsung', 'pixel', 'poco',
  'xiaomi', 'motorola', 'moto', 'nokia', 'infinix', 'tecno', 'iqoo', 'lenovo', 'huawei', 'macbook', 'laptop', 'desktop',
  'windows', 'tablet', 'tab', 'nord', 'narzo', 'reno',
])
const DEVICE_FILLER = new Set([
  'zoom', 'user', 'phone', 'mobile', 'guest', 'participant', 'student', 'my', 'the', 'new', 'one', 'plus', 'pro', 'max',
  'ultra', 'lite', 'mini', 'note', 'air', 'edge', 'neo', 'play', 'prime', 'hot', 'spark', 'nothing', 'pc', 'mac',
])

/**
 * Is this the name of a device rather than of a person ("iPhone", "Galaxy
 * S21", "Redmi Note 9 Pro", "Zoom user", "CPH2239")? Such a name is never
 * remembered for next week: two students can both be "iPhone". A name that
 * also holds a person's own word ("Priya's iPhone") is theirs and is kept.
 */
export function deviceName(raw: string | null | undefined): boolean {
  const s = (raw ?? '').trim()
  if (s.includes('@')) return false
  const tokens = normName(s).split(' ').filter(Boolean)
  if (!tokens.length) return true
  const words = tokens.filter((t) => !DEVICE_WORDS.has(t) && !DEVICE_FILLER.has(t) && !/\p{N}/u.test(t))
  if (words.some((t) => [...t].length >= 3)) return false
  if (tokens.some((t) => DEVICE_WORDS.has(t) || /\p{N}/u.test(t))) return true
  return words.length === 0
}

const findCol = (header: string[], re: RegExp) => header.findIndex((h) => re.test(h.trim()))

export interface ZoomReport {
  visits: ZoomVisit[]
  skipped: number
  /**
   * The file was exported with "Show unique users" ticked: one line a person
   * and no join or leave time, so nobody's minutes can be worked out.
   */
  unique: boolean
  /** How the file writes its dates, when it had to be decided. */
  order: DateOrder
}

/**
 * The visits in a Zoom participants report. Zoom puts a meeting summary above
 * the participants table, so the table starts at the first row that has both
 * a name column and a join time. `liveAt` (the mission's own time) settles
 * whether "05/12/2026" is 5 December or 12 May when the file alone cannot.
 * Time in the waiting room is not time in class.
 */
export function parseZoomReport(text: string, offsetMin = 330, liveAt: string | null = null): ZoomReport {
  const rows = parseCsv(text)
  const at = rows.findIndex((r) => r.some((c) => /^name\b|participant/i.test(c.trim())) && r.some((c) => /join\s*time/i.test(c)))
  if (at < 0) {
    const unique = rows.some((r) => r.some((c) => /^name\b/i.test(c.trim())) && r.some((c) => /duration/i.test(c)))
    return { visits: [], skipped: 0, unique, order: 'mdy' }
  }
  const header = rows[at]!
  const nameCol = findCol(header, /^name\b|participant/i)
  const emailCol = findCol(header, /e-?mail/i)
  const joinCol = findCol(header, /join\s*time/i)
  const leaveCol = findCol(header, /leave\s*time/i)
  const durCol = findCol(header, /duration/i)
  const waitCol = findCol(header, /waiting\s*room/i)
  const body = rows.slice(at + 1)
  const order = dateOrderOf(
    body.flatMap((r) => [r[joinCol] ?? '', leaveCol >= 0 ? (r[leaveCol] ?? '') : '']),
    liveAt,
    offsetMin,
  )
  const visits: ZoomVisit[] = []
  let skipped = 0
  for (const r of body) {
    if (r.every((c) => !c.trim())) continue
    if (waitCol >= 0 && /^(yes|y|true)$/i.test((r[waitCol] ?? '').trim())) continue
    const name = (r[nameCol] ?? '').trim()
    const joined = zoomTime(r[joinCol] ?? '', offsetMin, order)
    let left = leaveCol >= 0 ? zoomTime(r[leaveCol] ?? '', offsetMin, order) : null
    if (joined && !left && durCol >= 0) {
      const mins = Number((r[durCol] ?? '').trim())
      if (Number.isFinite(mins)) left = new Date(new Date(joined).getTime() + mins * 60_000).toISOString()
    }
    if (!name || !joined || !left) {
      skipped++
      continue
    }
    const email = emailCol >= 0 ? (r[emailCol] ?? '').trim().toLowerCase() || null : null
    visits.push({ name, email, joined_at: joined, left_at: left })
  }
  return { visits, skipped, unique: false, order }
}

/** Zoom's report API rows (`report/meetings/{id}/participants`). */
export interface ZoomApiParticipant {
  name?: string
  user_email?: string
  join_time?: string
  leave_time?: string
  duration?: number
  /** "in_meeting" or "in_waiting_room", when Zoom says. */
  status?: string
}

export function visitsFromApi(rows: ReadonlyArray<ZoomApiParticipant>): ZoomVisit[] {
  const out: ZoomVisit[] = []
  for (const r of rows) {
    if (r.status === 'in_waiting_room') continue
    const joined = r.join_time ? zoomTime(r.join_time) : null
    let left = r.leave_time ? zoomTime(r.leave_time) : null
    if (joined && !left && typeof r.duration === 'number')
      left = new Date(new Date(joined).getTime() + r.duration * 1000).toISOString()
    if (!r.name?.trim() || !joined || !left) continue
    out.push({ name: r.name.trim(), email: r.user_email?.trim().toLowerCase() || null, joined_at: joined, left_at: left })
  }
  return out
}

// ── Which session is this live's ───────────────────────────────────────

const HOUR = 3_600_000
/** A session belongs to a live when its first join is within this long of the live's time (a weekly class reuses one link). */
export const SAME_LIVE_MS = 12 * HOUR
/** The room empty for longer than this is another session (a test in the morning, the class at night). */
const SESSION_GAP_MS = 45 * 60_000

export interface ZoomSession {
  visits: ZoomVisit[]
  /** Its first join and last leave (ms). */
  first: number
  last: number
}

/** The visits as the sessions they were: a new one begins once the room has been empty for 45 minutes. */
export function sessionsIn(visits: ReadonlyArray<ZoomVisit>): ZoomSession[] {
  const sorted = visits
    .map((v) => ({ v, from: new Date(v.joined_at).getTime(), to: new Date(v.left_at).getTime() }))
    .filter((x) => Number.isFinite(x.from) && Number.isFinite(x.to))
    .sort((a, b) => a.from - b.from)
  const out: ZoomSession[] = []
  for (const x of sorted) {
    const cur = out[out.length - 1]
    if (cur && x.from <= cur.last + SESSION_GAP_MS) {
      cur.visits.push(x.v)
      cur.last = Math.max(cur.last, x.to)
    } else out.push({ visits: [x.v], first: x.from, last: Math.max(x.to, x.from) })
  }
  return out
}

/**
 * The session that is this mission's live -- one rule for a Zoom read and an
 * uploaded file: the one whose first join is within 12 hours of the live's
 * time; several that day, the one that overlaps the planned time, else the
 * longest. `ok: false` when there is none: `first` is when the nearest one
 * began, so the admin can be told which day the file is from. A mission with
 * no time yet takes everything.
 */
export function pickSession(
  visits: ReadonlyArray<ZoomVisit>,
  liveAt: string | null,
  durationMin: number,
): { ok: true; session: ZoomSession; others: number } | { ok: false; first: number | null } {
  const sessions = sessionsIn(visits)
  if (!sessions.length) return { ok: false, first: null }
  const live = liveAt ? new Date(liveAt).getTime() : NaN
  if (!Number.isFinite(live)) {
    const all = sessions.flatMap((s) => s.visits)
    return { ok: true, session: { visits: all, first: sessions[0]!.first, last: Math.max(...sessions.map((s) => s.last)) }, others: 0 }
  }
  const near = sessions.filter((s) => Math.abs(s.first - live) <= SAME_LIVE_MS)
  if (!near.length) {
    const nearest = [...sessions].sort((a, b) => Math.abs(a.first - live) - Math.abs(b.first - live))[0]!
    return { ok: false, first: nearest.first }
  }
  const end = live + durationMin * 60_000
  const overlap = (s: ZoomSession) => Math.min(s.last, end) - Math.max(s.first, live)
  const onTime = near.filter((s) => overlap(s) > 0).sort((a, b) => overlap(b) - overlap(a))[0]
  const session = onTime ?? [...near].sort((a, b) => b.last - b.first - (a.last - a.first))[0]!
  return { ok: true, session, others: sessions.length - 1 }
}

// ── People ─────────────────────────────────────────────────────────────

/** A rejoin can overlap the visit it replaces by a minute or two (the old connection takes that long to drop). */
const REJOIN_OVERLAP_MS = 2 * 60_000

/** Visits under one name as the people they must have been: one person is never in the room twice at once. */
function lanesOf(visits: ReadonlyArray<Interval>): Interval[][] {
  const lanes: { end: number; visits: Interval[] }[] = []
  for (const v of [...visits].sort((a, b) => new Date(a.joined_at).getTime() - new Date(b.joined_at).getTime())) {
    const from = new Date(v.joined_at).getTime()
    const to = new Date(v.left_at).getTime()
    const lane = lanes.find((l) => l.end <= from + REJOIN_OVERLAP_MS)
    if (lane) {
      lane.visits.push(v)
      lane.end = Math.max(lane.end, to)
    } else lanes.push({ end: to, visits: [v] })
  }
  return lanes.map((l) => l.visits)
}

/**
 * Every visit by the same person (same email, else same name) as one person:
 * a rejoin is not a second student. Without an email, two visits under one
 * name that overlap in time are two people ("iPhone" and "iPhone (2)") --
 * before this the second one vanished into the first.
 */
export function mergeVisits(visits: ReadonlyArray<ZoomVisit>): ZoomPerson[] {
  const byKey = new Map<string, ZoomPerson>()
  for (const v of visits) {
    const { name, alt, nth } = zoomNameParts(v.name)
    const key = personKey(v.name, v.email)
    const phone = phoneNorm((v.name.match(/(?:\+?91[\s-]*)?[6-9](?:[\s-]*\d){9}/) ?? [])[0] ?? null)
    const p = byKey.get(key)
    if (p) {
      p.visits.push({ joined_at: v.joined_at, left_at: v.left_at })
      p.phone ??= phone
      p.alt_name ??= alt
    } else {
      byKey.set(key, { key, name, alt_name: alt, email: v.email, phone, visits: [{ joined_at: v.joined_at, left_at: v.left_at }], ...(nth ? { nth } : {}) })
    }
  }
  const out: ZoomPerson[] = []
  const taken = new Set(byKey.keys())
  for (const p of byKey.values()) {
    if (p.email) {
      out.push(p)
      continue
    }
    const lanes = lanesOf(p.visits)
    out.push({ ...p, visits: lanes[0] ?? [] })
    const base = p.key.replace(/#\d+$/, '')
    let n = p.nth ?? 1
    for (const lane of lanes.slice(1)) {
      do n++
      while (taken.has(`${base}#${n}`))
      taken.add(`${base}#${n}`)
      out.push({ ...p, key: `${base}#${n}`, nth: n, visits: lane })
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || (a.nth ?? 1) - (b.nth ?? 1))
}

/** A person's Zoom name as it is stored and shown: "Priya S (Priya Shah)", "iPhone (2)". */
export function shownZoomName(p: Pick<ZoomPerson, 'name' | 'alt_name' | 'nth'>): string {
  return `${p.name}${p.nth ? ` (${p.nth})` : ''}${p.alt_name ? ` (${p.alt_name})` : ''}`
}

// ── Matching ───────────────────────────────────────────────────────────

export interface MatchMember {
  id: string
  name: string
  phone_norm: string | null
  email: string | null
  zoom_aliases?: ReadonlyArray<string>
}

/** Who registered for the meeting (Zoom's registrants API): their phone links an email to a number. */
export interface Registrant {
  email: string | null
  phone: string | null
  name?: string | null
}

export type MatchedBy = 'phone' | 'email' | 'name' | 'manual' | 'ignored'

export interface MatchedPerson extends ZoomPerson {
  member_id: string | null
  matched_by: MatchedBy | null
}

/**
 * Who each Zoom person is: the phone they registered with (or typed into
 * their name) against a student's number; then their email; then a name an
 * admin linked by hand before; then the same name, when only one student in
 * the batch has it. Anyone else is left for an admin to link. A device's
 * name ("iPhone") that was remembered before this was stopped counts for
 * nothing: neither as a link nor as "not a student".
 */
export function matchPeople(
  people: ReadonlyArray<ZoomPerson>,
  members: ReadonlyArray<MatchMember>,
  registrants: ReadonlyArray<Registrant> = [],
  /** Names and emails an admin marked "Not a student" before. */
  ignore: ReadonlyArray<string> = [],
): MatchedPerson[] {
  const ignored = new Set(ignore.map((a) => a.trim().toLowerCase()).filter((a) => !deviceName(a)))
  const byPhone = new Map(members.filter((m) => m.phone_norm).map((m) => [m.phone_norm!, m.id]))
  const byEmail = new Map(members.filter((m) => m.email).map((m) => [m.email!.trim().toLowerCase(), m.id]))
  const byAlias = new Map<string, string>()
  for (const m of members) for (const a of m.zoom_aliases ?? []) if (!deviceName(a)) byAlias.set(a.trim().toLowerCase(), m.id)
  const nameCount = new Map<string, { id: string; n: number }>()
  for (const m of members) {
    const k = normName(m.name)
    const prev = nameCount.get(k)
    nameCount.set(k, { id: m.id, n: (prev?.n ?? 0) + 1 })
  }
  const regPhone = new Map(
    registrants.filter((r) => r.email && phoneNorm(r.phone)).map((r) => [r.email!.trim().toLowerCase(), phoneNorm(r.phone)!]),
  )
  return people.map((p) => {
    const phone = p.phone ?? (p.email ? regPhone.get(p.email) ?? null : null)
    if (phone && byPhone.has(phone)) return { ...p, phone, member_id: byPhone.get(phone)!, matched_by: 'phone' as const }
    if (p.email && byEmail.has(p.email)) return { ...p, phone, member_id: byEmail.get(p.email)!, matched_by: 'email' as const }
    for (const alias of [p.email, normName(p.name), normName(p.alt_name)]) {
      if (alias && byAlias.has(alias)) return { ...p, phone, member_id: byAlias.get(alias)!, matched_by: 'manual' as const }
    }
    for (const n of [normName(p.alt_name), normName(p.name)]) {
      const hit = n ? nameCount.get(n) : undefined
      if (hit && hit.n === 1) return { ...p, phone, member_id: hit.id, matched_by: 'name' as const }
    }
    const quiet = [p.email, normName(p.name), normName(p.alt_name)].some((a) => !!a && ignored.has(a))
    return { ...p, phone, member_id: null, matched_by: quiet ? ('ignored' as const) : null }
  })
}

/** The alias kept on a student when an admin links a Zoom person to them by hand. */
export function aliasFor(p: Pick<ZoomPerson, 'email' | 'name'>): string {
  return p.email ?? normName(p.name)
}

/** Between the Zoom names of one student who came on two devices: "Priya Shah + iPhone". */
export const ZOOM_NAME_JOIN = ' + '

/** One Zoom name of a row that stands for several (a phone and a laptop), as it would be on a row of its own. */
export interface AttendancePart {
  zoom_name: string
  zoom_email: string | null
  zoom_phone: string | null
  joined_at: string | null
  left_at: string | null
  minutes: number
  stayed_to_end: boolean
}

export interface AttendanceRow {
  /** The (first) Zoom person's key: how an admin's link finds the row in a preview. */
  key: string
  member_id: string | null
  zoom_name: string
  zoom_email: string | null
  zoom_phone: string | null
  joined_at: string
  left_at: string
  minutes: number
  stayed_to_end: boolean
  matched_by: MatchedBy | null
  /** Each Zoom person the row was joined from, when there are several: kept so one can be taken off again. */
  parts?: AttendancePart[]
}

/**
 * The rows to store for one mission: one per student (two Zoom people linked
 * to the same student -- a phone and a laptop -- count once), one per person
 * nobody could match. Minutes and "stayed till the end" are worked out against
 * the session as it really ran.
 */
export function attendanceRows(
  matched: ReadonlyArray<MatchedPerson>,
  mission: { live_at: string | null; duration_min: number },
  rule: StayedRule,
): AttendanceRow[] {
  const all = matched.flatMap((p) => p.visits)
  const w = sessionWindow(mission.live_at, mission.duration_min, all)
  const groups = new Map<string, MatchedPerson[]>()
  for (const p of matched) {
    const k = p.member_id ?? `?${p.key}`
    groups.set(k, [...(groups.get(k) ?? []), p])
  }
  /** First join to last leave, the minutes inside the session and "stayed", for one person's visits or several people's. */
  const score = (visits: ReadonlyArray<Interval>) => {
    const spans = mergeIntervals(visits.map((v) => ({ from: new Date(v.joined_at).getTime(), to: new Date(v.left_at).getTime() })))
    if (!spans.length) return null
    const minutes = w ? minutesWithin(visits, w.start, w.end) : Math.round(spans.reduce((n, s) => n + s.to - s.from, 0) / 60_000)
    return {
      joined_at: new Date(spans[0]!.from).toISOString(),
      left_at: new Date(spans[spans.length - 1]!.to).toISOString(),
      minutes: Math.min(1440, minutes),
      stayed_to_end: !!w && stayedTillEnd(visits, w, rule),
    }
  }
  const out: AttendanceRow[] = []
  for (const list of groups.values()) {
    const first = list[0]!
    const whole = score(list.flatMap((p) => p.visits))
    if (!whole) continue
    // A second device linked to the same student is kept in the name, so the link is still known after a re-read.
    const names = [...new Set(list.map(shownZoomName))]
    const parts = list.flatMap((p): AttendancePart[] => {
      const own = score(p.visits)
      return own ? [{ zoom_name: shownZoomName(p), zoom_email: p.email, zoom_phone: p.phone, ...own }] : []
    })
    out.push({
      key: first.key,
      member_id: first.member_id,
      zoom_name: first.member_id ? names.join(ZOOM_NAME_JOIN) : names[0]!,
      zoom_email: first.email ?? list.find((p) => p.email)?.email ?? null,
      zoom_phone: list.find((p) => p.phone)?.phone ?? null,
      ...whole,
      matched_by: first.matched_by,
      ...(parts.length > 1 ? { parts } : {}),
    })
  }
  return out
}

/** Every person a stored row stands for, as their keys: its email, and each name it carries. */
export function rowPersonKeys(zoomName: string | null | undefined, email: string | null | undefined): string[] {
  const keys = new Set<string>()
  if (email?.trim()) keys.add(email.trim().toLowerCase())
  // The whole name too: someone may really be called "Priya + Rohan".
  if ((zoomName ?? '').trim()) keys.add(personKey(zoomName, null))
  for (const part of (zoomName ?? '').split(ZOOM_NAME_JOIN)) {
    const s = part.trim()
    if (!s) continue
    keys.add(/^\S+@\S+$/.test(s) ? s.toLowerCase() : personKey(s, null))
  }
  return [...keys]
}

export * from './success-roster'
