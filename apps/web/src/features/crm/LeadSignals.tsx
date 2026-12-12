import { AlertTriangle, Clock, Heart } from 'lucide-react'
import { cameFromLine, nextStep } from '@ipc/domain'
import type { LeadRow } from '@ipc/contracts'
import { cn } from '@/shared/ui/cn'
import { TONE_CHIP } from '@/shared/ui/tones'

/**
 * The small signals the owner-approved Leads design (12 Dec) puts on every
 * card and row: where the lead came from (gold), its next step, and "Stuck".
 * Shared by the pipeline's DealCard, the list's rows and the due board.
 */

const isOpen = (lead: LeadRow) => lead.status !== 'converted' && lead.status !== 'lost'

/** "Instagram ad · 2 hours ago", in the studio's own words. */
export function CameFrom({ lead, now, className }: { lead: LeadRow; now: Date; className?: string }) {
  return (
    <span className={cn('flex min-w-0 items-center gap-1 text-[0.72rem] font-medium text-tone-amber', className)}>
      {/* A wedding QR keeps its heart (0299). */}
      {lead.partner_name && lead.partner_kind === 'wedding' && <Heart className="size-3 shrink-0 text-tone-rose" aria-hidden />}
      <span className="truncate">{cameFromLine(lead, now)}</span>
    </span>
  )
}

const chip = 'inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 text-[0.72rem] font-medium'

/** The next call as a chip: grey when planned, rose when late, amber dashed when there is none. */
export function NextStepChip({ lead, now }: { lead: LeadRow; now: Date }) {
  if (!isOpen(lead) || lead.is_archived) return null
  const step = nextStep(lead.follow_up_at, now)
  if (step.kind === 'none') {
    return <span className={cn(chip, 'border-dashed border-tone-amber/70 bg-tone-amber-soft text-tone-amber')}>No next step</span>
  }
  return (
    <span className={cn(chip, step.kind === 'late' ? TONE_CHIP.rose : 'border-transparent bg-muted text-foreground/80')}>
      <Clock className="size-3" aria-hidden />
      {step.text}
    </span>
  )
}

/** "Stuck 5 days": open and no stage change for 2+ working days (Sundays do not count). */
export function StuckChip({ lead }: { lead: LeadRow }) {
  const days = lead.stuck_days ?? null
  if (days === null || days < 2) return null
  return (
    <span className={cn(chip, TONE_CHIP.rose)} title="No stage change in 2+ working days">
      <AlertTriangle className="size-3" aria-hidden />
      Stuck {days} days
    </span>
  )
}

/** Late or stuck: the card wears a soft rose border. */
export function needsAttention(lead: LeadRow, now: Date): boolean {
  if (!isOpen(lead)) return false
  const stuck = (lead.stuck_days ?? 0) >= 2
  return stuck || nextStep(lead.follow_up_at, now).kind === 'late'
}
