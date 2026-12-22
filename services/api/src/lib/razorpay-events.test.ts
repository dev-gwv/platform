import { describe, expect, it } from 'vitest'
import { paymentState, razorpayEventId } from './razorpay'

describe('Razorpay webhook events (audit, 22 Dec)', () => {
  it("takes the event's id from Razorpay's header, which is where it is sent", () => {
    expect(razorpayEventId('evt_Abc123', undefined, '{}')).toBe('evt_Abc123')
  })
  it('falls back to a body id, then to the body itself, and never to nothing', () => {
    expect(razorpayEventId(undefined, 'evt_body', '{}')).toBe('evt_body')
    const a = razorpayEventId(undefined, undefined, '{"event":"payment.captured","x":1}')
    expect(a).toMatch(/^body:[0-9a-f]{64}$/)
    // The same body resent is the same event; another body is another.
    expect(razorpayEventId('', '', '{"event":"payment.captured","x":1}')).toBe(a)
    expect(razorpayEventId(undefined, undefined, '{"event":"payment.captured","x":2}')).not.toBe(a)
  })
})

describe('a plan starts on captured money only', () => {
  const payments = [
    { id: 'pay_1', status: 'captured' },
    { id: 'pay_2', status: 'authorized' },
    { id: 'pay_3', status: 'failed' },
  ]
  it('tells captured from pending from not this order\'s', () => {
    expect(paymentState(payments, 'pay_1')).toBe('captured')
    expect(paymentState(payments, 'pay_2')).toBe('pending')
    expect(paymentState(payments, 'pay_3')).toBe('no')
    expect(paymentState(payments, 'pay_other')).toBe('no')
  })
})
