import { describe, expect, it } from 'vitest'
import { ago, istInstant, istParts, istTime, istWhen, minutesText } from './format'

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
