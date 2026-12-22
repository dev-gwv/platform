import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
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
import { withMark, withoutPart } from './admin/attendance'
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

/**
 * Act on a write's answer even when the screen that asked has gone by then.
 * Every write here waits for the lists to re-read before it is done, and a
 * list that re-reads first can take the dialog, drawer or card away (the
 * students were given their certificates, so nobody is "ready"); React Query
 * then never calls the `onSuccess` passed to `mutate`. The promise of
 * `mutateAsync` resolves all the same, so the toast and the close go here.
 */
export function afterWrite<T>(write: Promise<T>, done: (answer: T) => void, failed: (e: unknown) => void): void {
  void write.then(done, failed)
}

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
// A batch is saved through `useSaveBatch` (api-graduation.ts) and the careful
// save in `admin/settings`: a save can give certificates, and says so first.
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

export interface LinkVars {
  id: string
  member_id: string | null
  ignore?: boolean
  remember?: boolean
  member_name?: string | undefined
  /** On a row joined from several Zoom names: act on this one name only (its place in the row's `parts`). */
  part?: number | undefined
  /** The name shown at that place, so the server can tell when the row has changed since the screen read it. */
  part_name?: string | undefined
}

/**
 * What a link sends; `part` only when one name of a joined row is meant, so
 * a whole row is never split by accident, and with it the name that was on
 * screen there: a place alone would point at the next name along once
 * someone else has taken one off.
 */
export function linkBody(v: LinkVars) {
  return {
    member_id: v.member_id,
    ignore: !!v.ignore,
    remember: v.remember ?? true,
    ...(v.part !== undefined ? { part: v.part, ...(v.part_name !== undefined ? { part_name: v.part_name } : {}) } : {}),
  }
}

/**
 * How one link is saved. The dialog shows the answer at once: the row moves
 * before the server replies. When the server says no -- the row was changed
 * by someone else a moment ago, say -- the class is read again, so what is on
 * screen is the server's, and `onFail` hears of it whichever link it was:
 * links are pressed one after another, and the callback a screen hands to
 * `mutate` is only ever called for the last one pressed.
 */
export function linkAttendanceOptions(qc: QueryClient, missionId: string | null | undefined, onFail?: (e: unknown) => void) {
  const key = adminKeys.attendance(missionId ?? '')
  const mutationKey = ['success-admin', 'link', missionId ?? ''] as const
  // A link still counts itself as on its way inside its own callbacks.
  const last = () => qc.isMutating({ mutationKey }) === 1
  return {
    mutationKey,
    mutationFn: (v: LinkVars) => callApi(`/success/attendance/${v.id}`, { method: 'PATCH', body: linkBody(v), responseSchema: ok }),
    onMutate: async (v: LinkVars) => {
      if (!missionId) return { before: undefined }
      await qc.cancelQueries({ queryKey: key })
      const before = qc.getQueryData<AttendanceView>(key)
      if (before && v.part !== undefined) {
        const to = v.member_id ? { id: v.member_id, name: v.member_name ?? '' } : null
        qc.setQueryData<AttendanceView>(key, { ...before, ...withoutPart(before, v.id, v.part, to) })
      } else if (before) {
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
    onError: (e: unknown, _v: LinkVars, ctx: { before: AttendanceView | undefined } | undefined) => {
      // Going back to before this link would also undo one pressed after it that is still on its way.
      if (missionId && last() && ctx?.before) qc.setQueryData(key, ctx.before)
      onFail?.(e)
    },
    // Read again whatever the answer: after a "no", the list that was on screen is not how the class stands.
    onSettled: () => qc.invalidateQueries({ queryKey: adminKeys.all }),
  }
}

/**
 * Link a Zoom name to a student, set it aside ("not a student"), or take the
 * link off; with `part`, take one name off a row joined from several.
 * `remember: false` = for this mission only (nobody knew who it was).
 * `onFail` hears of every link the server refused, with its sentence.
 */
export function useLinkAttendance(missionId?: string | null, onFail?: (e: unknown) => void) {
  const qc = useQueryClient()
  return useMutation(linkAttendanceOptions(qc, missionId, onFail))
}

export interface MarkVars {
  member_id: string
  name: string
  mark: Mark | 'clear'
}

/**
 * How one hand mark is saved. Marks are made quickly, one after another, and
 * each answer is the whole class as the server had it when that mark arrived:
 * written into the list while a later mark is still on its way, it would take
 * that later mark off the screen until its own answer came. So only the last
 * mark to land writes the list (and reads it once more, in case the answers
 * came out of order); an earlier failure is said and left for that read.
 */
export function markAttendanceOptions(qc: QueryClient, missionId: string | null, onFail?: (e: unknown) => void) {
  const key = adminKeys.attendance(missionId ?? '')
  const mutationKey = ['success-admin', 'mark', missionId ?? ''] as const
  // A mark still counts itself as on its way inside its own callbacks.
  const last = () => qc.isMutating({ mutationKey }) === 1
  return {
    mutationKey,
    mutationFn: (v: MarkVars) =>
      callApi(`/success/missions/${missionId}/attendance/manual`, {
        method: 'PUT',
        body: { member_id: v.member_id, mark: v.mark },
        responseSchema: stAttendanceView,
      }),
    onMutate: async (v: MarkVars) => {
      await qc.cancelQueries({ queryKey: key })
      const before = qc.getQueryData<AttendanceView>(key)
      if (before) {
        const length = before.session_minutes ?? before.mission.duration_min
        qc.setQueryData<AttendanceView>(key, { ...before, ...withMark(before, v.member_id, v.name, v.mark, length) })
      }
      return { before }
    },
    onError: (e: unknown, _v: MarkVars, ctx: { before: AttendanceView | undefined } | undefined) => {
      // Going back to before this mark would also undo the marks made after it.
      if (last() && ctx?.before) qc.setQueryData(key, ctx.before)
      onFail?.(e)
    },
    onSuccess: (view: AttendanceView) => {
      if (last()) qc.setQueryData(key, view)
    },
    onSettled: () => {
      if (last()) void qc.invalidateQueries({ queryKey: key })
      void qc.invalidateQueries({ queryKey: ['success-admin', 'overview'] })
      void qc.invalidateQueries({ queryKey: ['success-admin', 'members'] })
    },
  }
}

/**
 * Mark one student by hand (0344): came and stayed, left early, did not come,
 * or `clear` to go back to what Zoom said. Shown at once; the server answers
 * with the mission's attendance as it now stands. `onFail` hears of every
 * mark that could not be saved, not only the last one pressed.
 */
export function useMarkAttendance(missionId: string | null, onFail?: (e: unknown) => void) {
  const qc = useQueryClient()
  return useMutation(markAttendanceOptions(qc, missionId, onFail))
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
/** `move`: the class ran at another time that day and the admin said yes to moving the mission to it. */
export interface ZoomSyncVars {
  id: string
  move?: boolean
}
/** Nothing is sent for a plain read, so an older server is asked exactly as before. */
export const zoomSyncBody = (v: ZoomSyncVars): { move: true } | undefined => (v.move ? { move: true } : undefined)
export const useZoomSync = () =>
  useWrite('POST', (v: ZoomSyncVars) => `/success/missions/${v.id}/zoom-sync`, stSyncResult, zoomSyncBody)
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
