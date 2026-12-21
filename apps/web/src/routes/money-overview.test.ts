import { describe, expect, it } from 'vitest'
import { bookedVsInvoiced, compactINR } from './money-overview'

const fmt = (n: number) => `₹${n}`

describe('Money overview words', () => {
  it('says why booked and invoiced differ', () => {
    expect(bookedVsInvoiced(150000, 59000, 9000, fmt)).toBe('₹100000 of the work booked in this period has no invoice yet.')
    expect(bookedVsInvoiced(0, 118000, 18000, fmt)).toMatch(/include work booked earlier/)
    expect(bookedVsInvoiced(100000, 118000, 18000, fmt)).toBe('Everything booked in this period has been invoiced.')
    expect(bookedVsInvoiced(0, 0, 0, fmt)).toBeNull()
  })

  it('writes short rupees the Indian way', () => {
    expect(compactINR(33239691)).toBe('₹3.3Cr')
    expect(compactINR(450000)).toBe('₹4.5L')
    expect(compactINR(-45000)).toBe('−₹45k')
  })
})
