import type { DiamondPhoneResult } from '@ipc/contracts'

/**
 * What the IPC Diamond check says after the number is looked up (0262). Only
 * a verified member goes on to WhatsApp at the member price (owner, 14 Oct);
 * a miss offers the number again or the regular price, never a way round.
 */
/**
 * The line above the number box. It names the step that really comes next:
 * payment when plans are paid in the app (0320), WhatsApp when they are not
 * (owner, 27 Dec: the box still said WhatsApp after payments went live).
 */
export function diamondAskWords(payOnline: boolean): string {
  return payOnline
    ? "This price is only for IPC Diamond members. Type the mobile number you registered with IPC and we'll check it, then you can pay."
    : "Only IPC Diamond members can take this price to WhatsApp. Type the mobile number you registered with IPC and we'll check it."
}

export function diamondOutcomeWords(o: DiamondPhoneResult['outcome']): { ok: boolean; line: string } {
  switch (o) {
    case 'verified':
    case 'already':
      return { ok: true, line: "You're an IPC Diamond member. The member prices are yours, and your free trial runs 30 days from sign-up." }
    case 'taken':
      return { ok: false, line: 'This number already opened another studio on Studio AutoPilot. We have noted it and will sort it out with you.' }
    case 'too_many':
      return { ok: false, line: 'That was too many tries for today. Please try again tomorrow.' }
    default:
      return {
        ok: false,
        line: "We couldn't find this number on the IPC Diamond list. Try the number you registered with IPC. We have noted this one and will check it, or you can take a regular plan.",
      }
  }
}
