import { describe, expect, it } from 'vitest'
import { coachLink, coachMessage, lastFour } from './coach'
import { leadersLine, sameBoard } from './leaders-line'
import { joinCodeOf, mobileDigits, mobileShown, mobileState, safeNext, tidyName } from './sign-in'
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
  it('knows when All time is the same board', () => {
    const rows = [row(1, 'Dev M.', 900), row(2, 'Priya N.', 800, true)]
    expect(sameBoard(rows, [...rows])).toBe(true)
    expect(sameBoard(rows, [...rows, row(3, 'Old S.', 100)])).toBe(false)
    expect(sameBoard(rows, [row(1, 'Dev M.', 1900), row(2, 'Priya N.', 800, true)])).toBe(false)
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

describe('the graduation moment', () => {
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
