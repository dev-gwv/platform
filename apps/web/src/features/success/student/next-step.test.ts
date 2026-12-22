import { describe, expect, it } from 'vitest'
import { nextStep } from './next-step'
import { certificate, graduation, ist, istMs, mission, state, sub, work } from './test-state'

const NOW = istMs('2026-12-22', '18:00') // Tue 22 Dec, 6 pm in India

describe('the one next step on Home', () => {
  it('1: a live class that is on comes before everything', () => {
    const s = state({
      missions: [mission(9, 'live', { live_at: ist('2026-12-22', '17:30'), join_url: 'https://zoom.us/j/1' })],
      assignments: [work(8, { submission: sub('needs_redo') }), work(7, { due_at: ist('2026-12-23', '23:59') })],
    })
    expect(nextStep(s, NOW)).toMatchObject({ kind: 'join', live: true, mission: { number: 9 } })
  })

  it('1: a live class later today is the next step, a live class tomorrow is not', () => {
    const today = state({ missions: [mission(9, 'done'), mission(10, 'next', { live_at: ist('2026-12-22', '20:00') })] })
    expect(nextStep(today, NOW)).toMatchObject({ kind: 'join', live: false, mission: { number: 10 } })
    const tomorrow = state({ missions: [mission(10, 'next', { live_at: ist('2026-12-23', '20:00') })], assignments: [work(9, { due_at: ist('2026-12-24', '23:59') })] })
    expect(nextStep(tomorrow, NOW)).toMatchObject({ kind: 'send', a: { mission_number: 9 } })
  })

  it('1: a class that has begun reads as live by the clock, even while the state still says "next"', () => {
    const begun = state({ missions: [mission(10, 'next', { live_at: ist('2026-12-22', '17:30'), duration_min: 120 })] })
    expect(nextStep(begun, NOW)).toMatchObject({ kind: 'join', live: true })
    // Once its planned time is over, a stale "next" is not offered as a class to join.
    const over = state({ missions: [mission(10, 'next', { live_at: ist('2026-12-22', '15:00'), duration_min: 120 })] })
    expect(nextStep(over, NOW)).toBeNull()
  })

  it('1: someone already counted in a class that is still on can join it again', () => {
    // Marked "left early" by hand twenty minutes in; the phone dropped off and the class runs till 7:30 pm.
    const dropped = (over = {}) =>
      state({
        missions: [mission(10, 'left', { live_at: ist('2026-12-22', '17:30'), duration_min: 120, join_url: 'https://zoom.us/j/1', ...over })],
        assignments: [work(9, { due_at: ist('2026-12-24', '23:59') })],
      })
    expect(nextStep(dropped(), NOW)).toMatchObject({ kind: 'join', live: true, mission: { number: 10 } })
    expect(nextStep(dropped({ state: 'done' }), NOW)).toMatchObject({ kind: 'join', live: true })
    // Half an hour past its planned end the class is over, and so is Join.
    expect(nextStep(dropped(), istMs('2026-12-22', '19:59'))).toMatchObject({ kind: 'join' })
    expect(nextStep(dropped(), istMs('2026-12-22', '20:00'))).toMatchObject({ kind: 'send', a: { mission_number: 9 } })
    // The server sends no link once it is over: without one there is nothing to join.
    expect(nextStep(dropped({ join_url: null }), NOW)).toMatchObject({ kind: 'send' })
  })

  it('1: a class that is over today, with attendance still being counted, is never the next step', () => {
    const s = state({ missions: [mission(9, 'pending', { live_at: ist('2026-12-22', '11:00') }), mission(10, 'next', { live_at: ist('2026-12-29', '20:00') })], assignments: [work(9, { submission: sub('passed') })] })
    expect(nextStep(s, NOW)).toMatchObject({ kind: 'done', mission: { number: 10 } })
  })

  it('2: a send-again comes before any other assignment, with the first line of the coach’s note', () => {
    const s = state({
      assignments: [
        work(9, { due_at: ist('2026-12-23', '23:59') }),
        work(5, { due_at: ist('2026-11-26', '23:59'), submission: sub('needs_redo', { review_note: 'Photo 2 is blurry.\nPlease shoot it again in daylight.', ai_summary: 'unused' }) }),
      ],
    })
    expect(nextStep(s, NOW)).toMatchObject({ kind: 'again', a: { mission_number: 5 }, note: 'Photo 2 is blurry.', graduated: false })
    // With no note from the coach it is what the check found, and never the server's line for a send no check looked at.
    const again = (ai_summary: string | null) => nextStep(state({ assignments: [work(5, { submission: sub('needs_redo', { ai_summary }) })] }), NOW)
    expect(again('Two of the five photos are missing.')).toMatchObject({ kind: 'again', note: 'Two of the five photos are missing.' })
    expect(again('Your coach will check this one.')).toMatchObject({ kind: 'again', note: null })
    expect(again(null)).toMatchObject({ kind: 'again', note: null })
  })

  it('2: without a coach’s note the AI’s words are used; after graduating it is marked so', () => {
    const s = state({
      graduation: graduation({ left: 0, done: 12, pct: 100, certificate: certificate() }),
      assignments: [work(12, { submission: sub('needs_redo', { ai_summary: 'Only two of the three photos are there.' }) })],
    })
    expect(nextStep(s, NOW)).toMatchObject({ kind: 'again', note: 'Only two of the three photos are there.', graduated: true })
    // A certificate that was taken back is not "graduated".
    const back = state({ graduation: graduation({ certificate: certificate({ revoked_at: ist('2026-12-22') }) }), assignments: s.assignments })
    expect(nextStep(back, NOW)).toMatchObject({ kind: 'again', graduated: false })
  })

  it('3: of the open ones not yet due, the one due soonest; a monthly one counts like any other', () => {
    const s = state({
      assignments: [
        work(9, { due_at: ist('2026-12-26', '23:59') }),
        work(null, { due_at: ist('2026-12-24', '23:59') }),
        work(4, { due_at: ist('2026-11-19', '23:59') }),
        work(10, { open: false, due_at: ist('2026-12-23', '23:59') }),
      ],
    })
    expect(nextStep(s, NOW)).toMatchObject({ kind: 'send', a: { kind: 'monthly' }, catchUp: false })
  })

  it('4: with nothing ahead, the oldest late one; one from before they joined is a catch-up', () => {
    const s = state({
      missions: [mission(3, 'before'), mission(5, 'missed')],
      assignments: [work(5, { due_at: ist('2026-11-26', '23:59') }), work(3, { due_at: ist('2026-11-12', '23:59') })],
    })
    expect(nextStep(s, NOW)).toMatchObject({ kind: 'late', a: { mission_number: 3 }, catchUp: true })
    const noBefore = state({ missions: [mission(3, 'done'), mission(5, 'missed')], assignments: s.assignments })
    expect(nextStep(noBefore, NOW)).toMatchObject({ kind: 'late', a: { mission_number: 3 }, catchUp: false })
  })

  it('3: an assignment with no deadline is sent after the dated ones, and never called late', () => {
    const s = state({ assignments: [work(2, { due_at: null }), work(9, { due_at: ist('2026-12-26', '23:59') })] })
    expect(nextStep(s, NOW)).toMatchObject({ kind: 'send', a: { mission_number: 9 } })
    expect(nextStep(state({ assignments: [work(2, { due_at: null })] }), NOW)).toMatchObject({ kind: 'send', a: { mission_number: 2 } })
  })

  it('5: nothing open and a live class to come: all done', () => {
    const s = state({
      missions: [mission(9, 'done'), mission(10, 'next', { live_at: ist('2026-12-27', '20:00') }), mission(11, 'later', { live_at: ist('2027-01-03', '20:00') })],
      assignments: [work(9, { submission: sub('needs_review') }), work(10, { open: false })],
    })
    expect(nextStep(s, NOW)).toMatchObject({ kind: 'done', mission: { number: 10 } })
  })

  it('5: a new student who has done nothing yet is not told "All done"', () => {
    const s = state({
      progress: { ...state().progress, past: 0, attended: 0, points: 0 },
      missions: [mission(1, 'next', { live_at: ist('2026-12-27', '20:00') })],
      assignments: [work(1, { open: false })],
    })
    expect(nextStep(s, NOW)).toBeNull()
  })

  it('6: nothing open and nothing to come: no block', () => {
    const s = state({ missions: [mission(12, 'done')], assignments: [work(12, { submission: sub('passed') })] })
    expect(nextStep(s, NOW)).toBeNull()
    // A mission to come that has no date yet is not "a live class to come".
    expect(nextStep(state({ missions: [mission(12, 'next')], assignments: s.assignments }), NOW)).toBeNull()
  })

  it('a passed or waiting send is never asked for again', () => {
    const s = state({ assignments: [work(8, { submission: sub('passed') }), work(9, { submission: sub('ai_checking') })] })
    expect(nextStep(s, NOW)).toBeNull()
  })
})
