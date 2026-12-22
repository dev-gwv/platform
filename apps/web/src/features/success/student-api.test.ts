import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/shared/api/client'
import { CHECK_WATCH_MS, checkingAge, nextLook, signInWithCode, stallWatch, withSend } from './student-api'
import { graduation, ist, istMs, mission, state, sub, work } from './student/test-state'

describe('a sign-in with a join code', () => {
  it('forgets a code the server answers "nobody" to and tries once without it', async () => {
    const calls: (string | null)[] = []
    const forget = vi.fn()
    const send = (join: string | null) => {
      calls.push(join)
      return join ? Promise.reject(new ApiError(404, 'none')) : Promise.resolve('ok')
    }
    await expect(signInWithCode(send, 'AB12CD34', forget)).resolves.toBe('ok')
    expect(calls).toEqual(['AB12CD34', null])
    expect(forget).toHaveBeenCalledOnce()
  })

  it('does not try again without a code, for another error, or twice', async () => {
    const forget = vi.fn()
    await expect(signInWithCode(() => Promise.reject(new ApiError(404, 'none')), null, forget)).rejects.toMatchObject({ status: 404 })
    await expect(signInWithCode(() => Promise.reject(new ApiError(429, 'slow down')), 'AB12CD34', forget)).rejects.toMatchObject({ status: 429 })
    expect(forget).not.toHaveBeenCalled()
    let n = 0
    await expect(signInWithCode(() => (n++, Promise.reject(new ApiError(404, 'none'))), 'AB12CD34', forget)).rejects.toMatchObject({ status: 404 })
    expect(n).toBe(2)
  })

  it('does not fall back to another batch when the person opened a link to a real batch', async () => {
    const forget = vi.fn()
    let n = 0
    await expect(signInWithCode(() => (n++, Promise.reject(new ApiError(404, 'none'))), 'AB12CD34', forget, true)).rejects.toMatchObject({ status: 404 })
    expect(n).toBe(1)
    expect(forget).not.toHaveBeenCalled()
  })
})

describe('looking again by itself', () => {
  const NOW = istMs('2026-12-22', '18:00')
  const checking = (agoMs: number) => state({ assignments: [work(9, { submission: sub('ai_checking', { submitted_at: new Date(NOW - agoMs).toISOString() }) })] })

  it('watches a check closely at first, then slower, then not at all', () => {
    expect(checkingAge(checking(5000), NOW)).toBe(5000)
    expect(nextLook(checking(5000), NOW)).toBe(4000)
    expect(nextLook(checking(30_000), NOW)).toBe(8000)
    expect(nextLook(checking(90_000), NOW)).toBe(15_000)
    expect(nextLook(checking(150_000), NOW)).toBe(30_000)
    expect(nextLook(checking(CHECK_WATCH_MS + 1), NOW)).toBe(false)
    expect(nextLook(state(), NOW)).toBe(false)
    expect(nextLook(undefined, NOW)).toBe(false)
  })

  it('looks again when a live class starts, and now and then while it is on', () => {
    const soon = state({ missions: [mission(10, 'next', { live_at: ist('2026-12-22', '20:00') })] })
    expect(nextLook(soon, NOW)).toBe(2 * 3_600_000 + 3000)
    expect(nextLook(state({ missions: [mission(10, 'next', { live_at: ist('2026-12-27', '20:00') })] }), NOW)).toBe(false)
    expect(nextLook(state({ missions: [mission(10, 'live', { live_at: ist('2026-12-22', '17:30') })] }), NOW)).toBe(5 * 60_000)
  })

  it('keeps looking while a certificate is moments away, and not on an old server', () => {
    const all = { done: 12, left: 0, pct: 100 }
    expect(nextLook(state({ graduation: graduation({ ...all, blocked: null }) }), NOW)).toBe(30_000)
    expect(nextLook(state({ graduation: graduation({ ...all, blocked: 'course' }) }), NOW)).toBe(false)
    expect(nextLook(state({ graduation: graduation({ rule: '', total: 0, done: 0, needed: 0, left: 0 }) }), NOW)).toBe(false)
  })
})

describe('the watchdog of a send', () => {
  afterEach(() => vi.useRealTimers())

  it('stops a send only when no bytes moved for a minute', () => {
    vi.useFakeTimers()
    const stall = vi.fn()
    const w = stallWatch(stall)
    for (let i = 1; i <= 10; i++) {
      vi.advanceTimersByTime(50_000)
      w.moved(i * 1000)
    }
    // Eight minutes in, still moving: not stopped.
    expect(stall).not.toHaveBeenCalled()
    // The same byte count again is not movement.
    vi.advanceTimersByTime(30_000)
    w.moved(10_000)
    vi.advanceTimersByTime(31_000)
    expect(stall).toHaveBeenCalledOnce()
  })

  it('waits two minutes for the reply once everything is up, and stops when told', () => {
    vi.useFakeTimers()
    const stall = vi.fn()
    const w = stallWatch(stall)
    w.moved(100)
    w.uploaded()
    vi.advanceTimersByTime(119_000)
    expect(stall).not.toHaveBeenCalled()
    vi.advanceTimersByTime(2000)
    expect(stall).toHaveBeenCalledOnce()
    const quiet = vi.fn()
    const w2 = stallWatch(quiet)
    w2.stop()
    vi.advanceTimersByTime(300_000)
    expect(quiet).not.toHaveBeenCalled()
  })
})

describe('a send written into the state at once', () => {
  it('marks the assignment sent and keeps what the earlier send knew', () => {
    const a = work(5, { submission: sub('needs_redo', { attempts: 2, first_submitted_at: ist('2026-11-25'), on_time: false }) })
    const b = work(9)
    const s = withSend(state({ assignments: [a, b] }), { assignmentId: a.id, links: ['https://youtu.be/x'], note: '  done  ', sendId: '11111111-1111-4111-8111-111111111111' }, 'ai_checking', ist('2026-12-22'))
    expect(s.assignments[0]!.submission).toMatchObject({ id: '11111111-1111-4111-8111-111111111111', status: 'ai_checking', attempts: 3, on_time: false, first_submitted_at: ist('2026-11-25'), note: 'done', links: ['https://youtu.be/x'], review_note: null })
    expect(s.assignments[1]).toBe(b)
    const first = withSend(state({ assignments: [b] }), { assignmentId: b.id, links: [], note: '', sendId: '11111111-1111-4111-8111-111111111111' }, 'needs_review', ist('2026-12-22'))
    expect(first.assignments[0]!.submission).toMatchObject({ id: '11111111-1111-4111-8111-111111111111', status: 'needs_review', attempts: 1, note: null })
  })
})
