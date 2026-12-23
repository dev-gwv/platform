import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { moneyList, type MoneyListKind, type MoneyListRow } from '@ipc/contracts'
import { Dialog, DialogContent } from '@/shared/ui/dialog'
import { SkeletonList } from '@/shared/ui/skeleton'
import { ErrorState } from '@/shared/ui/states'
import { callApi } from '@/shared/api/client'
import { useINR } from '@/shared/money/MoneyMask'
import { shortDate } from './status'

export const MONEY_LIST_WORDS: Record<MoneyListKind, { title: string; one: string; many: string }> = {
  booked: { title: 'Booked', one: 'project', many: 'projects' },
  invoiced: { title: 'Invoiced (sales)', one: 'invoice', many: 'invoices' },
  received: { title: 'Received', one: 'payment', many: 'payments' },
}

/** The small line under a name: "INV-0042 · Sharma Wedding · 12 Dec". */
export function moneyListLine(kind: MoneyListKind, r: Pick<MoneyListRow, 'invoice_number' | 'project_name' | 'date'>): string {
  return [kind === 'booked' ? null : r.invoice_number, r.project_name, shortDate(r.date)].filter(Boolean).join(' · ')
}

/** What Booked, Invoiced or Received on Money → Overview is made of; a line opens its project or invoice. */
export function MoneyListDialog({ kind, from, to, label, query, onClose }: { kind: MoneyListKind; from: string; to: string; label: string; query: string; onClose: () => void }) {
  const inr = useINR()
  const words = MONEY_LIST_WORDS[kind]
  const q = useQuery({
    queryKey: ['billing', 'money-overview', 'list', kind, from, to, query],
    queryFn: () => callApi(`/billing/money-overview/list?kind=${kind}&from=${from}&to=${to}${query}`, { responseSchema: moneyList }),
  })
  const d = q.data
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`${words.title} · ${label}`} className="max-w-2xl">
        {q.isLoading ? (
          <SkeletonList rows={4} columns={2} />
        ) : q.isError || !d ? (
          <ErrorState onRetry={() => void q.refetch()} />
        ) : d.rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing in this period.</p>
        ) : (
          <>
            <p className="text-sm font-medium">
              {inr(d.amount)} · {d.count} {d.count === 1 ? words.one : words.many}
              {d.count > d.rows.length && <span className="font-normal text-muted-foreground"> · the newest {d.rows.length} are here, Excel has the rest</span>}
            </p>
            <ul className="flex max-h-[60vh] flex-col divide-y divide-border overflow-y-auto">
              {d.rows.map((r) => (
                <Line key={r.id} kind={kind} r={r} amount={inr(r.amount)} />
              ))}
            </ul>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Line({ kind, r, amount }: { kind: MoneyListKind; r: MoneyListRow; amount: string }) {
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{r.client_name ?? 'No client'}</span>
        <span className="block truncate text-xs text-muted-foreground">{moneyListLine(kind, r)}</span>
      </span>
      <span className="text-sm font-semibold tabular-nums">{amount}</span>
    </>
  )
  const cls = 'flex items-center gap-3 px-1 py-3'
  const link = `${cls} rounded-md hover:bg-muted/50`
  return (
    <li>
      {kind === 'invoiced' ? (
        <Link to="/billing/invoices/$id" params={{ id: r.id }} className={link}>
          {body}
        </Link>
      ) : r.project_id ? (
        <Link to="/projects/$id" params={{ id: r.project_id }} search={(kind === 'received' ? { tab: 'billing' } : {}) as never} className={link}>
          {body}
        </Link>
      ) : (
        <div className={cls}>{body}</div>
      )}
    </li>
  )
}
