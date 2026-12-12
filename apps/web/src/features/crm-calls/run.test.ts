import { describe, expect, it } from 'vitest'
import { callShare, headerLine, istTime, nextInRun, reasonChip } from './run'

// Fri 12 Dec 2026, 2:30 pm in India.
const now = new Date('2026-12-12T09:00:00Z')

describe('reasonChip', () => {
  it('says late in days, rose', () => {
    expect(reasonChip({ priority: 104, follow_up_at: '2026-12-08T05:30:00Z', reason: 'Follow-up 4 days late' }, now)).toEqual({ label: 'Overdue 4 days', tone: 'rose' })
    expect(reasonChip({ priority: 101, follow_up_at: '2026-12-11T05:30:00Z', reason: '' }, now)).toEqual({ label: 'Overdue 1 day', tone: 'rose' })
  })
  it('says due today with the India time, amber', () => {
    expect(reasonChip({ priority: 80, follow_up_at: '2026-12-12T11:30:00Z', reason: '' }, now)).toEqual({ label: 'Due today 5 pm', tone: 'amber' })
    expect(istTime('2026-12-12T12:00:00Z')).toBe('5:30 pm')
  })
  it('a call-back asked for today is amber; one from days ago is overdue', () => {
    expect(reasonChip({ priority: 120, follow_up_at: '2026-12-12T08:00:00Z', reason: '' }, now).tone).toBe('amber')
    expect(reasonChip({ priority: 120, follow_up_at: '2026-12-10T08:00:00Z', reason: '' }, now)).toEqual({ label: 'Overdue 2 days', tone: 'rose' })
  })
  it('new is blue, try again is slate, ready is green', () => {
    expect(reasonChip({ priority: 75, follow_up_at: null, reason: '' }, now)).toEqual({ label: 'New, never called', tone: 'blue' })
    expect(reasonChip({ priority: 55, follow_up_at: null, reason: '' }, now)).toEqual({ label: 'Try again', tone: 'slate' })
    expect(reasonChip({ priority: 50, follow_up_at: null, reason: '' }, now).tone).toBe('green')
  })
})

describe('the header', () => {
  it('says the day in one line, and the bar never passes full', () => {
    const s = { calls_today: 18, call_target: 40, spoke_today: 11, quotes_sent_today: 2, booked_today: 1 }
    expect(headerLine(s)).toBe('18 of 40 calls done · 11 spoke to · 2 quotes sent · 1 booked today')
    expect(headerLine({ ...s, quotes_sent_today: 1 })).toContain('1 quote sent')
    expect(callShare(s)).toBe(45)
    expect(callShare({ calls_today: 50, call_target: 40 })).toBe(100)
    expect(callShare({ calls_today: 5, call_target: 0 })).toBe(0)
  })
})

describe('nextInRun', () => {
  const items = [
    { id: 'a', phone: '98' },
    { id: 'b', phone: null },
    { id: 'c', phone: '97' },
    { id: 'd', phone: '96' },
  ]
  it('starts at the top and skips rows with no number', () => {
    expect(nextInRun(items, new Set())).toBe('a')
    expect(nextInRun(items, new Set(['a']))).toBe('c')
  })
  it('skips what this run already handled, even when the list moved it', () => {
    const moved = [items[2]!, items[0]!, items[3]!]
    expect(nextInRun(moved, new Set(['a', 'c']))).toBe('d')
    expect(nextInRun(moved, new Set(['a', 'c', 'd']))).toBeNull()
  })
})
