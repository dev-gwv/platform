import { afterEach, describe, expect, it, beforeEach } from 'vitest'
import { resolveAccess } from '@ipc/permissions'
import { stLeaders, stSignInResponse, stStudentState } from '@ipc/contracts'
import app from '../../index'
import { studentStateOf, type AttendanceDbRow } from './shared'
import { overviewOf } from './overview'
import { leaderInputs, leadersOf } from './leaders'
import { batch, certificateOf, course, live, NOW, sendAll, submissionRow } from './fixture'
import { prepareAttendance, fetchSheetRows, sheetCsvUrl, SheetError } from './sync'
import { sessionPath, zoomClient, zoomConfigured } from './zoom'
import { addressKey } from '../../middleware/security'
import {
  countsAsUnknown,
  isNewClient,
  joinCode,
  joinName,
  oldWords,
  recentMisses,
  recordJoin,
  recordMiss,
  releaseJoin,
  reserveJoin,
  resetSignInLimits,
  SIGN_IN_CAPS,
  signInLimits,
} from './routes-student'

const MIN = 60_000
const HOUR = 60 * MIN
/** Mission 9's live: Sat 19 Dec 2026, 11 am India time, two hours. */
const T9 = new Date(live(9)).getTime()
const row = (mission: string, member: string | null, extra: Partial<AttendanceDbRow> = {}): AttendanceDbRow => ({
  id: `${mission}-${member ?? 'unlinked'}`,
  mission_id: mission,
  member_id: member,
  zoom_name: member ?? 'Redmi Note 9',
  zoom_email: null,
  joined_at: null,
  left_at: null,
  minutes: 120,
  stayed_to_end: true,
  matched_by: member ? 'manual' : null,
  by_hand: !!member,
  ...extra,
})

describe('what a student sees', () => {
  it('is their own progress, rank and missions, and no one else’s details', () => {
    const s = stStudentState.parse(studentStateOf(batch(), 'priya', NOW))
    expect(s.me).toEqual({
      name: 'Priya Shah',
      first_name: 'Priya',
      initials: 'PS',
      phone_masked: '•••••• 3210',
    })
    expect(s.progress).toMatchObject({
      attended: 6,
      stayed: 5,
      past: 8,
      rank: 2,
      of: 3,
      possible: 3200,
      points: 2300,
      success_pct: 71,
    })
    expect(s.missions.map((m) => m.state).slice(0, 9)).toEqual([
      'done',
      'done',
      'left',
      'done',
      'done',
      'done',
      'missed',
      'missed',
      'next',
    ])
    // The join link only for a live still to come; a recording once there is one.
    expect(s.missions[0]!.join_url).toBeNull()
    expect(s.missions[8]!.join_url).toBe('https://zoom.us/j/81234567890')
    expect(s.missions[0]!.attendance).toMatchObject({
      minutes: 118,
      stayed: true,
      // The room emptied when the second-last person left (0344), not when the last device did.
      session_minutes: 118,
    })
    const text = JSON.stringify(s)
    for (const leak of [
      '9811122233',
      'rohan@mail.test',
      'Sneha',
      'Rohan',
      '9876543210',
      'priya@mail.test',
    ])
      expect(text).not.toContain(leak)
    expect(studentStateOf(batch(), 'stranger', NOW)).toBeNull()
  })

  it('leaders show a first name, a last initial and numbers -- never a phone or an email', () => {
    const d = batch()
    const l = stLeaders.parse(leadersOf(leaderInputs(d, 'priya', NOW), 'batch', 'Batch 7', ['x']))
    expect(l.rows.map((r) => [r.rank, r.name, r.points, r.attended, r.you])).toEqual([
      [1, 'Sneha K.', 3200, 8, false],
      [2, 'Priya S.', 2300, 6, true],
      [3, 'Rohan V.', 300, 1, false],
    ])
    const text = JSON.stringify(l)
    for (const m of d.members) {
      expect(text).not.toContain(m.phone_norm!)
      expect(text).not.toContain(m.email!)
    }
    expect(Object.keys(l.rows[0]!).sort()).toEqual([
      'attended',
      'initials',
      'name',
      'past',
      'points',
      'rank',
      'you',
    ])
  })

  it('all time adds up one person across batches by their number', () => {
    const d = batch()
    const older = batch()
    older.members = older.members.map((m) => ({ ...m, id: `old-${m.id}` }))
    older.attendance = older.attendance.map((a) => ({
      ...a,
      member_id: a.member_id ? `old-${a.member_id}` : null,
    }))
    const all = leadersOf(
      [
        ...leaderInputs(d, 'priya', NOW),
        ...leaderInputs(older, null, NOW).map((i) => ({ ...i, you: i.key === '9876543210' })),
      ],
      'all',
      'Batch 7',
      [],
    )
    expect(all.rows).toHaveLength(3)
    expect(all.rows.find((r) => r.you)).toMatchObject({ points: 4600, attended: 12 })
  })
})

describe('nothing is held against anyone before the data is in', () => {
  const states = (d: ReturnType<typeof batch>, who: string, now: number) => studentStateOf(d, who, now)!.missions.map((m) => m.state)

  it('a live that is on reads "live", keeps its Join link, and counts for nothing yet', () => {
    const before = studentStateOf(batch(), 'priya', NOW)!
    const during = studentStateOf(batch(), 'priya', T9 + 30 * MIN)!
    expect(during.missions[8]).toMatchObject({ number: 9, state: 'live', join_url: 'https://zoom.us/j/81234567890', points: 0, possible: 0, attendance: null })
    expect(during.missions[9]!.state).toBe('next')
    // Not a point, not a percent, not a place has moved because a class began.
    expect(during.progress).toEqual(before.progress)
    // "Live" runs until half an hour after the planned end, by the clock, whatever has been saved.
    expect(states(batch(), 'priya', T9 + 149 * MIN)[8]).toBe('live')
    expect(states(batch(), 'priya', T9 - MIN)[8]).toBe('next')
  })

  it('after it, "attendance is being counted" until the class is recorded -- never "missed"', () => {
    const d = batch()
    const after = studentStateOf(d, 'priya', T9 + 150 * MIN)!
    expect(after.missions[8]).toMatchObject({ state: 'pending', join_url: null, possible: 0 })
    expect(after.progress).toMatchObject({ past: 8, possible: 3200 })
    // Days later and still not recorded: still not missed.
    expect(states(d, 'priya', T9 + 5 * 24 * HOUR)[8]).toBe('pending')
    // Recorded (Zoom, a file, or "everyone else did not come"): now it counts.
    d.missions[8] = { ...d.missions[8]!, recorded: true, attendance_source: 'zoom' }
    const counted = studentStateOf(d, 'priya', T9 + 150 * MIN)!
    expect(counted.missions[8]!.state).toBe('missed')
    expect(counted.progress).toMatchObject({ past: 9, possible: 3600 })
  })

  it('a recorded class that still has Zoom names to link holds off "missed" for two days', () => {
    const d = batch()
    d.missions[8] = { ...d.missions[8]!, recorded: true, attendance_source: 'zoom' }
    d.attendance.push(row('m9', null, { joined_at: live(9), left_at: new Date(T9 + 2 * HOUR).toISOString() }))
    d.attendance.push(row('m9', 'sneha', { joined_at: live(9), left_at: new Date(T9 + 2 * HOUR).toISOString(), by_hand: false, matched_by: 'phone' }))
    const end = T9 + 2 * HOUR
    expect(states(d, 'priya', end + 47 * HOUR)[8]).toBe('pending')
    expect(states(d, 'priya', end + 48 * HOUR)[8]).toBe('missed')
    // Someone Zoom did match is counted at once: their own row always counts.
    expect(states(d, 'sneha', end + HOUR)[8]).toBe('done')
    // "Not a student" is not a name to link.
    d.attendance[d.attendance.length - 2] = { ...d.attendance[d.attendance.length - 2]!, matched_by: 'ignored' }
    expect(states(d, 'priya', end + HOUR)[8]).toBe('missed')
  })

  it('one mark by hand counts for that student only, and records nothing for the class', () => {
    const d = batch()
    d.attendance.push(row('m9', 'priya'))
    const priya = studentStateOf(d, 'priya', T9 + 150 * MIN)!
    expect(priya.missions[8]).toMatchObject({ state: 'done', points: 400, attendance: null })
    expect(states(d, 'sneha', T9 + 150 * MIN)[8]).toBe('pending')
    // Marked absent by hand is a row too: it counts, as missed.
    d.attendance[d.attendance.length - 1] = row('m9', 'priya', { minutes: 0, stayed_to_end: false })
    expect(states(d, 'priya', T9 + 150 * MIN)[8]).toBe('missed')
    // While the class is on by the clock the Join link stays, even for someone already marked.
    expect(studentStateOf(d, 'priya', T9 + 30 * MIN)!.missions[8]).toMatchObject({ state: 'missed', join_url: 'https://zoom.us/j/81234567890' })
  })

  it('a live that ran before someone joined is "before" for them, and they are not at risk on day one', () => {
    const d = batch()
    d.members.push({ ...d.members[0]!, id: 'neha', name: 'Neha Rao', phone_norm: '9123456780', email: null, source: 'self', paid: false, created_at: '2026-12-14T06:00:00.000Z' })
    const s = studentStateOf(d, 'neha', NOW)!
    expect(s.missions.map((m) => m.state).slice(0, 9)).toEqual([...Array<string>(8).fill('before'), 'next'])
    expect(s.progress).toMatchObject({ past: 0, possible: 0, points: 0, success_pct: 0, of: 4 })
    expect(overviewOf(d, NOW, false).at_risk.map((r) => r.name)).not.toContain('Neha Rao')
  })

  it('a mission with no link of its own uses the batch’s weekly one', () => {
    const d = batch()
    d.batch = { ...d.batch, join_url: 'https://zoom.us/j/999999999' }
    d.missions[9] = { ...d.missions[9]!, join_url: null }
    const s = studentStateOf(d, 'priya', NOW)!
    expect(s.missions[8]!.join_url).toBe('https://zoom.us/j/81234567890')
    expect(s.missions[9]!.join_url).toBe('https://zoom.us/j/999999999')
  })

  it('tells the phone the rule, the way to its coach and how long photos are kept', () => {
    const d = course()
    d.settings = { ...d.settings, help_whatsapp: '9811100000', help_email: 'help@studio.test', keep_files_days: 14 }
    const s = studentStateOf(d, 'priya', NOW)!
    expect(s.help).toEqual({ whatsapp: '9811100000', email: 'help@studio.test' })
    expect(s.keep_files_days).toBe(14)
    expect(s.graduation).toMatchObject({ total: 3, done: 0, needed: 3, left: 3, pct: 0, rule: 'To graduate, send every mission.', blocked: null, certificate: null, name_fix_left: false })
    // The old 80% line is still sent for a phone that has not updated, and nothing else reads it.
    expect(s.progress.certificate_pct).toBe(80)
  })

  it('answers a phone that has not updated in the words it knows', () => {
    const state = stStudentState.parse(studentStateOf(batch(), 'priya', T9 + 30 * MIN))
    expect(state.missions.map((m) => m.state).slice(6, 10)).toEqual(['missed', 'missed', 'live', 'next'])
    const old = oldWords(state)
    // On now reads as the next one and keeps its Join link.
    expect(old.missions.map((m) => m.state).slice(6, 10)).toEqual(['missed', 'missed', 'next', 'next'])
    expect(old.missions[8]!.join_url).toBe('https://zoom.us/j/81234567890')
    const late = stStudentState.parse(studentStateOf(batch(), 'priya', T9 + 150 * MIN))
    expect(oldWords(late).missions[8]!.state).toBe('later')
    const d = batch()
    d.members[0] = { ...d.members[0]!, created_at: '2026-12-14T06:00:00.000Z' }
    d.attendance = d.attendance.filter((a) => a.member_id !== 'priya')
    const joiner = oldWords(stStudentState.parse(studentStateOf(d, 'priya', NOW)))
    expect(joiner.missions.map((m) => m.state).slice(0, 9)).toEqual([...Array<string>(8).fill('later'), 'next'])
    // Everything else is as it was.
    expect({ ...old, missions: [] }).toEqual({ ...state, missions: [] })
    expect([isNewClient('2', undefined), isNewClient(undefined, '2'), isNewClient('', '2'), isNewClient('3', undefined)]).toEqual([true, true, true, true])
    expect([isNewClient(undefined, undefined), isNewClient('1', undefined), isNewClient('new', undefined), isNewClient('', '')]).toEqual([false, false, false, false])
  })
})

describe('the admin overview', () => {
  it('says which mission the batch is on, and keeps the last live’s numbers until the next one is counted', () => {
    const o = overviewOf(batch(), T9 + 10 * MIN, false)
    expect([o.mission_now, o.mission_last]).toEqual([9, 12])
    // Ten minutes into mission 9: not "0 came", and nobody new is at risk.
    expect(o.last_live).toEqual({ number: 8, came: 1, stayed: 1, pct: 33 })
    expect(o.missions[8]).toMatchObject({ past: true, recorded: false, came: null, till_end: null })
    expect(o.at_risk.map((r) => r.reason)).toEqual(['Missed missions 7 and 8', 'Missed missions 7 and 8'])
    expect(o.average_success).toBe(overviewOf(batch(), NOW, false).average_success)
    // Before the first live: the first mission, and no last live at all.
    const early = overviewOf(batch(), new Date(live(1)).getTime() - HOUR, false)
    expect([early.mission_now, early.mission_last, early.last_live]).toEqual([1, 12, null])
    // A batch that starts at mission 8 is on mission 8, not "week 1".
    const d = batch()
    d.missions = d.missions.slice(7)
    d.batch = { ...d.batch, mission_count: 5 }
    expect([overviewOf(d, NOW, false).mission_now, overviewOf(d, NOW, false).mission_last]).toEqual([8, 12])
  })

  it('leaves a removed student, their rows and their sends out of every count', () => {
    const d = course()
    sendAll(d, 'rohan')
    const before = overviewOf(d, NOW, false)
    expect(before).toMatchObject({ students: 3, to_check: 3 })
    expect(before.missions[0]).toMatchObject({ came: 3, registered: 3 })
    d.members = d.members.map((m) => (m.id === 'rohan' ? { ...m, archived_at: '2026-12-01T00:00:00.000Z' } : m))
    const o = overviewOf(d, NOW, false)
    expect(o).toMatchObject({ students: 2, to_check: 0 })
    expect(o.batch.members).toBe(2)
    expect(o.missions[0]).toMatchObject({ came: 2, registered: 2 })
    expect(o.missions[0]!.work).toMatchObject({ submitted: 0, to_check: 0 })
    expect(o.last_live).toEqual({ number: 3, came: 2, stayed: 1, pct: 100 })
    expect(o.needs.map((n) => n.kind)).not.toContain('to_check')
    // Marked absent by hand is a row, not "came".
    d.attendance = d.attendance.map((a) => (a.mission_id === 'm3' && a.member_id === 'priya' ? { ...a, minutes: 0, stayed_to_end: false, by_hand: true } : a))
    expect(overviewOf(d, NOW, false).last_live).toEqual({ number: 3, came: 1, stayed: 1, pct: 50 })
  })

  it('says how the batch stands on graduating, whether the course has run, and what is stored', () => {
    const d = course()
    sendAll(d, 'priya')
    d.certificates = [certificateOf('priya')]
    // Sneha has finished and waits (certificates are given by hand here); Rohan has two to go, both overdue.
    d.settings = { ...d.settings, graduation: { ...d.settings.graduation, auto_issue: false } }
    sendAll(d, 'sneha', 'passed')
    d.submissions.push(submissionRow('r1', 'a1', 'rohan', 'needs_redo', { files: [], files_meta: [] }))
    const o = overviewOf(d, NOW, false, 'reader@sa.test')
    // Attendance is not asked here, so nobody's certificate waits for a class to be counted.
    expect(o.graduation).toEqual({ graduated: 1, waiting: 1, close: 0, behind: 1, rule: 'To graduate, send every mission.', counting: 0 })
    expect(o.course).toEqual({ done: true, last_live_at: live(3), planned: 3, made: 3 })
    expect(o.needs.filter((n) => n.kind === 'finished')).toEqual([{ kind: 'finished', count: 1, reason: 'coach', missions: [], days: null }])
    expect(o.batch.certificate_saved).toBe(true)
    expect(o.sheet_reader).toBe('reader@sa.test')
    // 6 sends of 1,000 bytes each still hold their files; Priya's three wait for a check.
    expect([o.files_bytes, o.files_waiting_bytes]).toEqual([6000, 3000])
    // A graduate is not "at risk", whatever lives they missed.
    expect(o.at_risk.map((r) => r.name)).toEqual(['Rohan Kumar Verma'])
    // Still running: one mission to come.
    const running = overviewOf(batch(), NOW, false)
    expect(running.course).toEqual({ done: false, last_live_at: live(12), planned: 12, made: 12 })
    expect(running.batch.certificate_saved).toBe(false)
    expect(running.sheet_reader).toBeNull()
  })

  it('counts the last live, the unmatched, and who is at risk', () => {
    const o = overviewOf(batch(), NOW, false)
    expect(o.week).toBe(9)
    expect(o.students).toBe(3)
    expect(o.last_live).toEqual({ number: 8, came: 1, stayed: 1, pct: 33 })
    expect(o.unmatched).toBe(1)
    expect(o.at_risk.map((r) => [r.name, r.reason])).toEqual([
      ['Priya Shah', 'Missed missions 7 and 8'],
      ['Rohan Kumar Verma', 'Missed missions 7 and 8'],
    ])
    expect(o.missions[7]).toMatchObject({ came: 1, till_end: 1, unmatched: 1, past: true })
    expect(o.missions[8]).toMatchObject({ came: null, past: false })
    expect(o.zoom.configured).toBe(false)
  })
})

describe('attendance from a Zoom CSV', () => {
  it('matches, then applies the admin’s links', () => {
    const d = batch()
    const visits = [
      {
        name: 'Priya S',
        email: 'priya@mail.test',
        joined_at: live(9),
        left_at: new Date(new Date(live(9)).getTime() + 7200000).toISOString(),
      },
      {
        name: 'Galaxy S21',
        email: null,
        joined_at: live(9),
        left_at: new Date(new Date(live(9)).getTime() + 7200000).toISOString(),
      },
    ]
    const first = prepareAttendance(d, d.missions[8]!, visits)
    expect(first.rows.map((r) => [r.zoom_name, r.member_id, r.matched_by])).toEqual([
      ['Galaxy S21', null, null],
      ['Priya S', 'priya', 'email'],
    ])
    const linked = prepareAttendance(d, d.missions[8]!, visits, [], {
      'name:galaxy s21': 'rohan',
      'priya@mail.test': null,
      'name:junk': 'nobody',
    })
    // A name taken off the student it matched by itself stays to link, marked as someone's own
    // decision, so a later read does not hand it back to her.
    expect(linked.rows.map((r) => [r.zoom_name, r.member_id, r.matched_by])).toEqual([
      ['Galaxy S21', 'rohan', 'manual'],
      ['Priya S', null, 'manual'],
    ])
    // "Not a student", now or remembered from an earlier week: not left to link.
    const host = [
      ...visits,
      { name: 'IPC Host', email: null, joined_at: live(9), left_at: visits[0]!.left_at },
    ]
    const quiet = prepareAttendance(d, d.missions[8]!, host, [], { 'name:galaxy s21': 'ignore' })
    expect(quiet.rows.filter((r) => !r.member_id).map((r) => [r.zoom_name, r.matched_by])).toEqual([
      ['Galaxy S21', 'ignored'],
      ['IPC Host', 'ignored'],
    ])
  })
})

describe('the Zoom client', () => {
  it('gets a token once, follows pages, and treats a meeting without registration as none', async () => {
    const calls: string[] = []
    const fake = async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`)
      if (url.startsWith('https://zoom.us/oauth/token')) {
        expect(init?.headers).toMatchObject({
          Authorization: `Basic ${Buffer.from('cid:secret').toString('base64')}`,
        })
        return Response.json({ access_token: 'tok', expires_in: 3600 })
      }
      if (url.includes('/registrants'))
        return Response.json({ code: 3043, message: 'Registration not enabled' }, { status: 400 })
      if (url.includes('next_page_token=p2'))
        return Response.json({
          participants: [
            { name: 'B', join_time: '2026-12-05T05:30:00Z', leave_time: '2026-12-05T07:00:00Z' },
          ],
          next_page_token: '',
        })
      return Response.json({
        participants: [
          {
            name: 'A',
            user_email: 'a@x.test',
            join_time: '2026-12-05T05:30:00Z',
            leave_time: '2026-12-05T07:30:00Z',
          },
        ],
        next_page_token: 'p2',
      })
    }
    const zoom = zoomClient(
      { ZOOM_ACCOUNT_ID: 'acc', ZOOM_CLIENT_ID: 'cid', ZOOM_CLIENT_SECRET: 'secret' },
      fake,
    )
    const people = await zoom.participants('81234567890')
    expect(people.map((p) => p.name)).toEqual(['A', 'B'])
    expect(await zoom.registrants('81234567890')).toEqual([])
    expect(calls.filter((c) => c.includes('oauth')).length).toBe(1)
    expect(calls[1]).toBe(
      'GET https://api.zoom.us/v2/report/meetings/81234567890/participants?page_size=300',
    )
  })

  it('reads the session of the live’s own day when a weekly class keeps one meeting ID', async () => {
    const day = (d: string, name: string) => ({ name, join_time: `${d}T05:30:00Z`, leave_time: `${d}T07:00:00Z` })
    const calls: string[] = []
    const client = (instances: Response | (() => Response)) =>
      zoomClient({ ZOOM_ACCOUNT_ID: 'a', ZOOM_CLIENT_ID: 'b', ZOOM_CLIENT_SECRET: 'c' }, async (url) => {
        calls.push(url)
        if (url.includes('oauth')) return Response.json({ access_token: 't' })
        if (url.includes('/instances')) return typeof instances === 'function' ? instances() : instances
        if (url.includes(sessionPath('/ab//c=='))) return Response.json({ participants: [day('2026-12-15', 'Last week')] })
        return Response.json({ participants: [day('2026-12-22', 'Today')] })
      })
    const list = () => Response.json({ meetings: [{ uuid: 'xyz==', start_time: '2026-12-22T05:28:00Z' }, { uuid: '/ab//c==', start_time: '2026-12-15T05:25:00Z' }] })
    const at = (d: string) => Date.parse(`${d}T05:30:00Z`)

    // That day's sessions are always asked for as well (a class opened again the same day would otherwise
    // lose its first part); Zoom's latest session is in that list too, and is not counted twice.
    expect((await client(list).participantsOn('81234567890', at('2026-12-22'))).map((p) => p.name)).toEqual(['Today'])
    expect(calls.some((u) => u.includes('/instances'))).toBe(true)
    expect((await client(list).participantsOn('81234567890', at('2026-12-15'))).map((p) => p.name)).toEqual(['Last week'])
    expect(calls.at(-1)).toContain('%252Fab%252F%252Fc%253D%253D')
    // No session that day, or the app may not list sessions: said plainly, never another day's people.
    await expect(client(list).participantsOn('81234567890', at('2026-12-08'))).rejects.toThrow(/was on 22 Dec, not 8 Dec/)
    await expect(client(() => Response.json({ code: 4711, message: 'scope' }, { status: 400 })).participantsOn('81234567890', at('2026-12-15'))).rejects.toThrow(/not 15 Dec/)
  })

  it('says what is wrong when Zoom refuses, and is off without keys', async () => {
    const zoom = zoomClient(
      { ZOOM_ACCOUNT_ID: 'a', ZOOM_CLIENT_ID: 'b', ZOOM_CLIENT_SECRET: 'c' },
      async () => Response.json({ reason: 'bad' }, { status: 401 }),
    )
    await expect(zoom.participants('81234567890')).rejects.toThrow(/refused the keys/)
    expect(zoomConfigured({})).toBe(false)
    expect(
      zoomConfigured({ ZOOM_ACCOUNT_ID: 'a', ZOOM_CLIENT_ID: 'b', ZOOM_CLIENT_SECRET: ' ' }),
    ).toBe(false)
  })
})

describe('the paid list sheet', () => {
  it('reads a shared sheet as CSV, and says so when it is private', async () => {
    expect(
      sheetCsvUrl(
        'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=42',
      ),
    ).toBe(
      'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/export?format=csv&gid=42',
    )
    expect(sheetCsvUrl('https://example.com/sheet')).toBeNull()
    const csv = async () =>
      new Response('Name,Phone\nPriya,9876543210\n', { headers: { 'content-type': 'text/csv' } })
    expect(
      await fetchSheetRows(
        'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit',
        csv,
      ),
    ).toEqual([
      ['Name', 'Phone'],
      ['Priya', '9876543210'],
    ])
    const login = async () =>
      new Response('<html>Sign in</html>', {
        headers: { 'content-type': 'text/html; charset=utf-8' },
      })
    await expect(
      fetchSheetRows(
        'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit',
        login,
      ),
    ).rejects.toThrow(SheetError)
  })
})

describe('who may open it', () => {
  it('is the owner and admins by default; managers and employees are not', () => {
    expect(
      resolveAccess({ role: 'super_admin', isOwner: true }).hasAction('success_tracker', 'edit'),
    ).toBe(true)
    expect(
      resolveAccess({ role: 'admin', isOwner: false }).hasAction('success_tracker', 'edit'),
    ).toBe(true)
    expect(resolveAccess({ role: 'manager', isOwner: false }).hasModule('success_tracker')).toBe(
      false,
    )
    expect(resolveAccess({ role: 'employee', isOwner: false }).hasModule('success_tracker')).toBe(
      false,
    )
  })
})

describe('the student API', () => {
  // The real caps are far above any class; small ones here show that each still holds.
  const real = { ...SIGN_IN_CAPS }
  beforeEach(() => {
    resetSignInLimits()
    Object.assign(SIGN_IN_CAPS, { perNumber: 10, unknown: 8, joins: 10, joinsByLink: 60 })
  })
  afterEach(() => void Object.assign(SIGN_IN_CAPS, real))
  const env = { ENVIRONMENT: 'test' }
  const post = (body: unknown, ip = '198.51.100.7') =>
    app.request(
      '/public/success/sign-in',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
        body: JSON.stringify(body),
      },
      env,
    )

  it('needs a session for anything but signing in, and the studio app needs a studio sign-in', async () => {
    expect((await app.request('/public/success/me', {}, env)).status).toBe(401)
    expect(
      (
        await app.request(
          '/public/success/leaders',
          { headers: { Authorization: 'Bearer short' } },
          env,
        )
      ).status,
    ).toBe(401)
    expect((await app.request('/success/batches', {}, env)).status).toBe(401)
  })

  it('refuses a number that is not a mobile before looking anything up', async () => {
    expect((await post({ phone: '12345' })).status).toBe(422)
    expect((await post({ phone: '5876543210' })).status).toBe(422)
  })

  it('never turns a class away: hundreds behind one address reach the sign-in within the same minute', async () => {
    // A number that is no mobile is answered before the database: past every limit on the way in.
    const seen = await Promise.all(Array.from({ length: 1200 }, () => post({ phone: '12345' }, '203.0.113.77')))
    expect(new Set(seen.map((r) => r.status))).toEqual(new Set([422]))
    expect(real.unknown).toBeGreaterThanOrEqual(5000)
    expect(real.joins).toBeGreaterThanOrEqual(5000)
  })

  it('stops a number tried too often, from any address', async () => {
    for (let i = 0; i < 10; i++)
      signInLimits.perNumber.hit('n|9876543210', Date.now(), 3600_000, 10)
    const r = await post({ phone: '+91 98765 43210' }, '203.0.113.9')
    expect(r.status).toBe(429)
    expect(((await r.json()) as { error: string }).error).toMatch(/Too many tries/)
  })

  // Open sign-in (0327): a new number joins an open batch with a name.
  it('takes a name of 2 to 60 letters, spaces tidied, and refuses a bad one before looking anything up', async () => {
    expect(joinName('  Neha   Rao ')).toBe('Neha Rao')
    // Typed on a keyboard that does not capitalise: stored as a name, not as it was typed.
    expect(joinName('neha rao')).toBe('Neha Rao')
    expect(joinName('NEHA RAO')).toBe('Neha Rao')
    expect(joinName("Neha D'Souza")).toBe("Neha D'Souza")
    expect(joinName('N')).toBeNull()
    expect(joinName('x'.repeat(61))).toBeNull()
    const r = await post({ phone: '9876543210', name: 'N' })
    expect(r.status).toBe(422)
    expect(((await r.json()) as { error: string }).error).toMatch(/your name/)
  })

  it('lets an address make 10 new members an hour, then makes nobody', async () => {
    const ip = '203.0.113.20'
    for (let i = 0; i < 10; i++) recordJoin(addressKey(ip), Date.now())
    // Whether the number is a student's already is the database's to say, and there is none here: "try again", and
    // no eleventh join is taken (routes-db.test.ts has the database: a new number is refused, a listed student let in).
    const r = await post({ phone: '9876543211', name: 'Neha Rao' }, ip)
    expect(r.status).toBe(503)
    expect(reserveJoin(addressKey(ip), Date.now(), SIGN_IN_CAPS.joins)).toBe(false)
  })

  it('takes a name in any script, and nothing that is not a name', () => {
    expect(joinName('नेहा राव')).toBe('नेहा राव')
    expect(joinName("Mary D'Souza-Rao")).toBe("Mary D'Souza-Rao")
    // What cannot be seen is taken out before it is measured: two zero-width spaces are no name.
    expect(joinName('\u200b\u200b')).toBeNull()
    expect(joinName('Neha\u0000 Rao')).toBe('Neha Rao')
    for (const bad of ['98765 43210', 'Neha2', 'www.x.in/a', 'a@b', 'Neha <b>', '--', ''.padEnd(3, ' ')]) expect(joinName(bad), bad).toBeNull()
    // Indian scripts and Urdu, with the joiners some of their spellings need.
    for (const name of ['பிரியா நாயர்', 'প্রিয়া নায়ার', 'پریا نائر', 'दर्\u200dया पाटील', 'র\u200d্যাচেল', 'علی\u200cرضا']) expect(joinName(name), name).toBe(name.normalize('NFC'))
    // Not a name: emoji, a title in brackets, digits of another script, blank "letters", a joiner as padding.
    for (const bad of ['Neha 🔥', 'Neha Rao (Topper), Gold', 'नेहा १२', '\u3164\u3164\u3164', 'Ne\u200dha Rao', '\u0301\u0301']) expect(joinName(bad), JSON.stringify(bad)).toBeNull()
    // A direction mark a paste brought along is dropped, not held against the name.
    expect(joinName('\u202bNeha Rao\u202c')).toBe('Neha Rao')
  })

  it('reads a join link’s code however it was typed, and nothing else as one', () => {
    expect(joinCode(' joinb777 ')).toBe('JOINB777')
    for (const bad of [null, undefined, '', 'abc', 'JOIN B777', "x'; drop", 'A'.repeat(41)]) expect(joinCode(bad)).toBeNull()
  })

  it('counts an unknown number once, and not at all when it came through a batch’s own link', () => {
    expect(countsAsUnknown({ status: 'none' })).toBe(true)
    expect(countsAsUnknown({ status: 'name', unknown: true, by_link: false })).toBe(true)
    expect(countsAsUnknown({ status: 'pick', unknown: true })).toBe(true)
    expect(countsAsUnknown({ status: 'name', unknown: true, by_link: true })).toBe(false)
    // A known number choosing between its own batches is not unknown.
    expect(countsAsUnknown({ status: 'pick' })).toBe(false)
    expect(countsAsUnknown({ status: 'ok' })).toBe(false)
    const now = Date.now()
    recordMiss('a', now, '9000000001')
    recordMiss('a', now + 1, '9000000001')
    recordMiss('a', now + 2, '9000000002')
    recordMiss('b', now, '9000000001')
    expect([recentMisses('a', now + 3), recentMisses('b', now + 3), recentMisses('c', now + 3)]).toEqual([2, 1, 0])
    // An hour on, they are forgotten.
    expect(recentMisses('a', now + 3_600_001 + 2)).toBe(0)
  })

  it('at eight unknown numbers an address may type no new one, but one of the eight may go on to its name', async () => {
    const ip = '203.0.113.30'
    const now = Date.now()
    for (let i = 0; i < 8; i++) recordMiss(addressKey(ip), now, `900000010${i}`)
    const fresh = await post({ phone: '9000000199' }, ip)
    expect(fresh.status).toBe(429)
    expect(((await fresh.json()) as { error: string }).error).toMatch(/Too many tries/)
    // One already on the list gets past the limit (there is no database here, so it is told to try again -- not "too many").
    expect((await post({ phone: '9000000103', name: 'Neha Rao' }, ip)).status).not.toBe(429)
    expect((await post({ phone: '9000000103' }, ip)).status).not.toBe(429)
    // From another address at its own limit the same number is a new one.
    for (let i = 0; i < 8; i++) recordMiss(addressKey('203.0.113.31'), now, `900000020${i}`)
    expect((await post({ phone: '9000000103' }, '203.0.113.31')).status).toBe(429)
    // Refused tries add nothing, and nothing was taken off: still eight.
    expect(recentMisses(addressKey(ip), Date.now())).toBe(8)
  })

  it('sets a join aside before anyone is made, so requests arriving together cannot all slip under the limit', () => {
    const now = Date.now()
    const taken = Array.from({ length: 12 }, () => reserveJoin('x', now, SIGN_IN_CAPS.joins))
    expect(taken.filter(Boolean)).toHaveLength(10)
    // Given back when nobody was made after all.
    releaseJoin('x', now)
    expect(reserveJoin('x', now, SIGN_IN_CAPS.joins)).toBe(true)
    expect(reserveJoin('x', now, SIGN_IN_CAPS.joins)).toBe(false)
    // Through a batch's link the same address may make sixty.
    expect(reserveJoin('x', now, SIGN_IN_CAPS.joinsByLink)).toBe(true)
    for (let i = 0; i < 49; i++) reserveJoin('x', now, SIGN_IN_CAPS.joinsByLink)
    expect(reserveJoin('x', now, SIGN_IN_CAPS.joinsByLink)).toBe(false)
    expect(reserveJoin('x', now + 3_600_001, SIGN_IN_CAPS.joins)).toBe(true)
  })

  it('opens a certificate’s check and a join link’s first screen to anyone, and everything else to its own student', async () => {
    const get = (path: string) => app.request(path, {}, env)
    expect((await get('/public/success/certificate')).status).toBe(401)
    expect((await app.request('/public/success/certificate/name', { method: 'POST' }, env)).status).toBe(401)
    // No session asked: a code that cannot be one is "unknown", said at once and never kept by a cache.
    const check = await get('/public/success/verify/not-a-code')
    expect(check.status).toBe(200)
    expect(check.headers.get('Cache-Control')).toBe('no-store')
    expect(await check.json()).toEqual({ status: 'unknown', doc: null })
    const old = await get('/public/success/join/x')
    expect(old.status).toBe(404)
    expect(((await old.json()) as { error: string }).error).toBe('This link is old. Ask your coach for the new one.')
    const id = '00000000-0000-4000-8000-000000000001'
    for (const path of [`/success/batches/${id}/certificates`, `/success/batches/${id}/certificates/docs`, `/success/certificates/${id}/doc`])
      expect((await get(path)).status).toBe(401)
    for (const [method, path] of [['POST', `/success/members/${id}/certificate`], ['PATCH', `/success/certificates/${id}`], ['POST', `/success/batches/${id}/certificates/issue-ready`]] as const)
      expect((await app.request(path, { method }, env)).status).toBe(401)
  })

  it('answers "what is your name?" with the batch it will join, and nothing about anyone', () => {
    const ask = stSignInResponse.parse({
      status: 'name',
      batch_id: 'f3240000-0000-4000-8000-0000000000a7',
      batch_name: 'Batch 7',
      program_name: 'Wedding Photography Mastery',
      member_id: 'f3240000-0000-4000-8000-0000000000c1',
    })
    // `known`: the number is a student's already (a list had no name for them); false for someone joining.
    expect(Object.keys(ask).sort()).toEqual(['batch_id', 'batch_name', 'known', 'program_name', 'status'])
    expect(ask).toMatchObject({ known: false })
  })
})
