import { describe, expect, it } from 'vitest'
import { monthBefore, monthOf } from './money-totals'

describe('the months Home and the Monday email read', () => {
  it('gives a month its first and last day', () => {
    expect(monthOf('2026-12-22')).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(monthOf('2028-02-10')).toEqual({ from: '2028-02-01', to: '2028-02-29' })
  })

  it('runs up to yesterday, and reads the closed month on the 1st', () => {
    expect(monthBefore('2026-12-21')).toEqual({ from: '2026-12-01', to: '2026-12-20', label: 'December so far' })
    expect(monthBefore('2027-02-01')).toEqual({ from: '2027-01-01', to: '2027-01-31', label: 'January' })
    expect(monthBefore('2026-12-01').label).toBe('November')
  })
})
