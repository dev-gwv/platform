import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { stCertificateDesign, type StCertificateDoc, type StStudentState } from '@ipc/contracts'
import { RealCertificate } from '@/routes/certificate-check'
import { studentKeys } from '../student-api'
import { HeldCertificate } from './CertificatePage'
import { NextStepCard } from './HomePage'
import { JourneyCard } from './JourneyCard'
import { WhoCard } from './MePage'
import { LiveCard } from './MissionPages'
import { CheckBlock } from './WorkCards'
import { certificate, graduation, ist, istMs, mission, state, sub } from './test-state'

const NOW = istMs('2026-12-22', '18:00')
/** What a person would read, tags gone. */
const words = (el: ReactElement) => renderToStaticMarkup(el).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

describe('the journey card', () => {
  it('keeps Points and Live classes when the certificate was taken back', () => {
    const back = state({ graduation: graduation({ certificate: certificate({ revoked_at: ist('2026-12-21') }) }) })
    const card = words(<JourneyCard s={back} now={NOW} />)
    expect(card).toContain('Your coach has taken back your certificate.')
    expect(card).toContain('7,650 Points')
    expect(card).toContain('8 of 9 Live classes')
    expect(card).toContain('Message your coach')
  })

  it('greets a student by their name, and one still called "Student 2210" without it', () => {
    expect(words(<JourneyCard s={state()} now={NOW} />)).toContain('Hi Priya')
    const unnamed = state({ me: { name: 'Student 2210', first_name: 'Student', initials: 'S', phone_masked: 'XXXXXX2210' } })
    const card = words(<JourneyCard s={unnamed} now={NOW} />)
    expect(card).toContain('Hello')
    expect(card).not.toContain('Hi Student')
    // Graduated: the small certificate is not drawn with the placeholder either.
    const done = { ...unnamed, graduation: graduation({ done: 12, left: 0, pct: 100, certificate: certificate({ name: 'Student 2210' }) }) }
    const gold = words(<JourneyCard s={done} now={NOW} certificateLink={false} />)
    expect(gold).toContain('You graduated')
    expect(gold).not.toContain('Student')
  })
})

describe('a student whose name the app does not have yet', () => {
  // Signed in before a name was asked on the way in: the list's stand-in is still all there is.
  const unnamed = (name: string) => state({ me: { name, first_name: 'Student', initials: 'S2', phone_masked: 'XXXXXX2210' } })
  const live = mission(10, 'live', { live_at: ist('2026-12-22', '17:30'), duration_min: 120, join_url: 'https://zoom.us/j/1' })

  it('is told how Zoom counts them, with no name to keep in the sentence', () => {
    for (const card of [words(<LiveCard s={state({ missions: [live] })} m={live} now={NOW} />), words(<NextStepCard s={state({ missions: [live] })} step={{ kind: 'join', mission: live, live: true }} now={NOW} />)]) {
      expect(card).toMatch(/In Zoom, keep your name as\s+Priya Nair\s*\. That is how you are counted\./)
    }
    for (const name of ['Student 2210', 'Student']) {
      const s = { ...unnamed(name), missions: [live] }
      for (const card of [words(<LiveCard s={s} m={live} now={NOW} />), words(<NextStepCard s={s} step={{ kind: 'join', mission: live, live: true }} now={NOW} />)]) {
        expect(card).toContain('In Zoom, use your own full name. That is how you are counted.')
        expect(card).not.toContain('keep your name as')
        expect(card).not.toContain('Student')
        // The way in is still there.
        expect(card).toContain('Join the live class')
      }
    }
  })

  it('is shown on Me by their number and batch alone', () => {
    const named = words(<WhoCard s={state()} />)
    expect(named).toContain('Priya Nair')
    expect(named).toContain('PN')
    for (const name of ['Student 2210', 'Student']) {
      const card = words(<WhoCard s={unnamed(name)} />)
      expect(card).toContain('+91 XXXXXX2210')
      expect(card).toContain('Wedding Photography Mastery · Batch 7')
      expect(card).not.toContain('Student')
      expect(card).not.toContain('S2')
    }
    // A name the coach typed is theirs, digits and all: it is what Zoom is matched against.
    expect(words(<WhoCard s={{ ...state(), me: { ...state().me, name: 'Priya Nair 2' } }} />)).toContain('Priya Nair 2')
  })
})

describe('a mission’s live class', () => {
  const card = (s: StStudentState, n: number, now = NOW) => words(<LiveCard s={s} m={s.missions.find((m) => m.number === n)!} now={now} />)

  it('asks "Were you there?" only when there is someone to tell', () => {
    const missed = { missions: [mission(8, 'missed', { live_at: ist('2026-12-13', '20:00') })] }
    const withCoach = card(state(missed), 8)
    expect(withCoach).toContain('You were not counted in this live class.')
    expect(withCoach).toContain('Were you there?')
    expect(withCoach).toContain('Tell your coach')
    // No help number and no email (a batch's defaults): the sentence, and no question without an answer.
    const alone = card(state({ ...missed, help: { whatsapp: null, email: null } }), 8)
    expect(alone).toContain('You were not counted in this live class.')
    expect(alone).not.toContain('Were you there?')
    // An email alone is somewhere to send it.
    expect(card(state({ ...missed, help: { whatsapp: null, email: 'help@example.com' } }), 8)).toContain('Were you there?')
  })

  it('keeps Join for someone already counted while the class is still on', () => {
    const left = mission(10, 'left', {
      live_at: ist('2026-12-22', '17:30'),
      duration_min: 120,
      join_url: 'https://zoom.us/j/1',
      attendance: { joined_at: ist('2026-12-22', '17:30'), left_at: ist('2026-12-22', '17:48'), minutes: 18, session_minutes: null, stayed: false },
    })
    const on = card(state({ missions: [left] }), 10)
    expect(on).toContain('You came, and left before the end.')
    expect(on).toContain('Join the live class')
    expect(renderToStaticMarkup(<LiveCard s={state()} m={left} now={NOW} />)).toContain('href="https://zoom.us/j/1"')
    // Once it is over there is nothing to join.
    expect(card(state({ missions: [left] }), 10, istMs('2026-12-22', '20:05'))).not.toContain('Join the live class')
    expect(card(state({ missions: [{ ...left, join_url: null }] }), 10)).not.toContain('Join the live class')
  })
})

describe('the certificate page, with a certificate in hand', () => {
  const doc = (name: string): StCertificateDoc => ({
    certificate: certificate({ name }),
    program_name: 'Wedding Photography Mastery',
    batch_name: 'Batch 7',
    studio: 'IPC Studios',
    verify_url: 'https://example.com/c/ABCDEFGHJK',
    design: stCertificateDesign.parse({}),
  })
  const page = (name: string, s: StStudentState = state()) => {
    const d = doc(name)
    const qc = new QueryClient()
    qc.setQueryData(studentKeys.certificate, d)
    return renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <HeldCertificate s={{ ...s, graduation: graduation({ done: 12, left: 0, pct: 100, certificate: d.certificate, name_fix_left: true }) }} brief={d.certificate} />
      </QueryClientProvider>,
    )
  }

  it('asks "is your name right?" the first time', () => {
    const html = page('Priya Nair')
    expect(html).toContain('Your name on the certificate:')
    expect(html).toContain('Priya Nair')
    expect(html).toContain('Yes, it is right')
    expect(html).toContain('Change it')
  })

  it('asks for the name with an empty box when it is still "Student 2210", and never whether that is right', () => {
    const html = page('Student 2210', state({ me: { name: 'Student 2210', first_name: 'Student', initials: 'S', phone_masked: 'XXXXXX2210' } }))
    expect(html).toContain('Your name, as it should be printed')
    expect(html).toMatch(/<input[^>]*id="st-cert-name"[^>]*value=""/)
    expect(html).toContain('Save this name')
    expect(html).not.toContain('Yes, it is right')
    // The placeholder is not put in front of them as their name, on the page or on a drawn certificate.
    expect(html).not.toContain('Student 2210')
    expect(html).not.toContain('<canvas')
    // It is their first name on it, not a change: nothing to cancel.
    expect(html).not.toContain('Cancel')
  })

  it('asks "is your name right?" for any name but the stand-in, also one that could not be typed here', () => {
    // A coach tells two students apart with a digit, or adds a town in brackets. That is a name somebody gave
    // them: it is asked about like every name, and changing it is their one correction -- never the free first step.
    for (const name of ['Ravi Kumar 2', 'Vb Kiran (Pune)', 'Asha & Dev']) {
      const html = page(name, state({ me: { name, first_name: name.split(' ')[0]!, initials: 'RK', phone_masked: 'XXXXXX0002' } }))
      const said = html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
      expect(said).toContain('Your name on the certificate:')
      expect(said).toContain(name)
      expect(said).toContain('Yes, it is right')
      expect(said).toContain('Change it')
      expect(html).not.toContain('id="st-cert-name"')
      expect(said).not.toContain('Save this name')
    }
    // The stand-in in any of its shapes is still never asked about.
    for (const name of ['Student 0005', 'student', 'STUDENT 2210']) {
      const html = page(name)
      expect(html).toMatch(/<input[^>]*id="st-cert-name"[^>]*value=""/)
      expect(html).not.toContain('Yes, it is right')
    }
  })
})

describe('the public certificate check, for a certificate that stands', () => {
  const doc = (name: string): StCertificateDoc => ({
    certificate: certificate({ name, number: 'WPM-0008', issued_at: ist('2026-12-22') }),
    program_name: 'Wedding Photography Mastery',
    batch_name: 'Batch 7',
    studio: 'IPC Studios',
    verify_url: 'https://example.com/c/ABCDEFGHJK',
    design: stCertificateDesign.parse({}),
  })
  const row = (html: string, label: string) => new RegExp(`<dt[^>]*>${label}</dt>`).test(html)

  it('shows the certificate with the name printed on it', () => {
    const html = renderToStaticMarkup(<RealCertificate doc={doc('Farah Khan')} />)
    expect(html).toContain('This certificate is real')
    expect(row(html, 'Name')).toBe(true)
    expect(html).toContain('Farah Khan')
    // The picture is on its way (it is drawn once the page is open).
    expect(html).toContain('Drawing your certificate')
    // A name a coach wrote is the name on it.
    const coach = renderToStaticMarkup(<RealCertificate doc={doc('Ravi Kumar 2')} />)
    expect(row(coach, 'Name')).toBe(true)
    expect(coach).toContain('Ravi Kumar 2')
  })

  it('never gives the list’s stand-in as a person’s name: real, with no Name row and no picture of it', () => {
    // Given before the student's name was known, and not opened by them since.
    for (const name of ['Student 0005', 'Student', 'student 2210']) {
      const html = renderToStaticMarkup(<RealCertificate doc={doc(name)} />)
      const said = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
      // Still a real certificate, with everything else it says.
      expect(said).toContain('This certificate is real')
      for (const label of ['Course', 'Batch', 'Given by', 'Given on', 'Number']) expect(row(html, label)).toBe(true)
      expect(said).toContain('Wedding Photography Mastery')
      expect(said).toContain('WPM-0008')
      expect(said).toContain('22 Dec 2026')
      // The stand-in is nowhere: not as "Name", not drawn, not as a picture's label.
      expect(row(html, 'Name')).toBe(false)
      expect(html).not.toMatch(/student/i)
      expect(html).not.toContain('Certificate of')
      expect(html).not.toContain('Drawing your certificate')
      expect(html).not.toContain('<img')
      expect(html).not.toContain('<button')
    }
  })
})

describe('the check’s answer on an assignment card', () => {
  const HOLDING = 'Your coach will check this one.'
  const card = (s: Parameters<typeof CheckBlock>[0]['sub']) => words(<CheckBlock sub={s} now={NOW} />)
  const count = (text: string, part: string) => text.split(part).length - 1

  it('never prints the server’s "Your coach will check this one." once the coach has decided', () => {
    // No check ran (no key, the AI out of reach, the day's checks used up), so the row keeps that line; then the coach passes it.
    const passed = card(sub('passed', { ai_summary: HOLDING, ai_score: 8, reviewed_by_name: 'Asha', reviewed_at: ist('2026-12-22') }))
    expect(passed).toContain('Passed')
    expect(passed).toContain('8/10')
    expect(passed).toContain('Coach Asha confirmed · 22 Dec')
    expect(passed).not.toContain('Your coach will check')
    // Asked again without a note: no "What to change: Your coach will check this one."
    const again = card(sub('needs_redo', { ai_summary: HOLDING, reviewed_by_name: 'Asha', reviewed_at: ist('2026-12-22') }))
    expect(again).toContain('Please send it again')
    expect(again).not.toContain('Your coach will check')
    expect(again).not.toContain('What to change')
    // With the coach's note, the note is what is said.
    const noted = card(sub('needs_redo', { ai_summary: HOLDING, review_note: 'Shoot it in daylight.', reviewed_by_name: 'Asha' }))
    expect(noted).toContain('Coach Asha: Shoot it in daylight.')
    expect(noted).not.toContain('Your coach will check')
  })

  it('says it once while the send waits, and keeps what a check really found', () => {
    // Waiting for the coach: the card's own status line says so, and the stored line is not printed under it again.
    const waiting = card(sub('needs_review', { ai_summary: HOLDING, ai_checked_at: ist('2026-12-21'), ai_checks: [{ criterion: 'Five photos', ok: true, note: '' }] }))
    expect(count(waiting, 'Your coach will check this one.')).toBe(1)
    expect(waiting).toContain('Your coach will check this one. Nothing more to do for now.')
    // What the AI found is still shown on a pass, and as "What to change" on a send-again.
    const found = card(sub('passed', { ai_summary: 'All five photos are sharp.', ai_score: 9, ai_checked_at: ist('2026-12-21'), ai_checks: [{ criterion: 'Five photos', ok: true, note: '' }] }))
    expect(found).toContain('All five photos are sharp.')
    expect(card(sub('needs_redo', { ai_summary: 'Two of the five photos are missing.' }))).toContain('What to change: Two of the five photos are missing.')
  })
})
