import { z } from 'zod'
import { uuid } from './shared/primitives'

/**
 * The Terms Designer (0354): a studio's terms and payment plan on its own
 * letterhead, in English and हिन्दी, with no project needed. One document
 * holds both languages; the client reads the one they pick.
 */
export const termsLang = z.enum(['en', 'hi'])
export type TermsLang = z.infer<typeof termsLang>
const both = (max: number) => z.object({ en: z.string().max(max).default(''), hi: z.string().max(max).default('') })
const line = (max: number) => z.string().trim().max(max).default('')
/** Only our own uploads or a web address: never a script in a picture's place. */
const picture = z.string().trim().max(500).regex(/^(https?:\/\/|\/)/i).nullable().default(null)

export const TERMS_LOOKS = ['ivory', 'navy', 'maroon', 'sage', 'blush', 'mono'] as const

export const termsPlanRow = z.object({
  id: z.string().min(1).max(40),
  label: both(80),
  mode: z.enum(['percent', 'amount']).default('percent'),
  value: z.number().min(0).max(100_000_000).default(0),
  when: both(120),
})
export type TermsPlanRow = z.infer<typeof termsPlanRow>
export const termsClause = z.object({ id: z.string().min(1).max(40), on: z.boolean().default(true), title: both(120), body: both(3000) })
export type TermsClause = z.infer<typeof termsClause>

export const termsDesignDoc = z.object({
  studio: z
    .object({ name: line(120), logo: picture, phone: line(40), email: line(200), address: line(300), website: line(200), gstin: line(20) })
    .default({ name: '', logo: null, phone: '', email: '', address: '', website: '', gstin: '' }),
  look: z.enum(TERMS_LOOKS).default('ivory'),
  /** The studio's own colour, usually taken from its logo; over the look's. */
  colour: z.string().regex(/^#[0-9A-Fa-f]{6}$/).nullable().default(null),
  /** What the client sees first; they can switch. */
  lang: termsLang.default('en'),
  heading: both(120).default({ en: '', hi: '' }),
  /** The opening paragraph; {{client_name}}, {{studio_name}}, {{event}} and {{total}} fill in by themselves. */
  intro: both(1500).default({ en: '', hi: '' }),
  /** Where the payment plan is read: inside the payment term, or (documents made before this) above the terms. */
  plan_at: z.enum(['top', 'clause']).default('top'),
  event: line(160),
  total: z.number().min(0).max(1_000_000_000).nullable().default(null),
  plan: z.array(termsPlanRow).max(12).default([]),
  /** How to pay: UPI, bank account. The studio's own lines, shown under the plan. */
  pay_to: z.string().max(600).default(''),
  clauses: z.array(termsClause).max(40).default([]),
  /** A last line at the foot. */
  note: both(600).default({ en: '', hi: '' }),
  /** The client signs on their phone; off = read only. */
  sign: z.boolean().default(true),
})
export type TermsDesignDoc = z.infer<typeof termsDesignDoc>

export const termsDesign = z.object({ id: uuid, title: z.string(), doc: termsDesignDoc, updated_at: z.string(), sent: z.number().int().default(0), signed: z.number().int().default(0) })
export type TermsDesign = z.infer<typeof termsDesign>
export const termsDesignRequest = z.object({ title: z.string().trim().min(1).max(160), doc: termsDesignDoc })
export const termsDesignPatch = termsDesignRequest.partial()

export const termsSend = z.object({
  id: uuid,
  design_id: uuid.nullable(),
  title: z.string(),
  /** TC-0007 on the paper. */
  number: z.number().int(),
  project_id: uuid.nullable(),
  project_name: z.string().nullable().default(null),
  copy_of: uuid.nullable(),
  lang: termsLang.catch('en'),
  studio: z.string().nullable(),
  sign: z.boolean().nullable(),
  event: z.string().nullable(),
  total: z.number().nullable(),
  expires_at: z.string(),
  email_error: z.string().nullable(),
  signed_here: z.boolean(),
  token: z.string(),
  client_name: z.string(),
  client_phone: z.string().nullable(),
  client_email: z.string().nullable(),
  created_at: z.string(),
  emailed_at: z.string().nullable(),
  views: z.number().int(),
  last_viewed_at: z.string().nullable(),
  signed_at: z.string().nullable(),
  signed_name: z.string().nullable(),
  stopped_at: z.string().nullable(),
})
export type TermsSend = z.infer<typeof termsSend>
const optEmail = z.union([z.string().trim().email().max(200), z.literal('')]).nullish().transform((v) => v || null)
const forWhom = {
  client_name: z.string().trim().min(1).max(120),
  client_phone: z.string().trim().max(20).nullish().transform((v) => v || null),
  client_email: optEmail,
}
export const termsSendRequest = z.object({
  ...forWhom,
  project_id: uuid.nullish(),
  /** The copy this newer one takes the place of: it and its unsigned second signers stop. */
  replaces: uuid.nullish(),
  /** This client's own event and price, over what the document says. */
  event: z.string().trim().max(160).optional(),
  total: z.number().min(0).max(1_000_000_000).nullable().optional(),
})
/** One more person to sign the same words. */
export const termsSignerRequest = z.object(forWhom)
/** Emailed because somebody pressed Email, in their own words when they wrote some. */
export const termsSendEmailRequest = z.object({ to: z.string().trim().email().max(200), message: z.string().trim().max(2000).nullish() })
export const termsSendEmailResponse = z.object({ email_status: z.enum(['sent', 'provider_missing', 'failed']), email_error: z.string().nullable() })

export const termsTranslateRequest = z.object({ to: termsLang, texts: z.array(z.string().trim().min(1).max(3000)).min(1).max(12) }).refine((v) => v.texts.join('').length <= 8000, { message: 'That is too much at once. Translate a few at a time.' })
export const termsTranslateResponse = z.object({ texts: z.array(z.string()) })

export const publicTermsDesign = z.object({
  title: z.string(),
  number: z.number().int(),
  client_name: z.string(),
  doc: termsDesignDoc,
  sent_at: z.string(),
  signed_at: z.string().nullable(),
  signed_name: z.string().nullable(),
  signature: z.string().nullable(),
  signed_here: z.boolean().default(false),
  signed_hash: z.string().nullable().default(null),
})
export type PublicTermsDesign = z.infer<typeof publicTermsDesign>
export const termsSignRequest = z.object({
  name: z.string().trim().min(2).max(120),
  signature: z.string().max(400_000).regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/, 'Please sign in the box.'),
  lang: termsLang,
})
