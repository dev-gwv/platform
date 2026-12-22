import { describe, expect, it } from 'vitest'
import { DEFAULT_ST_CERTIFICATE, stCertificateDoc } from '@ipc/contracts'
import { indiaDay } from '../certificate/render'
import {
  accentOf,
  firstCertificateName,
  fitWidth,
  hasAlpha,
  insertWord,
  kbOf,
  LOGO_RULE,
  pictureProblem,
  PRINTED_NAME_RULE,
  sampleDoc,
  SIGNATURE_RULE,
  takenBackWords,
  typedCertificateName,
  widthSteps,
} from './certificate-logic'

describe("the designer's sample certificate", () => {
  const doc = sampleDoc({ design: DEFAULT_ST_CERTIFICATE, program: 'Wedding Photography Mastery', batch: 'Batch 7', studio: 'Asha Wedding Films', origin: 'https://app.test', today: '2026-12-22' })

  it('is Priya Nair, number 42 of the program, today', () => {
    expect(doc.certificate.name).toBe('Priya Nair')
    expect(doc.certificate.number).toBe('WPM-0042')
    expect(indiaDay(doc.certificate.issued_at)).toBe('2026-12-22')
    expect(doc.verify_url).toBe('https://app.test/c/SAMPLE0000')
  })

  it('is a certificate the drawing code accepts', () => {
    expect(stCertificateDoc.safeParse(doc).success).toBe(true)
  })

  it("draws in the studio's colour, else the look's own", () => {
    expect(accentOf({ look: 'classic', accent: null })).toBe('#b8892b')
    expect(accentOf({ look: 'royal', accent: null })).toBe('#d4af6a')
    expect(accentOf({ look: 'modern', accent: '#0f766e' })).toBe('#0f766e')
  })
})

describe('the name an admin types for a certificate', () => {
  it('is saved tidied, and only when it may be printed', () => {
    expect(typedCertificateName('  Priya   Shah-Nair ')).toEqual({ name: 'Priya Shah-Nair', ok: true, why: null })
    expect(typedCertificateName("Dr. Anne-Marie D'Souza")).toMatchObject({ ok: true, why: null })
    expect(typedCertificateName('प्रिया नायर')).toMatchObject({ ok: true })
    // A text-direction mark a paste brought along is taken out, not held against the name.
    expect(typedCertificateName('\u202bPriya Shah\u202c')).toEqual({ name: 'Priya Shah', ok: true, why: null })
  })

  it('says why in a sentence when it may not, the sentence the server would answer', () => {
    expect(PRINTED_NAME_RULE).toBe('Type the student’s own name, in letters only: no numbers, commas or brackets, and 60 letters at most.')
    // A comma, a bracket or a digit read as "no name yet" on the student's phone, who could then replace it.
    for (const bad of ['Priya Shah (Topper)', 'Priya Shah, Gold', 'Priya 2', 'Student 2210', 'Student', 'x'.repeat(61)]) {
      expect(typedCertificateName(bad), bad).toMatchObject({ ok: false, why: PRINTED_NAME_RULE })
    }
    // Still being typed: the box is amber and the button off, and nothing is said yet.
    for (const early of ['', ' ', 'P']) expect(typedCertificateName(early), early).toMatchObject({ ok: false, why: null })
  })

  it('starts from the student’s name as it would be printed, and from nothing when the list had none for them', () => {
    expect(firstCertificateName('PRIYA SHAH')).toBe('Priya Shah')
    expect(firstCertificateName('Anne-Marie D’Souza')).toBe('Anne-Marie D’Souza')
    expect(firstCertificateName('Student 2210')).toBe('')
    expect(firstCertificateName('Student')).toBe('')
    // A name that cannot be printed as it stands is shown, so the admin sees what to change.
    expect(firstCertificateName('Priya Shah (Batch 7)')).toBe('Priya Shah (Batch 7)')
    expect(typedCertificateName(firstCertificateName('Priya Shah (Batch 7)')).why).toBe(PRINTED_NAME_RULE)
  })
})

describe('a word chip in the body', () => {
  it('goes where the cursor is, with room around it', () => {
    expect(insertWord('has completed .', '{program}', 14, 14, 300)).toEqual({ text: 'has completed {program}.', caret: 23 })
    expect(insertWord('has completed', '{program}', 13, 13, 300)).toEqual({ text: 'has completed {program}', caret: 23 })
    expect(insertWord('', '{batch}', 0, 0, 300)).toEqual({ text: '{batch}', caret: 7 })
    expect(insertWord('of ({batch})', '{date}', 3, 3, 300).text).toBe('of {date} ({batch})')
  })

  it('replaces what is selected', () => {
    expect(insertWord('has completed THE COURSE today', '{program}', 14, 24, 300)).toEqual({ text: 'has completed {program} today', caret: 23 })
  })

  it('is refused when the body would grow too long', () => {
    expect(insertWord('x'.repeat(295), '{program}', 295, 295, 300)).toEqual({ text: 'x'.repeat(295), caret: 295 })
  })
})

describe('making an uploaded picture small', () => {
  it('takes the three kinds a design can hold', () => {
    expect(pictureProblem({ type: 'image/png', size: 1000 })).toBeNull()
    expect(pictureProblem({ type: 'image/webp', size: 1000 })).toBeNull()
    expect(pictureProblem({ type: 'image/svg+xml', size: 1000 })).toBe('Upload a PNG, JPG or WEBP picture.')
    expect(pictureProblem({ type: 'image/jpeg', size: 13 * 1024 * 1024 })).toContain('over 12 MB')
  })

  it('never draws wider than the rule, or bigger than it came', () => {
    expect(fitWidth(4000, 2000, LOGO_RULE.maxWidth)).toEqual({ width: 800, height: 400 })
    expect(fitWidth(300, 100, SIGNATURE_RULE.maxWidth)).toEqual({ width: 300, height: 100 })
    expect(fitWidth(1200, 1, 600)).toEqual({ width: 600, height: 1 })
  })

  it('tries narrower widths, widest first, and stops at a readable size', () => {
    const steps = widthSteps(800)
    expect(steps[0]).toBe(800)
    expect(steps.every((w, i) => i === 0 || w < steps[i - 1]!)).toBe(true)
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(160)
    expect(widthSteps(120)).toEqual([120])
  })

  it('sees whether a picture has a clear background', () => {
    const solid = new Uint8ClampedArray(64).fill(255)
    expect(hasAlpha(solid)).toBe(false)
    const clear = new Uint8ClampedArray(64).fill(255)
    clear[19] = 0
    expect(hasAlpha(clear)).toBe(true)
  })

  it("keeps inside what the design's contract accepts", () => {
    // The contract takes 60,000 and 115,000 characters; the targets leave room.
    expect(SIGNATURE_RULE.maxChars).toBeLessThan(60_000)
    expect(LOGO_RULE.maxChars).toBeLessThan(115_000)
    expect(kbOf(`data:image/png;base64,${'A'.repeat(54_000)}`)).toBeLessThanOrEqual(40)
    expect(kbOf(`data:image/png;base64,${'A'.repeat(108_000)}`)).toBeLessThanOrEqual(80)
  })
})

describe('a certificate that was taken back', () => {
  // 21 Dec, 8 pm UTC is 22 Dec in India.
  const cert = { number: 'ZVOP-0029', revoked_at: '2026-12-21T20:00:00.000Z' }

  it('says when, by whom and why, so the next admin can read it before giving it back', () => {
    expect(takenBackWords(cert, { revoke_reason: ' Given by mistake, fee is pending ', revoked_by_name: 'Asha' })).toEqual({
      line: 'ZVOP-0029 was taken back on 22 December 2026 by Asha. Its check page says it is no longer valid.',
      why: 'Given by mistake, fee is pending',
    })
  })

  it('says only the day when the server sends neither, or the list has not loaded', () => {
    const plain = { line: 'ZVOP-0029 was taken back on 22 December 2026. Its check page says it is no longer valid.', why: null }
    expect(takenBackWords(cert, { revoke_reason: null, revoked_by_name: null })).toEqual(plain)
    expect(takenBackWords(cert, undefined)).toEqual(plain)
    expect(takenBackWords(cert, { revoke_reason: '  ', revoked_by_name: '' })).toEqual(plain)
  })
})
