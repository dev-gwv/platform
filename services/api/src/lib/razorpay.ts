import type { Env } from '../context'
import { createHash } from 'node:crypto'
import { timingSafeEqual, toHex } from './crypto'

/**
 * Razorpay HMAC-SHA256 signature verification (Web Crypto — Workers-native).
 * For a payment: message = `${order_id}|${payment_id}`.
 * For a webhook: message = the raw request body.
 */
export async function verifyRazorpaySignature(
  message: string,
  signatureHex: string,
  secret: string,
): Promise<boolean> {
  if (!secret || !signatureHex) return false
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
  return timingSafeEqual(toHex(mac), signatureHex)
}

interface RazorpayOrder {
  id: string
  amount: number
  currency: string
}

/**
 * Create an order with Razorpay's Orders API so Checkout has something to
 * charge against. `amount` is whole rupees; Razorpay wants paise. Throws on
 * any non-2xx so the caller can decide how to report it — an order that does
 * not exist at the provider must not be handed to the browser as if it did.
 */
export async function createRazorpayOrder(
  env: Pick<Env, 'RAZORPAY_KEY_ID' | 'RAZORPAY_KEY_SECRET'>,
  input: { amountRupees: number; receipt: string; notes?: Record<string, string> },
): Promise<RazorpayOrder> {
  const auth = btoa(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`)
  const res = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: Math.round(input.amountRupees * 100),
      currency: 'INR',
      receipt: input.receipt,
      notes: input.notes ?? {},
    }),
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`razorpay order failed ${res.status}: ${detail.slice(0, 200)}`)
  }
  const body = (await res.json()) as { id?: string; amount?: number; currency?: string }
  if (!body.id) throw new Error('razorpay order response had no id')
  return { id: body.id, amount: body.amount ?? 0, currency: body.currency ?? 'INR' }
}

interface RazorpayPayment {
  id: string
  status: string
  amount: number
  order_id: string | null
  email: string | null
}

/**
 * The payments Razorpay holds for one order. Used before crediting an order
 * by hand: the payment id comes from Razorpay itself, never from a request.
 */
export async function fetchOrderPayments(
  env: Pick<Env, 'RAZORPAY_KEY_ID' | 'RAZORPAY_KEY_SECRET'>,
  razorpayOrderId: string,
): Promise<RazorpayPayment[]> {
  const auth = btoa(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`)
  const res = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(razorpayOrderId)}/payments`, {
    headers: { Authorization: `Basic ${auth}` },
    signal: AbortSignal.timeout(15_000),
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`razorpay payments lookup failed ${res.status}: ${detail.slice(0, 200)}`)
  }
  const body = (await res.json()) as { items?: Array<Partial<RazorpayPayment>> }
  return (body.items ?? [])
    .filter((p): p is Partial<RazorpayPayment> & { id: string } => typeof p.id === 'string')
    .map((p) => ({ id: p.id, status: p.status ?? '', amount: p.amount ?? 0, order_id: p.order_id ?? null, email: p.email ?? null }))
}

/**
 * 0320: what Platform -> Plans says about taking payments here. The keys are
 * read from the environment and never sent anywhere: only whether they are
 * there, and test or live from the key id's prefix.
 */
export function payOnline(
  env: Pick<Env, 'RAZORPAY_KEY_ID' | 'RAZORPAY_KEY_SECRET' | 'RAZORPAY_WEBHOOK_SECRET'>,
  on: boolean,
  requestUrl: string,
) {
  const id = env.RAZORPAY_KEY_ID ?? ''
  const keys = !!id && !!env.RAZORPAY_KEY_SECRET
  return {
    on: on && keys,
    keys_ready: keys,
    webhook_ready: !!env.RAZORPAY_WEBHOOK_SECRET,
    mode: !keys ? null : id.startsWith('rzp_live_') ? ('live' as const) : ('test' as const),
    webhook_url: `https://${new URL(requestUrl).host}/webhooks/razorpay`,
  }
}

/**
 * The id a webhook event is recorded under: Razorpay's `x-razorpay-event-id`
 * header, else an id in the body, else a hash of the body itself.
 */
export function razorpayEventId(header: string | undefined, bodyId: string | undefined, raw: string): string {
  const h = (header ?? '').trim()
  if (h) return h.slice(0, 200)
  const b = (bodyId ?? '').trim()
  if (b) return b.slice(0, 200)
  return `body:${createHash('sha256').update(raw).digest('hex')}`
}

/**
 * Whether Razorpay holds this payment for this order as captured money.
 * 'captured' gives the plan; 'pending' (authorized, not yet captured) leaves
 * it to the webhook; 'no' is a payment that is not this order's or failed.
 */
export function paymentState(payments: ReadonlyArray<{ id: string; status: string }>, paymentId: string): 'captured' | 'pending' | 'no' {
  const p = payments.find((x) => x.id === paymentId)
  if (!p) return 'no'
  if (p.status === 'captured') return 'captured'
  return p.status === 'authorized' || p.status === 'created' ? 'pending' : 'no'
}
