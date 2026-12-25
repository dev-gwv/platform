import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { studioWhatsappTemplate, whatsappStatus, z, type WasenderConnectRequest, type WasenderSettingsRequest, type WhatsappConnectRequest, type WhatsappEmbeddedRequest, type WhatsappSendRequest } from '@ipc/contracts'
import { callApi } from '@/shared/api/client'
import { useAuth } from '@/shared/auth/AuthProvider'
import { refreshCrm } from '@/features/crm/lead-cache'

const K = ['whatsapp'] as const

export function useWhatsapp(enabled = true) {
  const { session } = useAuth()
  return useQuery({
    queryKey: [...K, 'status'],
    queryFn: () => callApi('/whatsapp', { responseSchema: whatsappStatus }),
    enabled: !!session && enabled,
    staleTime: 60_000,
  })
}

/** The approved templates, for a sequence step that should send by itself. */
export function useWhatsappTemplates(enabled = true) {
  const { session } = useAuth()
  return useQuery({
    queryKey: [...K, 'templates'],
    queryFn: () => callApi('/whatsapp/templates', { responseSchema: z.object({ items: studioWhatsappTemplate.array() }) }),
    enabled: !!session && enabled,
    staleTime: 60_000,
  })
}

function useDone(message: string) {
  const qc = useQueryClient()
  return {
    onSuccess: () => {
      toast.success(message)
      void qc.invalidateQueries({ queryKey: K })
    },
    onError: (e: Error) => toast.error(e.message || 'That did not work. Please try again.'),
  }
}

export function useConnectWhatsapp() {
  return useMutation({
    mutationFn: (v: WhatsappConnectRequest) => callApi('/whatsapp/connect', { method: 'POST', body: v, responseSchema: z.unknown() }),
    ...useDone('WhatsApp connected'),
  })
}

export function useEmbeddedWhatsapp() {
  return useMutation({
    mutationFn: (v: WhatsappEmbeddedRequest) => callApi('/whatsapp/embedded', { method: 'POST', body: v, responseSchema: z.unknown() }),
    ...useDone('WhatsApp connected'),
  })
}

/** The studio's own WasenderAPI account (0346). */
export function useConnectWasender() {
  return useMutation({
    mutationFn: (v: WasenderConnectRequest) => callApi('/whatsapp/wasender/connect', { method: 'POST', body: v, responseSchema: z.unknown() }),
    ...useDone('WhatsApp connected'),
  })
}

export function useCheckWasender() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => callApi('/whatsapp/wasender/check', { method: 'POST', responseSchema: z.unknown() }),
    ...useDone('Your WhatsApp is connected'),
    onSettled: () => void qc.invalidateQueries({ queryKey: K }),
  })
}

export function useWasenderSettings() {
  return useMutation({
    mutationFn: (v: WasenderSettingsRequest) => callApi('/whatsapp/wasender', { method: 'PATCH', body: v, responseSchema: z.unknown() }),
    ...useDone('Saved'),
  })
}

/** One message from the studio's own number; the server finds whom it goes to. */
export function useSendFromNumber() {
  const qc = useQueryClient()
  return useMutation({
    // The server may wait out Wasender's own few seconds and try once more: longer than the usual 30 s.
    mutationFn: (v: WhatsappSendRequest) =>
      callApi('/whatsapp/send', { method: 'POST', body: v, responseSchema: z.object({ follow_up: z.boolean().optional() }).passthrough(), timeoutMs: 60_000 }),
    onSuccess: (_, v) => {
      if (v.kind === 'lead') void refreshCrm(qc)
    },
    onError: (_e, v) => {
      // A send that failed may have found the link broken.
      void qc.invalidateQueries({ queryKey: [...K, 'status'] })
      // A follow-up someone else sent meanwhile leaves Send now.
      if (v.sequence_send) void refreshCrm(qc)
    },
  })
}

export function useSyncTemplates() {
  return useMutation({
    mutationFn: () => callApi('/whatsapp/templates/sync', { method: 'POST', responseSchema: z.object({ templates: z.number() }) }),
    ...useDone('Templates updated'),
  })
}

export function useDisconnectWhatsapp() {
  return useMutation({
    mutationFn: () => callApi('/whatsapp', { method: 'DELETE', responseSchema: z.unknown() }),
    ...useDone('WhatsApp disconnected'),
  })
}
