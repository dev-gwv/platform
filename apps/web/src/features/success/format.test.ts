import { describe, expect, it } from 'vitest'
import {
  ago,
  callName,
  comingWords,
  dueShort,
  dueWords,
  firstName,
  hi,
  istDayLong,
  istInstant,
  istParts,
  istTime,
  istWeekday,
  istWhen,
  listWords,
  minutesText,
  plural,
  sentWords,
} from './format'

describe('Success Tracker times', () => {
  it('reads a live in India time', () => {
    expect(istWhen('2026-12-19T05:30:00Z')).toBe('Sat 19 Dec, 11 am')
    expect(istTime('2026-12-05T05:32:13Z')).toBe('11:02 am')
    expect(istWhen(null)).toBe('Time to be set')
  })

  it('round-trips a date and time typed in India', () => {
    const at = istInstant('2026-12-19', '11:00')!
    expect(at).toBe('2026-12-19T05:30:00.000Z')
    expect(istParts(at)).toEqual({ date: '2026-12-19', time: '11:00' })
    expect(istInstant('', '11:00')).toBeNull()
  })

  it('says durations and ages plainly', () => {
    expect(minutesText(116)).toBe('1 h 56 min')
    expect(minutesText(120)).toBe('2 h')
    expect(minutesText(45)).toBe('45 min')
    expect(ago(new Date(Date.now() - 4 * 60_000).toISOString())).toBe('4 min ago')
  })
})

describe('assignment deadlines', () => {
  const due = '2026-12-18T18:29:00.000Z' // Fri 18 Dec, 11:59 pm IST
  it('says how long is left by the India calendar', () => {
    expect(dueWords(due, new Date('2026-12-16T10:00:00+05:30').getTime())).toBe('Due in 2 days')
    expect(dueWords(due, new Date('2026-12-17T23:30:00+05:30').getTime())).toBe('Due tomorrow')
    expect(dueWords(due, new Date('2026-12-18T09:00:00+05:30').getTime())).toBe('Due today')
    expect(dueWords(due, new Date('2026-12-19T00:30:00+05:30').getTime())).toBe('1 day late')
    expect(dueWords(null)).toBe('No deadline yet')
  })
  it('says when a send went, against the deadline', () => {
    expect(sentWords('2026-12-16T14:44:00.000Z', due)).toBe(
      'Sent Wed 16 Dec, 8:14 pm · 2 days before the deadline',
    )
    expect(sentWords('2026-12-18T15:00:00.000Z', due)).toBe(
      'Sent Fri 18 Dec, 8:30 pm · on the deadline day',
    )
    expect(sentWords('2026-12-19T05:00:00.000Z', due)).toBe(
      'Sent Sat 19 Dec, 10:30 am · 1 day after the deadline',
    )
  })
})

describe('words for the admin screens', () => {
  const ist = (s: string) => new Date(`${s}:00+05:30`).getTime()
  it('says when a live class is, by the India calendar', () => {
    const live = '2026-12-27T14:30:00.000Z' // Sun 27 Dec, 8 pm IST
    expect(comingWords(live, ist('2026-12-24T10:00'))).toBe('In 3 days')
    expect(comingWords(live, ist('2026-12-26T23:50'))).toBe('Tomorrow at 8 pm')
    expect(comingWords(live, ist('2026-12-27T00:10'))).toBe('Today at 8 pm')
    expect(istDayLong(live)).toBe('Sun 27 Dec')
    expect(istWeekday(live)).toBe('Sun')
    expect(istDayLong(null)).toBe('')
  })
  it('puts a deadline inside a sentence', () => {
    const due = '2026-12-24T18:29:00.000Z' // Thu 24 Dec, 11:59 pm IST
    expect(dueShort(due, ist('2026-12-22T10:00'))).toBe('due Thu 24 Dec')
    // Nothing closes at the deadline: a late send is still taken, so the word is "was due".
    expect(dueShort(due, ist('2026-12-25T10:00'))).toBe('was due Thu 24 Dec')
    expect(dueShort(null)).toBe('')
  })
  it('counts and lists', () => {
    expect(plural(1, 'student')).toBe('1 student')
    expect(plural(3, 'student')).toBe('3 students')
    expect(plural(2, 'person', 'people')).toBe('2 people')
    expect(listWords([8])).toBe('8')
    expect(listWords([8, 9])).toBe('8 and 9')
    expect(listWords([7, 8, 9])).toBe('7, 8 and 9')
    expect(listWords([])).toBe('')
  })
})

describe('what a student is called', () => {
  it('greets by the first name, and without one while the list has given none', () => {
    expect(hi('Priya Nair')).toBe('Hi Priya,')
    expect(hi('  riya  ')).toBe('Hi riya,')
    // "Student 0006" is what a list wrote for a missing name: nobody is called that.
    expect(hi('Student 0006')).toBe('Hi,')
    expect(hi('Student')).toBe('Hi,')
    expect(hi('')).toBe('Hi,')
    // A name that merely starts with the word is a name.
    expect(hi('Student Kumar')).toBe('Hi Student,')
    expect([firstName('Priya Nair'), firstName('Student 0006')]).toEqual(['Priya', ''])
  })

  it('names them on the admin’s own screens by the first name, or by the whole stand-in', () => {
    expect(callName('Priya Nair')).toBe('Priya')
    expect(callName('Student 0006')).toBe('Student 0006')
  })
})
