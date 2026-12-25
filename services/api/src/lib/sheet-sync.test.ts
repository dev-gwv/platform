import { describe, expect, it } from 'vitest'
import { supportTicket } from '@ipc/contracts'
import { appsScript, cell, istDay, istStamp, paidRow, readScriptReply, saleRow, saleWords, SALES_HEADERS, SUPPORT_HEADERS, supportRow } from './sheet-sync'

describe('the sales sheet (0319)', () => {
  it('keeps a value Sheets would run as a formula as text', () => {
    expect(cell('=IMPORTXML("x")')).toBe(`'=IMPORTXML("x")`)
    expect(cell('+919876543210')).toBe(`'+919876543210`)
    expect(cell('Pro,  yearly ')).toBe('Pro, yearly')
    expect(cell(null)).toBe('')
    expect(cell(4999)).toBe(4999)
  })

  it('writes dates in India time', () => {
    expect(istStamp('2026-12-05T12:40:00Z')).toBe('5 Dec 2026, 6:10 pm')
    expect(istDay('2027-01-12')).toBe('12 Jan 2027')
    expect(istDay(null)).toBe('')
  })

  it('says each action in words, with the amount to charge for a plan', () => {
    expect(saleWords({ action: 'platform.plan_assign', after: { plan_key: 'pro_y', start_today: true, kind: 'upgrade', charge: 23600 }, givenPlan: 'Diamond Pro' }))
      .toEqual({ what: 'Upgraded to Diamond Pro, from today', charge: 23600 })
    expect(saleWords({ action: 'platform.plan_assign', after: { plan_key: 'pro_y', start_today: false, kind: 'later', charge: 35388 }, givenPlan: 'Pro' }).what)
      .toBe('Gave plan Pro, after the current plan')
    expect(saleWords({ action: 'platform.plan_until', after: { until: '2027-01-12' }, givenPlan: null }).what).toBe('Access until 12 Jan 2027')
    expect(saleWords({ action: 'platform.gallery_photos', after: { added: 5000 }, givenPlan: null }).what).toBe('Added 5,000 gallery photos')
    expect(saleWords({ action: 'platform.wallet_credit', after: { amount_paise: 50000, reference: 'UTR1' }, givenPlan: null }))
      .toEqual({ what: 'Messaging wallet credited (ref UTR1)', charge: 500 })
    expect(saleWords({ action: 'platform.plan_assign', after: null, givenPlan: null }).charge).toBeNull()
  })

  it('makes a row as wide as its headers, key first', () => {
    const row = saleRow({
      id: 'a1', at: '2026-12-05T12:40:00Z', action: 'platform.plan_assign',
      after: { plan_key: 'pro', start_today: true, kind: 'buy', charge: 5899 }, studio: 'Mehta Studio', owner: 'Asha', phone: '919876543210',
      email: 'a@x.in', plan: 'Pro, monthly', givenPlan: 'Pro', accessUntil: '2027-01-05T00:00:00+05:30', by: 'Harsh',
    })
    expect(row).toHaveLength(SALES_HEADERS.length)
    expect(row[0]).toBe('a1')
    expect(row[2]).toBe('Gave plan Pro, from today')
    expect(row[5]).toBe(`'+919876543210`)
    expect(row[8]).toBe(5899)
  })
})

describe('a plan paid online (0348)', () => {
  const paid = {
    id: 'p1', at: '2026-12-25T06:30:00Z', kind: 'upgrade', paidPlan: 'Pro, yearly', paymentId: 'pay_ABC', amount: 70785.84,
    studio: 'Mehta Studio', owner: 'Asha', phone: '919876543210', email: 'a@x.in', plan: 'Pro, yearly', accessUntil: '2027-12-25T00:00:00+05:30',
  }
  it('is a sales row with the amount paid and no person to credit', () => {
    const row = paidRow(paid)
    expect(row).toHaveLength(SALES_HEADERS.length)
    expect(row.slice(0, 3)).toEqual(['p1', '25 Dec 2026, 12:00 pm', 'Paid online: upgraded to Pro, yearly (pay_ABC)'])
    expect(row[8]).toBe(70785.84)
    expect(row[10]).toBe('Paid online (Razorpay)')
  })
  it('says a renewal and a first purchase in their own words', () => {
    expect(paidRow({ ...paid, kind: 'renew' })[2]).toBe('Paid online: renewed Pro, yearly (pay_ABC)')
    expect(paidRow({ ...paid, kind: 'buy', paymentId: null, paidPlan: null })[2]).toBe('Paid online: a plan')
  })
})

describe('the support sheet (0319)', () => {
  it('makes one row per ticket, as wide as its headers', () => {
    const t = supportTicket.parse({
      id: 't1', status: 'open', kind: null, starts_at: '2026-12-05T10:00:00Z', ends_at: null, name: 'Asha', email: null,
      studio_name: 'Mehta Studio', company_id: null, meeting_url: null, booking_notes: null, brief: null, transcript: null,
      summary: null, next_action: null, due_on: null, solved_at: null, updated_at: '2026-12-05T10:00:00Z', watch: null,
      closed_by: null, followup: null, followup_sent_at: null, followup_via: null, issue_opened_at: null, issue_url: null,
      contact_phone: '919876543210', official_ready: false, source: 'form', has_call: false, topic: 'broken', urgency: 'blocking',
      problem: 'Save fails', asked_at: '2026-12-05T10:00:00Z',
    })
    const row = supportRow(t, 'https://app/t1')
    expect(row).toHaveLength(SUPPORT_HEADERS.length)
    expect(row.slice(0, 3)).toEqual(['t1', '5 Dec 2026, 3:30 pm', 'Support form'])
    expect(row[6]).toBe('Something is broken')
    expect(row[8]).toBe('Save fails')
    expect(row[9]).toBe('')
    expect(row.at(-1)).toBe('https://app/t1')
  })
})

describe('the Apps Script', () => {
  it('carries the secret and writes rows in place by their key', () => {
    const s = appsScript('abc123')
    expect(s).toContain("const SECRET = 'abc123';")
    expect(s).toContain('function doPost(e)')
    expect(s).toContain('keys.indexOf(String(row[0]))')
  })

  it('reads its answers, and says what to do when it is not the script', () => {
    expect(readScriptReply(200, '{"ok":true,"written":3}')).toEqual({ ok: true, written: 3 })
    expect(readScriptReply(200, '{"ok":false,"error":"wrong secret"}')).toMatchObject({ ok: false, error: expect.stringContaining('different secret') })
    expect(readScriptReply(200, '<html>Sign in</html>')).toMatchObject({ ok: false, error: expect.stringContaining('Anyone') })
    expect(readScriptReply(404, '')).toMatchObject({ ok: false })
  })
})
