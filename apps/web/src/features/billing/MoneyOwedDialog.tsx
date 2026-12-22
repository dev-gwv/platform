import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { FileText, IndianRupee, MessageCircle } from 'lucide-react'
import { moneyOwedRow, z, type MoneyOwedGroup, type MoneyOwedRow } from '@ipc/contracts'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent } from '@/shared/ui/dialog'
import { SkeletonList } from '@/shared/ui/skeleton'
import { ErrorState } from '@/shared/ui/states'
import { callApi } from '@/shared/api/client'
import { useINR } from '@/shared/money/MoneyMask'
import { RecordPaymentDialog } from './RecordPaymentDialog'
import { whatsappInvoice } from './share'
import { shortDate } from './status'

/** "INV-0042 · Sharma Wedding · due 12 Dec, 10 days late" */
export function owedLine(r: Pick<MoneyOwedRow, 'kind' | 'invoice_number' | 'project_name' | 'due_date' | 'days_late'>): string {
  if (r.kind === 'project') return [r.project_name, 'no invoice for this part yet'].filter(Boolean).join(' · ')
  const late = r.days_late > 0 ? `${r.days_late} ${r.days_late === 1 ? 'day' : 'days'} late` : null
  const when = [r.due_date ? `due ${shortDate(r.due_date)}` : null, late].filter(Boolean).join(', ')
  return [r.invoice_number, r.project_name, when].filter(Boolean).join(' · ')
}

/**
 * Who is behind one group of Money → Overview's "What clients owe": each with
 * the amount, a WhatsApp reminder with the invoice link, and Mark received --
 * or, for work with no invoice, the project's Billing tab to make one.
 */
export function MoneyOwedDialog({ group, title, query, onClose }: { group: MoneyOwedGroup; title: string; query: string; onClose: () => void }) {
  const inr = useINR()
  const [paying, setPaying] = useState<MoneyOwedRow | null>(null)
  const q = useQuery({
    queryKey: ['billing', 'money-overview', 'owed', group, query],
    queryFn: () => callApi(`/billing/money-overview/owed?group=${group}${query}`, { responseSchema: z.object({ items: moneyOwedRow.array() }) }),
  })
  const rows = q.data?.items ?? []

  if (paying?.invoice_id) {
    return (
      <RecordPaymentDialog
        target={{ kind: 'invoice', invoiceId: paying.invoice_id, invoiceNumber: paying.invoice_number ?? '' }}
        suggested={paying.amount}
        dueOn={paying.due_date}
        onClose={() => setPaying(null)}
      />
    )
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={title} className="max-w-2xl">
        {q.isLoading ? (
          <SkeletonList rows={4} columns={2} />
        ) : q.isError ? (
          <ErrorState onRetry={() => void q.refetch()} />
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nobody is in this group.</p>
        ) : (
          <ul className="flex max-h-[60vh] flex-col divide-y divide-border overflow-y-auto">
            {rows.map((r) => (
              <li key={r.invoice_id ?? r.project_id} className="flex flex-wrap items-center gap-2 py-3">
                <div className="min-w-[12rem] flex-1">
                  <p className="text-sm font-medium">{r.client_name ?? 'No client'}</p>
                  <p className="text-xs text-muted-foreground">{owedLine(r)}</p>
                </div>
                <p className="text-sm font-semibold tabular-nums">{inr(r.amount)}</p>
                {r.kind === 'invoice' ? (
                  <div className="flex gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      title={r.client_phone ? 'Opens WhatsApp with the reminder and invoice link typed in' : 'No number saved: WhatsApp asks who to send it to'}
                      onClick={() =>
                        void whatsappInvoice(
                          {
                            id: r.invoice_id!,
                            invoice_number: r.invoice_number ?? '',
                            total: r.amount,
                            balance_due: r.amount,
                            due_date: r.due_date,
                            client_name: r.client_name,
                            client_phone: r.client_phone,
                            project_name: r.project_name,
                          },
                          true,
                        )
                      }
                    >
                      <MessageCircle /> Remind
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setPaying(r)}>
                      <IndianRupee /> Mark received
                    </Button>
                  </div>
                ) : (
                  <Button asChild size="sm" variant="outline">
                    <Link to="/projects/$id" params={{ id: r.project_id! }} search={{ tab: 'billing' } as never}>
                      <FileText /> Open billing
                    </Link>
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  )
}
