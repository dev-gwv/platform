import { describe, expect, it } from 'vitest'
import { exactRupees, upiPlanNote, upiStepWords } from './upi-pay'
import { upiLink } from './UpiQr'

describe('paying for a plan on the UPI QR (0350)', () => {
  it('shows the exact amount with paise, as the QR carries it', () => {
    expect(exactRupees(35385.84)).toBe('₹35,385.84')
    expect(exactRupees(2358.8)).toBe('₹2,358.80')
    const link = upiLink({ upi: 'studio@ybl', name: 'Studio AutoPilot', amount: 35385.84, note: 'x' })
    expect(link).toContain('am=35385.84')
    expect(link).toContain('pa=studio%40ybl')
  })

  it('writes a note a UPI app accepts: plain letters, short', () => {
    expect(upiPlanNote('Diamond Pro', 'Raj & Sons Studio (Pune)')).toBe('Diamond Pro - Raj Sons Studio Pune')
    expect(upiPlanNote('Diamond Studio Max', 'x'.repeat(80)).length).toBeLessThanOrEqual(50)
  })

  it('says what is missing until the screenshot is added', () => {
    expect(upiStepWords(false, false)).toContain('add the payment screenshot')
    expect(upiStepWords(false, true)).toContain('Adding')
    expect(upiStepWords(true, false)).toContain("I've paid")
  })
})
