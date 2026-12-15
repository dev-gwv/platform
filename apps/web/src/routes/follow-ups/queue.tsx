import { useEffect, useMemo, useState } from 'react'
import { useUrlParam } from '@/shared/hooks/use-url-param'
import { Link } from '@tanstack/react-router'
import { MessageCircle } from 'lucide-react'
import { toast } from 'sonner'
import type { CallQueueScope, CrmLead } from '@ipc/contracts'
import { AuthedPage } from '@/shared/layout/AuthedPage'
import { PageHeader } from '@/shared/layout/page-header'
import { Button } from '@/shared/ui/button'
import { Card } from '@/shared/ui/card'
import { SkeletonList } from '@/shared/ui/skeleton'
import { EmptyState, ErrorState } from '@/shared/ui/states'
import { cn } from '@/shared/ui/cn'
import { useAuth } from '@/shared/auth/AuthProvider'
import { useCallQueue } from '@/features/crm-calls/api'
import { useSendNow } from '@/features/crm-sequences/api'
import { MyDayStrip } from '@/features/crm-calls/MyDay'
import { AfterCallPanel } from '@/features/crm-calls/AfterCallSheet'
import { useAfterSaved } from '@/features/crm-calls/CallButton'
import { CallsHeaderCard, QueueRow, dial } from '@/features/crm-calls/QueueParts'
import { loadRun, nextInRun, saveRun } from '@/features/crm-calls/run'
import { useLeadStrip } from '@/features/crm/api'
import { QuoteBuilder } from '@/features/crm/QuoteBuilder'
import { ComingUpFollowUps, useOpenFollowUps } from '@/features/crm/FollowUpOnRow'
import { mergeFollowUps } from '@/features/crm/follow-ups'

export function CallQueuePage() {
  return (
    <AuthedPage module="crm">
      <CallQueue />
    </AuthedPage>
  )
}

const SEES_ALL = new Set(['super_admin', 'admin', 'manager', 'platform_admin'])

/** Rows shown before "Show N more". */
const FIRST_ROWS = 10

/** "Fri 12 Dec", India's day. */
const todayChip = () => {
  const d = new Date(Date.now() + 330 * 60_000)
  const part = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString('en-IN', { ...o, timeZone: 'UTC' })
  return `${part({ weekday: 'short' })} ${part({ day: 'numeric' })} ${part({ month: 'short' })}`
}

/** The sheet that is open: whose, when they were dialled, and whether it is part of a run. */
interface OnCall {
  leadId: string
  dialedAt: number | null
  inRun: boolean
}

/**
 * Today's calls (CRM step 2, owner-approved picture 12 Dec): the leads owed
 * a call, most urgent first, each with the reason. Start calling dials the
 * top one and opens the after-call sheet; "Save and call next" saves and
 * dials the next one this run has not handled yet. A promised follow-up rides
 * on its lead's row, and only the others follow under Coming up.
 */
function CallQueue() {
  const { session } = useAuth()
  const canSeeAll = SEES_ALL.has(session?.role ?? '')
  // Home's "Leads to call" counts the whole studio for whoever runs it and
  // opens here with ?scope=all, so the page shows the same people it counted.
  const [scopeParam, setScope] = useUrlParam('scope', 'mine')
  const scope: CallQueueScope = canSeeAll && scopeParam === 'all' ? 'all' : 'mine'
  const q = useCallQueue(scope)
  const items = useMemo(() => q.data?.items ?? [], [q.data])
  const strip = useLeadStrip().data
  const toSend = useSendNow().data?.items.length ?? 0
  const followUps = useOpenFollowUps(scope)
  const { onRow, after } = useMemo(
    () => mergeFollowUps(items.map((l) => l.id), followUps.data ?? []),
    [items, followUps.data],
  )

  const [shown, setShown] = useState(FIRST_ROWS)
  const [onCall, setOnCall] = useState<OnCall | null>(null)
  // The run: who it has handled, kept for this tab so a reload carries on.
  const [handled, setHandled] = useState<string[] | null>(() => loadRun()?.handled ?? null)
  const [quoteFor, setQuoteFor] = useState<CrmLead | null>(null)
  const saved = useAfterSaved(setQuoteFor)

  useEffect(() => {
    saveRun(handled ? { handled, current: onCall?.inRun ? onCall.leadId : null } : null)
  }, [handled, onCall])

  // The row on the phone is always on screen, however far down the run is.
  const callIndex = onCall ? items.findIndex((l) => l.id === onCall.leadId) : -1
  useEffect(() => {
    if (callIndex >= shown) setShown(callIndex + 1)
  }, [callIndex, shown])

  function callRow(id: string, phone: string, inRun: boolean, viaLink: boolean) {
    if (!viaLink) dial(phone)
    setOnCall({ leadId: id, dialedAt: Date.now(), inRun })
  }

  function startRun() {
    const done = new Set(handled ?? [])
    const first = items.find((l) => l.id === nextInRun(items, done))
    if (!first?.phone) {
      toast.success('Everyone on the list has been called.')
      setHandled(null)
      return
    }
    setHandled([...done])
    callRow(first.id, first.phone, true, false)
  }

  function endRun() {
    setHandled(null)
    setOnCall(null)
  }

  const nobody = !q.isPending && !q.isError && items.length === 0
  const list = items.slice(0, shown)

  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            Today's calls
            <span className="rounded-full bg-muted px-2.5 py-0.5 text-sm font-medium text-muted-foreground">{todayChip()}</span>
          </span>
        }
        actions={
          canSeeAll && (
            <div className="inline-flex rounded-full border border-border bg-card p-0.5" role="radiogroup" aria-label="Whose calls">
              {(['mine', 'all'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={scope === s}
                  onClick={() => setScope(s)}
                  className={cn(
                    'min-h-[36px] rounded-full px-4 text-sm font-medium',
                    scope === s ? 'bg-tone-blue text-white dark:bg-tone-blue-soft dark:text-tone-blue' : 'text-muted-foreground',
                  )}
                >
                  {s === 'mine' ? 'Mine' : 'Everyone'}
                </button>
              ))}
            </div>
          )
        }
      />
      <div className={cn('grid items-start gap-4', onCall && 'lg:grid-cols-[minmax(0,1fr)_minmax(380px,440px)]')}>
        <div className="flex min-w-0 flex-col gap-3">
          <CallsHeaderCard
            name={session?.display_name}
            count={items.length}
            strip={strip}
            running={!!handled && handled.length > 0}
            onStart={items.some((l) => l.phone) ? startRun : null}
            busy={!!onCall}
          />
          {scope === 'all' && <MyDayStrip scope="all" />}
          {toSend > 0 && (
            <Link
              to="/follow-ups/send"
              className="flex items-center gap-2 rounded-lg border border-tone-green/30 bg-tone-green-soft px-3 py-2 text-sm font-medium text-tone-green hover:opacity-90"
            >
              <MessageCircle className="size-4" />
              {toSend} message{toSend === 1 ? '' : 's'} ready to send
              <span className="ml-auto">Open →</span>
            </Link>
          )}
          {q.isPending ? (
            <SkeletonList rows={6} />
          ) : q.isError ? (
            <ErrorState error={q.error} onRetry={() => void q.refetch()} />
          ) : nobody ? (
            <Card>
              <EmptyState
                title="All caught up"
                description="Nobody is owed a call right now."
                action={
                  <Button variant="outline" asChild>
                    <Link to="/follow-ups">Open leads</Link>
                  </Button>
                }
              />
            </Card>
          ) : (
            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-border px-4 py-3">
                <h2 className="text-[0.95rem] font-semibold">Call now, in this order</h2>
                <p className="text-xs text-muted-foreground">Late first, then today, then new enquiries</p>
              </div>
              <ul className="divide-y divide-border">
                {list.map((l, i) => (
                  <QueueRow
                    key={l.id}
                    n={i + 1}
                    lead={l}
                    task={onRow.get(l.id)}
                    showAssignee={scope === 'all'}
                    onCall={onCall?.leadId === l.id}
                    onDial={() => callRow(l.id, l.phone ?? '', !!handled, true)}
                  />
                ))}
              </ul>
              {items.length > list.length && (
                <div className="flex justify-center border-t border-border p-3">
                  <Button variant="outline" className="h-[40px] rounded-xl px-5" onClick={() => setShown(items.length)}>
                    Show {items.length - list.length} more
                  </Button>
                </div>
              )}
            </Card>
          )}
          {!q.isPending && !q.isError && <ComingUpFollowUps tasks={after} scope={scope} />}
        </div>
        {onCall && (
          <AfterCallPanel
            key={`${onCall.leadId}:${onCall.dialedAt ?? 0}`}
            leadId={onCall.leadId}
            dialedAt={onCall.dialedAt}
            inRun={onCall.inRun}
            onClose={endRun}
            onSaved={(r, goNext, outcome) => {
              saved(r, outcome)
              if (!goNext || !onCall.inRun) return endRun()
              const done = new Set([...(handled ?? []), onCall.leadId])
              setHandled([...done])
              const nextId = nextInRun(items, done)
              const next = items.find((l) => l.id === nextId)
              if (!next?.phone) {
                toast.success('That was everyone on the list.')
                return endRun()
              }
              callRow(next.id, next.phone, true, false)
            }}
          />
        )}
      </div>
      {quoteFor && <QuoteBuilder lead={quoteFor} open onClose={() => setQuoteFor(null)} />}
    </>
  )
}
