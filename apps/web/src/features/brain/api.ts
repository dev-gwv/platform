import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  aiModelsResponse, brainAction, brainEvent, brainGaps, brainPlatformSettings, brainState, brainThread, brainThreadDetail, createdApiKey, studioAiState, studioApiKey, z,
  type AiProvider, type BrainEvent, type BrainPlatformSettings,
} from '@ipc/contracts'
import { ApiError, callApi, NETWORK_MESSAGE, rotateTokens, SLOW_TIMEOUT_MS } from '@/shared/api/client'
import { config } from '@/shared/config'
import { getToken } from '@/shared/auth/token'

/** The first word is on persist-cache's never-keep list: a chat about the studio's money does not stay on a shared computer. */
export const brainKeys = {
  all: ['brain'] as const,
  state: ['brain', 'state'] as const,
  gaps: ['brain', 'gaps'] as const,
  threads: ['brain', 'threads'] as const,
  thread: (id: string) => ['brain', 'thread', id] as const,
  ai: ['brain', 'ai'] as const,
  keys: ['brain', 'keys'] as const,
  platform: ['brain', 'platform'] as const,
}
export type ThreadDetail = z.infer<typeof brainThreadDetail>

export const useBrainState = () => useQuery({ queryKey: brainKeys.state, queryFn: () => callApi('/brain/state', { responseSchema: brainState }) })
export const useBrainGaps = () => useQuery({ queryKey: brainKeys.gaps, queryFn: () => callApi('/brain/gaps', { responseSchema: brainGaps }), staleTime: 60_000 })
export const useThreads = () => useQuery({ queryKey: brainKeys.threads, queryFn: () => callApi('/brain/threads', { responseSchema: brainThread.array() }) })
export const useThread = (id: string, live: boolean) =>
  useQuery({
    queryKey: brainKeys.thread(id),
    queryFn: () => callApi(`/brain/threads/${id}`, { responseSchema: brainThreadDetail }),
    enabled: !!id && !live,
    // An answer still being written on the server (this page was closed and opened again).
    refetchInterval: (q) => (q.state.data?.messages.some((m) => m.status === 'working') ? 3000 : false),
  })

export function useDeleteThread() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => callApi(`/brain/threads/${id}`, { method: 'DELETE', responseSchema: z.unknown() }),
    onSuccess: (_r, id) => {
      qc.removeQueries({ queryKey: brainKeys.thread(id) })
      return qc.invalidateQueries({ queryKey: brainKeys.threads })
    },
  })
}

/** Confirm or cancel what the brain prepared. A confirmed one changed real work, so everything on screen elsewhere is asked again. */
export function useDecide() {
  const qc = useQueryClient()
  return useMutation({
    // The chat rides along: the person may have opened another one by the time the answer is back.
    mutationFn: (v: { id: string; yes: boolean; threadId: string }) =>
      callApi(`/brain/actions/${v.id}/${v.yes ? 'confirm' : 'cancel'}`, { method: 'POST', body: {}, responseSchema: brainAction, timeoutMs: SLOW_TIMEOUT_MS }),
    onSuccess: (a, v) => {
      qc.setQueryData<ThreadDetail>(brainKeys.thread(v.threadId), (t) =>
        t ? { ...t, messages: t.messages.map((m) => ({ ...m, actions: m.actions.map((x) => (x.id === a.id ? a : x)) })) } : t,
      )
      if (a.status === 'done') void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'brain' || q.queryKey[1] === 'gaps' })
    },
    onError: (_e, v) => void qc.invalidateQueries({ queryKey: brainKeys.thread(v.threadId) }),
  })
}

/** Whole events out of a growing text. Pure, tested. */
export function takeEvents(buf: string): { events: BrainEvent[]; rest: string } {
  const parts = buf.split('\n\n')
  const rest = parts.pop() ?? ''
  const events = parts.flatMap((p) => {
    const line = p.split('\n').find((l) => l.startsWith('data:'))
    if (!line) return []
    try {
      const e = brainEvent.safeParse(JSON.parse(line.slice(5)))
      return e.success ? [e.data] : []
    } catch {
      return []
    }
  })
  return { events, rest }
}

/**
 * Ask, and hear the answer as it is written. `callApi` reads a whole reply at
 * once, so this has its own request; a token that aged out is renewed and the
 * question sent again, once, as there.
 */
export async function askBrain(q: { text: string; thread_id: string | null }, on: (e: BrainEvent) => void): Promise<void> {
  const send = () =>
    fetch(`${config.apiBaseUrl}/brain/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken() ?? ''}` },
      body: JSON.stringify(q),
    }).catch(() => {
      throw new ApiError(0, NETWORK_MESSAGE)
    })
  let res = await send()
  if (res.status === 401 && (await rotateTokens())) res = await send()
  if (!res.ok || !res.body) {
    const j = (await res.json().catch(() => null)) as { error?: string } | null
    throw new ApiError(res.status, j?.error ?? 'The brain is not available just now.')
  }
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  let ended = false
  for (;;) {
    const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }))
    if (value) {
      const t = takeEvents(buf + dec.decode(value, { stream: true }))
      buf = t.rest
      for (const e of t.events) {
        if (e.type === 'done') ended = true
        on(e)
      }
    }
    if (done) break
  }
  // The line dropped, not the answer: the server goes on writing it.
  if (!ended) throw new ApiError(0, LINE_LOST)
}
export const LINE_LOST = 'The connection dropped. The answer is still being written.'

// ── Settings ───────────────────────────────────────────────────────────
export const useStudioAi = () => useQuery({ queryKey: brainKeys.ai, queryFn: () => callApi('/brain/setup/ai', { responseSchema: studioAiState }) })
function useAiWrite<V>(call: (v: V) => Promise<z.infer<typeof studioAiState>>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: call,
    onSuccess: (r) => {
      qc.setQueryData(brainKeys.ai, r)
      void qc.invalidateQueries({ queryKey: brainKeys.state })
    },
  })
}
export const useModels = () =>
  useMutation({
    mutationFn: (v: { provider: AiProvider; key?: string }) => callApi('/brain/setup/ai/models', { method: 'POST', body: v, responseSchema: aiModelsResponse }),
  })
export const useSaveAi = () =>
  useAiWrite((v: { provider: AiProvider; model: string; key?: string }) =>
    callApi('/brain/setup/ai', { method: 'PUT', body: v, responseSchema: studioAiState, timeoutMs: SLOW_TIMEOUT_MS }))
export const useSwitchAi = () => useAiWrite((is_on: boolean) => callApi('/brain/setup/ai', { method: 'PATCH', body: { is_on }, responseSchema: studioAiState }))
export const useRemoveAi = () => useAiWrite((_v: void) => callApi('/brain/setup/ai', { method: 'DELETE', responseSchema: studioAiState }))

export const useApiKeys = () => useQuery({ queryKey: brainKeys.keys, queryFn: () => callApi('/brain/setup/api-keys', { responseSchema: studioApiKey.array() }) })
export function useMakeKey() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: { name: string; can_act: boolean }) => callApi('/brain/setup/api-keys', { method: 'POST', body: v, responseSchema: createdApiKey }),
    onSuccess: () => qc.invalidateQueries({ queryKey: brainKeys.keys }),
  })
}
export function useRemoveKey() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => callApi(`/brain/setup/api-keys/${id}`, { method: 'DELETE', responseSchema: z.unknown() }),
    onSuccess: () => qc.invalidateQueries({ queryKey: brainKeys.keys }),
  })
}

export const useBrainPlatform = () => useQuery({ queryKey: brainKeys.platform, queryFn: () => callApi('/platform/brain', { responseSchema: brainPlatformSettings }) })
export function useSaveBrainPlatform() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: Pick<BrainPlatformSettings, 'brain_enabled' | 'brain_model' | 'brain_daily_questions' | 'brain_daily_usd'>) =>
      callApi('/platform/brain', { method: 'PUT', body: v, responseSchema: brainPlatformSettings }),
    onSuccess: (r) => {
      qc.setQueryData(brainKeys.platform, r)
      void qc.invalidateQueries({ queryKey: brainKeys.state })
    },
  })
}
