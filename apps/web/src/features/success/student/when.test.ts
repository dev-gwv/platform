import { describe, expect, it } from 'vitest'
import { clock, dayGap, dayWords, dueWords, inWords, isOver, joinableNow, longDay, minutesWords, monthName, ordinal, sameMonth, shortDay, sizeWords, weekDay, whenWords } from './when'

// Sun 27 Dec 2026, 8 pm in India.
const LIVE = '2026-12-27T14:30:00Z'
const istNow = (day: string, time: string) => new Date(`${day}T${time}:00+05:30`).getTime()

describe('the student app’s dates', () => {
  it('reads a time and a day in India', () => {
    expect(clock(LIVE)).toBe('8 pm')
    expect(clock('2026-12-27T14:35:00Z')).toBe('8:05 pm')
    expect(shortDay(LIVE)).toBe('27 Dec')
    expect(weekDay(LIVE)).toBe('Sun 27 Dec')
    expect(monthName(LIVE)).toBe('December')
    expect(longDay(LIVE)).toBe('27 Dec 2026')
  })

  it('says Today and Tomorrow by the India calendar, not the phone’s', () => {
    expect(whenWords(LIVE, istNow('2026-12-27', '18:00'))).toBe('Today 8 pm')
    expect(whenWords(LIVE, istNow('2026-12-26', '23:50'))).toBe('Tomorrow 8 pm')
    expect(whenWords(LIVE, istNow('2026-12-22', '10:00'))).toBe('Sun 27 Dec, 8 pm')
    // 12:30 am in India is still the day before in UTC.
    expect(dayWords(LIVE, istNow('2026-12-27', '00:30'))).toBe('Today')
    expect(dayWords(LIVE, istNow('2026-12-28', '09:00'))).toBe('Sun 27 Dec')
    expect(dayGap(LIVE, istNow('2026-12-28', '09:00'))).toBe(-1)
  })

  it('says how far off a live class is', () => {
    expect(inWords(LIVE, istNow('2026-12-27', '18:00'))).toBe('in 2 hours')
    expect(inWords(LIVE, istNow('2026-12-27', '19:40'))).toBe('in 20 minutes')
    expect(inWords(LIVE, istNow('2026-12-27', '19:59'))).toBe('in 1 minute')
    expect(inWords(LIVE, istNow('2026-12-27', '20:10'))).toBe('now')
    expect(inWords(LIVE, istNow('2026-12-26', '22:00'))).toBe('in 22 hours')
    expect(inWords(LIVE, istNow('2026-12-26', '10:00'))).toBe('tomorrow')
    expect(inWords(LIVE, istNow('2026-12-22', '10:00'))).toBe('in 5 days')
  })

  it('says a deadline by the calendar day', () => {
    const due = '2026-12-24T18:29:00Z' // Thu 24 Dec, 11:59 pm
    expect(dueWords(due, istNow('2026-12-24', '09:00'))).toBe('due today')
    expect(dueWords(due, istNow('2026-12-23', '23:00'))).toBe('due tomorrow')
    expect(dueWords(due, istNow('2026-12-22', '09:00'))).toBe('due in 2 days')
    expect(isOver(due, istNow('2026-12-25', '00:01'))).toBe(true)
    expect(isOver(due, istNow('2026-12-24', '23:00'))).toBe(false)
    expect(isOver(null, 0)).toBe(false)
  })

  it('knows when a live class can be joined: from its start to half an hour past its planned end, with a link', () => {
    const m = { join_url: 'https://zoom.us/j/1', live_at: LIVE, duration_min: 120 }
    expect(joinableNow(m, istNow('2026-12-27', '19:59'))).toBe(false)
    expect(joinableNow(m, istNow('2026-12-27', '20:00'))).toBe(true)
    expect(joinableNow(m, istNow('2026-12-27', '22:29'))).toBe(true)
    expect(joinableNow(m, istNow('2026-12-27', '22:30'))).toBe(false)
    expect(joinableNow({ ...m, join_url: null }, istNow('2026-12-27', '20:30'))).toBe(false)
    expect(joinableNow({ ...m, live_at: null }, istNow('2026-12-27', '20:30'))).toBe(false)
  })

  it('knows the India month', () => {
    expect(sameMonth('2026-11-30T19:00:00Z', istNow('2026-12-05', '10:00'))).toBe(true) // 1 Dec, 12:30 am in India
    expect(sameMonth('2026-11-30T10:00:00Z', istNow('2026-12-05', '10:00'))).toBe(false)
  })

  it('says lengths, sizes and places plainly', () => {
    expect(minutesWords(112)).toBe('1 h 52 min')
    expect(minutesWords(120)).toBe('2 h')
    expect(minutesWords(45)).toBe('45 min')
    expect(sizeWords(2.1 * 1024 * 1024)).toBe('2.1 MB')
    expect(sizeWords(860 * 1024)).toBe('860 KB')
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 103, 111].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '103rd', '111th'])
  })
})
