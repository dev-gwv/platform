import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  stAttendanceView,
  stBatchList,
  stCsvPreview,
  stImportResult,
  stLeaders,
  stMember,
  stMission,
  stMissionPlanResult,
  stOverview,
  stProgram,
  stSheetPreview,
  stSignInResponse,
  stStudentState,
  stSyncResult,
  z,
} from '@ipc/contracts'
import type { StMissionPlan } from '@ipc/contracts'
import { ApiError, callApi } from '@/shared/api/client'
import { config } from '@/shared/config'

/**
 * The Success Tracker's calls (0324). The studio's screens go through
 * callApi like every page; the student app has its own small client, because
 * a student is not signed in to the studio: their token is their own, kept on
 * their phone and sent as a Bearer header to /public/success.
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

// ── Studio (admin) ─────────────────────────────────────────────────────

const ok = z.object({ ok: z.boolean() })
const created = z.object({ id: z.string().uuid() })

export const adminKeys = {
  all: ['success-admin'] as const,
  batches: ['success-admin', 'batches'] as const,
  overview: (id: string) => ['success-admin', 'overview', id] as const,
  missions: (id: string) => ['success-admin', 'missions', id] as const,
  members: (id: string) => ['success-admin', 'members', id] as const,
  attendance: (id: string) => ['success-admin', 'attendance', id] as const,
}

export const useBatches = () =>
  useQuery({
    queryKey: adminKeys.batches,
    queryFn: () => callApi('/success/batches', { responseSchema: stBatchList }),
  })

export const useOverview = (id: string | null) =>
  useQuery({
    queryKey: adminKeys.overview(id ?? ''),
    enabled: !!id,
    queryFn: () => callApi(`/success/batches/${id}/overview`, { responseSchema: stOverview }),
  })

export const useMissions = (id: string | null) =>
  useQuery({
    queryKey: adminKeys.missions(id ?? ''),
    enabled: !!id,
    queryFn: () =>
      callApi(`/success/batches/${id}/missions`, { responseSchema: stMission.array() }),
  })

export const useMembers = (id: string | null) =>
  useQuery({
    queryKey: adminKeys.members(id ?? ''),
    enabled: !!id,
    queryFn: () => callApi(`/success/batches/${id}/members`, { responseSchema: stMember.array() }),
  })

export const useAttendance = (missionId: string | null) =>
  useQuery({
    queryKey: adminKeys.attendance(missionId ?? ''),
    enabled: !!missionId,
    queryFn: () =>
      callApi(`/success/missions/${missionId}/attendance`, { responseSchema: stAttendanceView }),
  })

/** A write that refreshes everything the tracker shows. */
function useWrite<TBody, TOut extends z.ZodTypeAny>(
  method: 'POST' | 'PATCH' | 'DELETE',
  path: (v: TBody) => string,
  schema: TOut,
  body?: (v: TBody) => unknown,
) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: TBody) =>
      callApi(path(v), { method, body: body ? body(v) : undefined, responseSchema: schema }),
    onSuccess: () => qc.invalidateQueries({ queryKey: adminKeys.all }),
  })
}

export const useCreateProgram = () =>
  useWrite(
    'POST',
    () => '/success/programs',
    stProgram,
    (v: { name: string; app_title?: string }) => v,
  )
export const useUpdateProgram = () =>
  useWrite(
    'PATCH',
    (v: { id: string; name?: string; app_title?: string }) => `/success/programs/${v.id}`,
    stProgram,
    ({ id: _id, ...v }) => v,
  )
export const useCreateBatch = () =>
  useWrite(
    'POST',
    () => '/success/batches',
    created,
    (v: Record<string, unknown>) => v,
  )
export const useUpdateBatch = () =>
  useWrite(
    'PATCH',
    (v: { id: string } & Record<string, unknown>) => `/success/batches/${v.id}`,
    ok,
    ({ id: _id, ...v }) => v,
  )
export const useCreateMission = () =>
  useWrite(
    'POST',
    (v: { batchId: string } & Record<string, unknown>) => `/success/batches/${v.batchId}/missions`,
    stMission,
    ({ batchId: _b, ...v }) => v,
  )
export const useEditMission = () =>
  useWrite(
    'PATCH',
    (v: { id: string } & Record<string, unknown>) => `/success/missions/${v.id}`,
    stMission,
    ({ id: _id, ...v }) => v,
  )
/** Plan the missions again (0330): "mission 8 on 15 Dec, weekly to 12". */
export const usePlanMissions = () =>
  useWrite(
    'POST',
    (v: { batchId: string } & StMissionPlan) => `/success/batches/${v.batchId}/missions/plan`,
    stMissionPlanResult,
    ({ batchId: _b, ...v }) => v,
  )
export const useDeleteMission = () =>
  useWrite('DELETE', (id: string) => `/success/missions/${id}`, ok)
export const useAddMember = () =>
  useWrite(
    'POST',
    (v: { batchId: string } & Record<string, unknown>) => `/success/batches/${v.batchId}/members`,
    created,
    ({ batchId: _b, ...v }) => v,
  )
export const useEditMember = () =>
  useWrite(
    'PATCH',
    (v: { id: string } & Record<string, unknown>) => `/success/members/${v.id}`,
    ok,
    ({ id: _id, ...v }) => v,
  )
export const useImportMembers = () =>
  useWrite(
    'POST',
    (v: { batchId: string; text: string }) => `/success/batches/${v.batchId}/members/import`,
    stImportResult,
    (v) => ({ text: v.text }),
  )
export const useLinkAttendance = () =>
  useWrite(
    'PATCH',
    (v: { id: string; member_id: string | null; ignore?: boolean }) =>
      `/success/attendance/${v.id}`,
    ok,
    (v) => ({ member_id: v.member_id, ignore: !!v.ignore }),
  )
export const useZoomSync = () =>
  useWrite('POST', (id: string) => `/success/missions/${id}/zoom-sync`, stSyncResult)
export const useSheetSync = () =>
  useWrite('POST', (id: string) => `/success/batches/${id}/sheet/sync`, stSyncResult)
export const useSheetPreview = () =>
  useMutation({
    mutationFn: (v: { batchId: string; url: string }) =>
      callApi(`/success/batches/${v.batchId}/sheet/preview`, {
        method: 'POST',
        body: { url: v.url },
        responseSchema: stSheetPreview,
      }),
  })
export function useAttendanceCsv() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: {
      missionId: string
      csv: string
      offset_min: number
      links: Record<string, string | null>
      save: boolean
    }) =>
      callApi(`/success/missions/${v.missionId}/attendance/csv`, {
        method: 'POST',
        body: { csv: v.csv, offset_min: v.offset_min, links: v.links, save: v.save },
        responseSchema: stCsvPreview,
      }),
    onSuccess: (r) => {
      if (r.saved) void qc.invalidateQueries({ queryKey: adminKeys.all })
    },
  })
}
