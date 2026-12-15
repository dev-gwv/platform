import { cn } from '@/shared/ui/cn'

/**
 * The Missions table's assignment chips (0326), as approved: sent counts
 * amber while the deadline is open and some are missing, green once all are
 * in or the deadline passed; the deadline "Fri · 3 days", "Closed", or
 * "16 days" for a monthly one.
 */

const IST = (o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...o })

export function DeadlineChip({ dueAt, now = Date.now() }: { dueAt: string | null; now?: number }) {
  if (!dueAt) return <span className="text-muted-foreground">No date</span>
  const t = new Date(dueAt).getTime()
  if (t < now)
    return (
      <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
        Closed
      </span>
    )
  // Whole India days, so a deadline tomorrow night says "1 day".
  const day = (x: number) => Math.floor((x + 330 * 60_000) / 86_400_000)
  const days = Math.max(0, day(t) - day(now))
  const far = days > 10
  const label = far
    ? `${days} days`
    : `${IST({ weekday: 'short' }).format(new Date(t))} · ${days === 0 ? 'today' : `${days} day${days === 1 ? '' : 's'}`}`
  return (
    <span
      className={cn(
        'whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium',
        far ? 'bg-tone-blue-soft text-tone-blue' : 'bg-tone-amber-soft text-tone-amber',
      )}
    >
      {label}
    </span>
  )
}

export function SentChip({ sent, of, dueAt }: { sent: number; of: number; dueAt: string | null }) {
  const open = !!dueAt && new Date(dueAt).getTime() > Date.now()
  const tone =
    sent >= of && of > 0
      ? 'bg-tone-green-soft text-tone-green'
      : open
        ? 'bg-tone-amber-soft text-tone-amber'
        : 'bg-tone-green-soft text-tone-green'
  return (
    <span
      className={cn(
        'inline-flex min-w-9 justify-center rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums',
        tone,
      )}
    >
      {sent}
    </span>
  )
}

export const initials = (n: string): string =>
  n
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('')
