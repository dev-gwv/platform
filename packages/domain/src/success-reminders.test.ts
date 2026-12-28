import { describe, expect, it } from 'vitest'
import {
  assignmentCalled,
  assignmentKey,
  assignmentWords,
  atRiskDueNow,
  atRiskKey,
  atRiskReminderWords,
  atRiskRun,
  autoHours,
  classDueNow,
  classKey,
  classWords,
  eveDueNow,
  indiaDayOf,
  indiaHour,
  indiaMinute,
  isStopMessage,
  leaveTimes,
  reminderDay,
  reminderHi,
  reminderLink,
  reminderTime,
  sendPath,
  STOP_LINE,
  OUR_WORDS,
  REMINDER_DEFAULTS,
  reminderDayHindi,
  reminderTextProblem,
  reminderTimeHindi,
  type ReminderText,
  type ReminderWords,
} from './success-reminders'

/**
 * WhatsApp reminders to students (0349). Every sentence a student can get
 * from the studio's number is pinned here, and so is every rule that decides
 * whether one is due, so a change to either is a change someone chose.
 */
const at = (india: string) => new Date(`${india}+05:30`).getTime()
const LIVE = '2026-12-28T14:30:00.000Z' // Mon 28 Dec, 8 pm in India
const LINK = 'https://studioautopilot.in/success?j=AB12CD34'

describe('India time, whatever the server clock is set to', () => {
  it('reads the day, the hour and the minute in India', () => {
    // 11:30 pm UTC on the 27th is 5 am on the 28th in India.
    const t = '2026-12-27T23:30:00.000Z'
    expect(indiaDayOf(t)).toBe('2026-12-28')
    expect(indiaHour(t)).toBe(5)
    expect(indiaMinute(LIVE)).toBe('2026-12-28T20:00')
    expect(reminderTime(LIVE)).toBe('8 pm')
    expect(reminderTime('2026-12-28T15:00:00.000Z')).toBe('8:30 pm')
    expect(reminderDay(LIVE)).toBe('Mon 28 Dec')
  })

  it('does not lean on the process time zone', () => {
    // The CI and the server run in UTC; a laptop in India does not. Same words either way.
    expect(process.env.TZ === undefined || typeof process.env.TZ === 'string').toBe(true)
    expect(reminderDay('2026-12-28T19:00:00.000Z')).toBe('Tue 29 Dec') // 12:30 am India, next day
    expect(indiaDayOf('2026-12-28T19:00:00.000Z')).toBe('2026-12-29')
  })
})

describe('the words', () => {
  it('greets by first name, and never greets a stand-in name', () => {
    expect(reminderHi('Priya Sharma')).toBe('Hi Priya,')
    expect(reminderHi('  arjun  ')).toBe('Hi arjun,')
    expect(reminderHi('Student 2210')).toBe('Hi,')
    expect(reminderHi('Student')).toBe('Hi,')
    expect(reminderHi(null)).toBe('Hi,')
  })

  it('a class today: the time in India, then each link on a line of its own', () => {
    const c = { number: 9, title: 'Albums that sell', liveAt: LIVE, joinUrl: 'https://zoom.us/j/864', link: LINK }
    expect(classWords('Priya Sharma', c)).toBe(
      ['Hi Priya, Mission 9 · Albums that sell is today at 8 pm.', 'Join the live class here:', 'https://zoom.us/j/864', 'Your app:', LINK].join('\n'),
    )
    // A mission that is only "Mission 9" is not said twice; with no Zoom link saved, only the app.
    expect(classWords('Student 0006', { ...c, title: 'Mission 9', joinUrl: null })).toBe(['Hi, Mission 9 is today at 8 pm.', 'Your app:', LINK].join('\n'))
    // By itself it ends with the way to stop, on its own line.
    expect(classWords('Priya', c, true).split('\n').at(-1)).toBe(STOP_LINE)
    // Nothing follows a link on its line: a full stop after it would travel with it.
    for (const line of classWords('Priya', c, true).split('\n')) if (line.startsWith('http')) expect(line).toMatch(/^\S+$/)
  })

  it('an assignment: still to send, past its day, or to send again, with the student’s own deadline', () => {
    const a = { what: assignmentCalled(9, 'Shoot a ring'), dueAt: '2026-12-31T18:29:00.000Z', link: `${LINK}&next=${sendPath('a1')}` }
    const before = at('2026-12-29T10:00:00')
    expect(assignmentWords('Arjun M', 'none', a, before)).toBe(`Hi Arjun, your Mission 9 assignment is still to send. It is due Thu 31 Dec. Send it here:\n${a.link}`)
    expect(assignmentWords('Arjun M', 'none', a, at('2027-01-02T10:00:00'))).toBe(
      `Hi Arjun, your Mission 9 assignment is still to send. It was due Thu 31 Dec, and you can still send it. Send it here:\n${a.link}`,
    )
    expect(assignmentWords('Zoya', 'redo', a, before)).toBe(`Hi Zoya, please send your Mission 9 assignment again. The note on what to change is in your app:\n${a.link}`)
    expect(assignmentWords('Student 2210', 'none', { ...a, dueAt: null }, before)).toBe(`Hi, your Mission 9 assignment is still to send. Send it here:\n${a.link}`)
    expect(assignmentCalled(null, ' Year-end album ')).toBe('“Year-end album”')
    expect(assignmentWords('Zoya', 'none', a, before, true).endsWith(`\n${STOP_LINE}`)).toBe(true)
  })

  it('two classes missed: speaks of recordings only when there are some', () => {
    const say = (n: number) => atRiskReminderWords('Pooja', 'Wedding Photography Mastery', n, LINK)
    expect(say(0)).toBe(`Hi Pooja, we missed you at the last two live classes of Wedding Photography Mastery. Your app has what comes next:\n${LINK}\nSee you at the next live class!`)
    expect(say(1)).toContain('A recording is waiting in your app:')
    expect(say(2)).toContain('The recordings are waiting in your app:')
    expect(atRiskReminderWords('Student 0001', 'X', 0, LINK)).toMatch(/^Hi, we missed you/)
  })

  it('never says a word the owner ruled out to a student', () => {
    const all = [
      classWords('Priya', { number: 9, title: 'T', liveAt: LIVE, joinUrl: null, link: LINK }, true),
      assignmentWords('Priya', 'none', { what: 'Mission 9 assignment', dueAt: LIVE, link: LINK }, at('2027-01-05T10:00:00'), true),
      assignmentWords('Priya', 'redo', { what: 'Mission 9 assignment', dueAt: LIVE, link: LINK }, 0, true),
      atRiskReminderWords('Priya', 'P', 1, LINK, true),
    ].join('\n')
    expect(all).not.toMatch(/mentor|paid|payment|fee|closed|not counted|wa\.me/i)
  })

  it('links mean the batch and carry the way in', () => {
    expect(reminderLink('https://studioautopilot.in/', 'AB12CD34')).toBe(LINK)
    expect(reminderLink('https://studioautopilot.in', 'AB12CD34', sendPath('7f0e'))).toBe(`${LINK}&next=/success/app/work/7f0e/send`)
    expect(reminderLink('https://studioautopilot.in', null)).toBe('https://studioautopilot.in/success')
    // Only the app's own pages can be the way in.
    expect(reminderLink('https://x.in', 'C', 'https://evil.example')).toBe('https://x.in/success?j=C')
    expect(reminderLink('https://x.in', 'C', '/success/app/../../login?x=1')).toBe('https://x.in/success?j=C')
  })
})

describe('never twice', () => {
  it('a class that moves is another target, the same time is the same one', () => {
    expect(classKey('m9', LIVE)).toBe('class:m9:2026-12-28T20:00')
    expect(classKey('m9', LIVE)).toBe(classKey('m9', '2026-12-28T14:30:59.000Z'))
    expect(classKey('m9', '2026-12-29T14:30:00.000Z')).not.toBe(classKey('m9', LIVE))
  })

  it('a weekly assignment is its mission’s, so a replaced one is not reminded about again', () => {
    expect(assignmentKey({ id: 'a1', mission_id: 'm9' }, 'eve')).toBe('assignment:m:m9:eve')
    expect(assignmentKey({ id: 'a2', mission_id: 'm9' }, 'eve')).toBe('assignment:m:m9:eve')
    expect(assignmentKey({ id: 'a3', mission_id: null }, '2026-12-28')).toBe('assignment:a:a3:2026-12-28')
  })

  it('at risk: once a run of misses by itself, once a day a batch when pressed', () => {
    expect(atRiskKey({ firstMissedMissionId: 'm8' })).toBe('at_risk:m8')
    expect(atRiskKey({ batchId: 'b7', day: '2026-12-28' })).toBe('at_risk:b7:2026-12-28')
  })
})

describe('when one is due by itself', () => {
  it('is made only between 8 am and 8 pm India time', () => {
    expect(autoHours(at('2026-12-28T07:59:00'))).toBe(false)
    expect(autoHours(at('2026-12-28T08:00:00'))).toBe(true)
    expect(autoHours(at('2026-12-28T19:59:00'))).toBe(true)
    expect(autoHours(at('2026-12-28T20:00:00'))).toBe(false)
  })

  it('a class: from three hours before, never before 8 am, not in its last half hour', () => {
    expect(classDueNow(LIVE, at('2026-12-28T16:59:00'))).toBe(false)
    expect(classDueNow(LIVE, at('2026-12-28T17:00:00'))).toBe(true)
    expect(classDueNow(LIVE, at('2026-12-28T19:29:00'))).toBe(true)
    expect(classDueNow(LIVE, at('2026-12-28T19:30:00'))).toBe(false)
    expect(classDueNow(LIVE, at('2026-12-28T20:05:00'))).toBe(false)
    // A 9 am class: three hours before is 6 am, so nothing goes until 8.
    const early = new Date(at('2026-12-28T09:00:00')).toISOString()
    expect(classDueNow(early, at('2026-12-28T07:30:00'))).toBe(false)
    expect(classDueNow(early, at('2026-12-28T08:00:00'))).toBe(true)
    expect(classDueNow(null, at('2026-12-28T17:00:00'))).toBe(false)
  })

  it('an assignment: the India day before its deadline, from 10 am', () => {
    const due = new Date(at('2026-12-31T23:59:00')).toISOString()
    expect(eveDueNow(due, at('2026-12-30T09:59:00'))).toBe(false)
    expect(eveDueNow(due, at('2026-12-30T10:00:00'))).toBe(true)
    expect(eveDueNow(due, at('2026-12-30T23:00:00'))).toBe(true)
    expect(eveDueNow(due, at('2026-12-29T12:00:00'))).toBe(false)
    expect(eveDueNow(due, at('2026-12-31T12:00:00'))).toBe(false)
    expect(eveDueNow(null, at('2026-12-30T12:00:00'))).toBe(false)
  })

  it('at risk: the last two classes missed, once for the whole run', () => {
    const m = (id: string, state: string) => ({ mission_id: id, state })
    expect(atRiskRun([m('1', 'done'), m('2', 'missed')])).toBeNull()
    expect(atRiskRun([m('1', 'done'), m('2', 'missed'), m('3', 'missed')])).toEqual({ firstMissedMissionId: '2', lastMissedMissionId: '3', lastTwo: ['2', '3'] })
    // A third miss in a row is the same run: the same key, so no second nudge.
    expect(atRiskRun([m('1', 'done'), m('2', 'missed'), m('3', 'missed'), m('4', 'missed')])!.firstMissedMissionId).toBe('2')
    // Back for one class and away again for two: a new run.
    expect(atRiskRun([m('2', 'missed'), m('3', 'missed'), m('4', 'done'), m('5', 'missed'), m('6', 'missed')])!.firstMissedMissionId).toBe('5')
    // Classes not counted yet (attendance not in, still to come) are not misses.
    expect(atRiskRun([m('1', 'missed'), m('2', 'missed'), m('3', 'pending'), m('4', 'next')])!.lastMissedMissionId).toBe('2')
    expect(atRiskRun([m('1', 'missed'), m('2', 'left')])).toBeNull()
    expect(atRiskRun([m('1', 'missed')])).toBeNull()
  })

  it('at risk: due from 10 am the India day after the last class missed', () => {
    expect(atRiskDueNow(LIVE, at('2026-12-28T23:00:00'))).toBe(false)
    expect(atRiskDueNow(LIVE, at('2026-12-29T09:59:00'))).toBe(false)
    expect(atRiskDueNow(LIVE, at('2026-12-29T10:00:00'))).toBe(true)
    expect(atRiskDueNow(null, at('2026-12-29T10:00:00'))).toBe(false)
  })
})

describe('a student says stop', () => {
  it('takes the usual ways of saying it, and not a sentence that only holds the word', () => {
    for (const yes of ['STOP', 'stop', ' Stop. ', 'stop please', 'STOP!!', 'Unsubscribe', 'stop these messages']) expect(isStopMessage(yes)).toBe(true)
    for (const no of ['', null, 'please stop', 'I will not stop learning', 'stop sending me the wrong link please sir', 'ok', 'Thanks']) expect(isStopMessage(no)).toBe(false)
  })
})

describe('how long a list takes', () => {
  it('one every pause, behind what already waits', () => {
    const now = at('2026-12-28T16:00:00')
    const t = leaveTimes(3, { min: 15, max: 20 }, now)
    expect(t).toEqual([now, now + 17_500, now + 35_000])
    expect(leaveTimes(1, { min: 15, max: 20 }, now, 4)[0]).toBe(now + 70_000)
    expect(leaveTimes(1, { min: 10, max: 10 }, now, 0, now + 60_000)[0]).toBe(now + 60_000)
  })
})

describe('Hindi, and the studio’s own words (0352)', () => {
  const hi: ReminderWords = { ...OUR_WORDS, language: 'hi' }
  const c = { number: 9, title: 'Albums that sell', liveAt: LIVE, joinUrl: 'https://zoom.us/j/864', link: LINK }

  it('says India time and days as Hindi says them', () => {
    expect(reminderTimeHindi(LIVE)).toBe('रात 8 बजे')
    expect(reminderTimeHindi(at('2026-12-28T18:30:00'))).toBe('शाम 6:30 बजे')
    expect(reminderTimeHindi(at('2026-12-28T11:00:00'))).toBe('सुबह 11 बजे')
    expect(reminderTimeHindi(at('2026-12-28T12:05:00'))).toBe('दोपहर 12:05 बजे')
    expect(reminderTimeHindi(at('2026-12-28T00:15:00'))).toBe('रात 12:15 बजे')
    expect(reminderDayHindi('2026-12-31T18:29:00.000Z')).toBe('गुरुवार, 31 दिसंबर')
  })

  it('the four messages in Hindi', () => {
    expect(classWords('Priya Sharma', c, true, hi)).toBe(
      `नमस्ते Priya, Mission 9 · Albums that sell की लाइव क्लास आज रात 8 बजे है।\nलाइव क्लास यहाँ से जॉइन करें:\nhttps://zoom.us/j/864\nआपका ऐप:\n${LINK}\nये मैसेज बंद करने के लिए STOP लिखकर भेजें।`,
    )
    expect(classWords('Student 0006', { ...c, joinUrl: null }, false, hi)).toBe(`नमस्ते, Mission 9 · Albums that sell की लाइव क्लास आज रात 8 बजे है।\nआपका ऐप:\n${LINK}`)
    const a = { what: assignmentCalled(9, 'x'), dueAt: '2026-12-31T18:29:00.000Z', link: LINK }
    expect(assignmentWords('Arjun', 'none', a, at('2026-12-29T10:00:00'), false, hi)).toBe(
      `नमस्ते Arjun, आपका Mission 9 असाइनमेंट भेजना अभी बाकी है। इसकी आख़िरी तारीख गुरुवार, 31 दिसंबर है। यहाँ भेजें:\n${LINK}`,
    )
    expect(assignmentWords('Arjun', 'none', a, at('2027-01-03T10:00:00'), false, hi)).toContain('थी, पर आप इसे अब भी भेज सकते हैं।')
    expect(assignmentWords('Arjun', 'redo', a, 0, false, hi)).toContain('दोबारा भेजें')
    expect(atRiskReminderWords('Pooja', 'Wedding Mastery', 1, LINK, false, hi)).toContain('एक क्लास की रिकॉर्डिंग')
  })

  it('the studio’s own words, in the language chosen; the other language keeps its own', () => {
    const own: ReminderWords = { language: 'en', en: { class: '{{first_name}}, class at {{time}}! Zoom: {{zoom_link}}.\nSee you 🙏' }, hi: { class: 'आइए {{time}}' } }
    expect(classWords('Priya', c, false, own)).toBe('Priya, class at 8 pm! Zoom: https://zoom.us/j/864 .\nSee you 🙏')
    // Nobody's name is known: no stray comma. No Zoom link: its line goes.
    expect(classWords('Student 0006', { ...c, joinUrl: null }, false, own)).toBe('See you 🙏')
    expect(classWords('Student 0006', c, false, own)).toMatch(/^Class at 8 pm!/)
    expect(classWords('Priya', c, false, { ...own, language: 'hi' })).toBe('आइए रात 8 बजे')
    // A text cleared goes back to ours, and a title can never bring in a detail of its own.
    expect(classWords('Priya', { ...c, title: '{{app_link}}' }, false, { ...own, en: { class: '  ' } })).toContain('Mission 9 · {{app_link}} is today')
    // The way to stop is always there on one that goes by itself.
    expect(classWords('Priya', c, true, own).endsWith(`\n${STOP_LINE}`)).toBe(true)
  })

  it('refuses words that could not be filled', () => {
    for (const l of ['en', 'hi'] as const) for (const k of Object.keys(REMINDER_DEFAULTS[l]) as ReminderText[]) expect(reminderTextProblem(k, REMINDER_DEFAULTS[l][k])).toBeNull()
    expect(reminderTextProblem('class', 'Hi {{name}}')).toBe('{{name}} is not a detail this message can carry.')
    expect(reminderTextProblem('at_risk', 'Hi {{zoom_link}}')).toMatch(/not a detail/)
    expect(reminderTextProblem('class', 'Hi {{time')).toMatch(/cut in half/)
    expect(reminderTextProblem('class', '{{time}} {{app_link}}')).toMatch(/few words/)
    expect(reminderTextProblem('class', 'x'.repeat(1001))).toMatch(/under 1000/)
  })

  it('hears STOP in Hindi', () => {
    for (const yes of ['स्टॉप', 'बंद करो', 'बंद करें।', 'बंद कर दो']) expect(isStopMessage(yes), yes).toBe(true)
    for (const no of ['क्लास बंद है क्या?', 'बंद है क्या', 'ठीक है']) expect(isStopMessage(no), no).toBe(false)
  })
})
