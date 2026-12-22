import type { StAssignment, StBatch, StMember, StQueueItem } from '@ipc/contracts'
import { isPlaceholderName, phoneNorm, rosterFromPaste, workStateOf } from '@ipc/domain'
import type { ToneName } from '@/shared/ui/tones'
import { indiaDay } from '../certificate/render'
import { hi } from '../format'

/**
 * What the Students tab and a student's drawer say, worked out apart from the
 * screen so it can be tested: the filter in the address, the stage chip, the
 * sentences ("2 to go: Mission 5 and Mission 9") and the export.
 */

// ── The filter (`?show=`) ───────────────────────────────────────────────
export const STAGE_FILTERS = ['graduated', 'ready', 'close', 'behind'] as const
export type StageFilter = (typeof STAGE_FILTERS)[number]
export interface Show {
  stage: StageFilter | null
  unpaid: boolean
  /** Only the students who joined by themselves. */
  self: boolean
}
export const SHOW_ALL: Show = { stage: null, unpaid: false, self: false }

/** `?show=ready`, `?show=unpaid`, `?show=self`, or several as `ready,unpaid`. Anything else is no filter. */
export function readShow(raw: string): Show {
  const parts = raw.split(',').map((s) => s.trim())
  return { stage: STAGE_FILTERS.find((s) => parts.includes(s)) ?? null, unpaid: parts.includes('unpaid'), self: parts.includes('self') }
}
export const writeShow = (f: Show): string => [f.stage, f.self ? 'self' : null, f.unpaid ? 'unpaid' : null].filter(Boolean).join(',')

/** How many filters are on, for the number on the Filter button. */
export const showOn = (f: Show): number => Number(!!f.stage) + Number(f.unpaid) + Number(f.self)

type Row = Pick<StMember, 'name' | 'phone' | 'email' | 'paid' | 'stage' | 'source'>

export function filterStudents<T extends Row>(rows: ReadonlyArray<T>, show: Show, search: string): T[] {
  const s = search.trim().toLowerCase()
  const digits = s.replace(/\D/g, '')
  return rows.filter(
    (m) =>
      (!show.stage || m.stage === show.stage) &&
      (!show.unpaid || !m.paid) &&
      (!show.self || m.source === 'self') &&
      (!s ||
        m.name.toLowerCase().includes(s) ||
        (digits.length >= 3 && (m.phone ?? '').includes(digits)) ||
        (m.email ?? '').toLowerCase().includes(s)),
  )
}

export type SortBy = 'name' | 'points'
export function sortStudents<T extends Pick<StMember, 'name' | 'rank'>>(rows: ReadonlyArray<T>, by: SortBy): T[] {
  const byName = (a: T, b: T) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })
  return [...rows].sort(by === 'points' ? (a, b) => a.rank - b.rank || byName(a, b) : byName)
}

export function showCounts(rows: ReadonlyArray<Pick<StMember, 'stage' | 'paid' | 'source'>>): Record<StageFilter | 'unpaid' | 'self', number> {
  const of = (stage: StageFilter) => rows.filter((m) => m.stage === stage).length
  return {
    graduated: of('graduated'),
    ready: of('ready'),
    close: of('close'),
    behind: of('behind'),
    unpaid: rows.filter((m) => !m.paid).length,
    self: rows.filter((m) => m.source === 'self').length,
  }
}

/**
 * Which drawer is open once a student has been removed. The answer comes
 * when the lists have re-read, and by then the admin may have opened someone
 * else: only the removed student's own drawer is closed.
 */
export const openAfterRemove = (openId: string | null, removedId: string): string | null => (openId === removedId ? null : openId)

// ── A row ───────────────────────────────────────────────────────────────
const s = (n: number) => (n === 1 ? '' : 's')

/**
 * Green = done, amber = waits for the admin, red = a real problem; the rest
 * stay calm. `counting`: everything is done and the certificate waits only
 * for the last class's attendance, which "On the way" would not say.
 */
export function stageChip(m: Pick<StMember, 'stage' | 'work_done' | 'work_needed'> & { counting?: boolean }): { label: string; tone: ToneName } {
  if (m.counting && m.stage !== 'graduated' && m.stage !== 'taken_back') return { label: 'Waits for attendance', tone: 'slate' }
  switch (m.stage) {
    case 'graduated':
      return { label: 'Graduated', tone: 'green' }
    case 'ready':
      return { label: 'Ready', tone: 'amber' }
    case 'taken_back':
      return { label: 'Taken back', tone: 'slate' }
    case 'close':
      return { label: `${Math.max(1, m.work_needed - m.work_done)} to go`, tone: 'blue' }
    case 'behind':
      return { label: 'Behind', tone: 'rose' }
    default:
      return { label: 'On the way', tone: 'slate' }
  }
}

/** "9 of 12 sent" (or "passed", when the batch asks for a pass). */
export const barWords = (m: Pick<StMember, 'work_done' | 'work_needed'>, work: 'sent' | 'passed'): string =>
  m.work_needed > 0 ? `${m.work_done} of ${m.work_needed} ${work}` : 'No assignments yet'

export const barPct = (m: Pick<StMember, 'work_done' | 'work_needed'>): number =>
  m.work_needed > 0 ? Math.min(100, Math.round((m.work_done / m.work_needed) * 100)) : 0

/** "PN" for the round tile beside a name. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  return ((words[0]?.[0] ?? '') + (words.length > 1 ? (words[words.length - 1]?.[0] ?? '') : '')).toUpperCase() || '?'
}

/** "7,650 points · 91% success · rank 3 of 14". */
export const scoreWords = (m: Pick<StMember, 'points' | 'success_pct' | 'rank'>, of: number): string =>
  `${m.points.toLocaleString('en-IN')} points · ${m.success_pct}% success · rank ${m.rank} of ${Math.max(of, m.rank)}`

/** "Came 8 of 9 live classes · stayed till the end in 6". */
export function cameWords(m: Pick<StMember, 'attended' | 'stayed' | 'past'>): string {
  if (m.past <= 0) return 'No live class has been counted yet'
  const stayed = m.attended > 0 ? ` · stayed till the end in ${m.stayed}` : ''
  return `Came ${m.attended} of ${m.past} live class${m.past === 1 ? '' : 'es'}${stayed}`
}

// ── "Give their certificates" ───────────────────────────────────────────
export interface ReadyWords {
  /** How many can be given a certificate now: finished, and with a name to print. */
  count: number
  paid: number
  unpaid: number
  /**
   * Finished, but the list gave them no name ("Student 2210"): nothing is
   * printed under that, so "Give their certificates" passes them over and
   * each waits for a name typed in their own drawer.
   */
  unnamed: number
  /** The first of those, to open. */
  unnamedId: string | null
  /** "3 students finished." */
  sentence: string
  /** "Give certificates to 5 students?" */
  title: string
  /** "2 are not marked paid.", "None of them is marked paid.", or '' */
  detail: string
  /** "1 has no name yet: open the student to type it.", or '' */
  noName: string
  all: string
  /** null when there is nobody paid, or nobody unpaid, to tell apart. */
  onlyPaid: string | null
}

export function readyWords(rows: ReadonlyArray<Pick<StMember, 'id' | 'name' | 'stage' | 'paid'>>): ReadyWords | null {
  const ready = rows.filter((m) => m.stage === 'ready')
  if (!ready.length) return null
  const nameless = ready.filter((m) => isPlaceholderName(m.name.trim()))
  const unnamed = nameless.length
  const count = ready.length - unnamed
  const unpaid = ready.filter((m) => !m.paid && !nameless.includes(m)).length
  const paid = count - unpaid
  return {
    count,
    paid,
    unpaid,
    unnamed,
    unnamedId: nameless[0]?.id ?? null,
    sentence: `${ready.length} student${s(ready.length)} finished.`,
    title: count === 1 ? 'Give the certificate to 1 student?' : `Give certificates to ${count} students?`,
    detail: !unpaid ? '' : unpaid < count ? `${unpaid} ${unpaid === 1 ? 'is' : 'are'} not marked paid.` : count === 1 ? 'Not marked paid.' : 'None of them is marked paid.',
    noName: !unnamed ? '' : `${unnamed} ${unnamed === 1 ? 'has' : 'have'} no name yet: open ${unnamed === 1 ? 'the student' : 'each one'} to type it.`,
    all: unpaid && paid ? `Give to all ${count}` : count === 1 ? 'Give the certificate' : 'Give certificates',
    onlyPaid: unpaid && paid ? `Only the ${paid} paid` : null,
  }
}

export const givenWords = (n: number): string =>
  n === 0 ? 'Nobody was waiting for a certificate.' : n === 1 ? '1 certificate given.' : `${n} certificates given.`

// ── A student's work, for the drawer ────────────────────────────────────
/**
 * `done` counts towards graduating; `checking` is sent and waits for a check
 * (only when the batch asks for a pass); `again` was asked to be sent again;
 * `late` is open and past its deadline; `open` can be sent now; `later` is
 * not open yet; `none` (a mission tile only) has nothing to send.
 */
export type WorkState = 'done' | 'checking' | 'again' | 'late' | 'open' | 'later'
export type TileState = WorkState | 'none'

export interface WorkLine {
  id: string
  /** "Mission 5", or a monthly assignment's own title. */
  label: string
  mission: number | null
  state: WorkState
}

type AssignmentLite = Pick<StAssignment, 'id' | 'kind' | 'title' | 'mission_number' | 'opens_at' | 'due_at'>

export function studentWork(input: {
  assignments: ReadonlyArray<AssignmentLite>
  /** This student's sends only. */
  sends: ReadonlyArray<Pick<StQueueItem, 'assignment_id' | 'status'>>
  /** The numbers of the missions whose live class has run. */
  ran: ReadonlySet<number>
  work: 'sent' | 'passed'
  now: number
}): WorkLine[] {
  const status = new Map(input.sends.map((x) => [x.assignment_id, x.status]))
  const ordered = [...input.assignments].sort((a, b) => {
    const [na, nb] = [a.mission_number, b.mission_number]
    if (na !== null && nb !== null) return na - nb
    if (na !== null) return -1
    if (nb !== null) return 1
    return (a.due_at ?? '').localeCompare(b.due_at ?? '')
  })
  return ordered.map((a) => {
    const sent = workStateOf(status.get(a.id))
    const counts = input.work === 'passed' ? sent === 'passed' : sent === 'sent' || sent === 'checking' || sent === 'passed'
    const open = a.opens_at
      ? new Date(a.opens_at).getTime() <= input.now
      : a.kind === 'monthly' || a.mission_number === null || input.ran.has(a.mission_number)
    const late = !!a.due_at && new Date(a.due_at).getTime() < input.now
    const state: WorkState = counts
      ? 'done'
      : sent === 'redo'
        ? 'again'
        : sent !== 'none'
          ? 'checking'
          : !open
            ? 'later'
            : late
              ? 'late'
              : 'open'
    return { id: a.id, label: a.mission_number !== null ? `Mission ${a.mission_number}` : a.title, mission: a.mission_number, state }
  })
}

const STATE_WORDS: Record<TileState, string> = {
  done: 'sent',
  checking: 'sent, waiting for a check',
  again: 'asked to send it again',
  late: 'not sent, past the deadline',
  open: 'not sent yet',
  later: 'not open yet',
  none: 'nothing to send',
}
export const stateWords = (state: TileState, work: 'sent' | 'passed'): string =>
  state === 'done' && work === 'passed' ? 'passed' : STATE_WORDS[state]

export interface MissionTile {
  number: number
  state: TileState
  /** "Mission 9 · Albums that sell · not sent yet", for the tile's own label. */
  words: string
}

/** One tile a mission, one state each: where its assignment stands for this student. */
export function missionStrip(
  missions: ReadonlyArray<{ number: number; title: string; past: boolean }>,
  lines: ReadonlyArray<WorkLine>,
  work: 'sent' | 'passed',
): MissionTile[] {
  const byMission = new Map(lines.filter((l) => l.mission !== null).map((l) => [l.mission, l]))
  return [...missions]
    .sort((a, b) => a.number - b.number)
    .map((m) => {
      const state: TileState = byMission.get(m.number)?.state ?? (m.past ? 'none' : 'later')
      const title = m.title && m.title !== `Mission ${m.number}` ? ` · ${m.title}` : ''
      return { number: m.number, state, words: `Mission ${m.number}${title} · ${stateWords(state, work)}` }
    })
}

/** "A", "A and B", "A, B and C"; past `max` names the rest are counted. */
export function listWords(names: ReadonlyArray<string>, max = 4): string {
  const shown = names.length > max ? [...names.slice(0, max - 1), `${names.length - max + 1} more`] : [...names]
  if (shown.length <= 1) return shown[0] ?? ''
  return `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`
}

/** What can be sent today: asked again, late or open. */
export const sendNow = (lines: ReadonlyArray<WorkLine>): WorkLine[] =>
  lines.filter((l) => l.state === 'again' || l.state === 'late' || l.state === 'open')

/**
 * "2 to go: Mission 5 and Mission 9". `left` is the student's own count (the
 * batch may let them miss some); the names are what they can send today.
 */
export function toGoWords(left: number, lines: ReadonlyArray<WorkLine>): string | null {
  if (left <= 0) return null
  const now = sendNow(lines).map((l) => l.label)
  if (!now.length) {
    const waiting = lines.filter((l) => l.state === 'checking').length
    return waiting >= left ? `${left} to go: sent, waiting for a check` : `${left} to go: not open yet`
  }
  if (now.length > left) return `${left} to go, from ${listWords(now)}`
  const later = left - now.length
  return `${left} to go: ${listWords(later > 0 ? [...now, `${later} not open yet`] : now)}`
}

/** The WhatsApp nudge: only what they can send today, and where. A student with no name yet is greeted without one. */
export function nudgeText(input: { name: string; program: string; batch: string; lines: ReadonlyArray<WorkLine>; link: string }): string {
  const names = sendNow(input.lines).map((l) => l.label)
  const n = names.length
  return `${hi(input.name)} you have ${n} assignment${s(n)} still to send for ${input.program} (${input.batch}): ${listWords(names, 6)}. Send ${n === 1 ? 'it' : 'them'} here: ${input.link}`
}

/** Why there is no certificate yet, in the admin's words. */
export function waitingWords(
  m: Pick<StMember, 'stage' | 'waits_for' | 'work_done' | 'work_needed'> & { counting?: boolean; name?: string },
  work: 'sent' | 'passed',
): string {
  const left = Math.max(0, m.work_needed - m.work_done)
  // The classes are over and nothing is left to send: what the certificate waits for is the last class being counted.
  if (m.counting) return `Everything is ${work}. The certificate waits for the last class’s attendance to be counted.`
  if (m.stage === 'ready') {
    // The list gave them no name: none is printed under its stand-in, so it waits for a name whatever else is in order.
    if (m.name !== undefined && isPlaceholderName(m.name.trim())) return 'Finished everything, but has no name yet. Give the certificate here and type the name to print.'
    if (m.waits_for === 'unpaid') return 'Finished everything, but is not marked paid.'
    if (m.waits_for === 'design') return 'Finished everything. Look at the certificate once in Settings, then it can be given.'
    if (m.waits_for === 'coach') return 'Finished everything, and waits for you to give the certificate.'
    return 'Finished everything. The certificate is on its way.'
  }
  if (m.work_needed <= 0) return 'This batch has no assignments yet.'
  if (left === 0) return `Everything is ${work} so far. The certificate comes once the course has ended.`
  return `${left} assignment${s(left)} to go before the certificate.`
}

/**
 * Marking this student paid gives their certificate at once: they have
 * finished, payment is all the batch's rule still holds against them, the
 * certificate has been looked at and saved, and certificates go out by
 * themselves. Without the last two it only marks them paid, so the question
 * "…and give the certificate?" must not be asked.
 */
export function paidGives(m: Pick<StMember, 'stage' | 'waits_for'>, batch: Pick<StBatch, 'settings' | 'certificate_saved'>): boolean {
  return m.stage === 'ready' && m.waits_for === 'unpaid' && batch.certificate_saved && batch.settings.graduation.auto_issue
}

// ── Import and export ───────────────────────────────────────────────────
/**
 * "5 added · 37 already here · 3 lines skipped (no mobile number) · 1 removed
 * here, left out · 1 marked not paid here, left as is". A paste marks
 * everyone on it paid, so the ones it left unpaid are named.
 */
export function importWords(r: { added: number; updated: number; skipped: number; removed?: number; unpaid_kept?: number }): string {
  return [
    `${r.added} added`,
    r.updated ? `${r.updated} already here` : null,
    r.skipped ? `${r.skipped} line${s(r.skipped)} skipped (no mobile number)` : null,
    r.removed ? `${r.removed} removed here, left out` : null,
    r.unpaid_kept ? `${r.unpaid_kept} marked not paid here, left as is` : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

type ExportRow = Pick<StMember, 'name' | 'phone' | 'paid' | 'attended' | 'past' | 'work_done' | 'work_needed' | 'stage' | 'certificate'> & { counting?: boolean }

/** The list as it is filtered, for a spreadsheet. A certificate taken back keeps its number and has no check link. */
export function exportTable(rows: ReadonlyArray<ExportRow>, work: 'sent' | 'passed', origin: string): { headers: string[]; rows: (string | number)[][] } {
  return {
    headers: ['Name', 'Phone', 'Paid', 'Came', work === 'passed' ? 'Passed' : 'Sent', 'Stage', 'Certificate number', 'Certificate date', 'Check link'],
    rows: rows.map((m) => [
      m.name,
      m.phone ?? '',
      m.paid ? 'Yes' : 'No',
      `${m.attended} of ${m.past}`,
      `${m.work_done} of ${m.work_needed}`,
      stageChip(m).label,
      m.certificate?.number ?? '',
      m.certificate ? indiaDay(m.certificate.issued_at) : '',
      m.certificate && !m.certificate.revoked_at ? `${origin}/c/${m.certificate.code}` : '',
    ]),
  }
}

/** "batch-7-graduated.csv". */
export function exportName(batch: string, show: Show): string {
  const safe = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return `${[safe(batch) || 'batch', show.stage, show.self ? 'joined-themselves' : null, show.unpaid ? 'not-paid' : null, showOn(show) ? null : 'students'].filter(Boolean).join('-')}.csv`
}

/** Where a student opens this batch: the link the coach shares. */
export const joinLink = (origin: string, code: string): string => `${origin}/success?j=${encodeURIComponent(code)}`

/**
 * A pasted list as the server will read it (the same reader), for the preview
 * before Import: who was found, and how many lines will be left out.
 */
export function previewRoster(text: string): { rows: { name: string; phone: string; email: string | null }[]; lines: number; skipped: number } {
  const lines = text.split(/\r?\n/).filter((l) => l.trim())
  if (!lines.length) return { rows: [], lines: 0, skipped: 0 }
  const rows = rosterFromPaste(text).map((r) => ({ name: r.name, phone: r.phone, email: r.email }))
  const header = lines[0]!.split(/[,\t]/).some((c) => phoneNorm(c)) ? 0 : 1
  return { rows, lines: lines.length, skipped: Math.max(0, lines.length - header - rows.length) }
}

/** "42 students found · 3 lines left out (no mobile number, or the same number twice)". */
export function previewWords(p: { rows: unknown[]; lines: number; skipped: number }): string {
  if (!p.lines) return ''
  if (!p.rows.length) return 'No mobile numbers found. Put one student on each line: name, phone, email.'
  const found = `${p.rows.length} student${s(p.rows.length)} found`
  return p.skipped ? `${found} · ${p.skipped} line${s(p.skipped)} left out (no mobile number, or the same number twice)` : found
}
