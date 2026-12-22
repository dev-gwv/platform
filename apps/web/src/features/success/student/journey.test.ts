import { describe, expect, it } from 'vitest'
import { countingMission, figuresOf, journeyOf, monthlyGroups, sendQueue, serverIsOld, tileOf } from './journey'
import { certificate, graduation, ist, istMs, mission, state, sub, work } from './test-state'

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
