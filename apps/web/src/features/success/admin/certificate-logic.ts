import type { StCertificateBrief, StCertificateDesign, StCertificateDoc, StCertificateRow } from '@ipc/contracts'
import { certificateNumber, isPlaceholderName, printedName, tidyName, validPrintedName } from '@ipc/domain'
import { CERT_LOOKS, certDate } from '../certificate/draw'
import { indiaDay } from '../certificate/render'

/**
 * The certificate designer's own sums, apart from the screen so they can be
 * tested: the sample it previews, the words a chip inserts, and how an
 * uploaded picture is made small enough to live inside the design.
 */

export const SAMPLE_NAME = 'Priya Nair'
/** Never a real code: a real one has no 0 and no L. */
const SAMPLE_CODE = 'SAMPLE0000'

/** A certificate that does not exist, for the preview: "Priya Nair", WPM-0042, today. */
export function sampleDoc(input: { design: StCertificateDesign; program: string; batch: string; studio: string; origin: string; today: string }): StCertificateDoc {
  return {
    certificate: {
      id: '00000000-0000-4000-8000-000000000000',
      number: certificateNumber(input.program, 42),
      code: SAMPLE_CODE,
      name: SAMPLE_NAME,
      // Noon in India on that day, so the printed date is the same day everywhere.
      issued_at: new Date(`${input.today}T12:00:00+05:30`).toISOString(),
      revoked_at: null,
    },
    program_name: input.program,
    batch_name: input.batch,
    studio: input.studio,
    verify_url: `${input.origin}/c/${SAMPLE_CODE}`,
    design: input.design,
  }
}

/** The colour the certificate is drawn in: the studio's own, else the look's. */
export const accentOf = (design: Pick<StCertificateDesign, 'look' | 'accent'>): string => design.accent ?? CERT_LOOKS[design.look].accent

/** The words a studio can drop into the body; each is filled in for every student. */
export const BODY_WORDS = [
  { token: '{program}', label: 'Program' },
  { token: '{batch}', label: 'Batch' },
  { token: '{date}', label: 'Date' },
  { token: '{studio}', label: 'Studio' },
] as const

/** Put a word where the cursor is (over what is selected). Refused, unchanged, when it would pass `max`. */
export function insertWord(text: string, token: string, start: number, end: number, max: number): { text: string; caret: number } {
  const from = Math.max(0, Math.min(start, end, text.length))
  const to = Math.max(from, Math.min(Math.max(start, end), text.length))
  const before = text.slice(0, from)
  const after = text.slice(to)
  // A word touching its neighbours reads as one: give it room.
  const lead = before && !/\s$/.test(before) && !/[(“"']$/.test(before) ? ' ' : ''
  const trail = after && !/^[\s.,;:)!?”"']/.test(after) ? ' ' : ''
  const next = `${before}${lead}${token}${trail}${after}`
  if (next.length > max) return { text, caret: to }
  return { text: next, caret: before.length + lead.length + token.length }
}

// ── The name an admin types for a certificate ───────────────────────────

/** Said while the name typed cannot go on a certificate. The server refuses it in the same words. */
export const PRINTED_NAME_RULE = 'Type the student’s own name, in letters only: no numbers, commas or brackets, and 60 letters at most.'

/**
 * The name an admin gives a certificate, or corrects it to: as it will be
 * saved, whether it may be printed, and the sentence to show while it may
 * not. The test is the one a student's own correction is held to, so what
 * the studio saves always reads as a name on the student's phone. An empty
 * box, or one letter, is only "not yet": nothing is said.
 */
export function typedCertificateName(typed: string): { name: string; ok: boolean; why: string | null } {
  const name = tidyName(typed.normalize('NFC'))
  const ok = validPrintedName(name)
  return { name, ok, why: ok || name.length < 2 ? null : PRINTED_NAME_RULE }
}

/**
 * What the box starts with when a certificate is given by hand: the
 * student's name as it would be printed, or nothing when the list had no
 * name for them ("Student 2210" is never offered as the name to print).
 */
export const firstCertificateName = (memberName: string): string => (isPlaceholderName(memberName.trim()) ? '' : printedName(memberName))

/**
 * A certificate that was taken back, in the student's drawer: when, by whom,
 * and the reason that was typed. Taking one back asks for a reason, and the
 * next admin has to be able to read it before pressing Give back. `row` is
 * the certificate in the batch's list, which carries both (an older server,
 * or a list still loading, has neither: then only the day is said).
 */
export function takenBackWords(
  cert: Pick<StCertificateBrief, 'number' | 'revoked_at'>,
  row: Pick<StCertificateRow, 'revoke_reason' | 'revoked_by_name'> | null | undefined,
): { line: string; why: string | null } {
  const on = cert.revoked_at ? ` on ${certDate(indiaDay(cert.revoked_at))}` : ''
  const by = row?.revoked_by_name?.trim() ? ` by ${row.revoked_by_name.trim()}` : ''
  return { line: `${cert.number} was taken back${on}${by}. Its check page says it is no longer valid.`, why: row?.revoke_reason?.trim() || null }
}

// ── Making an uploaded picture small ────────────────────────────────────
export interface PictureRule {
  /** The widest it is kept, in pixels. */
  maxWidth: number
  /** The longest `data:` address the design accepts for it, with room to spare. */
  maxChars: number
  /** What it is, for the messages. */
  what: string
}
/** About 80 KB of picture. */
export const LOGO_RULE: PictureRule = { maxWidth: 800, maxChars: 108_000, what: 'logo' }
/** About 40 KB of picture. */
export const SIGNATURE_RULE: PictureRule = { maxWidth: 600, maxChars: 54_000, what: 'signature' }

export const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const

/** Why a picked file cannot be used, or null. */
export function pictureProblem(file: { type: string; size: number }): string | null {
  if (!(PICTURE_TYPES as readonly string[]).includes(file.type)) return 'Upload a PNG, JPG or WEBP picture.'
  if (file.size > 12 * 1024 * 1024) return 'That picture is over 12 MB. Pick a smaller one.'
  return null
}

/** The size to draw at: never wider than `maxWidth`, never bigger than it came. */
export function fitWidth(width: number, height: number, maxWidth: number): { width: number; height: number } {
  const scale = Math.min(1, maxWidth / Math.max(1, width))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/** The widths to try, widest first, when a picture is still too heavy: each about a sixth narrower, down to 160. */
export function widthSteps(width: number): number[] {
  const out: number[] = []
  for (let w = Math.round(width); w >= 160 && out.length < 8; w = Math.round(w * 0.82)) out.push(w)
  return out.length ? out : [Math.max(1, Math.round(width))]
}

/** Does any pixel let the paper show through? (RGBA bytes; one in four pixels is looked at.) */
export function hasAlpha(rgba: ArrayLike<number>): boolean {
  for (let i = 3; i < rgba.length; i += 16) if ((rgba[i] ?? 255) < 250) return true
  return false
}

/** Roughly how many KB a `data:` picture is. */
export const kbOf = (dataUrl: string): number => Math.round(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4 / 1024)
