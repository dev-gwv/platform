import { z } from 'zod'
import { uuid, money } from './shared/primitives'

export const plan = z.object({
  id: uuid,
  key: z.string(),
  name: z.string(),
  price: money,
  billing_interval: z.enum(['monthly', 'yearly', 'biennial']),
  // Lovable parity: richer plan cards. All optional.
  description: z.string().nullable().nullish(),
  currency: z.string().nullish(),
  duration_days: z.number().int().nullish(),
  features: z.array(z.string()).nullish(),
  is_active: z.boolean().nullish(),
  /** What the card is decorated with: the badge, the saving, the per-month figure. */
  badge: z.string().nullable().nullish(),
  billing_label: z.string().nullable().nullish(),
  savings_label: z.string().nullable().nullish(),
  monthly_equivalent: money.nullish(),
  sort_order: z.number().int().nullish(),
  /** 0241: starter / pro / max, the plan's limits (missing = unlimited) and its extras. */
  tier: z.enum(['starter', 'pro', 'max']).nullish(),
  limits: z.lazy(() => planLimits).nullish(),
  includes: z.array(z.string()).nullish(),
  /** 0242: free emails a month before credits; null = included (fair use). */
  free_emails_month: z.number().int().nullish(),
})
export type Plan = z.infer<typeof plan>

/**
 * What a plan allows; a missing key is unlimited (0242). Projects and
 * invoices count in the studio's plan year (from the day it paid); the rest
 * count what stands now. Leads (0289) are the ones held now, from every
 * source: archive or delete one to make room.
 */
export const PLAN_LIMIT_KEYS = [
  'projects',
  'leads',
  'invoices',
  'team_logins',
  'team_members',
  'enquiry_forms',
  'facebook_pages',
  'packages',
  'storage_mb',
  // 0295: quotation designs made in the plan year (Starter 30).
  'designs',
] as const
export type PlanLimitKey = (typeof PLAN_LIMIT_KEYS)[number]
export const planLimits = z
  .object(
    Object.fromEntries(PLAN_LIMIT_KEYS.map((k) => [k, z.number().int().optional()])) as Record<PlanLimitKey, z.ZodOptional<z.ZodNumber>>,
  )
  // Studios (brands) on one login (0276): Starter 1, Pro 3, Studio Max no key = unlimited.
  // Not a usage bar: it is counted across the login's studios, not in one.
  .extend({
    brands: z.number().int().optional(),
    // Photos kept in Google Drive galleries the plan includes in Frameline (0307): Pro 25,000, Studio Max 75,000.
    // Not a usage bar here: Frameline counts it, and the Gallery card shows it.
    gallery_photos: z.number().int().optional(),
  })
export type PlanLimits = z.infer<typeof planLimits>

/** The studio's plan, its limits, what it has used and its plan year (my_plan_usage, 0242). */
export const planUsage = z.object({
  plan_key: z.string().nullable(),
  plan_name: z.string().nullable(),
  tier: z.enum(['starter', 'pro', 'max']).nullable(),
  limits: planLimits,
  includes: z.array(z.string()),
  used: z.object(
    Object.fromEntries(PLAN_LIMIT_KEYS.map((k) => [k, z.number().int().default(0)])) as Record<PlanLimitKey, z.ZodDefault<z.ZodNumber>>,
  ),
  window_starts: z.string().nullish(),
  window_ends: z.string().nullish(),
  period: z.enum(['year', 'month']).default('year'),
})
export type PlanUsage = z.infer<typeof planUsage>

/**
 * What paying for a plan would mean now (plan_quote, 0242): buy, renew, an
 * upgrade with what is left of the current plan taken off, or later (a lower
 * plan waits for the current one to end).
 */
export const planQuote = z.object({
  plan_id: uuid,
  kind: z.enum(['buy', 'renew', 'upgrade', 'later']),
  credit: money,
  amount: money,
  current_name: z.string().nullable(),
  blocked_until: z.string().nullable(),
})
export type PlanQuote = z.infer<typeof planQuote>

export const subscriptionStatus = z.object({
  plan_key: z.string().nullable(),
  plan_name: z.string().nullable(),
  plan_gate: z.enum(['active', 'grandfathered', 'grace', 'expired']),
  plan_expiry: z.string().nullable(),
  /** When access ends, whichever gate holds it open -- a trial's last day included (0210). */
  access_until: z.string().nullable().nullish(),
  /** Whole days until access_until; negative once it has passed. */
  days_left: z.number().int().nullable().nullish(),
  can_purchase: z.boolean().default(true),
  /**
   * Where the plan on the account came from: a paid order, a trial nobody
   * paid for, or a grandfathering grant. Two studios both reading "Active"
   * for different reasons is the whole point of showing it.
   */
  plan_source: z.enum(['paid', 'trial', 'grandfathered', 'grace', 'none']).default('none'),
  latest_order_id: z.string().nullable().nullish(),
  latest_order_status: z.string().nullable().nullish(),
  webhook_configured: z.boolean().nullish(),
  /** 0320: the plan cards take payment here (Razorpay keys on the server and the owner's switch on). */
  pay_online: z.boolean().default(false),
  /** IPC Diamond members get 30 days and member prices; everyone else 7 days and one plan (0214). */
  member_tier: z.enum(['outsider', 'diamond']).default('outsider'),
  /** The studio's latest screenshot claim, for the verify card. */
  diamond_claim: z
    .object({
      status: z.enum(['pending', 'approved', 'rejected', 'revoked']),
      reason: z.string().nullable(),
      created_at: z.string(),
    })
    .nullable()
    .default(null),
  /** Where to find the IPC Diamonds group, set by the platform (0217). */
  diamond_group_link: z.string().nullable().default(null),
  history: z.array(z.object({
    id: z.string(), plan_name: z.string().nullable(), amount: z.number().nullable(),
    status: z.string().nullable(), created_at: z.string().nullable(), expires_at: z.string().nullable(),
  })).nullish(),
})
export type SubscriptionStatus = z.infer<typeof subscriptionStatus>

/** "I am an IPC Diamond member": the screenshot of the group, uploaded through /files first. */
export const diamondClaimRequest = z.object({ file_id: uuid })
export type DiamondClaimRequest = z.infer<typeof diamondClaimRequest>

export const diamondClaimResult = z.object({
  status: z.enum(['pending', 'approved', 'rejected']),
  reason: z.string().nullable(),
  /** When access now ends, after an approval. */
  access_until: z.string().nullable(),
})
export type DiamondClaimResult = z.infer<typeof diamondClaimResult>

/** "I am an IPC Diamond member": the mobile number on the member list (0262). */
export const diamondPhoneRequest = z.object({ phone: z.string().trim().min(6).max(30) })
export type DiamondPhoneRequest = z.infer<typeof diamondPhoneRequest>

export const diamondPhoneResult = z.object({
  outcome: z.enum(['verified', 'already', 'not_found', 'taken', 'too_many']),
  /** When access now ends, after a match. */
  access_until: z.string().nullable(),
})
export type DiamondPhoneResult = z.infer<typeof diamondPhoneResult>

/** Where the member list lives, and how its last copy went (Platform → Diamond, 0262). */
export const diamondSheetStatus = z.object({
  url: z.string().nullable(),
  synced_at: z.string().nullable(),
  rows: z.number().int().nullable(),
  error: z.string().nullable(),
  verified: z.array(
    z.object({
      company_id: z.string(),
      studio: z.string(),
      phone: z.string().nullable(),
      verified_at: z.string().nullable(),
    }),
  ),
})
export type DiamondSheetStatus = z.infer<typeof diamondSheetStatus>

/** A number a studio typed that did not match (0277), for Platform → IPC Diamond members. */
export const diamondMiss = z.object({
  company_id: z.string(),
  studio: z.string(),
  owner_email: z.string().nullable(),
  phone: z.string().nullable(),
  why: z.enum(['not_found', 'taken']).nullable(),
  tries: z.number().int(),
  last_at: z.string(),
  used_by: z.string().nullable(),
  on_list: z.boolean(),
})
export type DiamondMiss = z.infer<typeof diamondMiss>

/** The platform owner's own look-up of a number against the copied list. */
export const diamondLookup = z.object({
  phone: z.string(),
  on_list: z.boolean(),
  name: z.string().nullable(),
  studio: z.string().nullable(),
})
export type DiamondLookup = z.infer<typeof diamondLookup>

export const diamondSheetRequest = z.object({ url: z.string().trim().max(500).nullable() })

export const createOrderRequest = z.object({ plan_id: uuid })
export type CreateOrderRequest = z.infer<typeof createOrderRequest>

/**
 * What checkout needs. When Razorpay is configured the order exists at the
 * provider and `razorpay_order_id` + `key_id` open Checkout; when it is not
 * (a dev bench) both are null and the client may activate directly — the API
 * refuses that path outside dev-like environments.
 */
export const createOrderResponse = z.object({
  order_id: uuid,
  amount: money,
  currency: z.string().default('INR'),
  razorpay_order_id: z.string().nullable().default(null),
  key_id: z.string().nullable().default(null),
  /** 0350: a Diamond plan is paid by Razorpay or on the platform's own UPI QR, turn by turn. */
  method: z.enum(['razorpay', 'upi_qr']).default('razorpay'),
  /** For `upi_qr`: who to pay. The QR is drawn with `amount` filled in. */
  upi_id: z.string().nullable().default(null),
  upi_name: z.string().nullable().default(null),
})
export type CreateOrderResponse = z.infer<typeof createOrderResponse>

export const activateRequest = z.object({
  order_id: uuid,
  payment_id: z.string().min(1).max(100),
  signature: z.string().min(1).max(200).optional(),
})
export type ActivateRequest = z.infer<typeof activateRequest>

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

export const activateResponse = z.object({
  duplicate: z.boolean(),
  expires_at: z.string(),
})
export type ActivateResponse = z.infer<typeof activateResponse>

/** The studio's own live offer from the platform (0268), or null. */
export const myOffer = z
  .object({
    id: uuid,
    percent: z.coerce.number().int(),
    tiers: z.array(z.enum(['starter', 'pro', 'max'])),
    for_diamond: z.boolean(),
    ends_at: z.string(),
    note: z.string().nullable(),
  })
  .nullable()
export type MyOffer = z.infer<typeof myOffer>
export const offerMarkRequest = z.object({ kind: z.enum(['seen', 'asked']) })

// ── brands on one login (0276) ────────────────────────────────────
/** How many studios (brands) the login runs and the plan allows; limit null is no limit. */
export const brandsState = z.object({
  used: z.number().int(),
  limit: z.number().int().nullable(),
  is_owner: z.boolean(),
  can_add: z.boolean(),
  plan_name: z.string().nullable().default(null),
  plan_tier: z.string().nullable().default(null),
})
export type BrandsState = z.infer<typeof brandsState>

export const createBrandRequest = z.object({
  name: z.string().trim().min(2, 'Give the brand a name.').max(80),
})
export type CreateBrandRequest = z.infer<typeof createBrandRequest>

/** The new brand's owner profile; the app switches to it. */
export const createBrandResponse = z.object({ profile_id: z.string().uuid() })

/** 0320: Platform -> Plans, taking plan payments in the app. */
export const payOnlineStatus = z.object({
  on: z.boolean(),
  /** RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are on the server. */
  keys_ready: z.boolean(),
  /** RAZORPAY_WEBHOOK_SECRET is on the server: a payment whose window was closed still activates. */
  webhook_ready: z.boolean(),
  /** 'test' or 'live', read from the key id; null without keys. */
  mode: z.enum(['test', 'live']).nullable(),
  webhook_url: z.string(),
})
export type PayOnlineStatus = z.infer<typeof payOnlineStatus>
