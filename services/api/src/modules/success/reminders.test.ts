import { describe, expect, it } from 'vitest'
import { appOrigin, byItselfOk, factsOf, leavesInTime, opensApp, recordingsMissed, whyNot, type Studio } from './reminders'
import { batch } from './fixture'

/** The parts of the reminders that need no database: who may be written to, and whether a number can send. */

const at = (day: string, hm: string) => new Date(`${day}T${hm}:00+05:30`).getTime()

const studio = (over: Partial<Studio> = {}): Studio => ({
  provider: 'wasender',
  status: 'connected',
  last_error: null,
  display_phone: '+91 98111 12222',
  min: 15,
  max: 20,
  next_send_at: null,
  can: true,
  ...over,
})

describe('can the studio’s number send reminders', () => {
  it('says why not, the first reason that holds', () => {
    expect(whyNot(studio())).toBeNull()
    expect(whyNot(null)).toBe('no_number')
    // Meta's official number: reminders are plain text at any hour, which only a Wasender number sends.
    expect(whyNot(studio({ provider: 'meta' }))).toBe('official')
    expect(whyNot(studio({ can: false }))).toBe('plan')
    expect(whyNot(studio({ status: 'error', last_error: 'The phone is not linked' }))).toBe('not_sending')
    expect(whyNot(studio({ can: false, status: 'error' }))).toBe('plan')
  })
})

describe('who may be written to', () => {
  // Batch 7 of the fixture: Sneha came to every class, Priya to six, Rohan to the first.
  const d = batch()
  const member = (id: string) => d.members.find((m) => m.id === id)!

  it('a student who could sign in today: the batch lets anyone, or paid, or seen by Zoom, or holds a certificate', () => {
    const f = factsOf(d)
    const unpaid = { id: 'new', paid: false }
    expect(opensApp(d, f, unpaid)).toBe(true)
    const shut = { ...d, batch: { ...d.batch, open_signin: false } }
    expect(opensApp(shut, f, unpaid)).toBe(false)
    expect(opensApp(shut, f, { id: 'new', paid: true })).toBe(true)
    expect(opensApp(shut, f, { id: 'rohan', paid: false })).toBe(true)
    const withCert = factsOf({ attendance: [], certificates: [{ member_id: 'new' } as (typeof d.certificates)[number]] })
    expect(opensApp(shut, withCert, unpaid)).toBe(true)
  })

  it('a row Zoom wrote with no minutes is not "seen"', () => {
    const f = factsOf({ attendance: [{ ...d.attendance[0]!, member_id: 'x', minutes: 0, stayed_to_end: false }], certificates: [] })
    expect(f.seen.has('x')).toBe(false)
  })

  it('by itself: only a number the studio has reason to believe is the student’s', () => {
    const f = factsOf({ attendance: [], certificates: [] })
    const m = { ...member('priya'), paid: false, linked_at: null as string | null, source: 'sheet' as const }
    expect(byItselfOk(f, m)).toBe(false)
    expect(byItselfOk(f, { ...m, paid: true })).toBe(true)
    // Signed in from a number the studio's own list holds.
    expect(byItselfOk(f, { ...m, linked_at: '2026-12-01T00:00:00Z' })).toBe(true)
    // A number typed on the join link, signed in: that proves nothing about whose it is.
    expect(byItselfOk(f, { ...m, linked_at: '2026-12-01T00:00:00Z', source: 'self' })).toBe(false)
    // ...until Zoom has seen them at a class.
    expect(byItselfOk(factsOf(d), { ...m, id: 'rohan', linked_at: '2026-12-01T00:00:00Z', source: 'self' })).toBe(true)
  })

  it('counts the recordings of the last two classes missed', () => {
    const missed = (ids: string[]) => ids.map((mission_id) => ({ mission_id, state: 'missed' }))
    // Missions 1-8 of the fixture have a recording; 9 has none.
    expect(recordingsMissed(d, missed(['m7', 'm8']))).toBe(2)
    expect(recordingsMissed(d, missed(['m8', 'm9']))).toBe(1)
    expect(recordingsMissed(d, missed(['m1', 'm8', 'm9']))).toBe(1)
    expect(recordingsMissed(d, [{ mission_id: 'm8', state: 'done' }, ...missed(['m9', 'm10'])])).toBe(0)
  })
})

describe('would a pressed reminder still go', () => {
  const pressed = at('2026-12-26', '22:05')
  const expires = pressed + 6 * 3_600_000

  it('at any hour for two hours after the press, then only from 8 am to 9 pm India time', () => {
    expect(leavesInTime(pressed, expires, pressed)).toBe(true)
    expect(leavesInTime(at('2026-12-27', '00:05'), expires, pressed)).toBe(true)
    expect(leavesInTime(at('2026-12-27', '00:06'), expires, pressed)).toBe(false)
    // Pressed at 7 am: what leaves after 9 am is inside the day's hours.
    const morning = at('2026-12-26', '07:00')
    expect(leavesInTime(at('2026-12-26', '10:30'), morning + 6 * 3_600_000, morning)).toBe(true)
    // Pressed at 6:30 pm: 8:59 pm goes, 9 pm does not.
    const evening = at('2026-12-26', '18:30')
    expect(leavesInTime(at('2026-12-26', '20:59'), evening + 6 * 3_600_000, evening)).toBe(true)
    expect(leavesInTime(at('2026-12-26', '21:00'), evening + 6 * 3_600_000, evening)).toBe(false)
  })

  it('never at or after the moment it expires', () => {
    expect(leavesInTime(pressed + 60_000, pressed + 60_000, pressed)).toBe(false)
    expect(leavesInTime(pressed + 59_000, pressed + 60_000, pressed)).toBe(true)
  })
})

describe('where a student’s link opens', () => {
  it('the app’s own address, and studioautopilot.in when none is set', () => {
    expect(appOrigin({ APP_URL: 'https://app.test/' })).toBe('https://app.test/')
    expect(appOrigin({ APP_URL: '' })).toBe('https://studioautopilot.in')
  })
})
