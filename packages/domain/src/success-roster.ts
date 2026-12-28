import { parseCsv } from './csv'

/**
 * The student list of a Success Tracker batch (0324, grown in 0344), from
 * wherever it comes: a Google Sheet whose columns the admin picks, a pasted
 * list, or one buyer pushed by TagMango / Pabbly. Pure. Apart from
 * success-import.ts (Zoom's participants and who they are) so both stay
 * readable; everything here is exported through it.
 */

// ── A sheet or a pasted list ───────────────────────────────────────────

/** Which column holds what; -1 when the sheet has no such column. */
export interface SheetMap {
  name: number
  phone: number
  email: number
  paid: number
}

/** Headings that hold a word we look for and are about something else: an order's number, a payment's ID, a course's name. */
const NOT_PHONE = /name|order|invoice|receipt|serial|\bs\.?\s*no|\bsr|roll|ticket|gst|pin/i
const NOT_PAID = /\bid\b|_id\b|date|time|mode|method|link|gateway|ref|\bon\b|\bvia\b/i
const NOT_NAME = /product|course|batch|plan|item|user|company|business|program|file|event|campaign|coupon/i

/** A first guess from the header row, for the admin to correct. */
export function guessSheetMap(header: ReadonlyArray<string>): SheetMap {
  const find = (re: RegExp, skip: number[] = [], not?: RegExp) => header.findIndex((h, i) => !skip.includes(i) && re.test(h.trim()) && !not?.test(h.trim()))
  // The surest heading first; a looser one only when there is none.
  const first = (...tries: number[]) => tries.find((i) => i >= 0) ?? -1
  const phone = first(find(/phone|mobile|whats\s*app/i, [], /name/i), find(/contact|number/i, [], NOT_PHONE))
  const email = find(/e-?mail/i)
  const paid = first(find(/paid|payment\s*status/i, [phone, email], NOT_PAID), find(/status/i, [phone, email], NOT_PAID), find(/payment|amount/i, [phone, email], NOT_PAID))
  const name = first(find(/name/i, [phone, email, paid], NOT_NAME), find(/name/i, [phone, email, paid]))
  return { name, phone, email, paid }
}

export interface StudentRow {
  name: string
  phone: string
  email: string | null
  paid: boolean
}

const PAID_YES = new Set(['yes', 'y', 'paid', 'success', 'successful', 'captured', 'completed', 'complete', 'done', 'true', '1'])

/**
 * Is a "paid" cell a yes? Only what is known to mean yes: yes, y, paid,
 * success, successful, captured, completed, complete, done, true, 1, a tick,
 * or an amount over 0. Anything else -- empty, "pending", "failed",
 * "refunded", "not paid", a word nobody has seen -- is not paid. (It used to
 * be the other way round, and "Payment failed" counted as paid.)
 */
export function paidCell(raw: string | undefined | null): boolean {
  const s = String(raw ?? '').trim().toLowerCase()
  if (!s) return false
  if (/^[✓✔✅☑]+$/u.test(s.replace(/\s+/g, ''))) return true
  if (PAID_YES.has(s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim())) return true
  const amount = /^(?:₹|rs\.?|inr)?\s*([\d,]*\d(?:\.\d+)?)\s*(?:\/-|inr|rs\.?)?$/i.exec(s)
  return !!amount && Number(amount[1]!.replace(/,/g, '')) > 0
}

/**
 * The Indian mobile in a sheet cell, as its ten digits, or null. Forgiving
 * where a sheet is: "+91 98765 43210", "98765-43210", "9876543210.0", a
 * number cell written "98,765,43,210", two numbers in one cell (the first
 * counts). Never invents one: an 11-digit typo, a number from another
 * country and a cell Google rounded ("9.87654E+09") are left out.
 */
export function sheetPhone(raw: string | number | undefined | null): string | null {
  let s = String(raw ?? '').trim()
  if (!s) return null
  const sci = /^(\d)(?:\.(\d+))?e\+?(\d{1,2})$/i.exec(s)
  if (sci) {
    // Only when every digit is there: 9.876543210E+09, never 9.87654E+09.
    if ((sci[2]?.length ?? 0) < Number(sci[3])) return null
    s = Number(s).toFixed(0)
  }
  s = s.replace(/\.0+$/, '')
  const ten = (part: string) => /^(?:91|0)?([6-9]\d{9})$/.exec(part.replace(/\D/g, ''))?.[1] ?? null
  const whole = ten(s)
  if (whole) return whole
  for (const part of s.split(/[/,;|]|\s{2,}|\bor\b|\band\b|&/i)) {
    const hit = ten(part)
    if (hit) return hit
  }
  // Two numbers with one space between them, or a number inside a few words.
  const alone = /(?<!\d)(?:\+?91[\s-]*|0)?([6-9]\d{4})[\s-]?(\d{5})(?!\d)/.exec(s)
  return alone ? `${alone[1]}${alone[2]}` : null
}

/** A name as it is stored: control characters out, spaces tidied, 120 at most. */
export function cleanName(raw: string | number | undefined | null): string {
  return String(raw ?? '')
    .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
}

/** What a student is called until their name is known: "Student 3210". */
export const placeholderName = (phone: string): string => `Student ${phone.slice(-4)}`

/**
 * Is this the name a list gave a student for want of their own? "Student
 * 3210" as above, or the bare "Student" a sheet row without a name was given
 * before 0344. This is the one test for it: the database's twin is
 * `st_placeholder_name` (0344), and `validPrintedName` refuses these too, so
 * such a name is never greeted, printed, or taken for one a person typed.
 */
export const isPlaceholderName = (name: string | null | undefined): boolean => /^student( [0-9]{4})?$/i.test(name ?? '')

const cleanEmail = (raw: string | undefined | null): string | null => {
  const email = String(raw ?? '').trim().toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email.slice(0, 200) : null
}

export interface Roster {
  students: StudentRow[]
  /** Rows that hold something but no mobile number that can be read. */
  skipped: number
}

/**
 * The students in the sheet: rows with a valid Indian mobile, once each. A
 * number on several rows is one student: the last name and email written,
 * and paid when any of its rows says so (a failed try after a paid one does
 * not undo it). With no paid column, everyone listed is paid. Rows without a
 * readable number are counted, so the sync can say so.
 */
export function rosterFromSheet(rows: ReadonlyArray<ReadonlyArray<string>>, map: SheetMap): Roster {
  const out = new Map<string, StudentRow>()
  let skipped = 0
  for (const r of rows.slice(1)) {
    if (!r.some((c) => String(c ?? '').trim())) continue
    const phone = map.phone >= 0 ? sheetPhone(r[map.phone]) : null
    if (!phone) {
      skipped++
      continue
    }
    const prev = out.get(phone)
    const name = (map.name >= 0 ? cleanName(r[map.name]) : '') || prev?.name || placeholderName(phone)
    const email = (map.email >= 0 ? cleanEmail(r[map.email]) : null) ?? prev?.email ?? null
    const paid = (map.paid >= 0 ? paidCell(r[map.paid]) : true) || !!prev?.paid
    out.set(phone, { name, phone, email, paid })
  }
  return { students: [...out.values()], skipped }
}

/** What stands between two cells: a tab (copied from a sheet), a semicolon (Excel in some countries), else a comma. */
function separator(text: string): ',' | ';' | '\t' {
  const line = text.split(/\r?\n/).find((l) => l.trim()) ?? ''
  const n = (c: string) => line.split(c).length - 1
  if (n('\t') > 0) return '\t'
  return n(';') > 0 && n(',') === 0 ? ';' : ','
}

const HEADING = /name|phone|mobile|whats\s*app|contact|number|e-?mail/i

/**
 * A pasted list or a CSV file of students, with or without a header; and the
 * lines it could not read. A file exported by a shop or a payment page has
 * more columns than ours and sometimes a title on top, so the columns are
 * judged by what is IN them as well as by their headings: the phone column is
 * the one that holds phone numbers.
 */
export function pasteRoster(text: string): Roster {
  const by = separator(text)
  // Typed by hand, one line may use a tab where the others use a comma.
  const rows = parseCsv(by === ',' ? text.replace(/\t/g, ',') : text, by).filter((r) => r.some((c) => c.trim()))
  if (!rows.length) return { students: [], skipped: 0 }
  // The header is the line just above the first number, if it reads like one; what stands above it is a title.
  const start = rows.findIndex((r) => r.some((c) => sheetPhone(c)))
  const heads = (r: string[]) => r.filter((c) => HEADING.test(c)).length >= (r.filter((c) => c.trim()).length > 1 ? 2 : 1)
  let above = start > 0 && start <= 10 ? start - 1 : -1
  while (above >= 0 && !heads(rows[above]!)) above--
  const header = above >= 0 ? rows[above]! : null
  const body = header ? rows.slice(above + 1) : rows
  const numbers = (i: number) => body.reduce((n, r) => n + (sheetPhone(r[i]) ? 1 : 0), 0)
  const width = Math.max(...body.map((r) => r.length), 0)
  let best = -1
  for (let i = 0; i < width; i++) if (numbers(i) > (best < 0 ? 0 : numbers(best))) best = i
  if (header) {
    const map = guessSheetMap(header)
    if (map.phone < 0 || numbers(map.phone) * 2 < numbers(best)) map.phone = best
    // "First Name" and "Last Name" in two columns are one name.
    const given = header.findIndex((h) => /first\s*name/i.test(h))
    const family = header.findIndex((h) => /last\s*name|surname/i.test(h))
    if (given < 0 || family < 0) return rosterFromSheet([header, ...body], map)
    const joined = body.map((r) => r.map((c, i) => (i === given ? `${c} ${r[family] ?? ''}` : c)))
    return rosterFromSheet([header, ...joined], { ...map, name: given })
  }
  // Without a header, find each in the first line that has a number.
  const first = rows[Math.max(start, 0)]!
  const phone = first.findIndex((c) => sheetPhone(c))
  return rosterFromSheet([[], ...rows], {
    phone,
    name: first.findIndex((c, i) => i !== phone && c.trim() && !c.includes('@')),
    email: first.findIndex((c) => c.includes('@')),
    paid: -1,
  })
}

/** A pasted list of students: "name, phone, email" per line, with or without a header. */
export function rosterFromPaste(text: string): StudentRow[] {
  return pasteRoster(text).students
}

/**
 * The sync's result in one sentence: "84 students · 5 new · 3 rows skipped
 * (no mobile number) · 1 removed here, left out · 1 marked not paid here,
 * left as is". Only what happened is said.
 */
export function rosterSentence(r: { total: number; added: number; skipped?: number; removed?: number; unpaid_kept?: number }): string {
  const n = (count: number, one: string, many: string) => `${count.toLocaleString('en-IN')} ${count === 1 ? one : many}`
  const parts = [n(r.total, 'student', 'students'), r.added > 0 ? `${r.added.toLocaleString('en-IN')} new` : 'no one new']
  if (r.skipped) parts.push(`${n(r.skipped, 'row', 'rows')} skipped (no mobile number)`)
  if (r.removed) parts.push(`${r.removed.toLocaleString('en-IN')} removed here, left out`)
  if (r.unpaid_kept) parts.push(`${r.unpaid_kept.toLocaleString('en-IN')} marked not paid here, left as is`)
  return parts.join(' · ')
}

// ── A buyer pushed by TagMango / Pabbly ────────────────────────────────

/** The fields a push is read from, as a person would name them (for the message when none holds a number). */
export const PUSH_PHONE_FIELDS = ['phone', 'mobile', 'whatsapp', 'contact', 'phone_number', 'mobile_number'] as const
const PUSH_NAME_FIELDS = ['name', 'full_name', 'customer_name'] as const
/** What says how the payment went. A bare `status` is often the envelope's ("success" = the call worked), so it is read last. */
const PUSH_PAYMENT_FIELDS = ['payment_status', 'transaction_status'] as const
/**
 * Words that say the money did not come, wherever they stand ("payment
 * failed", "partially refunded", "on hold"). An order's stage is read only
 * for these: "confirmed", "processing" or "shipped" says where the order is,
 * not whether it was paid for.
 */
const PAID_NO = new Set([
  'failed', 'failure', 'fail', 'error', 'cancelled', 'canceled', 'cancel', 'refunded', 'refund', 'pending', 'declined', 'rejected',
  'expired', 'abandoned', 'unpaid', 'voided', 'void', 'incomplete', 'awaiting', 'hold', 'chargeback', 'reversed',
])
const saysNo = (raw: string): boolean => {
  const words = raw.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  return /\bnot (paid|received|completed|complete|successful|captured)\b/.test(words) || words.split(' ').some((w) => PAID_NO.has(w))
}

const fieldKey = (k: string) => k.toLowerCase().replace(/[^a-z0-9]+/g, '')

/**
 * One buyer out of a pushed body: the fields at the top, or inside `data`.
 * Field names are read loosely ("Full Name", "fullName" and "full_name" are
 * one field). A status field that is not a yes adds or keeps the student
 * without turning paid on; no status field at all means paid (the push is
 * the purchase). The payment's own fields decide (payment_status,
 * transaction_status: every one sent must be a yes); a bare `status` is read
 * only when neither came, so an envelope's "success" never covers a payment
 * that failed. `order_status` is the order's stage, not the payment's
 * result: beside any of those it counts only against the buyer, when it is
 * a known no (cancelled, refunded, pending...) -- "paid" with an order
 * "confirmed" is paid -- and it decides by itself only when nothing else
 * came. A bare number above 1 in any of them is a code (200), not an
 * amount. `no_phone` when no field holds an Indian mobile number.
 */
export function buyerFromPush(body: unknown): { ok: true; student: StudentRow } | { ok: false; reason: 'empty' | 'no_phone' } {
  const one = Array.isArray(body) && body.length === 1 ? (body[0] as unknown) : body
  const top = one && typeof one === 'object' && !Array.isArray(one) ? (one as Record<string, unknown>) : null
  if (!top) return { ok: false, reason: 'empty' }
  const inner = top['data'] && typeof top['data'] === 'object' && !Array.isArray(top['data']) ? (top['data'] as Record<string, unknown>) : null
  const fields = new Map<string, string>()
  for (const src of [top, inner]) {
    if (!src) continue
    for (const [k, v] of Object.entries(src)) {
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') fields.set(fieldKey(k), String(v).trim())
    }
  }
  if (!fields.size) return { ok: false, reason: 'empty' }
  const read = (names: ReadonlyArray<string>) => names.map((n) => fields.get(fieldKey(n)) ?? '').find((v) => v !== '')
  const phone = PUSH_PHONE_FIELDS.map((f) => sheetPhone(fields.get(fieldKey(f)))).find((p) => !!p) ?? null
  if (!phone) return { ok: false, reason: 'no_phone' }
  const name = cleanName(read(PUSH_NAME_FIELDS) ?? [fields.get('firstname'), fields.get('lastname')].filter(Boolean).join(' '))
  const said = (field: string) => {
    const v = fields.get(fieldKey(field)) ?? ''
    return /^\d+$/.test(v) && Number(v) > 1 ? '' : v
  }
  const own = PUSH_PAYMENT_FIELDS.map(said).filter(Boolean)
  const statuses = own.length ? own : [said('status')].filter(Boolean)
  const order = said('order_status')
  const paid = statuses.length ? statuses.every(paidCell) && !saysNo(order) : !order || paidCell(order)
  return {
    ok: true,
    student: { name: name || placeholderName(phone), phone, email: cleanEmail(read(['email', 'email_address', 'customer_email'])), paid },
  }
}
