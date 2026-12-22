import { describe, expect, it } from 'vitest'
import { DEFAULT_SUCCESS_SETTINGS, type ZoomVisit } from '@ipc/domain'
import { stAttendanceView } from '@ipc/contracts'
import { batch, live } from './fixture'
import {
  carriedLinks,
  handValues,
  mergeRows,
  prepareAttendance,
  previewRows,
  recount,
  relinks,
  rowAlias,
  viewOf,
  type RowTimes,
} from './attendance'
import { indiaClock, indiaDate, indiaDay, indiaSpan, movedOf, otherDayWords, sameIndiaDay } from './attendance-words'

/** Mission 9 of the fixture: live on Sat 19 Dec 2026, 11:00 am India, two hours. */
const M9 = new Date(live(9)).getTime()
const at = (min: number) => new Date(M9 + min * 60_000).toISOString()
const visit = (name: string, from: number, to: number, email: string | null = null): ZoomVisit => ({ name, email, joined_at: at(from), left_at: at(to) })
const row = (o: Partial<RowTimes>): RowTimes => ({ joined_at: null, left_at: null, minutes: 0, stayed_to_end: false, by_hand: false, ...o })

describe('India time in words', () => {
  it('says a day, a time and a span the way a person would', () => {
    expect(indiaDay(M9)).toBe('Sat 19 Dec')
    expect(indiaDate(M9)).toBe('19 Dec')
    expect(indiaClock(M9)).toBe('11 am')
    expect(indiaClock(M9 + 245 * 60_000)).toBe('3:05 pm')
    expect(indiaClock(M9 + 13 * 3_600_000)).toBe('12 am')
    expect(indiaSpan(M9 + 245 * 60_000, M9 + 370 * 60_000)).toBe('3:05–5:10 pm')
    expect(indiaSpan(M9 + 30 * 60_000, M9 + 130 * 60_000)).toBe('11:30 am–1:10 pm')
    // 11 pm India is still the same India day; 5:31 pm UTC the day before is not.
    expect(sameIndiaDay(M9, M9 + 12 * 3_600_000)).toBe(true)
    expect(sameIndiaDay(M9, M9 + 14 * 3_600_000)).toBe(false)
  })

  it('names both days when a file is another day’s, and both times when it is another time of the day', () => {
    const m = { number: 9, live_at: live(9) }
    expect(otherDayWords(M9 - 7 * 86_400_000, m)).toBe(
      'This file is from Sat 12 Dec. Mission 9 is on Sat 19 Dec. Pick that day’s file, or change the mission’s date.'.replace(/’/g, "'"),
    )
    expect(otherDayWords(M9 - 10 * 3_600_000, m)).toMatch(/^This file's class began at 1 am on Sat 19 Dec\. Mission 9 is at 11 am that day\./)
  })
})

describe('a Zoom read or file, made ready', () => {
  it('scores a class held at another time on its own time, and says so', () => {
    const d = batch()
    // Set for 11 am, held 3:05 to 5:10 pm.
    const visits = [visit('Priya Shah', 245, 370), visit('Sneha Kapoor', 246, 370), visit('Rohan Kumar Verma', 245, 300)]
    const p = prepareAttendance(d, d.missions[8]!, visits)
    expect(p.window?.moved).toBe(true)
    expect(p.rows.find((r) => r.member_id === 'priya')).toMatchObject({ minutes: 125, stayed_to_end: true })
    expect(p.rows.find((r) => r.member_id === 'rohan')).toMatchObject({ minutes: 55, stayed_to_end: false })
    expect(movedOf(d.missions[8]!, p.window)).toEqual({ note: 'The class ran 3:05–5:10 pm, not 11 am.', live_at: at(245) })
    // On time: nothing to say.
    const onTime = prepareAttendance(d, d.missions[8]!, [visit('Priya Shah', 2, 118), visit('Sneha Kapoor', 0, 120)])
    expect(onTime.window?.moved).toBeFalsy()
    expect(movedOf(d.missions[8]!, onTime.window)).toBeNull()
    expect(movedOf({ live_at: null }, p.window)).toBeNull()
  })

  it('remembers a link the admin makes, but never a device’s name', () => {
    const d = batch()
    const visits = [visit('Priya S', 0, 120, 'priya@mail.test'), visit('Galaxy S21', 0, 120), visit('Aunty Meera', 0, 120), visit('Studio guest', 0, 50), visit('iPhone', 0, 30)]
    const p = prepareAttendance(d, d.missions[8]!, visits, [], {
      'name:galaxy s21': 'rohan',
      'name:aunty meera': 'sneha',
      'name:studio guest': 'ignore',
      'name:iphone': 'ignore',
    })
    expect(p.rows.find((r) => r.zoom_name === 'Galaxy S21')).toMatchObject({ member_id: 'rohan', matched_by: 'manual' })
    expect(p.remember).toEqual({ aliases: [{ member_id: 'sneha', alias: 'aunty meera' }], ignores: ['studio guest'] })
  })

  it('keeps this mission’s links made by hand when Zoom is read again', () => {
    const d = batch()
    // Last time: "Galaxy S21" was linked to Rohan by hand (a device, so nobody remembered it), and "Vendor" was set aside for this mission.
    d.attendance.push(
      { id: 'x1', mission_id: 'm9', member_id: 'rohan', zoom_name: 'Galaxy S21', zoom_email: null, joined_at: at(0), left_at: at(120), minutes: 120, stayed_to_end: true, matched_by: 'manual', by_hand: false },
      { id: 'x2', mission_id: 'm9', member_id: null, zoom_name: 'Vendor', zoom_email: null, joined_at: at(0), left_at: at(10), minutes: 10, stayed_to_end: false, matched_by: 'ignored', by_hand: false },
      { id: 'x3', mission_id: 'm9', member_id: 'sneha', zoom_name: 'Sneha Kapoor + iPhone (2)', zoom_email: null, joined_at: at(0), left_at: at(120), minutes: 120, stayed_to_end: true, matched_by: 'name', by_hand: false },
    )
    expect([...carriedLinks(d, 'm9')].sort()).toEqual(
      [
        ['name:galaxy s21', 'rohan'],
        ['name:iphone#2', 'sneha'],
        ['name:sneha kapoor', 'sneha'],
        ['name:sneha kapoor iphone#2', 'sneha'],
        ['name:vendor', 'ignore'],
      ].sort(),
    )
    const visits = [visit('Galaxy S21', 0, 120), visit('Vendor', 0, 10), visit('Sneha Kapoor', 0, 60), visit('iPhone', 0, 120), visit('iPhone', 30, 120)]
    const again = prepareAttendance(d, d.missions[8]!, visits)
    expect(again.rows.find((r) => r.member_id === 'rohan')).toMatchObject({ zoom_name: 'Galaxy S21', matched_by: 'manual' })
    expect(again.rows.find((r) => r.zoom_name === 'Vendor')).toMatchObject({ member_id: null, matched_by: 'ignored' })
    // The second "iPhone" was hers: both names on her one row, the first "iPhone" still to link.
    expect(again.rows.find((r) => r.member_id === 'sneha')).toMatchObject({ zoom_name: 'iPhone (2) + Sneha Kapoor', minutes: 120 })
    expect(again.rows.find((r) => r.zoom_name === 'iPhone')).toMatchObject({ member_id: null, matched_by: null })
    // Kept, not remembered again: nothing new goes to next week from a re-read.
    expect(again.remember).toEqual({ aliases: [], ignores: [] })
    // The admin picking again wins over what was kept.
    const undone = prepareAttendance(d, d.missions[8]!, visits, [], { 'name:galaxy s21': null })
    expect(undone.rows.find((r) => r.zoom_name === 'Galaxy S21')).toMatchObject({ member_id: null, matched_by: null })
    // Another mission's links are not this one's.
    expect(carriedLinks(d, 'm8').size).toBe(0)
  })

  it('shows a student marked by hand with their mark in the preview', () => {
    const d = batch()
    d.attendance.push({ id: 'h1', mission_id: 'm9', member_id: 'priya', zoom_name: null, zoom_email: null, joined_at: null, left_at: null, minutes: 120, stayed_to_end: true, matched_by: 'manual', by_hand: true })
    const p = prepareAttendance(d, d.missions[8]!, [visit('Priya Shah', 0, 20), visit('Sneha Kapoor', 0, 120)])
    const rows = previewRows(d, p, 'm9')
    expect(rows.find((r) => r.member_id === 'priya')).toMatchObject({ by_hand: true, minutes: 120, stayed_to_end: true, member_name: 'Priya Shah' })
    expect(rows.find((r) => r.member_id === 'sneha')).toMatchObject({ by_hand: false, minutes: 120 })
  })
})

describe('marks by hand', () => {
  it('came = the whole class and stayed; left early = half of it; absent = nothing', () => {
    expect(handValues('present', 120)).toEqual({ minutes: 120, stayed_to_end: true })
    expect(handValues('left', 120)).toEqual({ minutes: 60, stayed_to_end: false })
    expect(handValues('left', 5)).toEqual({ minutes: 3, stayed_to_end: false })
    expect(handValues('left', 1)).toEqual({ minutes: 1, stayed_to_end: false })
    expect(handValues('absent', 120)).toEqual({ minutes: 0, stayed_to_end: false })
  })

  it('undoing a mark works the row out again from Zoom’s own times', () => {
    const w = { start: M9, end: M9 + 120 * 60_000 }
    expect(recount({ joined_at: at(2), left_at: at(119) }, w, DEFAULT_SUCCESS_SETTINGS.stayed)).toEqual({ minutes: 117, stayed_to_end: true })
    expect(recount({ joined_at: at(-10), left_at: at(40) }, w, DEFAULT_SUCCESS_SETTINGS.stayed)).toEqual({ minutes: 40, stayed_to_end: false })
    expect(recount({ joined_at: at(0), left_at: at(30) }, null, DEFAULT_SUCCESS_SETTINGS.stayed)).toEqual({ minutes: 30, stayed_to_end: false })
  })
})

describe('one student on two devices', () => {
  it('is one row: earliest join to latest leave, never more minutes than that span or the class', () => {
    const phone = row({ joined_at: at(0), left_at: at(50), minutes: 50 })
    const laptop = row({ joined_at: at(45), left_at: at(120), minutes: 75, stayed_to_end: true })
    // 50 + 75 = 125 minutes in a 120-minute span.
    expect(mergeRows(phone, laptop, 130)).toEqual({ joined_at: at(0), left_at: at(120), minutes: 120, stayed_to_end: true, by_hand: false })
    // Never more than the class itself.
    expect(mergeRows(phone, laptop, 100).minutes).toBe(100)
    // One after the other, with a gap: the sum, not the span.
    expect(mergeRows(row({ joined_at: at(0), left_at: at(30), minutes: 30 }), row({ joined_at: at(60), left_at: at(120), minutes: 60, stayed_to_end: true }), 120)).toMatchObject({ minutes: 90, stayed_to_end: true })
  })

  it('a mark made by hand wins, whichever row holds it', () => {
    const zoom = row({ joined_at: at(0), left_at: at(20), minutes: 20 })
    const came = row({ minutes: 120, stayed_to_end: true, by_hand: true })
    expect(mergeRows(came, zoom, 120)).toEqual({ joined_at: at(0), left_at: at(20), minutes: 120, stayed_to_end: true, by_hand: true })
    expect(mergeRows(zoom, came, 120)).toMatchObject({ minutes: 120, stayed_to_end: true, by_hand: true })
    const absent = row({ by_hand: true })
    expect(mergeRows(absent, row({ joined_at: at(0), left_at: at(120), minutes: 120, stayed_to_end: true }), 120)).toMatchObject({ minutes: 0, stayed_to_end: false, by_hand: true })
  })
})

describe('rows nobody could match, looked at again', () => {
  const members = [
    { id: 'priya', name: 'Priya Shah', phone_norm: '9876543210', email: 'priya@mail.test', zoom_aliases: ['priya s home'] },
    { id: 'neha', name: 'Neha Rao', phone_norm: '9000000007', email: null, zoom_aliases: [] },
  ]
  const rows = [
    { id: 'a', zoom_name: 'Someone 90000 00007', zoom_email: null, zoom_phone: '9000000007' },
    { id: 'b', zoom_name: 'P', zoom_email: 'PRIYA@mail.test', zoom_phone: null },
    { id: 'c', zoom_name: 'Neha Rao', zoom_email: null, zoom_phone: null },
    { id: 'd', zoom_name: 'Priya S Home', zoom_email: null, zoom_phone: null },
    { id: 'e', zoom_name: 'iPhone', zoom_email: null, zoom_phone: null },
    { id: 'f', zoom_name: 'IPC Host', zoom_email: null, zoom_phone: null },
  ]

  it('after the list changes: by phone, email, a remembered name and a name only one student has', () => {
    expect(relinks(rows, members, ['ipc host'], 'all').map((h) => [h.row.id, h.member_id, h.how])).toEqual([
      ['a', 'neha', 'phone'],
      ['b', 'priya', 'email'],
      ['c', 'neha', 'name'],
      ['d', 'priya', 'manual'],
    ])
  })

  it('after someone joins by themselves: only by phone or email -- a name they typed claims nothing', () => {
    expect(relinks(rows, members, [], 'contact').map((h) => [h.row.id, h.member_id, h.how])).toEqual([
      ['a', 'neha', 'phone'],
      ['b', 'priya', 'email'],
    ])
  })

  it('remembers a row by its email, else its first Zoom name', () => {
    expect(rowAlias({ zoom_name: 'Priya S (Priya Shah)', zoom_email: null })).toBe('priya s')
    expect(rowAlias({ zoom_name: 'Aunty Meera + iPhone (2)', zoom_email: null })).toBe('aunty meera')
    expect(rowAlias({ zoom_name: 'iPhone (2)', zoom_email: null })).toBe('iphone')
    expect(rowAlias({ zoom_name: 'Whoever', zoom_email: ' A@mail.test ' })).toBe('a@mail.test')
  })
})

describe('the attendance view', () => {
  it('lists every row, who has none, and the names set aside', () => {
    const d = batch()
    d.attendance.push({ id: 'h1', mission_id: 'm8', member_id: 'rohan', zoom_name: null, zoom_email: null, joined_at: null, left_at: null, minutes: 0, stayed_to_end: false, matched_by: 'manual', by_hand: true })
    const v = viewOf(d, d.missions[7]!)
    // The shape the dialog reads (the fixture's ids are short names, so only the shape is checked here).
    expect(Object.keys(stAttendanceView.shape).sort()).toEqual(Object.keys(v).sort())
    // To link first, then the students by name.
    expect(v.rows.map((r) => [r.member_name ?? r.zoom_name, r.by_hand, r.joined_at !== null])).toEqual([
      ['Galaxy S21', false, true],
      ['Rohan Kumar Verma', true, false],
      ['Sneha Kapoor', false, true],
    ])
    expect(v.absent).toEqual([{ id: 'priya', name: 'Priya Shah' }])
    expect(v.ignored).toEqual(['ipc host'])
    expect(v.mission.number).toBe(8)
  })

  it('lists every student for a mission with no attendance yet, and leaves a removed student out', () => {
    const d = batch()
    expect(viewOf(d, d.missions[8]!).absent.map((a) => a.id).sort()).toEqual(['priya', 'rohan', 'sneha'])
    d.members = d.members.map((m) => (m.id === 'sneha' ? { ...m, archived_at: '2026-12-10T00:00:00.000Z' } : m))
    const v = viewOf(d, d.missions[7]!)
    expect(v.rows.map((r) => r.member_id)).toEqual([null])
    expect(v.absent.map((a) => a.id).sort()).toEqual(['priya', 'rohan'])
  })
})
