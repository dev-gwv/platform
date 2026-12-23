import { z } from 'zod'
import { uuid, isoDate, isoDateTime, money, gstRate } from './shared/primitives'
import { invoiceTemplateLayout } from './invoice-templates'

export const invoiceStatus = z.enum(['draft', 'sent', 'partial', 'paid', 'cancelled'])
export type InvoiceStatus = z.infer<typeof invoiceStatus>

export const invoiceListItem = z.object({
  id: uuid,
  invoice_number: z.string(),
  client_name: z.string().nullable(),
  invoice_date: isoDate,
  total: money,
  balance_due: money,
  status: invoiceStatus,
  // Which project it belongs to and when it falls due, so a list row can link
  // back to the project and say "overdue" -- defaulted for older servers.
  project_id: uuid.nullable().default(null),
  project_name: z.string().nullable().default(null),
  due_date: isoDate.nullable().default(null),
  client_phone: z.string().nullable().default(null),
  /** The value before GST; a payment plan instalment is counted against this. */
  taxable: money.nullable().default(null),
})
export type InvoiceListItem = z.infer<typeof invoiceListItem>

export const invoiceLineInput = z.object({
  /** The short, bold label a client sees -- e.g. "Wedding Photography Package". */
  description: z.string().trim().min(1).max(200),
  /** The subtext line underneath it -- e.g. "Haldi + Wedding + Reception coverage". Optional. */
  subtext: z.string().trim().max(200).optional(),
  quantity: z.number().positive(),
  /** What the quantity is counted in -- "sq ft", "hours". The studio's own word. */
  unit: z.string().trim().max(20).optional(),
  rate: money,
  /** How many days the line runs; the amount is quantity × rate × days. Empty = not per day. */
  days: z.number().positive().max(366).optional(),
  gst_rate: gstRate,
  /** HSN (goods) or SAC (services) code printed on a tax invoice. */
  hsn_sac: z.string().trim().max(12).regex(/^[0-9]*$/, 'HSN/SAC is digits only').optional(),
})
export type InvoiceLineInput = z.infer<typeof invoiceLineInput>

export const invoiceDiscountType = z.enum(['flat', 'percent', 'none'])
export type InvoiceDiscountType = z.infer<typeof invoiceDiscountType>

export const invoiceDocStatus = z.enum(['draft', 'sent'])
export type InvoiceDocStatus = z.infer<typeof invoiceDocStatus>

export const createInvoiceRequest = z.object({
  client_id: uuid.nullable().default(null),
  project_id: uuid.nullable().default(null),
  place_of_supply: z.string(),
  /** True when the studio and place of supply are the same state (CGST+SGST). */
  intra_state: z.boolean().default(true),
  invoice_date: isoDate.optional(),
  due_date: isoDate.optional(),
  discount: money.default(0),
  /** Whether `discount` is a flat rupee amount or a percent of the subtotal. Only the flat figure it resolves to is ever persisted. */
  discount_type: invoiceDiscountType.default('flat'),
  /** Draft invoices stay editable; sent invoices are client-facing. Defaults to sent for backward compat. */
  status: invoiceDocStatus.default('sent'),
  /** Per-invoice GSTIN snapshot (Lovable parity) — validated against GSTIN_REGEX when present. */
  gst_number: z.string().trim().max(20).nullish(),
  notes: z.string().max(1000).optional(),
  /** Per-invoice free-text snapshot — falls back to the print layout when blank. */
  bank_details: z.string().trim().max(1000).optional(),
  terms: z.string().trim().max(2000).optional(),
  /** Which saved layout this invoice prints with — omitted or null means the company's default (if any). */
  template_id: uuid.nullable().optional(),
  /** Overrides the auto-numbered sequence, which is left untouched when this is blank. Create only -- a number never changes on edit. */
  invoice_number: z.string().trim().max(40).optional(),
  /** A line under the client's name telling them what this invoice is for. */
  subject: z.string().trim().max(250).optional(),
  /** "Due on receipt", "Net 15", ... -- the due date follows from it on screen. */
  payment_terms: z.string().trim().max(40).optional(),
  /** Files that go out with the invoice (a quotation, a shot list). Replaces the set on an edit. */
  attachment_file_ids: z.array(uuid).max(3).optional(),
  /** Money already in hand, recorded against the invoice as it is created. */
  payment: z
    .object({
      amount: money.refine((v) => v > 0, 'amount must be positive'),
      paid_on: isoDate.optional(),
      mode: z.string().max(40).optional(),
      reference: z.string().max(120).optional(),
    })
    .optional(),
  /**
   * Payments the project already received (the advance from the wizard), to
   * count against this invoice rather than be recorded a second time. Only
   * the project's own paid, unlinked payments are taken; the rest are ignored.
   */
  attach_payment_ids: z.array(uuid).max(50).optional(),
  lines: z.array(invoiceLineInput).min(1),
})
export type CreateInvoiceRequest = z.infer<typeof createInvoiceRequest>

/** Same shape as creation minus the number override, which only ever applies once, at creation. */
/** An edit may also renumber the invoice (owner, 26 Oct); blank keeps the number. */
export const updateInvoiceRequest = createInvoiceRequest.omit({ payment: true, attach_payment_ids: true })
export type UpdateInvoiceRequest = z.infer<typeof updateInvoiceRequest>

export const recordPaymentRequest = z.object({
  amount: money.refine((v) => v > 0, 'amount must be positive'),
  paid_on: isoDate.optional(),
  mode: z.string().max(40).optional(),
  reference: z.string().max(120).optional(),
  notes: z.string().trim().max(2000).optional(),
})
export type RecordPaymentRequest = z.infer<typeof recordPaymentRequest>

export const gstState = z.object({ code: z.string(), name: z.string() })
export type GstState = z.infer<typeof gstState>

export const invoiceDetail = z.object({
  id: uuid,
  invoice_number: z.string(),
  invoice_date: isoDate,
  due_date: isoDate.nullable(),
  status: invoiceStatus,
  gst_number: z.string().nullable().default(null),
  subject: z.string().nullable().default(null),
  payment_terms: z.string().nullable().default(null),
  place_of_supply: z.string().nullable(),
  intra_state: z.boolean(),
  client_id: uuid.nullable(),
  project_id: uuid.nullable(),
  client_name: z.string().nullable(),
  client_gstin: z.string().nullable(),
  client_address: z.string().nullable(),
  client_phone: z.string().nullable().default(null),
  client_email: z.string().nullable().default(null),
  project_name: z.string().nullable().default(null),
  notes: z.string().nullable(),
  /** Per-invoice snapshot; when null the print layout's bank_details/terms apply. */
  bank_details: z.string().nullable().default(null),
  terms: z.string().nullable().default(null),
  template_id: uuid.nullable(),
  /** Resolved server-side: the invoice's own template, else the company's default, else null. */
  template_layout: invoiceTemplateLayout.nullable(),
  subtotal: money,
  discount: money,
  /** How `discount` was entered — persisted so an edit keeps the original type. */
  discount_type: invoiceDiscountType.default('flat'),
  taxable: money,
  tax: money,
  total: money,
  amount_paid: money,
  balance_due: money,
  created_at: isoDateTime,
  items: z.array(
    z.object({
      id: uuid,
      description: z.string(),
      subtext: z.string().nullable(),
      quantity: z.number(),
      rate: money,
      amount: money,
      gst_rate: z.number(),
      cgst: money,
      sgst: money,
      igst: money,
      hsn_sac: z.string().nullable().default(null),
      unit: z.string().nullable().default(null),
      days: z.coerce.number().nullable().default(null),
    }),
  ),
  /** Files sent with the invoice. */
  attachments: z
    .array(z.object({ id: uuid, name: z.string(), mime: z.string(), size_bytes: z.number() }))
    .default([]),
  payments: z.array(
    z.object({
      id: uuid,
      amount: money,
      paid_on: isoDate,
      mode: z.string().nullable(),
      reference: z.string().nullable().default(null),
      notes: z.string().nullable().default(null),
      /** 'pending' is promised money; it does not reduce the balance. */
      status: z.string().nullable().default('paid'),
    }),
  ),
})
export type InvoiceDetail = z.infer<typeof invoiceDetail>

/** Server-side list filters — every field optional for backward compat. */
export const invoiceListQuery = z.object({
  search: z.string().trim().max(160).optional(),
  status: z.string().trim().max(20).optional(),
  client_id: z.string().uuid().optional(),
  project_id: z.string().uuid().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(200).default(25),
})
export type InvoiceListQuery = z.infer<typeof invoiceListQuery>

export const invoiceListSummary = z.object({
  total_invoices: z.number().int().nonnegative(),
  billed: money,
  paid: money,
  pending: money,
})
export type InvoiceListSummary = z.infer<typeof invoiceListSummary>

export const invoiceListResponse = z.object({
  items: z.array(invoiceListItem),
  summary: invoiceListSummary,
  total: z.number().int().nonnegative(),
  page: z.number().int().min(1),
  page_size: z.number().int().min(1),
})
export type InvoiceListResponse = z.infer<typeof invoiceListResponse>

/** One line of the Billing overview's "due" list. */
export const billingDueInvoice = z.object({
  id: uuid,
  invoice_number: z.string(),
  invoice_date: isoDate,
  due_date: isoDate.nullable(),
  total: money,
  balance_due: money,
  status: invoiceStatus,
  client_name: z.string().nullable(),
  client_phone: z.string().nullable(),
  project_id: uuid.nullable(),
  project_name: z.string().nullable(),
})
export type BillingDueInvoice = z.infer<typeof billingDueInvoice>

/** A project with money still to come in. */
export const billingToCollect = z.object({
  project_id: uuid,
  project_name: z.string(),
  client_name: z.string().nullable(),
  client_phone: z.string().nullable(),
  total_cost: money,
  received: money,
  due: money,
  invoiced_open: money,
})
export type BillingToCollect = z.infer<typeof billingToCollect>

/** The Billing overview: what is owed, what is late, what came in. */
export const billingOverview = z.object({
  to_collect: money,
  overdue: z.object({ count: z.number().int(), amount: money }),
  due_soon: z.object({ count: z.number().int(), amount: money }),
  received_this_month: money,
  invoiced_this_month: money,
  due_invoices: z.array(billingDueInvoice),
})
export type BillingOverview = z.infer<typeof billingOverview>

/** What a client sees at an invoice link: the invoice and who it is from. */
export const publicInvoice = z.object({
  invoice: invoiceDetail,
  company: z.object({
    name: z.string().nullable(),
    legal_name: z.string().nullable().default(null),
    city: z.string().nullable().default(null),
    state: z.string().nullable().default(null),
    country: z.string().nullable().default(null),
    invoice_gst_number: z.string().nullable().default(null),
    invoice_address: z.string().nullable().default(null),
    invoice_phone: z.string().nullable().default(null),
    invoice_email: z.string().nullable().default(null),
    invoice_upi_id: z.string().nullable().default(null),
    invoice_sac_code: z.string().nullable().default(null),
    logo_url: z.string().nullable().default(null),
    document_footer_note: z.string().nullable().default(null),
  }),
})
export type PublicInvoice = z.infer<typeof publicInvoice>

/** Map a technical save failure to copy a studio owner can act on. */
export function friendlyInvoiceError(err: unknown): string {
  const raw = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase()
  if (!raw) return 'Something went wrong while saving. Please try again.'
  if (raw.includes('network') || raw.includes('failed to fetch')) return 'Network issue — check your connection and try again.'
  if (raw.includes('duplicate') || raw.includes('23505') || raw.includes('already exists') || raw.includes('taken'))
    return 'An invoice with this number already exists. Use a different invoice number.'
  if (raw.includes('discount') || raw.includes('over-discount') || raw.includes('exceeds'))
    return 'Discount cannot exceed the invoice subtotal. Lower the discount and try again.'
  if (raw.includes('gst')) return 'GST details look invalid. Check GSTIN and place of supply.'
  if (raw.includes('permission') || raw.includes('forbidden') || raw.includes('not allowed') || raw.includes('access'))
    return "You don't have permission to do that."
  if (raw.includes('payment') && raw.includes('edit')) return 'A payment has already been recorded against this invoice — it can no longer be edited.'
  const cleaned = (err instanceof Error ? err.message : String(err)).replace(/^(error:?|pgrst\w*:?|postgres\w*:?)\s*/i, '').trim()
  return cleaned || 'Unable to save. Please try again.'
}

/** Indian GSTIN: 2-digit state + 10-char PAN + entity + Z + checksum. */
export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/

// ── Bank accounts (reusable invoice bank/UPI snapshots) ──────────
export const invoiceBankAccount = z.object({
  id: uuid,
  company_id: uuid,
  label: z.string(),
  holder: z.string().nullable(),
  bank: z.string().nullable(),
  number: z.string().nullable(),
  ifsc: z.string().nullable(),
  upi: z.string().nullable(),
  branch: z.string().nullable(),
  notes: z.string().nullable(),
  is_default: z.boolean(),
  is_active: z.boolean(),
  created_at: isoDateTime,
})
export type InvoiceBankAccount = z.infer<typeof invoiceBankAccount>

export const invoiceBankAccountList = z.object({ items: z.array(invoiceBankAccount) })
export type InvoiceBankAccountList = z.infer<typeof invoiceBankAccountList>

export const createInvoiceBankAccountRequest = z.object({
  label: z.string().trim().min(1).max(120),
  holder: z.string().trim().max(160).nullish(),
  bank: z.string().trim().max(160).nullish(),
  number: z.string().trim().max(60).nullish(),
  ifsc: z.string().trim().toUpperCase().max(20).nullish(),
  upi: z.string().trim().max(120).nullish(),
  branch: z.string().trim().max(160).nullish(),
  notes: z.string().trim().max(500).nullish(),
  is_default: z.boolean().default(false),
})
export type CreateInvoiceBankAccountRequest = z.infer<typeof createInvoiceBankAccountRequest>

// ── Standalone received_payments module (Lovable billing parity) ──
export const receivedPaymentStatus = z.enum(['paid', 'pending'])
export type ReceivedPaymentStatus = z.infer<typeof receivedPaymentStatus>

export const receivedPaymentSortBy = z.enum([
  'date_received',
  'created_at',
  'amount',
  'project_name',
  'client_name',
  'status',
])
export type ReceivedPaymentSortBy = z.infer<typeof receivedPaymentSortBy>

export const receivedPayment = z.object({
  id: uuid,
  /**
   * Nullable since 0145: a payment can be against an invoice that has no
   * project. One of project_id / invoice_id is always set — the database
   * refuses money that belongs to nothing.
   */
  project_id: uuid.nullable(),
  project_name: z.string().nullable(),
  invoice_id: uuid.nullable().default(null),
  invoice_number: z.string().nullable().default(null),
  client_id: uuid.nullable(),
  client_name: z.string().nullable(),
  client_phone: z.string().nullable(),
  client_email: z.string().nullable(),
  amount: money,
  description: z.string().nullable(),
  status: receivedPaymentStatus,
  is_gst: z.boolean(),
  gst_number: z.string().nullable(),
  date_received: isoDate.nullable(),
  file_url: z.string().nullable(),
  /** RCP-2026-27-0001: given the day the money is received, then never changed. */
  receipt_number: z.string().nullable().default(null),
  mode: z.string().nullable().default(null),
  reference: z.string().nullable().default(null),
  created_at: isoDateTime,
})
export type ReceivedPayment = z.infer<typeof receivedPayment>


const booleanFromQuery = z.preprocess(
  (v) => {
    if (v === undefined || v === null || v === '') return undefined
    if (typeof v === 'boolean') return v
    const s = String(v).trim().toLowerCase()
    if (['true', '1', 'yes'].includes(s)) return true
    if (['false', '0', 'no'].includes(s)) return false
    return v
  },
  z.boolean().optional(),
)

export const receivedPaymentListQuery = z.object({
  search: z.string().trim().max(160).optional(),
  /** all | paid | pending | gst (gst = is_gst only, any status). */
  status: z.string().trim().max(20).optional(),
  client_id: z.string().uuid().optional(),
  project_id: z.string().uuid().optional(),
  date_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  date_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  is_gst: booleanFromQuery,
  mode: z.string().trim().max(40).optional(),
  amount_min: z.coerce.number().finite().nonnegative().optional(),
  amount_max: z.coerce.number().finite().nonnegative().optional(),
  sort_by: receivedPaymentSortBy.default('date_received'),
  sort_direction: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(200).default(25),
})
export type ReceivedPaymentListQuery = z.infer<typeof receivedPaymentListQuery>

export const receivedPaymentListSummary = z.object({
  total_received_amount: money,
  pending_amount: money,
  paid_count: z.number().int().nonnegative(),
  pending_count: z.number().int().nonnegative(),
  gst_count: z.number().int().nonnegative(),
  /** Over every payment, whatever the filter: the tiles at the top. */
  received_this_month: money.default(0),
  received_this_fy: money.default(0),
  promised_amount: money.default(0),
  /** How many payments make up promised_amount (same rows, unfiltered). */
  promised_count: z.number().int().nonnegative().default(0),
})
export type ReceivedPaymentListSummary = z.infer<typeof receivedPaymentListSummary>

export const receivedPaymentListResponse = z.object({
  items: z.array(receivedPayment),
  summary: receivedPaymentListSummary,
  total: z.number().int().nonnegative(),
  page: z.number().int().min(1),
  page_size: z.number().int().min(1),
})
export type ReceivedPaymentListResponse = z.infer<typeof receivedPaymentListResponse>

export const createReceivedPaymentRequest = z
  .object({
    /** Optional since 0145 — but see the refine below: one link is required. */
    project_id: uuid.nullable().optional(),
    invoice_id: uuid.nullable().optional(),
    client_id: uuid.nullable().optional(),
    amount: money.refine((v) => v > 0, 'amount must be greater than zero'),
    description: z.string().trim().max(500).nullish(),
    status: receivedPaymentStatus.default('paid'),
    is_gst: z.boolean().default(false),
    gst_number: z.string().trim().max(20).nullish(),
    date_received: isoDate.optional(),
    file_url: z.string().trim().max(1000).nullish(),
    /** UPI, Cash, Bank transfer… -- how the money came. */
    mode: z.string().trim().max(40).nullish(),
    /** The UTR, cheque or transaction number. */
    reference: z.string().trim().max(120).nullish(),
  })
  .superRefine((v, ctx) => {
    // Money has to belong to something, or it can never be reconciled. The
    // database says the same thing (received_payments_linked_check); this is
    // so the person gets a sentence instead of a constraint name.
    if (!v.project_id && !v.invoice_id) {
      ctx.addIssue({
        code: 'custom',
        path: ['project_id'],
        message: 'Choose the project or the invoice this payment is against.',
      })
    }
    if (v.is_gst) {
      const g = (v.gst_number ?? '').trim()
      if (!g) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['gst_number'], message: 'GST number is required when GST applies.' })
      } else if (g.length < 5) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['gst_number'], message: 'Invalid GST number.' })
      }
    }
  })
export type CreateReceivedPaymentRequest = z.infer<typeof createReceivedPaymentRequest>

export const updateReceivedPaymentRequest = z.object({
  /** null takes the payment off its project; it must still be against an invoice. */
  project_id: uuid.nullable().optional(),
  /** Move the payment to another invoice, or null to take it off one. Both invoices' totals follow (0145). */
  invoice_id: uuid.nullable().optional(),
  client_id: uuid.nullable().optional(),
  amount: money.refine((v) => v > 0, 'amount must be greater than zero').optional(),
  description: z.string().trim().max(500).nullish(),
  status: receivedPaymentStatus.optional(),
  is_gst: z.boolean().optional(),
  gst_number: z.string().trim().max(20).nullish(),
  date_received: isoDate.optional(),
  file_url: z.string().trim().max(1000).nullish(),
  mode: z.string().trim().max(40).nullish(),
  reference: z.string().trim().max(120).nullish(),
})
export type UpdateReceivedPaymentRequest = z.infer<typeof updateReceivedPaymentRequest>

/** Snapshot text stamped onto an invoice — mirrors the Lovable format. */
export function formatBankSnapshot(b: {
  label?: string | null
  holder?: string | null
  bank?: string | null
  number?: string | null
  ifsc?: string | null
  upi?: string | null
  branch?: string | null
  notes?: string | null
}): string {
  const lines: string[] = []
  if (b.label) lines.push(b.label)
  if (b.holder) lines.push(`A/c Holder: ${b.holder}`)
  if (b.bank) lines.push(`Bank: ${b.bank}${b.branch ? ` (${b.branch})` : ''}`)
  if (b.number) lines.push(`A/c No: ${b.number}`)
  if (b.ifsc) lines.push(`IFSC: ${b.ifsc}`)
  if (b.upi) lines.push(`UPI: ${b.upi}`)
  if (b.notes) lines.push(b.notes)
  return lines.join('\n')
}

/**
 * An item a studio bills again and again -- "Candid photography, per day",
 * "Drone coverage" -- with its rate, HSN/SAC and GST rate, picked into an
 * invoice line in one tap instead of being typed from memory every time.
 */
export const invoiceItemPreset = z.object({
  id: uuid,
  name: z.string(),
  description: z.string().nullable(),
  rate: money,
  hsn_sac: z.string().nullable(),
  gst_rate: z.number(),
  kind: z.enum(['service', 'goods']),
})
export type InvoiceItemPreset = z.infer<typeof invoiceItemPreset>

export const upsertInvoiceItemPresetRequest = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(200).nullish(),
  rate: money.default(0),
  hsn_sac: z.string().trim().max(12).regex(/^[0-9]*$/).nullish(),
  gst_rate: gstRate.default(0),
  kind: z.enum(['service', 'goods']).default('service'),
})
export type UpsertInvoiceItemPresetRequest = z.infer<typeof upsertInvoiceItemPresetRequest>

/**
 * Payments received's four tiles: money still to come in placed on dates
 * (Overdue · Due in 30 days · Later), and what came in over the period.
 * Each rupee is counted once (allocateDue in packages/domain).
 */
export const dueLine = z.object({
  project_id: z.string().uuid().nullable(),
  project_name: z.string().nullable(),
  client_name: z.string().nullable(),
  kind: z.enum(['invoice', 'promise', 'plan', 'rest']),
  label: z.string(),
  amount: z.number(),
  due_on: z.string().nullable(),
  bucket: z.enum(['overdue', 'soon', 'later']),
  invoice_id: z.string().uuid().optional(),
  payment_id: z.string().uuid().optional(),
})
export type DueLineRow = z.infer<typeof dueLine>

const dueTile = z.object({ amount: z.number(), count: z.number().int() })
export const billingDue = z.object({
  today: z.string(),
  overdue: dueTile,
  soon: dueTile,
  later: dueTile,
  received: dueTile,
  lines: z.array(dueLine),
  /**
   * With `?lines=<bucket>`: how many lines that bucket has in all, of which
   * `lines` carries the first `limit`. Absent when every line is sent.
   */
  lines_total: z.number().int().optional(),
})
export type BillingDue = z.infer<typeof billingDue>

/** Which of /billing/due's lines to send: none (the tiles only), one bucket, or every line. */
export const dueLinesWanted = z.enum(['none', 'overdue', 'soon', 'later', 'all'])
export type DueLinesWanted = z.infer<typeof dueLinesWanted>

/**
 * Money → Overview (owner, 21 Dec): the studio's whole money picture for a
 * period, with booked and invoiced side by side, what clients owe by age, and
 * the financial year month by month. Every figure comes from the rules the
 * other money pages use (project_outstanding, profit_and_loss), so they agree.
 */
export const moneyOverviewAge = z.enum(['not_due', 'd1_15', 'd16_30', 'd31_45', 'd45_plus'])
export type MoneyOverviewAge = z.infer<typeof moneyOverviewAge>

export const moneyOverview = z.object({
  from: isoDate,
  to: isoDate,
  /** Projects signed in the period: their value. */
  booked: z.object({ amount: money, count: z.number().int() }),
  /** Live invoices dated in the period: with GST (sales), without (turnover), and the GST. */
  invoiced: z.object({ amount: money, turnover: money, gst: money, count: z.number().int() }),
  /** Only money actually paid (0146), by the day it came in. */
  received: z.object({ amount: money, count: z.number().int() }),
  /** Money out in the period, cash basis (profit_and_loss): crew, payouts, expenses, salaries, overheads. */
  spent: z.object({ crew: money, expenses: money, salaries: money, overheads: money, total: money }),
  /** Received minus spent: below zero in a month that cost more than came in. */
  profit: z.number().finite(),
  /** Today, whatever the period: what clients still owe, and how late. */
  to_collect: z.object({
    total: money,
    not_invoiced: money,
    ages: z.array(z.object({ age: moneyOverviewAge, amount: money, count: z.number().int() })),
  }),
  /** The financial year (April to March) the period ends in, month by month. */
  months: z.array(z.object({ month: z.string(), invoiced: money, received: money, spent: money })),
  fy_label: z.string(),
  /** Phase 2: a Filter is on (client, event type, lead source). Money out stays the whole studio's. */
  filtered: z.boolean().default(false),
})
export type MoneyOverview = z.infer<typeof moneyOverview>

/** The projects, invoices or payments behind Booked, Invoiced or Received. */
export const moneyListKind = z.enum(['booked', 'invoiced', 'received'])
export type MoneyListKind = z.infer<typeof moneyListKind>
export const moneyListRow = z.object({
  id: uuid,
  /** The invoice's number, or the invoice a payment was for. */
  invoice_number: z.string().nullable(),
  project_id: uuid.nullable(),
  project_name: z.string().nullable(),
  client_name: z.string().nullable(),
  /** The day that puts it in the period: booked, invoiced or paid. */
  date: isoDate,
  amount: money,
})
export type MoneyListRow = z.infer<typeof moneyListRow>
/** `count` and `amount` are for everything in the period; `rows` are the newest few hundred. */
export const moneyList = z.object({ count: z.number().int(), amount: money, rows: z.array(moneyListRow) })
export type MoneyList = z.infer<typeof moneyList>

/** One of the owed groups, or the projects with work no invoice covers yet. */
export const moneyOwedGroup = z.union([moneyOverviewAge, z.literal('no_invoice')])
export type MoneyOwedGroup = z.infer<typeof moneyOwedGroup>

/** Who is behind one owed group: an open invoice, or a project with uninvoiced work. */
export const moneyOwedRow = z.object({
  kind: z.enum(['invoice', 'project']),
  invoice_id: uuid.nullable(),
  invoice_number: z.string().nullable(),
  project_id: uuid.nullable(),
  project_name: z.string().nullable(),
  client_name: z.string().nullable(),
  client_phone: z.string().nullable(),
  amount: money,
  /** The invoice's own due date (null when it has none: then days_late counts from its date). */
  due_date: isoDate.nullable(),
  days_late: z.number().int(),
})
export type MoneyOwedRow = z.infer<typeof moneyOwedRow>

/**
 * Money → Overview, phase 3: the same period's insights -- compared with the
 * time before it, who pays, what sells, what makes or loses money. Read apart
 * from the overview so the page opens at once.
 */
const namedShare = z.object({ name: z.string().nullable(), amount: money, share: z.number().min(0).max(100) })
export const moneyInsights = z.object({
  /** The time before, cut at the same day when the period is still running; null for All time or a period not begun. */
  previous: z
    .object({
      from: isoDate,
      to: isoDate,
      booked: money,
      invoiced: money,
      received: money,
      /** Null while a Filter is on: money out is the whole studio's. */
      spent: money.nullable(),
    })
    .nullable(),
  top_clients: z.array(z.object({ client_id: uuid.nullable(), name: z.string().nullable(), amount: money })),
  /** Sales by the event type of the lead each project came from; name null = no lead or no type. */
  event_types: z.array(namedShare),
  /** Leads that came in during the period, by source. Null for someone without Leads. */
  sources: z.array(z.object({ name: z.string().nullable(), leads: z.number().int(), booked: z.number().int(), amount: money })).nullable(),
  best_projects: z.array(z.object({ project_id: uuid, name: z.string(), client_name: z.string().nullable(), profit: z.number(), margin: z.number().nullable() })),
  losing_projects: z.array(z.object({ project_id: uuid, name: z.string(), client_name: z.string().nullable(), profit: z.number(), margin: z.number().nullable() })),
  /** Invoice date to money in, weighted by amount, for what was received in the period. */
  days_to_pay: z.object({ days: z.number(), payments: z.number().int() }).nullable(),
  /** People given editing in the last six months: 0 says nothing about editors at all. */
  editors: z.number().int(),
  /** Of those, the ones with none open now. */
  free_editors: z.array(z.object({ user_id: uuid, name: z.string().nullable() })),
})
export type MoneyInsights = z.infer<typeof moneyInsights>

/** Home's money card (phase 4): this month so far, by the overview's own rules. */
export const moneySummary = z.object({
  from: isoDate,
  to: isoDate,
  booked: money,
  /** With GST, as the overview's "Invoiced (sales)". */
  invoiced: money,
  received: money,
  spent: money,
  /** Received minus spent. */
  profit: z.number().finite(),
})
export type MoneySummary = z.infer<typeof moneySummary>

/** The rows behind the overview's figures, for the Excel download (phase 4). Same period and Filter. */
export const moneyExport = z.object({
  projects: z.array(z.object({ booked_on: isoDate, name: z.string(), client_name: z.string().nullable(), value: money, to_collect: money })),
  invoices: z.array(
    z.object({
      invoice_number: z.string().nullable(),
      invoice_date: isoDate,
      due_date: isoDate.nullable(),
      client_name: z.string().nullable(),
      project_name: z.string().nullable(),
      gst_number: z.string().nullable(),
      turnover: money,
      gst: money,
      total: money,
      balance: money,
    }),
  ),
  payments: z.array(
    z.object({
      received_on: isoDate,
      receipt_number: z.string().nullable(),
      client_name: z.string().nullable(),
      project_name: z.string().nullable(),
      invoice_number: z.string().nullable(),
      mode: z.string().nullable(),
      reference: z.string().nullable(),
      amount: money,
    }),
  ),
  /** Today, whatever the period: every open invoice, then work with no invoice. */
  owed: z.array(moneyOwedRow),
  /** True when a list was cut at the limit, so the file can say so. */
  cut: z.boolean(),
})
export type MoneyExport = z.infer<typeof moneyExport>
