import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  stAttendanceView,
  stBatchList,
  stCsvPreview,
  stImportResult,
  stMember,
  stMission,
  stMissionPlanResult,
  stOverview,
  stProgram,
  stSheetPreview,
  stSyncResult,
  z,
} from '@ipc/contracts'
import type { StMissionPlan } from '@ipc/contracts'
import type { Mark } from './admin/attendance'
import { withMark } from './admin/attendance'
import { callApi } from '@/shared/api/client'

/**
 * The Success Tracker's studio-side calls (0324), through callApi like every
 * page. The student app's own client is `student-api.ts`.
 */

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
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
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
/** Plan the missions again (0332): "mission 8 on 15 Dec, weekly to 12". */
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
type AttendanceView = z.infer<typeof stAttendanceView>

/**
 * Link a Zoom name to a student, set it aside ("not a student"), or take the
 * link off. The dialog shows the answer at once: the row moves before the
 * server replies, and comes back if the server says no. `remember: false` =
 * for this mission only (nobody knew who it was).
 */
export function useLinkAttendance(missionId?: string | null) {
  const qc = useQueryClient()
  const key = adminKeys.attendance(missionId ?? '')
  return useMutation({
    mutationFn: (v: { id: string; member_id: string | null; ignore?: boolean; remember?: boolean; member_name?: string | undefined }) =>
      callApi(`/success/attendance/${v.id}`, {
        method: 'PATCH',
        body: { member_id: v.member_id, ignore: !!v.ignore, remember: v.remember ?? true },
        responseSchema: ok,
      }),
    onMutate: async (v) => {
      if (!missionId) return { before: undefined }
      await qc.cancelQueries({ queryKey: key })
      const before = qc.getQueryData<AttendanceView>(key)
      if (before) {
        qc.setQueryData<AttendanceView>(key, {
          ...before,
          rows: before.rows.map((r) =>
            r.key === v.id
              ? { ...r, member_id: v.member_id, member_name: v.member_id ? (v.member_name ?? r.member_name) : null, matched_by: v.member_id ? 'manual' : v.ignore ? 'ignored' : null }
              : r,
          ),
          absent: v.member_id ? before.absent.filter((a) => a.id !== v.member_id) : before.absent,
        })
      }
      return { before }
    },
    onError: (_e, _v, ctx) => {
      if (missionId && ctx?.before) qc.setQueryData(key, ctx.before)
    },
    onSettled: () => qc.invalidateQueries({ queryKey: adminKeys.all }),
  })
}

/**
 * Mark one student by hand (0344): came and stayed, left early, did not come,
 * or `clear` to go back to what Zoom said. Shown at once; the server answers
 * with the mission's attendance as it now stands.
 */
export function useMarkAttendance(missionId: string | null) {
  const qc = useQueryClient()
  const key = adminKeys.attendance(missionId ?? '')
  return useMutation({
    mutationFn: (v: { member_id: string; name: string; mark: Mark | 'clear' }) =>
      callApi(`/success/missions/${missionId}/attendance/manual`, {
        method: 'PUT',
        body: { member_id: v.member_id, mark: v.mark },
        responseSchema: stAttendanceView,
      }),
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: key })
      const before = qc.getQueryData<AttendanceView>(key)
      if (before) {
        const length = before.session_minutes ?? before.mission.duration_min
        qc.setQueryData<AttendanceView>(key, { ...before, ...withMark(before, v.member_id, v.name, v.mark, length) })
      }
      return { before }
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.before) qc.setQueryData(key, ctx.before)
    },
    onSuccess: (view) => qc.setQueryData(key, view),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['success-admin', 'overview'] })
      void qc.invalidateQueries({ queryKey: ['success-admin', 'members'] })
    },
  })
}

/** "Done · everyone else did not come": the rest are marked absent and the mission counts. */
export function useCloseAttendance(missionId: string | null) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () =>
      callApi(`/success/missions/${missionId}/attendance/close`, { method: 'POST', responseSchema: stAttendanceView }),
    onSuccess: (view) => {
      qc.setQueryData(adminKeys.attendance(missionId ?? ''), view)
      void qc.invalidateQueries({ queryKey: adminKeys.all })
    },
  })
}

/** Take a Zoom name back off the batch's "not a student" list. */
export const useIgnoreUndo = () =>
  useWrite(
    'POST',
    (v: { batchId: string; name: string }) => `/success/batches/${v.batchId}/zoom-ignore/remove`,
    z.unknown(),
    (v) => ({ name: v.name }),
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
      links?: Record<string, string | null>
      save: boolean
    }) =>
      callApi(`/success/missions/${v.missionId}/attendance/csv`, {
        method: 'POST',
        body: { csv: v.csv, offset_min: v.offset_min, links: v.links ?? {}, save: v.save },
        responseSchema: stCsvPreview,
      }),
    onSuccess: (r) => {
      if (r.saved) void qc.invalidateQueries({ queryKey: adminKeys.all })
    },
  })
}
