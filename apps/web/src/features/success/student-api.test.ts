import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/shared/api/client'
import {
  CHECK_WATCH_MS,
  checkingAge,
  currentToken,
  joinCode,
  keepSignIn,
  linkBatch,
  nextLook,
  plainPath,
  rememberJoinCode,
  signedInWith,
  signInWithCode,
  stallWatch,
  studentSignOut,
  withSend,
} from './student-api'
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

describe('a number typed under a join link', () => {
  const b7 = { app_title: 'Success Tracker', program_name: 'Wedding Photography Mastery', batch_name: 'Batch 7', open: true }

  it('goes out once the link’s batch is known, without asking twice', async () => {
    const read = vi.fn()
    await expect(linkBatch(b7, read)).resolves.toEqual({ batch: b7 })
    expect(read).not.toHaveBeenCalled()
  })

  it('waits for the link’s batch when it has not been read yet', async () => {
    const read = vi.fn(() => Promise.resolve({ data: b7, error: null }))
    await expect(linkBatch(undefined, read)).resolves.toEqual({ batch: b7 })
    expect(read).toHaveBeenCalledOnce()
  })

  it('is not sent under a link that is no batch’s any more', async () => {
    // Archived, or replaced by New link. To the server such a code is no code: the number would be
    // answered as at the plain address ("You are joining" another batch).
    const gone = () => Promise.resolve({ data: undefined, error: new ApiError(404, 'This link is old. Ask your coach for the new one.') })
    await expect(linkBatch(undefined, gone)).resolves.toEqual({ dead: true })
  })

  it('is not sent while the link could not be read, and says why', async () => {
    const down = () => Promise.resolve({ data: undefined, error: new ApiError(503, 'We could not open this link just now. Try again in a moment.') })
    await expect(linkBatch(undefined, down)).resolves.toEqual({ failed: 'We could not open this link just now. Try again in a moment.' })
    const offline = () => Promise.resolve({ data: undefined, error: new ApiError(0, 'Could not reach the server. Check your internet and try again.') })
    await expect(linkBatch(undefined, offline)).resolves.toEqual({ failed: 'Could not reach the server. Check your internet and try again.' })
    await expect(linkBatch(undefined, () => Promise.resolve({ data: undefined, error: new Error('x') }))).resolves.toEqual({ failed: 'Something went wrong. Please try again.' })
  })
})

/** A phone's storage, for a test: the suite runs where there is none. */
function fakeStorage() {
  const kept = new Map<string, string>()
  return {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  }
}
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('the join code this phone remembers', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('is kept by a sign-in that worked, with the code it was made with', () => {
    vi.stubGlobal('localStorage', fakeStorage())
    expect(joinCode()).toBeNull()
    keepSignIn('token-1', 'AB12CD34')
    expect(currentToken()).toBe('token-1')
    expect(joinCode()).toBe('AB12CD34')
    expect(signedInWith()).toBe('AB12CD34')
    // A sign-in made at the plain address: the plain address means no batch.
    keepSignIn('token-2', null)
    expect(currentToken()).toBe('token-2')
    expect(joinCode()).toBeNull()
    expect(signedInWith()).toBeNull()
  })

  it('is forgotten on sign-out, so the next number typed here is not sent to that batch', async () => {
    vi.stubGlobal('localStorage', fakeStorage())
    const fetched = vi.fn(() => Promise.resolve(answer({ ok: true })))
    vi.stubGlobal('fetch', fetched)
    keepSignIn('token-1', 'AB12CD34')
    await studentSignOut()
    expect(fetched).toHaveBeenCalledOnce()
    expect(currentToken()).toBeNull()
    expect(signedInWith()).toBeNull()
    expect(joinCode()).toBeNull()
  })

  it('is forgotten on sign-out even when the server could not be told', async () => {
    vi.stubGlobal('localStorage', fakeStorage())
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(answer({ error: 'no' }, 500))))
    rememberJoinCode('AB12CD34')
    await studentSignOut()
    expect(joinCode()).toBeNull()
  })
})

describe('a request that could not be made with the client header', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('says the client in the address, with ? or &', () => {
    expect(plainPath('/me')).toBe('/me?client=2')
    expect(plainPath('/leaders?scope=batch')).toBe('/leaders?scope=batch&client=2')
  })

  it('is tried once more without the header and with ?client=2, and stays that way for the two minutes', async () => {
    // A fresh copy: "plain for two minutes" is kept for the whole tab.
    vi.resetModules()
    const calls: { url: string; client: string | null }[] = []
    let dropped = false
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init: { headers: Record<string, string> }) => {
        calls.push({ url: String(url), client: init.headers['X-Success-Client'] ?? null })
        if (!dropped) {
          dropped = true
          // What a browser throws for a request that never left: a network change, or a pre-flight an old API refused.
          return Promise.reject(new TypeError('Failed to fetch'))
        }
        return Promise.resolve(answer({ app_title: 'Success Tracker', program_name: 'Wedding Photography Mastery', batch_name: 'Batch 7', open: true }))
      }),
    )
    const api = await import('./student-api')
    await expect(api.studentJoinInfo('AB12CD34')).resolves.toMatchObject({ batch_name: 'Batch 7' })
    expect(calls).toHaveLength(2)
    expect(calls[0]).toMatchObject({ client: '2' })
    expect(calls[0]!.url.endsWith('/public/success/join/AB12CD34')).toBe(true)
    // The second try: no header (an old API refuses it), and the client said where a new API still reads it.
    expect(calls[1]).toMatchObject({ client: null })
    expect(calls[1]!.url.endsWith('/public/success/join/AB12CD34?client=2')).toBe(true)

    await api.studentJoinInfo('AB12CD34')
    expect(calls[2]).toMatchObject({ client: null })
    expect(calls[2]!.url.endsWith('?client=2')).toBe(true)
  })

  it('sends the header, and nothing in the address, while requests go through', async () => {
    vi.resetModules()
    const urls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        urls.push(String(url))
        return Promise.resolve(answer({ app_title: 'Success Tracker', program_name: 'Wedding Photography Mastery', batch_name: 'Batch 7', open: true }))
      }),
    )
    const api = await import('./student-api')
    await api.studentJoinInfo('AB12CD34')
    expect(urls).toHaveLength(1)
    expect(urls[0]).not.toContain('client=')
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
