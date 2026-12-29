import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import type { TermsLang, TermsSend } from '@ipc/contracts'
import { Dialog, DialogContent } from '@/shared/ui/dialog'
import { SkeletonList } from '@/shared/ui/skeleton'
import { ErrorState } from '@/shared/ui/states'
import { usePublicTerms, useRenewTerms, useSignTermsHere } from './api'
import { SignCard } from './SignCard'
import { LangSwitch, TermsSheet } from './TermsSheet'

/** Hand over the phone: the client reads and signs in front of the studio. */
export function SignHereTerms({ send, onClose }: { send: TermsSend; onClose: () => void }) {
  const lapsed = new Date(send.expires_at).getTime() <= Date.now()
  const renew = useRenewTerms()
  const { mutate } = renew
  useEffect(() => {
    if (lapsed) mutate(send.id)
  }, [lapsed, mutate, send.id])
  const [picked, setPicked] = useState<TermsLang | null>(null)
  const q = usePublicTerms(send.token, !lapsed || renew.isSuccess)
  const sign = useSignTermsHere()
  const lang = picked ?? q.data?.doc.lang ?? 'en'
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`${send.client_name} signs here`} className="sm:max-w-3xl">
        {q.isError || renew.isError ? <ErrorState error={q.error ?? renew.error} onRetry={() => void q.refetch()} /> : !q.data ? <SkeletonList rows={4} /> : (
          <div className="flex max-h-[75dvh] flex-col gap-4 overflow-y-auto">
            <div><LangSwitch value={lang} onChange={setPicked} label="Language" /></div>
            <TermsSheet doc={q.data.doc} lang={lang} client={q.data.client_name} date={q.data.sent_at} number={q.data.number} className="shrink-0 border border-border" />
            <SignCard
              name={send.client_name}
              lang={lang}
              onSign={async (s) => {
                await sign.mutateAsync({ id: send.id, ...s })
                toast.success(`${s.name} signed`)
                onClose()
              }}
            />
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
