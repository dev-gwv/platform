import { describe, expect, it } from 'vitest'
import { agoText, cameFromLine, cameFromWhere, indiaDay, nextStep, stuckDays, workingDaysBetween } from './lead-signals'

describe('workingDaysBetween', () => {
  it('counts the days after the first, Sundays left out', () => {
    // 12 Dec 2026 is a Saturday.
    expect(workingDaysBetween('2026-12-12', '2026-12-12')).toBe(0)
    expect(workingDaysBetween('2026-12-12', '2026-12-13')).toBe(0) // Sunday
    expect(workingDaysBetween('2026-12-12', '2026-12-14')).toBe(1) // Monday
    expect(workingDaysBetween('2026-12-11', '2026-12-14')).toBe(2) // Sat + Mon
    expect(workingDaysBetween('2026-12-07', '2026-12-14')).toBe(6) // a whole week
    expect(workingDaysBetween('2026-11-30', '2026-12-14')).toBe(12)
  })

  it('is zero backwards', () => {
    expect(workingDaysBetween('2026-12-14', '2026-12-10')).toBe(0)
  })
})

describe('stuckDays', () => {
  const now = new Date('2026-12-14T06:00:00Z') // Monday, 11:30 am in India
  it('is stuck after two working days in a stage', () => {
    expect(stuckDays({ status: 'contacted', stage_changed_at: '2026-12-11T06:00:00Z', created_at: '2026-12-01T00:00:00Z' }, now)).toBe(2)
    expect(stuckDays({ status: 'contacted', stage_changed_at: '2026-12-12T06:00:00Z', created_at: '2026-12-01T00:00:00Z' }, now)).toBeNull()
  })
  it('does not count Sunday', () => {
    // Moved Saturday: Sunday does not count, Monday is one day.
    expect(stuckDays({ status: 'new', stage_changed_at: '2026-12-12T12:00:00Z', created_at: '2026-12-12T12:00:00Z' }, now)).toBeNull()
  })
  it('falls back to when it came in', () => {
    expect(stuckDays({ status: 'new', stage_changed_at: null, created_at: '2026-12-07T06:00:00Z' }, now)).toBe(6)
  })
  it('is never stuck once booked, lost or archived', () => {
    const old = { stage_changed_at: '2026-10-01T00:00:00Z', created_at: '2026-10-01T00:00:00Z' }
    expect(stuckDays({ ...old, status: 'converted' }, now)).toBeNull()
    expect(stuckDays({ ...old, status: 'lost' }, now)).toBeNull()
    expect(stuckDays({ ...old, status: 'new', is_archived: true }, now)).toBeNull()
  })
  it('reads the day in India', () => {
    expect(indiaDay('2026-12-13T19:00:00Z')).toBe('2026-12-14')
  })
})

describe('came from', () => {
  const now = new Date('2026-12-12T10:00:00Z')
  it('names the QR, the referrer, the source', () => {
    expect(cameFromWhere({ source: 'enquiry', partner_name: 'Royal Banquets', partner_kind: 'partner' })).toBe('QR · Royal Banquets')
    expect(cameFromWhere({ source: 'enquiry', partner_name: "Priya & Rahul's Wedding", partner_kind: 'wedding' })).toBe("Priya & Rahul's Wedding QR")
    expect(cameFromWhere({ source: 'referral', referred_by_name: 'Sharma family' })).toBe('Referred by Sharma family')
    expect(cameFromWhere({ source: 'instagram' })).toBe('Instagram ad')
    expect(cameFromWhere({ source: 'facebook' })).toBe('Facebook lead ad')
    expect(cameFromWhere({ source: 'website' })).toBe('Website form')
    expect(cameFromWhere({ source: 'wedding_fair' })).toBe('Wedding fair')
    expect(cameFromWhere({ source: 'Shaadi.com' })).toBe('Shaadi.com')
    expect(cameFromWhere({ source: 'webform', source_label: 'Lotus Decor' })).toBe('Lotus Decor')
    expect(cameFromWhere({ source: 'manual' })).toBeNull()
    expect(cameFromWhere({ source: 'manual', created_via: 'import' })).toBe('Imported')
  })

  it('says when, in words', () => {
    expect(agoText('2026-12-12T08:00:00Z', now)).toBe('2 hours ago')
    expect(agoText('2026-12-12T09:59:30Z', now)).toBe('just now')
    expect(agoText('2026-12-12T09:15:00Z', now)).toBe('45 min ago')
    expect(agoText('2026-12-11T08:00:00Z', now)).toBe('yesterday')
    expect(agoText('2026-12-09T08:00:00Z', now)).toBe('3 days ago')
    expect(agoText('2026-10-01T08:00:00Z', now)).toBe('1 Oct')
  })

  it('builds the gold line', () => {
    expect(cameFromLine({ source: 'instagram', created_at: '2026-12-12T08:00:00Z' }, now)).toBe('Instagram ad · 2 hours ago')
    expect(cameFromLine({ source: 'enquiry', partner_name: 'Royal Banquets', created_at: '2026-12-11T08:00:00Z' }, now)).toBe(
      'QR · Royal Banquets · yesterday',
    )
    expect(cameFromLine({ source: 'referral', referred_by_name: 'Sharma family', created_at: '2026-12-01T08:00:00Z' }, now)).toBe(
      'Referred by Sharma family',
    )
    expect(
      cameFromLine({ source: 'instagram', created_at: '2026-11-01T08:00:00Z', status: 'converted', converted_at: '2026-12-10T08:00:00Z' }, now),
    ).toBe('Instagram ad · booked 2 days ago')
    expect(cameFromLine({ source: 'manual', created_at: '2026-12-09T08:00:00Z' }, now)).toBe('Added 3 days ago')
  })
})

describe('nextStep', () => {
  const now = new Date('2026-12-12T06:00:00Z') // Sat 11:30 am in India
  it('says when the next call is, in the studio’s words', () => {
    expect(nextStep(null, now)).toEqual({ kind: 'none', text: 'No next step' })
    expect(nextStep('2026-12-12T11:30:00Z', now).text).toBe('Call today 5 pm')
    expect(nextStep('2026-12-13T05:30:00Z', now, true).text).toBe('Call back tomorrow 11 am')
    expect(nextStep('2026-12-15T06:00:00Z', now).text).toBe('Call Tue 11:30 am')
    expect(nextStep('2027-01-14T06:00:00Z', now).text).toBe('Call 14 Jan')
  })
  it('counts late days in India', () => {
    expect(nextStep('2026-12-10T06:00:00Z', now)).toEqual({ kind: 'late', days: 2, text: 'Overdue 2 days' })
    expect(nextStep('2026-12-11T19:00:00Z', now)).toMatchObject({ kind: 'today' }) // 7 pm the 11th UTC is the 12th in India
  })
})
