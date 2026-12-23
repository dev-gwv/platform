import { describe, expect, it } from 'vitest'
import { moneyListLine } from './MoneyListDialog'

describe('a line behind a Money figure', () => {
  it('names the invoice, the project and the day', () => {
    expect(moneyListLine('invoiced', { invoice_number: 'INV-1', project_name: 'Mehta Wedding', date: '2026-12-12' })).toMatch(/^INV-1 · Mehta Wedding · 12 Dec/)
    expect(moneyListLine('booked', { invoice_number: null, project_name: 'Mehta Wedding', date: '2026-12-12' })).toMatch(/^Mehta Wedding · 12 Dec/)
    expect(moneyListLine('received', { invoice_number: null, project_name: null, date: '2026-12-12' })).toMatch(/^12 Dec/)
  })
})
