import { useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { ArrowDownRight, ArrowUpRight, ChevronRight, FileText, Filter, HandCoins, IndianRupee, Wallet } from 'lucide-react'
import { moneyOverview, type MoneyOverview, type MoneyListKind, type MoneyOverviewAge, type MoneyOwedGroup } from '@ipc/contracts'
import { AuthedPage } from '@/shared/layout/AuthedPage'
import { PageHeader } from '@/shared/layout/page-header'
import { Button } from '@/shared/ui/button'
import { Card, CardContent } from '@/shared/ui/card'
import { IconTile } from '@/shared/ui/icon-tile'
import { SkeletonList, SkeletonTiles } from '@/shared/ui/skeleton'
import { ErrorState } from '@/shared/ui/states'
import { cn } from '@/shared/ui/cn'
import { callApi } from '@/shared/api/client'
import { useAuth } from '@/shared/auth/AuthProvider'
import { useINR } from '@/shared/money/MoneyMask'
import { screenINR } from '@/shared/money/hide'
import { usePeriod } from '@/features/financials/use-period'
import { PeriodSwitch } from '@/features/financials/PeriodSwitch'
import { MoneyFilterBar, NO_MONEY_FILTER, moneyFilterCount, moneyFilterQuery, moneyFilterWords, type MoneyFilterValue } from '@/features/billing/MoneyFilter'
import { MoneyOwedDialog } from '@/features/billing/MoneyOwedDialog'
import { MoneyListDialog } from '@/features/billing/MoneyListDialog'
import { MoneyDownload } from '@/features/billing/MoneyDownload'
import { Change, MoneyInsightCards, useMoneyInsights } from '@/features/billing/MoneyInsights'

export function MoneyOverviewPage() {
  return (
    <AuthedPage module="billing">
      <Overview />
    </AuthedPage>
  )
}

function useMoneyOverview(from: string, to: string, filter: string) {
  const { session } = useAuth()
  return useQuery({
    queryKey: ['billing', 'money-overview', from, to, filter],
    queryFn: () => callApi(`/billing/money-overview?from=${from}&to=${to}${filter}`, { responseSchema: moneyOverview }),
    enabled: !!session && !!from && !!to,
    staleTime: 30_000,
    // A changed filter keeps the page up while the new figures come.
    placeholderData: (prev) => prev,
  })
}

const AGE_WORDS: Record<MoneyOverviewAge, string> = {
  not_due: 'Not due yet',
  d1_15: '1–15 days late',
  d16_30: '16–30 days late',
  d31_45: '31–45 days late',
  d45_plus: 'Over 45 days late',
}
const AGE_TONE: Record<MoneyOverviewAge, string> = {
  not_due: 'bg-tone-blue',
  d1_15: 'bg-tone-amber/60',
  d16_30: 'bg-tone-amber',
  d31_45: 'bg-tone-rose/70',
  d45_plus: 'bg-tone-rose',
}

/** An owed group: tap it for who is in it (an empty one stays plain). */
const AGE_BUTTON =
  'flex flex-col rounded-md border border-border bg-card p-2.5 text-left transition-colors enabled:hover:border-primary/50 enabled:hover:bg-muted/50 disabled:border-transparent'

/** ₹1.2Cr, ₹4.5L, ₹45k -- for the small labels on the chart. */
export function compactINR(n: number): string {
  const a = Math.abs(n)
  const s = n < 0 ? '−' : ''
  if (a >= 1_00_00_000) return `${s}₹${(a / 1_00_00_000).toFixed(1)}Cr`
  if (a >= 1_00_000) return `${s}₹${(a / 1_00_000).toFixed(1)}L`
  if (a >= 1000) return `${s}₹${Math.round(a / 1000)}k`
  return `${s}₹${Math.round(a)}`
}

/** The one line under Booked and Invoiced: why they differ, and the next step. */
export function bookedVsInvoiced(booked: number, invoiced: number, gst: number, fmt: (n: number) => string): string | null {
  const net = invoiced - gst
  if (booked <= 0 && invoiced <= 0) return null
  if (booked > net + 1) return `${fmt(booked - net)} of the work booked in this period has no invoice yet.`
  if (net > booked + 1) return `More was invoiced than booked: invoices this period include work booked earlier.`
  return 'Everything booked in this period has been invoiced.'
}

/**
 * Money → Overview (owner, 21 Dec): one page for the period -- what was
 * booked, invoiced (sales, and turnover without GST), received and spent,
 * what is left; what clients owe today by how late it is; and the financial
 * year month by month. The other money tabs stay where invoices and payments
 * are changed.
 */
function Overview() {
  const period = usePeriod()
  const [filter, setFilter] = useState<MoneyFilterValue>(NO_MONEY_FILTER)
  const [filterOpen, setFilterOpen] = useState(false)
  const query = moneyFilterQuery(filter)
  const on = moneyFilterCount(filter)
  const q = useMoneyOverview(period.from, period.to, query)
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Money"
        actions={
          <>
            <PeriodSwitch p={period} />
            <Button size="sm" variant={on ? 'default' : 'outline'} onClick={() => setFilterOpen((v) => !v)} aria-expanded={filterOpen}>
              <Filter /> Filter{on ? ` · ${on}` : ''}
            </Button>
            <MoneyDownload data={q.isPlaceholderData ? undefined : q.data} label={period.label} query={query} filter={moneyFilterWords(filter)} />
          </>
        }
      />
      {filterOpen && <MoneyFilterBar value={filter} onChange={setFilter} />}
      {q.isLoading ? (
        <>
          <SkeletonTiles count={4} />
          <SkeletonList rows={3} columns={3} />
        </>
      ) : q.isError || !q.data ? (
        <ErrorState onRetry={() => void q.refetch()} />
      ) : (
        <Body data={q.data} label={period.label} query={query} onMonth={(from, to) => period.set('custom', { from, to })} />
      )}
    </div>
  )
}

function Body({ data, label, query, onMonth }: { data: MoneyOverview; label: string; query: string; onMonth: (from: string, to: string) => void }) {
  const inr = useINR()
  const [list, setList] = useState<MoneyListKind | null>(null)
  // Read apart: the figures show at once, the comparison and cards follow.
  const insights = useMoneyInsights(data.from, data.to, query).data
  const prev = insights?.previous
  const gap = bookedVsInvoiced(data.booked.amount, data.invoiced.amount, data.invoiced.gst, screenINR)
  const margin = data.received.amount > 0 ? Math.round((data.profit / data.received.amount) * 100) : null
  return (
    <>
      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold text-muted-foreground">Money in · {label}</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Tile icon={HandCoins} tone="violet" title="Booked" onOpen={data.booked.count > 0 ? () => setList('booked') : undefined} value={inr(data.booked.amount)} line={`${data.booked.count} ${data.booked.count === 1 ? 'project' : 'projects'} signed`} change={<Change now={data.booked.amount} before={prev?.booked} range={prev} />} />
          <Tile
            icon={FileText}
            tone="blue"
            title="Invoiced (sales)"
            onOpen={data.invoiced.count > 0 ? () => setList('invoiced') : undefined}
            value={inr(data.invoiced.amount)}
            line={`${inr(data.invoiced.turnover)} turnover without GST · ${inr(data.invoiced.gst)} GST`}
            change={<Change now={data.invoiced.amount} before={prev?.invoiced} range={prev} />}
          />
          <Tile icon={IndianRupee} tone="green" title="Received" onOpen={data.received.count > 0 ? () => setList('received') : undefined} value={inr(data.received.amount)} line={`${data.received.count} ${data.received.count === 1 ? 'payment' : 'payments'}, only money actually paid`} change={<Change now={data.received.amount} before={prev?.received} range={prev} />} />
          <Tile icon={Wallet} tone="amber" title="To collect (today)" value={inr(data.to_collect.total)} line={data.filtered ? 'What clients still owe, on these projects' : 'What clients still owe, on every project'} to="/billing/payments" />
        </div>
        {gap && (
          <p className="text-sm text-muted-foreground">
            {gap}{' '}
            {data.booked.amount > data.invoiced.amount - data.invoiced.gst + 1 && (
              <Link to="/billing/invoices" className="font-medium text-primary hover:underline">
                Make an invoice
              </Link>
            )}
          </p>
        )}
      </section>

      {data.filtered ? (
        <p className="text-sm text-muted-foreground">Money out and profit are for the whole studio. Clear the filter to see them.</p>
      ) : (
      <section className="grid gap-3 lg:grid-cols-2">
        <Card>
          <CardContent className="flex flex-col gap-2 p-4">
            <div className="flex items-center gap-2">
              <ArrowDownRight className="size-4 text-tone-rose" aria-hidden />
              <p className="text-sm font-semibold">Money out · {inr(data.spent.total)}</p>
            </div>
            <Change now={data.spent.total} before={prev?.spent} range={prev} goodUp={false} />
            <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
              <Part label="Crew and payouts" value={inr(data.spent.crew)} />
              <Part label="Expenses" value={inr(data.spent.expenses)} />
              <Part label="Salaries" value={inr(data.spent.salaries)} />
              <Part label="Fixed overheads" value={inr(data.spent.overheads)} />
            </ul>
          </CardContent>
        </Card>
        <Card className={cn(data.profit >= 0 ? 'border-tone-green/40' : 'border-destructive/40')}>
          <CardContent className="flex flex-col gap-1 p-4">
            <div className="flex items-center gap-2">
              <ArrowUpRight className={cn('size-4', data.profit >= 0 ? 'text-tone-green' : 'text-destructive')} aria-hidden />
              <p className="text-sm font-semibold">{data.profit >= 0 ? 'Left over (profit)' : 'Spent more than came in'}</p>
            </div>
            <p className={cn('text-2xl font-semibold tabular-nums', data.profit < 0 && 'text-destructive')}>
              {data.profit < 0 ? '−' : ''}
              {inr(Math.abs(data.profit))}
            </p>
            <p className="text-sm text-muted-foreground">
              {margin === null
                ? 'Nothing was received in this period.'
                : `${inr(data.received.amount)} came in and ${inr(data.spent.total)} went out${data.profit >= 0 ? `: ${margin}% of what came in is left.` : '.'}`}{' '}
              <Link to="/financials" className="font-medium text-primary hover:underline">
                Profit &amp; Loss
              </Link>
            </p>
          </CardContent>
        </Card>
      </section>
      )}

      <Ages data={data} query={query} />
      <Months data={data} onMonth={onMonth} />
      {insights && <MoneyInsightCards insights={insights} overview={data} />}
      {list && <MoneyListDialog kind={list} from={data.from} to={data.to} label={label} query={query} onClose={() => setList(null)} />}
    </>
  )
}

function Tile({
  icon,
  tone,
  title,
  value,
  line,
  change,
  to,
  onOpen,
}: {
  icon: typeof Wallet
  tone: 'violet' | 'blue' | 'green' | 'amber'
  title: string
  value: string
  line: string
  change?: ReactNode
  to?: '/billing/payments'
  /** Opens the list the figure is made of. */
  onOpen?: (() => void) | undefined
}) {
  const body = (
    <CardContent className="flex items-start gap-3 p-4">
      <IconTile icon={icon} tone={tone} size="sm" />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-muted-foreground">{title}</p>
        <p className="text-xl font-semibold tabular-nums">{value}</p>
        <p className="text-xs text-muted-foreground">{line}</p>
        {change}
      </div>
      {(to || onOpen) && <ChevronRight className="size-4 shrink-0 self-center text-muted-foreground" aria-hidden />}
    </CardContent>
  )
  return to ? (
    <Link to={to} className="rounded-lg focus-visible:outline-2">
      <Card className="h-full transition-colors hover:border-primary/40">{body}</Card>
    </Link>
  ) : onOpen ? (
    <button type="button" onClick={onOpen} className="rounded-lg text-left focus-visible:outline-2">
      <Card className="h-full transition-colors hover:border-primary/40">{body}</Card>
    </button>
  ) : (
    <Card className="h-full">{body}</Card>
  )
}

function Part({ label, value }: { label: string; value: string }) {
  return (
    <li className="flex justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums">{value}</span>
    </li>
  )
}

/** What clients owe today, by how late it is -- one bar, then each group. */
function Ages({ data, query }: { data: MoneyOverview; query: string }) {
  const inr = useINR()
  const [open, setOpen] = useState<{ group: MoneyOwedGroup; title: string } | null>(null)
  const t = data.to_collect
  const invoiced = t.ages.reduce((a, x) => a + x.amount, 0)
  const late = t.ages.filter((a) => a.age !== 'not_due').reduce((a, x) => a + x.amount, 0)
  return (
    <Card>
      <CardContent className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-sm font-semibold">What clients owe · {inr(t.total)}</p>
          <Link to="/billing/payments" className="text-sm font-medium text-primary hover:underline">
            All payments due →
          </Link>
        </div>
        <p className="text-sm text-muted-foreground">
          {t.total <= 0
            ? 'Nobody owes you anything right now.'
            : `${inr(late)} is past its due date${t.not_invoiced > 0 ? `, and ${inr(t.not_invoiced)} is for work with no invoice yet` : ''}.`}
        </p>
        {invoiced > 0 && (
          <div className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-muted" role="img" aria-label="Open invoices by how late they are">
            {t.ages
              .filter((a) => a.amount > 0)
              .map((a) => (
                <span key={a.age} className={cn('h-full first:rounded-l-full last:rounded-r-full', AGE_TONE[a.age])} style={{ width: `${(a.amount / invoiced) * 100}%` }} />
              ))}
          </div>
        )}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {t.ages.map((a) => (
            <button
              key={a.age}
              type="button"
              disabled={a.count === 0}
              onClick={() => setOpen({ group: a.age, title: AGE_WORDS[a.age] })}
              className={AGE_BUTTON}
            >
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className={cn('size-2 rounded-full', AGE_TONE[a.age])} aria-hidden />
                {AGE_WORDS[a.age]}
              </span>
              <span className="text-base font-semibold tabular-nums">{inr(a.amount)}</span>
              <span className="text-xs text-muted-foreground">
                {a.count} {a.count === 1 ? 'invoice' : 'invoices'}
              </span>
            </button>
          ))}
          <button
            type="button"
            disabled={t.not_invoiced <= 0}
            onClick={() => setOpen({ group: 'no_invoice', title: 'Work with no invoice yet' })}
            className={AGE_BUTTON}
          >
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="size-2 rounded-full bg-muted-foreground/50" aria-hidden />
              No invoice yet
            </span>
            <span className="text-base font-semibold tabular-nums">{inr(t.not_invoiced)}</span>
            <span className="text-xs text-muted-foreground">on projects</span>
          </button>
        </div>
        {open && <MoneyOwedDialog group={open.group} title={open.title} query={query} onClose={() => setOpen(null)} />}
      </CardContent>
    </Card>
  )
}

/** The financial year month by month: invoiced, received, spent. Tap a month to read just it. */
function Months({ data, onMonth }: { data: MoneyOverview; onMonth: (from: string, to: string) => void }) {
  const inr = useINR()
  const [hover, setHover] = useState<string | null>(null)
  const spent = !data.filtered
  const max = Math.max(1, ...data.months.map((m) => Math.max(m.invoiced, m.received, spent ? m.spent : 0)))
  const sum = data.months.reduce((a, m) => ({ i: a.i + m.invoiced, r: a.r + m.received, s: a.s + m.spent }), { i: 0, r: 0, s: 0 })
  const shown = data.months.find((m) => m.month === hover) ?? null
  const word = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })
  return (
    <Card>
      <CardContent className="grid gap-4 p-4 lg:grid-cols-[1fr_14rem]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold">{spent ? 'Sales, receipts and spending' : 'Sales and receipts'} · {data.fy_label}</p>
            <p className="flex items-center gap-3 text-xs text-muted-foreground">
              <Key className="bg-tone-blue" label="Invoiced" />
              <Key className="bg-tone-green" label="Received" />
              {spent && <Key className="bg-tone-rose/70" label="Spent" />}
            </p>
          </div>
          <p className="mt-1 h-5 text-xs text-muted-foreground" aria-live="polite">
            {shown ? `${word(shown.month)}: invoiced ${inr(shown.invoiced)} · received ${inr(shown.received)}${spent ? ` · spent ${inr(shown.spent)}` : ''}` : 'Point at a month to read it; tap it to see just that month.'}
          </p>
          <div className="mt-2 flex h-48 items-end gap-1 sm:gap-2" role="img" aria-label="Invoiced, received and spent by month">
            {data.months.map((m) => {
              const end = new Date(Date.UTC(Number(m.month.slice(0, 4)), Number(m.month.slice(5, 7)), 0)).toISOString().slice(0, 10)
              return (
                <button
                  key={m.month}
                  type="button"
                  onMouseEnter={() => setHover(m.month)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(m.month)}
                  onClick={() => onMonth(`${m.month}-01`, end)}
                  aria-label={`${word(m.month)}: invoiced ${inr(m.invoiced)}, received ${inr(m.received)}${spent ? `, spent ${inr(m.spent)}` : ''}`}
                  className={cn('flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1 rounded-md px-0.5 hover:bg-muted/60', hover === m.month && 'bg-muted/60')}
                >
                  <span className="flex h-full w-full items-end justify-center gap-px">
                    <span className="w-1/3 max-w-3 rounded-t-sm bg-tone-blue" style={{ height: `${(m.invoiced / max) * 100}%` }} />
                    <span className="w-1/3 max-w-3 rounded-t-sm bg-tone-green" style={{ height: `${(m.received / max) * 100}%` }} />
                    {spent && <span className="w-1/3 max-w-3 rounded-t-sm bg-tone-rose/70" style={{ height: `${(m.spent / max) * 100}%` }} />}
                  </span>
                  <span className="text-[10px] text-muted-foreground">
                    {new Date(`${m.month}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short' })}
                  </span>
                </button>
              )
            })}
          </div>
          <p className="mt-1 text-[10px] text-muted-foreground">Invoiced includes GST.</p>
        </div>
        <div className="flex flex-col justify-center gap-3 border-t border-border pt-3 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-4">
          <YearLine label="Total sales (invoiced)" value={inr(sum.i)} className="text-tone-blue" />
          <YearLine label="Total received" value={inr(sum.r)} className="text-tone-green" />
          {spent && <YearLine label="Total spent" value={inr(sum.s)} className="text-tone-rose" />}
        </div>
      </CardContent>
    </Card>
  )
}

function Key({ className, label }: { className: string; label: string }) {
  return (
    <span className="flex items-center gap-1">
      <span className={cn('size-2.5 rounded-sm', className)} /> {label}
    </span>
  )
}

function YearLine({ label, value, className }: { label: string; value: string; className: string }) {
  return (
    <div className="text-right">
      <p className={cn('text-xs font-medium', className)}>{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
    </div>
  )
}
