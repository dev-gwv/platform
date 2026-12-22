import { describe, expect, it } from 'vitest'
import { facebookStep } from './ConnectFacebookCard'

const st = (page_count: number, webhook_subscribed_count: number, ready = true) => ({ page_count, webhook_subscribed_count, ready })

describe('Facebook on Home', () => {
  it('offers Connect, then the page, then steps away once leads can come', () => {
    expect(facebookStep(st(0, 0), 'https://facebook.com/x')).toBe('connect')
    expect(facebookStep(st(2, 0), 'https://facebook.com/x')).toBe('pick')
    expect(facebookStep(st(2, 1), 'https://facebook.com/x')).toBeNull()
  })
  it('never shows a button that cannot work', () => {
    expect(facebookStep(undefined, 'https://facebook.com/x')).toBeNull()
    expect(facebookStep(st(0, 0), null)).toBeNull()
    expect(facebookStep(st(0, 0, false), 'https://facebook.com/x')).toBeNull()
  })
})
