import { describe, expect, it } from 'vitest'
import { moneyFilterCount, moneyFilterQuery, NO_MONEY_FILTER } from './MoneyFilter'
import { owedLine } from './MoneyOwedDialog'

describe('Money overview: Filter and who owes', () => {
  it('writes the filter for the API, a comma inside a word kept', () => {
    expect(moneyFilterQuery(NO_MONEY_FILTER)).toBe('')
    const f = { client: '', events: ['Pre-wedding, outdoor', 'Wedding'], sources: ['instagram'] }
    expect(new URLSearchParams(moneyFilterQuery(f)).get('events')).toBe('Pre-wedding, outdoor|Wedding')
    expect(moneyFilterCount(f)).toBe(2)
  })

  it('says what each row is, and never invents a due date', () => {
    const base = { kind: 'invoice' as const, invoice_number: 'INV-0002', project_name: 'Sharma Wedding' }
    expect(owedLine({ ...base, due_date: '2026-12-12', days_late: 10 })).toMatch(/^INV-0002 · Sharma Wedding · due 12 Dec.*, 10 days late$/)
    expect(owedLine({ ...base, due_date: null, days_late: 1 })).toBe('INV-0002 · Sharma Wedding · 1 day late')
    expect(owedLine({ kind: 'project', invoice_number: null, project_name: 'Sharma Wedding', due_date: null, days_late: 0 })).toBe('Sharma Wedding · no invoice for this part yet')
  })
})
