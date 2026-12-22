import { describe, expect, it } from 'vitest'
import { DEFAULT_SUCCESS_SETTINGS } from './success'
import {
  attendanceRows,
  buyerFromPush,
  cleanName,
  dateOrderOf,
  deviceName,
  guessSheetMap,
  isPlaceholderName,
  matchPeople,
  mergeVisits,
  paidCell,
  parseZoomReport,
  pasteRoster,
  personKey,
  pickSession,
  pickZoomSession,
  placeholderName,
  rosterFromPaste,
  rosterFromSheet,
  rosterSentence,
  rowPersonKeys,
  sessionsIn,
  sheetPhone,
  shownZoomName,
  splitZoomName,
  visitsFromApi,
  zoomNameParts,
  zoomTime,
  type ZoomVisit,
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
  // "galaxy s21" was remembered before device names stopped being remembered; "aman studio" is a real link.
  { id: 'aman', name: 'Aman Gill', phone_norm: '9000000002', email: 'aman@mail.test', zoom_aliases: ['galaxy s21', 'aman studio'] },
]

/** A visit on 5 Dec 2026, India time: "11:00" to "13:00". */
const visit = (name: string, from: string, to: string, email: string | null = null): ZoomVisit => ({
  name,
  email,
  joined_at: new Date(`2026-12-05T${from}:00+05:30`).toISOString(),
  left_at: new Date(`2026-12-05T${to}:00+05:30`).toISOString(),
})
const LIVE = '2026-12-05T05:30:00.000Z' // 11:00 am India

describe('Zoom report times', () => {
  it('reads the report in the account’s time zone (India by default)', () => {
    expect(zoomTime('12/05/2026 11:02:13 AM')).toBe('2026-12-05T05:32:13.000Z')
    expect(zoomTime('12/05/2026 01:00 PM')).toBe('2026-12-05T07:30:00.000Z')
    expect(zoomTime('12/05/2026 12:10:00 AM')).toBe('2026-12-04T18:40:00.000Z')
    expect(zoomTime('2026-12-05 23:02:13', 0)).toBe('2026-12-05T23:02:13.000Z')
    expect(zoomTime('2026-12-05T05:32:13Z')).toBe('2026-12-05T05:32:13.000Z')
    expect(zoomTime('soon')).toBeNull()
  })

  it('reads day-first dates, a year first with slashes, a two-digit year and a month in words', () => {
    expect(zoomTime('22/12/2026 11:02:13 AM', 330, 'dmy')).toBe('2026-12-22T05:32:13.000Z')
    // Month first cannot read the 22nd month: the row is unreadable rather than wrong.
    expect(zoomTime('22/12/2026 11:02:13 AM')).toBeNull()
    expect(zoomTime('05/12/2026 11:02 AM', 330, 'dmy')).toBe('2026-12-05T05:32:00.000Z')
    expect(zoomTime('2026/12/22 11:02:13')).toBe('2026-12-22T05:32:13.000Z')
    expect(zoomTime('12/22/26 11:02 PM')).toBe('2026-12-22T17:32:00.000Z')
    expect(zoomTime('Dec 22, 2026 11:02:13 AM')).toBe('2026-12-22T05:32:13.000Z')
    expect(zoomTime('22 Dec 2026 23:02')).toBe('2026-12-22T17:32:00.000Z')
    expect(zoomTime('13/13/2026 11:00')).toBeNull()
  })

  it('decides the order once for a file: a part over 12, else the mission’s own day, else month first', () => {
    expect(dateOrderOf(['05/12/2026 11:00 AM', '22/12/2026 11:00 AM'])).toBe('dmy')
    expect(dateOrderOf(['12/05/2026 11:00 AM', '12/22/2026 11:00 AM'])).toBe('mdy')
    // Every date reads both ways: 5 December or 12 May? The mission is on 5 December.
    expect(dateOrderOf(['05/12/2026 11:00 AM'], '2026-12-05T05:30:00.000Z')).toBe('dmy')
    expect(dateOrderOf(['05/12/2026 11:00 AM'], '2026-05-12T05:30:00.000Z')).toBe('mdy')
    expect(dateOrderOf(['05/12/2026 11:00 AM'])).toBe('mdy')
    expect(dateOrderOf(['2026-12-05 11:00'])).toBe('mdy')
  })

  it('splits "Name (Original Name)", and the count of a second person under one name', () => {
    expect(splitZoomName('Priya S (Priya Shah)')).toEqual({ name: 'Priya S', alt: 'Priya Shah' })
    expect(splitZoomName('Sneha Kapoor')).toEqual({ name: 'Sneha Kapoor', alt: null })
    expect(zoomNameParts('iPhone (2)')).toEqual({ name: 'iPhone', alt: null, nth: 2 })
    expect(zoomNameParts('Priya S (2) (Priya Shah)')).toEqual({ name: 'Priya S', alt: 'Priya Shah', nth: 2 })
    expect(zoomNameParts('Priya S (Priya Shah)')).toEqual({ name: 'Priya S', alt: 'Priya Shah', nth: null })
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

  it('reads Zoom’s API rows the same way, leaving out the waiting room', () => {
    const v = visitsFromApi([
      { name: 'Priya S', user_email: 'Priya@Mail.test', join_time: '2026-12-05T05:32:13Z', leave_time: '2026-12-05T06:20:00Z', duration: 2867 },
      { name: 'No leave', join_time: '2026-12-05T05:30:00Z', duration: 600 },
      { name: '', join_time: '2026-12-05T05:30:00Z', leave_time: '2026-12-05T05:31:00Z' },
      { name: 'Waiting', join_time: '2026-12-05T05:00:00Z', leave_time: '2026-12-05T05:30:00Z', status: 'in_waiting_room' },
    ])
    expect(v).toEqual([
      { name: 'Priya S', email: 'priya@mail.test', joined_at: '2026-12-05T05:32:13.000Z', left_at: '2026-12-05T06:20:00.000Z' },
      { name: 'No leave', email: null, joined_at: '2026-12-05T05:30:00.000Z', left_at: '2026-12-05T05:40:00.000Z' },
    ])
  })

  it('reads a file from a Zoom account set to day first, and one only the mission’s day can settle', () => {
    const table = (rows: string[]) => ['Name (Original Name),User Email,Join Time,Leave Time,Duration (Minutes)', ...rows].join('\n')
    const dayFirst = parseZoomReport(table(['Asha,,22/12/2026 08:02:00 PM,22/12/2026 09:55:00 PM,113', 'Ravi,,22/12/2026 08:00:00 PM,22/12/2026 10:00:00 PM,120']))
    expect(dayFirst).toMatchObject({ skipped: 0, order: 'dmy', unique: false })
    expect(dayFirst.visits[0]!.joined_at).toBe('2026-12-22T14:32:00.000Z')
    // 05/12: read alone it is 12 May; the mission was live on 5 December, so it is 5 December.
    const csv = table(['Asha,,05/12/2026 08:02:00 PM,05/12/2026 09:55:00 PM,113'])
    expect(parseZoomReport(csv).visits[0]!.joined_at).toBe('2026-05-12T14:32:00.000Z')
    const settled = parseZoomReport(csv, 330, '2026-12-05T14:30:00.000Z')
    expect(settled.order).toBe('dmy')
    expect(settled.visits[0]!.joined_at).toBe('2026-12-05T14:32:00.000Z')
    expect(parseZoomReport(table(['Asha,,2026/12/22 20:02:00,2026/12/22 21:55:00,113'])).visits[0]!.joined_at).toBe('2026-12-22T14:32:00.000Z')
  })

  it('knows an export made with "Show unique users": no times, so nothing can be counted', () => {
    const unique = [
      'Meeting ID,Topic,Start Time,End Time,User Email,Duration (Minutes),Participants',
      '81234567890,Mission 9,12/22/2026 08:00:00 PM,12/22/2026 10:00:00 PM,host@ipc.test,120,2',
      '',
      'Name (Original Name),User Email,Total Duration (Minutes),Guest',
      'Asha,,113,Yes',
      'Ravi,,120,Yes',
    ].join('\n')
    expect(parseZoomReport(unique)).toMatchObject({ visits: [], unique: true })
    expect(parseZoomReport('nothing,here\n1,2')).toMatchObject({ visits: [], unique: false })
    expect(parseZoomReport(REPORT).unique).toBe(false)
  })

  it('does not count time in the waiting room', () => {
    const csv = [
      'Name (Original Name),User Email,Join Time,Leave Time,Duration (Minutes),Guest,In Waiting Room',
      'Asha,,12/22/2026 07:40:00 PM,12/22/2026 08:00:00 PM,20,Yes,Yes',
      'Asha,,12/22/2026 08:00:00 PM,12/22/2026 09:55:00 PM,115,Yes,No',
    ].join('\n')
    const r = parseZoomReport(csv)
    expect(r.visits).toHaveLength(1)
    expect(r.skipped).toBe(0)
    expect(r.visits[0]!.joined_at).toBe('2026-12-22T14:30:00.000Z')
  })
})

describe('which session is this live’s', () => {
  it('takes the one that began within 12 hours of the live, and says when the file is from another day', () => {
    const today = [visit('Asha', '11:02', '12:58'), visit('Ravi', '11:00', '13:00')]
    const picked = pickSession(today, LIVE, 120)
    expect(picked.ok && picked.session.visits).toHaveLength(2)
    const lastWeek = pickSession(today, '2026-12-12T05:30:00.000Z', 120)
    expect(lastWeek).toEqual({ ok: false, first: new Date('2026-12-05T11:00:00+05:30').getTime() })
    expect(pickSession([], LIVE, 120)).toEqual({ ok: false, first: null })
  })

  it('with several that day, takes the one over the planned time, else the longest', () => {
    const morningTest = [visit('Host', '07:00', '07:10'), visit('Asha', '07:01', '07:09')]
    const theClass = [visit('Asha', '11:02', '12:58'), visit('Ravi', '11:00', '13:00')]
    const evening = [visit('Host', '18:00', '18:40'), visit('Ravi', '18:01', '18:39')]
    expect(sessionsIn([...morningTest, ...theClass, ...evening])).toHaveLength(3)
    const onTime = pickSession([...morningTest, ...theClass, ...evening], LIVE, 120)
    expect(onTime.ok && onTime.session.visits.map((v) => v.name).sort()).toEqual(['Asha', 'Ravi'])
    expect(onTime.ok && onTime.others).toBe(2)
    // The class did not run at 11: of the two sessions that day, the longer is the class.
    const moved = pickSession([...morningTest, ...evening], LIVE, 120)
    expect(moved.ok && moved.session.first).toBe(new Date('2026-12-05T18:00:00+05:30').getTime())
  })

  it('keeps a break in one session, and takes everything for a mission with no time yet', () => {
    const withBreak = [visit('Asha', '11:00', '11:50'), visit('Asha', '12:20', '13:00')]
    expect(sessionsIn(withBreak)).toHaveLength(1)
    const all = pickSession([visit('Asha', '07:00', '07:10'), visit('Asha', '11:00', '13:00')], null, 120)
    expect(all.ok && all.session.visits).toHaveLength(2)
  })
})

describe('Zoom’s own sessions of one link (the link opened more than once that day)', () => {
  const group = (n: number, from: string, to: string, prefix = 'Student') => Array.from({ length: n }, (_, i) => visit(`${prefix} ${i + 1}`, from, to))
  const who = (picked: ReturnType<typeof pickZoomSession>) => (picked.ok ? [...new Set(picked.session.visits.map((v) => v.name))].sort() : null)
  const span = (picked: ReturnType<typeof pickZoomSession>) =>
    picked.ok ? [picked.session.first, picked.session.last].map((t) => new Date(t + 330 * 60_000).toISOString().slice(11, 16)).join('-') : null
  const names = (n: number, prefix = 'Student') => Array.from({ length: n }, (_, i) => `${prefix} ${i + 1}`).sort()

  it('a session that ended before the planned start is not the class, however close and whoever was in it', () => {
    // A doubts session 10:00-10:40 that seven of the fourteen came to, then the class 11:00-12:30.
    const doubts = group(7, '10:00', '10:40')
    const theClass = group(14, '11:00', '12:30')
    const picked = pickZoomSession([doubts, theClass], LIVE, 120)
    expect(span(picked)).toBe('11:00-12:30')
    expect(picked.ok && picked.session.visits).toHaveLength(14)
    expect(picked.ok && picked.others).toBe(1)
    // The same visits as one list (a Zoom file never holds two sessions) would be one session from 10:00.
    expect(sessionsIn([...doubts, ...theClass])).toHaveLength(1)
    // Even when nearly all of the class came to it: it was over before the class was due to begin.
    expect(span(pickZoomSession([group(12, '10:00', '10:40'), theClass], LIVE, 120))).toBe('11:00-12:30')
    // One that ran past the planned start with the same people is the class's first part.
    expect(span(pickZoomSession([group(12, '10:40', '11:10'), group(14, '11:15', '12:30')], LIVE, 120))).toBe('10:40-12:30')
    // Another batch's class on the same link, 9:00-10:30: its people are not this class's.
    const other = pickZoomSession([group(25, '09:00', '10:30', 'Other'), group(30, '11:00', '12:30')], LIVE, 120)
    expect(span(other)).toBe('11:00-12:30')
    expect(who(other)).toEqual(names(30))
  })

  it('nor is another batch’s class that follows on the same link, even when its room opens before this class’s planned end', () => {
    // This class 11:00-12:30, planned till 1 pm. The next batch's people are in from 12:55 for their 1 pm class.
    const picked = pickZoomSession([group(25, '11:00', '12:30'), group(30, '12:55', '14:30', 'Other')], LIVE, 120)
    expect(span(picked)).toBe('11:00-12:30')
    expect(who(picked)).toEqual(names(25))
    // Seen from the later class (1 pm), the earlier one ended before its start.
    const later = pickZoomSession([group(25, '11:00', '12:30'), group(30, '12:55', '14:30', 'Other')], '2026-12-05T07:30:00.000Z', 120)
    expect(who(later)).toEqual(names(30, 'Other'))
  })

  it('a class that began again inside its slot is one class, and so is a link opened again by someone who was in it', () => {
    // The host's connection drops at 11:40; 30 of the 40 are back from 11:45.
    const restarted = pickZoomSession([group(40, '11:00', '11:40'), group(30, '11:45', '13:00')], LIVE, 120)
    expect(span(restarted)).toBe('11:00-13:00')
    expect(who(restarted)).toEqual(names(40))
    expect(restarted.ok && restarted.others).toBe(0)
    // Whichever part Zoom lists first.
    expect(span(pickZoomSession([group(30, '11:45', '13:00'), group(40, '11:00', '11:40')], LIVE, 120))).toBe('11:00-13:00')
    // One student back in at 12:45, after the class ended at 12:30.
    const again = pickZoomSession([group(41, '11:00', '12:30'), [visit('Student 7', '12:45', '12:48')]], LIVE, 120)
    expect(again.ok && again.session.visits).toHaveLength(42)
    expect(who(again)).toEqual(names(41))
    // A stranger on the link after class is no part of it; nor is a session that begins after the planned end.
    expect(who(pickZoomSession([group(41, '11:00', '12:30'), [visit('Someone', '12:45', '12:48')]], LIVE, 120))).toEqual(names(41))
    expect(span(pickZoomSession([group(41, '11:00', '12:50'), group(41, '13:05', '13:30')], LIVE, 120))).toBe('11:00-12:50')
  })

  it('a class held at another time is the longest session, with what is the same class picked up again', () => {
    // Set for 11 am, held 3:05 to 5:10 pm with a restart at 4:00; a test call in the morning.
    const moved = pickZoomSession([group(2, '07:00', '07:10', 'Host'), group(6, '15:05', '16:00'), group(6, '16:04', '17:10')], LIVE, 120)
    expect(span(moved)).toBe('15:05-17:10')
    expect(moved.ok && moved.others).toBe(1)
    // A doubts session before it that half the class came to is not its first part: most of the class was not there.
    expect(span(pickZoomSession([group(7, '14:00', '14:40'), group(14, '15:00', '16:30')], LIVE, 120))).toBe('15:00-16:30')
    // Nor is another batch's class that follows it.
    expect(span(pickZoomSession([group(14, '15:00', '16:30'), group(20, '16:50', '18:20', 'Other')], LIVE, 120))).toBe('15:00-16:30')
    // No session that day, a session with no times, and a mission with no time yet.
    expect(pickZoomSession([group(3, '11:00', '13:00')], '2026-12-12T05:30:00.000Z', 120)).toEqual({ ok: false, first: new Date('2026-12-05T11:00:00+05:30').getTime() })
    expect(pickZoomSession([[], [{ name: 'A', email: null, joined_at: 'x', left_at: 'y' }]], LIVE, 120)).toEqual({ ok: false, first: null })
    const all = pickZoomSession([group(2, '07:00', '07:10'), group(2, '11:00', '13:00')], null, 120)
    expect(all.ok && all.session.visits).toHaveLength(4)
  })
})

describe('a device’s name is not a person’s', () => {
  it('knows a device, a model number and "Zoom user" from a name', () => {
    for (const device of ['iPhone', 'iPad', 'Galaxy S21', 'Redmi Note 9 Pro', 'vivo 1904', 'OPPO A54', 'realme narzo 50', 'OnePlus Nord', 'Samsung SM-A515F', 'Pixel 7', 'POCO X3 Pro', 'Zoom user', 'User', 'phone', 'CPH2239', 'android', ''])
      expect(deviceName(device), device).toBe(true)
    for (const person of ['Priya Shah', 'Priya’s iPhone', 'Om', 'IPC Host', 'Aman studio', 'priya@mail.test', 'रोहन वर्मा'])
      expect(deviceName(person), person).toBe(false)
  })

  it('never matches by a remembered device name, nor hides one as "not a student"', () => {
    const people = mergeVisits([visit('Galaxy S21', '11:00', '13:00'), visit('Aman Studio', '11:00', '13:00')])
    const m = matchPeople(people, members, [], ['galaxy s21'])
    expect(m.find((p) => p.name === 'Galaxy S21')).toMatchObject({ member_id: null, matched_by: null })
    expect(m.find((p) => p.name === 'Aman Studio')).toMatchObject({ member_id: 'aman', matched_by: 'manual' })
  })

  it('two people under one name at the same time are two people; a rejoin is still one', () => {
    const people = mergeVisits([
      visit('iPhone', '11:00', '13:00'),
      visit('iPhone', '11:05', '11:55'),
      // Left at 11:55, back at 11:54:30 on the phone's clock: the same second person.
      { ...visit('iPhone', '11:54', '13:00'), joined_at: '2026-12-05T06:24:30.000Z' },
    ])
    expect(people.map((p) => [shownZoomName(p), p.key, p.visits.length])).toEqual([
      ['iPhone', 'name:iphone', 1],
      ['iPhone (2)', 'name:iphone#2', 2],
    ])
    // The stored name leads back to the same person, so a link made by hand survives a re-read.
    expect(personKey('iPhone (2)', null)).toBe('name:iphone#2')
    expect(personKey('Priya S (Priya Shah)', null)).toBe('name:priya shah')
    expect(personKey('Whoever', 'A@Mail.Test')).toBe('a@mail.test')
    const one = mergeVisits([visit('Sneha Kapoor', '11:00', '11:40'), visit('Sneha Kapoor', '11:45', '13:00')])
    expect(one).toHaveLength(1)
    // Both rows of a student on two devices under her own name still count once.
    const rows = attendanceRows(matchPeople(mergeVisits([visit('Sneha Kapoor', '11:00', '13:00'), visit('Sneha Kapoor', '11:30', '12:30')]), members), { live_at: LIVE, duration_min: 120 }, DEFAULT_SUCCESS_SETTINGS.stayed)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ member_id: 'sneha', minutes: 120 })
  })
})

describe('matching Zoom people to students', () => {
  const people = mergeVisits(parseZoomReport(REPORT).visits)

  it('goes phone, then email, then a hand-made link, then a unique name', () => {
    const m = matchPeople(people, members, [{ email: 'priya@mail.test', phone: '+91 98765 43210' }])
    const by = (id: string) => m.find((p) => p.member_id === id)
    expect(by('priya')?.matched_by).toBe('phone') // the registrant's phone
    expect(by('rohan')?.matched_by).toBe('phone') // typed into the Zoom name
    expect(by('sneha')?.matched_by).toBe('name')
    // "Galaxy S21" was linked to Aman last week: a device's name is nobody's, so it waits to be linked.
    expect(by('aman')).toBeUndefined()
    expect(m.filter((p) => !p.member_id).map((p) => p.name)).toEqual(['Galaxy S21', 'IPC Host'])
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
    expect(rows.find((r) => r.zoom_name === 'IPC Host')).toMatchObject({ member_id: null, stayed_to_end: true, matched_by: null })
  })

  it('counts a student on two devices once, and keeps both names on the row', () => {
    const two = matchPeople(
      [
        { key: 'a', name: 'Priya phone', alt_name: null, email: null, phone: '9876543210', visits: [{ joined_at: '2026-12-05T05:30:00Z', left_at: '2026-12-05T06:30:00Z' }] },
        { key: 'b', name: 'Priya laptop', alt_name: null, email: null, phone: '9876543210', visits: [{ joined_at: '2026-12-05T06:00:00Z', left_at: '2026-12-05T07:30:00Z' }] },
      ],
      members,
    )
    const rows = attendanceRows(two, { live_at: '2026-12-05T05:30:00Z', duration_min: 120 }, DEFAULT_SUCCESS_SETTINGS.stayed)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ member_id: 'priya', minutes: 120, stayed_to_end: true, zoom_name: 'Priya phone + Priya laptop' })
    // Each name is kept as it would be on a row of its own, so one can be taken off again.
    expect(rows[0]!.parts).toEqual([
      { zoom_name: 'Priya phone', zoom_email: null, zoom_phone: '9876543210', joined_at: '2026-12-05T05:30:00.000Z', left_at: '2026-12-05T06:30:00.000Z', minutes: 60, stayed_to_end: false },
      { zoom_name: 'Priya laptop', zoom_email: null, zoom_phone: '9876543210', joined_at: '2026-12-05T06:00:00.000Z', left_at: '2026-12-05T07:30:00.000Z', minutes: 90, stayed_to_end: false },
    ])
    // A row of one name carries none.
    expect(attendanceRows(two.slice(0, 1), { live_at: '2026-12-05T05:30:00Z', duration_min: 120 }, DEFAULT_SUCCESS_SETTINGS.stayed)[0]!.parts).toBeUndefined()
    expect(rowPersonKeys('Priya phone + Priya laptop', null)).toEqual(expect.arrayContaining(['name:priya phone', 'name:priya laptop']))
    expect(rowPersonKeys('Priya Shah + iPhone (2)', 'P@mail.test')).toEqual(expect.arrayContaining(['p@mail.test', 'name:priya shah', 'name:iphone#2']))
  })

  it('knows a stored row of one name by the key a fresh read gives that person, and by no other', () => {
    // With an email it is the email alone: the name "iPhone" may be someone else's in the same class.
    expect(rowPersonKeys('iPhone', 'Asha@Mail.test')).toEqual(['asha@mail.test'])
    expect(rowPersonKeys('iPhone', 'Asha@Mail.test')).toEqual([personKey('iPhone', 'asha@mail.test')])
    expect(rowPersonKeys('iPhone (2)', null)).toEqual(['name:iphone#2'])
    expect(rowPersonKeys('Priya S (Priya Shah)', ' ')).toEqual(['name:priya shah'])
    // A mark made by hand for someone Zoom never saw stands for no Zoom person at all.
    expect(rowPersonKeys(null, null)).toEqual([])
    expect(rowPersonKeys(' ', '')).toEqual([])
  })
})

describe('the student list sheet', () => {
  const SHEET = 'Timestamp,Full name,Email address,WhatsApp number,Payment status\n' +
    '1/12,Priya Shah,PRIYA@mail.test,+91 98765 43210,Paid\n' +
    '1/12,Rohan Verma,rohan@mail.test,98111-22233,Pending\n' +
    '2/12,No Phone,np@mail.test,,Paid\n' +
    '3/12,Priya S,priya@mail.test,9876543210,₹ 15,000\n'

  it('guesses which column is which from the header', () => {
    expect(guessSheetMap(parseCsv(SHEET)[0]!)).toEqual({ name: 1, phone: 3, email: 2, paid: 4 })
  })

  it('keeps rows with a mobile, once per number, reading the paid column, and counts the rows it could not read', () => {
    const rows = parseCsv(SHEET)
    const r = rosterFromSheet(rows, guessSheetMap(rows[0]!))
    expect(r.students).toEqual([
      { name: 'Priya S', phone: '9876543210', email: 'priya@mail.test', paid: true },
      { name: 'Rohan Verma', phone: '9811122233', email: 'rohan@mail.test', paid: false },
    ])
    expect(r.skipped).toBe(1)
    // No paid column: everyone on the list has paid.
    expect(rosterFromSheet(rows, { name: 1, phone: 3, email: -1, paid: -1 }).students.every((x) => x.paid && x.email === null)).toBe(true)
  })

  it('a number on two rows is paid when either row says so, and a nameless row gets "Student 3210"', () => {
    const rows = [
      ['Name', 'Phone', 'Status'],
      ['Asha Rao', '9000000003', 'Paid'],
      ['', '9000000003', 'Failed'],
      ['', '9000003210', 'failed'],
      ['', '', ''],
    ]
    expect(rosterFromSheet(rows, { name: 0, phone: 1, email: -1, paid: 2 })).toEqual({
      students: [
        { name: 'Asha Rao', phone: '9000000003', email: null, paid: true },
        { name: 'Student 3210', phone: '9000003210', email: null, paid: false },
      ],
      skipped: 0,
    })
  })

  it('reads paid only from words known to mean yes', () => {
    for (const yes of ['Paid', 'yes', 'Y', 'TRUE', '1', '✓', '✅', 'Success', 'successful', 'Captured', 'completed', 'Complete', 'done', 'Paid.', '5000', '₹ 15,000', 'Rs. 999', '4999.00', '15,000/-'])
      expect(paidCell(yes), yes).toBe(true)
    for (const no of ['', 'no', 'Pending', 'refunded', '0', '-', 'Payment failed', 'Not paid', 'Due', 'N/A', 'Refund', 'Refund initiated', 'declined', 'Initiated', 'Partial', 'expired', 'abandoned', 'Cancelled by user', 'unpaid', '₹ 0', 'maybe'])
      expect(paidCell(no), no).toBe(false)
    expect(paidCell(undefined)).toBe(false)
  })

  it('reads a mobile the way a sheet writes one, and never invents one', () => {
    const read: Record<string, string | null> = {
      '+91 98765 43210': '9876543210',
      '98765-43210': '9876543210',
      '09876543210': '9876543210',
      '9876543210.0': '9876543210',
      '919876543210.00': '9876543210',
      '98,765,43,210': '9876543210',
      '9876543210 / 9123456780': '9876543210',
      '9876543210, 9123456780': '9876543210',
      '9876543210 9123456780': '9876543210',
      'Call 98765 43210 (evening)': '9876543210',
      '9.876543210E+09': '9876543210',
      // Digits lost, a typo, another country, nothing: left out, never guessed.
      '9.87654E+09': null,
      '98765432101': null,
      '+971 50 123 4567': null,
      '12345': null,
      '': null,
    }
    for (const [cell, want] of Object.entries(read)) expect(sheetPhone(cell), cell).toBe(want)
    expect(sheetPhone(9876543210)).toBe('9876543210')
    expect(sheetPhone(null)).toBeNull()
  })

  it('takes a pasted list with or without a header, and counts the lines without a number', () => {
    expect(rosterFromPaste('Priya Shah, 9876543210, priya@mail.test\nRohan\t98111 22233')).toEqual([
      { name: 'Priya Shah', phone: '9876543210', email: 'priya@mail.test', paid: true },
      { name: 'Rohan', phone: '9811122233', email: null, paid: true },
    ])
    expect(rosterFromPaste('Name,Phone\nAsha,9000000003')).toEqual([{ name: 'Asha', phone: '9000000003', email: null, paid: true }])
    expect(pasteRoster('Name,Phone\nAsha,9000000003\nNo number,\n\nRavi,12345')).toMatchObject({ skipped: 2 })
    expect(pasteRoster('   ')).toEqual({ students: [], skipped: 0 })
  })

  it('says what a sync did in one sentence, and only what happened', () => {
    expect(rosterSentence({ total: 84, added: 5, skipped: 3, removed: 1, unpaid_kept: 1 })).toBe(
      '84 students · 5 new · 3 rows skipped (no mobile number) · 1 removed here, left out · 1 marked not paid here, left as is',
    )
    expect(rosterSentence({ total: 1, added: 0, skipped: 1 })).toBe('1 student · no one new · 1 row skipped (no mobile number)')
    expect(rosterSentence({ total: 1200, added: 1200 })).toBe('1,200 students · 1,200 new')
  })
})

describe('a buyer pushed by TagMango / Pabbly', () => {
  it('reads the fields at the top or inside data, whatever case they are written in', () => {
    expect(buyerFromPush({ name: 'Asha Rao', phone: '+91 90000 00003', email: 'Asha@Mail.test' })).toEqual({
      ok: true,
      student: { name: 'Asha Rao', phone: '9000000003', email: 'asha@mail.test', paid: true },
    })
    expect(buyerFromPush({ data: { 'Full Name': 'Asha Rao', mobileNumber: 919000000003, Email: 'not-an-email' } })).toEqual({
      ok: true,
      student: { name: 'Asha Rao', phone: '9000000003', email: null, paid: true },
    })
    expect(buyerFromPush([{ first_name: 'Asha', last_name: 'Rao', whatsapp: '9000000003' }])).toMatchObject({ ok: true, student: { name: 'Asha Rao' } })
    expect(buyerFromPush({ customer_name: 'Ravi', contact: '9000000004' })).toMatchObject({ ok: true, student: { name: 'Ravi', phone: '9000000004' } })
    expect(buyerFromPush({ phone_number: '9000000005' })).toMatchObject({ ok: true, student: { name: 'Student 0005' } })
  })

  it('knows the name it gave for want of one, and takes no person’s name for it', () => {
    // Every way a student arrives without a name: a sheet row, a pasted line, a push.
    const pushed = buyerFromPush({ phone: '9000000005' })
    const made = [
      rosterFromSheet([['Phone'], ['9000003210']], { name: -1, phone: 0, email: -1, paid: -1 }).students[0]?.name,
      rosterFromPaste('9000000042')[0]?.name,
      pushed.ok ? pushed.student.name : null,
      placeholderName('9812345678'),
    ]
    expect(made).toEqual(['Student 3210', 'Student 0042', 'Student 0005', 'Student 5678'])
    expect(made.every(isPlaceholderName)).toBe(true)
    // What a sheet row without a name was given before 0344, and either of them in any capitals.
    for (const old of ['Student', 'STUDENT', 'student 3210']) expect(isPlaceholderName(old), old).toBe(true)
    for (const real of ['Priya Nair', 'Student Kumar', 'Student 321', 'Student 32100', 'Student  3210', ' Student', 'A Student', 'Students', '', null, undefined]) {
      expect(isPlaceholderName(real), String(real)).toBe(false)
    }
  })

  it('no status means paid; a status that is not a yes adds the student without turning paid on', () => {
    const paid = (body: Record<string, unknown>) => {
      const r = buyerFromPush({ phone: '9000000003', ...body })
      return r.ok ? r.student.paid : null
    }
    expect(paid({})).toBe(true)
    expect(paid({ status: 'success' })).toBe(true)
    expect(paid({ payment_status: 'Captured' })).toBe(true)
    expect(paid({ order_status: 'failed' })).toBe(false)
    expect(paid({ transaction_status: 'refunded' })).toBe(false)
    expect(paid({ Status: 'pending' })).toBe(false)
  })

  it('reads how the payment went from the payment’s own field, not from the envelope around it', () => {
    const paid = (body: Record<string, unknown>) => {
      const r = buyerFromPush(body)
      return r.ok ? r.student.paid : null
    }
    const buyer = { name: 'A B', phone: '9876543210' }
    // "status: success" on the outside says the call worked, not that the payment did.
    expect(paid({ status: 'success', data: { ...buyer, payment_status: 'failed' } })).toBe(false)
    expect(paid({ status: 200, data: { ...buyer, payment_status: 'failed' } })).toBe(false)
    expect(paid({ status: 'ok', data: { ...buyer, payment_status: 'captured' } })).toBe(true)
    // Every one of the payment's own fields that is sent must be a yes.
    expect(paid({ ...buyer, payment_status: 'success', transaction_status: 'captured' })).toBe(true)
    expect(paid({ ...buyer, payment_status: 'success', transaction_status: 'failed' })).toBe(false)
    expect(paid({ ...buyer, payment_status: 'processing', order_status: 'completed' })).toBe(false)
    // A bare number above 1 is a code, never an amount paid: it says nothing either way.
    expect(paid({ status: 200, data: buyer })).toBe(true)
    expect(paid({ ...buyer, status: 0 })).toBe(false)
    expect(paid({ ...buyer, status: 1 })).toBe(true)
  })

  it('does not take an order’s stage for the payment’s result', () => {
    const paid = (body: Record<string, unknown>) => {
      const r = buyerFromPush({ name: 'A B', phone: '9876543210', ...body })
      return r.ok ? r.student.paid : null
    }
    // Paid, and the order is somewhere on its way: paid.
    expect(paid({ payment_status: 'paid', order_status: 'confirmed' })).toBe(true)
    expect(paid({ payment_status: 'success', order_status: 'active' })).toBe(true)
    expect(paid({ payment_status: 'captured', order_status: 'processing' })).toBe(true)
    expect(paid({ transaction_status: 'success', order_status: 'placed' })).toBe(true)
    expect(paid({ status: 'paid', order_status: 'new' })).toBe(true)
    // The order's stage counts against the buyer only when it is a known no.
    for (const no of ['cancelled', 'Canceled', 'refunded', 'partially_refunded', 'pending', 'failed', 'payment-failed', 'on hold', 'Awaiting payment', 'not paid', 'unpaid']) {
      expect(paid({ payment_status: 'success', order_status: no }), no).toBe(false)
    }
    expect(paid({ status: 'success', data: { order_status: 'cancelled' } })).toBe(false)
    // "Not shipped" is about the parcel.
    expect(paid({ payment_status: 'paid', order_status: 'not shipped' })).toBe(true)
    // With nothing else sent, the order's stage is all there is: only a yes is a yes.
    expect(paid({ order_status: 'completed' })).toBe(true)
    expect(paid({ order_status: 'paid' })).toBe(true)
    expect(paid({ order_status: 'confirmed' })).toBe(false)
    expect(paid({ order_status: 'failed' })).toBe(false)
    // The payment's own "no" is never covered by an order that went through.
    expect(paid({ payment_status: 'failed', order_status: 'completed' })).toBe(false)
  })

  it('says so when no field holds a mobile, and cleans a name', () => {
    expect(buyerFromPush({ name: 'Asha', email: 'a@mail.test' })).toEqual({ ok: false, reason: 'no_phone' })
    expect(buyerFromPush({ name: 'Asha', phone: '+1 415 555 0100' })).toEqual({ ok: false, reason: 'no_phone' })
    expect(buyerFromPush(null)).toEqual({ ok: false, reason: 'empty' })
    expect(buyerFromPush('hello')).toEqual({ ok: false, reason: 'empty' })
    expect(buyerFromPush({ nested: { phone: '9000000003' } })).toEqual({ ok: false, reason: 'empty' })
    expect(cleanName('  Asha\u0000\u200b   Rao\n')).toBe('Asha Rao')
    expect(cleanName('x'.repeat(300))).toHaveLength(120)
    const long = buyerFromPush({ name: `A\u0007sha ${'x'.repeat(200)}`, phone: '9000000003' })
    expect(long.ok && long.student.name.length).toBe(120)
    expect(long.ok && long.student.name.startsWith('A sha')).toBe(true)
  })
})
