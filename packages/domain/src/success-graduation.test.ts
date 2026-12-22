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

  it('holds the certificate of a student the list gave no name, before anything the studio itself asks', () => {
    // Everything else is met: it is ready, and waits for a name to print.
    expect(graduationOf(DEFAULT_GRADUATION_RULE, { ...done, named: false })).toMatchObject({ ready: true, blocked: 'name' })
    expect(graduationOf(DEFAULT_GRADUATION_RULE, { ...done, named: true }).blocked).toBeNull()
    // Before "not paid", the design and "by hand": marking them paid would not give a certificate yet.
    expect(graduationOf(paidOnly, { ...done, paid: false, named: false }).blocked).toBe('name')
    expect(graduationOf({ ...DEFAULT_GRADUATION_RULE, auto_issue: false }, { ...done, design_saved: false, named: false }).blocked).toBe('name')
    // After what is not theirs to hurry: a class still to run, a check still running, attendance short.
    expect(graduationOf(DEFAULT_GRADUATION_RULE, { ...done, course_done: false, named: false }).blocked).toBe('course')
    expect(graduationOf({ ...DEFAULT_GRADUATION_RULE, min_attendance_pct: 80 }, { ...done, named: false }).blocked).toBe('attendance')
    // With work still to send there is nothing to hold.
    expect(graduationOf(DEFAULT_GRADUATION_RULE, { work: work('sent', 'none'), attended: 0, lives: 0, named: false }).blocked).toBeNull()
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

  it('never takes the name a list wrote where it had none', () => {
    // "Student 2210" fell to the digits already; the bare "Student" older lists wrote is letters, and went through.
    for (const name of ['Student', 'student', 'STUDENT', ' Student ', 'Student 2210']) expect(validPrintedName(name), name).toBe(false)
    // A person whose name only starts like it is a person.
    expect(validPrintedName('Student Kumar')).toBe(true)
  })

  it('takes a name in any script India writes in, with the marks and dots a name has', () => {
    const names = [
      "Mary D'Souza-Rao",
      'A. K. Sharma',
      'Sinéad O’Neil',
      'Nguyễn Thị Hoa',
      'प्रिया नायर',
      'ज़ोया ख़ान',
      'பிரியா நாயர்',
      'প্রিয়া নায়ার',
      'پریا نائر',
      'مُحَمَّد علی',
      'ప్రియ నాయర్',
      'ಪ್ರಿಯಾ ನಾಯರ್',
      'പ്രിയ നായർ',
      'પ્રિયા નાયર',
      'ਪ੍ਰਿਆ ਨਾਇਰ',
      'ପ୍ରିୟା ନାୟର',
    ]
    for (const name of names) {
      expect(validPrintedName(name), name).toBe(true)
      // However the phone stored its accents: as one letter, or as a letter and its marks.
      expect(validPrintedName(name.normalize('NFC')), name).toBe(true)
      expect(validPrintedName(name.normalize('NFD')), name).toBe(true)
    }
  })

  it('refuses what is not a word: emoji, brackets and commas, digits of any script, symbols', () => {
    const bad = [
      'Priya 🔥 Nair 👑',
      'Priya Nair (Gold Medalist), Best Student & Topper',
      'Dr. Priya Nair, Certified Master Photographer',
      '[Priya] `Nair`',
      'Priya ٣٤٥',
      'प्रिया १२',
      'Priya ＠＃＄ Nair',
      'Priya_Nair',
      'Student 2210',
    ]
    for (const name of bad) expect(validPrintedName(name), name).toBe(false)
  })

  it('refuses what cannot be seen, and a name made of marks or of nothing', () => {
    const bad = [
      // A text-direction override, a word joiner, a soft hyphen, a variation selector.
      'Priya \u202eriaN',
      'Priya\u2060 Nair',
      'Pri\u00adya',
      'Priya\ufe0f Nair',
      'Pri\u034fya',
      // Blank "letters" (Hangul fillers), alone or after a real one.
      '\u3164\u3164\u3164',
      'A\u3164\u3164',
      // Marks with no letter, a mark after a space, fifty marks on one letter.
      '\u0301\u0301\u0301',
      'Priya \u0301Nair',
      'P' + '\u0301\u0302\u0303\u0304\u0305'.repeat(10) + 'r',
      // Joiners alone, after a Latin letter, or two together.
      '\u200d\u200c\u200d',
      'A\u200d\u200d\u200d',
      'Pri\u200dya Nair',
      'Priya\u200d',
      '\u200dPriya',
    ]
    for (const name of bad) expect(validPrintedName(name), JSON.stringify(name)).toBe(false)
  })

  it('keeps a joiner where a script spells with one, and nowhere else', () => {
    const spelt = [
      // Marathi's half "र": the joining sign, then the joiner.
      'दर्\u200dया',
      // The two consonants kept apart on purpose.
      'क्\u200cषमा',
      'ஸ்\u200cரீதர்',
      // Bengali "Rachel": the joiner comes before the joining sign.
      'র\u200d্যাচেল',
      // "Rajan" as an older Malayalam keyboard types its last letter.
      'രാജന്\u200d',
      'ශ්\u200dරී ලංකා',
      // Urdu and Persian: two letters that must not join.
      'علی\u200cرضا',
    ]
    for (const name of spelt) expect(validPrintedName(name), name).toBe(true)
    // The same joiners with no joining sign beside them are only padding.
    for (const name of ['प\u200dरिया', 'பி\u200cரியா', 'প্রি\u200dয়া', 'علی\u200dرضا', 'नायर\u200d', 'क्\u200d\u200dष'])
      expect(validPrintedName(name), JSON.stringify(name)).toBe(false)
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
