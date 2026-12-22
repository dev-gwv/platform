import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { instagramStatus, leadInstagram, z } from '@ipc/contracts'
import { callApi } from '@/shared/api/client'
import { useAuth } from '@/shared/auth/AuthProvider'

const ok = z.object({ ok: z.literal(true) })
const SLOW_MS = 30_000

export function useInstagram() {
  const { session } = useAuth()
  return useQuery({
    queryKey: ['instagram', 'status'],
    queryFn: () => callApi('/instagram', { responseSchema: instagramStatus }),
    enabled: !!session,
    staleTime: 60_000,
  })
}

function useChange<T>(fn: (v: T) => Promise<unknown>, done?: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['instagram'] })
      if (done) toast.success(done)
    },
    onError: (e: Error) => toast.error(e.message),
  })
}

export const useExchangeInstagram = () =>
  useChange((code: string) => callApi('/instagram/exchange', { method: 'POST', body: { code }, responseSchema: ok.extend({ found: z.number() }), timeoutMs: SLOW_MS }))
export const useConnectInstagram = () =>
  useChange((ig_user_id: string) => callApi('/instagram/connect', { method: 'POST', body: { ig_user_id }, responseSchema: ok, timeoutMs: SLOW_MS }), 'Instagram connected')
export const useDisconnectInstagram = () =>
  useChange((_: void) => callApi('/instagram/disconnect', { method: 'POST', responseSchema: ok, timeoutMs: SLOW_MS }), 'Instagram disconnected')

/** A lead's Instagram side. Asked only where the studio has Instagram on. */
export function useLeadInstagram(leadId: string) {
  const on = useInstagram().data?.entitled ?? false
  return useQuery({
    queryKey: ['instagram', 'lead', leadId],
    queryFn: () => callApi(`/instagram/leads/${leadId}`, { responseSchema: z.object({ instagram: leadInstagram.nullable() }) }),
    enabled: on,
    staleTime: 15_000,
    refetchInterval: 60_000,
  })
}

export function useReplyInstagram(leadId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (text: string) => callApi(`/instagram/leads/${leadId}/reply`, { method: 'POST', body: { text }, responseSchema: ok, timeoutMs: SLOW_MS }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['crm'] })
      void qc.invalidateQueries({ queryKey: ['instagram', 'lead', leadId] })
      toast.success('Sent on Instagram')
    },
    onError: (e: Error) => toast.error(e.message),
  })
}
