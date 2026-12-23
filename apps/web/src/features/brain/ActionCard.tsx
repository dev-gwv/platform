import { Check, Loader2, Sparkles, TriangleAlert, X } from 'lucide-react'
import type { BrainAction } from '@ipc/contracts'
import { Button } from '@/shared/ui/button'
import { cn } from '@/shared/ui/cn'

/** Something the brain wants to do: what exactly, and Confirm. Amber until it is answered, green once done. */
export function ActionCard({ action: a, busy, onDecide, mask }: { action: BrainAction; busy: boolean; onDecide: (yes: boolean) => void; mask: (t: string) => string }) {
  const open = a.status === 'proposed'
  return (
    <div
      className={cn(
        'rounded-xl border p-3.5',
        open && 'border-warning/50 bg-amber-50/70 dark:bg-amber-950/20',
        a.status === 'done' && 'border-success/40 bg-success/5',
        (a.status === 'cancelled' || a.status === 'running') && 'border-border bg-muted/40',
        a.status === 'failed' && 'border-destructive/40 bg-destructive/5',
      )}
    >
      <p className="flex items-center gap-2 font-semibold">
        {a.status === 'done' ? (
          <Check className="size-4 text-success" aria-hidden />
        ) : a.status === 'failed' ? (
          <TriangleAlert className="size-4 text-destructive" aria-hidden />
        ) : a.status === 'cancelled' ? (
          <X className="size-4 text-muted-foreground" aria-hidden />
        ) : a.status === 'running' ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : (
          <Sparkles className="size-4 text-warning" aria-hidden />
        )}
        {a.title}
      </p>
      <ul className="mt-1.5 flex flex-col gap-0.5 text-sm break-words">
        {a.lines.map((l, i) => (
          <li key={i}>{mask(l)}</li>
        ))}
      </ul>
      {open ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button onClick={() => onDecide(true)} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />} Confirm
          </Button>
          <Button variant="outline" onClick={() => onDecide(false)} disabled={busy}>
            Cancel
          </Button>
        </div>
      ) : (
        <p className={cn('mt-2 text-sm font-medium', a.status === 'done' ? 'text-success' : a.status === 'failed' ? 'text-destructive' : 'text-muted-foreground')}>
          {a.status === 'done' ? 'Done' : a.status === 'cancelled' ? 'Cancelled' : a.status === 'running' ? 'Doing it…' : (a.result ?? 'That did not work.')}
        </p>
      )}
    </div>
  )
}
