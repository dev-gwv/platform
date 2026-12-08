import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, CreditCard } from 'lucide-react'
import { toast } from 'sonner'
import { payOnlineStatus, type PayOnlineStatus } from '@ipc/contracts'
import { callApi } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { Card, CardContent } from '@/shared/ui/card'
import { StatusBadge } from '@/shared/ui/status-badge'
import { Switch } from '@/shared/ui/switch'

/**
 * Taking plan payments in the app (0320, owner 8 Dec). On, every plan card on
 * Plan & billing says Choose / Upgrade and opens Razorpay; off, they stay
 * "Talk to us on WhatsApp". The keys live in the server's .env; this card
 * only says whether they are there, test or live.
 */
const KEY = ['platform', 'pay-online']

export function PayOnlineCard() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: KEY, queryFn: () => callApi('/platform/plans/pay-online', { responseSchema: payOnlineStatus }) })
  const set = useMutation({
    mutationFn: (on: boolean) => callApi('/platform/plans/pay-online', { method: 'PUT', body: { on }, responseSchema: payOnlineStatus }),
    onSuccess: (d: PayOnlineStatus) => {
      qc.setQueryData(KEY, d)
      void qc.invalidateQueries({ queryKey: ['subscription'] })
      toast.success(d.on ? 'Studios can now pay for plans in the app.' : 'Plan buttons are back to Talk to us on WhatsApp.')
    },
    onError: (e: Error) => toast.error(e.message),
  })
  const s = q.data
  if (!s) return null

  return (
    <Card>
      <CardContent className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CreditCard className="size-5 text-tone-blue" aria-hidden />
            <h2 className="font-semibold">Plan payments in the app</h2>
            {s.mode && <StatusBadge tone={s.mode === 'live' ? 'success' : 'warning'}>{s.mode === 'live' ? 'Live keys' : 'Test keys'}</StatusBadge>}
          </div>
          <Switch
            checked={s.on}
            disabled={set.isPending || !s.keys_ready}
            onChange={(on) => set.mutate(on)}
            label={s.on ? 'Studios pay here' : 'Off: Talk to us on WhatsApp'}
          />
        </div>
        <ul className="flex flex-col gap-1 text-sm">
          <li>{s.keys_ready ? '✓ Razorpay keys are on the server.' : '✗ Razorpay keys are not on the server yet.'}</li>
          <li>
            {s.webhook_ready
              ? '✓ The webhook secret is set: a payment still starts its plan if the window is closed early.'
              : '✗ No webhook secret yet: add it, so a payment whose window was closed still starts its plan.'}
          </li>
        </ul>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Webhook URL for Razorpay:</span>
          <code className="rounded bg-muted px-2 py-0.5 text-xs">{s.webhook_url}</code>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void navigator.clipboard.writeText(s.webhook_url).then(() => toast.success('Copied.'), () => undefined)}
          >
            <Copy /> Copy
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
