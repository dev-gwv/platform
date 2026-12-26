import { describe, expect, it } from 'vitest'
import type { StMember } from '@ipc/contracts'
import {
  barPct,
  barWords,
  cameWords,
  exportName,
  exportTable,
  filterStudents,
  givenWords,
  importWords,
  initials,
  joinLink,
  listWords,
  missionStrip,
  nudgeText,
  openAfterRemove,
  paidGives,
  previewRoster,
  previewWords,
  readShow,
  readyWords,
  scoreWords,
  SHOW_ALL,
  showCounts,
  showOn,
  sortStudents,
  stageChip,
  studentWork,
  toGoWords,
  waitingWords,
  writeShow,
} from './students-logic'
import { testBatch } from './fixtures'

const member = (over: Partial<StMember>): StMember => ({
  id: '11111111-1111-4111-8111-111111111111',
  counting: false,
  name: 'Priya Nair',
  phone: '9876500002',
  email: null,
  source: 'sheet',
  paid: true,
  linked_at: null,
  last_seen_at: null,
  points: 7650,
  success_pct: 91,
  attended: 8,
  stayed: 6,
  at_risk: false,
  rank: 3,
  past: 9,
  work_done: 9,
  work_needed: 12,
  stage: 'on_way',
  waits_for: null,
  certificate: null,
  removed_at: null,
  no_reminders_at: null,
  no_reminders_by: null,
  ...over,
})

describe('the Students filter in the address', () => {
  it('reads one stage, Not paid, Joined themselves, or several', () => {
    expect(readShow('')).toEqual(SHOW_ALL)
    expect(readShow('ready')).toEqual({ ...SHOW_ALL, stage: 'ready' })
    expect(readShow('unpaid')).toEqual({ ...SHOW_ALL, unpaid: true })
    expect(readShow('ready,unpaid')).toEqual({ stage: 'ready', unpaid: true, self: false })
    expect(readShow('self')).toEqual({ ...SHOW_ALL, self: true })
    expect(readShow('self,unpaid')).toEqual({ stage: null, unpaid: true, self: true })
    expect(readShow('nonsense')).toEqual(SHOW_ALL)
  })

  it('writes it back the way it reads it', () => {
    expect(writeShow(SHOW_ALL)).toBe('')
    expect(writeShow({ ...SHOW_ALL, stage: 'graduated' })).toBe('graduated')
    expect(writeShow({ ...SHOW_ALL, stage: 'close', unpaid: true })).toBe('close,unpaid')
    expect(writeShow({ ...SHOW_ALL, self: true, unpaid: true })).toBe('self,unpaid')
    expect(readShow(writeShow({ stage: 'behind', unpaid: true, self: true }))).toEqual({ stage: 'behind', unpaid: true, self: true })
    expect([showOn(SHOW_ALL), showOn({ stage: 'ready', unpaid: true, self: true })]).toEqual([0, 3])
  })

  it('shows who joined by themselves, not everyone who is not paid', () => {
    const rows = [
      member({ name: 'Divya Nair', paid: false }),
      member({ name: 'Imran Sheikh', paid: false, source: 'self' }),
      member({ name: 'Kiran Rao', paid: false, source: 'webhook' }),
      member({ name: 'Tara Joined', paid: true, source: 'self' }),
    ]
    const names = (show: string) => filterStudents(rows, readShow(show), '').map((m) => m.name)
    expect(names('unpaid')).toEqual(['Divya Nair', 'Imran Sheikh', 'Kiran Rao'])
    expect(names('self')).toEqual(['Imran Sheikh', 'Tara Joined'])
    // What "See who" opens: the ones who joined by themselves and still wait to be marked paid.
    expect(names('self,unpaid')).toEqual(['Imran Sheikh'])
    expect(showCounts(rows).self).toBe(2)
  })

  it('filters by stage, by Not paid and by what is typed', () => {
    const rows = [
      member({ name: 'Priya Nair', stage: 'ready', paid: false }),
      member({ name: 'Aarav Sharma', phone: '9876500001', stage: 'ready' }),
      member({ name: 'Neha Agarwal', phone: '9876500012', email: 'neha@mail.com', stage: 'behind' }),
    ]
    const names = (show: string, search = '') => filterStudents(rows, readShow(show), search).map((m) => m.name)
    expect(names('ready')).toEqual(['Priya Nair', 'Aarav Sharma'])
    expect(names('ready,unpaid')).toEqual(['Priya Nair'])
    expect(names('unpaid')).toEqual(['Priya Nair'])
    expect(names('', 'aar')).toEqual(['Aarav Sharma'])
    expect(names('', '98765 00012')).toEqual(['Neha Agarwal'])
    expect(names('', 'neha@')).toEqual(['Neha Agarwal'])
    // One digit in a name search is not a phone search.
    expect(names('', 'batch 7')).toEqual([])
  })

  it('counts each chip over the whole batch', () => {
    const rows = [member({ stage: 'graduated' }), member({ stage: 'ready', paid: false }), member({ stage: 'close' }), member({ stage: 'close', paid: false })]
    expect(showCounts(rows)).toEqual({ graduated: 1, ready: 1, close: 2, behind: 0, unpaid: 2, self: 0 })
  })

  it('sorts by name, or by the rank the server gave', () => {
    const rows = [member({ name: 'rohit', rank: 2 }), member({ name: 'Aarav', rank: 3 }), member({ name: 'Priya', rank: 1 })]
    expect(sortStudents(rows, 'name').map((m) => m.name)).toEqual(['Aarav', 'Priya', 'rohit'])
    expect(sortStudents(rows, 'points').map((m) => m.name)).toEqual(['Priya', 'rohit', 'Aarav'])
  })
})

describe('a student row', () => {
  it('names the stage in one chip', () => {
    expect(stageChip(member({ stage: 'graduated' }))).toEqual({ label: 'Graduated', tone: 'green' })
    expect(stageChip(member({ stage: 'ready' }))).toEqual({ label: 'Ready', tone: 'amber' })
    expect(stageChip(member({ stage: 'taken_back' }))).toEqual({ label: 'Taken back', tone: 'slate' })
    expect(stageChip(member({ stage: 'close', work_done: 11 }))).toEqual({ label: '1 to go', tone: 'blue' })
    expect(stageChip(member({ stage: 'close', work_done: 10 }))).toEqual({ label: '2 to go', tone: 'blue' })
    expect(stageChip(member({ stage: 'behind' }))).toEqual({ label: 'Behind', tone: 'rose' })
    expect(stageChip(member({ stage: 'on_way' }))).toEqual({ label: 'On the way', tone: 'slate' })
  })

  it('says when the certificate waits only for the last class’s attendance', () => {
    // Everything sent, the classes over: "On the way" would say nothing of why there is no certificate.
    const waiting = member({ stage: 'on_way', work_done: 12, counting: true })
    expect(stageChip(waiting)).toEqual({ label: 'Waits for attendance', tone: 'slate' })
    expect(waitingWords(waiting, 'sent')).toBe('Everything is sent. The certificate waits for the last class’s attendance to be counted.')
    expect(waitingWords({ ...waiting, stage: 'on_way' }, 'passed')).toBe('Everything is passed. The certificate waits for the last class’s attendance to be counted.')
    expect(exportTable([waiting], 'sent', '').rows[0]![5]).toBe('Waits for attendance')
    // A certificate in hand is the whole story, whatever else the row carries.
    expect(stageChip(member({ stage: 'graduated', counting: true })).label).toBe('Graduated')
  })

  it('closes only the removed student’s own drawer once the lists have re-read', () => {
    const [farhan, esha] = ['11111111-1111-4111-8111-11111111111a', '11111111-1111-4111-8111-11111111111b']
    expect(openAfterRemove(farhan, farhan)).toBeNull()
    // Esha's drawer was opened while Farhan's removal was still re-reading the lists: it stays.
    expect(openAfterRemove(esha, farhan)).toBe(esha)
    expect(openAfterRemove(null, farhan)).toBeNull()
  })

  it('says the bar in words', () => {
    expect(barWords(member({}), 'sent')).toBe('9 of 12 sent')
    expect(barWords(member({}), 'passed')).toBe('9 of 12 passed')
    expect(barWords(member({ work_needed: 0, work_done: 0 }), 'sent')).toBe('No assignments yet')
    expect(barPct(member({}))).toBe(75)
    expect(barPct(member({ work_needed: 0 }))).toBe(0)
  })

  it('makes initials and the score line', () => {
    expect(initials('Priya Nair')).toBe('PN')
    expect(initials('  madonna ')).toBe('M')
    expect(initials('A B C')).toBe('AC')
    expect(scoreWords(member({}), 14)).toBe('7,650 points · 91% success · rank 3 of 14')
    expect(cameWords(member({}))).toBe('Came 8 of 9 live classes · stayed till the end in 6')
    expect(cameWords(member({ attended: 0, stayed: 0, past: 1 }))).toBe('Came 0 of 1 live class')
    expect(cameWords(member({ past: 0 }))).toBe('No live class has been counted yet')
  })
})

describe('Give their certificates', () => {
  it('is silent when nobody is ready', () => {
    expect(readyWords([member({ stage: 'close' })])).toBeNull()
  })

  it('offers all, or only the paid, when some are not marked paid', () => {
    const rows = [...Array(3).fill(member({ stage: 'ready' })), ...Array(2).fill(member({ stage: 'ready', paid: false })), member({ stage: 'graduated' })]
    expect(readyWords(rows)).toEqual({
      count: 5,
      paid: 3,
      unpaid: 2,
      unnamed: 0,
      unnamedId: null,
      sentence: '5 students finished.',
      title: 'Give certificates to 5 students?',
      detail: '2 are not marked paid.',
      noName: '',
      all: 'Give to all 5',
      onlyPaid: 'Only the 3 paid',
    })
  })

  it('leaves out a student the list gave no name, and says where to type it', () => {
    // Nothing is printed under "Student 2210": the server passes them over, so the question counts only the rest.
    const nameless = member({ id: '11111111-1111-4111-8111-1111111111aa', name: 'Student 2210', stage: 'ready', paid: false })
    expect(readyWords([member({ stage: 'ready' }), member({ stage: 'ready' }), nameless])).toMatchObject({
      count: 2,
      unpaid: 0,
      unnamed: 1,
      unnamedId: nameless.id,
      sentence: '3 students finished.',
      title: 'Give certificates to 2 students?',
      detail: '',
      noName: '1 has no name yet: open the student to type it.',
      all: 'Give certificates',
    })
    // Nobody can be given one in one go: the banner opens the first of them instead.
    expect(readyWords([nameless, { ...nameless, name: 'Student' }])).toMatchObject({ count: 0, unnamed: 2, unnamedId: nameless.id, sentence: '2 students finished.', noName: '2 have no name yet: open each one to type it.' })
    expect(waitingWords({ ...nameless, waits_for: 'coach' }, 'sent')).toBe('Finished everything, but has no name yet. Give the certificate here and type the name to print.')
  })

  it('has one button when there is nothing to tell apart', () => {
    expect(readyWords([member({ stage: 'ready' })])).toMatchObject({ sentence: '1 student finished.', title: 'Give the certificate to 1 student?', detail: '', all: 'Give the certificate', onlyPaid: null })
    expect(readyWords([member({ stage: 'ready', paid: false }), member({ stage: 'ready', paid: false })])).toMatchObject({ detail: 'None of them is marked paid.', all: 'Give certificates', onlyPaid: null })
    expect(readyWords([member({ stage: 'ready', paid: false })])).toMatchObject({ sentence: '1 student finished.', detail: 'Not marked paid.', all: 'Give the certificate', onlyPaid: null })
  })

  it('says what was given', () => {
    expect(givenWords(0)).toBe('Nobody was waiting for a certificate.')
    expect(givenWords(1)).toBe('1 certificate given.')
    expect(givenWords(5)).toBe('5 certificates given.')
  })
})

describe("a student's work", () => {
  const now = Date.parse('2026-12-22T10:00:00Z')
  const a = (n: number | null, over: Record<string, unknown> = {}) => ({
    id: `a${n ?? 'm'}`,
    kind: n === null ? ('monthly' as const) : ('weekly' as const),
    title: n === null ? 'December portfolio' : `Mission ${n} assignment`,
    mission_number: n,
    opens_at: null,
    due_at: '2026-12-24T18:29:00Z',
    ...over,
  })
  const assignments = [a(null), a(9), a(5, { due_at: '2026-11-20T18:29:00Z' }), a(10), a(8), a(7)]
  const sends = [
    { assignment_id: 'a8', status: 'needs_review' as const },
    { assignment_id: 'a7', status: 'needs_redo' as const },
    { assignment_id: 'am', status: 'ai_checking' as const },
  ]
  const ran = new Set([5, 7, 8, 9])

  it('puts the missions in order and gives each one state', () => {
    const lines = studentWork({ assignments, sends, ran, work: 'sent', now })
    expect(lines.map((l) => `${l.label}:${l.state}`)).toEqual([
      'Mission 5:late',
      'Mission 7:again',
      'Mission 8:done',
      'Mission 9:open',
      'Mission 10:later',
      'December portfolio:done',
    ])
  })

  it('asks for a pass when the batch does', () => {
    const lines = studentWork({ assignments, sends: [...sends, { assignment_id: 'a9', status: 'passed' as const }], ran, work: 'passed', now })
    expect(lines.map((l) => l.state)).toEqual(['late', 'again', 'checking', 'done', 'later', 'checking'])
  })

  it("opens an assignment on its own date, whatever its live class", () => {
    const lines = studentWork({ assignments: [a(10, { opens_at: '2026-12-21T00:00:00Z' }), a(9, { opens_at: '2026-12-30T00:00:00Z' })], sends: [], ran, work: 'sent', now })
    expect(lines.map((l) => `${l.label}:${l.state}`)).toEqual(['Mission 9:later', 'Mission 10:open'])
  })

  it('draws one tile a mission', () => {
    const lines = studentWork({ assignments, sends, ran, work: 'sent', now })
    const strip = missionStrip(
      [
        { number: 6, title: 'Mission 6', past: true },
        { number: 5, title: 'Light', past: true },
        { number: 10, title: 'Pricing', past: false },
        { number: 11, title: 'Mission 11', past: false },
      ],
      lines,
      'sent',
    )
    expect(strip).toEqual([
      { number: 5, state: 'late', words: 'Mission 5 · Light · not sent, past the deadline' },
      { number: 6, state: 'none', words: 'Mission 6 · nothing to send' },
      { number: 10, state: 'later', words: 'Mission 10 · Pricing · not open yet' },
      { number: 11, state: 'later', words: 'Mission 11 · not open yet' },
    ])
  })

  it('names what is still to send', () => {
    const lines = studentWork({ assignments, sends, ran, work: 'sent', now })
    expect(toGoWords(0, lines)).toBeNull()
    expect(toGoWords(3, lines)).toBe('3 to go: Mission 5, Mission 7 and Mission 9')
    expect(toGoWords(4, lines)).toBe('4 to go: Mission 5, Mission 7, Mission 9 and 1 not open yet')
    // The batch lets them miss one: any two of the three will do.
    expect(toGoWords(2, lines)).toBe('2 to go, from Mission 5, Mission 7 and Mission 9')
    expect(toGoWords(1, [{ id: 'x', label: 'Mission 12', mission: 12, state: 'later' }])).toBe('1 to go: not open yet')
    expect(toGoWords(1, [{ id: 'x', label: 'Mission 12', mission: 12, state: 'checking' }])).toBe('1 to go: sent, waiting for a check')
  })

  it('joins names the way a person would', () => {
    expect(listWords([])).toBe('')
    expect(listWords(['Mission 5'])).toBe('Mission 5')
    expect(listWords(['Mission 5', 'Mission 9'])).toBe('Mission 5 and Mission 9')
    expect(listWords(['A', 'B', 'C', 'D', 'E', 'F'])).toBe('A, B, C and 3 more')
  })

  it('writes the nudge with only what can be sent today', () => {
    const lines = studentWork({ assignments, sends, ran, work: 'sent', now })
    expect(nudgeText({ name: 'Riya Shah', program: 'Wedding Photography Mastery', batch: 'Batch 7', lines, link: 'https://app.test/success?j=AB12CD34' })).toBe(
      'Hi Riya, you have 3 assignments still to send for Wedding Photography Mastery (Batch 7): Mission 5, Mission 7 and Mission 9. Send them here: https://app.test/success?j=AB12CD34',
    )
    expect(nudgeText({ name: 'Riya', program: 'P', batch: 'B', lines: [{ id: 'x', label: 'Mission 5', mission: 5, state: 'open' }], link: 'L' })).toBe(
      'Hi Riya, you have 1 assignment still to send for P (B): Mission 5. Send it here: L',
    )
    // A student the list gave no name is not greeted as "Student".
    expect(nudgeText({ name: 'Student 0006', program: 'P', batch: 'B', lines: [{ id: 'x', label: 'Mission 5', mission: 5, state: 'open' }], link: 'L' })).toBe(
      'Hi, you have 1 assignment still to send for P (B): Mission 5. Send it here: L',
    )
  })

  it('says why there is no certificate yet', () => {
    expect(waitingWords(member({ stage: 'ready', waits_for: 'unpaid' }), 'sent')).toBe('Finished everything, but is not marked paid.')
    expect(waitingWords(member({ stage: 'ready', waits_for: 'design' }), 'sent')).toContain('Look at the certificate once')
    expect(waitingWords(member({ stage: 'ready', waits_for: 'coach' }), 'sent')).toContain('waits for you')
    expect(waitingWords(member({ stage: 'on_way', work_done: 12 }), 'sent')).toBe('Everything is sent so far. The certificate comes once the course has ended.')
    expect(waitingWords(member({ stage: 'close', work_done: 11 }), 'sent')).toBe('1 assignment to go before the certificate.')
    expect(waitingWords(member({ work_needed: 0, work_done: 0 }), 'sent')).toBe('This batch has no assignments yet.')
  })
})

describe('marking a finished student paid', () => {
  const waiting = member({ paid: false, stage: 'ready', waits_for: 'unpaid' })
  const batch = (auto_issue: boolean, certificate_saved: boolean) => {
    const b = testBatch({ certificate_saved })
    return { ...b, settings: { ...b.settings, graduation: { ...b.settings.graduation, paid_only: true, auto_issue } } }
  }

  it('gives the certificate at once only when nothing else holds it back', () => {
    expect(paidGives(waiting, batch(true, true))).toBe(true)
  })

  it('only marks them paid while the certificate is not saved, or the coach gives them by hand', () => {
    // After paid, the next thing in the way is the design, then the coach: nothing is given, so nothing is promised.
    expect(paidGives(waiting, batch(true, false))).toBe(false)
    expect(paidGives(waiting, batch(false, true))).toBe(false)
  })

  it('is not asked of a student who is not waiting on payment', () => {
    expect(paidGives(member({ paid: false, stage: 'on_way' }), batch(true, true))).toBe(false)
    expect(paidGives(member({ paid: false, stage: 'ready', waits_for: 'coach' }), batch(true, true))).toBe(false)
  })
})

describe('import and export', () => {
  it('says what an import did in one sentence', () => {
    expect(importWords({ added: 5, updated: 37, skipped: 3, removed: 1 })).toBe('5 added · 37 already here · 3 lines skipped (no mobile number) · 1 removed here, left out')
    expect(importWords({ added: 2, updated: 0, skipped: 0 })).toBe('2 added')
    // A paste marks everyone on it paid: a student switched to Not paid by hand is left, and it says so.
    expect(importWords({ added: 0, updated: 14, skipped: 0, removed: 0, unpaid_kept: 1 })).toBe('0 added · 14 already here · 1 marked not paid here, left as is')
  })

  it('previews a pasted list the way the server will read it', () => {
    const p = previewRoster('Name, Phone, Email\nPriya Shah, 98765 43210, priya@mail.com\nRohan Verma, 98111 22233\nNo Number Person\nPriya Again, 9876543210\n\n')
    // The header is not a student; the line without a number and the repeated number are left out.
    expect(p.lines).toBe(5)
    expect(p.rows.map((r) => r.phone)).toEqual(['9876543210', '9811122233'])
    expect(p.skipped).toBe(2)
    expect(previewWords(p)).toBe('2 students found · 2 lines left out (no mobile number, or the same number twice)')
    // No header: every line is a student.
    const plain = previewRoster('Meera Iyer, +91 99887 76655, meera@mail.com')
    expect(plain).toMatchObject({ lines: 1, skipped: 0 })
    expect(plain.rows[0]).toEqual({ name: 'Meera Iyer', phone: '9988776655', email: 'meera@mail.com' })
    expect(previewWords(plain)).toBe('1 student found')
    expect(previewWords(previewRoster(''))).toBe('')
    expect(previewWords(previewRoster('just words'))).toBe('No mobile numbers found. Put one student on each line: name, phone, email.')
  })

  it('exports the list with the certificate and its check link', () => {
    const rows = [
      member({ stage: 'graduated', work_done: 12, certificate: { id: 'c', number: 'WPM-0042', code: 'K7P2QX9MAB', name: 'Priya Nair', issued_at: '2027-01-14T19:30:00.000Z', revoked_at: null } }),
      member({ name: 'Rohit', phone: null, paid: false, stage: 'taken_back', certificate: { id: 'd', number: 'WPM-0043', code: 'ZZZZ2345AB', name: 'Rohit', issued_at: '2027-01-10T05:00:00.000Z', revoked_at: '2027-01-12T05:00:00.000Z' } }),
    ]
    const t = exportTable(rows, 'sent', 'https://app.test')
    expect(t.headers).toEqual(['Name', 'Phone', 'Paid', 'Came', 'Sent', 'Stage', 'Certificate number', 'Certificate date', 'Check link'])
    // 14 Jan 19:30 UTC is 15 Jan in India.
    expect(t.rows[0]).toEqual(['Priya Nair', '9876500002', 'Yes', '8 of 9', '12 of 12', 'Graduated', 'WPM-0042', '2027-01-15', 'https://app.test/c/K7P2QX9MAB'])
    expect(t.rows[1]).toEqual(['Rohit', '', 'No', '8 of 9', '9 of 12', 'Taken back', 'WPM-0043', '2027-01-10', ''])
    expect(exportTable([], 'passed', '').headers[4]).toBe('Passed')
  })

  it('names the file after the batch and the filter', () => {
    expect(exportName('Batch 7', { ...SHOW_ALL, stage: 'graduated' })).toBe('batch-7-graduated.csv')
    expect(exportName('Batch 7', { ...SHOW_ALL, unpaid: true })).toBe('batch-7-not-paid.csv')
    expect(exportName('Batch 7', { ...SHOW_ALL, self: true, unpaid: true })).toBe('batch-7-joined-themselves-not-paid.csv')
    expect(exportName('बैच', SHOW_ALL)).toBe('batch-students.csv')
  })

  it('builds the join link', () => {
    expect(joinLink('https://app.test', 'AB12CD34')).toBe('https://app.test/success?j=AB12CD34')
  })
})
