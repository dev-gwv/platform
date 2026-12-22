import { queryOptions, useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query'
import { stAssignment, stQueueItem, stQueuePage, z } from '@ipc/contracts'
import type { StQueueItem } from '@ipc/contracts'
import { callApi } from '@/shared/api/client'
import { adminKeys, asRead } from './api'

/**
 * Assignments and the AI check (0326), studio side: the assignments and the
 * "To check" queue. The student's send is in `student-api.ts`; a private
 * photo's address is `photo.ts`.
 */

// ── Studio ─────────────────────────────────────────────────────────────

export type QueueWhich = 'to_check' | 'all'
/** '' = every mission, a mission's number, or 'monthly'. */
export type QueueMission = string

export const workKeys = {
  assignments: (batchId: string) => ['success-admin', 'assignments', batchId] as const,
  queue: (batchId: string, which: QueueWhich, mission: QueueMission = '') =>
    ['success-admin', 'queue', batchId, which, mission] as const,
  sends: (batchId: string, mission: QueueMission) => ['success-admin', 'sends', batchId, mission] as const,
}

const assignmentList = stAssignment.array()
const sendList = stQueueItem.array()
// A kept answer is read through its contract again (`asRead`): one function a list, made once.
const readAssignments = asRead(assignmentList)
const readSends = asRead(sendList)

export const assignmentsQuery = (batchId: string) =>
  queryOptions({
    queryKey: workKeys.assignments(batchId),
    queryFn: () => callApi(`/success/batches/${batchId}/assignments`, { responseSchema: assignmentList }),
    select: readAssignments,
  })
export const useAssignments = (batchId: string) => useQuery(assignmentsQuery(batchId))

export const QUEUE_PAGE = 30

/** A page of the queue; a server from before 0344 answers the whole list, which reads as one last page. */
const queuePage = z.union([stQueuePage, stQueueItem.array().transform((items) => ({ items, more: false }))])
export type QueuePage = z.infer<typeof queuePage>

export function queuePath(batchId: string, which: QueueWhich, mission: QueueMission, limit: number, before: string | null): string {
  const q = new URLSearchParams({ which, limit: String(limit) })
  if (mission) q.set('mission', mission)
  if (before) q.set('before', before)
  return `/success/batches/${batchId}/submissions?${q.toString()}`
}

/** The cursor of the next page: the oldest send on this one; null when there are no older ones. */
export const olderThan = (page: QueuePage): string | null =>
  page.more && page.items.length
    ? page.items.reduce((min, x) => (x.submitted_at < min ? x.submitted_at : min), page.items[0]!.submitted_at)
    : null

/** The kept pages, each read through its contract again. */
const readPage = asRead(queuePage)
const readQueue = (kept: InfiniteData<QueuePage, string | null>): InfiniteData<QueuePage, string | null> => ({ ...kept, pages: kept.pages.map(readPage) })

/** The queue, thirty at a time (0344): `fetchNextPage` is "Show more". */
export const useQueue = (batchId: string, which: QueueWhich, mission: QueueMission = '') =>
  useInfiniteQuery({
    queryKey: workKeys.queue(batchId, which, mission),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      callApi(queuePath(batchId, which, mission, QUEUE_PAGE, pageParam), { responseSchema: queuePage }),
    getNextPageParam: (last) => olderThan(last),
    select: readQueue,
    // A send the AI is still checking settles by itself.
    refetchInterval: (q) =>
      q.state.data?.pages.some((p) => p.items.some((x) => x.status === 'ai_checking')) ? 5000 : false,
  })

/** The pages as one list, a send shown once even when two pages both carry it. */
export function queueItems(data: InfiniteData<QueuePage> | undefined): StQueueItem[] {
  const seen = new Set<string>()
  const out: StQueueItem[] = []
  for (const p of data?.pages ?? []) {
    for (const x of p.items) {
      if (seen.has(x.id)) continue
      seen.add(x.id)
      out.push(x)
    }
  }
  return out
}

/**
 * Every send on one mission's assignment (or on the monthly ones), for "Who
 * has not": read page after page until there are no older ones.
 */
export const useSendsOf = (batchId: string, mission: QueueMission | null) =>
  useQuery({
    queryKey: workKeys.sends(batchId, mission ?? ''),
    enabled: mission !== null && mission !== '',
    queryFn: async () => {
      const all = new Map<string, StQueueItem>()
      let before: string | null = null
      for (let i = 0; i < 40; i++) {
        const page: QueuePage = await callApi(queuePath(batchId, 'all', mission!, 100, before), { responseSchema: queuePage })
        for (const x of page.items) all.set(x.id, x)
        const next = olderThan(page)
        if (!next || next === before) break
        before = next
      }
      return [...all.values()]
    },
    select: readSends,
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

/** What a decision sends: a note only with a redo, a score only when the mentor picked one. */
export function reviewBody(v: { decision: 'pass' | 'redo'; note: string; score: number | null; submitted_at?: string | undefined }) {
  return {
    decision: v.decision,
    // A note is the redo's; one typed and then cancelled is never sent with a pass.
    note: v.decision === 'redo' ? v.note.trim() || null : null,
    // Left out on a pass with no pick: the AI's score stays.
    ...(v.decision === 'pass' && v.score !== null ? { score: v.score } : {}),
    // The version on the mentor's screen: the server refuses when a newer one has come.
    ...(v.submitted_at ? { submitted_at: v.submitted_at } : {}),
  }
}

export const useReview = () =>
  useAdminWrite(
    (v: { id: string; decision: 'pass' | 'redo'; note: string; score: number | null; submitted_at?: string | undefined }) =>
      callApi(`/success/submissions/${v.id}/review`, { method: 'POST', body: reviewBody(v), responseSchema: ok }),
  )

export const useRecheck = () =>
  useAdminWrite((id: string) =>
    callApi(`/success/submissions/${id}/recheck`, { method: 'POST', responseSchema: ok }),
  )
