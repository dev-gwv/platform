import type { StCertificateBrief } from '@ipc/contracts'
import { printedAs } from './journey'

/**
 * What this phone remembers about a certificate: that the graduation moment
 * has been shown for it, and that the student has said their name on it is
 * right. Kept by the certificate's code, so a certificate given again after
 * being taken back is a new one.
 */
const key = (what: 'seen' | 'name-ok', code: string) => `success-cert-${what}:${code}`

const has = (k: string): boolean => {
  try {
    return localStorage.getItem(k) === '1'
  } catch {
    return false
  }
}
const set = (k: string): void => {
  try {
    localStorage.setItem(k, '1')
  } catch {
    /* a private window: it is asked again next time */
  }
}

export const momentSeen = (code: string): boolean => has(key('seen', code))
export const markMomentSeen = (code: string): void => set(key('seen', code))
export const nameConfirmed = (code: string): boolean => has(key('name-ok', code))
export const markNameConfirmed = (code: string): void => set(key('name-ok', code))

const FRESH_MS = 14 * 86_400_000

/** The graduation moment opens once: for a certificate that stands, given in the last 14 days, not yet seen on this phone. */
export function shouldCelebrate(c: StCertificateBrief | null | undefined, now: number, seen: (code: string) => boolean): boolean {
  if (!c || c.revoked_at) return false
  const age = now - new Date(c.issued_at).getTime()
  return age < FRESH_MS && !seen(c.code)
}

/**
 * Does the moment draw the certificate itself? Only with a name on it. One
 * still printed with the list's stand-in ("Student 2210") shows the small
 * blank one: its own page asks for the name first. Any other name is the one
 * on it, as a coach wrote it too, and is drawn.
 */
export const momentDrawsCertificate = (c: Pick<StCertificateBrief, 'name'> | null | undefined): boolean => !!c && printedAs(c.name) !== null
