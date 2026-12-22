import { describe, expect, it } from 'vitest'
import { changePct, previousPeriod } from './previous-period'

describe('previousPeriod', () => {
  it('sets a finished month beside the month before, and a year beside the year before', () => {
    expect(previousPeriod('2026-11-01', '2026-11-30', '2026-12-22')).toEqual({ from: '2026-10-01', to: '2026-10-31' })
    expect(previousPeriod('2025-04-01', '2026-03-31', '2026-12-22')).toEqual({ from: '2024-04-01', to: '2025-03-31' })
  })
  it('cuts a running period at the same day', () => {
    expect(previousPeriod('2026-12-01', '2026-12-31', '2026-12-22')).toEqual({ from: '2026-11-01', to: '2026-11-22' })
    expect(previousPeriod('2026-04-01', '2027-03-31', '2026-12-22')).toEqual({ from: '2025-04-01', to: '2025-12-22' })
    // 31 March beside February: never past February's end.
    expect(previousPeriod('2026-03-01', '2026-03-31', '2026-03-30')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
  })
  it('takes the same number of days for a custom range, and nothing for all time or the future', () => {
    expect(previousPeriod('2026-12-05', '2026-12-10', '2026-12-22')).toEqual({ from: '2026-11-29', to: '2026-12-04' })
    expect(previousPeriod('2000-01-01', '2099-12-31', '2026-12-22')).toBeNull()
    expect(previousPeriod('2027-01-01', '2027-01-31', '2026-12-22')).toBeNull()
  })
  it('never invents a percentage from nothing', () => {
    expect(changePct(120, 100)).toBe(20)
    expect(changePct(0, 100)).toBe(-100)
    expect(changePct(500, 0)).toBeNull()
  })
})
