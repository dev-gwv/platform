import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { Clock, Crown, HeartHandshake, Megaphone, TrendingDown, TrendingUp, Users } from 'lucide-react'
import { changePct } from '@ipc/domain'
import { moneyInsights, type MoneyInsights, type MoneyOverview } from '@ipc/contracts'
import { Card, CardContent } from '@/shared/ui/card'
import { IconTile } from '@/shared/ui/icon-tile'
import { cn } from '@/shared/ui/cn'
import { callApi } from '@/shared/api/client'
import { useAuth } from '@/shared/auth/AuthProvider'
import { useAccess } from '@/shared/auth/useAccess'
import { useINR } from '@/shared/money/MoneyMask'
import { prettyWord } from '@/features/crm/fields'
import { rangeLabel } from '@/features/financials/period'

export function useMoneyInsights(from: string, to: string, filter: string) {
  const { session } = useAuth()
  return useQuery({
    queryKey: ['billing', 'money-overview', 'insights', from, to, filter],
    queryFn: () => callApi(`/billing/money-overview/insights?from=${from}&to=${to}${filter}`, { responseSchema: moneyInsights }),
    enabled: !!session && !!from && !!to,
    staleTime: 30_000,
  })
}

/** "↑ 12% vs 1 Nov – 22 Nov 2026", or nothing when the time before had none. */
export function Change({ now, before, range, goodUp = true }: { now: number; before: number | null | undefined; range: { from: string; to: string } | null | undefined; goodUp?: boolean }) {
  const pct = before == null || !range ? null : changePct(now, before)
  if (pct === null || !range) return null
  return (
    <span className="mt-0.5 block text-xs text-muted-foreground">
      <span className={cn('font-medium', pct > 0 && goodUp && 'text-tone-green')}>{pct === 0 ? 'Same' : `${pct > 0 ? '↑' : '↓'} ${Math.abs(pct)}%`}</span> vs {rangeLabel(range.from, range.to)}
    </span>
  )
}

/** "Clients pay 12 days after the invoice, on average." */
export function payDaysLine(p: MoneyInsights['days_to_pay']): string {
  if (!p) return 'No invoice was paid in this period.'
  if (p.days <= 0) return 'Clients pay on the day of the invoice.'
  return `Clients pay ${p.days} ${p.days === 1 ? 'day' : 'days'} after the invoice, on average.`
}

function Insight({ icon, tone, title, children }: { icon: typeof Crown; tone: 'violet' | 'blue' | 'green' | 'amber' | 'rose' | 'teal'; title: string; children: ReactNode }) {
  return (
    <Card className="h-full">
      <CardContent className="flex flex-col gap-2 p-4">
        <div className="flex items-center gap-2">
          <IconTile icon={icon} tone={tone} size="sm" />
          <p className="text-sm font-semibold">{title}</p>
        </div>
        {children}
      </CardContent>
    </Card>
  )
}

const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>

function Line({ name, sub, value, to }: { name: ReactNode; sub?: string | undefined; value: string; to?: string | undefined }) {
  return (
    <li className="flex items-baseline justify-between gap-3 text-sm">
      <span className="min-w-0">
        {to ? (
          <Link to="/projects/$id" params={{ id: to }} className="font-medium hover:underline">
            {name}
          </Link>
        ) : (
          <span className="font-medium">{name}</span>
        )}
        {sub && <span className="block text-xs text-muted-foreground">{sub}</span>}
      </span>
      <span className="shrink-0 tabular-nums">{value}</span>
    </li>
  )
}

/** Money → Overview, phase 3: who pays you, and what the work leaves you. */
export function MoneyInsightCards({ insights: d, overview }: { insights: MoneyInsights; overview: MoneyOverview }) {
  const inr = useINR()
  const seesProjects = useAccess().hasModule('projects')
  const signed = (n: number) => (n < 0 ? `−${inr(Math.abs(n))}` : inr(n))
  const top = d.event_types.find((e) => e.name)
  const crewShare = overview.invoiced.amount > 0 && !overview.filtered ? Math.round((overview.spent.crew / overview.invoiced.amount) * 100) : null
  const project = (p: MoneyInsights['best_projects'][number]) => (
    <Line key={p.project_id} name={p.name} sub={p.profit > 0 && p.margin != null ? `${Math.round(p.margin)}% of its value` : undefined} value={signed(p.profit)} to={seesProjects ? p.project_id : undefined} />
  )
  return (
    <>
      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold text-muted-foreground">Who pays you</h2>
        <div className="grid gap-3 lg:grid-cols-3">
          <Insight icon={Crown} tone="amber" title="Top clients">
            {d.top_clients.length === 0 ? <Empty>Nothing was received in this period.</Empty> : <ul className="flex flex-col gap-1.5">{d.top_clients.map((c) => <Line key={c.client_id} name={c.name ?? 'No name'} value={inr(c.amount)} />)}</ul>}
          </Insight>
          <Insight icon={HeartHandshake} tone="violet" title={top ? `${prettyWord(top.name!)}: ${top.share}% of sales` : 'Sales by event type'}>
            {d.event_types.length === 0 ? (
              <Empty>Nothing was invoiced in this period.</Empty>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {d.event_types.map((e) => (
                  <Line key={e.name ?? ''} name={e.name ? prettyWord(e.name) : 'No event type'} sub={`${e.share}%`} value={inr(e.amount)} />
                ))}
              </ul>
            )}
          </Insight>
          {d.sources && (
            <Insight icon={Megaphone} tone="blue" title="Which leads bring money">
              {d.sources.length === 0 ? (
                <Empty>No leads came in during this period.</Empty>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {d.sources.map((s) => (
                    <Line key={s.name ?? ''} name={s.name ? prettyWord(s.name) : 'No source'} sub={`${s.booked} of ${s.leads} ${s.leads === 1 ? 'lead' : 'leads'} booked`} value={inr(s.amount)} />
                  ))}
                </ul>
              )}
            </Insight>
          )}
        </div>
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold text-muted-foreground">What the work leaves you</h2>
        <div className="grid gap-3 lg:grid-cols-3">
          <Insight icon={TrendingUp} tone="green" title="Most profitable projects">
            {d.best_projects.length === 0 ? <Empty>No project made a profit in this period.</Empty> : <ul className="flex flex-col gap-1.5">{d.best_projects.map(project)}</ul>}
          </Insight>
          <Insight icon={TrendingDown} tone="rose" title="Projects losing money">
            {d.losing_projects.length === 0 ? <Empty>None in this period.</Empty> : <ul className="flex flex-col gap-1.5">{d.losing_projects.map(project)}</ul>}
          </Insight>
          <Insight icon={Clock} tone="teal" title="Payments and crew">
            <p className="text-sm">{payDaysLine(d.days_to_pay)}</p>
            {crewShare !== null && crewShare > 0 && <p className="text-sm">Crew payments are {crewShare}% of what you invoiced.</p>}
            {d.editors > 0 && <p className="flex items-start gap-1.5 text-sm">
              <Users className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              {d.free_editors.length === 0 ? 'Every editor has work right now.' : `No work right now: ${d.free_editors.map((e) => e.name ?? 'Someone').join(', ')}.`}
            </p>}
          </Insight>
        </div>
      </section>
    </>
  )
}
