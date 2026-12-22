import { describe, expect, it } from 'vitest'
import { testId } from './fixtures'
import {
  canUploadEarly,
  closeOffer,
  ignoredItems,
  isUnsaved,
  likeliest,
  linkedWords,
  markOf,
  moveAsk,
  plainName,
  previewWords,
  readAsk,
  replaceWords,
  savedWords,
  studentLines,
  summaryWords,
  unmatchedRows,
  withMark,
  withoutPart,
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
  parts: [],
  ...over,
})
/** A student with no row; `after` = they joined the batch after this class. */
const away = (n: number, name: string, after = false) => ({ id: testId(n), name, joined_after: after })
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
    away(5, 'Priya Shah'),
    away(6, 'Rahul Verma'),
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

  it('never says "did not come" of a student who joined after the class', () => {
    const late: View = { ...view, absent: [...view.absent, away(7, 'Asha Rao', true)] }
    const asha = (m: typeof recorded | typeof open) => studentLines(late, m).find((l) => l.name === 'Asha Rao')
    expect(asha(recorded)).toMatchObject({ state: 'after', sentence: 'Joined after this class', row: null })
    expect(asha(open)).toMatchObject({ state: 'after', sentence: 'Joined after this class' })
    // Nothing to light: no mark has been made for them.
    expect(markOf(asha(recorded)!)).toBeNull()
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
    const both = studentLines({ ...view, rows: view.rows.filter((r) => r.member_name !== 'Priya Nair'), absent: [...view.absent, away(1, 'Priya Nair')] }, recorded)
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
  const byHand = { attendance_source: 'manual' as const, recorded: true }

  it('asks before a Zoom read replaces what came from Zoom', () => {
    expect(replaceWords(view, recorded)).toBe('This replaces the attendance from the Zoom file (3 came). Marks made by hand stay.')
    expect(replaceWords(view, { attendance_source: 'zoom', recorded: true })).toBe('This replaces the attendance from Zoom (3 came). Marks made by hand stay.')
    expect(replaceWords(view, open)).toBeNull()
    expect(readAsk(view, recorded, 'file')).toMatchObject({ title: 'Save this Zoom file?', confirmLabel: 'Replace it' })
    expect(readAsk(view, { attendance_source: 'zoom', recorded: true }, 'zoom')).toMatchObject({ title: 'Get it from Zoom again?', confirmLabel: 'Replace it' })
    expect(readAsk(view, open, 'zoom')).toBeNull()
  })

  it('says before a read on a class finished by hand that the hand marks stay, whatever Zoom says', () => {
    // "Done · everyone else did not come" left three students with a hand mark.
    const closed: View = {
      ...view,
      rows: [...view.rows, of(5, 'Priya Shah', { minutes: 0, stayed_to_end: false, by_hand: true }), of(6, 'Rahul Verma', { minutes: 0, stayed_to_end: false, by_hand: true })],
      absent: [],
    }
    expect(replaceWords(closed, byHand)).toBe('This class was finished by hand: 3 students keep the mark you gave them, whatever Zoom says. Press Undo on a student to use Zoom’s.')
    expect(replaceWords(view, byHand)).toBe('This class was finished by hand: 1 student keeps the mark you gave them, whatever Zoom says. Press Undo on a student to use Zoom’s.')
    // Nothing is replaced, so neither button says so.
    expect(readAsk(closed, byHand, 'file')).toMatchObject({ title: 'Save this Zoom file?', confirmLabel: 'Save it' })
    expect(readAsk(closed, byHand, 'zoom')).toMatchObject({ title: 'Get it from Zoom?', confirmLabel: 'Get it' })
    // Every hand mark undone: there is nothing left to warn about.
    expect(replaceWords({ ...view, rows: view.rows.filter((r) => !r.by_hand) }, byHand)).toBeNull()
  })

  it('counts a read as it is stored: a hand mark that stands is not "came"', () => {
    // Zoom saw all four; two of them hold a hand mark of "did not come", which the save leaves alone.
    const read = [
      of(1, 'Priya Nair'),
      of(2, 'Arjun Mehta', { minutes: 60, stayed_to_end: false }),
      of(3, 'Chitra Rao', { minutes: 0, stayed_to_end: false, by_hand: true }),
      of(4, 'Deepa Menon', { minutes: 0, stayed_to_end: false, by_hand: true }),
      row('Guest'),
    ]
    expect(savedWords(read)).toBe('Saved: 2 students came. 2 marks made by hand stayed as they were.')
    expect(previewWords({ rows: read, skipped: 1, session_minutes: 120 })).toBe('4 students matched · 2 keep your mark by hand · 1 name to link after you save · 1 row skipped · the class ran 2 h')
    // A hand mark of "came" counts as came, and still says it was kept.
    expect(savedWords([of(1, 'Priya Nair'), of(3, 'Chitra Rao', { by_hand: true })])).toBe('Saved: 2 students came. 1 mark made by hand stayed as it was.')
    expect(savedWords([of(1, 'Priya Nair')])).toBe('Saved: 1 student came.')
  })

  it('counts a saved file by the class as it is stored: a student marked by hand whom Zoom never saw is in it', () => {
    // The file held Priya and Arjun, both with a hand mark that stays.
    const file = [of(1, 'Priya Nair', { by_hand: true }), of(2, 'Arjun Mehta', { by_hand: true })]
    // The class also holds Imran, marked "came" by hand: he was in no row of the file.
    const stored = [...file, of(5, 'Imran Sheikh', { key: 'hand:5', zoom_name: '', joined_at: null, left_at: null, by_hand: true })]
    expect(savedWords(file, stored)).toBe('Saved: 3 students came. 3 marks made by hand stayed as they were.')
    // The class could not be read after the save: the file's own rows are all there is to count.
    expect(savedWords(file, null)).toBe('Saved: 2 students came. 2 marks made by hand stayed as they were.')
    expect(previewWords({ rows: [of(1, 'Priya Nair')], skipped: 0, session_minutes: null })).toBe('1 student matched')
  })

  it('offers "everyone else did not come" once someone is marked by hand and nothing has recorded the mission', () => {
    expect(closeOffer(view, open)).toBe(2)
    expect(closeOffer(view, recorded)).toBeNull()
    expect(closeOffer({ ...view, rows: view.rows.filter((r) => !r.by_hand) }, open)).toBeNull()
  })

  it('leaves students who joined after the class out of "everyone else"', () => {
    const late: View = { ...view, absent: [...view.absent, away(7, 'Asha Rao', true)] }
    expect(closeOffer(late, open)).toBe(2)
    // Only late joiners are left: everyone who could have come is marked.
    expect(closeOffer({ ...late, absent: [away(7, 'Asha Rao', true)] }, open)).toBe(0)
  })

  it('shows a mark at once: came, left early, absent, and clear', () => {
    const blank: View = { rows: [], absent: [away(5, 'Priya Shah')], ignored: [] }
    const came = withMark(blank, testId(5), 'Priya Shah', 'present', 120)
    expect(came.absent).toEqual([])
    expect(came.rows[0]).toMatchObject({ member_id: testId(5), minutes: 120, stayed_to_end: true, by_hand: true, matched_by: 'manual', joined_at: null })
    expect(withMark(blank, testId(5), 'Priya Shah', 'left', 115).rows[0]).toMatchObject({ minutes: 58, stayed_to_end: false })
    expect(withMark(blank, testId(5), 'Priya Shah', 'absent', 120).rows[0]).toMatchObject({ minutes: 0, stayed_to_end: false })
    // Clearing a row Zoom never saw takes it away; one with Zoom's times stays and stops being "by hand".
    expect(withMark(came, testId(5), 'Priya Shah', 'clear', 120)).toMatchObject({ rows: [], absent: [away(5, 'Priya Shah')] })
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

describe('a class held at another time that day', () => {
  const live = new Date('2026-12-22T23:30:00+05:30').toISOString()
  const ist = (t: string) => new Date(`2026-12-22T${t}:00+05:30`).getTime()

  it('lets the Zoom file in before the planned time, within the 12 hours the server takes', () => {
    expect(canUploadEarly({ live_at: live }, ist('17:10'))).toBe(true)
    expect(canUploadEarly({ live_at: live }, ist('11:30'))).toBe(true)
    // More than 12 hours ahead no file of this class can exist yet.
    expect(canUploadEarly({ live_at: live }, ist('11:29'))).toBe(false)
    // Once it has started the usual buttons are there.
    expect(canUploadEarly({ live_at: live }, ist('23:30'))).toBe(false)
    expect(canUploadEarly({ live_at: null }, ist('17:10'))).toBe(false)
  })

  it('asks before the mission is moved to when the class ran', () => {
    const moved = { note: 'The class ran 3:05–5:10 pm, not 8 pm.', live_at: new Date('2026-12-20T15:05:00+05:30').toISOString() }
    expect(moveAsk(9, moved)).toEqual({ title: 'Move Mission 9 to 3:05 pm?', description: 'The class ran 3:05–5:10 pm, not 8 pm.', confirmLabel: 'Move it', cancelLabel: 'No, leave it' })
  })
})

describe('a row joined from two devices', () => {
  const part = (name: string, from: string, to: string, minutes: number) => ({
    name,
    email: null,
    joined_at: new Date(`2026-12-20T${from}:00+05:30`).toISOString(),
    left_at: new Date(`2026-12-20T${to}:00+05:30`).toISOString(),
    minutes,
  })
  const joined: View = {
    rows: [
      of(1, 'Asha Rao', { zoom_name: 'Asha Rao + iPhone', matched_by: 'manual', parts: [part('Asha Rao', '20:01', '21:58', 117), part('iPhone', '20:10', '20:40', 30)] }),
      of(2, 'Binod Kumar'),
    ],
    absent: [away(3, 'Chitra Nair')],
    ignored: [],
  }

  it('shows each name that is not the student’s own, to be taken off alone', () => {
    const asha = studentLines(joined, recorded).find((l) => l.name === 'Asha Rao')!
    // No "Change" for the whole row: that would move her own attendance too.
    expect(asha.as).toBeNull()
    expect(asha.parts).toEqual([{ index: 1, name: 'iPhone', detail: '8:10 pm–8:40 pm · 30 min' }])
  })

  it('shows nothing extra on a row of one', () => {
    const lines = studentLines(view, recorded)
    expect(lines.every((l) => l.parts.length === 0)).toBe(true)
    expect(lines.find((l) => l.name === 'Zoya Khan')!.as).toBe('Zoya’s iPhone')
  })

  it('takes one name off at once: to the student it was given to', () => {
    const next = withoutPart(joined, 'r1', 1, { id: testId(3), name: 'Chitra Nair' })
    expect(next.rows.find((r) => r.key === 'r1')).toMatchObject({ member_id: testId(1), zoom_name: 'Asha Rao', parts: [] })
    expect(next.rows.find((r) => r.member_id === testId(3))).toMatchObject({ zoom_name: 'iPhone', minutes: 30, matched_by: 'manual', parts: [] })
    expect(next.absent).toEqual([])
    const lines = studentLines(next, recorded)
    expect(lines.find((l) => l.name === 'Asha Rao')).toMatchObject({ state: 'came', as: null, parts: [] })
    expect(lines.find((l) => l.name === 'Chitra Nair')).toMatchObject({ state: 'left', as: 'iPhone' })
  })

  it('takes one name off at once: back under "Who is this?"', () => {
    const next = withoutPart(joined, 'r1', 1, null)
    expect(unmatchedRows(next.rows).map((r) => r.zoom_name)).toEqual(['iPhone'])
    // Until the class is read again the name has no row of its own on the server: it is shown, with nothing to press.
    expect(unmatchedRows(next.rows).map(isUnsaved)).toEqual([true])
    expect(next.rows.filter((r) => r.key === 'r1' || r.member_id === testId(2)).map(isUnsaved)).toEqual([false, false])
    // Given to a student who was not in: their new line waits the same way.
    expect(isUnsaved(withoutPart(joined, 'r1', 1, { id: testId(3), name: 'Chitra Nair' }).rows.find((r) => r.member_id === testId(3))!)).toBe(true)
    // A mark made by hand is sent by the student, not by the row: its made-up key holds nothing back.
    expect(isUnsaved({ key: `hand:${testId(3)}` })).toBe(false)
    expect(next.absent).toEqual(joined.absent)
    // Given to a student who is in already, the server joins it into their row: nothing new is drawn meanwhile.
    expect(withoutPart(joined, 'r1', 1, { id: testId(2), name: 'Binod Kumar' }).rows).toHaveLength(2)
    // A place the row does not have changes nothing.
    expect(withoutPart(joined, 'r1', 5, null)).toBe(joined)
  })
})
