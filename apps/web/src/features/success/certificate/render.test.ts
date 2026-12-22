import { describe, expect, it } from 'vitest'
import { DEFAULT_ST_CERTIFICATE, type StCertificateDoc } from '@ipc/contracts'
import { certBody, certDate } from './draw'
import { certData, certFileName, indiaDay, shareWords } from './render'

const doc = (name: string, issued = '2027-01-14T19:30:00.000Z'): StCertificateDoc => ({
  certificate: { id: '11111111-1111-4111-8111-111111111111', number: 'WPM-0042', code: 'K7P2QX9MAB', name, issued_at: issued, revoked_at: null },
  program_name: 'Wedding Photography Mastery',
  batch_name: 'Batch 7',
  studio: 'IPC Studios',
  verify_url: 'https://studioautopilot.in/c/K7P2QX9MAB',
  design: DEFAULT_ST_CERTIFICATE,
})

describe('a certificate, ready to draw', () => {
  it('prints the India day it was given, not the UTC one', () => {
    // 14 Jan 19:30 UTC is 15 Jan, 1 am in India.
    expect(indiaDay('2027-01-14T19:30:00.000Z')).toBe('2027-01-15')
    expect(certData(doc('Priya Nair')).issued_on).toBe('2027-01-15')
    expect(certDate('2027-01-15')).toBe('15 January 2027')
  })

  it('fills the studio\'s own sentence', () => {
    const d = certData(doc('Priya Nair'))
    expect(certBody(DEFAULT_ST_CERTIFICATE.body, d)).toBe(
      'has successfully completed Wedding Photography Mastery (Batch 7).',
    )
    expect(certBody('{name} of {studio}, on {date}. {unknown}', d)).toBe('Priya Nair of IPC Studios, on 15 January 2027. {unknown}')
  })

  it('names the file safely, whatever the script', () => {
    expect(certFileName(doc('Priya  Nair'))).toBe('certificate-priya-nair')
    expect(certFileName(doc("D'Souza, José / <b>"))).toBe('certificate-dsouza-jose-b')
    expect(certFileName(doc('प्रिया'))).toBe('certificate-wpm-0042')
  })

  it('shares the program and the check link', () => {
    expect(shareWords(doc('Priya Nair'))).toContain('https://studioautopilot.in/c/K7P2QX9MAB')
  })
})
