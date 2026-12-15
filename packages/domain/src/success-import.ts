import { parseCsv } from './csv'
import { mergeIntervals, minutesWithin, phoneNorm, sessionWindow, stayedTillEnd, type Interval, type StayedRule } from './success'

/**
 * Getting people into the Success Tracker (0324): Zoom's participants report
 * (an uploaded CSV, or the same rows from Zoom's API), matched to the batch's
 * students, and the paid list read from a Google Sheet. Pure, so every rule
 * here is tested without Zoom or Google.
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
}

/** One raw row: a single join-to-leave, from the CSV or the API. */
export interface ZoomVisit {
  name: string
  email: string | null
  joined_at: string
  left_at: string
}

/**
 * A Zoom report time as an ISO instant. The report is in the Zoom account's
 * time zone, which the admin confirms (India by default: +330 minutes).
 * Reads "12/05/2026 11:02:13 AM", "12/05/2026 23:02", "2026-12-05 11:02:13"
 * and an ISO time that already carries its zone.
 */
export function zoomTime(raw: string, offsetMin = 330): string | null {
  const s = raw.trim()
  if (!s) return null
  if (/T.*(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    const d = new Date(s)
    return Number.isNaN(d.getTime()) ? null : d.toISOString()
  }
  let y: number, mo: number, d: number, h: number, mi: number, se: number
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?$/.exec(s)
  if (m) {
    ;[mo, d, y, h, mi, se] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0)]
  } else {
    m = /^(\d{4})-(\d{2})-(\d{2})[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?$/.exec(s)
    if (!m) return null
    ;[y, mo, d, h, mi, se] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0)]
  }
  const ampm = m[7]?.toLowerCase()
  if (ampm === 'pm' && h < 12) h += 12
  if (ampm === 'am' && h === 12) h = 0
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 59) return null
  const local = Date.UTC(y, mo - 1, d, h, mi, se)
  return new Date(local - offsetMin * 60_000).toISOString()
}

/** "Priya S (Priya Shah)" -> shown "Priya S", original "Priya Shah". */
export function splitZoomName(raw: string): { name: string; alt: string | null } {
  const s = raw.trim()
  const m = /^(.*?)\s*\(([^()]+)\)\s*$/.exec(s)
  if (!m || !m[1]) return { name: s, alt: null }
  const alt = m[2]!.trim()
  return { name: m[1].trim(), alt: alt && alt.toLowerCase() !== m[1].trim().toLowerCase() ? alt : null }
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

const findCol = (header: string[], re: RegExp) => header.findIndex((h) => re.test(h.trim()))

/**
 * The visits in a Zoom participants report. Zoom puts a meeting summary above
 * the participants table, so the table starts at the first row that has both
 * a name column and a join time.
 */
export function parseZoomReport(text: string, offsetMin = 330): { visits: ZoomVisit[]; skipped: number } {
  const rows = parseCsv(text)
  const at = rows.findIndex((r) => r.some((c) => /^name\b|participant/i.test(c.trim())) && r.some((c) => /join\s*time/i.test(c)))
  if (at < 0) return { visits: [], skipped: 0 }
  const header = rows[at]!
  const nameCol = findCol(header, /^name\b|participant/i)
  const emailCol = findCol(header, /e-?mail/i)
  const joinCol = findCol(header, /join\s*time/i)
  const leaveCol = findCol(header, /leave\s*time/i)
  const durCol = findCol(header, /duration/i)
  const visits: ZoomVisit[] = []
  let skipped = 0
  for (const r of rows.slice(at + 1)) {
    if (r.every((c) => !c.trim())) continue
    const name = (r[nameCol] ?? '').trim()
    const joined = zoomTime(r[joinCol] ?? '', offsetMin)
    let left = leaveCol >= 0 ? zoomTime(r[leaveCol] ?? '', offsetMin) : null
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
  return { visits, skipped }
}

/** Zoom's report API rows (`report/meetings/{id}/participants`). */
export interface ZoomApiParticipant {
  name?: string
  user_email?: string
  join_time?: string
  leave_time?: string
  duration?: number
}

export function visitsFromApi(rows: ReadonlyArray<ZoomApiParticipant>): ZoomVisit[] {
  const out: ZoomVisit[] = []
  for (const r of rows) {
    const joined = r.join_time ? zoomTime(r.join_time) : null
    let left = r.leave_time ? zoomTime(r.leave_time) : null
    if (joined && !left && typeof r.duration === 'number')
      left = new Date(new Date(joined).getTime() + r.duration * 1000).toISOString()
    if (!r.name?.trim() || !joined || !left) continue
    out.push({ name: r.name.trim(), email: r.user_email?.trim().toLowerCase() || null, joined_at: joined, left_at: left })
  }
  return out
}

/** Every visit by the same person (same email, else same name) as one person: a rejoin is not a second student. */
export function mergeVisits(visits: ReadonlyArray<ZoomVisit>): ZoomPerson[] {
  const byKey = new Map<string, ZoomPerson>()
  for (const v of visits) {
    const { name, alt } = splitZoomName(v.name)
    const key = v.email ?? `name:${normName(alt ?? name)}`
    const phone = phoneNorm((v.name.match(/(?:\+?91[\s-]*)?[6-9](?:[\s-]*\d){9}/) ?? [])[0] ?? null)
    const p = byKey.get(key)
    if (p) {
      p.visits.push({ joined_at: v.joined_at, left_at: v.left_at })
      p.phone ??= phone
      p.alt_name ??= alt
    } else {
      byKey.set(key, { key, name, alt_name: alt, email: v.email, phone, visits: [{ joined_at: v.joined_at, left_at: v.left_at }] })
    }
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name))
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
 * the batch has it. Anyone else is left for an admin to link.
 */
export function matchPeople(
  people: ReadonlyArray<ZoomPerson>,
  members: ReadonlyArray<MatchMember>,
  registrants: ReadonlyArray<Registrant> = [],
  /** Names and emails an admin marked "Not a student" before. */
  ignore: ReadonlyArray<string> = [],
): MatchedPerson[] {
  const ignored = new Set(ignore.map((a) => a.trim().toLowerCase()))
  const byPhone = new Map(members.filter((m) => m.phone_norm).map((m) => [m.phone_norm!, m.id]))
  const byEmail = new Map(members.filter((m) => m.email).map((m) => [m.email!.trim().toLowerCase(), m.id]))
  const byAlias = new Map<string, string>()
  for (const m of members) for (const a of m.zoom_aliases ?? []) byAlias.set(a.trim().toLowerCase(), m.id)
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
  const out: AttendanceRow[] = []
  for (const list of groups.values()) {
    const first = list[0]!
    const visits = list.flatMap((p) => p.visits)
    const spans = mergeIntervals(visits.map((v) => ({ from: new Date(v.joined_at).getTime(), to: new Date(v.left_at).getTime() })))
    if (!spans.length) continue
    const minutes = w ? minutesWithin(visits, w.start, w.end) : Math.round(spans.reduce((n, s) => n + s.to - s.from, 0) / 60_000)
    out.push({
      key: first.key,
      member_id: first.member_id,
      zoom_name: first.alt_name ? `${first.name} (${first.alt_name})` : first.name,
      zoom_email: first.email,
      zoom_phone: list.find((p) => p.phone)?.phone ?? null,
      joined_at: new Date(spans[0]!.from).toISOString(),
      left_at: new Date(spans[spans.length - 1]!.to).toISOString(),
      minutes: Math.min(1440, minutes),
      stayed_to_end: !!w && stayedTillEnd(visits, w, rule),
      matched_by: first.matched_by,
    })
  }
  return out
}

// ── The paid list (a Google Sheet, read as CSV) ────────────────────────

/** Which column holds what; -1 when the sheet has no such column. */
export interface SheetMap {
  name: number
  phone: number
  email: number
  paid: number
}

/** A first guess from the header row, for the admin to correct. */
export function guessSheetMap(header: ReadonlyArray<string>): SheetMap {
  const find = (re: RegExp, skip: number[] = []) => header.findIndex((h, i) => !skip.includes(i) && re.test(h.trim()))
  const phone = find(/phone|mobile|whats\s*app|contact|number/i)
  const email = find(/e-?mail/i)
  const paid = find(/paid|payment|status|amount/i, [phone, email])
  const name = find(/name/i, [phone, email, paid])
  return { name, phone, email, paid }
}

export interface StudentRow {
  name: string
  phone: string
  email: string | null
  paid: boolean
}

const PAID_NO = /^(no|n|false|0|unpaid|pending|failed|refunded|cancel+ed|-)$/i

/** Is a "paid" cell a yes? Empty is no; a positive amount, "yes", "paid", "✓" are yes. */
export function paidCell(raw: string | undefined): boolean {
  const s = (raw ?? '').trim()
  if (!s || PAID_NO.test(s)) return false
  const amount = Number(s.replace(/[₹,\s]|rs\.?|inr/gi, ''))
  if (Number.isFinite(amount) && /^[₹\d.,\s]|^(rs|inr)/i.test(s)) return amount > 0
  return true
}

/**
 * The students in the sheet: rows with a valid Indian mobile, once each (the
 * last row for a number wins). With no paid column, everyone listed is paid.
 */
export function rosterFromSheet(rows: ReadonlyArray<ReadonlyArray<string>>, map: SheetMap): StudentRow[] {
  const out = new Map<string, StudentRow>()
  for (const r of rows.slice(1)) {
    const phone = map.phone >= 0 ? phoneNorm(r[map.phone]) : null
    if (!phone) continue
    const name = (map.name >= 0 ? (r[map.name] ?? '').trim() : '') || 'Student'
    const email = map.email >= 0 ? (r[map.email] ?? '').trim().toLowerCase() || null : null
    out.set(phone, { name: name.slice(0, 120), phone, email: email && email.includes('@') ? email.slice(0, 200) : null, paid: map.paid >= 0 ? paidCell(r[map.paid]) : true })
  }
  return [...out.values()]
}

/** A pasted list of students: "name, phone, email" per line, with or without a header. */
export function rosterFromPaste(text: string): StudentRow[] {
  const rows = parseCsv(text.replace(/\t/g, ','))
  if (!rows.length) return []
  const header = rows[0]!
  const hasHeader = !header.some((c) => phoneNorm(c))
  const map = hasHeader ? guessSheetMap(header) : { name: 0, phone: 1, email: 2, paid: -1 }
  if (!hasHeader) {
    // Without a header, find the phone wherever it is.
    const first = rows[0]!
    const pi = first.findIndex((c) => phoneNorm(c))
    map.phone = pi
    map.name = first.findIndex((c, i) => i !== pi && c.trim() && !c.includes('@'))
    map.email = first.findIndex((c) => c.includes('@'))
  }
  return rosterFromSheet(hasHeader ? rows : [[], ...rows], { ...map, paid: hasHeader ? map.paid : -1 })
}
