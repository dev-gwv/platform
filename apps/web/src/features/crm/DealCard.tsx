import { memo, useState, type CSSProperties } from 'react'
import { waLink } from '@ipc/domain'
import { useDraggable } from '@dnd-kit/core'
import { CalendarDays, Check, Flame, MessageCircle, NotebookPen, Phone } from 'lucide-react'
import type { LeadRow } from '@ipc/contracts'
import { cn } from '@/shared/ui/cn'
import { Avatar } from '@/shared/ui/avatar'
import { useINRShort } from '@/shared/money/MoneyMask'
import { DateBadge } from './tabs/shared'
import { CameFrom, NextStepChip, StuckChip, needsAttention } from './LeadSignals'
import { TagChips } from './TagChip'
import { EventIcon } from '@/shared/ui/icon-tile'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { TONE_CHIP } from '@/shared/ui/tones'
import { NoteComposer } from './drawer/NotesThread'
import { prettyWord, useLookupColor } from './fields'
import { fromOwnNumber } from '@/features/studio-whatsapp/send-box'

/**
 * A deal on the stage board, as the owner approved it (12 Dec): a gold line
 * for where it came from and when, the name with Hot and whose it is, the
 * shoot with its money, then the next step -- amber dashed when there is none,
 * rose once it is late -- and "Stuck" when its stage has not moved for 2+
 * working days. A late or stuck card wears a soft rose edge; a booked one a
 * faint green fill. The date's availability verdict ("Date taken") stays.
 */
const shootDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' })

/** Drawn again only when its own props change: a board can hold hundreds. */
export const DealCard = memo(function DealCard({
  lead,
  now,
  onOpen,
  draggable,
  ticked = false,
  ticking = false,
  onTick,
}: {
  lead: LeadRow
  now: Date
  onOpen: (id: string) => void
  draggable: boolean
  /** Kept for callers; the card no longer draws a probability. */
  stageProbability?: number | undefined
  /** Picked for the bulk bar. */
  ticked?: boolean | undefined
  /** Something on the board is ticked: show every tick box, and a click ticks. */
  ticking?: boolean | undefined
  /** Omit where cards cannot be picked. `range` is a shift-click. */
  onTick?: ((id: string, range: boolean) => void) | undefined
}) {
  const inr = useINRShort()
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: lead.id,
    disabled: !draggable,
  })
  const style: CSSProperties | undefined = transform
    ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` }
    : undefined

  const qualityColor = useLookupColor('lead_quality')
  const [noting, setNoting] = useState(false)
  const title = lead.title ?? lead.name ?? 'Unnamed deal'
  const hot = lead.is_hot || lead.quality === 'hot'
  // The first function, and how many more they asked for: "Haldi · 12 Dec +2".
  const more = Math.max(0, lead.functions.length - 1)
  const shoot = [lead.event_type, lead.event_date ? shootDate.format(new Date(lead.event_date)) : null]
    .filter(Boolean)
    .join(' · ')
  const booked = lead.status === 'converted'
  const alert = needsAttention(lead, now)

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      className={cn(
        'group relative rounded-lg border p-3 text-left shadow-[0_1px_2px_rgb(0_0_0/0.04)] transition-shadow',
        'hover:shadow-sm',
        draggable && 'cursor-grab active:cursor-grabbing',
        isDragging && 'opacity-40 shadow-md',
        ticked && 'ring-2 ring-primary',
        // Late or stuck wears a soft rose edge; a booked card a faint green fill.
        alert ? 'border-tone-rose/60 bg-card' : booked ? 'border-tone-green/25 bg-tone-green-soft/60' : 'border-border bg-card hover:border-primary/30',
      )}
    >
      {onTick && (
        // A round tick, top left: on hover, and on every card once one is ticked.
        // pointerdown stops here so a tap ticks rather than starting a drag.
        <button
          type="button"
          role="checkbox"
          aria-checked={ticked}
          aria-label={`Select ${lead.name ?? 'this lead'}`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation()
            onTick(lead.id, e.shiftKey)
          }}
          className={cn(
            'absolute -left-2 -top-2 z-10 flex size-5 items-center justify-center rounded-full border-2 shadow-sm transition-opacity',
            ticked ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-card',
            ticked || ticking ? 'opacity-100' : 'opacity-0 focus-visible:opacity-100 group-hover:opacity-100',
          )}
        >
          {ticked && <Check className="size-3" strokeWidth={3} />}
        </button>
      )}

      <button
        type="button"
        onClick={(e) => {
          // While picking, a click on the card picks it instead of opening it.
          if (onTick && (ticking || e.shiftKey || e.metaKey || e.ctrlKey)) onTick(lead.id, e.shiftKey)
          else onOpen(lead.id)
        }}
        className="block w-full text-left"
      >
        {/* Where it came from, and when: the gold line. */}
        <CameFrom lead={lead} now={now} className="pr-8" />

        <span className="mt-1 flex items-center gap-1.5">
          <span className="min-w-0 truncate text-sm font-semibold tracking-tight">{title}</span>
          {hot ? (
            <span className={cn('inline-flex h-5 shrink-0 items-center gap-0.5 rounded-full border px-1.5 text-[0.7rem] font-semibold', TONE_CHIP.rose)}>
              <Flame className="size-3" aria-hidden /> Hot
            </span>
          ) : (
            lead.quality && (
              <span
                className={cn(
                  'inline-flex h-5 shrink-0 items-center rounded-full border px-1.5 text-[0.65rem] font-semibold',
                  TONE_CHIP[qualityColor(lead.quality) ?? 'slate'],
                )}
              >
                {prettyWord(lead.quality)}
              </span>
            )
          )}
          <Avatar name={lead.assignee_name} size="sm" className="ml-auto" />
        </span>

        {/* The shoot, and what it is worth. */}
        {(shoot || lead.deal_value !== null) && (
          <span className="mt-1.5 flex items-center gap-1.5 text-[0.8rem]">
            {lead.event_type ? (
              <EventIcon name={lead.event_type} className="size-3.5 shrink-0" />
            ) : (
              <CalendarDays className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            )}
            <span className="min-w-0 truncate">{shoot || 'No event yet'}</span>
            {more > 0 && (
              <span
                className="shrink-0 rounded-full bg-muted px-1.5 text-[0.65rem] font-semibold text-muted-foreground"
                title={lead.functions.map((f) => f.event_type ?? 'Event').join(', ')}
              >
                +{more}
              </span>
            )}
            {lead.deal_value !== null && (
              <span className="ml-auto shrink-0 font-semibold tabular-nums">{inr(lead.deal_value)}</span>
            )}
          </span>
        )}

        {/* The next step, and what needs a look. */}
        <span className="mt-2 flex flex-wrap items-center gap-1.5">
          <NextStepChip lead={lead} now={now} />
          <StuckChip lead={lead} />
          <DateBadge lead={lead} />
          {lead.tags.length > 0 && <TagChips tags={lead.tags} max={2} />}
        </span>
      </button>

      {/*
        * Call and WhatsApp without opening anything.
        *
        * stopPropagation on pointerdown as well as click: the card is a drag
        * handle, and dnd-kit would otherwise take the press, so a tap would
        * start a drag instead of dialling.
        */}
      <div
        className={cn(
          'absolute right-2 top-2 flex gap-1 transition-opacity focus-within:opacity-100 group-hover:opacity-100',
          noting ? 'opacity-100' : 'opacity-0',
        )}
      >
        <Popover open={noting} onOpenChange={setNoting}>
          <PopoverTrigger asChild>
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              className="rounded-sm border border-border bg-card p-1 text-muted-foreground hover:text-foreground"
              title="Add a note"
            >
              <NotebookPen className="size-3" />
              <span className="sr-only">Add a note for {lead.name ?? 'this lead'}</span>
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-80" onPointerDown={(e) => e.stopPropagation()}>
            <p className="mb-2 text-sm font-semibold">{lead.name ?? 'Note'}</p>
            <NoteComposer leadId={lead.id} autoFocus onSaved={() => setNoting(false)} />
          </PopoverContent>
        </Popover>
      {lead.phone && (
        <>
          <a
            href={`tel:${lead.phone}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="rounded-sm border border-border bg-card p-1 text-muted-foreground hover:text-foreground"
            title={`Call ${lead.phone}`}
          >
            <Phone className="size-3" />
            <span className="sr-only">Call {lead.name ?? 'this lead'}</span>
          </a>
          <a
            href={waLink(lead.phone) ?? undefined}
            target="_blank"
            rel="noreferrer"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              fromOwnNumber({ kind: 'lead', id: lead.id, name: lead.name, phone: lead.phone })(e)
            }}
            className="rounded-sm border border-border bg-card p-1 text-muted-foreground hover:text-success"
            title="WhatsApp"
          >
            <MessageCircle className="size-3" />
            <span className="sr-only">WhatsApp {lead.name ?? 'this lead'}</span>
          </a>
        </>
      )}
      </div>
    </div>
  )
})
