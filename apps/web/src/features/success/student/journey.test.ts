import { describe, expect, it } from 'vitest'
import { certificateName, countingMission, figuresOf, isRealName, journeyOf, leftOf, meCertificateLine, monthlyGroups, ownName, printedAs, sendQueue, sentLine, serverIsOld, tileOf } from './journey'
import { certificate, graduation, ist, istMs, mission, state, sub, toDo, work } from './test-state'

const NOW = istMs('2026-12-22', '18:00')

describe('the journey card', () => {
  it('counts down to graduating', () => {
    expect(journeyOf(state())).toMatchObject({ kind: 'going', ring: { pct: 58, done: 7, needed: 12 }, headline: '5 assignments to graduate', coach: null })
    expect(journeyOf(state({ graduation: graduation({ done: 11, left: 1, pct: 91 }) })).headline).toBe('1 to go. Almost there.')
  })

  it('says why the certificate waits once everything is sent, in the spec’s words', () => {
    const all = { done: 12, left: 0, pct: 100 }
    const of = (blocked: 'course' | 'checking' | 'coach' | 'attendance' | null, more = {}) => journeyOf(state({ graduation: graduation({ ...all, blocked, ...more }) }))
    expect(of('course')).toMatchObject({ kind: 'waiting', headline: null, line: 'All sent so far. Your certificate comes after the last live class.', coach: null })
    expect(of('checking').line).toBe('Checking your last assignment. Your certificate comes right after.')
    expect(of('coach')).toMatchObject({ line: 'You have sent everything. Your coach is confirming your certificate.', coach: 'confirm' })
    expect(of('attendance', { attendance: { came: 5, of: 12, need: 9 } })).toMatchObject({
      line: 'All sent. You joined 5 of 12 live classes. The certificate needs 9.',
      coach: 'attendance',
    })
    // Everything met, the certificate minutes away: still a sentence that says what happens next.
    expect(of(null)).toMatchObject({ kind: 'waiting', headline: 'All sent', ring: { pct: 100 } })
    expect(of(null).line).toMatch(/being made/)
  })

  it('once the last live class is over, waits for its attendance, not for a class', () => {
    const all = { done: 12, left: 0, pct: 100, blocked: 'course' as const, attendance: { came: 9, of: 11, need: 9 } }
    const counting = state({ graduation: graduation({ ...all, counting: true }) })
    expect(journeyOf(counting)).toMatchObject({
      kind: 'waiting',
      ring: { pct: 100 },
      headline: null,
      line: "All sent. Your certificate comes once the last class's attendance is counted.",
      coach: null,
    })
    expect(meCertificateLine(counting)).toBe("All sent. Your certificate comes once the last class's attendance is counted.")
    expect(sentLine(counting, 'x')).toBe("12 of 12. All sent. Your certificate comes once the last class's attendance is counted.")
    // A class still to come (the server does not say "counting"): the old sentence stands, attendance asked or not.
    expect(journeyOf(state({ graduation: graduation(all) })).line).toBe('All sent so far. Your certificate comes after the last live class.')
  })

  it('where an assignment counts once it has passed: all sent and waiting is "being checked", never work to do', () => {
    // Three assignments, all sent; one has passed and two wait. The server says so with `checking` and nothing missing.
    const waits = state({ graduation: graduation({ total: 3, needed: 3, done: 1, left: 2, pct: 33, missing: [], blocked: 'checking' }) })
    expect(journeyOf(waits)).toEqual({
      kind: 'waiting',
      // The ring stays where it truly is: "1 of 3" is not drawn inside a full circle.
      ring: { pct: 33, done: 1, needed: 3 },
      headline: null,
      line: 'All sent. 2 assignments are being checked.',
      coach: null,
    })
    const none = state({ graduation: graduation({ total: 3, needed: 3, done: 0, left: 3, pct: 0, missing: [], blocked: 'checking' }) })
    expect(journeyOf(none)).toMatchObject({ kind: 'waiting', ring: { pct: 0, done: 0, needed: 3 }, line: 'All sent. 3 assignments are being checked.' })
    expect(journeyOf(state({ graduation: graduation({ total: 3, needed: 3, done: 2, left: 1, pct: 66, blocked: 'checking' }) })).line).toBe('All sent. 1 assignment is being checked.')
    // Something still to send is still "to graduate".
    const toSend = state({ graduation: graduation({ total: 3, needed: 3, done: 1, left: 2, pct: 33, blocked: null }) })
    expect(journeyOf(toSend)).toMatchObject({ kind: 'going', headline: '2 assignments to graduate' })
  })

  it('where an assignment counts once it has passed: tells what is theirs to send from what is being checked', () => {
    // Three assignments, none passed yet. One is sent and waits for its check; the server lists the other two as theirs.
    const sent = work(1, { submission: sub('needs_review') })
    const mixed = state({ graduation: graduation({ total: 3, needed: 3, done: 0, left: 3, pct: 0, missing: [toDo(2), toDo(3)] }) })
    expect(leftOf(mixed.graduation)).toEqual({ toSend: 2, checked: 1 })
    // Not "3 assignments to graduate": one of the three is done as far as the student can do it.
    expect(journeyOf(mixed)).toMatchObject({ kind: 'going', ring: { pct: 0, done: 0, needed: 3 }, headline: '2 to send · 1 being checked', line: null })
    expect(meCertificateLine(mixed)).toBe('2 to send · 1 being checked')
    // Under "Sent", right after that send: never "0 of 3 · 3 to go".
    expect(sentLine(mixed, sent.id)).toBe('2 to send · 1 being checked')
    // One passed, one waiting, one to send.
    const one = state({ graduation: graduation({ total: 3, needed: 3, done: 1, left: 2, pct: 33, missing: [toDo(3)] }) })
    expect(journeyOf(one).headline).toBe('1 to send · 1 being checked')
    expect(sentLine(one, sent.id)).toBe('1 to send · 1 being checked')

    // Where a send counts the moment it is sent, nothing in the count is ever "being checked".
    expect(leftOf(state().graduation)).toEqual({ toSend: 5, checked: 0 })
    expect(meCertificateLine(state())).toBe('5 to go')
    expect(sentLine(state({ graduation: graduation({ done: 8, left: 4, pct: 66 }) }), sent.id)).toBe('8 of 12 · 4 to go')
    // Three of four are asked and three wait for their check: the fourth may be missed, so nothing more is theirs to send.
    const spare = state({ graduation: graduation({ total: 4, needed: 3, done: 0, left: 3, pct: 0, missing: [toDo(4)] }) })
    expect(leftOf(spare.graduation)).toEqual({ toSend: 0, checked: 3 })
    // But the fourth is open and unsent, and Home's next step says "Send Mission 4's assignment": never "All sent" above it.
    expect(journeyOf(spare)).toMatchObject({ kind: 'waiting', headline: null, line: '3 assignments are being checked.' })
    expect(meCertificateLine(spare)).toBe('3 assignments are being checked.')
    expect(sentLine(spare, 'x')).toBe('3 assignments are being checked.')
    // One that has not opened yet is nothing they could have sent: all that can be sent is.
    const later = state({ graduation: graduation({ total: 4, needed: 3, done: 0, left: 3, pct: 0, missing: [{ ...toDo(4), open: false }] }) })
    expect(journeyOf(later).line).toBe('All sent. 3 assignments are being checked.')
  })

  it('where an assignment may be missed: never "All sent" while one is still open and unsent', () => {
    // Three assignments, one may be missed. Two are sent (they count the moment they are sent); the third is open.
    const enough = (over: Parameters<typeof graduation>[0] = {}) =>
      state({ graduation: graduation({ total: 3, needed: 2, done: 2, left: 0, pct: 100, missing: [toDo(3)], ...over }) })
    expect(journeyOf(enough({ blocked: 'course' }))).toMatchObject({
      kind: 'waiting',
      ring: { pct: 100 },
      headline: null,
      line: 'You have sent enough. Your certificate comes after the last live class.',
    })
    expect(journeyOf(enough({ blocked: 'course', counting: true })).line).toBe("You have sent enough. Your certificate comes once the last class's attendance is counted.")
    expect(journeyOf(enough({ blocked: 'coach' }))).toMatchObject({ line: 'You have sent enough. Your coach is confirming your certificate.', coach: 'confirm' })
    expect(journeyOf(enough({ blocked: 'attendance', attendance: { came: 3, of: 5, need: 4 } }))).toMatchObject({
      line: 'You have sent enough. You joined 3 of 5 live classes. The certificate needs 4.',
      coach: 'attendance',
    })
    // The certificate is minutes away.
    expect(journeyOf(enough())).toMatchObject({ kind: 'waiting', headline: 'Enough sent', line: 'Your certificate is being made. Look again in a little while.' })
    // A check still running on the last one sent says nothing about "all".
    expect(journeyOf(enough({ blocked: 'checking' })).line).toBe('Checking your last assignment. Your certificate comes right after.')
    // The same words on Me and under "Sent".
    expect(meCertificateLine(enough({ blocked: 'course' }))).toBe('You have sent enough. Your certificate comes after the last live class.')
    expect(sentLine(enough({ blocked: 'course' }), 'x')).toBe('2 of 2. You have sent enough. Your certificate comes after the last live class.')
    // No sentence of this state says "all" or "everything".
    for (const blocked of ['course', 'coach', 'attendance', null] as const) {
      const j = journeyOf(enough({ blocked, attendance: { came: 3, of: 5, need: 4 } }))
      expect(`${j.headline ?? ''} ${j.line ?? ''}`).not.toMatch(/all sent|everything/i)
    }
    // The spare one not open yet, or sent after all: everything that can be sent is, and the words say so.
    expect(journeyOf(enough({ blocked: 'course', missing: [{ ...toDo(3), open: false }] })).line).toBe('All sent so far. Your certificate comes after the last live class.')
    expect(journeyOf(enough({ blocked: 'course', done: 3, missing: [] })).line).toBe('All sent so far. Your certificate comes after the last live class.')
    expect(journeyOf(enough({ done: 3, missing: [] })).headline).toBe('All sent')
  })

  it('says the Certificate row on Me in one short line', () => {
    expect(meCertificateLine(state({ graduation: graduation({ done: 12, left: 0, pct: 100, certificate: certificate() }) }))).toBe('WPM-0042')
    expect(meCertificateLine(state({ graduation: graduation({ done: 12, left: 0, pct: 100, blocked: 'coach' }) }))).toBe('You have sent everything. Your coach is confirming your certificate.')
    expect(meCertificateLine(state({ graduation: graduation({ certificate: certificate({ revoked_at: ist('2026-12-22') }) }) }))).toBe('Your coach has taken back your certificate.')
    expect(meCertificateLine(state({ graduation: graduation({ total: 0, done: 0, needed: 0, left: 0, pct: 0 }) }))).toBe('Your certificate is not ready yet.')
  })

  it('says the line under "Sent" from the same count', () => {
    const a = work(9, { submission: sub('needs_review') })
    const g = (over: Parameters<typeof graduation>[0]) => state({ graduation: graduation(over) })
    expect(sentLine(g({ done: 8, left: 4, pct: 66 }), a.id)).toBe('8 of 12 · 4 to go')
    // The last one, while its check runs.
    expect(sentLine(g({ done: 12, left: 0, pct: 100, blocked: 'checking' }), a.id)).toBe('12 of 12. We are checking it. Your certificate comes right after.')
    expect(sentLine(g({ done: 12, left: 0, pct: 100, blocked: 'course' }), a.id)).toBe('12 of 12. All sent so far. Your certificate comes after the last live class.')
    // Counts once passed, everything sent: nothing is "to go".
    expect(sentLine(g({ total: 3, needed: 3, done: 1, left: 2, pct: 33, blocked: 'checking' }), a.id)).toBe('All sent. 2 assignments are being checked.')
    // The server still lists this one as theirs to do.
    const listed = g({ missing: [{ assignment_id: a.id, title: a.title, mission_number: 9, state: 'redo', open: true }] })
    expect(sentLine(listed, a.id)).toBe('It counts once it passes.')
    // Nothing is counted on an old server, or in a batch with no assignment.
    expect(sentLine(g({ rule: '', total: 0, done: 0, needed: 0, left: 0, pct: 0 }), a.id)).toBeNull()
    expect(sentLine(g({ total: 0, done: 0, needed: 0, left: 0, pct: 0 }), a.id)).toBeNull()
  })

  it('never takes "Student 2210" for a person’s name', () => {
    expect(isRealName('Priya Nair')).toBe(true)
    expect(isRealName('प्रिया नायर')).toBe(true)
    expect(isRealName('Student 2210')).toBe(false)
    // What a sheet row without a name was called before the last four digits were added.
    expect(isRealName('Student')).toBe(false)
    expect(isRealName('')).toBe(false)
    // A name the coach typed is the student's name, even one that could not be printed as it is.
    expect(isRealName('Priya Nair 2')).toBe(true)
    expect(ownName({ name: 'Priya Nair 2' })).toBe('Priya Nair 2')
    expect(ownName({ name: 'Student 2210' })).toBeNull()
    expect(ownName({ name: 'Student' })).toBeNull()
    expect(certificateName(state({ graduation: graduation({ certificate: certificate() }) }))).toBe('Priya Nair')
    expect(certificateName(state({ graduation: graduation({ certificate: certificate({ name: 'Student 2210' }) }) }))).toBe('')
    expect(certificateName(state({ graduation: graduation({ certificate: certificate({ name: 'Student' }) }) }))).toBe('')
    // A name a coach wrote is the name on the certificate, also one that could not be typed today: it is drawn as printed.
    for (const name of ['Priya Nair 2', 'Vb Kiran (Pune)']) {
      expect(certificateName(state({ graduation: graduation({ certificate: certificate({ name }) }) }))).toBe(name)
      expect(printedAs(name)).toBe(name)
    }
    // "No name yet" is the stand-in alone, in any case, and a name of nothing.
    for (const name of ['Student 2210', 'student 0005', 'STUDENT', '', '  ']) expect(printedAs(name)).toBeNull()
    // No certificate yet: their own name, when it is one.
    expect(certificateName(state())).toBe('Priya Nair')
    expect(certificateName(state({ me: { ...state().me, name: 'Student 2210', first_name: 'Student' } }))).toBe('')
  })

  it('graduates only with a certificate, and says taken back plainly', () => {
    expect(journeyOf(state({ graduation: graduation({ certificate: certificate(), left: 2 }) }))).toMatchObject({ kind: 'graduated', headline: 'You graduated', ring: { pct: 100 } })
    expect(journeyOf(state({ graduation: graduation({ certificate: certificate({ revoked_at: ist('2026-12-22') }) }) }))).toMatchObject({
      kind: 'taken_back',
      ring: null,
      line: 'Your coach has taken back your certificate.',
      coach: 'takenBack',
    })
  })

  it('draws no ring and never says graduated when the server is not updated yet (rule 12)', () => {
    const old = state({ graduation: graduation({ rule: '', total: 0, done: 0, needed: 0, left: 0, pct: 0 }) })
    expect(serverIsOld(old)).toBe(true)
    expect(journeyOf(old)).toEqual({ kind: 'plain', ring: null, headline: null, line: null, coach: null })
    // A batch with no assignment at all has nothing to count either.
    expect(journeyOf(state({ graduation: graduation({ total: 0, done: 0, needed: 0, left: 0, pct: 0 }) })).kind).toBe('plain')
  })

  it('shows two figures once they have come to a live class, and never a zero', () => {
    expect(figuresOf(state())).toEqual({ points: 7650, lives: { came: 8, of: 9 }, nextLive: null })
    const fresh = state({ progress: { ...state().progress, past: 0, attended: 0, points: 0 }, missions: [mission(1, 'before'), mission(2, 'next', { live_at: ist('2026-12-27', '20:00') })] })
    expect(figuresOf(fresh)).toEqual({ points: null, lives: null, nextLive: { at: ist('2026-12-27', '20:00'), first: true } })
    // Eight live classes ran and they came to none: "0 of 8" is not printed; the next one is.
    const none = state({ progress: { ...state().progress, past: 8, attended: 0, points: 1170 }, missions: [mission(9, 'missed'), mission(10, 'next', { live_at: ist('2026-12-27', '20:00') })] })
    expect(figuresOf(none)).toEqual({ points: 1170, lives: null, nextLive: { at: ist('2026-12-27', '20:00'), first: false } })
    expect(figuresOf(state({ progress: { ...state().progress, past: 12, attended: 0, points: 0 }, missions: [mission(12, 'missed')] }))).toEqual({ points: null, lives: null, nextLive: null })
  })

  it('says attendance is being counted only around the day of the live class', () => {
    const m = mission(9, 'pending', { live_at: ist('2026-12-22', '11:00') })
    expect(countingMission([m], NOW)?.number).toBe(9)
    // 12:30 am after an 8-10 pm class: still said.
    const night = mission(9, 'pending', { live_at: ist('2026-12-21', '20:00') })
    expect(countingMission([night], istMs('2026-12-22', '00:30'))?.number).toBe(9)
    // Two days on, nobody is told any more.
    expect(countingMission([night], istMs('2026-12-23', '18:00'))).toBeNull()
    expect(countingMission([mission(9, 'done', { live_at: ist('2026-12-22', '11:00') })], NOW)).toBeNull()
  })
})

describe('what is still to send', () => {
  it('orders send-agains, then what is due soonest, then the oldest late one', () => {
    const s = state({
      missions: [mission(3, 'before')],
      assignments: [
        work(9, { due_at: ist('2026-12-26', '23:59') }),
        work(4, { due_at: ist('2026-11-19', '23:59') }),
        work(3, { due_at: ist('2026-11-12', '23:59') }),
        work(5, { due_at: ist('2026-11-26', '23:59'), submission: sub('needs_redo') }),
        work(null, { due_at: ist('2026-12-24', '23:59') }),
        work(8, { submission: sub('passed') }),
        work(10, { open: false }),
      ],
    })
    expect(sendQueue(s, NOW).map((i) => [i.kind, i.a.mission_number, i.catchUp])).toEqual([
      ['again', 5, false],
      ['send', null, false],
      ['send', 9, false],
      ['late', 3, true],
      ['late', 4, false],
    ])
  })

  it('gives each mission one state for the strip', () => {
    expect(tileOf(mission(1, 'done'), work(1, { submission: sub('passed') }))).toBe('done')
    expect(tileOf(mission(1, 'missed'), work(1, { submission: sub('needs_review') }))).toBe('done')
    expect(tileOf(mission(1, 'done'), work(1))).toBe('send')
    expect(tileOf(mission(1, 'done'), work(1, { submission: sub('needs_redo') }))).toBe('send')
    expect(tileOf(mission(1, 'done'), work(1, { open: false }))).toBe('later')
    expect(tileOf(mission(1, 'next'), work(1, { open: false }))).toBe('later')
    expect(tileOf(mission(1, 'live'), undefined)).toBe('later')
    expect(tileOf(mission(1, 'before'), undefined)).toBe('done')
  })

  it('keeps "This month" for this month’s monthly assignments', () => {
    const dec = work(null, { title: 'December album', due_at: ist('2026-12-30', '23:59') })
    const nov = work(null, { title: 'November album', due_at: ist('2026-11-30', '23:59'), submission: sub('passed') })
    const jan = work(null, { title: 'January album', due_at: ist('2027-01-30', '23:59'), open: false })
    const early = work(null, { title: 'Open early', due_at: ist('2027-01-05', '23:59'), open: true })
    const g = monthlyGroups([work(9), dec, nov, jan, early], NOW)
    expect(g.now.map((a) => a.title)).toEqual(['December album', 'Open early'])
    expect(g.other.map((a) => a.title)).toEqual(['November album', 'January album'])
  })
})
