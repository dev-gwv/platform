import { describe, expect, it } from 'vitest'
import { successSettings } from '@ipc/domain'
import { stCertificateDoc } from '@ipc/contracts'
import { memberOut, scoreBatch, studentStateOf, type BatchData } from './shared'
import {
  courseDone,
  designSaved,
  dueCertificates,
  needsOf,
  orderedAssignments,
  overdueCount,
  stageOf,
  studentBlocked,
  waitsFor,
} from './graduation'
import { certificateDoc, certificateRow, mayGiveNow, tidyName, verifyUrl, type CertificateFull } from './certificates'
import { overviewOf } from './overview'
import { DayCounts, indiaDayOf, indiaMidnight } from './limits'
import { assignmentRow, batch, certificateOf, course, live, NOW, sendAll, submissionRow } from './fixture'

const rule = (d: BatchData, graduation: Record<string, unknown>) => {
  d.settings = successSettings({ graduation })
}
const of = (d: BatchData, id: string, now = NOW) => scoreBatch(d, now).find((s) => s.member.id === id)!
// The fixture's ids are short names, so these read the model itself; the contracts are checked with real ids in routes-db.test.ts.
const mine = (d: BatchData, id: string, now = NOW) => studentStateOf(d, id, now)!.graduation
const HOUR = 3_600_000

describe('has the course run?', () => {
  it('only once every mission the batch plans is made and its live class is over -- or the batch is marked finished', () => {
    const d = course()
    expect(courseDone(d, NOW)).toBe(true)
    // A coach who adds missions week by week: two of three made is a course still going.
    expect(courseDone({ ...d, missions: d.missions.slice(0, 2) }, NOW)).toBe(false)
    expect(courseDone({ ...d, missions: [] }, NOW)).toBe(false)
    // The last live class has no date yet, or is on right now.
    expect(courseDone({ ...d, missions: d.missions.map((m, i) => (i === 2 ? { ...m, live_at: null } : m)) }, NOW)).toBe(false)
    const last = new Date(live(3)).getTime()
    expect(courseDone(d, last + 119 * 60_000)).toBe(false)
    expect(courseDone(d, last + 120 * 60_000)).toBe(true)
    expect(courseDone({ ...d, batch: { ...d.batch, status: 'finished' }, missions: [] }, NOW)).toBe(true)
  })

  it('and the certificate counts as designed once it has been saved at all', () => {
    const d = course()
    expect(designSaved(d)).toBe(true)
    for (const empty of [{}, null, undefined, 'classic']) expect(designSaved({ batch: { ...d.batch, certificate: empty } })).toBe(false)
  })

  it('so a batch in the middle of its course is known to give nothing without reading its students', () => {
    const d = course()
    expect(mayGiveNow(d, NOW)).toBe(true)
    expect(mayGiveNow({ ...d, missions: d.missions.slice(0, 2) }, NOW)).toBe(false)
    expect(mayGiveNow({ ...d, batch: { ...d.batch, certificate: {} } }, NOW)).toBe(false)
    expect(mayGiveNow({ ...d, settings: successSettings({ graduation: { auto_issue: false } }) }, NOW)).toBe(false)
  })
})

describe('who graduates', () => {
  it('by the owner’s sentence: every assignment sent, nothing else asked -- paid list or not', () => {
    const d = course()
    sendAll(d, 'priya')
    sendAll(d, 'rohan')
    d.submissions.push(submissionRow('s1', 'a1', 'sneha', 'needs_review'))
    const due = dueCertificates(scoreBatch(d, NOW))
    expect(due.map((s) => s.member.id).sort()).toEqual(['priya', 'rohan'])
    expect(stageOf(of(d, 'priya'))).toBe('ready')
    expect(waitsFor(of(d, 'priya'))).toBeNull()
    // Sneha has two left, both past their deadline.
    expect(of(d, 'sneha').graduation).toMatchObject({ total: 3, done: 1, needed: 3, left: 2, ready: false })
    expect(stageOf(of(d, 'sneha'))).toBe('behind')
  })

  it('gives nothing while a send that counts is still being checked, or was sent back', () => {
    const d = course()
    sendAll(d, 'priya')
    d.submissions[2] = { ...d.submissions[2]!, status: 'ai_checking' }
    expect(dueCertificates(scoreBatch(d, NOW))).toEqual([])
    expect(of(d, 'priya').graduation).toMatchObject({ left: 0, checking: 1, blocked: 'checking', ready: false })
    expect(mine(d, 'priya')).toMatchObject({ left: 0, pct: 100, checking: 1, blocked: 'checking', missing: [] })
    d.submissions[2] = { ...d.submissions[2]!, status: 'needs_redo' }
    expect(dueCertificates(scoreBatch(d, NOW))).toEqual([])
    expect(mine(d, 'priya')).toMatchObject({ done: 2, left: 1, blocked: null })
    expect(mine(d, 'priya').missing).toEqual([{ assignment_id: 'a3', title: 'Assignment a3', mission_number: 3, state: 'redo', open: true }])
    d.submissions[2] = { ...d.submissions[2]!, status: 'passed' }
    expect(dueCertificates(scoreBatch(d, NOW)).map((s) => s.member.id)).toEqual(['priya'])
  })

  it('gives nothing while the course is still running, however much is sent', () => {
    const d = course()
    sendAll(d, 'priya')
    const during = new Date(live(3)).getTime() + HOUR
    expect(dueCertificates(scoreBatch(d, during))).toEqual([])
    expect(of(d, 'priya', during).graduation.blocked).toBe('course')
    // A class is still to come (or still on): that is what the phone says the certificate waits for.
    expect(mine(d, 'priya', during)).toMatchObject({ left: 0, blocked: 'course', counting: false })
    // A fourth mission is planned and not made yet.
    d.batch = { ...d.batch, mission_count: 4 }
    expect(dueCertificates(scoreBatch(d, NOW))).toEqual([])
    expect(mine(d, 'priya')).toMatchObject({ blocked: 'course', counting: false })
    expect(stageOf(of(d, 'priya'))).toBe('on_way')
  })

  it('waits for the studio -- and says why -- when the student is not on the paid list, the design is unsaved, or certificates are given by hand', () => {
    const cases: [Record<string, unknown>, (d: BatchData) => void, string, 'unpaid' | 'design' | 'coach'][] = [
      [{ paid_only: true }, () => undefined, 'rohan', 'unpaid'],
      [{}, (d) => (d.batch = { ...d.batch, certificate: {} }), 'priya', 'design'],
      [{ auto_issue: false }, () => undefined, 'priya', 'coach'],
    ]
    for (const [graduation, change, who, why] of cases) {
      const d = course()
      rule(d, graduation)
      change(d)
      sendAll(d, who)
      expect(dueCertificates(scoreBatch(d, NOW)), why).toEqual([])
      expect(stageOf(of(d, who)), why).toBe('ready')
      expect(waitsFor(of(d, who)), why).toBe(why)
      expect(memberOut(of(d, who)), why).toMatchObject({ stage: 'ready', waits_for: why, work_done: 3, work_needed: 3, certificate: null })
      // The phone never hears about payment or the design: every one of these is "your coach".
      expect(mine(d, who).blocked, why).toBe('coach')
    }
    // On the paid list, the same rule gives it.
    const d = course()
    rule(d, { paid_only: true })
    sendAll(d, 'priya')
    expect(dueCertificates(scoreBatch(d, NOW)).map((s) => s.member.id)).toEqual(['priya'])
  })

  it('holds the certificate of a student the list gave no name: nothing is printed under "Student 2210"', () => {
    // A sheet row or a push with only a number, on a phone that was signed in before names were asked on the way in.
    for (const standIn of ['Student 3210', 'Student', 'student 0007']) {
      const d = course()
      d.members = d.members.map((m) => (m.id === 'priya' ? { ...m, name: standIn } : m))
      sendAll(d, 'priya')
      sendAll(d, 'sneha')
      // The rule gives Sneha hers and holds Priya's.
      expect(dueCertificates(scoreBatch(d, NOW)).map((s) => s.member.id), standIn).toEqual(['sneha'])
      expect(of(d, 'priya').graduation, standIn).toMatchObject({ left: 0, ready: true, blocked: 'name' })
      // Her row reads as one that waits for the admin (giving it by hand asks the name)...
      expect(memberOut(of(d, 'priya')), standIn).toMatchObject({ stage: 'ready', waits_for: 'coach', counting: false, certificate: null })
      // ... and Needs you says the real reason, apart from students who only wait for a press.
      expect(needsOf(d, scoreBatch(d, NOW), 0, NOW).filter((n) => n.kind === 'finished'), standIn).toEqual([
        { kind: 'finished', count: 1, missions: [], reason: 'name', days: null },
      ])
      // Her phone is told what it is told for anything the studio has to do: "your coach".
      expect(mine(d, 'priya').blocked, standIn).toBe('coach')
      // The moment the row has a name, the rule gives it.
      d.members = d.members.map((m) => (m.id === 'priya' ? { ...m, name: 'Priya Shah' } : m))
      expect(dueCertificates(scoreBatch(d, NOW)).map((s) => s.member.id).sort(), standIn).toEqual(['priya', 'sneha'])
    }
    // Before "not paid", so the admin is never asked "mark paid and give the certificate?" for one that cannot be given.
    const d = course()
    rule(d, { paid_only: true, auto_issue: false })
    d.members = d.members.map((m) => (m.id === 'rohan' ? { ...m, name: 'Student 2233' } : m))
    sendAll(d, 'rohan')
    sendAll(d, 'priya')
    expect(memberOut(of(d, 'rohan'))).toMatchObject({ stage: 'ready', waits_for: 'coach' })
    expect(needsOf(d, scoreBatch(d, NOW), 0, NOW).filter((n) => n.kind === 'finished')).toEqual([
      { kind: 'finished', count: 1, missions: [], reason: 'name', days: null },
      { kind: 'finished', count: 1, missions: [], reason: 'coach', days: null },
    ])
    // A name a coach wrote is a name, whatever is in it: only the list's own stand-in is held.
    d.members = d.members.map((m) => (m.id === 'rohan' ? { ...m, name: 'Rohan Verma 2' } : m))
    expect(of(d, 'rohan').graduation.blocked).toBe('unpaid')
  })

  it('asks for a pass when the rule says so, and then a send waiting for the coach is not work left to send', () => {
    const d = course()
    rule(d, { work: 'passed' })
    sendAll(d, 'priya', 'passed')
    d.submissions[1] = { ...d.submissions[1]!, status: 'needs_review' }
    expect(dueCertificates(scoreBatch(d, NOW))).toEqual([])
    expect(of(d, 'priya').graduation).toMatchObject({ done: 2, left: 1, ready: false, blocked: null })
    const g = mine(d, 'priya')
    // Nothing for the student to do: it reads as being checked, with nothing in "still to send".
    expect(g).toMatchObject({ done: 2, left: 1, missing: [], blocked: 'checking' })
    expect(g.rule).toBe('To graduate, pass every assignment.')
    // One more not sent at all: that one is theirs to do.
    d.submissions.pop()
    expect(mine(d, 'priya')).toMatchObject({ left: 2, blocked: null })
    expect(mine(d, 'priya').missing.map((m) => [m.assignment_id, m.state])).toEqual([['a3', 'none']])
    d.submissions = d.submissions.map((s) => ({ ...s, status: 'passed' as const }))
    d.submissions.push(submissionRow('p3', 'a3', 'priya', 'passed'))
    expect(dueCertificates(scoreBatch(d, NOW)).map((s) => s.member.id)).toEqual(['priya'])
  })

  it('lets some be missed, and can ask for attendance too', () => {
    const d = course()
    rule(d, { may_miss: 1, min_attendance_pct: 60 })
    d.submissions.push(submissionRow('r1', 'a1', 'rohan', 'needs_review'), submissionRow('r2', 'a2', 'rohan', 'needs_review'))
    // Two of three is enough work; Rohan came to one live of three (33%).
    expect(of(d, 'rohan').graduation).toMatchObject({ needed: 2, done: 2, left: 0, attendance_ok: false, ready: false, blocked: 'attendance' })
    expect(mine(d, 'rohan')).toMatchObject({ blocked: 'attendance', attendance: { came: 1, of: 3, need: 2 } })
    expect(dueCertificates(scoreBatch(d, NOW))).toEqual([])
    // Priya came to all three.
    d.submissions.push(submissionRow('p1', 'a1', 'priya', 'needs_review'), submissionRow('p3', 'a3', 'priya', 'needs_review'))
    expect(dueCertificates(scoreBatch(d, NOW)).map((s) => s.member.id)).toEqual(['priya'])
    expect(mine(d, 'priya').rule).toBe('To graduate, send all but 1 of the assignments and come to 60% of the lives.')
    // With attendance not asked, the phone is not told a number.
    rule(d, {})
    expect(mine(d, 'rohan').attendance).toBeNull()
  })

  it('with attendance asked, gives nothing while a class is still being counted for that student', () => {
    // Five missions, 75% of the lives asked. Sneha came to all five; Priya to the first three. Mission 5's
    // Zoom file is saved, with one name on it nobody has linked yet ("Galaxy S21").
    const d = batch()
    d.batch = { ...d.batch, mission_count: 5, certificate: { look: 'classic' } }
    rule(d, { min_attendance_pct: 75 })
    d.missions = d.missions.slice(0, 5).map((m) => ({ ...m, recorded: true }))
    d.assignments = [1, 2, 3, 4, 5].map((n) => assignmentRow(`a${n}`, `m${n}`))
    const seen = d.attendance.find((a) => a.member_id === 'sneha' && a.mission_id === 'm5')!
    d.attendance = [
      ...d.attendance.filter((a) => (a.member_id === 'sneha' && Number(a.mission_id.slice(1)) <= 5) || (a.member_id === 'priya' && Number(a.mission_id.slice(1)) <= 3)),
      { ...seen, id: '5-unlinked', member_id: null, zoom_name: 'Galaxy S21', matched_by: null },
    ]
    sendAll(d, 'priya', 'passed')
    sendAll(d, 'sneha', 'passed')
    const end = new Date(live(5)).getTime() + 120 * 60_000
    const due = (now: number) => dueCertificates(scoreBatch(d, now)).map((s) => s.member.id)

    // Three hours on, mission 5 is not held against Priya yet: 3 of 4 lives reads 75%. That is not her answer.
    const soon = end + 3 * HOUR
    expect(of(d, 'priya', soon).progress).toMatchObject({ attended: 3, past: 4 })
    expect(of(d, 'priya', soon).progress.missions[4]!.state).toBe('pending')
    expect(of(d, 'priya', soon).graduation).toMatchObject({ left: 0, attendance_ok: true, ready: false, blocked: 'course' })
    // Every class has run: the phone is told it is the counting that is awaited, not a class to come.
    expect(mine(d, 'priya', soon)).toMatchObject({ blocked: 'course', counting: true })
    expect(stageOf(of(d, 'priya', soon))).not.toBe('ready')
    expect(due(soon)).toEqual(['sneha'])
    // The admin is told what the phone is told: nothing is left to send, and the last class is still being counted.
    expect(memberOut(of(d, 'priya', soon))).toMatchObject({ stage: 'on_way', work_done: 5, work_needed: 5, waits_for: null, counting: true })
    expect(memberOut(of(d, 'sneha', soon))).toMatchObject({ stage: 'ready', counting: false })
    expect(overviewOf(d, soon, false).graduation).toMatchObject({ waiting: 1, counting: 1 })
    // Marking the batch finished does not hurry it: the two days end by themselves.
    d.batch = { ...d.batch, status: 'finished' }
    expect(due(soon)).toEqual(['sneha'])
    d.batch = { ...d.batch, status: 'active' }
    // Two days on it counts: 3 of 5 is 60%, and she is told so.
    const later = end + 49 * HOUR
    expect(of(d, 'priya', later).progress).toMatchObject({ attended: 3, past: 5 })
    expect(of(d, 'priya', later).graduation).toMatchObject({ attendance_ok: false, ready: false, blocked: 'attendance' })
    expect(mine(d, 'priya', later)).toMatchObject({ blocked: 'attendance', counting: false })
    expect(memberOut(of(d, 'priya', later)).counting).toBe(false)
    expect(overviewOf(d, later, false).graduation.counting).toBe(0)
    expect(due(later)).toEqual(['sneha'])

    // The same in the half hour after the class, with nothing left to link.
    d.attendance = d.attendance.filter((a) => a.member_id)
    expect(of(d, 'priya', end + 10 * 60_000).progress.missions[4]!.state).toBe('live')
    expect(of(d, 'priya', end + 10 * 60_000).graduation.blocked).toBe('course')
    expect(due(end + 10 * 60_000)).toEqual(['sneha'])
    expect(of(d, 'priya', end + 40 * 60_000).graduation.blocked).toBe('attendance')
    // Someone above the line whichever way the last class goes still gets theirs once it counts.
    rule(d, { min_attendance_pct: 60 })
    expect(due(end + 10 * 60_000)).toEqual(['sneha'])
    expect(due(end + 40 * 60_000).sort()).toEqual(['priya', 'sneha'])
    // A class nobody ever recorded holds a running batch back, and a finished one no longer.
    d.missions = d.missions.map((m, i) => (i === 3 ? { ...m, recorded: false } : m))
    expect(due(later)).toEqual([])
    d.batch = { ...d.batch, status: 'finished' }
    expect(due(later).sort()).toEqual(['priya', 'sneha'])
  })

  it('with attendance asked, a batch marked finished still waits two days for a class whose attendance is not saved yet', () => {
    // Five missions, 75% asked. Priya came to three of the first four; the last class has just ended and
    // nothing is saved for it. The admin marks the batch finished that evening.
    const d = batch()
    d.batch = { ...d.batch, mission_count: 5, status: 'finished', certificate: { look: 'classic' } }
    rule(d, { min_attendance_pct: 75 })
    d.missions = d.missions.slice(0, 5).map((m, i) => ({ ...m, recorded: i < 4 }))
    d.assignments = [1, 2, 3, 4, 5].map((n) => assignmentRow(`a${n}`, `m${n}`))
    d.attendance = d.attendance.filter(
      (a) => (a.member_id === 'sneha' && Number(a.mission_id.slice(1)) <= 4) || (a.member_id === 'priya' && Number(a.mission_id.slice(1)) <= 3),
    )
    sendAll(d, 'priya', 'passed')
    sendAll(d, 'sneha', 'passed')
    const start = new Date(live(5)).getTime()
    const end = start + 120 * 60_000
    const due = (now: number) => dueCertificates(scoreBatch(d, now)).map((s) => s.member.id).sort()

    // Five minutes after the class, 3 of 4 reads 75% for Priya. "Not saved yet" is not "never recorded": nobody
    // is given a certificate on a number the class may still change, while it is on or for two days after.
    for (const now of [start + 10 * 60_000, end + 5 * 60_000, end + 47 * HOUR]) {
      expect(of(d, 'priya', now).progress).toMatchObject({ attended: 3, past: 4 })
      expect(of(d, 'priya', now).graduation).toMatchObject({ left: 0, attendance_ok: true, ready: false, blocked: 'course' })
      expect(due(now)).toEqual([])
      // Both sides are told it is the counting that is awaited.
      expect(mine(d, 'priya', now)).toMatchObject({ blocked: 'course', counting: true })
      expect(memberOut(of(d, 'priya', now)).counting).toBe(true)
      expect(overviewOf(d, now, false).graduation.counting).toBe(2)
    }
    // The file is saved the next morning: 3 of 5 is 60%, and she is told so. Sneha came to four of five.
    const saved = { ...d, missions: d.missions.map((m) => ({ ...m, recorded: true })) }
    expect(of(saved, 'priya', end + 12 * HOUR).graduation).toMatchObject({ attendance_ok: false, blocked: 'attendance' })
    expect(dueCertificates(scoreBatch(saved, end + 12 * HOUR)).map((s) => s.member.id)).toEqual(['sneha'])
    // Nobody ever saves it: after the two days a finished batch stops waiting, as it must (a running one never does).
    expect(due(end + 48 * HOUR)).toEqual(['priya', 'sneha'])
    expect(overviewOf(d, end + 48 * HOUR, false).graduation.counting).toBe(0)
    d.batch = { ...d.batch, status: 'active' }
    expect(due(end + 48 * HOUR)).toEqual([])
    d.batch = { ...d.batch, status: 'finished' }
    // A class that had not begun when the batch was marked finished is not waited for: closing early is the admin's call.
    expect(due(start - HOUR)).toEqual(['priya', 'sneha'])
    // And without attendance in the rule, nothing here waits for a class at all.
    rule(d, {})
    expect(due(end + 5 * 60_000)).toEqual(['priya', 'sneha'])
  })

  it('never gives one twice and never gives back what an admin took', () => {
    const d = course()
    sendAll(d, 'priya')
    sendAll(d, 'sneha')
    d.certificates = [certificateOf('priya'), certificateOf('sneha', { id: 'c2', number: 'WPM-0043', revoked_at: '2026-12-12T00:00:00.000Z' })]
    expect(dueCertificates(scoreBatch(d, NOW))).toEqual([])
    expect(memberOut(of(d, 'priya'))).toMatchObject({ stage: 'graduated', waits_for: null, certificate: { number: 'WPM-0042', revoked_at: null } })
    expect(memberOut(of(d, 'sneha'))).toMatchObject({ stage: 'taken_back', waits_for: null })
    // A certificate stands whatever happens afterwards: a redo, a new assignment, a stricter rule.
    d.submissions = []
    d.assignments.push(assignmentRow('a4', null, { due_at: '2026-12-31T18:29:00.000Z' }))
    rule(d, { work: 'passed', min_attendance_pct: 100, paid_only: true })
    expect(stageOf(of(d, 'priya'))).toBe('graduated')
    expect(mine(d, 'priya')).toMatchObject({ blocked: null, name_fix_left: true })
    expect(mine(d, 'priya').certificate).toMatchObject({ number: 'WPM-0042', code: 'ABCDEFGH23', name: 'Priya Shah' })
    // Taken back: said as it is, with no name left to fix.
    expect(mine(d, 'sneha')).toMatchObject({ blocked: null, name_fix_left: false })
    expect(mine(d, 'sneha').certificate!.revoked_at).not.toBeNull()
    d.certificates[0] = certificateOf('priya', { name_fixes: 1, name_before: 'PRIYA SHAH' })
    expect(mine(d, 'priya').name_fix_left).toBe(false)
    // A certificate printed with no name at all (a list row that had none) can always be given one.
    d.certificates[0] = certificateOf('priya', { name: 'Student 3210', name_fixes: 1 })
    expect(mine(d, 'priya').name_fix_left).toBe(true)
    // Only that stand-in. A name the coach wrote that could not be typed on the phone is still a name:
    // it can be changed once, like any other, and not again.
    for (const written of ['Priya Shah 2', 'Priya Shah (Pune)', 'Priya, Gold & Co', 'P']) {
      d.certificates[0] = certificateOf('priya', { name: written })
      expect(mine(d, 'priya').name_fix_left, written).toBe(true)
      d.certificates[0] = certificateOf('priya', { name: written, name_fixes: 1, name_before: 'Priya Shah' })
      expect(mine(d, 'priya').name_fix_left, written).toBe(false)
    }
  })

  it('sorts the rest into close, on the way and behind', () => {
    const d = course()
    // Deadlines a long way off: nobody is behind.
    d.assignments = d.assignments.map((a) => ({ ...a, due_at: '2027-01-31T18:29:00.000Z' }))
    d.submissions.push(submissionRow('p1', 'a1', 'priya', 'needs_review'))
    expect(stageOf(of(d, 'priya'))).toBe('close')
    expect(stageOf(of(d, 'rohan'))).toBe('on_way')
    d.assignments[1] = { ...d.assignments[1]!, due_at: '2026-12-01T18:29:00.000Z' }
    expect(stageOf(of(d, 'priya'))).toBe('behind')
    expect(overdueCount(d, 'priya', NOW)).toBe(1)
    // A send waiting for a check is not overdue; one sent back is.
    d.submissions.push(submissionRow('p2', 'a2', 'priya', 'ai_checking'))
    expect(overdueCount(d, 'priya', NOW)).toBe(0)
    d.submissions[1] = { ...d.submissions[1]!, status: 'needs_redo' }
    expect(overdueCount(d, 'priya', NOW)).toBe(1)
  })

  it('is not behind for work that waits for the coach, also when the rule asks for a pass', () => {
    const d = course()
    rule(d, { work: 'passed' })
    // Everything sent on time; each send waits for the coach's own check, and every deadline has passed.
    sendAll(d, 'priya', 'needs_review')
    expect(of(d, 'priya').graduation).toMatchObject({ done: 0, left: 3, ready: false })
    expect(overdueCount(d, 'priya', NOW)).toBe(0)
    expect(stageOf(of(d, 'priya'))).toBe('on_way')
    expect(memberOut(of(d, 'priya'))).toMatchObject({ work_done: 0, work_needed: 3, stage: 'on_way' })
    // Still being checked by the AI: the same.
    d.submissions[0] = { ...d.submissions[0]!, status: 'ai_checking' }
    expect(overdueCount(d, 'priya', NOW)).toBe(0)
    // Sent back, or never sent: that is theirs to do, and late.
    d.submissions[0] = { ...d.submissions[0]!, status: 'needs_redo' }
    expect(overdueCount(d, 'priya', NOW)).toBe(1)
    expect(stageOf(of(d, 'priya'))).toBe('behind')
    expect(overdueCount(d, 'sneha', NOW)).toBe(3)
  })

  it('holds nothing against someone for work that was due before they joined', () => {
    const d = course()
    // Joined two days ago: every deadline is theirs, four days from that day.
    d.members = d.members.map((m) => (m.id === 'rohan' ? { ...m, created_at: new Date(NOW - 2 * 24 * HOUR).toISOString() } : m))
    expect(overdueCount(d, 'rohan', NOW)).toBe(0)
    expect(overdueCount(d, 'priya', NOW)).toBe(3)
    expect(stageOf(of(d, 'rohan'))).toBe('on_way')
    // ... and their points are out of what they could have earned. Their own row always counts
    // (Zoom saw them at mission 1, where they left early); the two lives before they came do not.
    expect(of(d, 'rohan').progress).toMatchObject({ points: 300, possible: 400, past: 1, attended: 1 })
    expect(of(d, 'rohan').progress.missions.map((m) => m.state)).toEqual(['left', 'before', 'before'])
    expect(of(d, 'priya').progress.work.due).toBe(3)
    expect(of(d, 'rohan').progress.work.due).toBe(0)
  })

  it('lists what is left in the order students meet it: by mission, then the monthly ones by date', () => {
    const d = course()
    d.assignments = [
      assignmentRow('late', null, { due_at: '2026-12-31T18:29:00.000Z' }),
      assignmentRow('a3', 'm3'),
      assignmentRow('soon', null, { due_at: '2026-11-30T18:29:00.000Z' }),
      assignmentRow('a1', 'm1'),
    ]
    expect(orderedAssignments(d).map((a) => a.id)).toEqual(['a1', 'a3', 'soon', 'late'])
    expect(mine(d, 'priya').missing.map((m) => [m.assignment_id, m.mission_number])).toEqual([
      ['a1', 1],
      ['a3', 3],
      ['soon', null],
      ['late', null],
    ])
    // A batch with no assignment at all graduates nobody.
    d.assignments = []
    expect(of(d, 'priya').graduation).toMatchObject({ total: 0, needed: 0, ready: false })
    expect(mine(d, 'priya')).toMatchObject({ total: 0, pct: 0, blocked: null })
  })

  it('reads "everything is sent, the answer is awaited" only when there is truly nothing to send', () => {
    const g = { total: 3, left: 1, blocked: null } as Parameters<typeof studentBlocked>[0]
    expect(studentBlocked(g, false, 0)).toBe('checking')
    expect(studentBlocked(g, false, 1)).toBeNull()
    expect(studentBlocked(g, true, 0)).toBeNull()
    expect(studentBlocked({ ...g, total: 0 }, false, 0)).toBeNull()
    expect(studentBlocked({ ...g, left: 0, blocked: 'unpaid' }, false, 0)).toBe('coach')
    expect(studentBlocked({ ...g, left: 0, blocked: 'design' }, false, 0)).toBe('coach')
    expect(studentBlocked({ ...g, left: 0, blocked: 'course' }, false, 0)).toBe('course')
  })
})

describe('what needs the admin', () => {
  it('names each thing once, most pressing first', () => {
    const d = course()
    d.batch = { ...d.batch, paid_sync_error: 'The sheet is private.', certificate: {} }
    // Mission 3 ran weeks ago and has no attendance in.
    d.missions = d.missions.map((m, i) => (i === 2 ? { ...m, recorded: false } : m))
    d.attendance.push(
      { id: 'u1', mission_id: 'm1', member_id: null, zoom_name: 'Redmi Note 9', zoom_email: null, joined_at: live(1), left_at: live(1), minutes: 30, stayed_to_end: false, matched_by: null, by_hand: false },
      { id: 'u2', mission_id: 'm2', member_id: null, zoom_name: 'iPhone', zoom_email: null, joined_at: live(2), left_at: live(2), minutes: 30, stayed_to_end: false, matched_by: null, by_hand: false },
      { id: 'u3', mission_id: 'm2', member_id: null, zoom_name: 'IPC Host', zoom_email: null, joined_at: live(2), left_at: live(2), minutes: 30, stayed_to_end: false, matched_by: 'ignored', by_hand: false },
    )
    sendAll(d, 'priya')
    d.submissions[0] = { ...d.submissions[0]!, submitted_at: new Date(NOW - 9 * 24 * HOUR - HOUR).toISOString() }
    d.members.push({ ...d.members[0]!, id: 'neha', name: 'Neha Rao', phone_norm: '9123456780', email: null, source: 'self', paid: false, created_at: new Date(NOW - 24 * HOUR).toISOString() })
    const scored = scoreBatch(d, NOW)
    expect(needsOf(d, scored, 2, NOW)).toEqual([
      { kind: 'list_error', count: 1, missions: [], reason: 'The sheet is private.', days: null },
      { kind: 'no_attendance', count: 1, missions: [3], reason: null, days: null },
      { kind: 'to_link', count: 2, missions: [1, 2], reason: null, days: null },
      { kind: 'to_check', count: 3, missions: [], reason: null, days: 9 },
      { kind: 'finished', count: 1, missions: [], reason: 'design', days: null },
      { kind: 'at_risk', count: 2, missions: [], reason: null, days: null },
      { kind: 'self_joined', count: 1, missions: [], reason: null, days: null },
    ])
    // Nothing to do is an empty list, not a list of zeros.
    expect(needsOf(course(), scoreBatch(course(), NOW), 0, NOW)).toEqual([])
    // While the course runs, a live that ended an hour ago is not "no attendance yet": Zoom brings it by
    // itself, and This week's Attendance step is asking meanwhile.
    const fresh = course()
    fresh.missions = fresh.missions.map((m, i) => (i === 1 ? { ...m, recorded: false } : m))
    const justOver = new Date(live(2)).getTime() + 3 * HOUR
    expect(needsOf(fresh, scoreBatch(fresh, justOver), 0, justOver).map((n) => n.kind)).not.toContain('no_attendance')
    expect(needsOf(fresh, scoreBatch(fresh, justOver + HOUR), 0, justOver + HOUR).map((n) => n.kind)).toContain('no_attendance')
  })

  it('asks for the last class’s attendance the minute it ends: its step is no longer on This week', () => {
    const d = course()
    d.missions = d.missions.map((m, i) => (i === 2 ? { ...m, recorded: false } : m))
    const end = new Date(live(3)).getTime() + 120 * 60_000
    const asked = (now: number) => needsOf(d, scoreBatch(d, now), 0, now).find((n) => n.kind === 'no_attendance') ?? null
    // Still on: nothing to ask.
    expect(asked(end - 60_000)).toBeNull()
    expect(asked(end)).toMatchObject({ count: 1, missions: [3] })
    expect(asked(end + 30 * 60_000)).toMatchObject({ count: 1, missions: [3] })
    // Once it is in, the row goes.
    d.missions = d.missions.map((m) => ({ ...m, recorded: true }))
    expect(asked(end + 30 * 60_000)).toBeNull()
  })
})

describe('a removed student', () => {
  it('is in no score, rank or count, though loaded for the Removed list -- and keeps the certificate they hold', () => {
    const d = course()
    sendAll(d, 'rohan')
    d.members = d.members.map((m) => (m.id === 'rohan' ? { ...m, archived_at: '2026-12-01T00:00:00.000Z' } : m))
    d.certificates = [certificateOf('rohan', { name: 'Rohan Verma' })]
    const scored = scoreBatch(d, NOW)
    expect(scored.map((s) => s.member.id).sort()).toEqual(['priya', 'sneha'])
    expect(scored.map((s) => s.rank).sort()).toEqual([1, 2])
    expect(dueCertificates(scored)).toEqual([])
    expect(memberOut(of(d, 'priya')).removed_at).toBeNull()
    // Nothing here takes the certificate away: the row is still the batch's.
    expect(d.certificates).toHaveLength(1)
  })
})

describe('a certificate, ready to draw', () => {
  const full: CertificateFull = {
    id: 'f3430000-0000-4000-8000-0000000000c1',
    company_id: 'c',
    batch_id: 'b7',
    member_id: 'f3430000-0000-4000-8000-0000000000d1',
    member_name: 'PRIYA SHAH',
    member_removed: false,
    number: 'WPM-0042',
    code: 'ABCDEFGH23',
    name: 'Priya Shah',
    program_name: 'Wedding Photography Mastery',
    batch_name: 'Batch 7',
    issued_at: '2026-12-10T10:00:00.000Z',
    name_fixes: 0,
    name_before: null,
    revoked_at: null,
    revoke_reason: null,
    revoked_by_name: null,
    design: { look: 'royal', accent: '#AA3300', title: 'Certificate of Mastery', logo: 'javascript:alert(1)' },
    studio: 'Asha Studio',
  }

  it('carries the certificate, the design and where to check it -- and nothing about the person', () => {
    const doc = stCertificateDoc.parse(certificateDoc({ APP_URL: 'https://app.test/' }, full))
    expect(doc.verify_url).toBe('https://app.test/c/ABCDEFGH23')
    expect(Object.keys(doc).sort()).toEqual(['batch_name', 'certificate', 'design', 'program_name', 'studio', 'verify_url'])
    expect(Object.keys(doc.certificate).sort()).toEqual(['code', 'id', 'issued_at', 'name', 'number', 'revoked_at'])
    // A stored design that no longer reads is drawn as the plain one, never refused.
    expect(doc.design).toMatchObject({ look: 'classic', title: 'Certificate of Completion', logo: null })
    const good = certificateDoc({ APP_URL: '' }, { ...full, design: { look: 'royal', accent: '#AA3300', title: 'Certificate of Mastery' } })
    expect(good.design).toMatchObject({ look: 'royal', accent: '#aa3300', title: 'Certificate of Mastery', show_qr: true })
    expect(good.verify_url).toBe('https://studioautopilot.in/c/ABCDEFGH23')
    expect(verifyUrl({ APP_URL: 'https://x.in///' }, 'K2')).toBe('https://x.in/c/K2')
  })

  it('tells the admin when the student changed the name themselves, and only then', () => {
    expect(certificateRow(full)).toMatchObject({ member_name: 'PRIYA SHAH', name: 'Priya Shah', name_before: null })
    expect(certificateRow({ ...full, name_fixes: 1, name_before: 'PRIYA SHAH' }).name_before).toBe('PRIYA SHAH')
    // Left behind by an older change with no correction counted: not shown as one.
    expect(certificateRow({ ...full, name_fixes: 0, name_before: 'PRIYA SHAH' }).name_before).toBeNull()
  })

  it('tells the admin why a certificate was taken back and by whom -- and nobody else, and only while it is', () => {
    const taken = { ...full, revoked_at: '2026-12-12T08:00:00.000Z', revoke_reason: 'Given by mistake, fee is pending', revoked_by_name: 'Asha Rao' }
    expect(certificateRow(taken)).toMatchObject({ revoke_reason: 'Given by mistake, fee is pending', revoked_by_name: 'Asha Rao' })
    expect(certificateRow(full)).toMatchObject({ revoke_reason: null, revoked_by_name: null })
    // A reason left on a row that stands again is not shown as if it still applied.
    expect(certificateRow({ ...taken, revoked_at: null })).toMatchObject({ revoke_reason: null, revoked_by_name: null })
    // What a student or the public check page is sent holds neither.
    const text = JSON.stringify(certificateDoc({ APP_URL: 'https://app.test/' }, taken))
    expect(text).not.toContain('fee is pending')
    expect(text).not.toContain('Asha Rao')
  })

  it('stores a name without what cannot be seen', () => {
    expect(tidyName('  Priya \u0000 Shah\u200b\ufeff ')).toBe('Priya Shah')
    expect(tidyName('Neha\tRao\nIyer')).toBe('Neha Rao Iyer')
    // Joiners inside Indian scripts are part of the spelling and stay.
    expect(tidyName('क्\u200dष')).toBe('क्\u200dष')
    expect(tidyName('\u200b\u200b')).toBe('')
    // What a paste can bring along unseen: direction marks, a soft hyphen, a blank "letter".
    expect(tidyName('\u202bPriya\u202c \u2066Shah\u2069\u200e')).toBe('Priya Shah')
    expect(tidyName('Pri\u00adya\ufe0f')).toBe('Priya')
    expect(tidyName('\u3164\u3164 \u2060')).toBe('')
  })
})

describe('counts that start again each India day', () => {
  it('count up to a limit, start from what is already known, and can give one back', () => {
    const c = new DayCounts()
    expect([c.take('k', 2, 0, '2026-12-22'), c.take('k', 2, 0, '2026-12-22'), c.take('k', 2, 0, '2026-12-22')]).toEqual([true, true, false])
    c.release('k', '2026-12-22')
    expect(c.take('k', 2, 0, '2026-12-22')).toBe(true)
    // The database already shows three today: the count starts there, whatever this process remembers.
    expect(c.take('fresh', 3, 3, '2026-12-22')).toBe(false)
    expect(c.take('fresh', 4, 3, '2026-12-22')).toBe(true)
    expect(c.get('fresh', '2026-12-22')).toBe(4)
    // A new India day starts every count again.
    expect(c.get('k', '2026-12-23')).toBe(0)
    expect(c.take('k', 2, 0, '2026-12-23')).toBe(true)
  })

  it('go by the India day, not the server’s', () => {
    // 22 Dec 20:00 UTC is already 23 Dec in India.
    expect(indiaDayOf('2026-12-22T20:00:00Z')).toBe('2026-12-23')
    expect(indiaDayOf('2026-12-22T18:29:59Z')).toBe('2026-12-22')
    expect(new Date(indiaMidnight('2026-12-23')).toISOString()).toBe('2026-12-22T18:30:00.000Z')
  })
})
