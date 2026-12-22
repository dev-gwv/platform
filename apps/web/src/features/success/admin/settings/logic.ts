import type { StBatch, StGraduationRule } from '@ipc/contracts'

/**
 * What Settings says and decides, apart from the screen so it can be tested:
 * the sections, the Zoom link, the status sentences, what a save would set
 * off, the graduation rule in words, the list address.
 */

const s = (n: number) => (n === 1 ? '' : 's')

// ── The rail ────────────────────────────────────────────────────────────
export const SECTIONS = [
  { key: 'batch', label: 'Batch' },
  { key: 'list', label: 'Student list' },
  { key: 'files', label: 'Assignments and files' },
  { key: 'points', label: 'Points and graduation' },
  { key: 'certificate', label: 'Certificate' },
] as const
export type SectionKey = (typeof SECTIONS)[number]['key']

/**
 * The sections to show. Until the server knows graduation (the website is
 * updated first) the rail keeps to what it can save: no Certificate, and the
 * two mixed sections go by their old halves.
 */
export function sectionsFor(fresh: boolean): { key: SectionKey; label: string }[] {
  if (fresh) return [...SECTIONS]
  return [
    { key: 'batch', label: 'Batch' },
    { key: 'list', label: 'Student list' },
    { key: 'files', label: 'Assignments' },
    { key: 'points', label: 'Points' },
  ]
}

/** `?section=` as a section that is on the rail; anything else is Batch. */
export const sectionOf = (raw: string, fresh: boolean): SectionKey => sectionsFor(fresh).find((x) => x.key === raw)?.key ?? 'batch'

/** Two drafts are the same when they would save the same. */
export const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

const isForm = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * A section's form after the server has moved under it: every box that was
 * not typed in follows the server, every typed one stays. Box by box, not the
 * whole form: a form kept whole from its first typed letter wrote back, with
 * its Save, the status or the rule someone else had changed meanwhile.
 */
export function followServer<T>(server: T, base: T, value: T): T {
  if (!isForm(server) || !isForm(base) || !isForm(value)) return same(value, base) ? server : value
  const out: Record<string, unknown> = { ...server }
  for (const k of Object.keys(server)) if (!same(value[k], base[k])) out[k] = value[k]
  return out as T
}

/** The boxes of a form that differ from the server's: what was typed and is not saved. */
export function typedFields<T extends object>(value: T, server: T): Partial<T> {
  const out: Partial<T> = {}
  for (const k of Object.keys(server) as (keyof T)[]) if (!same(value[k], server[k])) out[k] = value[k]
  return out
}

export const nothingTyped = (typed: object): boolean => Object.keys(typed).length === 0

/**
 * What was typed earlier and kept on this device, put back over the form as
 * the server has it now. Only boxes this form still has, holding the kind of
 * thing it holds: a kept copy is whatever an older build left there.
 */
export function withTyped<T extends object>(form: T, kept: unknown): T {
  if (!isForm(kept)) return form
  const out = { ...form } as Record<string, unknown>
  for (const [k, v] of Object.entries(kept)) {
    if (!(k in form)) continue
    const has = (form as Record<string, unknown>)[k]
    if (v !== null && has !== null && (typeof v !== typeof has || Array.isArray(v) !== Array.isArray(has))) continue
    out[k] = v
  }
  return out as T
}

/** Where a section's typed and unsaved boxes are kept on the device: by batch and section (and, by the keeper, by person). */
export const draftKey = (batchId: string, section: SectionKey): string => `success-settings:${batchId}:${section}`

/** A number typed in a box, kept inside what the batch accepts; an empty or broken box falls back. */
export function clampNumber(raw: string, lo: number, hi: number, fallback: number): number {
  const n = Number(raw)
  return raw.trim() !== '' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : fallback
}

// ── Batch ───────────────────────────────────────────────────────────────
type Status = StBatch['status']

export const STATUSES: { value: Status; label: string; words: string }[] = [
  { value: 'active', label: 'Running', words: 'Students can open the app, join the live classes and send their work.' },
  { value: 'finished', label: 'Finished', words: 'The course is over. Students keep the app and their certificates. Nobody new can join.' },
  { value: 'draft', label: 'Draft', words: 'Still being set up. Students cannot open the app yet.' },
  { value: 'archived', label: 'Archived', words: 'Put away. Graduates keep their check link, but cannot open the app.' },
]
export const statusWords = (status: Status): string => STATUSES.find((x) => x.value === status)?.words ?? ''

export interface Ask {
  title: string
  description: string
  confirmLabel: string
  /** The other button, when "Cancel" would read as undoing what is already done. */
  cancelLabel?: string
  destructive?: boolean
}

/** What to ask before a batch leaves Running (or is put away). Null = nothing to ask. */
export function statusAsk(from: Status, to: Status, batch: string, students: number): Ask | null {
  if (from === to) return null
  const shut = students > 0 ? `${students} student${s(students)} will not be able to open the app.` : 'Students will not be able to open the app.'
  if (to === 'archived') return { title: `Archive ${batch}?`, description: `${shut} Graduates keep their check link, but cannot open the app.`, confirmLabel: 'Archive' }
  if (to === 'draft') return { title: `Move ${batch} back to Draft?`, description: shut, confirmLabel: 'Move to Draft' }
  if (to === 'finished' && from === 'active') return { title: `Mark ${batch} finished?`, description: 'Nobody new can join. Students keep the app and their certificates.', confirmLabel: 'Mark finished' }
  return null
}

/**
 * Asked before the Settings tab, or its batch, is left with something typed
 * and not saved, naming the sections. Leaving loses nothing: what was typed
 * is kept on the device and is there again on the way back. The question is
 * so nobody walks away thinking a change took effect.
 */
export function leaveSettingsAsk(sections: ReadonlyArray<string>): Ask {
  const where = sections.length ? listOf(sections) : 'Settings'
  return {
    title: 'Leave without saving?',
    description: `Your changes in ${where} are not saved yet. They are kept on this device, so you can come back and save them.`,
    confirmLabel: 'Leave',
    cancelLabel: 'Stay',
  }
}

const listOf = (names: ReadonlyArray<string>): string => (names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)

/**
 * Which Settings sections hold something unsaved. Each section says so as its
 * form changes; `onChange` hears the sections' names whenever the list of
 * them changes.
 */
export function unsavedBook(onChange: (sections: string[]) => void): { report: (key: string, unsaved: boolean) => void; any: () => boolean } {
  const keys = new Set<string>()
  return {
    report(key, unsaved) {
      if (keys.has(key) === unsaved) return
      if (unsaved) keys.add(key)
      else keys.delete(key)
      onChange([...keys])
    },
    any: () => keys.size > 0,
  }
}

/** Asked when "New students can join by themselves" is switched off; `unpaidSelf` = joined by themselves and not marked paid. */
export function joinOffAsk(unpaidSelf: number): Ask {
  const them =
    unpaidSelf > 0
      ? ` ${unpaidSelf} who joined by themselves ${unpaidSelf === 1 ? 'is' : 'are'} not marked paid: mark them paid so they can keep signing in.`
      : ''
  return { title: 'Stop new students joining by themselves?', description: `Only students on your list can sign in from now on.${them}`, confirmLabel: 'Stop new joins' }
}

/** The meeting ID inside a Zoom join link (`…/j/81234567890?pwd=…`), or null when it holds none. */
export function zoomIdFromLink(link: string): string | null {
  return /\/j\/(\d{9,12})(?:[/?#]|$)/.exec(link.trim())?.[1] ?? null
}

/** "812 3456 7890": a meeting ID the way Zoom prints it. */
export function zoomIdWords(id: string): string {
  const d = id.replace(/\D/g, '')
  const cut = d.length === 9 ? [3, 3, 3] : d.length === 10 ? [3, 3, 4] : d.length === 11 ? [3, 4, 4] : d.length === 12 ? [4, 4, 4] : [d.length]
  let at = 0
  return cut.map((n) => d.slice(at, (at += n))).join(' ')
}

/** What is saved for the weekly Zoom: the link, and the ID read from it (or typed, when the link holds none). */
export function zoomToSave(link: string, typedId: string): { join_url: string | null; zoom_meeting_id: string | null } {
  const url = link.trim()
  const id = zoomIdFromLink(url) ?? typedId.replace(/\D/g, '')
  return { join_url: url || null, zoom_meeting_id: /^\d{9,12}$/.test(id) ? id : null }
}

/** The one sentence under the Zoom box. `amber` = the box still needs something. */
export function zoomWords(connected: boolean, hasId: boolean): { words: string; tone: 'green' | 'slate' } {
  if (!connected) return { words: 'Zoom is not connected for your studio. Upload the Zoom file after each live class.', tone: 'slate' }
  if (!hasId) return { words: 'Paste the link, and attendance comes by itself about 30 minutes after each live class.', tone: 'slate' }
  return { words: 'Attendance comes by itself about 30 minutes after each live class.', tone: 'green' }
}

/** "<studio> Success Tracker", at most 60 letters: the title on the student's phone, never ours. */
export function appTitleFor(studio: string | null | undefined): string {
  const name = (studio ?? '').replace(/\s+/g, ' ').trim()
  if (!name) return 'Success Tracker'
  const full = `${name} Success Tracker`
  return full.length <= 60 ? full : name.slice(0, 60).trim()
}

// ── Student list ────────────────────────────────────────────────────────
export interface SheetMap {
  name: number
  phone: number
  email: number
  paid: number
}

/**
 * Which columns to show after "Read": the saved picks only while they still
 * fit this sheet; a new link, or a sheet with fewer columns, starts from the
 * guess (an old pick used to point at the wrong column, or at none).
 */
export function pickSheetMap(saved: SheetMap | null, guess: SheetMap, columns: number, sameLink: boolean): SheetMap {
  const fits = !!saved && [saved.name, saved.phone, saved.email, saved.paid].every((i) => i < columns)
  return sameLink && fits && saved ? saved : guess
}

export const sheetShareWords = (reader: string | null): string =>
  reader ? `Share the sheet with ${reader} as a Viewer. It can stay private.` : 'Share the sheet as “Anyone with the link can view”.'

/** Where Pabbly posts new buyers: an address anyone can reach, whatever this page's own address is. */
export function ingestAddress(apiBase: string, origin: string, key: string): string {
  const base = /^https?:\/\//i.test(apiBase) ? apiBase : `${origin}${apiBase.startsWith('/') ? '' : '/'}${apiBase}`
  return `${base.replace(/\/+$/, '')}/webhooks/success/${key}`
}

/**
 * The three steps written beside the address, in Pabbly Connect's own names:
 * its TagMango app has the trigger "New Order", and the step that posts to an
 * address is "API by Pabbly › Execute API Request" ("Webhook by Pabbly" only
 * receives, so there is no such action to pick).
 */
export const PABBLY_STEPS = [
  'Trigger: TagMango, New Order.',
  'Action: API by Pabbly, Execute API Request, method POST.',
  'Paste this address as the URL; send name, phone and email.',
] as const

/** "12 min ago" without importing the screen's clock: the caller passes `ago`. */
export function ingestWords(
  b: Pick<StBatch, 'ingest_last_at' | 'ingest_count' | 'ingest_last_error' | 'ingest_last_error_at'>,
  ago: (iso: string) => string,
): { started: boolean; last: string | null; error: string | null } {
  const started = b.ingest_count > 0 || !!b.ingest_last_at
  // An older failure is history once a later one got through.
  const failedLast = !!b.ingest_last_error && !!b.ingest_last_error_at && (!b.ingest_last_at || b.ingest_last_error_at >= b.ingest_last_at)
  return {
    started,
    last: started ? [b.ingest_last_at ? `Last: ${ago(b.ingest_last_at)}` : null, `${b.ingest_count} so far`].filter(Boolean).join(' · ') : null,
    error: failedLast ? `The last one could not be read: ${b.ingest_last_error} · ${ago(b.ingest_last_error_at!)}` : null,
  }
}

// ── Assignments and files ───────────────────────────────────────────────
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** The India weekday of an instant, 0 = Sunday. */
export const indiaWeekday = (iso: string): number => new Date(new Date(iso).getTime() + 330 * 60_000).getUTCDay()

/** "A live class on Sunday is due on Thursday, at 11:59 pm India time." */
export function deadlineWords(days: number, liveWeekday: number): string {
  const live = DAY_NAMES[((liveWeekday % 7) + 7) % 7]
  if (days <= 0) return `A live class on ${live} is due that night, at 11:59 pm India time.`
  const due = days % 7 === 0 ? `${days === 7 ? 'the next' : `${days / 7} weeks later, on`} ${live}` : `on ${DAY_NAMES[(((liveWeekday + days) % 7) + 7) % 7]}`
  return `A live class on ${live} is due ${due}${days > 7 && days % 7 !== 0 ? ` (${days} days later)` : ''}, at 11:59 pm India time.`
}

export const KEEP_DAYS = [3, 7, 14, 30, 0] as const
/** The choices for "Remove photos and files after…", with the stored value when it is none of ours. */
export function keepOptions(current: number): { value: number; label: string }[] {
  const days = (KEEP_DAYS as readonly number[]).includes(current) ? [...KEEP_DAYS] : [...KEEP_DAYS, current].sort((a, b) => (a === 0 ? 1 : b === 0 ? -1 : a - b))
  return days.map((d) => ({ value: d, label: d === 0 ? 'Never' : `${d} day${s(d)}` }))
}

/** "214 MB", "1.2 GB", "640 KB". */
export function bytesWords(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1).replace(/\.0$/, '')} GB`
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return bytes > 0 ? '1 KB' : '0 MB'
}

/** "Now stored: 214 MB · 60 MB waiting for your check". */
export function storedWords(total: number, waiting: number): string {
  if (total <= 0) return 'Nothing is stored right now.'
  return `Now stored: ${bytesWords(total)}${waiting > 0 ? ` · ${bytesWords(waiting)} waiting for your check` : ''}`
}

/** What a save would set off at once, as a question; null when it sets off nothing. */
export function dryRunAsk(dry: { would_issue: number; would_remove: { sends: number; bytes: number } }): Ask | null {
  const give = dry.would_issue
  const sends = dry.would_remove.sends
  const giving =
    give > 0 ? `Saving this gives ${give === 1 ? 'a certificate to 1 student' : `certificates to ${give} students`} now. A certificate stays theirs unless you take it back.` : ''
  const removing = sends > 0 ? `This removes the photos of ${sends} send${s(sends)} (${bytesWords(dry.would_remove.bytes)}) within the hour. Results and points stay.` : ''
  if (!giving && !removing) return null
  return {
    title: giving ? (give === 1 ? 'Give 1 certificate now?' : `Give ${give} certificates now?`) : `Remove the photos of ${sends} send${s(sends)}?`,
    description: [giving, removing].filter(Boolean).join(' '),
    confirmLabel: giving ? 'Save and give' : 'Save and remove',
  }
}

// ── Points and graduation ───────────────────────────────────────────────
/** "To graduate, send every assignment (5 missions + 1 monthly)." */
export function ruleSentence(rule: StGraduationRule, count: { missions: number; monthly: number }): string {
  const what = rule.work === 'passed' ? 'pass' : 'send'
  const many = rule.may_miss > 0 ? `all but ${rule.may_miss} of the assignments` : 'every assignment'
  const parts = [count.missions > 0 ? `${count.missions} mission${s(count.missions)}` : null, count.monthly > 0 ? `${count.monthly} monthly` : null].filter(Boolean)
  const counted = parts.length ? ` (${parts.join(' + ')})` : ''
  const lives = rule.min_attendance_pct > 0 ? ` and come to ${rule.min_attendance_pct}% of the live classes` : ''
  return `To graduate, ${what} ${many}${counted}${lives}.`
}

/** "Certificates go out by themselves, to every student who finishes." */
export function whoSentence(rule: StGraduationRule, courseDone: boolean): string {
  if (!rule.auto_issue) return `You give each certificate yourself, from Students.${rule.paid_only ? ' Students who are not on the paid list are marked there.' : ''}`
  const when = courseDone ? '' : ' once the course has ended'
  return rule.paid_only
    ? `Certificates go out by themselves${when}, to students on the paid list who finish. The others wait for you.`
    : `Certificates go out by themselves${when}, to every student who finishes.`
}

export const paidOnlyLabel = (paid: number, students: number): string => `Only students on the paid list (${paid} of ${students} now)`

export const ATTENDANCE_CHOICES = [0, 50, 60, 75, 80] as const
/** Off / 50% …, with the stored value when it is none of ours. */
export function attendanceOptions(current: number): { value: number; label: string }[] {
  const all = (ATTENDANCE_CHOICES as readonly number[]).includes(current) ? [...ATTENDANCE_CHOICES] : [...ATTENDANCE_CHOICES, current].sort((a, b) => a - b)
  return all.map((p) => ({ value: p, label: p === 0 ? 'Off' : `${p}%` }))
}

/** "Stayed till the end = there for 80% of the live class and still there 10 minutes before it ended." */
export const stayedWords = (pct: number, lastMin: number): string =>
  `Stayed till the end = there for ${pct}% of the live class and still there ${Math.max(2, lastMin)} minutes before it ended.`

/** "On time 500 · late 250 · quality up to +100". */
export function pointsWords(p: { assignment: number; assignment_late_pct: number; ai_bonus_max: number }): string {
  const n = (v: number) => v.toLocaleString('en-IN')
  return [`On time ${n(p.assignment)}`, `late ${n(Math.round((p.assignment * p.assignment_late_pct) / 100))}`, p.ai_bonus_max > 0 ? `quality up to +${n(p.ai_bonus_max)}` : null].filter(Boolean).join(' · ')
}

// ── New batch ───────────────────────────────────────────────────────────
/**
 * The program a new batch starts on: the one of the batch that is open, so
 * "New batch" from Batch 7 makes the next batch of that course and copies
 * that course's settings. `none` (the "add a new program" choice) when the
 * studio has no program yet.
 */
export const startProgram = (programs: ReadonlyArray<{ id: string }>, openProgramId: string | null | undefined, none: string): string =>
  programs.find((p) => p.id === openProgramId)?.id ?? programs[0]?.id ?? none

/**
 * The batch a new one copies its settings and certificate from: the newest of
 * the same program, else the newest of all (the list comes newest first, the
 * archived ones last). Null when the studio has none yet.
 */
export function copySource<T extends { id: string; program_id: string }>(batches: ReadonlyArray<T>, programId: string): T | null {
  return batches.find((b) => b.program_id === programId) ?? batches[0] ?? null
}

/** "From mission 8 to 12" as numbers; a bad or reversed box falls back sensibly, and a plan is at most 60 missions. */
export function missionRange(fromRaw: string, toRaw: string): { from: number; to: number; count: number } {
  const from = Math.min(100, Math.max(1, Math.round(Number(fromRaw)) || 1))
  const to = Math.min(Math.min(100, Math.max(from, Math.round(Number(toRaw)) || 12)), from + 59)
  return { from, to, count: to - from + 1 }
}
