import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { stAssignment, stQueueItem, z } from '@ipc/contracts'
import { ApiError, callApi, fetchFileBlob } from '@/shared/api/client'
import { config } from '@/shared/config'
import { adminKeys, currentToken, studentKeys } from './api'

/**
 * Assignments and the AI check (0326): the student's send (photos, a link, a
 * note, with upload progress) and their own photos; the studio's assignments
 * and its "To check" queue.
 */

// ── Student ────────────────────────────────────────────────────────────

export interface SendInput {
  assignmentId: string
  photos: File[]
  links: string[]
  note: string
}

/** Send an assignment. XHR, not fetch, so the big button can show how far the upload has got. */
export function sendAssignment(
  v: SendInput,
  onProgress: (pct: number) => void,
): Promise<{ status: 'ai_checking' | 'needs_review' }> {
  return new Promise((resolve, reject) => {
    const form = new FormData()
    for (const p of v.photos) form.append('photos', p, p.name)
    for (const l of v.links) form.append('links', l)
    if (v.note.trim()) form.append('note', v.note.trim())
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${config.apiBaseUrl}/public/success/assignments/${v.assignmentId}/submit`)
    const token = currentToken()
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    xhr.timeout = 180_000
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100))
    }
    xhr.onload = () => {
      let json: unknown = {}
      try {
        json = JSON.parse(xhr.responseText)
      } catch {
        json = {}
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        const status =
          (json as { status?: string }).status === 'needs_review' ? 'needs_review' : 'ai_checking'
        resolve({ status })
        return
      }
      const msg =
        typeof json === 'object' && json && 'error' in json
          ? String((json as { error: unknown }).error)
          : 'We could not send it. Please try again.'
      reject(new ApiError(xhr.status, msg))
    }
    xhr.onerror = () =>
      reject(new ApiError(0, 'Could not reach the server. Check your internet and try again.'))
    xhr.ontimeout = () =>
      reject(
        new ApiError(
          0,
          'The upload took too long. Try fewer or smaller photos, or a better connection.',
        ),
      )
    xhr.send(form)
  })
}

export function useSendAssignment() {
  const qc = useQueryClient()
  const [progress, setProgress] = useState(0)
  const m = useMutation({
    mutationFn: (v: SendInput) => {
      setProgress(0)
      return sendAssignment(v, setProgress)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: studentKeys.me }),
  })
  return { ...m, progress }
}

/**
 * A private photo as an object URL: fetched with the student's own token
 * (student) or the studio session (admin), because an <img src> carries
 * neither.
 */
export function usePhotoUrl(
  fileId: string,
  who: 'student' | 'studio',
): { url: string | null; failed: boolean } {
  const [state, setState] = useState<{ url: string | null; failed: boolean }>({
    url: null,
    failed: false,
  })
  useEffect(() => {
    const ctl = new AbortController()
    let made: string | null = null
    const load =
      who === 'studio'
        ? fetchFileBlob(`/success/files/${fileId}`, ctl.signal)
        : fetch(`${config.apiBaseUrl}/public/success/files/${fileId}`, {
            headers: { Authorization: `Bearer ${currentToken() ?? ''}` },
            signal: ctl.signal,
          }).then((r) => {
            if (!r.ok) throw new Error(String(r.status))
            return r.blob()
          })
    load
      .then((b) => {
        made = URL.createObjectURL(b)
        setState({ url: made, failed: false })
      })
      .catch(() => {
        if (!ctl.signal.aborted) setState({ url: null, failed: true })
      })
    return () => {
      ctl.abort()
      if (made) URL.revokeObjectURL(made)
    }
  }, [fileId, who])
  return state
}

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
