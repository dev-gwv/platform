import { useState, type ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Phone } from 'lucide-react'
import { toast } from 'sonner'
import type { AfterCallOutcome } from '@ipc/domain'
import type { AfterCallResponse, CrmLead } from '@ipc/contracts'
import { Button } from '@/shared/ui/button'
import { QuoteBuilder } from '@/features/crm/QuoteBuilder'
import { AfterCallDialog } from './AfterCallSheet'

/**
 * Call, then say how it went. The dial happens on the first tap, always --
 * nothing stands between a person and the call. The after-call sheet opens
 * with it, so the question is waiting when they come back to the screen: the
 * one after-call design (CRM step 2), the same as Today's calls uses.
 */
export function CallButton({
  lead,
  size = 'sm',
  variant = 'outline',
  className,
  children,
}: {
  lead: { id: string; phone: string | null; name?: string | null }
  size?: 'sm' | 'default' | 'icon'
  variant?: 'outline' | 'default' | 'ghost'
  className?: string
  children?: ReactNode
}) {
  const [dialedAt, setDialedAt] = useState<number | null>(null)
  const [quoteFor, setQuoteFor] = useState<CrmLead | null>(null)
  const saved = useAfterSaved(setQuoteFor)

  if (!lead.phone) {
    return (
      <Button variant={variant} size={size} disabled className={className}>
        <Phone /> {children ?? 'Call'}
      </Button>
    )
  }

  return (
    <>
      <Button variant={variant} size={size} asChild className={className}>
        <a href={`tel:${lead.phone}`} onClick={() => setDialedAt(Date.now())} aria-label={`Call ${lead.name ?? ''}`.trim()}>
          <Phone /> {children ?? 'Call'}
        </a>
      </Button>
      {dialedAt !== null && (
        <AfterCallDialog
          key={dialedAt}
          leadId={lead.id}
          dialedAt={dialedAt}
          onClose={() => setDialedAt(null)}
          onSaved={(r, _next, outcome) => {
            setDialedAt(null)
            saved(r, outcome)
          }}
        />
      )}
      {quoteFor && <QuoteBuilder lead={quoteFor} open onClose={() => setQuoteFor(null)} />}
    </>
  )
}

/**
 * What the screen says once a call is saved: Booked offers the new project,
 * Send quote offers "Make the quote" (the lead's quote builder), anything
 * else a quiet "Call saved".
 */
export function useAfterSaved(makeQuote: (lead: CrmLead) => void) {
  const navigate = useNavigate()
  return (r: AfterCallResponse, outcome: AfterCallOutcome) => {
    if (r.replay) return
    if (outcome === 'booked' && r.project_id) {
      const pid = r.project_id
      toast.success(`Booked — ${r.lead.converted_project_name ?? 'project made'}`, {
        action: { label: 'Open project', onClick: () => void navigate({ to: '/projects/$id/quotation', params: { id: pid } }) },
        duration: 8000,
      })
      return
    }
    if (outcome === 'send_quote') {
      toast.success('Call saved', { action: { label: 'Make the quote', onClick: () => makeQuote(r.lead) }, duration: 10000 })
      return
    }
    toast.success('Call saved')
  }
}
