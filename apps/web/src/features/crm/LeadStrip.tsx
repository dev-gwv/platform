import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { useAuth } from '@/shared/auth/AuthProvider'
import { Money, useINRShort } from '@/shared/money/MoneyMask'
import { cn } from '@/shared/ui/cn'
import { useLeadStrip } from './api'

/**
 * The five numbers above the Leads toolbar (owner-approved design, 12 Dec):
 * my calls today against the studio's target, who picked up, quotes waiting
 * for a reply, what was booked this month against the goal, and the stuck
 * leads -- which, tapped, narrow the page to them. One light read
 * (GET /crm/leads/strip); for someone who sees only their own leads, the
 * numbers are theirs. Money follows the eye in the top bar and money access.
 */
export function LeadStrip({ stuckOn, onStuck }: { stuckOn: boolean; onStuck: (on: boolean) => void }) {
  const strip = useLeadStrip()
  const { session } = useAuth()
  const short = useINRShort()
  const s = strip.data
  if (strip.isError) return null
  if (!s) return <div className="mt-3 h-[92px] animate-pulse rounded-xl border border-border bg-card md:mt-4" aria-hidden />

  const callShare = s.call_target > 0 ? Math.min(100, Math.round((s.calls_today / s.call_target) * 100)) : 0
  const pickedUp = s.calls_today > 0 ? Math.round((s.spoke_today / s.calls_today) * 100) : 0
  const goalShare =
    s.booking_goal && s.booked_value !== null ? Math.round((s.booked_value / s.booking_goal) * 100) : null

  return (
    <section
      aria-label="Today on leads"
      className="mt-3 grid grid-cols-2 overflow-hidden rounded-xl border border-border bg-card shadow-sm md:mt-4 lg:grid-cols-5"
    >
      <Tile label="My calls today" className="col-span-2 border-b lg:col-span-1 lg:border-b-0">
        <p className="text-2xl font-semibold tabular-nums leading-tight">
          {s.calls_today} <span className="text-sm font-medium text-muted-foreground">of {s.call_target}</span>
        </p>
        <div
          className="mt-2 h-2 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={s.call_target}
          aria-valuenow={s.calls_today}
          aria-label="Calls made of today's target"
        >
          <div className="h-full rounded-full bg-tone-blue transition-[width]" style={{ width: `${callShare}%` }} />
        </div>
      </Tile>

      <Tile label="Spoke to" className="border-b lg:border-b-0 lg:border-l">
        <p className="text-2xl font-semibold tabular-nums leading-tight">{s.spoke_today}</p>
        <Sub>{s.calls_today > 0 ? `${pickedUp}% picked up` : 'No calls yet today'}</Sub>
      </Tile>

      <Tile label="Quotes waiting for a reply" className="border-b border-l lg:border-b-0">
        <p className={cn('text-2xl font-semibold tabular-nums leading-tight', s.quotes_waiting > 0 && 'text-tone-amber')}>
          {s.quotes_waiting}
        </p>
        <Sub>{s.quotes_quiet > 0 ? `${s.quotes_quiet} ${s.quotes_quiet === 1 ? 'is' : 'are'} quiet for 3+ days` : 'None gone quiet'}</Sub>
      </Tile>

      <Tile label="Booked this month" className="lg:border-l">
        <p className={cn('text-2xl font-semibold tabular-nums leading-tight', s.booked_count > 0 && 'text-tone-green')}>
          {s.booked_count}
          {s.booked_value !== null && (
            <>
              {' · '}
              <Money value={s.booked_value} short />
            </>
          )}
        </p>
        {s.booked_value !== null &&
          (s.booking_goal ? (
            <Sub>
              Goal {short(s.booking_goal)} · {goalShare}%
            </Sub>
          ) : session?.is_owner ? (
            <Link
              to="/follow-ups/setup"
              search={{ section: 'pipeline' } as never}
              className="mt-0.5 inline-flex min-h-[40px] items-center text-xs font-semibold text-primary hover:underline lg:min-h-0"
            >
              Set a goal
            </Link>
          ) : null)}
      </Tile>

      <button
        type="button"
        onClick={() => onStuck(!stuckOn)}
        aria-pressed={stuckOn}
        className={cn(
          'min-h-[40px] border-l px-4 py-3 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          stuckOn && 'bg-tone-rose-soft',
        )}
      >
        <p className="truncate text-xs text-muted-foreground sm:text-[0.8rem]">Stuck leads</p>
        <p className={cn('mt-1 text-2xl font-semibold tabular-nums leading-tight', s.stuck > 0 && 'text-tone-rose')}>{s.stuck}</p>
        <Sub>{stuckOn ? 'Showing only these · tap to show all' : 'No movement in 2+ working days'}</Sub>
      </button>
    </section>
  )
}

function Tile({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn('min-w-0 px-4 py-3', className)}>
      <p className="truncate text-xs text-muted-foreground sm:text-[0.8rem]">{label}</p>
      <div className="mt-1">{children}</div>
    </div>
  )
}

function Sub({ children }: { children: ReactNode }) {
  return <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground sm:truncate">{children}</p>
}
