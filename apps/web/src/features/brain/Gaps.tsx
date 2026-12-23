import { Link } from '@tanstack/react-router'
import { ArrowRight, CalendarX2, CircleDollarSign, FileWarning, Hourglass, IndianRupee, PhoneMissed, Sparkles, TrendingDown, UserRoundCheck, UserRoundX, Users, type LucideIcon } from 'lucide-react'
import type { BrainGap } from '@ipc/contracts'
import { SkeletonList } from '@/shared/ui/skeleton'
import { useBrainGaps } from './api'

const ICON: Record<BrainGap['kind'], LucideIcon> = {
  losing: TrendingDown,
  low_margin: CircleDollarSign,
  high_cost: CircleDollarSign,
  not_collected: IndianRupee,
  no_invoice: FileWarning,
  late_work: Hourglass,
  unassigned_work: UserRoundX,
  overloaded: Users,
  free_editors: UserRoundCheck,
  short_crew: CalendarX2,
  late_follow_ups: PhoneMissed,
}

/** What needs attention, worked out by the app itself: there before anything is asked, and it spends no question. */
export function Gaps({ onAsk, canAsk, mask }: { onAsk: (q: string) => void; canAsk: boolean; mask: (t: string) => string }) {
  const q = useBrainGaps()
  if (q.isLoading) return <SkeletonList rows={3} />
  // The chat below still works without it.
  if (!q.data) return null
  const { gaps, checked } = q.data
  if (!gaps.length) {
    return checked.length ? (
      <p className="rounded-xl border border-success/40 bg-success/5 px-4 py-3 text-sm">
        <span className="font-semibold text-success">Nothing needs you right now.</span> Checked {list(checked)}.
      </p>
    ) : null
  }
  return (
    <section aria-label="What needs you">
      <h2 className="mb-2 text-sm font-semibold">What needs you</h2>
      <div className="grid gap-2.5 md:grid-cols-2">
        {gaps.map((g) => {
          const Icon = ICON[g.kind]
          return (
            <article key={g.kind} className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3.5 shadow-sm">
              <div className="flex items-start gap-2.5">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                  <Icon className="size-4" aria-hidden />
                </span>
                <p className="min-w-0 flex-1 pt-1 text-sm font-semibold leading-snug">{mask(g.title)}</p>
              </div>
              {g.items.length > 0 && (
                <ul className="flex flex-col gap-1 text-sm">
                  {g.items.slice(0, 3).map((i, n) => (
                    <li key={n} className="flex items-baseline justify-between gap-3">
                      {i.project_id ? (
                        <Link to="/projects/$id" params={{ id: i.project_id }} className="min-w-0 truncate font-medium text-primary hover:underline">
                          {i.label}
                        </Link>
                      ) : (
                        <span className="min-w-0 truncate font-medium">{i.label}</span>
                      )}
                      <span className="max-w-[55%] shrink-0 truncate text-muted-foreground">{mask(i.detail)}</span>
                    </li>
                  ))}
                  {g.items.length - 3 + g.more > 0 && <li className="text-xs text-muted-foreground">and {g.items.length - 3 + g.more} more</li>}
                </ul>
              )}
              {canAsk && (
                <button
                  type="button"
                  onClick={() => onAsk(g.ask)}
                  className="mt-auto flex items-center gap-1.5 self-start rounded-full border border-violet-300 bg-violet-50 px-3 py-1.5 text-xs font-medium text-violet-800 transition-colors hover:border-violet-500 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-200"
                >
                  <Sparkles className="size-3.5" aria-hidden /> Ask about this <ArrowRight className="size-3.5" aria-hidden />
                </button>
              )}
            </article>
          )
        })}
      </div>
    </section>
  )
}

export const list = (w: readonly string[]): string => (w.length < 2 ? (w[0] ?? '') : `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}`)
