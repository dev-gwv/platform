import type { MouseEvent } from 'react'
import { waLink } from '@ipc/domain'

/**
 * With the studio's WhatsApp linked through WasenderAPI (0346), the WhatsApp
 * buttons open a small box that sends from the studio's own number. Without
 * it they are the plain wa.me links they always were. AppShell's
 * WhatsappSendHost says which of the two it is.
 */
export interface WhatsappTarget {
  kind: 'lead' | 'invoice' | 'project'
  id: string
  name: string | null
  phone: string | null
  text?: string
  /** False when the caller writes it on the lead's timeline itself. */
  keep?: boolean
  /** The follow-up in Send now this is: the server marks it sent with the send. */
  sequenceSend?: string
  /** After it went from the studio's number, or (without onOpened) after WhatsApp was opened instead. */
  onSent?: () => void
  /** After "Open WhatsApp instead": the person sends it by hand. */
  onOpened?: () => void
}

let direct = false
let current: WhatsappTarget | null = null
const listeners = new Set<() => void>()

export const sendBox = {
  /** Does this studio send from its own number with plain words? */
  direct: () => direct,
  setDirect: (on: boolean) => {
    direct = on
  },
  open: (t: WhatsappTarget | null) => {
    current = t
    for (const l of listeners) l()
  },
  get: () => current,
  subscribe: (l: () => void) => {
    listeners.add(l)
    return () => {
      listeners.delete(l)
    }
  },
}

/** onClick for a wa.me link: the send box when the studio's number can send, else the link as it is. */
export function fromOwnNumber(target: WhatsappTarget, otherwise?: () => void) {
  return (e: MouseEvent) => {
    // A number wa.me would not take is not one the box could send to either.
    if (!direct || !waLink(target.phone)) {
      otherwise?.()
      return
    }
    e.preventDefault()
    sendBox.open(target)
  }
}
