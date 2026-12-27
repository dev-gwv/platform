import { z } from 'zod'
import { uuid } from './shared/primitives'

/** 0350: "I've paid" on the UPI QR, with the payment screenshot (uploaded through /files first). */
export const upiPaidRequest = z.object({ order_id: uuid, file_id: uuid })
export type UpiPaidRequest = z.infer<typeof upiPaidRequest>
/** `held`: the price moved since the QR was drawn, so the platform starts the plan by hand. */
export const upiPaidResponse = z.object({ expires_at: z.string().nullable(), held: z.boolean() })
export type UpiPaidResponse = z.infer<typeof upiPaidResponse>

/** 0350: Platform -> Plans, the UPI ID Diamond plans are paid to every other turn. */
export const planUpiSettings = z.object({
  on: z.boolean(),
  upi_id: z.string().nullable(),
  upi_name: z.string().nullable(),
})
export type PlanUpiSettings = z.infer<typeof planUpiSettings>
export const planUpiRequest = z.object({
  on: z.boolean(),
  upi_id: z
    .string()
    .trim()
    .max(330)
    .regex(/^$|^[A-Za-z0-9._-]{2,255}@[A-Za-z][A-Za-z0-9.-]{1,64}$/, 'That does not look like a UPI ID (like name@ybl).'),
  upi_name: z.string().trim().max(60),
})

/** 0350: a plan paid on the QR, for the platform owner to check against PhonePe. */
export const upiPayment = z.object({
  order_id: uuid,
  company_id: uuid,
  company_name: z.string().nullable(),
  plan_name: z.string().nullable(),
  amount: z.coerce.number(),
  claimed_at: z.string(),
  has_proof: z.boolean(),
  check_result: z.enum(['received', 'not_received']).nullable(),
  checked_at: z.string().nullable(),
  held: z.boolean(),
  expires_at: z.string().nullable(),
})
export type UpiPayment = z.infer<typeof upiPayment>
export const upiCheckRequest = z.object({ received: z.boolean() })
