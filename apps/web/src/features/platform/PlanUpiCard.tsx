import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { QrCode } from 'lucide-react'
import { toast } from 'sonner'
import { planUpiSettings, type PlanUpiSettings } from '@ipc/contracts'
import { callApi } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { Card, CardContent } from '@/shared/ui/card'
import { Input } from '@/shared/ui/input'
import { Switch } from '@/shared/ui/switch'
import { cn } from '@/shared/ui/cn'

/**
 * Diamond plans, turn by turn (0350, owner 28 Dec): one studio pays through
 * Razorpay, the next on this UPI ID's QR. The app draws the QR with the exact
 * amount in it; the member adds a screenshot and their plan starts, and each
 * one waits on Platform -> Payments to be checked against PhonePe.
 */
const KEY = ['platform', 'plan-upi']

export function PlanUpiCard() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: KEY, queryFn: () => callApi('/platform/plans/upi', { responseSchema: planUpiSettings }) })
  const [upi, setUpi] = useState('')
  const [name, setName] = useState('')
  const s = q.data
  useEffect(() => {
    if (s) {
      setUpi(s.upi_id ?? '')
      setName(s.upi_name ?? '')
    }
  }, [s])

  const save = useMutation({
    mutationFn: (on: boolean) => callApi('/platform/plans/upi', { method: 'PUT', body: { on, upi_id: upi.trim(), upi_name: name.trim() }, responseSchema: planUpiSettings }),
    onSuccess: (d: PlanUpiSettings) => {
      qc.setQueryData(KEY, d)
      toast.success(d.on ? 'On. Every second Diamond studio now pays on your QR.' : 'Saved. Every Diamond studio pays through Razorpay.')
    },
    onError: (e: Error) => toast.error(e.message),
  })
  if (!s) return null

  const filled = upi.trim().includes('@') && name.trim().length > 0
  const changed = upi.trim() !== (s.upi_id ?? '') || name.trim() !== (s.upi_name ?? '')
  const box = (v: string) => cn('h-10', v.trim() ? 'border-success/60' : 'border-tone-amber/60 bg-tone-amber-soft/40')

  return (
    <Card>
      <CardContent className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <QrCode className="size-5 text-tone-violet" aria-hidden />
            <h2 className="font-semibold">Diamond plans on your UPI QR</h2>
          </div>
          <Switch
            checked={s.on}
            disabled={save.isPending || (!s.on && !filled)}
            onChange={(on) => save.mutate(on)}
            label={s.on ? 'One by Razorpay, the next on your QR' : 'Off: all by Razorpay'}
          />
        </div>
        <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <Input aria-label="Your UPI ID" placeholder="Your UPI ID, like name@ybl" value={upi} onChange={(e) => setUpi(e.target.value)} className={box(upi)} />
          <Input aria-label="Name on the UPI ID" placeholder="Name shown when they pay" value={name} onChange={(e) => setName(e.target.value)} className={box(name)} />
          <Button type="button" disabled={!changed || !filled || save.isPending} onClick={() => save.mutate(s.on)}>
            Save
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
