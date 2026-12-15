import { describe, expect, it } from 'vitest'
import { DEFAULT_SUCCESS_SETTINGS } from './success'
import {
  attendanceRows,
  guessSheetMap,
  matchPeople,
  mergeVisits,
  paidCell,
  parseZoomReport,
  rosterFromPaste,
  rosterFromSheet,
  splitZoomName,
  visitsFromApi,
  zoomTime,
} from './success-import'
import { parseCsv } from './csv'

/** Zoom → Reports → Usage → Participants, as exported: a meeting summary, a blank line, then the table. */
const REPORT = [
  'Meeting ID,Topic,Start Time,End Time,User Email,Duration (Minutes),Participants',
  '"812 3456 7890","Mission 7: one flash","12/05/2026 10:58:01 AM","12/05/2026 01:00:12 PM",host@ipc.test,122,5',
  '',
  'Name (Original Name),User Email,Join Time,Leave Time,Duration (Minutes),Guest,Recording Consent',
  'IPC Host,host@ipc.test,12/05/2026 10:58:01 AM,12/05/2026 01:00:12 PM,122,No,Y',
  'Priya S (Priya Shah),priya@mail.test,12/05/2026 11:02:13 AM,12/05/2026 11:50:00 AM,48,Yes,Y',
  'Priya S (Priya Shah),priya@mail.test,12/05/2026 11:52:00 AM,12/05/2026 12:58:40 PM,67,Yes,Y',
  '"Rohan 98111 22233",,12/05/2026 11:00:00 AM,12/05/2026 12:20:00 PM,80,Yes,Y',
  'Galaxy S21,,12/05/2026 11:10:00 AM,12/05/2026 12:59:00 PM,109,Yes,Y',
  'Sneha Kapoor,,12/05/2026 11:01:00 AM,12/05/2026 12:57:00 PM,116,Yes,Y',
  '',
].join('\r\n')

const members = [
  { id: 'priya', name: 'Priya Shah', phone_norm: '9876543210', email: null },
  { id: 'rohan', name: 'Rohan Verma', phone_norm: '9811122233', email: 'rohan@mail.test' },
  { id: 'sneha', name: 'Sneha Kapoor', phone_norm: '9000000001', email: null },
  { id: 'aman', name: 'Aman Gill', phone_norm: '9000000002', email: 'aman@mail.test', zoom_aliases: ['galaxy s21'] },
]

describe('Zoom report times', () => {
  it('reads the report in the account’s time zone (India by default)', () => {
    expect(zoomTime('12/05/2026 11:02:13 AM')).toBe('2026-12-05T05:32:13.000Z')
    expect(zoomTime('12/05/2026 01:00 PM')).toBe('2026-12-05T07:30:00.000Z')
    expect(zoomTime('12/05/2026 12:10:00 AM')).toBe('2026-12-04T18:40:00.000Z')
    expect(zoomTime('2026-12-05 23:02:13', 0)).toBe('2026-12-05T23:02:13.000Z')
    expect(zoomTime('2026-12-05T05:32:13Z')).toBe('2026-12-05T05:32:13.000Z')
    expect(zoomTime('soon')).toBeNull()
  })

  it('splits "Name (Original Name)"', () => {
    expect(splitZoomName('Priya S (Priya Shah)')).toEqual({ name: 'Priya S', alt: 'Priya Shah' })
    expect(splitZoomName('Sneha Kapoor')).toEqual({ name: 'Sneha Kapoor', alt: null })
  })
})

describe('the participants report', () => {
  const { visits, skipped } = parseZoomReport(REPORT)

  it('skips the meeting summary and reads every row', () => {
    expect(visits).toHaveLength(6)
    expect(skipped).toBe(0)
    expect(visits[1]).toMatchObject({ name: 'Priya S (Priya Shah)', email: 'priya@mail.test', joined_at: '2026-12-05T05:32:13.000Z' })
  })

  it('merges a rejoin into one person, and finds a number typed into a Zoom name', () => {
    const people = mergeVisits(visits)
    expect(people).toHaveLength(5)
    const priya = people.find((p) => p.email === 'priya@mail.test')!
    expect(priya.visits).toHaveLength(2)
    expect(priya.alt_name).toBe('Priya Shah')
    expect(people.find((p) => p.name.startsWith('Rohan'))!.phone).toBe('9811122233')
  })

  it('reads Zoom’s API rows the same way', () => {
    const v = visitsFromApi([
      { name: 'Priya S', user_email: 'Priya@Mail.test', join_time: '2026-12-05T05:32:13Z', leave_time: '2026-12-05T06:20:00Z', duration: 2867 },
      { name: 'No leave', join_time: '2026-12-05T05:30:00Z', duration: 600 },
      { name: '', join_time: '2026-12-05T05:30:00Z', leave_time: '2026-12-05T05:31:00Z' },
    ])
    expect(v).toEqual([
      { name: 'Priya S', email: 'priya@mail.test', joined_at: '2026-12-05T05:32:13.000Z', left_at: '2026-12-05T06:20:00.000Z' },
      { name: 'No leave', email: null, joined_at: '2026-12-05T05:30:00.000Z', left_at: '2026-12-05T05:40:00.000Z' },
    ])
  })
})

describe('matching Zoom people to students', () => {
  const people = mergeVisits(parseZoomReport(REPORT).visits)

  it('goes phone, then email, then a hand-made link, then a unique name', () => {
    const m = matchPeople(people, members, [{ email: 'priya@mail.test', phone: '+91 98765 43210' }])
    const by = (id: string) => m.find((p) => p.member_id === id)
    expect(by('priya')?.matched_by).toBe('phone') // the registrant's phone
    expect(by('rohan')?.matched_by).toBe('phone') // typed into the Zoom name
    expect(by('aman')?.matched_by).toBe('manual') // "Galaxy S21" was linked last week
    expect(by('sneha')?.matched_by).toBe('name')
    expect(m.filter((p) => !p.member_id).map((p) => p.name)).toEqual(['IPC Host'])
  })

  it('falls back to email, and never matches a name two students share', () => {
    const twins = [...members, { id: 'sneha2', name: 'sneha  kapoor', phone_norm: null, email: null }]
    const m = matchPeople(people, twins)
    expect(m.find((p) => p.email === 'priya@mail.test')).toMatchObject({ member_id: 'priya', matched_by: 'name' })
    expect(m.find((p) => p.name === 'Sneha Kapoor')?.member_id).toBeNull()
    const byEmail = matchPeople([{ key: 'r', name: 'R', alt_name: null, email: 'rohan@mail.test', phone: null, visits: [] }], members)
    expect(byEmail[0]).toMatchObject({ member_id: 'rohan', matched_by: 'email' })
  })

  it('stores one row per student and per unmatched person, with minutes and stayed till the end', () => {
    const m = matchPeople(people, members, [{ email: 'priya@mail.test', phone: '9876543210' }])
    const rows = attendanceRows(m, { live_at: '2026-12-05T05:30:00.000Z', duration_min: 120 }, DEFAULT_SUCCESS_SETTINGS.stayed)
    const row = (id: string) => rows.find((r) => r.member_id === id)!
    expect(rows).toHaveLength(5)
    // 11:02-11:50 and 11:52-12:58:40, in a session that ran 11:00-1:00:12.
    expect(row('priya')).toMatchObject({ minutes: 114, stayed_to_end: true, joined_at: '2026-12-05T05:32:13.000Z', zoom_name: 'Priya S (Priya Shah)' })
    expect(row('rohan')).toMatchObject({ minutes: 80, stayed_to_end: false })
    expect(row('sneha').stayed_to_end).toBe(true)
    expect(rows.find((r) => !r.member_id)).toMatchObject({ zoom_name: 'IPC Host', stayed_to_end: true, matched_by: null })
  })

  it('counts a student on two devices once', () => {
    const two = matchPeople(
      [
        { key: 'a', name: 'Priya phone', alt_name: null, email: null, phone: '9876543210', visits: [{ joined_at: '2026-12-05T05:30:00Z', left_at: '2026-12-05T06:30:00Z' }] },
        { key: 'b', name: 'Priya laptop', alt_name: null, email: null, phone: '9876543210', visits: [{ joined_at: '2026-12-05T06:00:00Z', left_at: '2026-12-05T07:30:00Z' }] },
      ],
      members,
    )
    const rows = attendanceRows(two, { live_at: '2026-12-05T05:30:00Z', duration_min: 120 }, DEFAULT_SUCCESS_SETTINGS.stayed)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ member_id: 'priya', minutes: 120, stayed_to_end: true })
  })
})

describe('the paid list sheet', () => {
  const SHEET = 'Timestamp,Full name,Email address,WhatsApp number,Payment status\n' +
    '1/12,Priya Shah,PRIYA@mail.test,+91 98765 43210,Paid\n' +
    '1/12,Rohan Verma,rohan@mail.test,98111-22233,Pending\n' +
    '2/12,No Phone,np@mail.test,,Paid\n' +
    '3/12,Priya S,priya@mail.test,9876543210,₹ 15,000\n'

  it('guesses which column is which from the header', () => {
    expect(guessSheetMap(parseCsv(SHEET)[0]!)).toEqual({ name: 1, phone: 3, email: 2, paid: 4 })
  })

  it('keeps rows with a mobile, once per number, reading the paid column', () => {
    const rows = parseCsv(SHEET)
    const r = rosterFromSheet(rows, guessSheetMap(rows[0]!))
    expect(r).toEqual([
      { name: 'Priya S', phone: '9876543210', email: 'priya@mail.test', paid: true },
      { name: 'Rohan Verma', phone: '9811122233', email: 'rohan@mail.test', paid: false },
    ])
    // No paid column: everyone on the list has paid.
    expect(rosterFromSheet(rows, { name: 1, phone: 3, email: -1, paid: -1 }).every((x) => x.paid && x.email === null)).toBe(true)
  })

  it('reads yes and no the way people type them', () => {
    for (const yes of ['Paid', 'yes', 'TRUE', '✓', '5000', '₹ 15,000', 'Rs. 999']) expect(paidCell(yes)).toBe(true)
    for (const no of ['', 'no', 'Pending', 'refunded', '0', '-']) expect(paidCell(no)).toBe(false)
  })

  it('takes a pasted list with or without a header', () => {
    expect(rosterFromPaste('Priya Shah, 9876543210, priya@mail.test\nRohan\t98111 22233')).toEqual([
      { name: 'Priya Shah', phone: '9876543210', email: 'priya@mail.test', paid: true },
      { name: 'Rohan', phone: '9811122233', email: null, paid: true },
    ])
    expect(rosterFromPaste('Name,Phone\nAsha,9000000003')).toEqual([{ name: 'Asha', phone: '9000000003', email: null, paid: true }])
  })
})
