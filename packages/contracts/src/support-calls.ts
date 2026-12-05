import { z } from 'zod'

/**
 * Support call bookings and their WhatsApp messages (0280).
 *
 * `supportCallNotice` is the one shape every booking takes on its way in --
 * from the support calls calendar (lib/support-calendar.ts) or a sample; the
 * rest is the Platform -> Support calls page, which only platform admins open.
 */

export const supportCallNoticeKind = z.enum(['booking.created', 'booking.rescheduled', 'booking.cancelled'])
export type SupportCallNoticeKind = z.infer<typeof supportCallNoticeKind>

const text = (max: number) => z.string().trim().max(max)

export const supportCallNotice = z.object({
  /** Unique per notice. A notice sent again with the same id is ignored. */
  id: text(200).min(1),
  event: supportCallNoticeKind,
  booking: z.object({
    /** The booking's own id; a reschedule keeps it. */
    id: text(200).min(1),
    start: z.string().datetime({ offset: true }),
    end: z.string().datetime({ offset: true }).nullish(),
    timezone: text(64).nullish(),
    event_type: text(120).nullish(),
    meeting_url: z.string().trim().url().max(1000).nullish(),
    notes: text(2000).nullish(),
    invitee: z.object({
      name: text(200).default(''),
      email: z.string().trim().max(320).nullish(),
      phone: text(40).nullish(),
      /** They ticked "remind me on WhatsApp". Without it nothing goes to their phone. */
      whatsapp_ok: z.boolean().default(false),
    }),
    utm: z
      .object({
        source: text(200).nullish(),
        medium: text(200).nullish(),
        campaign: text(200).nullish(),
        content: text(200).nullish(),
        term: text(200).nullish(),
      })
      .partial()
      .nullish(),
    /** The page the booking was made from (the embed's `parent`). */
    parent: text(1000).nullish(),
  }),
})
export type SupportCallNotice = z.infer<typeof supportCallNotice>

const templateName = z
  .string()
  .trim()
  .regex(/^[a-z0-9_]{1,512}$/, 'A template name is lowercase letters, numbers and _, as in Meta.')

/** The switches and numbers. Everything starts off. */
export const supportWhatsappSettings = z.object({
  official_on: z.boolean(),
  bot_on: z.boolean(),
  /** The support team's own numbers, digits with the country code first. */
  team_numbers: z.array(z.string().regex(/^\d{10,15}$/, 'A number is 10 to 15 digits, country code first.')).max(10),
  group_jid: z.string().regex(/^[\d-]+@g\.us$/, 'Pick the group from the list.').nullable(),
  group_name: z.string().max(200).nullable(),
  hourly_cap: z.number().int().min(1).max(60),
  daily_cap: z.number().int().min(1).max(300),
  daily_summary: z.boolean(),
  tpl_booked: templateName,
  tpl_reminder: templateName,
  tpl_cancelled: templateName,
  tpl_team: templateName,
  /** A follow-up after the call (0301), once the official API is connected. */
  tpl_followup: templateName,
  /** 0304: studios write to the official number and the assistant answers what it can. */
  chat_on: z.boolean().default(false),
  /**
   * 0310: the group bot's own number also writes to whoever booked -- once on
   * booking, once ten minutes into the call if no note is on the ticket -- so
   * the chat is ready on that WhatsApp when a call is missed.
   */
  bot_dm_on: z.boolean().default(false),
  /**
   * 0312: the owner taps Missed on a ticket and the person who booked gets the
   * booking page on WhatsApp (they ticked it), then once more a day later.
   */
  missed_on: z.boolean().default(false),
  tpl_missed: templateName.default('support_call_missed'),
})
export type SupportWhatsappSettings = z.infer<typeof supportWhatsappSettings>

/** The bot's connection, as the wa-bot container reports it. */
export const supportBotStatus = z.object({
  /** off: no bot on this server; open: linked and posting. */
  state: z.enum(['off', 'unreachable', 'connecting', 'qr', 'open', 'logged_out']),
  /** The QR to scan with the spare phone while state is 'qr'. */
  qr: z.string().nullable().default(null),
  /** The linked number, once open. */
  me: z.string().nullable().default(null),
  sent_last_hour: z.number().int().default(0),
  sent_today: z.number().int().default(0),
})
export type SupportBotStatus = z.infer<typeof supportBotStatus>

export const supportCallBookingRow = z.object({
  id: z.string(),
  status: z.enum(['booked', 'rescheduled', 'cancelled']),
  starts_at: z.string(),
  name: z.string(),
  studio_name: z.string().nullable(),
  whatsapp_ok: z.boolean(),
  has_phone: z.boolean(),
})

export const supportCallMessageRow = z.object({
  id: z.string(),
  channel: z.enum(['official', 'group', 'bot']),
  audience: z.enum(['booker', 'team', 'group']),
  /** Masked: the last four digits only. */
  to: z.string().nullable(),
  what: z.string(),
  status: z.enum(['queued', 'sending', 'sent', 'failed', 'skipped']),
  last_error: z.string().nullable(),
  send_after: z.string(),
  sent_at: z.string().nullable(),
})
export type SupportCallMessageRow = z.infer<typeof supportCallMessageRow>

export const supportCalendar = z.object({
  slot: z.number().int(),
  name: z.string().nullable(),
  booking_url: z.string().nullable(),
  address: z.string().nullable(),
  checked_at: z.string().nullable(),
  error: z.string().nullable(),
  upcoming: z.number().int(),
})
export type SupportCalendar = z.infer<typeof supportCalendar>

/** A Google appointment schedule's booking page, or any https page; never the old booking app. */
const bookingPage = z
  .string()
  .trim()
  .max(500)
  .refine((v) => v === '' || /^https:\/\/\S+$/.test(v), 'Paste the booking page’s https:// link.')
  .transform((v) => v || null)

/** Saving one person's calendar. `ical_url` left out keeps the address as it is. */
export const saveSupportCalendarRequest = z.object({
  name: z.string().trim().max(60).transform((v) => v || null),
  booking_url: bookingPage,
  ical_url: z.string().trim().max(2000).nullable().optional(),
})
export type SaveSupportCalendarRequest = z.infer<typeof saveSupportCalendarRequest>

export const supportWhatsappOverview = z.object({
  settings: supportWhatsappSettings,
  /** Whether the server holds what each part needs. */
  ready: z.object({ official_api: z.boolean(), bot_secret: z.boolean() }),
  /**
   * The people who take support calls (0290), one Google Calendar each: the
   * name on the chooser, the appointment schedule's booking page, the masked
   * iCal address, last read, why it failed, and calls ahead.
   */
  calendars: z.array(supportCalendar),
  bot: supportBotStatus,
  bookings: z.array(supportCallBookingRow),
  messages: z.array(supportCallMessageRow),
})
export type SupportWhatsappOverview = z.infer<typeof supportWhatsappOverview>

export const supportBotGroup = z.object({ jid: z.string(), name: z.string(), size: z.number().int() })
export type SupportBotGroup = z.infer<typeof supportBotGroup>

// ── support tickets (0300): one per booked call, kept by the assistant ──────

export const SUPPORT_TICKET_STATUSES = ['booked', 'open', 'waiting_us', 'waiting_them', 'solved', 'cancelled'] as const
export const supportTicketStatus = z.enum(SUPPORT_TICKET_STATUSES)
export type SupportTicketStatus = z.infer<typeof supportTicketStatus>

export const SUPPORT_TICKET_KINDS = ['training', 'bug', 'billing', 'feature', 'other'] as const
export const supportTicketKind = z.enum(SUPPORT_TICKET_KINDS)
export type SupportTicketKind = z.infer<typeof supportTicketKind>

/** How each status and kind reads on screen. */
export const SUPPORT_TICKET_STATUS_LABEL: Record<SupportTicketStatus, string> = {
  booked: 'Call booked',
  open: 'Open',
  waiting_us: 'Waiting on you',
  waiting_them: 'Waiting on them',
  solved: 'Solved',
  cancelled: 'Cancelled',
}
export const SUPPORT_TICKET_KIND_LABEL: Record<SupportTicketKind, string> = {
  training: 'Showing how',
  bug: 'Bug',
  billing: 'Plan & billing',
  feature: 'Feature request',
  other: 'Other',
}

/** 0318: what a Book a support call form is about, and how soon it is needed. */
export const SUPPORT_REQUEST_TOPICS = ['setup', 'leads', 'projects', 'shoots', 'money', 'photos', 'plan', 'broken', 'other'] as const
export const supportRequestTopic = z.enum(SUPPORT_REQUEST_TOPICS)
export type SupportRequestTopic = z.infer<typeof supportRequestTopic>
export const SUPPORT_REQUEST_TOPIC_LABEL: Record<SupportRequestTopic, string> = {
  setup: 'Setting up',
  leads: 'Leads',
  projects: 'Projects & quotations',
  shoots: 'Shoots & team',
  money: 'Money & invoices',
  photos: 'Photo sharing',
  plan: 'Plan & billing',
  broken: 'Something is broken',
  other: 'Other',
}
export const SUPPORT_REQUEST_URGENCIES = ['later', 'today', 'blocking'] as const
export const supportRequestUrgency = z.enum(SUPPORT_REQUEST_URGENCIES)
export type SupportRequestUrgency = z.infer<typeof supportRequestUrgency>
export const SUPPORT_REQUEST_URGENCY_LABEL: Record<SupportRequestUrgency, string> = {
  later: 'Can wait',
  today: 'Today',
  blocking: 'Blocking my work',
}

/** Something the studio was to do that its own data shows once done (0301). */
export const SUPPORT_TICKET_WATCHES = ['project', 'invoice', 'team', 'lead', 'shoot', 'client', 'gallery', 'plan'] as const
export const supportTicketWatch = z.enum(SUPPORT_TICKET_WATCHES)
export type SupportTicketWatch = z.infer<typeof supportTicketWatch>
export const SUPPORT_TICKET_WATCH_LABEL: Record<SupportTicketWatch, string> = {
  project: 'make a project',
  invoice: 'make an invoice',
  team: 'add their team',
  lead: 'add a lead',
  shoot: 'add a shoot day',
  client: 'add a client',
  gallery: 'make a photo gallery',
  plan: 'buy or renew their plan',
}

export const supportTicket = z.object({
  id: z.string(),
  status: supportTicketStatus,
  kind: supportTicketKind.nullable(),
  starts_at: z.string(),
  ends_at: z.string().nullable(),
  name: z.string(),
  email: z.string().nullable(),
  studio_name: z.string().nullable(),
  company_id: z.string().nullable(),
  meeting_url: z.string().nullable(),
  booking_notes: z.string().nullable(),
  brief: z.string().nullable(),
  transcript: z.string().nullable(),
  summary: z.string().nullable(),
  next_action: z.string().nullable(),
  due_on: z.string().nullable(),
  solved_at: z.string().nullable(),
  updated_at: z.string(),
  /** 0301: what the studio was to do, watched in its data; 'assistant' when it closed itself. */
  watch: supportTicketWatch.nullable(),
  closed_by: z.string().nullable(),
  /** 0301: the follow-up message to the studio, and how it went. */
  followup: z.string().nullable(),
  followup_sent_at: z.string().nullable(),
  followup_via: z.enum(['whatsapp_link', 'official', 'copied']).nullable(),
  issue_opened_at: z.string().nullable(),
  /** A bug's GitHub issue, opened prefilled from the ticket (no studio phone or email in it). */
  issue_url: z.string().nullable(),
  /** The number to message: the booking's, else the studio owner's. Digits, country code first. */
  contact_phone: z.string().nullable(),
  /** The official API is connected and switched on, so a follow-up can go from our number. */
  official_ready: z.boolean(),
  /** 0304: 'chat' when the studio wrote on WhatsApp; a booked call joins it. */
  source: z.enum(['call', 'chat', 'form']).default('call'),
  /** A booked call is on this ticket (always, for a call ticket). */
  has_call: z.boolean().default(true),
  /** Why the assistant handed it to the owner ('Asked for a person', 'Money'). */
  escalate_why: z.string().nullable().default(null),
  /** The studio's last WhatsApp message: a free reply is allowed for 24 hours after it. */
  last_in_at: z.string().nullable().default(null),
  /** 0312: when the owner marked the call missed, and what the WhatsApp reminder did. */
  missed_at: z.string().nullable().default(null),
  missed_reminder: z.enum(['queued', 'sending', 'sent', 'failed', 'skipped']).nullable().default(null),
  missed_reminder_why: z.string().nullable().default(null),
  /** The person ticked WhatsApp on the booking page. */
  whatsapp_ok: z.boolean().default(false),
  /** The words for the owner's own WhatsApp when our number cannot send. */
  missed_text: z.string().nullable().default(null),
  /** 0318: what they said on the Book a support call form. */
  topic: supportRequestTopic.nullable().default(null),
  urgency: supportRequestUrgency.nullable().default(null),
  form_page: z.string().nullable().default(null),
  problem: z.string().nullable().default(null),
  language: z.enum(['en', 'hi']).nullable().default(null),
  has_screenshot: z.boolean().default(false),
  asked_at: z.string().nullable().default(null),
})
export type SupportTicket = z.infer<typeof supportTicket>

/** 0318: what the Book a support call form sends. The studio, person and plan are the session's. */
export const supportRequest = z.object({
  topic: supportRequestTopic,
  problem: z.string().trim().min(5, 'Tell us the problem in a few words.').max(2000),
  page: z.string().trim().max(300).nullable().default(null),
  urgency: supportRequestUrgency,
  phone: z.string().trim().max(20).nullable().default(null),
  language: z.enum(['en', 'hi']).default('en'),
  screenshot_file_id: z.string().uuid().nullable().default(null),
})
export type SupportRequest = z.infer<typeof supportRequest>

/** One WhatsApp message on a chat ticket (0304). */
export const supportTicketMessage = z.object({
  id: z.string(),
  dir: z.enum(['in', 'out']),
  author: z.enum(['studio', 'ai', 'owner', 'system']),
  body: z.string(),
  status: z.enum(['sent', 'failed']),
  error: z.string().nullable(),
  created_at: z.string(),
})
export type SupportTicketMessage = z.infer<typeof supportTicketMessage>

/** The owner's reply to a studio, sent from the official number. */
export const supportChatReplyRequest = z.object({ text: z.string().trim().min(1).max(3000) })

/** What the owner said after the call, typed instead of spoken. */
export const supportTicketNoteRequest = z.object({ text: z.string().trim().min(3, 'Say a few words about the call.').max(8000) })

/** Changing a ticket by hand: any of these. */
export const updateSupportTicketRequest = z.object({
  status: supportTicketStatus.optional(),
  kind: supportTicketKind.nullable().optional(),
  summary: z.string().trim().max(4000).nullable().optional(),
  next_action: z.string().trim().max(1000).nullable().optional(),
  due_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
})
export type UpdateSupportTicketRequest = z.infer<typeof updateSupportTicketRequest>

/** Sending the follow-up: a WhatsApp link (the owner presses Send), the official API, or copied. */
export const supportTicketFollowupRequest = z.object({
  text: z.string().trim().min(5).max(3000),
  via: z.enum(['whatsapp_link', 'official', 'copied']),
})

/** 0312: mark a call missed (sends the booking page), or take it back. */
export const supportTicketMissedRequest = z.object({ missed: z.boolean() })
