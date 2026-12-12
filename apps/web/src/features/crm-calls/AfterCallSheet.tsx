import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Phone, X } from 'lucide-react'
import {
  NOT_NOW_DAYS,
  afterCallPlan,
  afterCallProblem,
  measuredSeconds,
  nextStepAt,
  notNowDay,
  pickedAt,
  type AfterCallOutcome,
  type NextStepKey,
} from '@ipc/domain'
import type { AfterCallResponse, CrmLead } from '@ipc/contracts'
import { Button } from '@/shared/ui/button'
import { cn } from '@/shared/ui/cn'
import { Textarea } from '@/shared/ui/input'
import { useConfirm } from '@/shared/ui/confirm'
import { NewBadge } from '@/shared/ui/new-badge'
import { useAccess } from '@/shared/auth/useAccess'
import { useIsMobile } from '@/shared/hooks/use-mobile'
import { useINRShort } from '@/shared/money/MoneyMask'
import { useLead, useQuotes } from '@/features/crm/api'
import { useAfterCall } from './api'
import {
  AmountBox,
  CallLengthChip,
  DayAndTime,
  LostReasonChips,
  NextStepPicker,
  OutcomeBox,
  OutcomeGrid,
  QuickTags,
} from './after-call-parts'

const fmtDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })

export interface AfterCallProps {
  leadId: string
  /** When the dial was tapped (ms); null when the sheet was opened without a dial. */
  dialedAt: number | null
  /** Inside a Start calling run: offer "Save and call next". */
  inRun?: boolean
  /** Saved. `next` is true for "Save and call next". */
  onSaved: (r: AfterCallResponse, next: boolean, outcome: AfterCallOutcome) => void
  /** Closed without saving (after "Leave without saving?"). */
  onClose: () => void
}

/**
 * After a call, one sheet (CRM step 2, owner-approved picture 12 Dec): how
 * long it was, what happened, quick tags, a note, the next step -- one Save.
 * The server does it all in one transaction (POST /crm/leads/:id/after-call).
 *
 * `AfterCallPanel` is the panel on the queue page (a column beside the list
 * from 1024px, a full-height bottom sheet below it); `AfterCallDialog` is the
 * same sheet over any other screen (the lead drawer, the follow-up board).
 */
export function AfterCallPanel(props: AfterCallProps) {
  const ask = useLeave(props.onClose)
  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/30 lg:hidden" aria-hidden onClick={ask} />
      <aside
        role="dialog"
        aria-label="After the call"
        className={cn(
          'fixed inset-x-0 bottom-0 top-[4dvh] z-50 flex flex-col overflow-hidden rounded-t-2xl border border-border bg-card shadow-2xl',
          'lg:sticky lg:inset-auto lg:top-4 lg:z-auto lg:h-[calc(100dvh-12rem)] lg:min-h-[560px] lg:rounded-2xl',
        )}
      >
        <SheetBody {...props} onAskClose={ask} docked />
      </aside>
    </>
  )
}

export function AfterCallDialog(props: AfterCallProps) {
  const ask = useLeave(props.onClose)
  return (
    <DialogPrimitive.Root open onOpenChange={(o) => !o && ask()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="ipc-overlay fixed inset-0 z-50 bg-black/30" />
        <DialogPrimitive.Content
          onOpenAutoFocus={(e) => e.preventDefault()}
          className={cn(
            'fixed inset-x-0 bottom-0 top-[4dvh] z-50 flex flex-col overflow-hidden rounded-t-2xl border border-border bg-card shadow-2xl outline-none',
            'sm:inset-y-3 sm:left-auto sm:right-3 sm:top-3 sm:w-[460px] sm:rounded-2xl',
          )}
        >
          <DialogPrimitive.Title className="sr-only">After the call</DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">What happened, and the next step</DialogPrimitive.Description>
          <SheetBody {...props} onAskClose={ask} />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

/** Closing without saving always asks: the call happened, and it is worth a line. */
function useLeave(onClose: () => void) {
  const confirm = useConfirm()
  return () => {
    void confirm({ title: 'Leave without saving?', description: 'This call will not be logged.', confirmLabel: 'Leave', cancelLabel: 'Stay' }).then(
      (ok) => {
        if (ok) onClose()
      },
    )
  }
}

/** How long the call was: from the dial to the page being looked at again. */
function useCallSeconds(dialedAt: number | null): [number | null, (s: number) => void] {
  const [seconds, setSeconds] = useState<number | null>(null)
  const typed = useRef(false)
  useEffect(() => {
    if (dialedAt === null) return
    let away = typeof document !== 'undefined' && document.visibilityState === 'hidden'
    const leave = () => {
      away = true
    }
    const back = () => {
      if (!away || typed.current) return
      const s = measuredSeconds(dialedAt, Date.now())
      if (s !== null) setSeconds(s)
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') leave()
      else back()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('blur', leave)
    window.addEventListener('focus', back)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('blur', leave)
      window.removeEventListener('focus', back)
    }
  }, [dialedAt])
  return [
    seconds,
    (s: number) => {
      typed.current = true
      setSeconds(s)
    },
  ]
}

function SheetBody({
  leadId,
  dialedAt,
  inRun = false,
  onSaved,
  onAskClose,
  docked = false,
}: AfterCallProps & { onAskClose: () => void; docked?: boolean }) {
  // Beside the list on a wide screen the help bubble shares the corner: the
  // footer keeps its lane free (onboarding-and-help.md, `data-sticky-actions`).
  const phone = useIsMobile()
  const lead = useLead(leadId).data
  const access = useAccess()
  const canEdit = access.hasAction('crm', 'edit')
  const money = access.hasModule('billing') || access.hasModule('money')
  const save = useAfterCall()
  const [id] = useState(() => crypto.randomUUID())
  const [seconds, setSeconds] = useCallSeconds(dialedAt)
  const [outcome, setOutcome] = useState<AfterCallOutcome | null>(null)
  const [tagIds, setTagIds] = useState<string[] | null>(null)
  const [note, setNote] = useState('')
  const [next, setNext] = useState<NextStepKey>('none')
  const [day, setDay] = useState(() => notNowDay(new Date(), 1))
  const [time, setTime] = useState('11:00')
  const [againOn, setAgainOn] = useState(() => notNowDay(new Date(), NOT_NOW_DAYS))
  const [lostReason, setLostReason] = useState('')
  const [advance, setAdvance] = useState('')
  const [tried, setTried] = useState(false)

  // The labels start as the lead's own, once it has loaded.
  const tags = tagIds ?? lead?.tags.map((t) => t.id) ?? []
  const plan = outcome ? afterCallPlan(outcome) : null
  const nextAt = outcome === 'not_now' ? pickedAt(againOn, time) : next === 'pick' ? pickedAt(day, time) : nextStepAt(next)
  const problem = afterCallProblem({ outcome, nextAt, lostReason })

  function pick(o: AfterCallOutcome) {
    setOutcome(o)
    const p = afterCallPlan(o)
    setNext(p.next)
    setTried(false)
  }

  function submit(goNext: boolean) {
    setTried(true)
    if (problem || !outcome || save.isPending) return
    save.mutate(
      {
        leadId,
        id,
        outcome,
        ...(seconds !== null ? { duration_s: seconds } : {}),
        ...(dialedAt !== null ? { dialed_at: new Date(dialedAt).toISOString() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(tagIds ? { tag_ids: tagIds } : {}),
        next_at: nextAt,
        ...(plan?.loses ? { lost_reason: lostReason.trim() } : {}),
        ...(plan?.books && money && Number(advance) > 0 ? { advance: Number(advance) } : {}),
      },
      { onSuccess: (r) => onSaved(r, goNext, outcome) },
    )
  }

  return (
    <>
      <header className="border-b border-border px-4 pb-3 pt-4 sm:px-5">
        <div className="flex items-start justify-between gap-2 pr-8">
          <CallLengthChip seconds={seconds} onChange={setSeconds} />
          <NewBadge feature="afterCallSheet" className="mt-1" />
        </div>
        <button
          type="button"
          onClick={onAskClose}
          className="absolute right-2 top-2 flex size-[40px] items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
          aria-label="Close"
        >
          <X className="size-4" aria-hidden />
        </button>
        <h2 className="mt-2 truncate text-xl font-semibold tracking-tight">{lead?.name || lead?.phone || '…'}</h2>
        {lead && <LeadLine lead={lead} money={money} />}
      </header>

      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
        <Section title="What happened?">
          <OutcomeGrid value={outcome} onPick={pick} />
          {plan && outcome && (
            <div className="mt-3">
              <OutcomeBox tone={plan.tone} says={plan.says}>
                {plan.books && money && <AmountBox label="Advance received now" value={advance} onChange={setAdvance} />}
                {plan.loses && <LostReasonChips value={lostReason} onChange={setLostReason} canAdd={canEdit} />}
                {outcome === 'not_now' && (
                  <div className="flex flex-col gap-1.5">
                    <p className="text-sm">Try again on</p>
                    <DayAndTime day={againOn} time={time} onDay={setAgainOn} onTime={setTime} />
                  </div>
                )}
              </OutcomeBox>
            </div>
          )}
        </Section>

        <Section title="Quick tags">
          <QuickTags value={tags} onChange={setTagIds} canAdd={canEdit} />
        </Section>

        <Section title="Note">
          <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What they said" aria-label="Note" className="min-h-[84px]" />
        </Section>

        {outcome !== 'not_now' && (
          <Section title="Next step">
            <NextStepPicker
              value={next}
              onChange={setNext}
              day={day}
              time={time}
              onDay={setDay}
              onTime={setTime}
              required={!!plan?.needsNext}
            />
          </Section>
        )}
        {/* The call recording joins here in step 3. */}
      </div>

      <footer className="border-t border-border px-4 py-3 sm:px-5" {...(docked && !phone ? { 'data-sticky-actions': '' } : {})}>
        {tried && problem && (
          <p className="mb-2 text-sm font-medium text-tone-rose" role="alert">
            {problem}
          </p>
        )}
        <div className="flex gap-2">
          <Button variant="outline" className="h-[44px] flex-1 text-[0.95rem]" disabled={save.isPending} onClick={() => submit(false)}>
            {save.isPending ? 'Saving…' : 'Save'}
          </Button>
          {inRun && (
            <Button
              className="h-[44px] flex-[1.4] bg-tone-blue text-[0.95rem] text-white hover:bg-tone-blue/90 dark:bg-tone-blue-soft dark:text-tone-blue"
              disabled={save.isPending}
              onClick={() => submit(true)}
            >
              Save and call next <Phone aria-hidden />
            </Button>
          )}
        </div>
      </footer>
    </>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold">{title}</h3>
      {children}
    </section>
  )
}

/** "Wedding · 21 Feb · Quote ₹5.2L" -- the rupees only with money access, and masked by the eye. */
function LeadLine({ lead, money }: { lead: CrmLead; money: boolean }) {
  const short = useINRShort()
  const quotes = useQuotes(lead.id).data
  const quote = useMemo(() => (quotes ?? []).filter((q) => q.lead_id === lead.id).sort((a, b) => b.created_at.localeCompare(a.created_at))[0], [quotes, lead.id])
  const value = money ? (quote ? `Quote ${short(quote.total)}` : lead.deal_value ? `Budget ${short(lead.deal_value)}` : null) : null
  const parts = [lead.event_type, lead.event_date ? fmtDay(lead.event_date) : null, value].filter(Boolean)
  if (!parts.length) return null
  return <p className="mt-0.5 truncate text-sm text-muted-foreground">{parts.join(' · ')}</p>
}
