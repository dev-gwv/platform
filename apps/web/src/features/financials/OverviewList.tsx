import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { FileText, FolderOpen, IndianRupee, MessageCircle } from 'lucide-react'
import {
  moneyOverviewList,
  type MoneyOverviewAge,
  type MoneyOverviewFilters,
  type MoneyOverviewListKind,
  type MoneyOverviewListRow,
} from '@ipc/contracts'
import { callApi } from '@/shared/api/client'
import { useAuth } from '@/shared/auth/AuthProvider'
import { useINR } from '@/shared/money/MoneyMask'
import { Button } from '@/shared/ui/button'
import { IconTile } from '@/shared/ui/icon-tile'
import { Sheet, SheetContent } from '@/shared/ui/sheet'
import { SkeletonList } from '@/shared/ui/skeleton'
import { ErrorState } from '@/shared/ui/states'
import { cn } from '@/shared/ui/cn'
import { whatsappInvoice, whatsappProjectDue } from '@/features/billing/share'
import { filterQuery } from './overview-filters'

/** Which figure was tapped: the list it opens. */
export interface OverviewListTarget {
  kind: MoneyOverviewListKind
  /** Owed only: one late group, or `none` for work with no invoice yet. */
  age?: MoneyOverviewAge | 'none'
  title: string
}

const PAGE: Record<
  MoneyOverviewListKind,
  { to: '/projects' | '/billing/invoices' | '/billing/payments'; label: string }
> = {
  booked: { to: '/projects', label: 'Open Projects' },
  invoiced: { to: '/billing/invoices', label: 'Open Invoices' },
  received: { to: '/billing/payments', label: 'Open Payments received' },
  owed: { to: '/billing/payments', label: 'Open Payments received' },
}

/** "20 days late", "Not due yet", "No invoice yet" -- the plain words for a line that is owed. */
export function owedWords(r: Pick<MoneyOverviewListRow, 'kind' | 'late_days'>): string {
  if (r.kind === 'project') return 'No invoice yet'
  if (!r.late_days) return 'Not due yet'
  return `${r.late_days} ${r.late_days === 1 ? 'day' : 'days'} late`
}

const day = (iso: string | null) =>
  iso
    ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : null

function useOverviewList(
  t: OverviewListTarget | null,
  from: string,
  to: string,
  f: MoneyOverviewFilters,
) {
  const { session } = useAuth()
  const age = t?.age ? `&age=${t.age}` : ''
  return useQuery({
    queryKey: ['billing', 'money-overview', 'list', t?.kind, t?.age ?? '', from, to, f],
    queryFn: () =>
      callApi(
        `/billing/money-overview/list?kind=${t!.kind}${age}&from=${from}&to=${to}${filterQuery(f)}`,
        { responseSchema: moneyOverviewList },
      ),
    enabled: !!session && !!t,
    staleTime: 15_000,
  })
}

/**
 * What a figure on Money → Overview is made of (owner, 21 Dec, phase 2): tap
 * it and the projects, invoices or payments behind it slide in, with the
 * same period and filters. Anything still owed carries a WhatsApp reminder.
 */
export function OverviewListSheet({
  target,
  onClose,
  from,
  to,
  filters,
}: {
  target: OverviewListTarget | null
  onClose: () => void
  from: string
  to: string
  filters: MoneyOverviewFilters
}) {
  const inr = useINR()
  const q = useOverviewList(target, from, to, filters)
  const page = target ? PAGE[target.kind] : null
  return (
    <Sheet open={!!target} onOpenChange={(o) => !o && onClose()}>
      {target && page && (
        <SheetContent title={target.title}>
          <div className="border-b border-border px-5 py-4 pr-12">
            <p className="text-base font-semibold">{target.title}</p>
            <p className="text-sm text-muted-foreground">
              {q.data
                ? `${inr(q.data.amount)} · ${q.data.count} ${q.data.count === 1 ? 'line' : 'lines'}`
                : ' '}
            </p>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
            {q.isLoading ? (
              <SkeletonList rows={5} columns={2} />
            ) : q.isError || !q.data ? (
              <ErrorState onRetry={() => void q.refetch()} />
            ) : q.data.rows.length === 0 ? (
              <p className="px-2 py-8 text-center text-sm text-muted-foreground">
                Nothing here for this period.
              </p>
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {q.data.rows.map((r) => (
                  <Line key={`${r.kind}:${r.id}`} row={r} owed={target.kind === 'owed'} />
                ))}
              </ul>
            )}
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-border px-5 py-3 text-sm">
            <span className="text-muted-foreground">
              {q.data && q.data.count > q.data.rows.length
                ? `Showing ${q.data.rows.length} of ${q.data.count}.`
                : ''}
            </span>
            <Link to={page.to} className="font-medium text-primary hover:underline">
              {page.label} →
            </Link>
          </div>
        </SheetContent>
      )}
    </Sheet>
  )
}

function Line({ row: r, owed }: { row: MoneyOverviewListRow; owed: boolean }) {
  const inr = useINR()
  const icon = r.kind === 'invoice' ? FileText : r.kind === 'payment' ? IndianRupee : FolderOpen
  const tone = r.kind === 'invoice' ? 'blue' : r.kind === 'payment' ? 'green' : 'violet'
  const sub = [
    r.client_name,
    r.kind !== 'project' ? r.project_name : null,
    owed ? null : day(r.date),
  ]
    .filter(Boolean)
    .join(' · ')
  const late = owed && r.kind === 'invoice' && (r.late_days ?? 0) > 0
  const title =
    r.kind === 'invoice' ? (
      <Link to="/billing/invoices/$id" params={{ id: r.id }} className="hover:underline">
        {r.title}
      </Link>
    ) : r.project_id ? (
      <Link to="/projects/$id" params={{ id: r.project_id }} className="hover:underline">
        {r.title}
      </Link>
    ) : (
      r.title
    )
  const remind = () => {
    if (r.kind === 'invoice') {
      void whatsappInvoice(
        {
          id: r.id,
          invoice_number: r.invoice_number ?? r.title,
          total: r.invoice_total ?? r.amount,
          balance_due: r.amount,
          due_date: r.date,
          client_name: r.client_name,
          client_phone: r.client_phone,
          client_email: r.client_email,
          project_name: r.project_name,
        },
        true,
      )
    } else whatsappProjectDue(r)
  }
  return (
    <li className="flex items-center gap-3 px-2 py-3">
      <IconTile icon={icon} tone={tone} size="sm" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{title}</p>
        <p className="truncate text-xs text-muted-foreground">{sub || ' '}</p>
        {owed && (
          <p
            className={cn(
              'text-xs',
              late ? 'font-medium text-tone-amber' : 'text-muted-foreground',
            )}
          >
            {owedWords(r)}
            {r.kind === 'invoice' && r.date ? ` · due ${day(r.date)}` : ''}
          </p>
        )}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <span className="text-sm font-semibold tabular-nums">{inr(r.amount)}</span>
        {owed && (
          <Button
            size="sm"
            variant="outline"
            onClick={remind}
            disabled={!r.client_phone}
            title={
              r.client_phone
                ? 'Send a reminder on WhatsApp'
                : "Add the client's phone number to remind them"
            }
            className="h-7 border-emerald-600/40 px-2 text-xs text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/30"
          >
            <MessageCircle /> Remind
          </Button>
        )}
      </div>
    </li>
  )
}
