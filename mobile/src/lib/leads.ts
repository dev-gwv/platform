import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as Crypto from 'expo-crypto'
import {
  afterCallResponse,
  callQueueItem,
  crmLead,
  crmLeadCard,
  projectListPage,
  timelineResponse,
  z,
} from '@ipc/contracts'
import type { AfterCallOutcome } from '@ipc/domain'
import { api } from './api'

/**
 * Leads on the phone (Phase 3), through the same API as the website's Leads:
 * Today's calls (/crm/queue), search, one lead and its timeline, the
 * after-call sheet (/crm/leads/:id/after-call, one id per call so a retry is
 * never counted twice), Add lead, a note, and a payment received.
 */
const get = async <T,>(path: string, schema: z.ZodType<T>) => schema.parse(await api.request(path))

export const useCallQueue = (scope: 'mine' | 'all') =>
  useQuery({
    queryKey: ['crm', 'queue', scope],
    queryFn: () => get(`/crm/queue?scope=${scope}`, z.object({ items: callQueueItem.array() })),
    refetchInterval: 60_000,
  })

export const useLeadSearch = (q: string) =>
  useQuery({
    queryKey: ['crm', 'search', q],
    enabled: q.trim().length >= 2,
    queryFn: () => get(`/crm/leads?shape=card&include_archived=1&limit=50&q=${encodeURIComponent(q.trim())}`, crmLeadCard.array()),
  })

export const useLead = (id: string) => useQuery({ queryKey: ['crm', 'lead', id], queryFn: () => get(`/crm/leads/${id}`, crmLead) })

export const useTimeline = (id: string) =>
  useQuery({ queryKey: ['crm', 'timeline', id], queryFn: () => get(`/crm/leads/${id}/timeline?limit=40`, timelineResponse) })

function useWrite<V, R = unknown>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: fn, onSettled: () => void qc.invalidateQueries({ queryKey: ['crm'] }) })
}

export const useAfterCall = () =>
  useWrite(
    async (v: {
      leadId: string
      outcome: AfterCallOutcome
      durationS: number | null
      dialedAt: string | null
      note: string
      nextAt: string | null | undefined
      lostReason: string
    }) =>
      afterCallResponse.parse(
        await api.request(`/crm/leads/${v.leadId}/after-call`, {
          method: 'POST',
          body: {
            id: Crypto.randomUUID(),
            outcome: v.outcome,
            duration_s: v.durationS,
            ...(v.dialedAt ? { dialed_at: v.dialedAt } : {}),
            ...(v.note.trim() ? { note: v.note.trim() } : {}),
            ...(v.nextAt !== undefined ? { next_at: v.nextAt } : {}),
            ...(v.lostReason.trim() ? { lost_reason: v.lostReason.trim() } : {}),
          },
        }),
      ),
  )

export const useAddNote = () =>
  useWrite((v: { leadId: string; body: string }) => api.request('/crm/activities', { method: 'POST', body: { lead_id: v.leadId, type: 'note', body: v.body.trim() } }))

export const useAddLead = () =>
  useWrite(async (v: { name: string; phone: string; event_type: string; event_date: string; city: string; notes: string }) =>
    // { lead, created }: a number already known hands back its own lead (created: false).
    z.object({ lead: z.object({ id: z.string() }).passthrough(), created: z.boolean() }).parse(
      await api.request('/crm/leads', {
        method: 'POST',
        body: {
          ...(v.name.trim() ? { name: v.name.trim() } : {}),
          ...(v.phone.trim() ? { phone: v.phone.trim() } : {}),
          ...(v.event_type.trim() ? { event_type: v.event_type.trim() } : {}),
          ...(/^\d{4}-\d{2}-\d{2}$/.test(v.event_date) ? { event_date: v.event_date } : {}),
          ...(v.city.trim() ? { city: v.city.trim() } : {}),
          ...(v.notes.trim() ? { notes: v.notes.trim() } : {}),
        },
      }),
    ),
  )

export const useProjectSearch = (q: string) =>
  useQuery({
    queryKey: ['projects', 'search', q],
    queryFn: () => get(`/projects?page=1&page_size=20${q.trim() ? `&search=${encodeURIComponent(q.trim())}` : ''}`, projectListPage),
  })

export const useRecordPayment = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: { projectId: string; amount: number; date: string; mode: string; reference: string }) =>
      api.request('/billing/payments', {
        method: 'POST',
        body: {
          project_id: v.projectId,
          amount: v.amount,
          date_received: v.date,
          mode: v.mode,
          status: 'paid',
          ...(v.reference.trim() ? { reference: v.reference.trim() } : {}),
        },
      }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['projects'] }),
  })
}
