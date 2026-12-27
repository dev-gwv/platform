import { describe, expect, it } from 'vitest'
import { upiWaiting } from './upi-rows'

describe('QR payments to check (0350)', () => {
  it('counts only the ones nobody has looked at', () => {
    expect(upiWaiting([{ check_result: null }, { check_result: 'received' }, { check_result: 'not_received' }, { check_result: null }])).toBe(2)
    expect(upiWaiting([])).toBe(0)
  })
})
