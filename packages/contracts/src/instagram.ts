import { z } from 'zod'
import { isoDateTime } from './shared/primitives'

/** The studio's own Instagram (0342): an account found at sign-in, or the one connected. */
export const instagramAccount = z.object({
  ig_user_id: z.string(),
  username: z.string().nullable(),
  page_name: z.string().nullable(),
  is_connected: z.boolean(),
  last_error: z.string().nullable(),
  connected_at: isoDateTime.nullable(),
})
export type InstagramAccount = z.infer<typeof instagramAccount>

export const instagramStatus = z.object({
  /** Switched on for this studio by the platform; off for everyone until Meta approves it. */
  entitled: z.boolean(),
  ready: z.boolean(),
  connect_url: z.string().nullable(),
  accounts: instagramAccount.array(),
})
export type InstagramStatus = z.infer<typeof instagramStatus>

export const instagramConnectRequest = z.object({ ig_user_id: z.string().regex(/^[0-9]{5,30}$/) })

/** A lead's Instagram side: null when they never wrote there. */
export const leadInstagram = z.object({
  username: z.string().nullable(),
  last_in_at: isoDateTime.nullable(),
  can_reply: z.boolean(),
})
export type LeadInstagram = z.infer<typeof leadInstagram>

/** Instagram takes at most 1,000 bytes of text in one message. */
export const INSTAGRAM_MAX_BYTES = 1000
export const instagramReplyRequest = z.object({
  text: z
    .string()
    .trim()
    .min(1)
    .refine((t) => new TextEncoder().encode(t).length <= INSTAGRAM_MAX_BYTES, 'Instagram takes about 1,000 letters in one message.'),
})
