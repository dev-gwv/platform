import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, QrCode } from 'lucide-react'
import { toast } from 'sonner'
import { upiPayment, z, type UpiPayment } from '@ipc/contracts'
import { callApi } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { Card, CardContent } from '@/shared/ui/card'
import { StatusBadge } from '@/shared/ui/status-badge'
import { useConfirm } from '@/shared/ui/confirm'
import { useFileBlobUrl } from '@/shared/hooks/use-file-blob-url'
import { exactRupees } from '@/features/billing/upi-pay'
import { upiWaiting } from './upi-rows'

/**
 * Plans paid on the QR (0350). The plan has already started; this is where
 * the owner looks at PhonePe and says the money came -- or did not, which
 * takes the plan back and sends that studio to Razorpay from then on.
 */
const KEY = ['platform', 'payments', 'upi']
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

export function UpiPaymentsCard() {
  const q = useQuery({ queryKey: KEY, queryFn: () => callApi('/platform/payments/upi', { responseSchema: upiPayment.array() }), staleTime: 30_000 })
  const rows = q.data
  if (!rows) return null
  const waiting = upiWaiting(rows)

  return (
    <Card>
      <CardContent className="p-3">
        <p className="px-1 pb-2 text-sm font-semibold">
          Paid on your QR <span className="font-normal text-muted-foreground">{waiting === 0 ? rows.length : `${waiting} to check`}</span>
        </p>
        {rows.length === 0 ? (
          <p className="flex items-center gap-2 px-1 text-sm text-muted-foreground">
            <CheckCircle2 className="size-4 text-success" aria-hidden /> Nobody has paid on the QR yet.
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {rows.map((r) => (
              <Row key={r.order_id} r={r} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

function Row({ r }: { r: UpiPayment }) {
  const qc = useQueryClient()
  const confirm = useConfirm()
  const [open, setOpen] = useState(false)
  const shot = useFileBlobUrl(r.has_proof ? r.order_id : null, open, `/platform/payments/${r.order_id}/upi-file`)
  const check = useMutation({
    mutationFn: (received: boolean) => callApi(`/platform/payments/${r.order_id}/upi-check`, { method: 'POST', body: { received }, responseSchema: z.any() }),
    onSuccess: (_, received) => {
      toast.success(received ? 'Marked as received.' : `${r.company_name ?? 'The studio'} is back on what it had before.`)
      void qc.invalidateQueries({ queryKey: ['platform'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  async function notReceived() {
    const yes = await confirm({
      title: `No money from ${r.company_name ?? 'this studio'}?`,
      description: `Their ${r.plan_name ?? 'plan'} is taken back to what they had before, and they pay through Razorpay from now on.`,
      confirmLabel: 'Take the plan back',
      destructive: true,
    })
    if (yes) check.mutate(false)
  }

  const todo = !r.check_result
  return (
    <li className={`flex flex-col gap-2 rounded-md border px-3 py-2 ${todo ? 'border-tone-amber/60 bg-tone-amber-soft/30' : 'border-border bg-card'}`}>
      <div className="flex flex-wrap items-center gap-3">
        <QrCode className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-[12rem] flex-1">
          <p className="text-sm font-medium">
            {r.company_name ?? 'A studio'} · {r.plan_name ?? 'plan'} · {exactRupees(r.amount)}
          </p>
          <p className="text-xs text-muted-foreground">
            Said paid {when(r.claimed_at)}
            {r.held ? ' · plan not started: the price changed since' : ''}
          </p>
        </div>
        {r.check_result === 'received' && <StatusBadge tone="success">Money received</StatusBadge>}
        {r.check_result === 'not_received' && <StatusBadge tone="danger">Not received · plan taken back</StatusBadge>}
        {r.has_proof && (
          <Button size="sm" variant="outline" onClick={() => setOpen((o) => !o)}>
            {open ? 'Hide screenshot' : 'See screenshot'}
          </Button>
        )}
        {todo && (
          <>
            <Button size="sm" disabled={check.isPending} onClick={() => check.mutate(true)}>
              Money received
            </Button>
            <Button size="sm" variant="outline" className="hover:border-destructive hover:text-destructive" disabled={check.isPending} onClick={() => void notReceived()}>
              Not received
            </Button>
          </>
        )}
      </div>
      {open && (shot.url ? <img src={shot.url} alt="The payment screenshot" className="max-h-[32rem] w-auto self-start rounded-lg border border-border" /> : <p className="text-xs text-muted-foreground">{shot.error ?? 'Loading the screenshot…'}</p>)}
    </li>
  )
}
