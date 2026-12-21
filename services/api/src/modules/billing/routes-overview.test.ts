import { describe, expect, it } from 'vitest'
import { ageOf, financialYearOf } from './routes-overview'

describe('money overview helpers', () => {
  it('finds the April-to-March year a day falls in', () => {
    expect(financialYearOf('2026-12-21')).toEqual({ from: '2026-04-01', to: '2027-03-31', label: 'FY 2026-27' })
    expect(financialYearOf('2027-03-31')).toEqual({ from: '2026-04-01', to: '2027-03-31', label: 'FY 2026-27' })
    expect(financialYearOf('2027-04-01').label).toBe('FY 2027-28')
  })

  it('groups an open invoice by how late it is', () => {
    const today = '2026-12-21'
    expect(ageOf(null, today)).toBe('not_due')
    expect(ageOf('2026-12-21', today)).toBe('not_due')
    expect(ageOf('2026-12-20', today)).toBe('d1_15')
    expect(ageOf('2026-12-06', today)).toBe('d1_15')
    expect(ageOf('2026-12-05', today)).toBe('d16_30')
    expect(ageOf('2026-11-06', today)).toBe('d31_45')
    expect(ageOf('2026-11-05', today)).toBe('d45_plus')
  })
})
