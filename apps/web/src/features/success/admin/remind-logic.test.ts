import { describe, expect, it } from 'vitest'
import { stRemindRequest, stRemindResponse, stReminderState, type StReminderState } from '@ipc/contracts'
import { at, testId } from './fixtures'
import {
  anythingWaits,
  CONNECT_LABEL,
  CONNECT_LINE,
  counterWords,
  drawsRemind,
  leftOutLine,
  linedUpWords,
  markWords,
  maySwitch,
  messagesLine,
  notSendingWords,
  offersRemindEveryone,
  REMINDER_SWITCHES,
  remindBody,
  stopBody,
  remindCounts,
  remindersGroup,
  remindOffer,
  rowMarks,
  stoppedIds,
  stoppedToast,
  stoppedWords,
  switchLines,
  WHATSAPP_SETTINGS,
  whoCanGet,
} from './remind-logic'

const NOW = at('2026-12-26T15:00')
const iso = (india: string) => new Date(at(india)).toISOString()
const M10 = testId(110)
const A9 = testId(209)
const OFF = { class: false, assignment: false, at_risk: false }

type Row = StReminderState['recent'][number]
const row = (n: number, status: Row['status'], over: Partial<Row> = {}): Row => ({
  member_id: testId(n),
  kind: 'assignment',
  target_id: A9,
  status,
  at: iso('2026-12-26T14:00'),
  why: null,
  ...over,
})

/** The server's answer, shaped by the contract so a test never invents a field. */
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

const dry = (over: Record<string, unknown> = {}) => stRemindResponse.parse({ queued: 7, already: 0, left_out: [], sample: 'Hi Priya,', first_at: iso('2026-12-26T15:00'), last_at: iso('2026-12-26T16:12'), ...over })

describe('what the page sends', () => {
  it('says only which reminder, and the server takes it', () => {
    expect(remindBody({ kind: 'class', missionId: M10 }, true)).toEqual({ kind: 'class', mission_id: M10, dry: true })
    expect(remindBody({ kind: 'assignment', assignmentId: A9 }, false)).toEqual({ kind: 'assignment', assignment_id: A9, dry: false })
    expect(remindBody({ kind: 'at_risk' }, false)).toEqual({ kind: 'at_risk', dry: false })
    // Stop the rest names the same thing: another assignment's reminders go on.
    expect(stopBody({ kind: 'class', missionId: M10 })).toEqual({ kind: 'class', mission_id: M10 })
    expect(stopBody({ kind: 'assignment', assignmentId: A9 })).toEqual({ kind: 'assignment', assignment_id: A9 })
    expect(stopBody({ kind: 'at_risk' })).toEqual({ kind: 'at_risk' })
    for (const t of [{ kind: 'class', missionId: M10 }, { kind: 'assignment', assignmentId: A9 }, { kind: 'at_risk' }] as const) {
      expect(stRemindRequest.safeParse(remindBody(t, true)).success).toBe(true)
    }
  })
})

describe('a student’s row', () => {
  const target = { kind: 'assignment', assignmentId: A9 } as const

  it('reads "On the way" while it waits, "Reminded today" once sent, and why when it did not go', () => {
    const marks = rowMarks(state({ recent: [row(1, 'queued'), row(2, 'sending'), row(3, 'sent'), row(4, 'failed', { why: 'This number is not on WhatsApp.' })] }), target, NOW)
    expect([1, 2, 3, 4, 5].map((n) => (marks.get(testId(n)) ? markWords(marks.get(testId(n))!) : null))).toEqual([
      'On the way',
      'On the way',
      'Reminded today',
      'Did not go: This number is not on WhatsApp',
      null,
    ])
    expect(markWords({ state: 'failed', why: null })).toBe('Did not go')
  })

  it('counts only reminders about this: another assignment, a class or another kind is not this row', () => {
    const recent = [row(1, 'sent', { target_id: testId(208) }), row(2, 'sent', { kind: 'class', target_id: M10 }), row(3, 'sent', { kind: 'at_risk', target_id: testId(1) })]
    expect([...rowMarks(state({ recent }), target, NOW).keys()]).toEqual([])
    expect([...rowMarks(state({ recent }), { kind: 'class', missionId: M10 }, NOW).keys()]).toEqual([testId(2)])
    // At risk is about the batch, and the list is the batch's own.
    expect([...rowMarks(state({ recent }), { kind: 'at_risk' }, NOW).keys()]).toEqual([testId(3)])
  })

  it('is today by the India calendar: last night’s reminder is not "Reminded today", one still waiting is', () => {
    const recent = [row(1, 'sent', { at: iso('2026-12-25T20:30') }), row(2, 'queued', { at: iso('2026-12-25T23:50') }), row(3, 'failed', { at: iso('2026-12-25T20:30'), why: 'x' })]
    const marks = rowMarks(state({ recent }), target, NOW)
    expect([...marks.entries()].map(([id, m]) => `${id === testId(2)}:${m.state}`)).toEqual(['true:waiting'])
    // 12:10 am India time is today there, though it is still yesterday in UTC.
    expect(rowMarks(state({ recent: [row(1, 'sent', { at: iso('2026-12-26T00:10') })] }), target, NOW).get(testId(1))?.state).toBe('sent')
  })

  it('takes the newest reminder of a student, and nothing from an older server', () => {
    const recent = [row(1, 'queued', { at: iso('2026-12-26T14:30') }), row(1, 'failed', { at: iso('2026-12-26T09:00'), why: 'x' })]
    expect(rowMarks(state({ recent }), target, NOW).get(testId(1))).toEqual({ state: 'waiting', why: null })
    expect(rowMarks(null, target, NOW).size).toBe(0)
    expect(rowMarks(undefined, target, NOW).size).toBe(0)
  })

  it('knows who a reminder can reach: a number, and not stopped', () => {
    const rows = [
      { id: testId(1), phone: '9876500001' },
      { id: testId(2), phone: null },
      { id: testId(3), phone: '9876500003' },
    ]
    expect(whoCanGet(rows)).toEqual([testId(1), testId(3)])
    const stopped = stoppedIds([
      { id: testId(1), no_reminders_at: null },
      { id: testId(3), no_reminders_at: iso('2026-12-20T10:00') },
    ])
    expect(whoCanGet(rows, stopped)).toEqual([testId(1)])
  })
})

describe('the button and the counter', () => {
  const target = { kind: 'assignment', assignmentId: A9 } as const
  const ids = [1, 2, 3, 4, 5, 6, 7].map(testId)
  const marksOf = (recent: Row[]) => rowMarks(state({ recent }), target, NOW)

  it('counts the students not yet on the way or reminded today', () => {
    expect(remindOffer(ids, marksOf([]))).toEqual({ kind: 'send', label: 'Send to all 7 from your number', left: 7 })
    expect(remindOffer(ids, marksOf([row(1, 'sent'), row(2, 'queued'), row(3, 'sending')]))).toMatchObject({ label: 'Send to the 4 not yet reminded from your number', left: 4 })
    expect(remindOffer([testId(1)], marksOf([]))).toMatchObject({ label: 'Send to 1 student from your number' })
  })

  it('says "All reminded today" only when it is true', () => {
    const three = [1, 2, 3].map(testId)
    expect(remindOffer(three, marksOf([row(1, 'sent'), row(2, 'sent'), row(3, 'sent')]))).toEqual({ kind: 'done', text: 'All reminded today' })
    // Still on the way, or one did not go: the counter says it, and nothing claims everyone was reminded.
    expect(remindOffer(three, marksOf([row(1, 'sent'), row(2, 'sent'), row(3, 'queued')]))).toBeNull()
    expect(remindOffer(three, marksOf([row(1, 'sent'), row(2, 'sent'), row(3, 'failed', { why: 'x' })]))).toBeNull()
    // Nobody on the sheet and nothing sent: nothing to say.
    expect(remindOffer([], marksOf([]))).toBeNull()
  })

  it('does not offer again a student whose reminder did not go today: their own WhatsApp button is the way', () => {
    expect(remindOffer([testId(1), testId(2)], marksOf([row(1, 'failed', { why: 'x' })]))).toMatchObject({ left: 1 })
  })

  it('says "3 sent · 2 on the way · 1 did not go"', () => {
    const c = remindCounts(marksOf([row(1, 'sent'), row(2, 'sent'), row(3, 'sent'), row(4, 'queued'), row(5, 'sending'), row(6, 'failed', { why: 'x' })]))
    expect(c).toEqual({ sent: 3, waiting: 2, failed: 1 })
    expect(counterWords(c)).toBe('3 sent · 2 on the way · 1 did not go')
    expect(counterWords({ sent: 0, waiting: 7, failed: 0 })).toBe('0 sent · 7 on the way')
    expect(counterWords({ sent: 7, waiting: 0, failed: 0 })).toBe('7 sent')
    expect(counterWords({ sent: 0, waiting: 0, failed: 0 })).toBe('')
  })

  it('moves at once on Send, as pending', () => {
    expect(linedUpWords(7)).toBe('7 lined up')
  })
})

describe('the confirm, from the dry run', () => {
  const pause = { min: 15, max: 20 }

  it('says how many go, how far apart and when the last one leaves, in India time', () => {
    expect(messagesLine(dry(), pause, NOW)).toBe('7 messages, one every 15-20 seconds; the last about 4:12 pm')
    expect(messagesLine(dry(), { min: 20, max: 20 }, NOW)).toBe('7 messages, one every 20 seconds; the last about 4:12 pm')
    expect(messagesLine(dry({ queued: 1, last_at: iso('2026-12-26T15:01') }), pause, NOW)).toBe('1 message, going about 3:01 pm')
    expect(messagesLine(dry({ last_at: null }), pause, NOW)).toBe('7 messages, one every 15-20 seconds')
    expect(messagesLine(dry({ queued: 0, last_at: null }), pause, NOW)).toBe('Nobody to send to')
  })

  it('says so when the last one leaves after midnight', () => {
    const late = at('2026-12-26T23:30')
    expect(messagesLine(dry({ queued: 200, last_at: iso('2026-12-27T00:25') }), pause, late)).toBe('200 messages, one every 15-20 seconds; the last about 12:25 am tomorrow')
  })

  it('says who is left out and why in one sentence, the biggest group first', () => {
    expect(leftOutLine(dry())).toBeNull()
    const cannot = (name: string) => ({ name, reason: 'Cannot open the app yet' })
    // Up to three are named, so the admin knows whom to write to by hand.
    expect(leftOutLine(dry({ left_out: [cannot('Arjun Mehta'), cannot('Zoya Khan')] }))).toBe('2 left out: Cannot open the app yet (Arjun Mehta and Zoya Khan)')
    expect(
      leftOutLine(
        dry({
          left_out: [{ name: 'Dev Rao', reason: 'No mobile number.' }, cannot('A'), cannot('B'), cannot('C'), cannot('D'), { name: 'Meera Shah', reason: 'Would not reach them in time' }],
        }),
      ),
    ).toBe('6 left out: Cannot open the app yet (4) · No mobile number (Dev Rao) · Would not reach them in time (Meera Shah)')
    // One reason for many: the total is its number, and the server's own sentence stays whole.
    const many = Array.from({ length: 40 }, (_, i) => ({ name: `Student ${i}`, reason: 'Only 300 go at a time. Send again for the rest.' }))
    expect(leftOutLine(dry({ queued: 300, left_out: many }))).toBe('40 left out: Only 300 go at a time. Send again for the rest')
  })

  it('speaks of students already reminded only when they are the whole answer', () => {
    expect(leftOutLine(dry({ already: 3 }))).toBeNull()
    expect(leftOutLine(dry({ queued: 0, already: 3, sample: null, last_at: null }))).toBe('Everyone here was already reminded today')
  })
})

describe('when it is drawn', () => {
  const unlinked = state({ available: false, why: 'not_sending', reason: 'The phone was logged out of WhatsApp.' })

  it('draws nothing on an older server, for Meta’s number, without a number, or when the plan has ended', () => {
    expect(drawsRemind(null)).toBe(false)
    expect(drawsRemind(undefined)).toBe(false)
    for (const why of ['official', 'no_number', 'plan'] as const) {
      expect(drawsRemind(state({ available: false, why }))).toBe(false)
      expect(maySwitch(state({ available: false, why }))).toBe(false)
    }
    expect(maySwitch(null)).toBe(false)
  })

  it('draws when the number sends, and stays when the phone is unlinked or something still waits', () => {
    expect(drawsRemind(state())).toBe(true)
    expect(drawsRemind(unlinked)).toBe(true)
    expect(maySwitch(state())).toBe(true)
    expect(maySwitch(unlinked)).toBe(true)
    // The number was taken off while reminders waited: the counter and Stop the rest stay.
    expect(drawsRemind(state({ available: false, why: 'no_number', today: { sent: 3, waiting: 40, did_not_go: 0, left_out: 0, limit: 500 } }))).toBe(true)
  })

  it('says why it is not sending', () => {
    expect(notSendingWords(state())).toBeNull()
    expect(notSendingWords(unlinked)).toBe('Not sending: The phone was logged out of WhatsApp')
    expect(notSendingWords(state({ available: false, why: 'not_sending' }))).toBe('Not sending: your WhatsApp number is not linked just now')
    expect(notSendingWords(state({ available: false, why: 'no_number' }))).toBe('Not sending: your WhatsApp number is not connected')
    expect(notSendingWords(state({ available: false, why: 'plan' }))).toBe('Not sending: your plan has ended')
    expect(WHATSAPP_SETTINGS).toBe('/settings/whatsapp')
  })

  it('offers Remind everyone when a class reminder can go, or one for this class still waits', () => {
    const none = { sent: 0, waiting: 0, failed: 0 }
    expect(offersRemindEveryone(null, none)).toBe(false)
    expect(offersRemindEveryone(state(), none)).toBe(true)
    expect(offersRemindEveryone(unlinked, none)).toBe(true)
    expect(offersRemindEveryone(state({ available: false, why: 'official' }), none)).toBe(false)
    expect(offersRemindEveryone(state({ available: false, why: 'no_number' }), { sent: 2, waiting: 5, failed: 0 })).toBe(true)
  })

  it('asks again only while something is lined up or going', () => {
    expect(anythingWaits(null)).toBe(false)
    expect(anythingWaits(state())).toBe(false)
    expect(anythingWaits(state({ recent: [row(1, 'sent'), row(2, 'failed')] }))).toBe(false)
    expect(anythingWaits(state({ recent: [row(1, 'sending')] }))).toBe(true)
    expect(anythingWaits(state({ today: { sent: 0, waiting: 1, did_not_go: 0, left_out: 0, limit: 500 } }))).toBe(true)
  })
})

describe('Settings → Batch → WhatsApp reminders', () => {
  const on = { class: true, assignment: false, at_risk: false }
  const today = (over: Partial<StReminderState['today']>) => ({ sent: 0, waiting: 0, did_not_go: 0, left_out: 0, limit: 500, ...over })
  const texts = (s: StReminderState, saved = on) => switchLines(s, saved).map((l) => `${l.tone}: ${l.text}`)

  it('has three switches, named for when each goes', () => {
    expect(REMINDER_SWITCHES.map((x) => `${x.key}: ${x.label}`)).toEqual(['class: Before the live class', 'assignment: The day before an assignment is due', 'at_risk: After two missed classes'])
  })

  it('is not drawn on an older server, for Meta’s number or an ended plan; with no number it offers to connect one', () => {
    expect(remindersGroup(null)).toBe('none')
    expect(remindersGroup(state({ available: false, why: 'official' }))).toBe('none')
    expect(remindersGroup(state({ available: false, why: 'plan' }))).toBe('none')
    expect(remindersGroup(state({ available: false, why: 'no_number' }))).toBe('connect')
    expect(remindersGroup(state())).toBe('switches')
    // The phone is unlinked: the switches stay, so one can always be turned off.
    expect(remindersGroup(state({ available: false, why: 'not_sending' }))).toBe('switches')
    expect(CONNECT_LINE).toBe('Reminders go from your studio’s own WhatsApp number.')
    expect(CONNECT_LABEL).toBe('Connect your WhatsApp number')
  })

  it('says when they go, until a switch is on and something went or waits today', () => {
    const fixed = 'neutral: They go from your studio’s number, between 8 am and 9 pm.'
    expect(texts(state())).toEqual([fixed])
    // Another batch's reminders went today, but every switch of this one is off.
    expect(texts(state({ today: today({ sent: 212, waiting: 3 }) }), OFF)).toEqual([fixed])
    expect(texts(state({ today: today({ sent: 212, waiting: 3 }) }))).toEqual(['neutral: Today: 212 sent · 3 on the way.'])
    expect(texts(state({ today: today({ sent: 212 }) }))).toEqual(['neutral: Today: 212 sent.'])
    expect(texts(state({ today: today({ sent: 9, did_not_go: 2 }) }))).toEqual(['neutral: Today: 9 sent · 2 did not go.'])
  })

  it('says so at the day’s limit, and how many were not reminded', () => {
    expect(texts(state({ today: today({ sent: 497, waiting: 3 }) }))).toEqual(['neutral: Today’s limit of 500 is reached. Nothing more goes today.'])
    expect(texts(state({ today: today({ sent: 500, left_out: 40 }) }))).toEqual([
      'neutral: Today’s limit of 500 is reached. Nothing more goes today.',
      'red: 40 were not reminded today: the day’s limit of 500 was reached.',
    ])
    expect(texts(state({ today: today({ sent: 500, left_out: 1 }) }))[1]).toBe('red: 1 was not reminded today: the day’s limit of 500 was reached.')
  })

  it('says the number is not sending, with the way to its settings', () => {
    const lines = switchLines(state({ available: false, why: 'not_sending', reason: 'The phone was logged out of WhatsApp.' }), on)
    expect(lines).toEqual([{ text: 'Not sending: The phone was logged out of WhatsApp.', tone: 'red', toNumber: true }])
  })
})

describe('a student’s drawer', () => {
  it('says who stopped the reminders only when the student did', () => {
    expect(stoppedWords({ no_reminders_at: iso('2026-12-26T09:00'), no_reminders_by: 'student' })).toBe('Stopped by the student on 26 Dec')
    expect(stoppedWords({ no_reminders_at: iso('2026-12-26T09:00'), no_reminders_by: 'admin' })).toBeNull()
    expect(stoppedWords({ no_reminders_at: null, no_reminders_by: null })).toBeNull()
    // 1 am India time on the 27th is still the 26th in UTC.
    expect(stoppedWords({ no_reminders_at: iso('2026-12-27T01:00'), no_reminders_by: 'student' })).toBe('Stopped by the student on 27 Dec')
  })

  it('says what the switch did', () => {
    expect(stoppedToast('Priya', true)).toBe('Priya gets no WhatsApp reminders now.')
    expect(stoppedToast('Priya', false)).toBe('Priya gets WhatsApp reminders again.')
  })
})
