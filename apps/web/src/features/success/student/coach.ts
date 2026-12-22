import { waLink } from '@ipc/domain'
import type { StStudentState } from '@ipc/contracts'
import { ownName } from './journey'
import { W } from './words'

/**
 * "Message your coach": WhatsApp to the batch's number with a sentence
 * already typed (who they are, their batch, the last four digits of their
 * number), else an email to the batch's help address. With neither there is
 * no button at all -- never a dead one.
 */
type Who = Pick<StStudentState, 'me' | 'batch_name' | 'help'>

/** The last four digits of the masked number ("XXXXXX0002" -> "0002"). */
export const lastFour = (masked: string): string => {
  const digits = masked.replace(/\D/g, '')
  return digits.length >= 4 ? digits.slice(-4) : ''
}

export function coachMessage(s: Who, about: string): string {
  return `${W.toCoach.hello(ownName(s.me), s.batch_name, lastFour(s.me.phone_masked))} ${about}`
}

export interface CoachLink {
  href: string
  by: 'whatsapp' | 'email'
}

export function coachLink(s: Who, about: string, fallbackEmail?: string | null): CoachLink | null {
  const text = coachMessage(s, about)
  const wa = waLink(s.help.whatsapp, text)
  if (wa) return { href: wa, by: 'whatsapp' }
  const email = s.help.email || fallbackEmail
  if (!email) return null
  return { href: `mailto:${email}?subject=${encodeURIComponent(W.toCoach.subject(s.batch_name))}&body=${encodeURIComponent(text)}`, by: 'email' }
}
