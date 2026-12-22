import { describe, expect, it } from 'vitest'
import { testId } from './fixtures'
import {
  closeOffer,
  ignoredItems,
  likeliest,
  linkedWords,
  markOf,
  plainName,
  replaceWords,
  studentLines,
  summaryWords,
  unmatchedRows,
  withMark,
  type Row,
  type View,
} from './attendance'

const row = (key: string, over: Partial<Row> = {}): Row => ({
  key,
  member_id: null,
  member_name: null,
  zoom_name: key,
  zoom_email: null,
  joined_at: '2026-12-20T14:32:00.000Z',
  left_at: '2026-12-20T16:24:00.000Z',
  minutes: 112,
  stayed_to_end: true,
  matched_by: null,
  by_hand: false,
  ...over,
})
const of = (n: number, name: string, over: Partial<Row> = {}) => row(`r${n}`, { member_id: testId(n), member_name: name, zoom_name: name, matched_by: 'name', ...over })

const view: View = {
  rows: [
    of(1, 'Priya Nair'),
    of(2, 'Arjun Mehta', { minutes: 48, stayed_to_end: false }),
    of(3, 'Zoya Khan', { zoom_name: 'Zoya’s iPhone', matched_by: 'manual' }),
    of(4, 'Meera Iyer', { zoom_name: '', joined_at: null, left_at: null, minutes: 0, stayed_to_end: false, matched_by: 'manual', by_hand: true }),
    row('Priya S'),
    row('Host Studio', { matched_by: 'ignored' }),
  ],
  absent: [
    { id: testId(5), name: 'Priya Shah' },
    { id: testId(6), name: 'Rahul Verma' },
  ],
  ignored: ['host studio', 'guest speaker'],
}
const recorded = { attendance_source: 'csv' as const, recorded: true }
const open = { attendance_source: null, recorded: false }

describe('every student in one line', () => {
  it('says what the mission holds for each, by name', () => {
    expect(studentLines(view, recorded).map((l) => `${l.name}: ${l.sentence}${l.as ? ` as ${l.as}` : ''}${l.byHand ? ' (by hand)' : ''}`)).toEqual([
      'Arjun Mehta: Left early · 48 min',
      'Meera Iyer: Did not come (by hand)',
      'Priya Nair: Came 1 h 52 min · stayed',
      'Priya Shah: Did not come',
      'Rahul Verma: Did not come',
      'Zoya Khan: Came 1 h 52 min · stayed as Zoya’s iPhone',
    ])
  })

  it('holds nothing against a student before the attendance is in', () => {
    const lines = studentLines(view, open)
    expect(lines.find((l) => l.name === 'Rahul Verma')).toMatchObject({ state: 'none', sentence: 'Not counted yet' })
    // A mark made by hand counts for that student all the same.
    expect(lines.find((l) => l.name === 'Meera Iyer')).toMatchObject({ state: 'absent', sentence: 'Did not come' })
  })

  it('sums the mission up', () => {
    expect(summaryWords(view, recorded)).toBe('3 of 6 came · 2 stayed till the end · from the Zoom file')
    expect(summaryWords(view, open)).toBe('3 of 6 came · 2 stayed till the end · marked by hand so far')
    expect(summaryWords({ rows: [], absent: view.absent, ignored: [] }, open)).toBe('No attendance yet')
    expect(summaryWords({ rows: [], absent: view.absent, ignored: [] }, { attendance_source: 'manual', recorded: true })).toBe('Nobody came · 2 students in the batch')
  })
})

describe('Zoom names nobody could match', () => {
  it('lists the ones to link and the ones set aside', () => {
    expect(unmatchedRows(view.rows).map((r) => r.zoom_name)).toEqual(['Priya S'])
    expect(ignoredItems(view).map((x) => `${x.name}|${x.row ? 'here' : 'batch'}|${x.remembered ?? '-'}`)).toEqual(['Host Studio|here|host studio', 'guest speaker|batch|guest speaker'])
  })

  it('offers the likeliest student, preferring one who is not in yet', () => {
    const lines = studentLines(view, recorded)
    expect(likeliest('Priya S', lines)).toEqual({ id: testId(5), name: 'Priya Shah' })
    expect(likeliest('rahul verma (Redmi Note 9)', lines)).toEqual({ id: testId(6), name: 'Rahul Verma' })
    // Two students fit "Priya" equally well once neither is in: nobody is offered.
    const both = studentLines({ ...view, rows: view.rows.filter((r) => r.member_name !== 'Priya Nair'), absent: [...view.absent, { id: testId(1), name: 'Priya Nair' }] }, recorded)
    expect(likeliest('Priya', both)).toBeNull()
    expect(likeliest('iPhone', lines)).toBeNull()
    expect(likeliest('', lines)).toBeNull()
  })

  it('compares names without case, accents or a device in brackets', () => {
    expect(plainName('  Zoë  KHAN (iPhone 13) ')).toBe('zoe khan')
  })

  it('counts links from the most there were', () => {
    expect(linkedWords(8, 8)).toBe('8 names to link')
    expect(linkedWords(8, 3)).toBe('5 of 8 linked')
    expect(linkedWords(0, 1)).toBe('1 name to link')
  })
})

describe('marks by hand', () => {
  it('asks before a Zoom read replaces what came from Zoom, and only then', () => {
    expect(replaceWords(view, recorded)).toBe('This replaces the attendance from the Zoom file (3 came). Marks made by hand stay.')
    expect(replaceWords(view, { attendance_source: 'zoom', recorded: true })).toBe('This replaces the attendance from Zoom (3 came). Marks made by hand stay.')
    expect(replaceWords(view, open)).toBeNull()
    expect(replaceWords(view, { attendance_source: 'manual', recorded: true })).toBeNull()
  })

  it('offers "everyone else did not come" once someone is marked by hand and nothing has recorded the mission', () => {
    expect(closeOffer(view, open)).toBe(2)
    expect(closeOffer(view, recorded)).toBeNull()
    expect(closeOffer({ ...view, rows: view.rows.filter((r) => !r.by_hand) }, open)).toBeNull()
  })

  it('shows a mark at once: came, left early, absent, and clear', () => {
    const blank: View = { rows: [], absent: [{ id: testId(5), name: 'Priya Shah' }], ignored: [] }
    const came = withMark(blank, testId(5), 'Priya Shah', 'present', 120)
    expect(came.absent).toEqual([])
    expect(came.rows[0]).toMatchObject({ member_id: testId(5), minutes: 120, stayed_to_end: true, by_hand: true, matched_by: 'manual', joined_at: null })
    expect(withMark(blank, testId(5), 'Priya Shah', 'left', 115).rows[0]).toMatchObject({ minutes: 58, stayed_to_end: false })
    expect(withMark(blank, testId(5), 'Priya Shah', 'absent', 120).rows[0]).toMatchObject({ minutes: 0, stayed_to_end: false })
    // Clearing a row Zoom never saw takes it away; one with Zoom's times stays and stops being "by hand".
    expect(withMark(came, testId(5), 'Priya Shah', 'clear', 120)).toMatchObject({ rows: [], absent: [{ id: testId(5), name: 'Priya Shah' }] })
    const zoomRow = withMark(view, testId(1), 'Priya Nair', 'absent', 120)
    expect(zoomRow.rows.find((r) => r.member_id === testId(1))).toMatchObject({ minutes: 0, by_hand: true, joined_at: '2026-12-20T14:32:00.000Z' })
    expect(withMark(zoomRow, testId(1), 'Priya Nair', 'clear', 120).rows.find((r) => r.member_id === testId(1))).toMatchObject({ by_hand: false })
  })

  it('lights the choice a student stands on', () => {
    const lines = studentLines(view, recorded)
    const by = (name: string) => markOf(lines.find((l) => l.name === name)!)
    expect([by('Priya Nair'), by('Arjun Mehta'), by('Meera Iyer'), by('Rahul Verma')]).toEqual(['present', 'left', 'absent', null])
  })
})
