import { describe, expect, it } from 'vitest'
import { validPrintedName } from '@ipc/domain'
import { checkSaid, whatToChange } from './check-note'
import { coachLink, coachMessage, lastFour } from './coach'
import { leadersLine } from './leaders-line'
import { joinCodeOf, mobileDigits, mobileHint, mobileShown, mobileState, offersAnotherBatch, openedLink, safeNext, SIGN_IN_START, signInScreen, signInStep, tidyName, type SignInScreen } from './sign-in'
import { firstLine, missionName, progressWords, W, workName } from './words'
import { ist, istMs, state } from './test-state'

describe('the sign-in screen’s rules', () => {
  it('reads a number however it was typed or pasted', () => {
    expect(mobileDigits('9876543210')).toBe('9876543210')
    expect(mobileDigits('+91 98765 43210')).toBe('9876543210')
    expect(mobileDigits('+91-98765-43210')).toBe('9876543210')
    expect(mobileDigits('098765 43210')).toBe('9876543210')
    expect(mobileDigits('0091 9876543210')).toBe('9876543210')
    // A number that itself starts with 91 is left alone.
    expect(mobileDigits('9198765432')).toBe('9198765432')
    expect(mobileDigits('98765')).toBe('98765')
    expect(mobileShown('9876543210')).toBe('98765 43210')
    expect(mobileShown('987')).toBe('987')
  })

  it('knows a number that is not a mobile', () => {
    expect(mobileState('')).toBe('empty')
    expect(mobileState('98765')).toBe('typing')
    expect(mobileState('9876543210')).toBe('ready')
    expect(mobileState('1234567890')).toBe('bad')
  })

  it('reads 91 typed in front, one key at a time, as the country code', () => {
    // The box asks after every key, as the person types.
    const typed = (keys: string) => [...keys].reduce((box, key) => mobileDigits(mobileShown(box) + key), '')
    expect(typed('919876500002')).toBe('9876500002')
    expect(typed('+919876500002')).toBe('9876500002')
    expect(typed('09876500002')).toBe('9876500002')
    // Eleven digits is "91" and nine of the ten: kept whole, and Continue stays off until the last one.
    expect(typed('91987650000')).toBe('91987650000')
    expect(mobileState('91987650000')).toBe('typing')
    expect(mobileShown('91987650000')).toBe('91987 650000')
    // A number that itself starts with 91 is ready at ten digits.
    expect(typed('9198765432')).toBe('9198765432')
    expect(mobileState('9198765432')).toBe('ready')
    // Any other number stops at ten, whatever else is typed.
    expect(typed('98765000021')).toBe('9876500002')
  })

  it('says why Continue is off: ten digits that are no mobile, and one key too many', () => {
    // Nothing is said while a number is still being typed, or once it is whole.
    for (const digits of ['', '9', '98765', '987654321', '9876543210', '9198765432']) expect(mobileHint(digits)).toBe(false)
    expect(mobileHint('1234567890')).toBe(true)
    // A number that begins with 91, and one stray key after it: the box holds eleven digits and Continue is off.
    const typed = (keys: string) => [...keys].reduce((box, key) => mobileDigits(mobileShown(box) + key), '')
    expect(typed('91987654321')).toBe('91987654321')
    expect(mobileState('91987654321')).toBe('typing')
    expect(mobileHint('91987654321')).toBe(true)
    // For someone typing the country code it is gone at the next key, which makes the ten digits.
    expect(mobileHint(typed('919876543210'))).toBe(false)
    // With the stray key taken off again, the number is whole.
    expect(mobileHint('9198765432')).toBe(false)
  })

  it('tells a link that is no batch’s any more from the plain address', () => {
    // No link at all: the plain address, whatever was asked about the code this phone remembers.
    for (const j of ['', '   ', null, undefined]) {
      expect(openedLink(j, false)).toBe('none')
      expect(openedLink(j, true)).toBe('none')
    }
    // A batch's link, also while its batch is still being read.
    expect(openedLink('AB12CD34', false)).toBe('batch')
    expect(openedLink(' ab12cd34 ', false)).toBe('batch')
    // Archived, or replaced by New link: the server answers "nobody's".
    expect(openedLink('AB12CD34', true)).toBe('dead')
    // Cut short in a copy, or not a code at all: it is not the plain address either.
    expect(joinCodeOf('ab1')).toBeNull()
    expect(openedLink('ab1', false)).toBe('dead')
    expect(openedLink('??', false)).toBe('dead')
  })

  it('after a link that no longer works, "Already a student? Sign in" never offers another batch to join', () => {
    // An archived batch's graduate: no batch knows the number any more, and the plain address would ask their name to join Batch 7.
    const join = { status: 'name', known: false }
    expect(offersAnotherBatch(join, true)).toBe(true)
    expect(offersAnotherBatch({ status: 'name' }, true)).toBe(true)
    expect(W.signIn.unknownOldLink).toBe('We could not find this number. Ask your coach for the new link.')
    // A student whose list had no name for them is asked for it, wherever they came from.
    expect(offersAnotherBatch({ status: 'name', known: true }, true)).toBe(false)
    // Signed in, or asked which of their batches: theirs already.
    expect(offersAnotherBatch({ status: 'ok' }, true)).toBe(false)
    expect(offersAnotherBatch({ status: 'pick' }, true)).toBe(false)
    // At the plain address opened by itself, a new number still joins as before.
    expect(offersAnotherBatch(join, false)).toBe(false)
  })

  it('"Use another number" comes back to an empty number box, from any step', () => {
    const batch = { batch_id: 'b7', batch_name: 'Batch 7', program_name: 'Wedding Photography Mastery' }
    const typed = signInScreen(SIGN_IN_START, { type: 'number', raw: '98111 00004' })
    expect(typed.digits).toBe('9811100004')
    expect(signInStep(typed)).toBe('number')

    const naming: SignInScreen = signInScreen(signInScreen(typed, { type: 'who', batch }), { type: 'name', raw: 'Priya' })
    expect(signInStep(naming)).toBe('name')
    const back = signInScreen(naming, { type: 'another' })
    expect(back).toEqual(SIGN_IN_START)
    expect(signInStep(back)).toBe('number')
    // Nothing is left in the box that Continue could send by itself.
    expect(mobileState(back.digits)).toBe('empty')

    const picking = signInScreen({ ...typed, error: 'x' }, { type: 'which', batches: [batch, { ...batch, batch_id: 'b6', batch_name: 'Batch 6' }] })
    expect(signInStep(picking)).toBe('batch')
    expect(signInScreen(picking, { type: 'another' })).toEqual(SIGN_IN_START)
  })

  it('moves between the steps as the server asks, and clears an error on the next key', () => {
    const batch = { batch_id: 'b7', batch_name: 'Batch 7', program_name: 'Wedding Photography Mastery' }
    const failed = signInScreen(signInScreen(SIGN_IN_START, { type: 'number', raw: '9811100004' }), { type: 'failed', message: 'We could not find this number.' })
    expect(failed.error).toBe('We could not find this number.')
    expect(signInScreen(failed, { type: 'number', raw: '98111000' }).error).toBeNull()
    expect(signInScreen(failed, { type: 'sending' })).toMatchObject({ error: null, digits: '9811100004' })
    // "Which batch?" and "What is your name?" are never both on.
    const which = signInScreen(signInScreen(failed, { type: 'who', batch }), { type: 'which', batches: [batch] })
    expect(which).toMatchObject({ joining: null, batches: [batch] })
    expect(signInScreen(which, { type: 'who', batch })).toMatchObject({ joining: batch, batches: null })
  })

  it('asks a student already on the list only who they are, and forgets that on the way back', () => {
    const batch = { batch_id: 'b7', batch_name: 'Batch 7', program_name: 'Wedding Photography Mastery' }
    const typed = signInScreen(SIGN_IN_START, { type: 'number', raw: '9811100004' })
    // A new number is joining the batch; a student its list had no name for is not joining anything.
    expect(signInScreen(typed, { type: 'who', batch })).toMatchObject({ joining: batch, known: false })
    const asked = signInScreen(typed, { type: 'who', batch, known: true })
    expect(asked).toMatchObject({ joining: batch, known: true, digits: '9811100004' })
    expect(signInStep(asked)).toBe('name')
    // "Use another number" starts clean: the next number is nobody's student until the server says so.
    expect(SIGN_IN_START.known).toBe(false)
    expect(signInScreen(signInScreen(asked, { type: 'name', raw: 'Neha' }), { type: 'another' })).toEqual(SIGN_IN_START)
    // Asked "Which batch?" next (another number, in two batches): nothing of the name step stays.
    expect(signInScreen(asked, { type: 'which', batches: [batch] })).toMatchObject({ joining: null, known: false })
    // And a new number after a known one is joining again.
    expect(signInScreen(asked, { type: 'who', batch })).toMatchObject({ joining: batch, known: false })
  })

  it('takes what cannot be seen out of a pasted name, as the server does', () => {
    // A name copied from a chat can carry text-direction marks, a zero-width space or a soft hyphen.
    const pasted = '\u202bNeha\u200b Ra\u00ado\u202c\u200e'
    expect(validPrintedName(pasted)).toBe(false)
    expect(tidyName(pasted)).toBe('Neha Rao')
    expect(validPrintedName(tidyName(pasted))).toBe(true)
    // The joiner a name is spelt with stays; a name made of nothing is still nothing.
    expect(tidyName('दर्\u200dया  पाटील')).toBe('दर्\u200dया पाटील')
    expect(tidyName('\u200b\u2060\ufeff')).toBe('')
  })

  it('takes a join code and a way back only in their own shapes', () => {
    expect(joinCodeOf(' ab12cd34 ')).toBe('AB12CD34')
    expect(joinCodeOf('ab-12')).toBe('AB12')
    expect(joinCodeOf('')).toBeNull()
    expect(joinCodeOf(null)).toBeNull()
    expect(safeNext('/success/app/work/1f0c-22/send')).toBe('/success/app/work/1f0c-22/send')
    expect(safeNext('/success/app')).toBe('/success/app')
    expect(safeNext('/success/application')).toBeNull()
    expect(safeNext('//evil.example/success/app')).toBeNull()
    expect(safeNext('/success/app//evil.example')).toBeNull()
    expect(safeNext('https://evil.example/success/app')).toBeNull()
    expect(safeNext('/settings')).toBeNull()
    expect(tidyName('  Priya   Nair ')).toBe('Priya Nair')
  })
})

describe('message your coach', () => {
  const s = state()
  it('opens WhatsApp with who they are, their batch and the last four digits', () => {
    expect(lastFour('XXXXXX0002')).toBe('0002')
    expect(coachMessage(s, W.toCoach.confirm)).toBe('Hi, I am Priya Nair from Batch 7 (my number ends 0002). I have sent every assignment. Could you confirm my certificate?')
    const link = coachLink(s, W.toCoach.help)!
    expect(link.by).toBe('whatsapp')
    expect(link.href.startsWith('https://wa.me/919811122233?text=')).toBe(true)
    expect(decodeURIComponent(link.href.split('text=')[1]!)).toContain('Batch 7')
  })

  it('falls back to email, then to nothing at all', () => {
    const mail = coachLink({ ...s, help: { whatsapp: null, email: 'help@example.com' } }, W.toCoach.help)!
    expect(mail.by).toBe('email')
    expect(mail.href.startsWith('mailto:help@example.com?subject=')).toBe(true)
    expect(coachLink({ ...s, help: { whatsapp: null, email: null } }, W.toCoach.help)).toBeNull()
    expect(coachLink({ ...s, help: { whatsapp: null, email: null } }, W.toCoach.help, 'work@example.com')?.by).toBe('email')
  })

  it('never gives the list’s stand-in for a name as who is writing', () => {
    const unnamed = state({ me: { name: 'Student 2210', first_name: 'Student', initials: 'S2', phone_masked: 'XXXXXX2210' } })
    expect(coachMessage(unnamed, W.toCoach.help)).toBe('Hi, I am a student of Batch 7 (my number ends 2210). I need help with ')
    expect(coachMessage({ ...unnamed, me: { ...unnamed.me, name: 'Student' } }, W.toCoach.confirm)).not.toContain('I am Student')
  })

  it('says "I was there" with the mission and its day', () => {
    expect(W.toCoach.iWasThere(9, ist('2026-12-20', '20:00'))).toBe('I was in Mission 9 on 20 Dec. My name in Zoom was ')
  })
})

describe('the line on top of Leaders', () => {
  const row = (rank: number, name: string, points: number, you = false) => ({ rank, name, initials: 'XX', points, attended: 1, past: 1, you })
  it('names the person just above', () => {
    const rows = [row(1, 'Asha K.', 900), row(2, 'Dev M.', 800), row(3, 'Riya S.', 770), row(4, 'Priya N.', 650, true)]
    expect(leadersLine(rows)).toBe('You are 4th · 120 points behind Riya S.')
    expect(leadersLine([row(1, 'Asha K.', 651), row(2, 'Priya N.', 650, true)])).toBe('You are 2nd · 1 point behind Asha K.')
  })
  it('at the top names the one just below; level and alone are said too', () => {
    expect(leadersLine([row(1, 'Priya N.', 900, true), row(2, 'Dev M.', 800)])).toBe('You are 1st · 100 points ahead of Dev M.')
    expect(leadersLine([row(1, 'Dev M.', 900), row(1, 'Priya N.', 900, true)])).toBe('You are 1st · level with Dev M.')
    expect(leadersLine([row(1, 'Priya N.', 900, true)])).toBe('You are 1st')
  })
  it('before any points says when the board starts', () => {
    expect(leadersLine([row(1, 'Dev M.', 0), row(1, 'Priya N.', 0, true)])).toBe('The board starts after the first live class.')
    expect(leadersLine([])).toBe('The board starts after the first live class.')
    expect(leadersLine([row(1, 'Dev M.', 10)])).toBeNull()
  })
})

describe('the student app’s words', () => {
  const NOW = istMs('2026-12-22', '18:00')
  it('names missions and assignments one way', () => {
    expect(missionName(9, 'Albums that sell')).toBe('Mission 9 · Albums that sell')
    expect(missionName(9, 'Mission 9')).toBe('Mission 9')
    expect(workName({ mission_number: 9, title: 'x' })).toBe("Mission 9's assignment")
    expect(workName({ mission_number: null, title: 'A full mock album' })).toBe('A full mock album')
    expect(W.next.send({ mission_number: 9, title: 'x' })).toBe("Send Mission 9's assignment")
    expect(W.next.again({ mission_number: 5, title: 'x' })).toBe('Send Mission 5 again')
    expect(W.next.catchUp({ mission_number: 3, title: 'x' })).toBe('Catch up: Mission 3')
    expect(W.next.better({ mission_number: 12, title: 'x' })).toBe('Your coach asked for a better Mission 12. Your certificate stays.')
  })
  it('says the next step’s lines as the spec has them', () => {
    expect(W.next.liveToday(ist('2026-12-22', '20:00'), NOW)).toBe('Today 8 pm · in 2 hours')
    expect(W.next.allDone(ist('2026-12-27', '20:00'), NOW)).toBe('All done. Next live class: Sun 27 Dec, 8 pm')
    expect(W.next.due(ist('2026-12-24', '23:59'), NOW)).toBe('Due in 2 days · Thu 24 Dec')
    expect(W.home.firstLive(ist('2026-12-27', '20:00'), NOW)).toBe('Your first live class: Sun 27 Dec, 8 pm')
    expect(W.home.toGo(5)).toBe('5 assignments to graduate')
    expect(W.home.toGo(1)).toBe('1 to go. Almost there.')
    expect(W.home.hi('Priya')).toBe('Hi Priya')
    expect(W.home.hi(null)).toBe('Hello')
    expect(W.waiting.sentAll(2)).toBe('All sent. 2 assignments are being checked.')
    expect(W.waiting.sentAll(1)).toBe('All sent. 1 assignment is being checked.')
    expect(W.waiting.beingChecked(2)).toBe('2 assignments are being checked.')
    expect(W.waiting.beingChecked(1)).toBe('1 assignment is being checked.')
    // A picture is labelled with the name on it, and with no name at all rather than a stand-in.
    expect(W.certificate.alt('Priya Nair')).toBe('Certificate of Priya Nair')
    expect(W.certificate.alt(null)).toBe('Certificate')
  })
  it('says the files and sending lines', () => {
    expect(W.work.keep(7)).toBe('Your photos are removed 7 days after they pass. Your result and points stay.')
    expect(W.work.removed(3, ist('2026-12-29'))).toBe('3 photos · removed on 29 Dec · result kept')
    expect(`${W.send.sending(2.1 * 1024 * 1024, 3.8 * 1024 * 1024)} · ${W.send.keepOpen.toLowerCase()}`).toBe('Sending · 2.1 of 3.8 MB · keep this screen open')
    expect(progressWords(300 * 1024, 900 * 1024)).toBe('300 of 900 KB')
    expect(W.sent.count(8, 12, 4)).toBe('8 of 12 · 4 to go')
    expect(`${W.sent.title} · ${W.sent.last(12, 12)}`).toBe('Sent · 12 of 12. We are checking it. Your certificate comes right after.')
    expect(W.certificate.need(5)).toBe('Send 5 more assignments to get your certificate')
    expect(W.certificate.need(1)).toBe('Send 1 more assignment to get your certificate')
    expect(W.certificate.nameOnce('Priya Nair')).toBe('You can change your name one time only. Save “Priya Nair”?')
  })
  it('keeps to the vocabulary: no "lives", "mentor", "redo" or "missed" anywhere', () => {
    const all: string[] = []
    const walk = (v: unknown) => {
      if (typeof v === 'string') all.push(v)
      else if (typeof v === 'function') {
        try {
          const out: unknown = (v as (...a: unknown[]) => unknown)(2, ist('2026-12-27', '20:00'), NOW)
          if (typeof out === 'string') all.push(out)
        } catch {
          /* a sentence that takes other things is tested where it is used */
        }
      } else if (v && typeof v === 'object') Object.values(v).forEach(walk)
    }
    walk(W)
    expect(all.length).toBeGreaterThan(150)
    for (const s of all) expect(s).not.toMatch(/\blives\b|mentor|\bredo\b|\bmissed\b|0%/i)
  })
  it('takes the first line of a note', () => {
    expect(firstLine('\n  Photo 2 is blurry.  \nMore')).toBe('Photo 2 is blurry.')
    expect(firstLine('')).toBeNull()
    expect(firstLine('x'.repeat(200))!.length).toBe(110)
  })
})

describe('the check’s note', () => {
  const HOLDING = 'Your coach will check this one.'
  it('is what a check found, never the server’s line for a send no check looked at', () => {
    expect(checkSaid({ ai_summary: 'Photo 3 is dark; the rest are sharp.' })).toBe('Photo 3 is dark; the rest are sharp.')
    expect(checkSaid({ ai_summary: HOLDING })).toBeNull()
    expect(checkSaid({ ai_summary: ` ${HOLDING} ` })).toBeNull()
    expect(checkSaid({ ai_summary: null })).toBeNull()
    expect(checkSaid({ ai_summary: '' })).toBeNull()
    expect(checkSaid(null)).toBeNull()
  })
  it('for a send asked for again, is the coach’s note first, then what the check found, else nothing', () => {
    expect(whatToChange({ review_note: 'Shoot it in daylight.', ai_summary: 'Photo 2 is blurry.' })).toBe('Shoot it in daylight.')
    expect(whatToChange({ review_note: null, ai_summary: 'Photo 2 is blurry.' })).toBe('Photo 2 is blurry.')
    // Asked again with no note, on a send no check looked at: there is nothing to quote.
    expect(whatToChange({ review_note: null, ai_summary: HOLDING })).toBeNull()
    expect(whatToChange({ review_note: 'Shoot it in daylight.', ai_summary: HOLDING })).toBe('Shoot it in daylight.')
    expect(whatToChange(undefined)).toBeNull()
  })
})

describe('the graduation moment', () => {
  it('draws the certificate itself for any name but the list’s stand-in', async () => {
    const { momentDrawsCertificate } = await import('./moment')
    expect(momentDrawsCertificate({ name: 'Priya Nair' })).toBe(true)
    // A name a coach wrote is the name on it, digits and all: its page asks "is this right?", so it is drawn here too.
    expect(momentDrawsCertificate({ name: 'Ravi Kumar 2' })).toBe(true)
    expect(momentDrawsCertificate({ name: 'Vb Kiran (Pune)' })).toBe(true)
    // The stand-in is asked about first, on the certificate's own page.
    expect(momentDrawsCertificate({ name: 'Student 2210' })).toBe(false)
    expect(momentDrawsCertificate({ name: 'Student' })).toBe(false)
    expect(momentDrawsCertificate(null)).toBe(false)
  })


  it('opens once, for a fresh certificate that stands', async () => {
    const { shouldCelebrate } = await import('./moment')
    const now = istMs('2026-12-22', '18:00')
    const c = { id: 'x', number: 'WPM-0042', code: 'ABCDEFGHJK', name: 'Priya Nair', issued_at: ist('2026-12-22', '10:00'), revoked_at: null }
    expect(shouldCelebrate(c, now, () => false)).toBe(true)
    expect(shouldCelebrate(c, now, (code) => code === 'ABCDEFGHJK')).toBe(false)
    expect(shouldCelebrate({ ...c, revoked_at: ist('2026-12-22', '12:00') }, now, () => false)).toBe(false)
    expect(shouldCelebrate({ ...c, issued_at: ist('2026-12-01') }, now, () => false)).toBe(false)
    expect(shouldCelebrate(null, now, () => false)).toBe(false)
  })
})
