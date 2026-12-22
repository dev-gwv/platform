import { describe, expect, it } from 'vitest'
import {
  DEFAULT_GRADUATION_RULE,
  graduationStage,
  certificateNumber,
  graduationOf,
  graduationRule,
  graduationWords,
  normalCertCode,
  workStateOf,
} from './success-graduation'

const work = (...states: ('none' | 'sent' | 'redo' | 'passed')[]) => states.map((state, i) => ({ id: `a${i + 1}`, state }))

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
    expect(rule).toMatchObject({ paid_only: true, auto_issue: true })
    expect(graduationOf(rule, { work: work('passed', 'passed', 'sent'), attended: 3, lives: 4 })).toMatchObject({ needed: 2, done: 2, left: 0, attendance_ok: true, ready: true })
    expect(graduationOf(rule, { work: work('passed', 'sent', 'sent'), attended: 3, lives: 4 })).toMatchObject({ done: 1, left: 1, ready: false })
    expect(graduationOf(rule, { work: work('passed', 'passed', 'passed'), attended: 2, lives: 4 })).toMatchObject({ left: 0, attendance_pct: 50, attendance_ok: false, ready: false })
  })

  it('graduates nobody from a batch with no assignments, or when all may be missed', () => {
    expect(graduationOf(DEFAULT_GRADUATION_RULE, { work: [], attended: 5, lives: 5 }).ready).toBe(false)
    expect(graduationOf(graduationRule({ may_miss: 9 }), { work: work('none'), attended: 0, lives: 1 }).ready).toBe(false)
  })

  it('mends a broken stored rule', () => {
    expect(graduationRule(null)).toEqual(DEFAULT_GRADUATION_RULE)
    expect(graduationRule({ work: 'x', may_miss: -4, min_attendance_pct: '250', paid_only: 'no' })).toEqual({ work: 'sent', may_miss: 0, min_attendance_pct: 100, paid_only: true, auto_issue: true })
  })

  it('reads a send\'s status', () => {
    expect(['passed', 'needs_redo', 'needs_review', 'ai_checking', 'submitted', null].map(workStateOf)).toEqual(['passed', 'redo', 'sent', 'sent', 'sent', 'none'])
  })

  it('says the rule in a sentence', () => {
    expect(graduationWords(DEFAULT_GRADUATION_RULE)).toBe('To graduate, send every assignment.')
    expect(graduationWords({ ...DEFAULT_GRADUATION_RULE, work: 'passed', may_miss: 2, min_attendance_pct: 60 })).toBe('To graduate, pass all but 2 of the assignments and come to 60% of the lives.')
  })
})

describe('what holds a certificate back', () => {
  const done = { work: work('sent', 'passed'), attended: 1, lives: 2 }
  it('says why the work is done but the certificate waits', () => {
    expect(graduationOf(DEFAULT_GRADUATION_RULE, { ...done, paid: true }).blocked).toBeNull()
    expect(graduationOf(DEFAULT_GRADUATION_RULE, { ...done, paid: false })).toMatchObject({ ready: true, blocked: 'unpaid' })
    expect(graduationOf({ ...DEFAULT_GRADUATION_RULE, paid_only: false }, { ...done, paid: false }).blocked).toBeNull()
    expect(graduationOf({ ...DEFAULT_GRADUATION_RULE, auto_issue: false }, { ...done, paid: true }).blocked).toBe('coach')
    expect(graduationOf({ ...DEFAULT_GRADUATION_RULE, min_attendance_pct: 80 }, { ...done, paid: true })).toMatchObject({ ready: false, blocked: 'attendance' })
    expect(graduationOf(DEFAULT_GRADUATION_RULE, { work: work('sent', 'none'), attended: 0, lives: 0, paid: false }).blocked).toBeNull()
  })

  it('names the stage for the admin', () => {
    const g = (left: number, ready = false) => ({ left, ready })
    expect(graduationStage(g(0, true), true, 0)).toBe('graduated')
    expect(graduationStage(g(0, true), false, 0)).toBe('ready')
    expect(graduationStage(g(2), false, 0)).toBe('close')
    expect(graduationStage(g(5), false, 0)).toBe('on_way')
    expect(graduationStage(g(1), false, 1)).toBe('behind')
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
