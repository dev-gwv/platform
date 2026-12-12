import { describe, expect, it } from 'vitest'
import {
  AFTER_CALL_OUTCOMES,
  afterCallPlan,
  afterCallProblem,
  callLength,
  measuredSeconds,
  nextStepAt,
  notNowDay,
  pickedAt,
} from './after-call'

describe('afterCallPlan: what each outcome does', () => {
  it('keeps the call row in 0201 words, so attempts and "unreachable" still count', () => {
    const words = Object.fromEntries(AFTER_CALL_OUTCOMES.map((o) => [o, afterCallPlan(o).callOutcome]))
    expect(words).toEqual({
      interested: 'answered', send_quote: 'answered', booked: 'answered', call_back: 'callback',
      not_now: 'answered', not_interested: 'answered', no_answer: 'no_answer', wrong_number: 'wrong_number',
    })
  })

  it('moves forward only for Interested and Send quote; books, loses, or leaves the stage alone otherwise', () => {
    expect(afterCallPlan('interested').moveTo).toBe('contacted')
    expect(afterCallPlan('send_quote').moveTo).toBe('proposal_sent')
    expect(afterCallPlan('booked')).toMatchObject({ books: true, moveTo: null, loses: false })
    expect(afterCallPlan('not_interested')).toMatchObject({ loses: true, moveTo: null, books: false })
    for (const o of ['call_back', 'not_now', 'no_answer', 'wrong_number'] as const) {
      expect(afterCallPlan(o)).toMatchObject({ moveTo: null, books: false, loses: false })
    }
  })

  it('needs a next step for Call back and Not now only, and names their follow-up', () => {
    const needs = AFTER_CALL_OUTCOMES.filter((o) => afterCallPlan(o).needsNext)
    expect(needs).toEqual(['call_back', 'not_now'])
    expect(afterCallPlan('not_now').taskSubject).toBe('Call again')
    expect(afterCallPlan('call_back').taskSubject).toBe('Call back')
  })

  it('starts the next step on a sensible default per outcome', () => {
    const next = Object.fromEntries(AFTER_CALL_OUTCOMES.map((o) => [o, afterCallPlan(o).next]))
    expect(next).toEqual({
      interested: 'three_days', send_quote: 'tomorrow', booked: 'none', call_back: 'evening',
      not_now: 'pick', not_interested: 'none', no_answer: 'hour', wrong_number: 'none',
    })
  })
})

describe('next steps as instants', () => {
  const now = new Date('2026-12-12T09:00:00Z') // Sat 12 Dec, 2:30 pm in India

  it('reads each chip the way a person says it, in India time whatever the device', () => {
    expect(nextStepAt('hour', now)).toBe('2026-12-12T10:00:00.000Z')
    expect(nextStepAt('evening', now)).toBe('2026-12-12T12:30:00.000Z') // 6 pm IST
    expect(nextStepAt('tomorrow', now)).toBe('2026-12-13T05:30:00.000Z') // 11 am IST
    expect(nextStepAt('three_days', now)).toBe('2026-12-15T05:30:00.000Z')
    expect(nextStepAt('none', now)).toBeNull()
    expect(nextStepAt('pick', now)).toBeNull()
  })

  it('moves "this evening" to tomorrow once six has passed', () => {
    expect(nextStepAt('evening', new Date('2026-12-12T13:30:00Z'))).toBe('2026-12-13T12:30:00.000Z')
  })

  it('tries again a week out by default, across a month end', () => {
    expect(notNowDay(now)).toBe('2026-12-19')
    expect(notNowDay(new Date('2026-12-28T05:00:00Z'))).toBe('2027-01-04')
    // Just after midnight in India is still the day before in UTC: India's day counts.
    expect(notNowDay(new Date('2026-12-12T19:00:00Z'), 1)).toBe('2026-12-14')
    expect(pickedAt('2026-12-19')).toBe('2026-12-19T05:30:00.000Z')
    expect(pickedAt('2026-12-19', '17:30')).toBe('2026-12-19T12:00:00.000Z')
    expect(pickedAt('19 Dec')).toBeNull()
  })
})

describe('afterCallProblem', () => {
  const now = new Date('2026-12-12T09:00:00Z')
  const later = '2026-12-13T05:30:00.000Z'
  it('asks for what each outcome needs, and nothing more', () => {
    expect(afterCallProblem({ outcome: null, nextAt: null, lostReason: '' }, now)).toBe('Pick what happened.')
    expect(afterCallProblem({ outcome: 'not_interested', nextAt: null, lostReason: 'x' }, now)).toBe('Pick why it was lost.')
    expect(afterCallProblem({ outcome: 'not_interested', nextAt: null, lostReason: 'Budget' }, now)).toBeNull()
    expect(afterCallProblem({ outcome: 'call_back', nextAt: null, lostReason: '' }, now)).toBe('Pick when to call back.')
    expect(afterCallProblem({ outcome: 'not_now', nextAt: null, lostReason: '' }, now)).toBe('Pick the day to try again.')
    expect(afterCallProblem({ outcome: 'not_now', nextAt: later, lostReason: '' }, now)).toBeNull()
    expect(afterCallProblem({ outcome: 'call_back', nextAt: '2026-12-11T05:30:00.000Z', lostReason: '' }, now)).toBe(
      'Pick a time that is still ahead.',
    )
    expect(afterCallProblem({ outcome: 'no_answer', nextAt: null, lostReason: '' }, now)).toBeNull()
    expect(afterCallProblem({ outcome: 'booked', nextAt: null, lostReason: '' }, now)).toBeNull()
  })
})

describe('call length', () => {
  it('says it in minutes and seconds', () => {
    expect(callLength(372)).toBe('6 min 12 sec')
    expect(callLength(45)).toBe('45 sec')
    expect(callLength(180)).toBe('3 min')
    expect(callLength(3720)).toBe('1 hr 2 min')
  })
  it('measures from the dial to coming back, and gives up when the page never left', () => {
    expect(measuredSeconds(1000, 373_000)).toBe(372)
    expect(measuredSeconds(1000, 2000)).toBeNull()
    expect(measuredSeconds(null, 2000)).toBeNull()
    expect(measuredSeconds(0, 7 * 3600_000)).toBeNull()
  })
})
