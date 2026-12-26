import { describe, expect, it } from 'vitest'
import type { StAssignment } from '@ipc/contracts'
import { at, testBatch, testMission, testOverview } from './fixtures'
import { readShow } from './students-logic'
import {
  certificatesGoOut,
  classToday,
  currentMission,
  endedWords,
  graduationLine,
  isAutomatic,
  missionChip,
  missionLine,
  missionTitle,
  needRow,
  needRows,
  nextLine,
  nextLiveGuess,
  remindEveryoneWords,
  removeAssignmentWords,
  removeMissionWords,
  settingUp,
  setupSteps,
  weekSteps,
  zoomIdFromLink,
} from './week'

const due = new Date('2026-12-24T23:59:00+05:30').toISOString()
const ran = (n: number, live: string, over = {}) =>
  testMission(n, live, { past: true, recorded: true, attendance_source: 'csv', came: 8, till_end: 6, ...over })

describe('which mission This week is about', () => {
  const missions = [ran(8, '2026-12-13T20:00'), ran(9, '2026-12-20T20:00'), testMission(10, '2026-12-27T20:00')]
  const now = at('2026-12-22T10:00')

  it('is the latest whose live class has started, and the next is the one after', () => {
    const o = testOverview({ missions })
    expect(currentMission(o, now)?.number).toBe(9)
    expect(missionChip({ ...o, mission_now: 9, mission_last: 12 }, now)).toBe('Mission 9 of 12')
  })

  it('is the first mission before anything has run, and counts from the missions when the server sends no numbers', () => {
    const o = testOverview({ missions: [testMission(8, '2026-12-27T20:00'), testMission(9, '2027-01-03T20:00')] })
    expect(currentMission(o, now)?.number).toBe(8)
    expect(missionChip(o, now)).toBe('Mission 8 of 9')
    expect(missionChip(testOverview(), now)).toBeNull()
  })

  it('names a mission once', () => {
    expect(missionTitle(testMission(9, '2026-12-20T20:00', { title: 'Albums that sell' }))).toBe('Mission 9 · Albums that sell · Sun 20 Dec, 8 pm')
    expect(missionTitle(testMission(9, null, { title: 'Mission 9' }))).toBe('Mission 9')
  })
})

describe('the four steps', () => {
  const words = (o: ReturnType<typeof testOverview>, n: number, now: number) =>
    weekSteps(o, o.missions.find((m) => m.number === n)!, now).map((s) => `${s.tone}: ${s.sentence}${s.button ? ` [${s.button.label}]` : ''}${s.quiet ? ` (${s.quiet.label})` : ''}`)

  it('reads a week that has run: attendance in, work coming, three to check', () => {
    const o = testOverview({
      missions: [ran(9, '2026-12-20T20:00', { work: { id: testMission(9, null).work!.id, submitted: 7, passed: 3, to_check: 3, due_at: due } })],
    })
    expect(words(o, 9, at('2026-12-22T10:00'))).toEqual([
      'green: Ran on Sun 20 Dec',
      'green: 8 of 14 came · 6 stayed till the end [Open]',
      'neutral: 7 of 14 sent · due Thu 24 Dec [Who has not] (Edit)',
      'amber: 3 waiting for you [Check]',
    ])
  })

  it('waits before the live class and says when it is', () => {
    const o = testOverview({ missions: [testMission(10, '2026-12-27T20:00')] })
    expect(words(o, 10, at('2026-12-24T10:00'))).toEqual([
      'neutral: In 3 days',
      'neutral: Comes in after the live class',
      'neutral: Opens after the live class (Edit)',
      'neutral: After students send',
    ])
    expect(words(o, 10, at('2026-12-27T09:00'))[0]).toBe('neutral: Today at 8 pm')
    expect(words(o, 10, at('2026-12-27T20:30'))[0]).toBe('neutral: Live now')
  })

  it('asks for the Zoom file when Zoom is not on, and lets Zoom bring it when it is', () => {
    const live = testMission(9, '2026-12-20T20:00', { past: true })
    const off = testOverview({ missions: [live] })
    expect(words(off, 9, at('2026-12-20T22:10'))[1]).toBe('amber: Not in yet [Upload Zoom file]')

    const on = testOverview({ missions: [live], zoom: { configured: true, last_synced_at: null }, batch: testBatch({ zoom_meeting_id: '81234567890' }) })
    expect(words(on, 9, at('2026-12-20T22:10'))[1]).toBe('neutral: Zoom will bring it in around 10:30 pm (Get it now)')
    expect(words(on, 9, at('2026-12-21T09:00'))[1]).toBe('amber: Not in yet [Get it now]')

    const failed = testOverview({ ...on, missions: [{ ...live, zoom_sync_error: 'No meeting that day' }] })
    expect(words(failed, 9, at('2026-12-20T22:10'))[1]).toBe('amber: Zoom said: No meeting that day [Upload Zoom file]')
    // Zoom is on for the studio but this batch has no meeting to read.
    const noMeeting = testOverview({ missions: [live], zoom: { configured: true, last_synced_at: null } })
    expect(words(noMeeting, 9, at('2026-12-20T22:10'))[1]).toBe('amber: Not in yet [Upload Zoom file]')
  })

  it('asks to link names, and to finish marks made by hand', () => {
    const o = testOverview({ missions: [ran(9, '2026-12-20T20:00', { unmatched: 3 })] })
    expect(words(o, 9, at('2026-12-22T10:00'))[1]).toBe('amber: 8 of 14 came · 3 names to link [Link]')
    const hand = testOverview({ missions: [testMission(9, '2026-12-20T20:00', { past: true, came: 3, till_end: 3 })] })
    expect(words(hand, 9, at('2026-12-22T10:00'))[1]).toBe('amber: 3 marked so far [Finish]')
  })

  it('keeps amber for one step only: the first that needs the admin', () => {
    const o = testOverview({
      missions: [testMission(9, '2026-12-20T20:00', { past: true, work: { id: testMission(9, null).work!.id, submitted: 5, passed: 0, to_check: 2, due_at: due } })],
    })
    const steps = weekSteps(o, o.missions[0]!, at('2026-12-22T10:00'))
    expect(steps.filter((s) => s.tone === 'amber').map((s) => s.key)).toEqual(['attendance'])
    // The later one keeps its button, without the colour.
    expect(steps[3]).toMatchObject({ tone: 'neutral', sentence: '2 waiting for you', button: { label: 'Check' } })
  })

  it('is green when everyone has sent and everything is checked, and asks for a date when there is none', () => {
    const o = testOverview({
      missions: [ran(9, '2026-12-20T20:00', { work: { id: testMission(9, null).work!.id, submitted: 14, passed: 14, to_check: 0, due_at: due } })],
    })
    expect(words(o, 9, at('2026-12-26T10:00')).slice(2)).toEqual(['green: 14 of 14 sent · was due Thu 24 Dec (Edit)', 'green: All checked'])
    const undated = testOverview({ missions: [testMission(1, null)] })
    expect(words(undated, 1, at('2026-12-22T10:00'))[0]).toBe('amber: No date yet [Set it]')
  })
})

describe('Remind everyone, on the line that names today’s class', () => {
  const nine = ran(9, '2026-12-20T20:00')
  const ten = testMission(10, '2026-12-27T20:00')
  const o = testOverview({ missions: [nine, ten] })
  const where = (ov: ReturnType<typeof testOverview>, now: number) => {
    const t = classToday(ov, currentMission(ov, now), now)
    return t ? `${t.on}: Mission ${t.mission.number}` : null
  }

  it('is the Next line on a class day: the card is still about last week’s class', () => {
    expect(where(o, at('2026-12-27T09:00'))).toBe('next: Mission 10')
    // 12:30 am India time is already the class's day, though it is still the 26th in UTC.
    expect(where(o, at('2026-12-27T00:30'))).toBe('next: Mission 10')
    expect(where(o, at('2026-12-27T19:59'))).toBe('next: Mission 10')
  })

  it('is on no line the day before, once the class has started, or without a date', () => {
    expect(where(o, at('2026-12-26T21:00'))).toBeNull()
    expect(where(o, at('2026-12-27T20:00'))).toBeNull()
    expect(where(o, at('2026-12-28T09:00'))).toBeNull()
    expect(where(testOverview({ missions: [nine, testMission(10, null)] }), at('2026-12-27T09:00'))).toBeNull()
    expect(classToday(testOverview(), null, at('2026-12-27T09:00'))).toBeNull()
  })

  it('is the Live class step before a batch’s first class: its one button, outline and never amber', () => {
    const first = testOverview({ missions: [ten] })
    const now = at('2026-12-27T09:00')
    expect(where(first, now)).toBe('live: Mission 10')
    const live = weekSteps(first, ten, now, 'Remind everyone')[0]!
    expect(live).toEqual({ key: 'live', title: 'Live class', sentence: 'Today at 8 pm', tone: 'neutral', button: { label: 'Remind everyone', action: 'remind' } })
    expect(live.quiet).toBeUndefined()
    // The day before, and once it is live, the step has no such button.
    expect(weekSteps(first, ten, at('2026-12-26T09:00'), 'Remind everyone')[0]!.button).toBeUndefined()
    expect(weekSteps(first, ten, at('2026-12-27T20:30'), 'Remind everyone')[0]!.button).toBeUndefined()
  })

  it('is not drawn when reminders cannot be sent (an older server, no number)', () => {
    const first = testOverview({ missions: [ten] })
    expect(weekSteps(first, ten, at('2026-12-27T09:00'))[0]!.button).toBeUndefined()
    expect(weekSteps(first, ten, at('2026-12-27T09:00'), null)[0]!.button).toBeUndefined()
  })

  it('reads how far a press has got', () => {
    expect(remindEveryoneWords(0, 0, 200)).toBe('Remind everyone')
    expect(remindEveryoneWords(200, 0, 200)).toBe('0 of 200 reminded')
    expect(remindEveryoneWords(200, 120, 200)).toBe('120 of 200 reminded')
    // A student removed since: never "15 of 14".
    expect(remindEveryoneWords(15, 15, 14)).toBe('15 of 15 reminded')
  })
})

describe('the automatic assignment and the Next line', () => {
  const auto: StAssignment = {
    id: testMission(10, null).work!.id,
    batch_id: testBatch().id,
    mission_id: testMission(10, null).id,
    mission_number: 10,
    kind: 'weekly',
    title: 'Mission 10 assignment',
    instructions: 'Send your work for this mission: photos or screenshots, a PDF, or a link (YouTube, Google Drive or any page), with a short note on what you did.',
    photos_min: 0,
    photos_max: 10,
    link_rule: 'optional',
    text_rule: 'optional',
    criteria: [],
    opens_at: null,
    due_at: null,
    due_custom: false,
    how_to_url: null,
    help_email: null,
    submitted: 0,
    passed: 0,
    to_check: 0,
  }
  const now = at('2026-12-22T10:00')

  it('knows the automatic assignment by its words', () => {
    expect(isAutomatic(auto)).toBe(true)
    expect(isAutomatic({ ...auto, title: 'Price a wedding album' })).toBe(false)
    expect(isAutomatic({ ...auto, criteria: ['Three prices'] })).toBe(false)
    expect(isAutomatic({ ...auto, kind: 'monthly' })).toBe(false)
  })

  it('says what the next class is missing, one thing at a time', () => {
    const nine = ran(9, '2026-12-20T20:00')
    const line = (ten: ReturnType<typeof testMission>, batch = testBatch({ join_url: 'https://zoom.us/j/81234567890' })) =>
      nextLine(testOverview({ batch, missions: [nine, ten] }), nine, [auto], now)
    expect(line(testMission(10, null))).toMatchObject({ text: 'Next: Mission 10 · Title 10', missing: { text: 'No date yet', label: 'Set it', action: 'mission' } })
    expect(line(testMission(10, '2026-12-27T20:00'), testBatch())?.missing).toEqual({ text: 'No Zoom link', label: 'Add', action: 'zoom' })
    expect(line(testMission(10, '2026-12-27T20:00'))?.missing).toEqual({ text: 'The assignment is still the automatic one', label: 'Write it', action: 'assignment' })
    const written = nextLine(
      testOverview({ batch: testBatch({ join_url: 'https://zoom.us/j/81234567890' }), missions: [nine, testMission(10, '2026-12-27T20:00')] }),
      nine,
      [{ ...auto, title: 'Price a wedding album' }],
      now,
    )
    expect(written).toMatchObject({ text: 'Next: Mission 10 · Title 10 · Sun 27 Dec, 8 pm', missing: null })
  })

  it('says a planned mission has not been made, and nothing after the last one', () => {
    const nine = ran(9, '2026-12-20T20:00')
    expect(nextLine(testOverview({ missions: [nine], course: { done: false, last_live_at: null, planned: 12, made: 9 } }), nine, [], now)).toMatchObject({
      text: 'Next: Mission 10 has not been made yet',
      missing: { label: 'Add it', action: 'new_mission' },
    })
    expect(nextLine(testOverview({ missions: [nine], course: { done: false, last_live_at: null, planned: 9, made: 9 } }), nine, [], now)).toBeNull()
  })

  it('guesses a new mission a week after the last live class, and reads the meeting from a Zoom link', () => {
    expect(nextLiveGuess([testMission(8, '2026-12-13T20:00'), testMission(9, '2026-12-20T20:00'), testMission(10, null)])).toBe(new Date('2026-12-27T20:00:00+05:30').toISOString())
    expect(nextLiveGuess([testMission(1, null)])).toBeNull()
    expect(zoomIdFromLink('https://us02web.zoom.us/j/81234567890?pwd=abc')).toBe('81234567890')
    expect(zoomIdFromLink('https://zoom.us/my/priya')).toBeNull()
  })
})

describe('Needs you', () => {
  it('turns each need into a sentence and one button', () => {
    const say = (n: Parameters<typeof needRow>[0]) => {
      const r = needRow(n)
      return `${r.tone}: ${r.text} [${r.label}]`
    }
    const need = (kind: Parameters<typeof needRow>[0]['kind'], count: number, over = {}) => ({ kind, count, missions: [], reason: null, days: null, ...over })
    expect(say(need('list_error', 1, { reason: 'The sheet is private.' }))).toBe('red: The student list could not be read: The sheet is private [Open the list]')
    expect(say(need('no_attendance', 1, { missions: [8] }))).toBe('neutral: Mission 8 has no attendance yet [Add it]')
    expect(say(need('no_attendance', 2, { missions: [7, 8] }))).toBe('neutral: Missions 7 and 8 have no attendance yet [Add it]')
    expect(say(need('to_link', 6, { missions: [8, 9] }))).toBe('neutral: 6 names to link in Missions 8 and 9 [Link]')
    expect(say(need('to_check', 3, { days: 5 }))).toBe('neutral: 3 sends waiting for you · the oldest for 5 days [Check]')
    expect(say(need('to_check', 1, { days: 0 }))).toBe('neutral: 1 send waiting for you [Check]')
    expect(say(need('finished', 3, { reason: 'unpaid' }))).toBe('neutral: 3 students finished and are not marked paid [See them]')
    expect(say(need('finished', 3, { reason: 'design' }))).toBe('neutral: 3 students finished. Look at the certificate once, then give them. [Open the certificate]')
    expect(say(need('finished', 1, { reason: 'coach' }))).toBe('neutral: 1 student finished. Give the certificate. [Give the certificate]')
    // The list gave them no name: nothing is printed under its stand-in, so "Give the certificate" would give nothing.
    expect(say(need('finished', 1, { reason: 'name' }))).toBe('neutral: 1 student finished and has no name yet [See who]')
    expect(say(need('finished', 2, { reason: 'name' }))).toBe('neutral: 2 students finished and have no name yet [See them]')
    expect(say(need('at_risk', 5))).toBe('neutral: 5 students missed the last two live classes [Nudge them]')
    expect(say(need('self_joined', 2))).toBe('neutral: 2 people joined by themselves this week [See them]')
  })

  it('sends each need to its place', () => {
    const go = (kind: Parameters<typeof needRow>[0]['kind'], over = {}) => needRow({ kind, count: 2, missions: [], reason: null, days: null, ...over }).go
    expect(go('list_error')).toEqual({ to: 'settings', section: 'list' })
    expect(go('to_link', { missions: [8, 9] })).toEqual({ to: 'attendance', mission: 8 })
    expect(go('finished', { reason: 'design' })).toEqual({ to: 'settings', section: 'certificate' })
    expect(go('finished', { reason: 'unpaid' })).toEqual({ to: 'students', show: 'ready' })
    // Not the whole Not paid list: the students who joined by themselves and are still to be marked paid.
    expect(go('self_joined')).toEqual({ to: 'students', show: 'self,unpaid' })
    expect(readShow('self,unpaid')).toEqual({ stage: null, unpaid: true, self: true })
    expect(go('at_risk')).toEqual({ to: 'at_risk' })
  })

  it('shows four, then how many more, and leaves out what the card already asks for', () => {
    const needs = (['list_error', 'no_attendance', 'to_link', 'to_check', 'at_risk', 'self_joined'] as const).map((kind) => ({
      kind,
      count: 2,
      missions: kind === 'no_attendance' || kind === 'to_link' ? [8] : [],
      reason: null,
      days: null,
    }))
    expect(needRows(needs, false)).toMatchObject({ more: 2, total: 6 })
    expect(needRows(needs, false).rows).toHaveLength(4)
    expect(needRows(needs, true).rows).toHaveLength(6)
    // Mission 8 is on the card with its 2 names to link and its 2 sends to check.
    const card = testMission(8, '2026-12-13T20:00', { unmatched: 2, work: { id: testMission(8, null).work!.id, submitted: 5, passed: 0, to_check: 2, due_at: null } })
    expect(needRows(needs, true, card).rows.map((r) => r.key)).toEqual(['list_error', 'at_risk', 'self_joined'])
    // Another mission's names are still said.
    expect(needRows(needs, true, { ...card, number: 9 }).rows.map((r) => r.key)).toContain('to_link')
    // Once the course has ended its card gives the certificates: that need is not said twice.
    const finished = [{ kind: 'finished' as const, count: 2, missions: [], reason: 'coach', days: null }, ...needs]
    expect(needRows(finished, true).rows.map((r) => r.key)).toContain('finished:coach')
    expect(needRows(finished, true, 'ended').rows.map((r) => r.key)).not.toContain('finished:coach')
  })
})

describe('graduation, the end of the course and a new batch', () => {
  it('says how the batch stands in one line', () => {
    const o = testOverview({
      graduation: { graduated: 2, waiting: 0, close: 4, behind: 3, rule: 'To graduate, send every assignment.', counting: 0 },
      mission_last: 12,
      course: { done: false, last_live_at: new Date('2027-01-10T20:00:00+05:30').toISOString(), planned: 12, made: 12 },
    })
    expect(graduationLine(o)).toEqual({
      counts: '2 graduated · 4 are one or two assignments away · 3 behind',
      rule: 'To graduate, send every assignment.',
      starts: 'Certificates start after Mission 12 · Sun 10 Jan',
    })
    expect(graduationLine(testOverview())?.counts).toBe('Nobody has graduated yet')
    expect(graduationLine(testOverview({ graduation: { graduated: 0, waiting: 2, close: 0, behind: 0, rule: 'x', counting: 0 } }))?.counts).toBe('2 finished')
    expect(graduationLine(testOverview({ course: { done: false, last_live_at: null, planned: 12, made: 9 } }))?.starts).toBe('Certificates start after the last live class')
    expect(graduationLine(testOverview({ course: { done: true, last_live_at: null, planned: 12, made: 12 } }))?.starts).toBeNull()
    // A server that has not been updated sends no rule: the line is not shown.
    expect(graduationLine(testOverview({ graduation: { graduated: 0, waiting: 0, close: 0, behind: 0, rule: '', counting: 0 } }))).toBeNull()
  })

  it('says how the course ended', () => {
    expect(endedWords({ students: 14, graduation: { graduated: 9, waiting: 2, close: 0, behind: 3, rule: 'x', counting: 0 } })).toBe(
      'The course has ended: 9 graduated · 3 still to send · 2 waiting for you',
    )
    expect(endedWords({ students: 8, graduation: { graduated: 8, waiting: 0, close: 0, behind: 0, rule: 'x', counting: 0 } })).toBe('The course has ended: 8 graduated')
  })

  it('does not count a student who waits only for the last class’s attendance as still to send', () => {
    // 9 students: 6 graduated, 2 have work left, 1 has sent everything and waits for the last class to be counted.
    expect(endedWords({ students: 9, graduation: { graduated: 6, waiting: 0, close: 0, behind: 0, rule: 'x', counting: 1 } })).toBe(
      'The course has ended: 6 graduated · 2 still to send · 1 waits for the last class’s attendance',
    )
    expect(endedWords({ students: 9, graduation: { graduated: 6, waiting: 1, close: 0, behind: 0, rule: 'x', counting: 2 } })).toBe(
      'The course has ended: 6 graduated · 2 wait for the last class’s attendance · 1 waiting for you',
    )
  })

  it('shows the set-up steps until a live class has started, each staying until done', () => {
    const fresh = testOverview({ students: 0, linked: 0, missions: [testMission(1, '2026-12-27T20:00')] })
    const now = at('2026-12-22T10:00')
    expect(setupSteps(fresh).map((s) => `${s.title}: ${s.done}`)).toEqual([
      'Add students: false',
      'Set the weekly Zoom: false',
      'Design the certificate: false',
      'Share the join link: false',
    ])
    expect(settingUp(fresh, now)).toBe(true)
    const ready = testOverview({
      students: 14,
      linked: 2,
      batch: testBatch({ join_url: 'https://zoom.us/j/81234567890', certificate_saved: true }),
      missions: [testMission(1, '2026-12-27T20:00')],
    })
    expect(setupSteps(ready).every((s) => s.done)).toBe(true)
    expect(settingUp(ready, now)).toBe(false)
    // A course already running is never sent back to set-up, even with steps left.
    const running = testOverview({ missions: [ran(9, '2026-12-20T20:00')] })
    expect(setupSteps(running).some((s) => !s.done)).toBe(true)
    expect(settingUp(running, now)).toBe(false)
    // An older server knows no certificates: that step is left out.
    expect(setupSteps(testOverview({ graduation: { graduated: 0, waiting: 0, close: 0, behind: 0, rule: '', counting: 0 } })).map((s) => s.key)).toEqual(['students', 'zoom', 'join'])
  })
})

describe('a row on Missions', () => {
  const now = at('2026-12-22T10:00')
  it('is one sentence', () => {
    const m = ran(9, '2026-12-20T20:00', { work: { id: testMission(9, null).work!.id, submitted: 7, passed: 3, to_check: 3, due_at: due } })
    expect(missionLine(m, 14, now)).toEqual({ lead: '8 came', leadTone: 'neutral', sent: '7 of 14 sent', due: 'due Thu' })
    expect(missionLine({ ...m, work: { ...m.work!, due_at: new Date('2026-12-21T23:59:00+05:30').toISOString() } }, 14, now).due).toBe('was due Mon')
    expect(missionLine(testMission(10, '2026-12-27T20:00'), 14, now)).toEqual({ lead: 'In 5 days', leadTone: 'neutral', sent: null, due: null })
    expect(missionLine(testMission(11, null), 14, now)).toMatchObject({ lead: 'No date yet', leadTone: 'amber' })
    expect(missionLine(testMission(9, '2026-12-20T20:00', { past: true }), 14, now)).toMatchObject({ lead: 'Attendance not in yet', leadTone: 'amber' })
    expect(missionLine(ran(9, '2026-12-20T20:00', { unmatched: 2 }), 14, now).lead).toBe('8 came · 2 names to link')
  })

  it('says what goes with a mission before it is removed', () => {
    const m = ran(9, '2026-12-20T20:00', { work: { id: testMission(9, null).work!.id, submitted: 7, passed: 3, to_check: 0, due_at: due } })
    expect(removeMissionWords(m, true)).toBe(
      'This takes away its attendance, its assignment and 7 students’ sent work. Students who have then sent everything get their certificates.',
    )
    expect(removeMissionWords(testMission(10, null), false)).toBe('This takes away its attendance and its assignment.')
  })

  it('says before an assignment is removed that it can give certificates at once', () => {
    expect(removeAssignmentWords(3, true)).toBe('3 students’ sent work goes with it, photos and points too. Students who have then sent everything get their certificates.')
    expect(removeAssignmentWords(0, true)).toBe('Nobody has sent anything to it yet. Students who have then sent everything get their certificates.')
    // Nothing would be given, so nothing is said about it.
    expect(removeAssignmentWords(1, false)).toBe('1 student’s sent work goes with it, photos and points too.')
  })

  it('speaks of certificates only when one could really go out by itself', () => {
    const batch = (over: { saved?: boolean; auto?: boolean } = {}) => {
      const b = testBatch({ certificate_saved: over.saved ?? true })
      return { ...b, settings: { ...b.settings, graduation: { ...b.settings.graduation, auto_issue: over.auto ?? true } } }
    }
    const ended = { done: true, last_live_at: null, planned: 12, made: 12 }
    const running = { ...ended, done: false }
    expect(certificatesGoOut({ batch: batch(), course: ended })).toBe(true)
    // Mission 9 of 12: nobody graduates before the course has run.
    expect(certificatesGoOut({ batch: batch(), course: running })).toBe(false)
    // The certificate was never looked at and saved: none is given by itself.
    expect(certificatesGoOut({ batch: batch({ saved: false }), course: ended })).toBe(false)
    // "Give certificates by themselves" is off: the admin gives each one.
    expect(certificatesGoOut({ batch: batch({ auto: false }), course: ended })).toBe(false)
  })
})
