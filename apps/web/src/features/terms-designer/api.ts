import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  publicTermsDesign,
  termsDesign,
  termsSend,
  termsSendEmailResponse,
  termsTranslateResponse,
  z,
  type TermsDesignDoc,
  type TermsLang,
  type TermsSend,
} from '@ipc/contracts'
import { callApi } from '@/shared/api/client'

/** The Terms Designer (0354). */
const KEY = ['terms-designs'] as const
const ok = z.object({ ok: z.boolean() })

export const termsLinkUrl = (token: string) => `${window.location.origin}/t/${token}`

export const useTermsDesigns = () => useQuery({ queryKey: KEY, queryFn: () => callApi('/terms-designs', { responseSchema: termsDesign.array() }) })

export const useTermsDesign = (id: string) =>
  useQuery({
    queryKey: [...KEY, id],
    queryFn: () => callApi(`/terms-designs/${id}`, { responseSchema: termsDesign }),
    // The editor owns the document once open; a refetch would overwrite typing.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  })

export function useCreateTerms() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: { title: string; doc: TermsDesignDoc }) => callApi('/terms-designs', { method: 'POST', body, responseSchema: termsDesign }),
    onSuccess: (d) => {
      qc.setQueryData([...KEY, d.id], d)
      void qc.invalidateQueries({ queryKey: KEY, exact: true })
    },
  })
}

export function useSaveTerms(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: { title?: string; doc?: TermsDesignDoc }) => callApi(`/terms-designs/${id}`, { method: 'PATCH', body, responseSchema: termsDesign }),
    onSuccess: (d) => {
      qc.setQueryData([...KEY, id], d)
      void qc.invalidateQueries({ queryKey: KEY, exact: true })
    },
  })
}

export function useDeleteTerms() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => callApi(`/terms-designs/${id}`, { method: 'DELETE', responseSchema: ok }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEY }),
  })
}

const SENDS = [...KEY, 'sends'] as const
export const useTermsSends = (of: { design?: string | undefined; project?: string | undefined } = {}, enabled = true) => {
  const query = new URLSearchParams(Object.entries(of).filter((e): e is [string, string] => !!e[1])).toString()
  return useQuery({
    queryKey: [...SENDS, query],
    queryFn: () => callApi(`/terms-designs/sends${query ? `?${query}` : ''}`, { responseSchema: termsSend.array() }),
    enabled,
  })
}

const after = (qc: ReturnType<typeof useQueryClient>) => {
  void qc.invalidateQueries({ queryKey: SENDS })
  void qc.invalidateQueries({ queryKey: KEY, exact: true })
}
export interface Whom {
  client_name: string
  client_phone: string
  client_email: string
}
export function useSendTerms(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: Whom & { event: string; total: number | null; project_id: string | null; replaces: string | null }) =>
      callApi(`/terms-designs/${id}/send`, { method: 'POST', body, responseSchema: termsSend }),
    onSuccess: () => after(qc),
  })
}
/** One more person to sign the same words. */
export function useAddSigner() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ of, ...body }: Whom & { of: string }) => callApi(`/terms-designs/sends/${of}/signer`, { method: 'POST', body, responseSchema: termsSend }),
    onSuccess: () => after(qc),
  })
}
/** The same link, open for two more weeks. */
export function useRenewTerms() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => callApi(`/terms-designs/sends/${id}/renew`, { method: 'POST', body: {}, responseSchema: termsSend }),
    onSuccess: () => after(qc),
  })
}
export function useEmailTerms() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; to: string; message: string }) =>
      callApi(`/terms-designs/sends/${id}/email`, { method: 'POST', body, responseSchema: termsSendEmailResponse }),
    onSettled: () => after(qc),
  })
}
export function useSignTermsHere() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...body }: SignInput & { id: string }) => callApi(`/terms-designs/sends/${id}/sign-here`, { method: 'POST', body, responseSchema: ok }),
    onSuccess: () => {
      after(qc)
      void qc.invalidateQueries({ queryKey: ['public-terms'] })
    },
  })
}
export function useStopTerms() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (s: TermsSend) => callApi(`/terms-designs/sends/${s.id}/stop`, { method: 'POST', body: {}, responseSchema: ok }),
    onSuccess: () => after(qc),
  })
}

export const translateTerms = async (texts: string[], to: TermsLang) =>
  (await callApi('/terms-designs/translate', { method: 'POST', body: { texts, to }, responseSchema: termsTranslateResponse })).texts

export const usePublicTerms = (token: string, enabled = true) =>
  useQuery({
    queryKey: ['public-terms', token],
    queryFn: () => callApi(`/public/terms-designs/${token}`, { responseSchema: publicTermsDesign }),
    enabled,
    retry: false,
    refetchOnWindowFocus: false,
  })
export interface SignInput {
  name: string
  signature: string
  lang: TermsLang
}
export const signTerms = (token: string, body: SignInput) =>
  callApi(`/public/terms-designs/${token}/sign`, { method: 'POST', body, responseSchema: ok })
