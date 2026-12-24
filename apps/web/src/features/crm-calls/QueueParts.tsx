import { Link } from '@tanstack/react-router'
import { Flame, MessageCircle, Phone, Play } from 'lucide-react'
import { CALL_OUTCOMES, waLink } from '@ipc/domain'
import type { CallQueueItem, CrmActivity, LeadStrip } from '@ipc/contracts'
import { Button } from '@/shared/ui/button'
import { cn } from '@/shared/ui/cn'
import { TONE_CHIP } from '@/shared/ui/tones'
import { FollowUpActions, FollowUpTag } from '@/features/crm/FollowUpOnRow'
import { greeting } from '@/features/dashboard/greeting'
import { callShare, headerLine, reasonChip } from './run'
import { fromOwnNumber } from '@/features/studio-whatsapp/send-box'

const fmtDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })

/**
 * The indigo card on Today's calls (owner-approved picture, 12 Dec): the
 * greeting by India time, how many to call, the day's numbers against the
 * call target (the Leads strip's numbers), and Start calling.
 */
export function CallsHeaderCard({
  name,
  count,
  strip,
  running,
  onStart,
  busy = false,
}: {
  name: string | null | undefined
  count: number
  strip: LeadStrip | undefined
  running: boolean
  onStart: (() => void) | null
  /** A call's sheet is open: the button waits until it is saved. */
  busy?: boolean
}) {
  const hello = greeting(name).replace(/\.$/, '')
  return (
    <section
      className={cn(
        'rounded-2xl bg-gradient-to-br from-tone-blue to-tone-violet px-4 py-4 text-white shadow-sm sm:px-6 sm:py-5',
        'dark:from-tone-blue-soft dark:to-tone-violet-soft dark:text-foreground',
      )}
      aria-label="Today"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold leading-snug sm:text-xl">
            {hello}. {count === 0 ? 'Nobody to call.' : `${count} ${count === 1 ? 'person' : 'people'} to call.`}
          </h2>
          {strip && <p className="mt-1 text-sm opacity-90">{headerLine(strip)}</p>}
        </div>
        {onStart && (
          <button
            type="button"
            onClick={onStart}
            disabled={busy}
            className="inline-flex h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-white px-5 text-[0.95rem] font-semibold text-tone-blue shadow-sm transition-transform active:scale-[0.98] disabled:opacity-90 dark:bg-card"
          >
            <Play className="size-4 fill-current" aria-hidden />
            {running ? 'Carry on calling' : 'Start calling'}
          </button>
        )}
      </div>
      {strip && (
        <div
          className="mt-4 h-2 overflow-hidden rounded-full bg-white/25"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={strip.call_target}
          aria-valuenow={strip.calls_today}
          aria-label="Calls done of today's target"
        >
          <div className="h-full rounded-full bg-white transition-[width] dark:bg-tone-blue" style={{ width: `${callShare(strip)}%` }} />
        </div>
      )}
    </section>
  )
}

/** One numbered row: who, why now, and Call (or "On call" while its sheet is open). */
export function QueueRow({
  n,
  lead,
  task,
  showAssignee,
  onCall,
  onDial,
}: {
  n: number
  lead: CallQueueItem
  task?: CrmActivity | undefined
  showAssignee: boolean
  onCall: boolean
  onDial: () => void
}) {
  const chip = reasonChip(lead)
  const last = lead.last_call_outcome ? CALL_OUTCOMES.find((o) => o.key === lead.last_call_outcome)?.label : null
  const what = [lead.event_type, lead.event_date ? fmtDate(lead.event_date) : null, lead.city, last ? `last call: ${last.toLowerCase()}` : null]
    .filter(Boolean)
    .join(' · ')
  return (
    <li className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-3 sm:flex-nowrap sm:px-4', onCall && 'bg-tone-blue-soft')}>
      <span className="w-5 shrink-0 text-center text-sm font-semibold tabular-nums text-muted-foreground">{n}</span>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2">
          <Link to="/follow-ups" search={{ lead: lead.id } as never} className="truncate text-[0.95rem] font-semibold hover:underline">
            {lead.name || lead.phone || 'No name'}
          </Link>
          {lead.quality === 'hot' && (
            <span className={cn('inline-flex shrink-0 items-center gap-0.5 rounded-full border px-2 py-0.5 text-xs font-medium', TONE_CHIP.rose)}>
              <Flame className="size-3" aria-hidden /> Hot
            </span>
          )}
        </p>
        {what && <p className="mt-0.5 truncate text-sm text-muted-foreground">{what}</p>}
        {task && saysMore(task) && (
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <FollowUpTag task={task} showAssignee={showAssignee} />
          </p>
        )}
      </div>
      <div className="flex w-full shrink-0 items-center justify-end gap-2 pl-8 sm:w-auto sm:pl-0">
        <span className={cn('mr-auto whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium sm:mr-0', TONE_CHIP[chip.tone])}>{chip.label}</span>
        {task && <FollowUpActions task={task} compact />}
        {lead.phone && (
          <Button variant="ghost" size="icon" asChild className="size-[40px] text-muted-foreground">
            <a
              href={waLink(lead.phone) ?? undefined}
              target="_blank"
              rel="noreferrer"
              aria-label={`WhatsApp ${lead.name ?? ''}`.trim()}
              onClick={fromOwnNumber({ kind: 'lead', id: lead.id, name: lead.name, phone: lead.phone })}
            >
              <MessageCircle />
            </a>
          </Button>
        )}
        {lead.phone ? (
          <Button
            asChild
            variant={onCall ? 'default' : 'outline'}
            className={cn('h-[40px] min-w-[92px] rounded-xl', onCall && 'bg-tone-blue text-white hover:bg-tone-blue/90 dark:bg-tone-blue-soft dark:text-tone-blue')}
          >
            <a href={`tel:${lead.phone}`} onClick={onDial} aria-label={`Call ${lead.name ?? ''}`.trim()}>
              <Phone /> {onCall ? 'On call' : 'Call'}
            </a>
          </Button>
        ) : (
          <Button variant="outline" disabled className="h-[40px] min-w-[92px] rounded-xl">
            <Phone /> Call
          </Button>
        )}
      </div>
    </li>
  )
}

/**
 * The follow-up's own line, only when it says more than the reason chip
 * already does: a type or priority someone chose, or whose it is.
 */
const saysMore = (t: CrmActivity) => (!!t.subject && t.subject !== 'Follow-up') || (!!t.priority && t.priority !== 'Normal')

/** Dial from code (Start calling, Save and call next): the same tel: link a tap follows. */
export function dial(phone: string) {
  const a = document.createElement('a')
  a.href = `tel:${phone}`
  a.rel = 'noreferrer'
  document.body.appendChild(a)
  a.click()
  a.remove()
}
