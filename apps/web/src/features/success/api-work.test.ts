import { describe, expect, it } from 'vitest'
import { olderThan, queueItems, queuePath, reviewBody, type QueuePage } from './api-work'

const item = (id: string, submitted_at: string) => ({ id, submitted_at }) as QueuePage['items'][number]

describe('the To check queue, a page at a time', () => {
  it('asks for a mission, a page size and what is older', () => {
    expect(queuePath('b1', 'to_check', '', 30, null)).toBe('/success/batches/b1/submissions?which=to_check&limit=30')
    expect(queuePath('b1', 'all', 'monthly', 100, '2026-12-20T10:00:00.000Z')).toBe(
      '/success/batches/b1/submissions?which=all&limit=100&mission=monthly&before=2026-12-20T10%3A00%3A00.000Z',
    )
  })

  it('continues from the oldest send on the page, and stops when there are no more', () => {
    const page = { items: [item('a', '2026-12-20T10:00:00.000Z'), item('b', '2026-12-18T10:00:00.000Z'), item('c', '2026-12-19T10:00:00.000Z')], more: true }
    expect(olderThan(page)).toBe('2026-12-18T10:00:00.000Z')
    expect(olderThan({ ...page, more: false })).toBeNull()
    expect(olderThan({ items: [], more: true })).toBeNull()
  })

  it('shows a send once even when two pages carry it', () => {
    const data = { pageParams: [null, 'x'], pages: [{ items: [item('a', '1'), item('b', '2')], more: true }, { items: [item('b', '2'), item('c', '3')], more: false }] }
    expect(queueItems(data).map((x) => x.id)).toEqual(['a', 'b', 'c'])
    expect(queueItems(undefined)).toEqual([])
  })
})

describe('a decision', () => {
  it('never carries a cancelled redo note with a pass, and keeps the AI’s score when none was picked', () => {
    expect(reviewBody({ decision: 'pass', note: 'retake photo 2', score: null, submitted_at: '2026-12-20T10:00:00.000Z' })).toEqual({
      decision: 'pass',
      note: null,
      submitted_at: '2026-12-20T10:00:00.000Z',
    })
    expect(reviewBody({ decision: 'pass', note: '', score: 8 })).toEqual({ decision: 'pass', note: null, score: 8 })
  })

  it('sends the note with a redo, and no score', () => {
    expect(reviewBody({ decision: 'redo', note: '  retake photo 2 ', score: 4 })).toEqual({ decision: 'redo', note: 'retake photo 2' })
  })
})
