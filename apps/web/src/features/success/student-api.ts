import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { stLeaders, stSignInResponse, stStudentState, z } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { config } from '@/shared/config'

/**
 * The student app's own small client (0324). A student is not signed in to
 * the studio: their token is their own, kept on their phone and sent as a
 * Bearer header to /public/success. The studio's screens are in `api.ts` and
 * `api-work.ts`.
 */

// ── Student ────────────────────────────────────────────────────────────

const TOKEN_KEY = 'success-student-token'

export function studentToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function setStudentToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    /* a private window: the session lasts as long as the tab */
  }
  memoryToken = token
}

const TITLE_KEY = 'success-app-title'

/** The title the student app last showed on this phone, for the sign-in page (IPC's until then). */
export function lastAppTitle(): string {
  try {
    return localStorage.getItem(TITLE_KEY) || 'IPC Success Tracker'
  } catch {
    return 'IPC Success Tracker'
  }
}

export function rememberAppTitle(title: string): void {
  try {
    localStorage.setItem(TITLE_KEY, title)
  } catch {
    /* nothing to keep */
  }
}

/** When storage is blocked, the token still lives for this tab. */
let memoryToken: string | null = null
export const currentToken = (): string | null => studentToken() ?? memoryToken

async function studentCall<T extends z.ZodTypeAny>(
  path: string,
  schema: T,
  init: { method?: string; body?: unknown } = {},
): Promise<z.infer<T>> {
  const token = currentToken()
  let res: Response
  try {
    res = await fetch(`${config.apiBaseUrl}/public/success${path}`, {
      method: init.method ?? 'GET',
      headers: {
        ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: init.body === undefined ? null : JSON.stringify(init.body),
      signal: AbortSignal.timeout(20_000),
    })
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your internet and try again.')
  }
  const json: unknown = await res.json().catch(() => ({}))
  if (!res.ok) {
    const msg =
      typeof json === 'object' && json && 'error' in json
        ? String((json as { error: unknown }).error)
        : 'Something went wrong.'
    throw new ApiError(res.status, msg)
  }
  return schema.parse(json)
}

export const studentSignIn = (phone: string, batchId?: string, name?: string) =>
  studentCall('/sign-in', stSignInResponse, {
    method: 'POST',
    body: { phone, batch_id: batchId ?? null, name: name ?? null },
  })

export async function studentSignOut(): Promise<void> {
  await studentCall('/sign-out', z.object({ ok: z.boolean() }), { method: 'POST' }).catch(
    () => undefined,
  )
  setStudentToken(null)
}

/** Keyed under 'session' so the device's query cache never keeps a student's data. */
export const studentKeys = {
  me: ['session', 'success-student', 'me'] as const,
  leaders: (scope: 'batch' | 'all') => ['session', 'success-student', 'leaders', scope] as const,
}

export function useStudentState() {
  return useQuery({
    queryKey: studentKeys.me,
    queryFn: () => studentCall('/me', stStudentState),
    enabled: !!currentToken(),
    // While the AI is checking a send, look again every few seconds.
    refetchInterval: (q) =>
      q.state.data?.assignments.some((a) => a.submission?.status === 'ai_checking') ? 4000 : false,
    retry: (n, e) => !(e instanceof ApiError && e.status === 401) && n < 2,
  })
}

export function useStudentLeaders(scope: 'batch' | 'all') {
  return useQuery({
    queryKey: studentKeys.leaders(scope),
    queryFn: () => studentCall(`/leaders?scope=${scope}`, stLeaders),
    enabled: !!currentToken(),
    retry: (n, e) => !(e instanceof ApiError && e.status === 401) && n < 2,
  })
}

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
