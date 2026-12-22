import type { StAttendanceRow, StMission } from '@ipc/contracts'
import { istTime, minutesText, plural } from '../format'
import type { Ask } from './settings/logic'

/**
 * A mission's attendance as the dialog reads it (0344): one line for every
 * student of the batch, the Zoom names nobody could match, and the names
 * marked "not a student". Pure, so every sentence is tested.
 */

export type Row = StAttendanceRow
export type Mark = 'present' | 'left' | 'absent'

export interface View {
  rows: Row[]
  /** `joined_after`: they joined the batch after this class was over, so it never counts against them. */
  absent: { id: string; name: string; joined_after: boolean }[]
  ignored: string[]
}

/** `after` = joined the batch after this class: neither came nor missed. */
export type StudentState = 'came' | 'left' | 'absent' | 'none' | 'after'

/** One Zoom name on a row joined from several (a second device linked to the same student). */
export interface PartLine {
  /** Its place in the row's `parts`: what the server is told when this one name is taken off. */
  index: number
  name: string
  /** "8:01 pm–9:58 pm · 1 h 57 min", so the admin can tell the devices apart. */
  detail: string
}

export interface StudentLine {
  id: string
  name: string
  state: StudentState
  /** "Came 1 h 52 min · stayed" / "Left early · 48 min" / "Did not come" / "Not counted yet". */
  sentence: string
  /** The Zoom name they came under, when it is not their own. Null on a row joined from several names: see `parts`. */
  as: string | null
  /** On a row joined from several Zoom names: the ones that are not the student's own, each to be taken off alone. */
  parts: PartLine[]
  byHand: boolean
  /** Their attendance row, when they have one. */
  row: Row | null
}

/** A name with its case, accents, punctuation and a trailing "(iPhone)" taken off, to compare two of them. */
export function plainName(raw: string): string {
  return raw
    .replace(/\s*\([^()]*\)\s*$/, '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function sentenceOf(r: Row | null, recorded: boolean): { state: StudentState; sentence: string } {
  if (!r) return recorded ? { state: 'absent', sentence: 'Did not come' } : { state: 'none', sentence: 'Not counted yet' }
  if (r.stayed_to_end) {
    return { state: 'came', sentence: r.minutes > 0 ? `Came ${minutesText(r.minutes)} · stayed` : 'Came · stayed' }
  }
  if (r.minutes > 0) return { state: 'left', sentence: `Left early · ${minutesText(r.minutes)}` }
  return { state: 'absent', sentence: 'Did not come' }
}

const partDetail = (p: Row['parts'][number]): string =>
  [p.joined_at && p.left_at ? `${istTime(p.joined_at)}–${istTime(p.left_at)}` : null, minutesText(p.minutes)].filter(Boolean).join(' · ')

/** Every student of the batch with what the mission says about them, by name. */
export function studentLines(view: View, mission: Pick<StMission, 'attendance_source' | 'recorded'>): StudentLine[] {
  const recorded = mission.recorded || mission.attendance_source !== null
  const seen = new Set<string>()
  const lines: StudentLine[] = []
  for (const r of view.rows) {
    if (!r.member_id || seen.has(r.member_id)) continue
    seen.add(r.member_id)
    const name = r.member_name ?? r.zoom_name
    const zoom = r.zoom_name.trim()
    const joined = r.parts.length > 1
    lines.push({
      id: r.member_id,
      name,
      ...sentenceOf(r, recorded),
      // A joined row is changed one name at a time: moving all of it would take the student's own attendance along.
      as: !joined && zoom && plainName(zoom) !== plainName(name) ? zoom : null,
      parts: joined ? r.parts.map((p, index) => ({ index, name: p.name, detail: partDetail(p) })).filter((p) => plainName(p.name) !== plainName(name)) : [],
      byHand: r.by_hand,
      row: r,
    })
  }
  for (const a of view.absent) {
    if (seen.has(a.id)) continue
    seen.add(a.id)
    // A class that was over before they joined is never held against them, recorded or not.
    const says = a.joined_after ? ({ state: 'after', sentence: 'Joined after this class' } as const) : sentenceOf(null, recorded)
    lines.push({ id: a.id, name: a.name, ...says, as: null, parts: [], byHand: false, row: null })
  }
  return lines.sort((a, b) => a.name.localeCompare(b.name))
}

/** Zoom names nobody could match: "Who is this?". */
export const unmatchedRows = (rows: ReadonlyArray<Row>): Row[] => rows.filter((r) => !r.member_id && r.matched_by !== 'ignored')

/** Zoom names set aside on this mission (not a student, or nobody knew). */
export const ignoredRows = (rows: ReadonlyArray<Row>): Row[] => rows.filter((r) => !r.member_id && r.matched_by === 'ignored')

export interface IgnoredItem {
  key: string
  name: string
  /** The row on this mission, when they were in this class. */
  row: Row | null
  /** The name as the batch remembers it, when it does. */
  remembered: string | null
}

/**
 * Everything "marked not a student" that can be undone here: this mission's
 * set-aside rows, and the names the batch remembers that were not in this class.
 */
export function ignoredItems(view: View): IgnoredItem[] {
  const left = new Map(view.ignored.map((n) => [plainName(n), n]))
  const items: IgnoredItem[] = []
  for (const r of ignoredRows(view.rows)) {
    const hit = (r.zoom_email && left.get(plainName(r.zoom_email))) ?? left.get(plainName(r.zoom_name)) ?? null
    if (hit) left.delete(plainName(hit))
    items.push({ key: r.key, name: r.zoom_name, row: r, remembered: hit })
  }
  for (const n of left.values()) items.push({ key: `name:${n}`, name: n, row: null, remembered: n })
  return items
}

/**
 * The student a Zoom name most likely is, for the one-tap "Priya Shah?": whole
 * words in common count 1, a word that starts another ("S" for "Shah") a
 * half. Students with no attendance yet are preferred; a tie between two of
 * them is nobody (a wrong tap is worse than a search).
 */
export function likeliest(
  zoomName: string,
  students: ReadonlyArray<Pick<StudentLine, 'id' | 'name' | 'row'>>,
): { id: string; name: string } | null {
  const want = plainName(zoomName).split(' ').filter(Boolean)
  if (!want.length) return null
  const scored = students
    .map((s) => {
      const have = plainName(s.name).split(' ').filter(Boolean)
      const used = new Set<number>()
      let score = 0
      for (const w of want) {
        const whole = have.findIndex((h, i) => !used.has(i) && h === w)
        if (whole >= 0) {
          used.add(whole)
          score += 1
          continue
        }
        const part = have.findIndex((h, i) => !used.has(i) && (h.startsWith(w) || w.startsWith(h)) && Math.min(h.length, w.length) >= 1)
        if (part >= 0) {
          used.add(part)
          score += 0.5
        }
      }
      // A student who is not in yet is the likelier owner of an unmatched name.
      return { id: s.id, name: s.name, score, free: !s.row }
    })
    .filter((s) => s.score >= 1)
    .sort((a, b) => b.score - a.score || Number(b.free) - Number(a.free) || a.name.localeCompare(b.name))
  const best = scored[0]
  if (!best) return null
  const rival = scored[1]
  if (rival && rival.score === best.score && rival.free === best.free) return null
  return { id: best.id, name: best.name }
}

/** "5 of 8 linked" while linking, "3 names to link" before the first one. */
export function linkedWords(startedWith: number, left: number): string {
  const total = Math.max(startedWith, left)
  const done = total - left
  return done > 0 ? `${done} of ${total} linked` : `${plural(left, 'name')} to link`
}

const SOURCE: Record<NonNullable<StMission['attendance_source']>, string> = {
  csv: 'the Zoom file',
  zoom: 'Zoom',
  manual: 'your marks',
}

/** The dialog's top line: "8 of 14 came · 6 stayed till the end · from the Zoom file". */
export function summaryWords(view: View, mission: Pick<StMission, 'attendance_source' | 'recorded'>): string {
  const lines = studentLines(view, mission)
  const came = lines.filter((l) => l.state === 'came' || l.state === 'left').length
  const stayed = lines.filter((l) => l.state === 'came').length
  if (!view.rows.some((r) => r.member_id)) return mission.attendance_source ? `Nobody came · ${plural(lines.length, 'student')} in the batch` : 'No attendance yet'
  const from = mission.attendance_source ? ` · from ${SOURCE[mission.attendance_source]}` : ' · marked by hand so far'
  return `${came} of ${lines.length} came · ${stayed} stayed till the end${from}`
}

/** Students whose mark was made by hand: a Zoom read or a file leaves them as they are. */
const handMarks = (rows: ReadonlyArray<Row>): number => rows.filter((r) => r.member_id && r.by_hand).length

/**
 * What a Zoom read or a file would run into, said before it is saved: it
 * replaces attendance that came from Zoom, or (a class finished by hand) it
 * changes nobody who holds a hand mark. Null when there is nothing to say.
 */
export function replaceWords(view: View, mission: Pick<StMission, 'attendance_source' | 'recorded'>): string | null {
  const src = mission.attendance_source
  if (src === 'manual') {
    const kept = handMarks(view.rows)
    if (!kept) return null
    return `This class was finished by hand: ${plural(kept, 'student')} ${kept === 1 ? 'keeps' : 'keep'} the mark you gave them, whatever Zoom says. Press Undo on a student to use Zoom’s.`
  }
  if (src !== 'csv' && src !== 'zoom') return null
  const came = studentLines(view, mission).filter((l) => l.state === 'came' || l.state === 'left').length
  return `This replaces the attendance from ${SOURCE[src]} (${came} came). Marks made by hand stay.`
}

/** The question before a Zoom file is saved (`file`) or Zoom is read (`zoom`); null when nothing needs asking. */
export function readAsk(view: View, mission: Pick<StMission, 'attendance_source' | 'recorded'>, how: 'file' | 'zoom'): Ask | null {
  const description = replaceWords(view, mission)
  if (!description) return null
  // After a class finished by hand nothing from Zoom is being replaced, so the button does not say "Replace".
  const byHand = mission.attendance_source === 'manual'
  if (how === 'file') return { title: 'Save this Zoom file?', description, confirmLabel: byHand ? 'Save it' : 'Replace it' }
  return { title: byHand ? 'Get it from Zoom?' : 'Get it from Zoom again?', description, confirmLabel: byHand ? 'Get it' : 'Replace it' }
}

type Read = { rows: ReadonlyArray<Row>; skipped: number; session_minutes: number | null }

/**
 * What a read holds, counted as it will be stored: a student whose hand mark
 * stands is counted by that mark, not by what Zoom saw.
 */
function readCounts(rows: ReadonlyArray<Row>) {
  return {
    matched: rows.filter((r) => r.member_id).length,
    came: rows.filter((r) => r.member_id && (r.minutes > 0 || r.stayed_to_end)).length,
    kept: handMarks(rows),
  }
}

/** The preview's line: "8 students matched · 4 keep your mark by hand · 2 names to link after you save · the class ran 2 h". */
export function previewWords(p: Read): string {
  const { matched, kept } = readCounts(p.rows)
  const toLink = unmatchedRows(p.rows).length
  return [
    `${plural(matched, 'student')} matched`,
    kept > 0 ? `${kept} ${kept === 1 ? 'keeps' : 'keep'} your mark by hand` : null,
    toLink > 0 ? `${plural(toLink, 'name')} to link after you save` : null,
    p.skipped > 0 ? `${plural(p.skipped, 'row')} skipped` : null,
    p.session_minutes ? `the class ran ${minutesText(p.session_minutes)}` : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * After a file is saved: "Saved: 6 students came. 4 marks made by hand stayed
 * as they were." Counted from the class as it is now stored (`stored`), which
 * also holds the students marked by hand whom Zoom never saw; from the file's
 * own rows only when the class could not be read.
 */
export function savedWords(rows: ReadonlyArray<Row>, stored?: ReadonlyArray<Row> | null): string {
  const { came, kept } = readCounts(stored ?? rows)
  return `Saved: ${plural(came, 'student')} came.${kept > 0 ? ` ${plural(kept, 'mark')} made by hand stayed as ${kept === 1 ? 'it was' : 'they were'}.` : ''}`
}

/** Zoom or the file found the class at another time that day: ask before the mission is moved to it. */
export function moveAsk(missionNumber: number, moved: { note: string; live_at: string }): Ask {
  return { title: `Move Mission ${missionNumber} to ${istTime(moved.live_at)}?`, description: moved.note, confirmLabel: 'Move it', cancelLabel: 'No, leave it' }
}

/** The server takes a file whose class began within 12 hours of the planned time, before it or after. */
const SAME_LIVE_MS = 12 * 3_600_000

/**
 * A class held earlier than planned the same day: its Zoom file can be
 * uploaded before the planned time, so the mission can be moved to when it ran.
 */
export function canUploadEarly(mission: Pick<StMission, 'live_at'>, now: number): boolean {
  if (!mission.live_at) return false
  const start = new Date(mission.live_at).getTime()
  return start > now && start - now <= SAME_LIVE_MS
}

/**
 * "Done · everyone else did not come (5)": offered once someone is marked by
 * hand and nothing has recorded the mission. Students who joined the batch
 * after this class are not among "everyone else".
 */
export function closeOffer(view: View, mission: Pick<StMission, 'attendance_source'>): number | null {
  if (mission.attendance_source !== null) return null
  if (!view.rows.some((r) => r.by_hand)) return null
  return studentLines(view, { attendance_source: null, recorded: false }).filter((l) => !l.row && l.state !== 'after').length
}

/** The mark a student's row stands for today, to light the right choice. */
export function markOf(l: Pick<StudentLine, 'state' | 'row'>): Mark | null {
  if (!l.row) return null
  return l.state === 'came' ? 'present' : l.state === 'left' ? 'left' : 'absent'
}

/** What a hand mark does to a student's line at once, before the server answers. */
export function withMark(view: View, memberId: string, name: string, mark: Mark | 'clear', sessionMinutes: number): View {
  const has = view.rows.find((r) => r.member_id === memberId)
  if (mark === 'clear') {
    // A row Zoom never saw goes; one with Zoom's times is worked out again by the server.
    if (has && !has.joined_at) {
      return { ...view, rows: view.rows.filter((r) => r !== has), absent: [...view.absent, { id: memberId, name, joined_after: false }] }
    }
    return { ...view, rows: view.rows.map((r) => (r === has ? { ...r, by_hand: false } : r)) }
  }
  const minutes = mark === 'present' ? sessionMinutes : mark === 'left' ? Math.max(1, Math.round(sessionMinutes / 2)) : 0
  const next: Row = {
    key: has?.key ?? `hand:${memberId}`,
    member_id: memberId,
    member_name: name,
    zoom_name: has?.zoom_name ?? '',
    zoom_email: has?.zoom_email ?? null,
    joined_at: has?.joined_at ?? null,
    left_at: has?.left_at ?? null,
    minutes,
    stayed_to_end: mark === 'present',
    matched_by: 'manual',
    by_hand: true,
    parts: has?.parts ?? [],
  }
  return {
    ...view,
    rows: has ? view.rows.map((r) => (r === has ? next : r)) : [...view.rows, next],
    absent: view.absent.filter((a) => a.id !== memberId),
  }
}

/** As the server joins the names of a row made from several devices. */
const NAME_JOIN = ' + '

/**
 * The key of a row the screen made itself, for a name just taken off a joined
 * row: the server gives the new row its own key, known only once the class
 * has been read again.
 */
const UNSAVED = 'unsaved:'

/**
 * A row that is on screen before the server has answered. It can be shown,
 * but nothing can be done to it yet: a link sent for its made-up key finds no
 * row ("We could not find that record"). It is the server's own row, with
 * its pickers, as soon as the class is read again.
 */
export const isUnsaved = (r: Pick<Row, 'key'>): boolean => r.key.startsWith(UNSAVED)

/**
 * What taking one Zoom name off a joined row does at once, before the server
 * answers: the row keeps its other names, and the name goes to the student it
 * was given to, or back under "Who is this?". The minutes of what is left are
 * the server's to work out.
 */
export function withoutPart(view: View, rowKey: string, index: number, to: { id: string; name: string } | null): View {
  const from = view.rows.find((r) => r.key === rowKey)
  const part = from?.parts[index]
  if (!from || !part) return view
  const left = from.parts.filter((_, i) => i !== index)
  const kept: Row = { ...from, zoom_name: left.map((p) => p.name).join(NAME_JOIN), parts: left.length > 1 ? left : [] }
  const rows = view.rows.map((r) => (r === from ? kept : r))
  // Given to a student who is in already: the server joins it into their row.
  if (to && rows.some((r) => r.member_id === to.id)) return { ...view, rows }
  const own: Row = {
    key: `${UNSAVED}${rowKey}:${index}`,
    member_id: to?.id ?? null,
    member_name: to?.name ?? null,
    zoom_name: part.name,
    zoom_email: part.email,
    joined_at: part.joined_at,
    left_at: part.left_at,
    minutes: part.minutes,
    stayed_to_end: false,
    matched_by: to ? 'manual' : null,
    by_hand: false,
    parts: [],
  }
  return { ...view, rows: [...rows, own], absent: to ? view.absent.filter((a) => a.id !== to.id) : view.absent }
}
