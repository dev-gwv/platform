import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { CheckCircle2, Copy, CreditCard, ImagePlus, Loader2, Smartphone, X } from 'lucide-react'
import { toast } from 'sonner'
import { upiPaidResponse, type CreateOrderResponse, type Plan } from '@ipc/contracts'
import { callApi, uploadFile } from '@/shared/api/client'
import { useAuth } from '@/shared/auth/AuthProvider'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent } from '@/shared/ui/dialog'
import { cn } from '@/shared/ui/cn'
import { shrinkPhoto } from '@/features/designer/shrink'
import { UpiQr, upiLink } from './UpiQr'
import { exactRupees, upiPlanNote, upiStepWords } from './upi-pay'

/**
 * A plan paid on the platform's own UPI QR (0350, 0351). The QR carries the exact amount,
 * GST in; the member pays, adds the payment screenshot (required) and presses
 * I've paid, and the plan starts at once. The platform owner checks the money
 * afterwards on Platform -> Payments.
 */
export function UpiPayDialog({
  qr,
  onClose,
  onRazorpay,
}: {
  qr: { plan: Plan; order: CreateOrderResponse } | null
  onClose: () => void
  /** UPI did not work for them: the same plan through Razorpay (card, net banking, UPI). */
  onRazorpay: (plan: Plan) => void
}) {
  return (
    <Dialog open={!!qr} onOpenChange={(v) => !v && onClose()}>
      {/* Keyed so each order starts with no screenshot. */}
      {qr && <Body key={qr.order.order_id} plan={qr.plan} order={qr.order} onClose={onClose} onRazorpay={onRazorpay} />}
    </Dialog>
  )
}

function Body({ plan, order, onClose, onRazorpay }: { plan: Plan; order: CreateOrderResponse; onClose: () => void; onRazorpay: (plan: Plan) => void }) {
  const qc = useQueryClient()
  const { session, refresh } = useAuth()
  const studio = session?.studios.find((s) => s.company_id === session.company_id)?.company_name ?? 'Studio'
  const [shot, setShot] = useState<{ id: string; name: string } | null>(null)
  const [uploading, setUploading] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const upi = order.upi_id ?? ''
  const link = upiLink({ upi, name: order.upi_name ?? 'Studio AutoPilot', amount: order.amount, note: upiPlanNote(plan.name, studio) })
  const amount = exactRupees(order.amount)

  async function addShot(file: File | undefined) {
    if (!file || uploading) return
    if (!/^image\/(png|jpe?g|webp)$/.test(file.type)) {
      toast.error('Add a picture (a screenshot, JPG or PNG).')
      return
    }
    setUploading(true)
    try {
      const small = await shrinkPhoto(file)
      const stored = await uploadFile(small.file)
      setShot({ id: stored.id, name: file.name || 'Screenshot' })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'We could not add that screenshot.')
    } finally {
      setUploading(false)
      if (input.current) input.current.value = ''
    }
  }

  const paid = useMutation({
    mutationFn: () => callApi('/subscription/upi-paid', { method: 'POST', body: { order_id: order.order_id, file_id: shot?.id }, responseSchema: upiPaidResponse }),
    onSuccess: async (r) => {
      if (r.held || !r.expires_at) {
        toast.success('We have your payment. The price of this plan changed since, so our team will start it within a day.')
      } else {
        const until = new Date(r.expires_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' })
        toast.success(`Thank you. ${plan.name} runs until ${until}.`)
      }
      onClose()
      await refresh()
      await qc.invalidateQueries({ queryKey: ['subscription'] })
    },
    onError: (e: Error) => toast.error(e.message || 'We could not take that. Please try again.'),
  })

  return (
    <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-md" aria-describedby={undefined}>
      <div className="flex flex-col gap-4">
        <div>
          <DialogPrimitive.Title className="text-lg font-bold">Pay {amount} by UPI</DialogPrimitive.Title>
          <p className="text-sm text-muted-foreground">{plan.name} · GST included</p>
        </div>

        <div className="flex flex-col items-center gap-2 rounded-xl border border-border bg-white p-4">
          <UpiQr value={link} size={208} />
          <p className="text-center text-sm text-muted-foreground">Scan with PhonePe, Google Pay or any UPI app. The amount is already filled in.</p>
          <a
            href={link}
            className="inline-flex h-10 items-center gap-2 rounded-md border border-border bg-card px-4 text-sm font-medium hover:bg-muted sm:hidden"
          >
            <Smartphone className="size-4" aria-hidden /> Open my UPI app
          </a>
          <div className="flex flex-wrap items-center justify-center gap-2 text-sm">
            <span className="text-muted-foreground">UPI ID</span>
            <code className="rounded bg-muted px-2 py-0.5">{upi}</code>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void navigator.clipboard.writeText(upi).then(() => toast.success('UPI ID copied. Pay exactly ' + amount + '.'), () => undefined)}
            >
              <Copy /> Copy
            </Button>
          </div>
        </div>

        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => void addShot(e.target.files?.[0])} />
        {shot ? (
          <div className="flex items-center gap-2 rounded-lg border border-success/50 bg-success/10 px-3 py-2.5 text-sm text-success">
            <CheckCircle2 className="size-4 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{shot.name}</span>
            <button type="button" aria-label="Remove the screenshot" className="rounded-full p-0.5 hover:bg-success/15" onClick={() => setShot(null)}>
              <X className="size-4" aria-hidden />
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={uploading}
            onClick={() => input.current?.click()}
            className={cn(
              'flex items-center justify-center gap-2 rounded-lg border-2 border-dashed border-tone-amber/70 bg-tone-amber-soft/40 px-3 py-3 text-sm font-medium',
              'hover:bg-tone-amber-soft disabled:opacity-60',
            )}
          >
            {uploading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ImagePlus className="size-4" aria-hidden />}
            Add the payment screenshot
          </button>
        )}

        <div className="flex flex-col gap-1.5">
          <Button size="lg" disabled={!shot || uploading || paid.isPending} onClick={() => paid.mutate()}>
            {paid.isPending ? 'Starting your plan…' : "I've paid"}
          </Button>
          <p className="text-center text-xs text-muted-foreground">{upiStepWords(!!shot, uploading)}</p>
        </div>

        {/* The way out when UPI will not go through (a bank limit, a QR the app refuses). */}
        <Button type="button" variant="outline" disabled={paid.isPending} onClick={() => onRazorpay(plan)}>
          <CreditCard /> UPI not working? Pay by card or net banking
        </Button>
      </div>
    </DialogContent>
  )
}
