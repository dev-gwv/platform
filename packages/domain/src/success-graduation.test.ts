import { describe, expect, it } from 'vitest'
import {
  DEFAULT_GRADUATION_RULE,
  graduationStage,
  printedName,
  validPrintedName,
  certificateNumber,
  graduationOf,
  graduationRule,
  graduationWords,
  normalCertCode,
  workStateOf,
} from './success-graduation'

const work = (...states: ('none' | 'checking' | 'sent' | 'redo' | 'passed')[]) => states.map((state, i) => ({ id: `a${i + 1}`, state }))

describe('graduating', () => {
  it('is the owner\'s rule by default: every assignment sent', () => {
    const g = graduationOf(DEFAULT_GRADUATION_RULE, { work: work('passed', 'sent', 'sent'), attended: 0, lives: 3 })
    expect(g).toMatchObject({ total: 3, done: 3, left: 0, ready: true, pct: 100, missing: [] })
  })

  it('names what is left, and a redo is not sent', () => {
    const g = graduationOf(DEFAULT_GRADUATION_RULE, { work: work('passed', 'redo', 'none', 'sent'), attended: 4, lives: 4 })
    expect(g).toMatchObject({ total: 4, done: 2, left: 2, ready: false, pct: 50 })
    expect(g.missing).toEqual(['a2', 'a3'])
  })

  it('can ask for a pass, allow some to be missed, and ask for attendance', () => {
    const rule = graduationRule({ work: 'passed', may_miss: 1, min_attendance_pct: 75 })
    expect(rule).toMatchObject({ paid_only: false, auto_issue: true })
    expect(graduationOf(rule, { work: work('passed', 'passed', 'sent'), attended: 3, lives: 4 })).toMatchObject({ needed: 2, done: 2, left: 0, attendance_ok: true, ready: true })
    expect(graduationOf(rule, { work: work('passed', 'sent', 'sent'), attended: 3, lives: 4 })).toMatchObject({ done: 1, left: 1, ready: false })
    expect(graduationOf(rule, { work: work('passed', 'passed', 'passed'), attended: 2, lives: 4 })).toMatchObject({ left: 0, attendance_pct: 50, attendance_ok: false, ready: false })
  })

  it('graduates nobody from a batch with no assignments, and always asks for at least one', () => {
    expect(graduationOf(DEFAULT_GRADUATION_RULE, { work: [], attended: 5, lives: 5 }).ready).toBe(false)
    // 'May miss 9' on a one-assignment batch still asks for that one.
    expect(graduationOf(graduationRule({ may_miss: 9 }), { work: work('none'), attended: 0, lives: 1 })).toMatchObject({ needed: 1, ready: false })
    expect(graduationOf(graduationRule({ may_miss: 9 }), { work: work('sent'), attended: 0, lives: 1 }).ready).toBe(true)
  })

  it('mends a broken stored rule', () => {
    expect(graduationRule(null)).toEqual(DEFAULT_GRADUATION_RULE)
    expect(graduationRule({ work: 'x', may_miss: -4, min_attendance_pct: '250', paid_only: 'no' })).toEqual({ work: 'sent', may_miss: 0, min_attendance_pct: 100, paid_only: false, auto_issue: true })
  })

  it('reads a send\'s status', () => {
    expect(['passed', 'needs_redo', 'needs_review', 'ai_checking', 'submitted', null].map(workStateOf)).toEqual(['passed', 'redo', 'sent', 'checking', 'checking', 'none'])
  })

  it('says the rule in a sentence', () => {
    expect(graduationWords(DEFAULT_GRADUATION_RULE)).toBe('To graduate, send every assignment.')
    expect(graduationWords({ ...DEFAULT_GRADUATION_RULE, work: 'passed', may_miss: 2, min_attendance_pct: 60 })).toBe('To graduate, pass all but 2 of the assignments and come to 60% of the lives.')
  })
})

describe('what holds a certificate back', () => {
  const done = { work: work('sent', 'passed'), attended: 1, lives: 2 }
  const paidOnly = { ...DEFAULT_GRADUATION_RULE, paid_only: true }
  it('says why the work is done but the certificate waits, the first reason that applies', () => {
    expect(graduationOf(DEFAULT_GRADUATION_RULE, { ...done, paid: false })).toMatchObject({ ready: true, blocked: null })
    expect(graduationOf(paidOnly, { ...done, paid: false })).toMatchObject({ ready: true, blocked: 'unpaid' })
    expect(graduationOf(paidOnly, { ...done, paid: true }).blocked).toBeNull()
    expect(graduationOf({ ...DEFAULT_GRADUATION_RULE, auto_issue: false }, done).blocked).toBe('coach')
    expect(graduationOf(DEFAULT_GRADUATION_RULE, { ...done, design_saved: false })).toMatchObject({ ready: true, blocked: 'design' })
    expect(graduationOf({ ...DEFAULT_GRADUATION_RULE, min_attendance_pct: 80 }, done)).toMatchObject({ ready: false, blocked: 'attendance' })
    expect(graduationOf(DEFAULT_GRADUATION_RULE, { work: work('sent', 'none'), attended: 0, lives: 0 }).blocked).toBeNull()
  })

  it('gives nothing while the course is still running, however much is sent', () => {
    const g = graduationOf(DEFAULT_GRADUATION_RULE, { ...done, course_done: false })
    expect(g).toMatchObject({ left: 0, pct: 100, ready: false, blocked: 'course' })
  })

  it('counts a send the AI is still checking, but waits for its answer before the certificate', () => {
    const g = graduationOf(DEFAULT_GRADUATION_RULE, { work: work('passed', 'checking'), attended: 2, lives: 2 })
    expect(g).toMatchObject({ done: 2, left: 0, checking: 1, ready: false, blocked: 'checking' })
    // The answer was "send it again": one is left.
    expect(graduationOf(DEFAULT_GRADUATION_RULE, { work: work('passed', 'redo'), attended: 2, lives: 2 })).toMatchObject({ left: 1, ready: false, blocked: null })
  })

  it('names the stage for the admin; a certificate taken back is its own stage, never "ready"', () => {
    const g = (left: number, ready = false) => ({ left, ready })
    expect(graduationStage(g(0, true), 'held', 0)).toBe('graduated')
    expect(graduationStage(g(0, true), 'taken_back', 0)).toBe('taken_back')
    expect(graduationStage(g(0, true), null, 0)).toBe('ready')
    expect(graduationStage(g(2), null, 0)).toBe('close')
    expect(graduationStage(g(5), null, 0)).toBe('on_way')
    expect(graduationStage(g(1), null, 1)).toBe('behind')
  })
})

describe('the name as printed', () => {
  it('gives capitals to a name typed all in one case, and leaves a mixed one alone', () => {
    expect(printedName('  PRIYA   NAIR ')).toBe('Priya Nair')
    expect(printedName('priya nair')).toBe('Priya Nair')
    expect(printedName("d'souza anne-marie")).toBe("D'Souza Anne-Marie")
    expect(printedName('McDonald Rao')).toBe('McDonald Rao')
    expect(printedName('प्रिया नायर')).toBe('प्रिया नायर')
  })

  it('takes words for a name, nothing else', () => {
    expect(['Priya Nair', "D'Souza", 'प्रिया', 'Li'].every(validPrintedName)).toBe(true)
    expect(['P', 'Priya 2', 'http://x.in', '<b>Priya</b>', '   ', '...', 'a'.repeat(61)].some(validPrintedName)).toBe(false)
  })
})

describe('the certificate number and code', () => {
  it('makes a short number from the program', () => {
    expect(certificateNumber('Wedding Photography Mastery', 42)).toBe('WPM-0042')
    expect(certificateNumber('  ', 3)).toBe('C-0003')
    expect(certificateNumber('IPC Diamond Inner Circle Programme 2027', 12345)).toBe('IDIC-12345')
  })

  it('reads a typed code, and refuses what is not one', () => {
    expect(normalCertCode(' k7p2-qx9m ')).toBe('K7P2QX9M')
    expect(normalCertCode('K7P2QX')).toBeNull()
    expect(normalCertCode('K7P2QX9O')).toBeNull()
    expect(normalCertCode("'; drop table")).toBeNull()
  })
})
