import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { at, testId, testMission, testOverview } from './fixtures'
import {
  aboutWhat,
  atRiskWords,
  canRecheck,
  chipOf,
  coachSummary,
  decidedWords,
  groupWords,
  missionOfChip,
  notSent,
  notSentWords,
  nudgeWords,
  photosGoAt,
  photosGoSoon,
  queueChips,
  removedWords,
  scoreBy,
  studentLink,
  waitingNote,
} from './sends'

const A = testId(900)
const member = (n: number, name: string, over = {}) => ({ id: testId(n), name, phone: `98765000${String(n).padStart(2, '0')}`, paid: true, removed_at: null, ...over })
const send = (n: number, status: 'passed' | 'needs_redo' | 'needs_review' | 'ai_checking' | 'submitted', assignment = A) => ({ assignment_id: assignment, member_id: testId(n), status })

describe('who has not sent', () => {
  const members = [member(1, 'Priya Nair'), member(2, 'Arjun Mehta', { paid: false }), member(3, 'Zoya Khan'), member(4, 'Gone Away', { removed_at: '2026-12-01T00:00:00.000Z' })]

  it('lists students with no send, and those asked to send again, by name', () => {
    const rows = notSent(members, [send(1, 'passed'), send(3, 'needs_redo'), send(2, 'passed', testId(901))], A)
    expect(rows.map((r) => `${r.name}:${r.state}:${r.paid}`)).toEqual(['Arjun Mehta:none:false', 'Zoya Khan:redo:true'])
    expect(notSentWords(rows)).toBe('1 has not sent · 1 asked to send again')
    expect(notSentWords([])).toBe('Everyone has sent it')
  })

  it('counts a send that is waiting for a check as sent', () => {
    expect(notSent(members, [send(1, 'needs_review'), send(2, 'ai_checking'), send(3, 'submitted')], A)).toEqual([])
  })

  it('writes the reminder and the group message', () => {
    const now = at('2026-12-22T10:00')
    const about = { what: aboutWhat(9, 'Albums that sell'), dueAt: new Date('2026-12-24T23:59:00+05:30').toISOString(), link: studentLink('https://app.example', 'ABCD2345') }
    expect(nudgeWords({ name: 'Arjun Mehta', state: 'none' }, about, now)).toBe(
      'Hi Arjun, your Mission 9 assignment is still to send. It is due Thu 24 Dec. Send it here: https://app.example/success?j=ABCD2345',
    )
    expect(nudgeWords({ name: 'Zoya Khan', state: 'redo' }, about, now)).toBe(
      'Hi Zoya, please send your Mission 9 assignment again. The note on what to change is in your app: https://app.example/success?j=ABCD2345',
    )
    expect(groupWords([{ name: 'Arjun Mehta' }, { name: 'Zoya Khan' }, { name: 'Meera' }], about, now)).toBe(
      'Mission 9 assignment: still to send from Arjun M., Zoya K. and Meera. It is due Thu 24 Dec. Send it here: https://app.example/success?j=ABCD2345',
    )
    // After the deadline the door is still open; a monthly one goes by its own title; an older server has no join code.
    expect(nudgeWords({ name: 'Arjun Mehta', state: 'none' }, { ...about, what: aboutWhat(null, ' My best album '), link: studentLink('https://app.example', '') }, at('2026-12-26T10:00'))).toBe(
      'Hi Arjun, your “My best album” is still to send. It was due Thu 24 Dec, and you can still send it. Send it here: https://app.example/success',
    )
    expect(atRiskWords({ id: testId(1), name: 'Pooja Mehta', phone: null, reason: 'Missed missions 8 and 9' }, 'Wedding Photography Mastery', 'https://app.example/success')).toContain(
      'Hi Pooja, we missed you at the last two live classes of Wedding Photography Mastery.',
    )
  })

  it('greets a student the list gave no name without one, and counts them in the group message', () => {
    const now = at('2026-12-22T10:00')
    const about = { what: aboutWhat(9, 'Albums that sell'), dueAt: null, link: 'L' }
    // "Student 0006" is the list's stand-in, not what anyone is called.
    expect(nudgeWords({ name: 'Student 0006', state: 'none' }, about, now)).toBe('Hi, your Mission 9 assignment is still to send. Send it here: L')
    expect(nudgeWords({ name: 'Student', state: 'redo' }, about, now)).toBe('Hi, please send your Mission 9 assignment again. The note on what to change is in your app: L')
    expect(groupWords([{ name: 'Arjun Mehta' }, { name: 'Student 0006' }, { name: 'Student 0007' }], about, now)).toBe('Mission 9 assignment: still to send from Arjun M. and 2 more. Send it here: L')
    expect(groupWords([{ name: 'Student 0006' }], about, now)).toBe('Mission 9 assignment: still to send from 1 student. Send it here: L')
    expect(atRiskWords({ id: testId(1), name: 'Student 0006', phone: null, reason: 'Missed missions 1 and 2' }, 'P', 'L')).toBe(
      'Hi, we missed you at the last two live classes of P. Your app has what comes next: L . See you at the next live class!',
    )
  })

  it('speaks of recordings only when a class they missed has one', () => {
    const r = { id: testId(1), name: 'Pooja Mehta', phone: null, reason: 'Missed missions 8 and 9' }
    const missions = (link8: string | null, link7: string | null = null, link9: string | null = null) => [
      { number: 7, recording_url: link7 },
      { number: 8, recording_url: link8 },
      { number: 9, recording_url: link9 },
    ]
    expect(atRiskWords(r, 'P', 'L', missions('https://youtu.be/x', null, 'https://youtu.be/z'))).toBe('Hi Pooja, we missed you at the last two live classes of P. The recordings are waiting in your app: L . See you at the next live class!')
    expect(atRiskWords(r, 'P', 'L', missions('https://youtu.be/x'))).toBe('Hi Pooja, we missed you at the last two live classes of P. A recording is waiting in your app: L . See you at the next live class!')
    // No recording on either class they missed (one on a class they came to does not count), or none anywhere.
    expect(atRiskWords(r, 'P', 'L', missions(null, 'https://youtu.be/y'))).toBe('Hi Pooja, we missed you at the last two live classes of P. Your app has what comes next: L . See you at the next live class!')
    expect(atRiskWords(r, 'P', 'L', missions(null))).not.toContain('recording')
    expect(atRiskWords({ ...r, reason: 'Missed two live classes' }, 'P', 'L', missions('https://youtu.be/x'))).not.toContain('recording')
  })
})

describe("a send's photos", () => {
  const files = [{ id: testId(5), name: 'a.jpg', mime: 'image/jpeg' }]
  const base = { files, files_removed: null, submitted_at: '2026-12-01T10:00:00.000Z', decided_at: null as string | null }

  it('go N days after a pass; a send still waiting keeps them 30 days at most', () => {
    expect(photosGoAt({ ...base, status: 'passed', decided_at: '2026-12-10T10:00:00.000Z' }, 7)).toBe('2026-12-17T10:00:00.000Z')
    expect(photosGoAt({ ...base, status: 'needs_review' }, 7)).toBe('2026-12-31T10:00:00.000Z')
    expect(photosGoAt({ ...base, status: 'needs_redo', decided_at: '2026-12-05T10:00:00.000Z' }, 7)).toBe('2027-01-04T10:00:00.000Z')
    expect(photosGoAt({ ...base, status: 'needs_review' }, 45)).toBe('2027-01-15T10:00:00.000Z')
  })

  it('never go when the batch keeps files, or there are none', () => {
    expect(photosGoAt({ ...base, status: 'passed', decided_at: '2026-12-10T10:00:00.000Z' }, 0)).toBeNull()
    expect(photosGoAt({ ...base, files: [], status: 'needs_review' }, 7)).toBeNull()
    expect(photosGoAt({ ...base, files: [], files_removed: { count: 3, at: '2026-12-29T03:00:00.000Z' }, status: 'passed' }, 7)).toBeNull()
  })

  it('are announced only in the last three days', () => {
    const waiting = { ...base, status: 'needs_review' as const }
    expect(photosGoSoon(waiting, 7, new Date('2026-12-20T10:00:00.000Z').getTime())).toBeNull()
    expect(photosGoSoon(waiting, 7, new Date('2026-12-29T10:00:00.000Z').getTime())).toBe('Photos go on 31 Dec')
    expect(photosGoSoon(waiting, 7, new Date('2027-01-02T10:00:00.000Z').getTime())).toBe('Photos go within the hour')
  })

  it('say so once removed, and "Check again with AI" is only for a waiting send that still has them', () => {
    expect(removedWords({ count: 3, at: '2026-12-29T03:00:00.000Z' })).toBe('3 photos · removed on 29 Dec · result kept')
    expect(canRecheck({ status: 'needs_review', files_removed: null })).toBe(true)
    expect(canRecheck({ status: 'needs_redo', files_removed: null })).toBe(true)
    expect(canRecheck({ status: 'passed', files_removed: null })).toBe(false)
    expect(canRecheck({ status: 'ai_checking', files_removed: null })).toBe(false)
    expect(canRecheck({ status: 'needs_review', files_removed: { count: 2, at: '2026-12-29T03:00:00.000Z' } })).toBe(false)
  })
})

describe('the AI check box on a To check card', () => {
  it('never tells the coach "Your coach will check this one."', () => {
    // The student's sentence, kept by the server on a send the AI did not check.
    expect(coachSummary('Your coach will check this one.')).toBeNull()
    expect(coachSummary(null)).toBeNull()
    expect(coachSummary('')).toBeNull()
  })

  it('keeps what the AI wrote about the work', () => {
    expect(coachSummary('Photo 3 is dark; the rest are sharp.')).toBe('Photo 3 is dark; the rest are sharp.')
  })

  const OFF = 'The AI check is not switched on, so this one waits for you.'
  const sent = { status: 'needs_review' as const, ai_score: null as number | null, ai_error: null as string | null, ai_checked_at: null as string | null, reviewed_at: null as string | null, reviewed_by_name: null as string | null, review_note: null as string | null }

  it('says why a send waits for the coach only while it does wait', () => {
    expect(waitingNote({ ...sent, ai_error: OFF })).toBe(OFF)
    // The server keeps the sentence after the decision: a passed or sent-back card must not say it still waits.
    expect(waitingNote({ ...sent, status: 'passed', ai_error: OFF })).toBeNull()
    expect(waitingNote({ ...sent, status: 'needs_redo', ai_error: OFF })).toBeNull()
    expect(waitingNote(sent)).toBeNull()
  })

  it('shows a score the coach gave as the coach’s, never as the AI’s', () => {
    const coached = { ...sent, status: 'passed' as const, ai_score: 8, ai_error: OFF, reviewed_at: '2026-12-22T10:00:00.000Z', reviewed_by_name: 'Asha' }
    // The AI never looked at this one: the 8 is Asha's.
    expect(scoreBy(coached)).toBe('coach')
    expect(decidedWords(coached)).toBe('Asha decided on 22 Dec · 8/10')
    // The AI scored it and nobody has decided: the score is the AI's.
    const ai = { ...sent, ai_score: 6, ai_checked_at: '2026-12-21T10:00:00.000Z' }
    expect(scoreBy(ai)).toBe('ai')
    expect(decidedWords(ai)).toBeNull()
    // Passed by a person after the AI scored it: the pass stands at that score, shown with their name.
    expect(scoreBy({ ...ai, status: 'passed', reviewed_at: '2026-12-22T10:00:00.000Z' })).toBe('coach')
    // Sent back with a note: the AI's score stays the AI's, and the note is said.
    const redo = { ...ai, status: 'needs_redo' as const, reviewed_at: '2026-12-22T10:00:00.000Z', reviewed_by_name: 'Asha', review_note: 'Fix the white balance' }
    expect(scoreBy(redo)).toBe('ai')
    expect(decidedWords(redo)).toBe('Asha decided on 22 Dec: “Fix the white balance”')
    expect(scoreBy(sent)).toBeNull()
  })
})

describe('a To check card on a phone', () => {
  it('lets its one column shrink, so a long link is cut short and never pushes the card off the screen', () => {
    // A grid column is as wide as its longest unbroken word unless it is told it may be narrower.
    const card = readFileSync(join(import.meta.dirname, 'ToCheckTab.tsx'), 'utf8')
    expect(card).toMatch(/className="mt-4 grid grid-cols-\[minmax\(0,1fr\)\] gap-5 lg:grid-cols-/)
  })
})

describe('the chips above To check', () => {
  const work = (n: number, submitted: number, to_check: number) => ({ id: testMission(n, null).work!.id, submitted, passed: 0, to_check, due_at: null })
  const o = testOverview({
    missions: [testMission(7, null, { work: work(7, 9, 0) }), testMission(8, null, { work: work(8, 8, 1) }), testMission(9, null, { work: work(9, 7, 2) })],
    monthly: [{ id: testId(700), title: 'Album', due_at: null, submitted: 4, passed: 2, to_check: 1 }],
  })

  it('show only missions with something waiting, with counts, and All first', () => {
    expect(queueChips(o, 'to_check').map((c) => `${c.label} ${c.count}`)).toEqual(['All 4', 'Mission 8 1', 'Mission 9 2', 'Monthly 1'])
    expect(queueChips(o, 'to_check').map((c) => c.value)).toEqual(['', 'm8', 'm9', 'monthly'])
    expect(queueChips(o, 'all').map((c) => `${c.label} ${c.count}`)).toEqual(['All 28', 'Mission 7 9', 'Mission 8 8', 'Mission 9 7', 'Monthly 4'])
  })

  it('keep a mission in the address in a shape the router hands back unchanged', () => {
    // JSON reads "9" as a number, so the router would write the string back in quotes; "m9" stays as it is.
    expect(chipOf(9)).toBe('m9')
    expect(() => JSON.parse(chipOf(9))).toThrow()
    expect([missionOfChip('m9'), missionOfChip('monthly'), missionOfChip(''), missionOfChip('"9"'), missionOfChip('mx')]).toEqual(['9', 'monthly', '', '', ''])
  })

  it('are not shown when there is only one place to look', () => {
    const one = testOverview({ missions: [testMission(9, null, { work: work(9, 7, 2) })] })
    expect(queueChips(one, 'to_check')).toEqual([])
    expect(queueChips(testOverview(), 'to_check')).toEqual([])
  })
})
