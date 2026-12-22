import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { stAssignment, stQueueItem, z } from '@ipc/contracts'
import { callApi } from '@/shared/api/client'
import { adminKeys } from './api'

/**
 * Assignments and the AI check (0326), studio side: the assignments and the
 * "To check" queue. The student's send is in `student-api.ts`; a private
 * photo's address is `photo.ts`.
 */

// ── Studio ─────────────────────────────────────────────────────────────

export const workKeys = {
  assignments: (batchId: string) => ['success-admin', 'assignments', batchId] as const,
  queue: (batchId: string, which: 'to_check' | 'all') =>
    ['success-admin', 'queue', batchId, which] as const,
}

export const useAssignments = (batchId: string) =>
  useQuery({
    queryKey: workKeys.assignments(batchId),
    queryFn: () =>
      callApi(`/success/batches/${batchId}/assignments`, { responseSchema: stAssignment.array() }),
  })

export const useQueue = (batchId: string, which: 'to_check' | 'all') =>
  useQuery({
    queryKey: workKeys.queue(batchId, which),
    queryFn: () =>
      callApi(`/success/batches/${batchId}/submissions?which=${which}`, {
        responseSchema: stQueueItem.array(),
      }),
    // A send the AI is still checking settles by itself.
    refetchInterval: (q) => (q.state.data?.some((x) => x.status === 'ai_checking') ? 5000 : false),
  })

const ok = z.object({ ok: z.boolean() })

function useAdminWrite<V>(fn: (v: V) => Promise<unknown>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: () => qc.invalidateQueries({ queryKey: adminKeys.all }),
  })
}

export type AssignmentBody = Record<string, unknown>

export const useSaveAssignment = () =>
  useAdminWrite((v: { batchId: string; id: string | null; body: AssignmentBody }) =>
    v.id
      ? callApi(`/success/assignments/${v.id}`, {
          method: 'PATCH',
          body: v.body,
          responseSchema: stAssignment,
        })
      : callApi(`/success/batches/${v.batchId}/assignments`, {
          method: 'POST',
          body: v.body,
          responseSchema: stAssignment,
        }),
  )

export const useDeleteAssignment = () =>
  useAdminWrite((id: string) =>
    callApi(`/success/assignments/${id}`, { method: 'DELETE', responseSchema: ok }),
  )

export const useReview = () =>
  useAdminWrite(
    (v: { id: string; decision: 'pass' | 'redo'; note: string; score: number | null }) =>
      callApi(`/success/submissions/${v.id}/review`, {
        method: 'POST',
        body: { decision: v.decision, note: v.note.trim() || null, score: v.score },
        responseSchema: ok,
      }),
  )

export const useRecheck = () =>
  useAdminWrite((id: string) =>
    callApi(`/success/submissions/${id}/recheck`, { method: 'POST', responseSchema: ok }),
  )
