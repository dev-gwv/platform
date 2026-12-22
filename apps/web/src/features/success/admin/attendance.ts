import type { StAttendanceRow, StMission } from '@ipc/contracts'
import { minutesText, plural } from '../format'

/**
 * A mission's attendance as the dialog reads it (0344): one line for every
 * student of the batch, the Zoom names nobody could match, and the names
 * marked "not a student". Pure, so every sentence is tested.
 */

export type Row = StAttendanceRow
export type Mark = 'present' | 'left' | 'absent'

export interface View {
  rows: Row[]
  absent: { id: string; name: string }[]
  ignored: string[]
}

export type StudentState = 'came' | 'left' | 'absent' | 'none'

export interface StudentLine {
  id: string
  name: string
  state: StudentState
  /** "Came 1 h 52 min · stayed" / "Left early · 48 min" / "Did not come" / "Not counted yet". */
  sentence: string
  /** The Zoom name they came under, when it is not their own. */
  as: string | null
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
    lines.push({
      id: r.member_id,
      name,
      ...sentenceOf(r, recorded),
      as: zoom && plainName(zoom) !== plainName(name) ? zoom : null,
      byHand: r.by_hand,
      row: r,
    })
  }
  for (const a of view.absent) {
    if (seen.has(a.id)) continue
    seen.add(a.id)
    lines.push({ id: a.id, name: a.name, ...sentenceOf(null, recorded), as: null, byHand: false, row: null })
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

/**
 * The question before a Zoom read or a file replaces attendance that came
 * from Zoom; null when there is nothing from Zoom to replace.
 */
export function replaceWords(view: View, mission: Pick<StMission, 'attendance_source' | 'recorded'>): string | null {
  const src = mission.attendance_source
  if (src !== 'csv' && src !== 'zoom') return null
  const came = studentLines(view, mission).filter((l) => l.state === 'came' || l.state === 'left').length
  return `This replaces the attendance from ${SOURCE[src]} (${came} came). Marks made by hand stay.`
}

/** "Done · everyone else did not come (5)": offered once someone is marked by hand and nothing has recorded the mission. */
export function closeOffer(view: View, mission: Pick<StMission, 'attendance_source'>): number | null {
  if (mission.attendance_source !== null) return null
  if (!view.rows.some((r) => r.by_hand)) return null
  return studentLines(view, { attendance_source: null, recorded: false }).filter((l) => !l.row).length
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
      return { ...view, rows: view.rows.filter((r) => r !== has), absent: [...view.absent, { id: memberId, name }] }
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
  }
  return {
    ...view,
    rows: has ? view.rows.map((r) => (r === has ? next : r)) : [...view.rows, next],
    absent: view.absent.filter((a) => a.id !== memberId),
  }
}
