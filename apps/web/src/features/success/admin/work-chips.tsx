import { cn } from '@/shared/ui/cn'

/**
 * Small marks on a mission's row (0326, redrawn in 0344): its number as a
 * tile, and "7 of 14 sent" as the button that opens Who has not.
 */

/** The mission's number in a tile: green once its live class has run and its attendance is in, plain before. */
export function NumberTile({ n, done }: { n: number | string; done?: boolean }) {
  return (
    <span
      className={cn(
        'flex size-9 shrink-0 items-center justify-center rounded-xl text-sm font-semibold tabular-nums',
        done ? 'bg-tone-green-soft text-tone-green' : 'bg-muted text-muted-foreground',
      )}
      aria-hidden
    >
      {n}
    </span>
  )
}

/** "7 of 14 sent": a button, because it opens the list of who has not. Green only when everyone has. */
export function SentButton({ label, all, onClick }: { label: string; all: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="See who has not sent it"
      className={cn(
        'inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-sm font-medium tabular-nums transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        all ? 'border-tone-green/40 bg-tone-green-soft text-tone-green hover:border-tone-green' : 'border-border bg-card hover:bg-accent',
      )}
    >
      {label}
    </button>
  )
}
