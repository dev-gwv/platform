import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  afterCallRequest,
  afterCallResponse,
  callQueueItem,
  callQueueScope,
  dayReport,
  dayReportRow,
  z,
  type AfterCallRequest,
  type CallQueueScope,
} from '@ipc/contracts'
import { callApi } from '@/shared/api/client'
import { useAuth } from '@/shared/auth/AuthProvider'
import { useAccess } from '@/shared/auth/useAccess'
import { refreshCrm } from '@/features/crm/lead-cache'

const queueResponse = z.object({ scope: callQueueScope, items: callQueueItem.array() })

/** Today's calls. Keyed under ['crm'] so every lead change refreshes it. */
export function useCallQueue(scope: CallQueueScope) {
  const { session } = useAuth()
  const access = useAccess()
  return useQuery({
    queryKey: ['crm', 'call-queue', scope],
    queryFn: () => callApi(`/crm/queue?scope=${scope}`, { responseSchema: queueResponse }),
    enabled: !!session && access.hasModule('crm'),
    staleTime: 20_000,
  })
}

/**
 * After a call, one sheet (CRM step 2): one request writes the call, its
 * note, the labels, the stage move / Lost / Book it, the advance and the next
 * step together. The id is made here, once per sheet, so a second press of
 * Save is the same request and changes nothing.
 */
export function useAfterCall() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ leadId, ...body }: AfterCallRequest & { leadId: string }) =>
      callApi(`/crm/leads/${leadId}/after-call`, { method: 'POST', body: afterCallRequest.parse(body), responseSchema: afterCallResponse }),
    onSuccess: (r) => {
      void refreshCrm(qc)
      if (r.project_id) {
        void qc.invalidateQueries({ queryKey: ['projects'] })
        void qc.invalidateQueries({ queryKey: ['clients'] })
        void qc.invalidateQueries({ queryKey: ['billing'] })
      }
    },
    onError: (e: Error) => toast.error(e.message || 'We could not save this call.'),
  })
}

const teamResponse = z.object({ day: z.string(), items: dayReportRow.array() })

/** "My day": what I did today. Under ['crm'] so a logged call moves the numbers at once. */
export function useMyDay(userId?: string | null) {
  const { session } = useAuth()
  const access = useAccess()
  return useQuery({
    queryKey: ['crm', 'my-day', userId ?? 'me'],
    queryFn: () => callApi(`/crm/queue/day${userId ? `?user=${userId}` : ''}`, { responseSchema: dayReport }),
    enabled: !!session && access.hasModule('crm'),
    staleTime: 20_000,
  })
}

/** Everyone's day, one row per caller (owners and managers). */
export function useTeamDay(enabled: boolean) {
  const { session } = useAuth()
  const access = useAccess()
  return useQuery({
    queryKey: ['crm', 'team-day'],
    queryFn: () => callApi('/crm/queue/team', { responseSchema: teamResponse }),
    enabled: enabled && !!session && access.hasModule('crm'),
    staleTime: 20_000,
  })
}
