import { describe, expect, it } from 'vitest'
import {
  ago,
  istInstant,
  istParts,
  istTime,
  istWhen,
  minutesText,
  dueWords,
  sentWords,
} from './format'

describe('Success Tracker times', () => {
  it('reads a live in India time', () => {
    expect(istWhen('2026-12-19T05:30:00Z')).toBe('Sat 19 Dec, 11 am')
    expect(istTime('2026-12-05T05:32:13Z')).toBe('11:02 am')
    expect(istWhen(null)).toBe('Time to be set')
  })

  it('round-trips a date and time typed in India', () => {
    const at = istInstant('2026-12-19', '11:00')!
    expect(at).toBe('2026-12-19T05:30:00.000Z')
    expect(istParts(at)).toEqual({ date: '2026-12-19', time: '11:00' })
    expect(istInstant('', '11:00')).toBeNull()
  })

  it('says durations and ages plainly', () => {
    expect(minutesText(116)).toBe('1 h 56 min')
    expect(minutesText(120)).toBe('2 h')
    expect(minutesText(45)).toBe('45 min')
    expect(ago(new Date(Date.now() - 4 * 60_000).toISOString())).toBe('4 min ago')
  })
})

describe('assignment deadlines', () => {
  const due = '2026-12-18T18:29:00.000Z' // Fri 18 Dec, 11:59 pm IST
  it('says how long is left by the India calendar', () => {
    expect(dueWords(due, new Date('2026-12-16T10:00:00+05:30').getTime())).toBe('Due in 2 days')
    expect(dueWords(due, new Date('2026-12-17T23:30:00+05:30').getTime())).toBe('Due tomorrow')
    expect(dueWords(due, new Date('2026-12-18T09:00:00+05:30').getTime())).toBe('Due today')
    expect(dueWords(due, new Date('2026-12-19T00:30:00+05:30').getTime())).toBe('1 day late')
    expect(dueWords(null)).toBe('No deadline yet')
  })
  it('says when a send went, against the deadline', () => {
    expect(sentWords('2026-12-16T14:44:00.000Z', due)).toBe(
      'Sent Wed 16 Dec, 8:14 pm · 2 days before the deadline',
    )
    expect(sentWords('2026-12-18T15:00:00.000Z', due)).toBe(
      'Sent Fri 18 Dec, 8:30 pm · on the deadline day',
    )
    expect(sentWords('2026-12-19T05:00:00.000Z', due)).toBe(
      'Sent Sat 19 Dec, 10:30 am · 1 day after the deadline',
    )
  })
})
