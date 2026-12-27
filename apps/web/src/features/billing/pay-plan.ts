import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { activateRequest, activateResponse, createOrderResponse, type CreateOrderResponse, type Plan } from '@ipc/contracts'
import { callApi } from '@/shared/api/client'
import { useAuth } from '@/shared/auth/AuthProvider'
import { openCheckout } from './razorpay-checkout'

/**
 * Pay for a plan here (0320, owner 8 Dec: "taking the plan payments on the app
 * itself"). The server prices the order (create_payment_order: the quote, the
 * upgrade credit, the studio's offer, GST), Razorpay takes the money, and the
 * signature is checked before the plan starts. If the window is closed after
 * paying, Razorpay's webhook still starts the plan.
 */
export function usePayForPlan() {
  const qc = useQueryClient()
  const { session, refresh } = useAuth()
  const [busyPlan, setBusyPlan] = useState<string | null>(null)
  // 0350: the order is paid on the platform's UPI QR; UpiPayDialog takes it from here.
  const [qr, setQr] = useState<{ plan: Plan; order: CreateOrderResponse } | null>(null)
  const studio = session?.studios.find((s) => s.company_id === session.company_id)?.company_name ?? 'Studio AutoPilot'

  async function pay(plan: Plan, via?: 'razorpay') {
    if (busyPlan) return
    setBusyPlan(plan.id)
    try {
      const order = await callApi('/subscription/order', { method: 'POST', body: via ? { plan_id: plan.id, via } : { plan_id: plan.id }, responseSchema: createOrderResponse })
      if (order.method === 'upi_qr' && order.upi_id) {
        setQr({ plan, order })
        return
      }
      if (!order.razorpay_order_id || !order.key_id) {
        toast.error('Paying here is not ready yet. Talk to us on WhatsApp and we will set your plan up.')
        return
      }
      const paid = await openCheckout({
        keyId: order.key_id,
        razorpayOrderId: order.razorpay_order_id,
        amountRupees: order.amount,
        currency: order.currency,
        studioName: 'Studio AutoPilot',
        description: `${plan.name} for ${studio}`,
        prefill: { name: session?.display_name ?? '', email: session?.email ?? '' },
      })
      if (!paid) {
        toast('Payment not finished. Nothing was charged; press the plan again when you are ready.')
        return
      }
      const body = activateRequest.parse({ order_id: order.order_id, payment_id: paid.razorpay_payment_id, signature: paid.razorpay_signature })
      const done = await callApi('/subscription/activate', { method: 'POST', body, responseSchema: activateResponse }).catch(() => null)
      if (!done) {
        // The money is taken; Razorpay's own notice to the server starts the plan.
        toast.success('Payment received. Your plan starts in a few minutes; refresh this page to see it.')
        void qc.invalidateQueries({ queryKey: ['subscription'] })
        return
      }
      const until = new Date(done.expires_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' })
      toast.success(`Paid. ${plan.name} runs until ${until}.`)
      await refresh()
      await qc.invalidateQueries({ queryKey: ['subscription'] })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'The payment could not be started. Please try again.')
    } finally {
      setBusyPlan(null)
    }
  }

  /** From the QR dialog: the same plan through Razorpay instead. */
  const payByRazorpay = (plan: Plan) => {
    setQr(null)
    void pay(plan, 'razorpay')
  }

  return { pay, busyPlan, qr, closeQr: () => setQr(null), payByRazorpay }
}
