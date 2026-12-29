import { z } from 'zod'
import { isoDateTime, uuid } from './shared/primitives'

/**
 * The studio's own WhatsApp number (0203). The screens never see the token:
 * only whether it works, which number it is, and how Meta reaches us.
 */
const digits = (what: string) => z.string().trim().regex(/^[0-9]{5,30}$/, `${what} is a long number from Meta.`)

export const whatsappConnectRequest = z.object({
  phone_number_id: digits('Phone number ID'),
  waba_id: digits('WhatsApp Business Account ID'),
  access_token: z.string().trim().min(20, 'Paste the permanent access token.').max(1000),
  app_secret: z.string().trim().max(200).nullish(),
})
export type WhatsappConnectRequest = z.infer<typeof whatsappConnectRequest>

export const whatsappEmbeddedRequest = z.object({
  code: z.string().trim().min(10).max(2000),
  phone_number_id: digits('Phone number ID'),
  waba_id: digits('WhatsApp Business Account ID'),
})
export type WhatsappEmbeddedRequest = z.infer<typeof whatsappEmbeddedRequest>

/** 0346: the studio's own WasenderAPI account. The key is its session's API key. */
export const wasenderConnectRequest = z.object({
  api_key: z.string().trim().min(20, 'Paste the API key of your Wasender session.').max(300).regex(/^\S+$/, 'The key has no spaces in it.'),
})
export type WasenderConnectRequest = z.infer<typeof wasenderConnectRequest>

/** What the studio may change on its Wasender link after connecting. */
export const wasenderSettingsRequest = z
  .object({
    /** Wasender's "Webhook Secret"; '' takes it off. */
    webhook_secret: z.string().trim().max(300).optional(),
    /** A message from a number nobody knows becomes a new lead. */
    new_leads: z.boolean().optional(),
  })
  .refine((v) => v.webhook_secret !== undefined || v.new_leads !== undefined, { message: 'Nothing to change.' })
export type WasenderSettingsRequest = z.infer<typeof wasenderSettingsRequest>

/**
 * One message a person sends from the studio's own number (0346). The server
 * finds the phone number itself from the lead, invoice, project or terms sent (0354), so this
 * can never be pointed at any number; 'test' goes to the studio's own.
 */
export const whatsappSendRequest = z.object({
  kind: z.enum(['lead', 'invoice', 'project', 'terms', 'test']),
  id: uuid.nullish(),
  text: z.string().trim().min(1, 'Write the message first.').max(4000),
  /** Keep it on the lead's timeline (off when the caller keeps it itself). */
  keep: z.boolean().default(true),
  /**
   * The follow-up in Send now this message is (kind 'lead' only). The server
   * marks it sent with the send itself, so it can never be sent, undone and
   * sent again.
   */
  sequence_send: uuid.nullish(),
}).refine((v) => v.kind === 'test' || !!v.id, { message: 'Who is it for?' })
  .refine((v) => !v.sequence_send || v.kind === 'lead', { message: 'A follow-up belongs to a lead.' })
export type WhatsappSendRequest = z.input<typeof whatsappSendRequest>

export const whatsappStatus = z.object({
  /** The plan has the way this studio is connected; not connected yet, at least Wasender (every plan, 0347). */
  entitled: z.boolean(),
  /** The plan has Meta's official number too. Missing from an API not yet on 0347: the web goes live first. */
  meta: z.boolean().default(false),
  /** The server can store a token (WHATSAPP_TOKEN_KEY is set). */
  ready: z.boolean(),
  /** "Connect with Facebook" is set up on this server. */
  embedded: z.object({ app_id: z.string(), config_id: z.string() }).nullable(),
  connection: z
    .object({
      /** 'meta' (the official Cloud API) or 'wasender' (0346). */
      provider: z.enum(['meta', 'wasender']).default('meta'),
      phone_number_id: z.string(),
      waba_id: z.string().nullable(),
      display_phone: z.string().nullable(),
      verified_name: z.string().nullable(),
      via: z.enum(['manual', 'embedded']),
      status: z.enum(['connected', 'error']),
      last_error: z.string().nullable(),
      connected_at: isoDateTime,
      templates_synced_at: isoDateTime.nullable(),
      /** For a number on the studio's own Meta app: where Meta posts, and the token its handshake echoes. */
      webhook_url: z.string(),
      verify_token: z.string(),
      has_app_secret: z.boolean(),
      new_leads: z.boolean().default(true),
    })
    .nullable(),
})
export type WhatsappStatus = z.infer<typeof whatsappStatus>

export const studioWhatsappTemplate = z.object({
  name: z.string(),
  language: z.string(),
  status: z.string(),
  category: z.string().nullable(),
  body: z.string().nullable(),
  param_count: z.number().int(),
})
export type StudioWhatsappTemplate = z.infer<typeof studioWhatsappTemplate>

/**
 * A message to the booked crew of one function (0339), from the studio's own
 * number with one of its approved templates. Each {{n}} is filled per person
 * from one of these, or a fixed word the studio types.
 */
export const crewFieldKind = z.enum(['first_name', 'name', 'function', 'date', 'time', 'venue', 'map', 'project', 'role', 'studio', 'text'])
export type CrewFieldKind = z.infer<typeof crewFieldKind>
export const crewField = z.object({ kind: crewFieldKind, text: z.string().trim().max(300).nullish() })
export type CrewField = z.infer<typeof crewField>

export const crewWhatsappSetup = z.object({
  connected: z.boolean(),
  entitled: z.boolean(),
  display_phone: z.string().nullable(),
  /** With Wasender the message is the studio's own words, no template. */
  provider: z.enum(['meta', 'wasender']).default('meta'),
  /** The words sent last time (Wasender). */
  text: z.string().nullable().default(null),
  gap: z.object({ min: z.number().int(), max: z.number().int() }),
  templates: studioWhatsappTemplate.array(),
})
export type CrewWhatsappSetup = z.infer<typeof crewWhatsappSetup>

export const crewGapRequest = z
  .object({ min: z.number().int().min(5).max(600), max: z.number().int().min(5).max(600) })
  .refine((g) => g.max >= g.min, { message: 'The longest pause cannot be shorter than the shortest.' })

export const crewSendRequest = z.object({
  shoot_id: uuid,
  /** Only these people; everyone booked on the function when left out. */
  user_ids: uuid.array().max(300).optional(),
  /** Meta: an approved template and what fills its {{n}}. */
  template_name: z.string().min(1).max(512).nullish(),
  language: z.string().min(1).max(20).nullish(),
  fields: crewField.array().max(20).default([]),
  /** Wasender: the message itself, with {{first_name}}, {{function}} ... in it. */
  text: z.string().trim().min(1).max(3000).nullish(),
}).refine((v) => !!v.text || (!!v.template_name && !!v.language), { message: 'Write the message first.' })
export type CrewSendRequest = z.infer<typeof crewSendRequest>

export const crewSendResponse = z.object({
  queued: z.number().int(),
  first_at: isoDateTime.nullable(),
  last_at: isoDateTime.nullable(),
  skipped: z.object({ name: z.string(), reason: z.string() }).array(),
})
export type CrewSendResponse = z.infer<typeof crewSendResponse>

export const crewMessage = z.object({
  id: uuid,
  shoot_id: uuid.nullable(),
  person_name: z.string().nullable(),
  status: z.enum(['queued', 'sending', 'sent', 'failed', 'cancelled']),
  send_after: isoDateTime,
  sent_at: isoDateTime.nullable(),
  error: z.string().nullable(),
  template_name: z.string().nullable(),
})
export type CrewMessage = z.infer<typeof crewMessage>
