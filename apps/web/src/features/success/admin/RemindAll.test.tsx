import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { stReminderState, type StReminderState } from '@ipc/contracts'
import { reminderKeys } from './api-reminders'
import { at, testId } from './fixtures'
import { RemindAll, RemindMark } from './RemindAll'
import { RemindersGroup } from './settings/BatchSection'

// A link is drawn as a plain one here: these tests read the page, they do not run the router.
vi.mock('@tanstack/react-router', async (real) => ({
  ...(await real<Record<string, unknown>>()),
  Link: ({ to, children, className }: { to: string; children: ReactElement; className?: string }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}))

const B = testId(1)
const A9 = testId(209)
const OFF = { class: false, assignment: false, at_risk: false }
const today = new Date(at('2026-12-26T14:00')).toISOString()
vi.useFakeTimers({ now: at('2026-12-26T15:00') })

type Row = StReminderState['recent'][number]
const row = (n: number, status: Row['status'], why: string | null = null): Row => ({ member_id: testId(n), kind: 'assignment', target_id: A9, status, at: today, why })
const state = (over: Partial<StReminderState> = {}): StReminderState =>
  stReminderState.parse({
    available: true,
    why: null,
    reason: null,
    number: '98765 43210',
    pause: { min: 15, max: 20 },
    auto: OFF,
    today: { sent: 0, waiting: 0, did_not_go: 0, left_out: 0, limit: 500 },
    recent: [],
    ...over,
  })

/** The block as it is drawn once the server has answered `answer` (null = an older server's 404). */
function block(answer: StReminderState | null, ids = [1, 2, 3, 4].map(testId)): string {
  const qc = new QueryClient()
  qc.setQueryData(reminderKeys.state(B), answer)
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <RemindAll batch={{ id: B, program_name: 'Wedding Mastery', reminder_words: null }} target={{ kind: 'assignment', assignmentId: A9 }} memberIds={ids} />
    </QueryClientProvider>,
  )
}
/** What a person would read, tags gone. */
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

describe('the Send from your number block', () => {
  it('draws nothing on an older server, for Meta’s number, with no number, or before the answer is in', () => {
    expect(block(null)).toBe('')
    expect(block(state({ available: false, why: 'official' }))).toBe('')
    expect(block(state({ available: false, why: 'no_number' }))).toBe('')
    expect(block(state({ available: false, why: 'plan' }))).toBe('')
    const qc = new QueryClient()
    expect(
      renderToStaticMarkup(
        <QueryClientProvider client={qc}>
          <RemindAll batch={{ id: B, program_name: 'Wedding Mastery', reminder_words: null }} target={{ kind: 'at_risk' }} memberIds={[testId(1)]} />
        </QueryClientProvider>,
      ),
    ).toBe('')
  })

  it('offers one solid button, counting the students not yet reminded', () => {
    const html = block(state())
    expect(words(html)).toBe('Send to all 4 from your number')
    // Solid, never an outline or amber.
    expect(html).toMatch(/<button[^>]*bg-primary[^>]*>/)
    expect(html).not.toContain('tone-amber')
    expect(words(block(state({ recent: [row(1, 'sent'), row(2, 'queued')] })))).toBe('1 sent · 1 on the way Stop the rest Send to the 2 not yet reminded from your number')
  })

  it('says "All reminded today" in green when nobody is left, with no button', () => {
    const html = block(state({ recent: [1, 2, 3, 4].map((n) => row(n, 'sent')) }))
    expect(words(html)).toBe('4 sent All reminded today')
    expect(html).toContain('text-tone-green')
    expect(html).not.toContain('<button')
  })

  it('keeps the counter and Stop the rest while the last ones are on the way or one did not go', () => {
    expect(words(block(state({ recent: [row(1, 'sent'), row(2, 'sent'), row(3, 'sending'), row(4, 'queued')] })))).toBe('2 sent · 2 on the way Stop the rest')
    const failed = block(state({ recent: [row(1, 'sent'), row(2, 'sent'), row(3, 'sent'), row(4, 'failed', 'Not on WhatsApp')] }))
    expect(words(failed)).toBe('3 sent · 1 did not go')
    expect(failed).not.toContain('<button')
  })

  it('holds back only Send when the phone is unlinked: the counter, why, the way to its settings and Stop the rest stay', () => {
    const html = block(state({ available: false, why: 'not_sending', reason: 'The phone was logged out of WhatsApp.', recent: [row(1, 'queued'), row(2, 'queued')] }))
    expect(words(html)).toBe('0 sent · 2 on the way Stop the rest Not sending: The phone was logged out of WhatsApp. Settings → Messaging · WhatsApp')
    expect(html).toContain('href="/settings/whatsapp"')
    expect(html).toContain('text-tone-rose')
    expect(html).not.toContain('Send to the')
    // Nothing waits here, and the number is unlinked: it still says why nothing can be sent.
    expect(words(block(state({ available: false, why: 'not_sending', reason: null })))).toBe('Not sending: your WhatsApp number is not linked just now. Settings → Messaging · WhatsApp')
  })

  it('draws nothing when nobody on the sheet can be written to and nothing was sent', () => {
    expect(block(state(), [])).toBe('')
  })
})

describe('a student’s row on a sheet', () => {
  const mark = (m: Parameters<typeof RemindMark>[0]['mark']) => renderToStaticMarkup(<RemindMark mark={m} />)

  it('reads where their reminder stands; red only when it did not go', () => {
    expect(mark(undefined)).toBe('')
    expect(words(mark({ state: 'waiting', why: null }))).toBe('On the way')
    expect(mark({ state: 'waiting', why: null })).not.toContain('tone-')
    expect(words(mark({ state: 'sent', why: null }))).toBe('Reminded today')
    expect(mark({ state: 'sent', why: null })).toContain('text-tone-green')
    expect(words(mark({ state: 'failed', why: 'Not on WhatsApp.' }))).toBe('Did not go: Not on WhatsApp')
    expect(mark({ state: 'failed', why: 'Not on WhatsApp.' })).toContain('text-tone-rose')
  })
})

describe('Settings → Batch → WhatsApp reminders', () => {
  const group = (s: StReminderState | null, saved = OFF) => renderToStaticMarkup(<RemindersGroup state={s} value={saved} saved={saved} onChange={() => {}} />)

  it('is not drawn at all on an older server, for Meta’s number or an ended plan', () => {
    expect(group(null)).toBe('')
    expect(group(state({ available: false, why: 'official' }))).toBe('')
    expect(group(state({ available: false, why: 'plan' }))).toBe('')
  })

  it('with no number: one line and a solid button to connect one', () => {
    const html = group(state({ available: false, why: 'no_number' }))
    expect(words(html)).toBe('WhatsApp reminders Reminders go from your studio’s own WhatsApp number. Connect your WhatsApp number')
    expect(html).toMatch(/<a href="\/settings\/whatsapp" class="[^"]*bg-primary/)
    expect(html).not.toContain('role="switch"')
  })

  it('shows three switches, off until one is turned on, and one line under them', () => {
    const html = group(state())
    expect(words(html)).toBe(
      'WhatsApp reminders Before the live class The day before an assignment is due After two missed classes They go from your studio’s number, between 8 am and 9 pm.',
    )
    expect(html.match(/role="switch"/g)).toHaveLength(3)
    expect(html.match(/aria-checked="false"/g)).toHaveLength(3)
    const on = group(state({ today: { sent: 212, waiting: 3, did_not_go: 0, left_out: 0, limit: 500 } }), { class: true, assignment: false, at_risk: true })
    expect(on.match(/aria-checked="true"/g)).toHaveLength(2)
    expect(words(on)).toContain('Today: 212 sent · 3 on the way.')
  })

  it('keeps the switches when the phone is unlinked, and says so with the way to its settings', () => {
    const html = group(state({ available: false, why: 'not_sending', reason: 'The phone was logged out of WhatsApp.' }), { class: true, assignment: false, at_risk: false })
    expect(html.match(/role="switch"/g)).toHaveLength(3)
    expect(words(html)).toContain('Not sending: The phone was logged out of WhatsApp. Settings → Messaging · WhatsApp')
    expect(html).toContain('href="/settings/whatsapp"')
  })
})

/**
 * Old and new together: the website goes live minutes before the server.
 * An older server would drop `reminders` and `no_reminders` and answer as
 * if it had saved, so neither is sent, and no switch is drawn, until
 * `GET …/reminders` has answered for a studio whose number is a Wasender one.
 */
describe('nothing new is sent to an older server', () => {
  const source = (file: string) => readFileSync(join(import.meta.dirname, file), 'utf8')

  it('sends the three switches only when the server has reminders', () => {
    const text = source('settings/BatchSection.tsx')
    expect(text.match(/patch\.reminders\s*=/g)).toHaveLength(1)
    expect(text).toMatch(/if \(maySwitch\(reminders\) && [^\n]*\) patch\.reminders = f\.reminders/)
  })

  it('draws a student’s switch, the only thing that sends no_reminders, only when the server has reminders', () => {
    const text = source('StudentDrawer.tsx')
    expect(text.match(/no_reminders:/g)).toHaveLength(1)
    expect(text).toMatch(/\{maySwitch\(reminders\) && \(\s*<div[^>]*>\s*<Switch checked=\{!!m\.no_reminders_at\}[^\n]*onChange=\{setStopped\}/)
  })

  it('opens the class sheet, and marks rows, only from what the reminders answer holds', () => {
    expect(source('ThisWeek.tsx')).toMatch(/today && offersRemindEveryone\(reminders, reminded\)/)
    // The sheets draw the block itself, which is empty on an older server.
    expect(source('NudgeSheets.tsx').match(/<RemindAll /g)).toHaveLength(3)
  })
})
