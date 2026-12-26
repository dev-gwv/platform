import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MutationObserver, QueryClient } from '@tanstack/react-query'
import { stReminderState } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { testId } from './fixtures'
import { askAgainEvery, fetchReminders, readReminders, reminderKeys, remindOptions, stopRemindersOptions } from './api-reminders'

// The server's answers are given by hand here; the rest of the client stays as it is.
const callApi = vi.hoisted(() => vi.fn())
vi.mock('@/shared/api/client', async (real) => ({ ...(await real<Record<string, unknown>>()), callApi }))

const B = testId(1)
const answer = {
  available: true,
  why: null,
  reason: null,
  number: '98765 43210',
  pause: { min: 15, max: 20 },
  auto: { class: true, assignment: false, at_risk: false },
  today: { sent: 3, waiting: 2, did_not_go: 1, left_out: 0, limit: 500 },
  recent: [{ member_id: testId(5), kind: 'class', target_id: testId(110), status: 'queued', at: '2026-12-26T09:30:00.000Z', why: null }],
}

// A block body: what `beforeEach` is handed back it runs after the test, and `mockReset()` hands back the mock itself.
beforeEach(() => {
  callApi.mockReset()
})

describe('how reminders stand', () => {
  it('reads the server’s answer through its contract', async () => {
    callApi.mockResolvedValueOnce(answer)
    expect(await fetchReminders(B)).toEqual(stReminderState.parse(answer))
    expect(callApi).toHaveBeenCalledWith(`/success/batches/${B}/reminders`, expect.anything())
  })

  it('reads an older server (404) as nothing to draw, not as a failure', async () => {
    callApi.mockRejectedValueOnce(new ApiError(404, 'Not found'))
    expect(await fetchReminders(B)).toBeNull()
  })

  it('reads an answer this build cannot read as nothing to draw', async () => {
    callApi.mockResolvedValueOnce({ ok: true })
    expect(await fetchReminders(B)).toBeNull()
    callApi.mockResolvedValueOnce({ ...answer, why: 'a reason added later' })
    expect(await fetchReminders(B)).toBeNull()
    // What an older build kept on the device, read again.
    expect(readReminders(null)).toBeNull()
    expect(readReminders(undefined)).toBeNull()
    expect(readReminders('nonsense')).toBeNull()
  })

  it('still fails on a real failure, so the page asks again', async () => {
    const down = new ApiError(500, 'Something went wrong.')
    callApi.mockRejectedValueOnce(down)
    await expect(fetchReminders(B)).rejects.toBe(down)
  })

  it('asks again every few seconds only while something is lined up or going', () => {
    const state = stReminderState.parse(answer)
    expect(askAgainEvery(state, true)).toBe(5_000)
    expect(askAgainEvery(state, false)).toBe(15_000)
    // Not sending: nothing moves, so it asks rarely.
    expect(askAgainEvery({ ...state, available: false, why: 'not_sending' }, true)).toBe(30_000)
    expect(askAgainEvery({ ...state, today: { ...state.today, waiting: 0 }, recent: [] }, true)).toBe(false)
    expect(askAgainEvery(null, true)).toBe(false)
  })
})

describe('a press and Stop the rest', () => {
  const B_KEY = { queryKey: ['success-admin', 'reminders', B] }
  const would = { queued: 2, already: 0, left_out: [], sample: 'Hi,', first_at: null, last_at: null }

  it('reads nothing again after a dry run, and only the reminders after a real one', async () => {
    const qc = new QueryClient()
    const again = vi.spyOn(qc, 'invalidateQueries')
    const remind = new MutationObserver(qc, remindOptions(qc, B))
    callApi.mockResolvedValue(would)
    expect(await remind.mutate({ kind: 'at_risk', dry: true })).toEqual(would)
    expect(callApi).toHaveBeenLastCalledWith(`/success/batches/${B}/reminders`, expect.objectContaining({ method: 'POST', body: { kind: 'at_risk', dry: true } }))
    expect(again).not.toHaveBeenCalled()
    await remind.mutate({ kind: 'class', mission_id: testId(110), dry: false })
    expect(callApi).toHaveBeenLastCalledWith(`/success/batches/${B}/reminders`, expect.objectContaining({ body: { kind: 'class', mission_id: testId(110), dry: false } }))
    expect(again).toHaveBeenCalledExactlyOnceWith(B_KEY)
    expect(reminderKeys.state(B)).toEqual(B_KEY.queryKey)
  })

  it('reads the reminders again after a Send that failed: its answer may be lost while the students were lined up', async () => {
    const qc = new QueryClient()
    const again = vi.spyOn(qc, 'invalidateQueries')
    const remind = new MutationObserver(qc, remindOptions(qc, B))
    const lost = new ApiError(0, 'The server is taking too long to answer. Try again in a moment.')
    callApi.mockRejectedValue(lost)
    await expect(remind.mutate({ kind: 'at_risk', dry: true })).rejects.toBe(lost)
    expect(again).not.toHaveBeenCalled()
    await expect(remind.mutate({ kind: 'at_risk', dry: false })).rejects.toBe(lost)
    expect(again).toHaveBeenCalledExactlyOnceWith(B_KEY)
  })

  it('stops the waiting ones of what the sheet is about, and reads the reminders again', async () => {
    const qc = new QueryClient()
    const again = vi.spyOn(qc, 'invalidateQueries')
    const stop = new MutationObserver(qc, stopRemindersOptions(qc, B))
    callApi.mockResolvedValue({ stopped: 4 })
    expect(await stop.mutate({ kind: 'assignment', assignment_id: B })).toEqual({ stopped: 4 })
    expect(callApi).toHaveBeenLastCalledWith(`/success/batches/${B}/reminders/cancel`, expect.objectContaining({ method: 'POST', body: { kind: 'assignment', assignment_id: B } }))
    expect(again).toHaveBeenCalledExactlyOnceWith(B_KEY)
  })
})
