import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Env } from '../../context'

/**
 * Where student reminders sit in the five-second tick (0349): last, after
 * crew messages and follow-ups, so they never hold those up; and fenced off
 * both ways, so a failure before them never skips them and a failure of
 * theirs never stops the timer. No database and no network: every step is a
 * stand-in that only records that it ran. What the sender itself does with a
 * reminder is in reminder-sender-db.test.ts.
 */
const ran = vi.hoisted(() => ({
  order: [] as string[],
  fail: new Set<string>(),
  warned: [] as string[],
}))
const step = (name: string) => async () => {
  ran.order.push(name)
  if (ran.fail.has(name)) throw new Error(`${name} failed`)
  return 0
}

// The crew step and the start-up sweep only ask the database; here it has nothing for them.
vi.mock('../../lib/db', () => ({
  withService: vi.fn(async () => {
    if (ran.fail.has('crew')) throw new Error('crew failed')
    return []
  }),
}))
vi.mock('../../lib/sequence-sender', () => ({ runPacedSequenceSends: vi.fn(step('follow-ups')) }))
vi.mock('../../lib/studio-sender', () => ({ recheckWasender: vi.fn(step('recheck')), sendStudioText: vi.fn(), studioNumber: vi.fn() }))
vi.mock('./reminder-sender', () => ({ runStudentReminders: vi.fn(step('student reminders')) }))
vi.mock('../../lib/log', () => ({
  describeError: (err: unknown) => ({ message: err instanceof Error ? err.message : String(err) }),
  log: {
    warn: (_o: unknown, msg: string) => ran.warned.push(msg),
    error: (_o: unknown, msg: string) => ran.warned.push(msg),
    info: () => undefined,
  },
}))

const { startCrewWhatsapp } = await import('../../lib/crew-whatsapp')
const env = { WHATSAPP_TOKEN_KEY: 'k'.repeat(32), ENVIRONMENT: 'production' } as unknown as Env

/** One tick of the timer, run to its end. */
async function tick(): Promise<void> {
  const stop = startCrewWhatsapp(env, 1_000)
  await vi.advanceTimersByTimeAsync(1_000)
  await stop()
}

beforeEach(() => {
  vi.useFakeTimers()
  ran.order = []
  ran.fail = new Set()
  ran.warned = []
})
afterEach(() => {
  vi.useRealTimers()
})

describe('the five-second tick', () => {
  it('sends student reminders last, after follow-ups and the look at broken links', async () => {
    await tick()
    expect(ran.order).toEqual(['follow-ups', 'recheck', 'student reminders'])
    expect(ran.warned).toEqual([])
  })

  it('a failed crew run or follow-up run never skips them', async () => {
    ran.fail = new Set(['crew', 'follow-ups'])
    await tick()
    expect(ran.order).toEqual(['follow-ups', 'student reminders'])
    expect(ran.warned).toContain('crew WhatsApp run failed')
    expect(ran.warned).toContain('paced WhatsApp run failed')
    expect(ran.warned).not.toContain('student reminders run failed')
  })

  it('their own failure is said and stops nothing: the next tick runs every step again', async () => {
    ran.fail = new Set(['student reminders'])
    const stop = startCrewWhatsapp(env, 1_000)
    await vi.advanceTimersByTimeAsync(1_000)
    await vi.advanceTimersByTimeAsync(1_000)
    await stop()
    expect(ran.order).toEqual(['follow-ups', 'recheck', 'student reminders', 'follow-ups', 'recheck', 'student reminders'])
    expect(ran.warned.filter((w) => w === 'student reminders run failed')).toHaveLength(2)
    expect(ran.warned).not.toContain('paced WhatsApp run failed')
  })

  it('is off where the server cannot open the studios’ keys, and in tests', async () => {
    for (const off of [{ ENVIRONMENT: 'production' }, { WHATSAPP_TOKEN_KEY: 'k'.repeat(32), ENVIRONMENT: 'test' }]) {
      const stop = startCrewWhatsapp(off as unknown as Env, 1_000)
      await vi.advanceTimersByTimeAsync(3_000)
      await stop()
    }
    expect(ran.order).toEqual([])
  })
})
