import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as ImagePicker from 'expo-image-picker'
import * as Location from 'expo-location'
import type {
  z} from '@ipc/contracts';
import {
  checkInResponse,
  leaveBalance,
  leaveRequest,
  myAttendanceToday,
  myDeliverable,
  myPayouts,
  storedFile,
  taskListItem,
  teamSlot,
  type CreateLeaveRequest,
} from '@ipc/contracts'
import { api } from './api'
import { indiaDate } from './day'
import { useSession } from './session'

/**
 * The team's own data and actions (Phase 2), through the same API the
 * website's StaffHome, My work, My shoots, Attendance, Leave and My payouts
 * use. Every write refreshes what it changed.
 */

const get = async <T,>(path: string, schema: z.ZodType<T>) => schema.parse(await api.request(path))

export function useMySlots() {
  const { session } = useSession()
  const from = indiaDate(Date.now() - 30 * 86_400_000)
  return useQuery({
    queryKey: ['me', 'slots', session?.user_id],
    enabled: !!session,
    queryFn: () => get(`/allocation?user_id=${session!.user_id}&from=${from}`, teamSlot.array()),
  })
}

export const useMyEdits = () => useQuery({ queryKey: ['me', 'edits'], queryFn: () => get('/projects/deliverables/mine', myDeliverable.array()) })
export const useMyTasks = () => useQuery({ queryKey: ['me', 'tasks'], queryFn: () => get('/tasks/my?open=1', taskListItem.array()) })
export const useMyAttendance = () => useQuery({ queryKey: ['me', 'attendance'], queryFn: () => get('/hr/attendance/me', myAttendanceToday) })
export const useMyPayouts = () => useQuery({ queryKey: ['me', 'payouts'], queryFn: () => get('/me/payouts', myPayouts) })
export const useMyLeave = () => useQuery({ queryKey: ['me', 'leave'], queryFn: () => get('/hr/leave', leaveRequest.array()) })

export function useMyLeaveBalance() {
  const { session } = useSession()
  return useQuery({
    queryKey: ['me', 'leave-balance', session?.user_id],
    enabled: !!session,
    queryFn: () => get(`/hr/leave/balances?user_id=${session!.user_id}`, leaveBalance.array()),
  })
}

function useWrite<V, R = unknown>(fn: (v: V) => Promise<R>, keys: string[][]) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      for (const k of keys) void qc.invalidateQueries({ queryKey: k })
    },
  })
}

/** Where the phone is now, asked for only when someone taps check in or I've reached. */
export async function hereNow(): Promise<{ lat: number; lng: number; accuracy_m?: number }> {
  const perm = await Location.requestForegroundPermissionsAsync()
  if (!perm.granted) throw new Error('Allow location for Studio AutoPilot to mark this. Your studio checks you are at the place.')
  const p = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High })
  return { lat: p.coords.latitude, lng: p.coords.longitude, ...(p.coords.accuracy != null ? { accuracy_m: Math.round(p.coords.accuracy) } : {}) }
}

/** A selfie from the front camera, uploaded through /files; null when they closed the camera. */
export async function takeSelfie(): Promise<string | null> {
  const perm = await ImagePicker.requestCameraPermissionsAsync()
  if (!perm.granted) throw new Error('Allow the camera: your studio asks for a selfie when you check in.')
  const shot = await ImagePicker.launchCameraAsync({ cameraType: ImagePicker.CameraType.front, quality: 0.4, allowsEditing: false })
  const a = shot.canceled ? null : shot.assets[0]
  if (!a) return null
  const form = new FormData()
  form.append('file', { uri: a.uri, name: 'selfie.jpg', type: a.mimeType ?? 'image/jpeg' } as unknown as Blob)
  return storedFile.parse(await api.request('/files', { method: 'POST', form })).id
}

export function useCheckIn() {
  return useWrite(
    async (opts: { selfie: boolean }) => {
      const where = await hereNow()
      const selfie = opts.selfie ? await takeSelfie() : null
      if (opts.selfie && !selfie) throw new Error('A selfie is needed to check in.')
      return checkInResponse.parse(await api.request('/hr/check-in', { method: 'POST', body: { ...where, ...(selfie ? { selfie_file_id: selfie } : {}) } }))
    },
    [['me', 'attendance']],
  )
}

export const useCheckOut = () =>
  useWrite(async () => {
    const where = await hereNow().catch(() => null)
    return api.request('/hr/check-out', { method: 'POST', body: where ? { lat: where.lat, lng: where.lng } : {} })
  }, [['me', 'attendance']])

export const useAnswerSlot = () =>
  useWrite(
    (v: { id: string; response: 'confirmed' | 'declined'; reason?: string }) =>
      api.request(`/allocation/${v.id}/respond`, { method: 'POST', body: { response: v.response, ...(v.reason ? { reason: v.reason } : {}) } }),
    [['me', 'slots']],
  )

export const useReached = () =>
  useWrite(async (id: string) => {
    const where = await hereNow().catch(() => null)
    return api.request(`/allocation/${id}/arrived`, { method: 'POST', body: where ? { lat: where.lat, lng: where.lng } : {} })
  }, [['me', 'slots'], ['me', 'attendance']])

export const useStartEdit = () => useWrite((id: string) => api.request(`/projects/deliverables/${id}/start`, { method: 'POST', body: {} }), [['me', 'edits']])

export const useTaskStatus = () =>
  useWrite((v: { id: string; status: 'in_progress' | 'review' }) => api.request(`/tasks/my/${v.id}/status`, { method: 'PATCH', body: { status: v.status } }), [['me', 'tasks']])

/** A daily task is done for today in one tap (0305). */
export const useDailyDone = () => useWrite((id: string) => api.request(`/tasks/daily/${id}/done`, { method: 'POST', body: { done: true } }), [['me', 'tasks']])

export const useHandIn = () =>
  useWrite(
    (v: { deliverableId: string; projectId: string | null; title: string; link: string; notes: string }) =>
      api.request('/work/submissions', {
        method: 'POST',
        body: {
          deliverable_id: v.deliverableId,
          project_id: v.projectId,
          title: v.title,
          submission_link: v.link.trim(),
          ...(v.notes.trim() ? { notes: v.notes.trim() } : {}),
        },
      }),
    [['me', 'edits']],
  )

export const useAskLeave = () => useWrite((body: CreateLeaveRequest) => api.request('/hr/leave', { method: 'POST', body }), [['me', 'leave'], ['me', 'leave-balance']])
