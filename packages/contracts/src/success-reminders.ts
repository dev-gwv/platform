import { z } from 'zod'
import { uuid, isoDateTime } from './shared/primitives'
import { stReminderSwitches } from './success'

/**
 * WhatsApp reminders to Success Tracker students (part 3, 0349), from the
 * studio's own number through WasenderAPI. The audience, the numbers and the
 * words are all made on the server: a page only says which reminder.
 */

export const stReminderKind = z.enum(['class', 'assignment', 'at_risk'])
export type StReminderKind = z.infer<typeof stReminderKind>

/**
 * Why reminders cannot be sent, when they cannot:
 *   no_number    the studio has not connected a WhatsApp number
 *   official     its number is Meta's official one (reminders need a Wasender number)
 *   plan         the studio's plan has ended
 *   not_sending  its Wasender number is not linked just now; `reason` says what Wasender said
 */
export const stReminderWhy = z.enum(['no_number', 'official', 'plan', 'not_sending'])

export const stReminderRow = z.object({
  member_id: uuid,
  kind: stReminderKind,
  /** The mission (class), the assignment, or the batch (at risk) it was about. */
  target_id: uuid.nullable(),
  status: z.enum(['queued', 'sending', 'sent', 'failed']),
  at: isoDateTime,
  /** Why it did not go, in plain words; null when it went or still waits. */
  why: z.string().nullable(),
})
export type StReminderRow = z.infer<typeof stReminderRow>

export const stReminderState = z.object({
  /** Send can be pressed. */
  available: z.boolean(),
  why: stReminderWhy.nullable(),
  reason: z.string().nullable(),
  /** The number they go from, as the studio knows it. */
  number: z.string().nullable(),
  /** The studio's own pause between two messages, in seconds. */
  pause: z.object({ min: z.number().int(), max: z.number().int() }),
  auto: stReminderSwitches,
  /** Today, India time, for the whole studio: the day's limit is the studio's. */
  today: z.object({
    sent: z.number().int(),
    waiting: z.number().int(),
    did_not_go: z.number().int(),
    /** Left out by themselves because the day's limit was reached. */
    left_out: z.number().int(),
    limit: z.number().int(),
  }),
  /** This batch's reminders of the last 24 hours, newest first. */
  recent: z.array(stReminderRow),
})
export type StReminderState = z.infer<typeof stReminderState>

export const stRemindRequest = z
  .object({
    kind: stReminderKind,
    mission_id: uuid.nullish(),
    assignment_id: uuid.nullish(),
    /** Only these students of the audience; left out = everyone in it. */
    member_ids: z.array(uuid).max(300).nullish(),
    /** Send nothing: answer what a Send would do. */
    dry: z.boolean().default(false),
  })
  .refine((v) => v.kind !== 'class' || !!v.mission_id, { message: 'Which class?' })
  .refine((v) => v.kind !== 'assignment' || !!v.assignment_id, { message: 'Which assignment?' })
export type StRemindRequest = z.input<typeof stRemindRequest>

export const stRemindResponse = z.object({
  /** Lined up (or, on a dry run, that would be). */
  queued: z.number().int(),
  /** Already reminded about this today. */
  already: z.number().int(),
  /** Who is left out and why, in words for the admin. Never shown to a student. */
  left_out: z.array(z.object({ name: z.string(), reason: z.string() })),
  /** The message the first student gets; null when nobody would get one. */
  sample: z.string().nullable(),
  first_at: isoDateTime.nullable(),
  last_at: isoDateTime.nullable(),
})
export type StRemindResponse = z.infer<typeof stRemindResponse>

/** Stop the rest: of one kind, and of one class or assignment when the page says which. */
export const stRemindCancelRequest = z.object({
  kind: stReminderKind.nullish(),
  mission_id: uuid.nullish(),
  assignment_id: uuid.nullish(),
})
export type StRemindCancelRequest = z.input<typeof stRemindCancelRequest>
export const stRemindCancelResponse = z.object({ stopped: z.number().int() })
