import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { stRemindCancelResponse, stRemindResponse, stReminderState, z } from '@ipc/contracts'
import type { StRemindCancelRequest, StRemindRequest, StReminderState } from '@ipc/contracts'
import { ApiError, callApi } from '@/shared/api/client'
import { anythingWaits } from './remind-logic'

/**
 * WhatsApp reminders to a batch's students, studio side (0349): how they
 * stand, a press (and the dry run before it), and Stop the rest.
 *
 * The website is updated minutes before the server. Until the server knows
 * reminders its answer is a 404, read here as `null`: every screen draws
 * nothing new on `null`, and sends neither `reminders` nor `no_reminders`.
 */

export const reminderKeys = {
  /** Under 'success-admin', so a save of the batch or of a student reads it again with the rest of the tracker. */
  state: (batchId: string) => ['success-admin', 'reminders', batchId] as const,
}

const answer = stReminderState.nullable()

/** An answer read through its contract, fresh or kept on the device: one this build cannot read is "nothing to draw", never a broken screen. */
export function readReminders(raw: unknown): StReminderState | null {
  const r = answer.safeParse(raw)
  return r.success ? r.data : null
}

export async function fetchReminders(batchId: string): Promise<StReminderState | null> {
  try {
    return readReminders(await callApi(`/success/batches/${batchId}/reminders`, { responseSchema: z.unknown() }))
  } catch (e) {
    // An older server has no such route.
    if (e instanceof ApiError && e.status === 404) return null
    throw e
  }
}

/**
 * How often to ask again. Only while something is lined up or going: every
 * 5 seconds where the counter is on screen (`watch`), every 15 elsewhere;
 * every 30 while the number is not sending, because nothing moves then.
 */
export function askAgainEvery(state: StReminderState | null | undefined, watch: boolean): number | false {
  if (!anythingWaits(state)) return false
  if (!state!.available) return 30_000
  return watch ? 5_000 : 15_000
}

/**
 * How reminders stand for a batch; `null` = an older server. `watch` is for
 * the sheet that shows the counter.
 */
export const useReminders = (batchId: string | null, watch = false) =>
  useQuery({
    queryKey: reminderKeys.state(batchId ?? ''),
    enabled: !!batchId,
    queryFn: () => fetchReminders(batchId!),
    select: readReminders,
    refetchInterval: (q) => askAgainEvery(readReminders(q.state.data), watch),
  })

/**
 * Send a reminder, or (with `dry`) ask what a Send would do: who gets it, the
 * first student's message and when the last one leaves. A dry run changes
 * nothing; a real one is read back at once, so the counter and the rows move.
 * Only the reminders are read again: nothing else in the tracker has changed.
 */
export function remindOptions(qc: QueryClient, batchId: string) {
  return {
    mutationFn: (body: StRemindRequest) => callApi(`/success/batches/${batchId}/reminders`, { method: 'POST', body, responseSchema: stRemindResponse }),
    onSuccess: (_answer: unknown, body: StRemindRequest) => (body.dry ? undefined : qc.invalidateQueries({ queryKey: reminderKeys.state(batchId) })),
    // A Send whose answer never arrived may still have lined them up: read how it stands, so the counter is true.
    onError: (_e: unknown, body: StRemindRequest) => (body.dry ? undefined : qc.invalidateQueries({ queryKey: reminderKeys.state(batchId) })),
  }
}
export const useRemind = (batchId: string) => {
  const qc = useQueryClient()
  return useMutation(remindOptions(qc, batchId))
}

/** Stop the rest: every reminder still waiting about what the sheet is about, pressed or sent by itself. */
export function stopRemindersOptions(qc: QueryClient, batchId: string) {
  return {
    mutationFn: (body: StRemindCancelRequest) =>
      callApi(`/success/batches/${batchId}/reminders/cancel`, { method: 'POST', body, responseSchema: stRemindCancelResponse }),
    onSuccess: () => qc.invalidateQueries({ queryKey: reminderKeys.state(batchId) }),
  }
}
export const useStopReminders = (batchId: string) => {
  const qc = useQueryClient()
  return useMutation(stopRemindersOptions(qc, batchId))
}
