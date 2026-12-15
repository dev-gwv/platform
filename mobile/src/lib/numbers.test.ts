import { describe, expect, it } from 'vitest'
import { parseAmount, waNumber } from './numbers'

describe('amounts typed on the phone', () => {
  it('reads Indian and plain amounts, and refuses anything else', () => {
    expect(parseAmount('1,50,000')).toBe(150000)
    expect(parseAmount('₹ 15,000')).toBe(15000)
    expect(parseAmount('Rs. 2500.50')).toBe(2500.5)
    expect(parseAmount('0')).toBeNull()
    expect(parseAmount('15k')).toBeNull()
    expect(parseAmount('')).toBeNull()
  })
})

describe('WhatsApp numbers', () => {
  it('puts 91 in front of a 10-digit Indian number and keeps a full one', () => {
    expect(waNumber('98765 43210')).toBe('919876543210')
    expect(waNumber('09876543210')).toBe('919876543210')
    expect(waNumber('+91 98765-43210')).toBe('919876543210')
    expect(waNumber('+1 415 555 0100')).toBe('14155550100')
    expect(waNumber('12345')).toBeNull()
    expect(waNumber(null)).toBeNull()
  })
})
