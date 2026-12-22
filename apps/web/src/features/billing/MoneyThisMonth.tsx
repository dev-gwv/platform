import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight } from 'lucide-react'
import { moneySummary } from '@ipc/contracts'
import { Card, CardContent } from '@/shared/ui/card'
import { Button } from '@/shared/ui/button'
import { cn } from '@/shared/ui/cn'
import { callApi } from '@/shared/api/client'
import { useAuth } from '@/shared/auth/AuthProvider'
import { useAccess } from '@/shared/auth/useAccess'
import { useINR } from '@/shared/money/MoneyMask'

/** "December so far". */
export const monthSoFar = (from: string) => `${new Date(`${from}T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', timeZone: 'UTC' })} so far`

/**
 * Home's money in one line (phase 4): this month's booked, invoiced, received
 * and what is left -- the same figures Money → Overview opens on. Only for
 * someone with money access, and not at all in a month with nothing yet.
 */
export function MoneyThisMonth() {
  return useAccess().hasModule('billing') ? <MonthCard /> : null
}

function MonthCard() {
  const inr = useINR()
  const { session } = useAuth()
  const q = useQuery({
    queryKey: ['billing', 'money-overview', 'month'],
    queryFn: () => callApi('/billing/money-summary', { responseSchema: moneySummary }),
    enabled: !!session,
    staleTime: 30_000,
  })
  const m = q.data
  if (!m || (!m.booked && !m.invoiced && !m.received && !m.spent)) return null
  return (
    <Card className="mt-2 sm:mt-3">
      <CardContent className="flex flex-col gap-3 p-3 sm:p-4 lg:flex-row lg:items-center lg:gap-6">
        <p className="shrink-0 font-semibold">{monthSoFar(m.from)}</p>
        <dl className="grid flex-1 grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
          <Figure label="Booked" value={inr(m.booked)} />
          <Figure label="Invoiced" value={inr(m.invoiced)} />
          <Figure label="Received" value={inr(m.received)} />
          {m.profit >= 0 ? <Figure label="Left after costs" value={inr(m.profit)} tone="text-tone-green" /> : <Figure label="Spent more than came in" value={inr(-m.profit)} tone="text-destructive" />}
        </dl>
        <Button asChild variant="outline" size="sm" className="self-start lg:self-center">
          <Link to="/money" search={{ period: 'this_month' } as never}>
            Open Money <ArrowRight />
          </Link>
        </Button>
      </CardContent>
    </Card>
  )
}

function Figure({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex min-w-0 flex-col-reverse">
      <dt className="text-xs text-muted-foreground sm:text-sm">{label}</dt>
      <dd className={cn('truncate text-base font-semibold tabular-nums', tone)}>{value}</dd>
    </div>
  )
}
