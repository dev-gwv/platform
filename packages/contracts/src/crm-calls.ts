import { z } from 'zod'
import { AFTER_CALL_OUTCOMES } from '@ipc/domain'
import { uuid, isoDate, isoDateTime } from './shared/primitives'
import { crmLead } from './crm'

/**
 * Today's calls (0201): the caller's open leads, most owed first, each with
 * the reason it is on the list.
 */
export const callQueueScope = z.enum(['mine', 'all'])
export type CallQueueScope = z.infer<typeof callQueueScope>

export const callQueueItem = z.object({
  id: uuid,
  name: z.string().nullable(),
  phone: z.string().nullable(),
  event_type: z.string().nullable(),
  event_date: isoDate.nullable(),
  city: z.string().nullable(),
  status: z.string(),
  quality: z.string().nullable(),
  follow_up_at: isoDateTime.nullable(),
  last_contacted_at: isoDateTime.nullable(),
  last_call_outcome: z.string().nullable(),
  call_attempts: z.number().int(),
  assigned_to: uuid.nullable(),
  priority: z.number().int(),
  reason: z.string(),
})
export type CallQueueItem = z.infer<typeof callQueueItem>

/** "My day" (0205): what one caller did today, and the leads they worked. */
export const dayLeadLine = z.object({
  id: uuid,
  name: z.string().nullable(),
  phone: z.string().nullable(),
  last_type: z.string(),
  last_outcome: z.string().nullable(),
  last_note: z.string().nullable(),
  last_at: isoDateTime,
  next_at: isoDateTime.nullable(),
})
export type DayLeadLine = z.infer<typeof dayLeadLine>

export const dayReport = z.object({
  user_id: uuid,
  day: isoDate,
  calls_made: z.number().int(),
  calls_answered: z.number().int(),
  messages: z.number().int(),
  follow_ups_done: z.number().int(),
  leads_moved: z.number().int(),
  quotes_sent: z.number().int(),
  booked: z.number().int(),
  leads_touched: z.number().int(),
  overdue_left: z.number().int(),
  due_today_left: z.number().int(),
  lead_lines: dayLeadLine.array(),
})
export type DayReport = z.infer<typeof dayReport>

/** One row per caller, for owners and managers. */
export const dayReportRow = z.object({
  user_id: uuid,
  user_name: z.string(),
  calls_made: z.number().int(),
  calls_answered: z.number().int(),
  messages: z.number().int(),
  quotes_sent: z.number().int(),
  booked: z.number().int(),
  leads_touched: z.number().int(),
  overdue_left: z.number().int(),
})
export type DayReportRow = z.infer<typeof dayReportRow>

/**
 * After a call, one sheet (CRM step 2): POST /crm/leads/:id/after-call writes
 * the call, its note, the lead's labels, the stage move / Lost / Book it and
 * the next step in one transaction. `id` is made by the browser and becomes
 * the call row's id, so a second press of Save changes nothing.
 */
export const afterCallOutcome = z.enum(AFTER_CALL_OUTCOMES)

export const afterCallRequest = z
  .object({
    id: uuid,
    outcome: afterCallOutcome,
    /** Seconds on the phone, measured or typed. */
    duration_s: z.number().int().min(0).max(86_400).nullable().optional(),
    /** When the dial was tapped. */
    dialed_at: isoDateTime.optional(),
    note: z.string().trim().max(8000).optional(),
    /** The labels the lead carries after this call (the whole set). Omit to leave them. */
    tag_ids: uuid.array().max(50).optional(),
    /** The next step; null clears it, absent leaves it alone. */
    next_at: isoDateTime.nullable().optional(),
    /** Not interested: why. */
    lost_reason: z.string().trim().max(500).optional(),
    /** Booked: money received there and then (money access only). */
    advance: z.number().finite().nonnegative().max(1e10).optional(),
  })
  .refine((v) => v.outcome !== 'not_interested' || (v.lost_reason ?? '').length >= 3, {
    message: 'Pick why it was lost.',
    path: ['lost_reason'],
  })
  .refine((v) => !(v.outcome === 'call_back' || v.outcome === 'not_now') || !!v.next_at, {
    message: 'Pick when to call again.',
    path: ['next_at'],
  })
export type AfterCallRequest = z.infer<typeof afterCallRequest>

export const afterCallResponse = z.object({
  lead: crmLead,
  /** The call row (the request's id). */
  activity_id: uuid,
  /** Booked: the new project. */
  project_id: uuid.nullable(),
  /** True when this id was saved before and nothing was done again. */
  replay: z.boolean(),
})
export type AfterCallResponse = z.infer<typeof afterCallResponse>
