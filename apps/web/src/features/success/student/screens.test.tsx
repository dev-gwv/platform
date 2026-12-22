import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { stCertificateDesign, type StCertificateDoc, type StStudentState } from '@ipc/contracts'
import { studentKeys } from '../student-api'
import { HeldCertificate } from './CertificatePage'
import { NextStepCard } from './HomePage'
import { JourneyCard } from './JourneyCard'
import { WhoCard } from './MePage'
import { LiveCard } from './MissionPages'
import { certificate, graduation, ist, istMs, mission, state } from './test-state'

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
})
