/**
 * The small rules of the sign-in screen, pure so they can be tested: what a
 * typed or pasted number means, where a link was heading, and what a join
 * code looks like.
 */

/** The ten digits of whatever was typed or pasted: "+91 98765 43210", "098765 43210" and "9876543210" are one number. */
export function mobileDigits(raw: string): string {
  let d = raw.replace(/\D/g, '').replace(/^0+/, '')
  if (d.length >= 12 && d.startsWith('91')) d = d.slice(2)
  return d.slice(0, 10)
}

/** As it is shown in the box: "98765 43210". */
export const mobileShown = (digits: string): string => (digits.length > 5 ? `${digits.slice(0, 5)} ${digits.slice(5)}` : digits)

/** `typing`: fewer than ten digits. `bad`: ten digits that are not an Indian mobile. */
export function mobileState(digits: string): 'empty' | 'typing' | 'ready' | 'bad' {
  if (!digits) return 'empty'
  if (digits.length < 10) return 'typing'
  return /^[6-9]\d{9}$/.test(digits) ? 'ready' : 'bad'
}

/** A join code from `?j=`: letters and digits only, as the server stores it; null when it is not one. */
export function joinCodeOf(raw: string | null | undefined): string | null {
  const code = (raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
  return code.length >= 4 && code.length <= 40 ? code : null
}

/** Where a link was heading before it met the sign-in page: only ever a page of the student app. */
export function safeNext(raw: string | null | undefined): string | null {
  if (!raw) return null
  if (!/^\/success\/app(\/[A-Za-z0-9\-_/]*)?$/.test(raw) || raw.includes('//')) return null
  return raw
}

/** A name as it is sent: spaces tidied. */
export const tidyName = (raw: string): string => raw.replace(/\s+/g, ' ').trim()
