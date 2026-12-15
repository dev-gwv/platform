import { formatINR } from '@/shared/ui/format'

/**
 * Hide amounts: one switch, per person, that turns every rupee on the
 * studio's own screens into "₹ ••••" -- for a phone held up in front of a
 * client or the team. It lives in `users.hints.hide_amounts` (closed = hidden)
 * so it follows the person to every device; this module holds the live value
 * for the page.
 *
 * Documents (quotation, invoice, receipt, payslip, terms), public pages and
 * the messages sent to clients always use `formatINR` and are never masked.
 */
export const MASK = '₹ ••••'

let hidden = false
const listeners = new Set<() => void>()

export function amountsHidden(): boolean {
  return hidden
}

export function setAmountsHidden(next: boolean): void {
  if (next === hidden) return
  hidden = next
  for (const l of listeners) l()
}

export function subscribeAmounts(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** Rupees as the studio's screens show them: masked while amounts are hidden. */
export function screenINR(amount: number, isHidden: boolean = hidden): string {
  return isHidden ? MASK : formatINR(amount)
}

/** Rupees the short way a studio says them: ₹45K, ₹3.5L, ₹1.2Cr. */
export function shortINR(amount: number): string {
  const sign = amount < 0 ? '-' : ''
  const n = Math.abs(amount)
  if (n >= 1_00_00_000) return `${sign}₹${(n / 1_00_00_000).toFixed(1)}Cr`
  if (n >= 1_00_000) return `${sign}₹${(n / 1_00_000).toFixed(1)}L`
  if (n >= 1_000) return `${sign}₹${Math.round(n / 1_000)}K`
  return `${sign}₹${Math.round(n)}`
}

/** The short form on the studio's screens: masked while amounts are hidden. */
export function screenINRShort(amount: number, isHidden: boolean = hidden): string {
  return isHidden ? MASK : shortINR(amount)
}
