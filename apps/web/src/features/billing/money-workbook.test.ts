import { describe, expect, it } from 'vitest'
import type { MoneyExport, MoneyOverview } from '@ipc/contracts'
import { readXlsxRows } from '@/shared/xlsx-read'
import { excelDay, xlsxBlob } from '@/shared/xlsx-write'
import { moneyWorkbook } from './money-workbook'

const overview: MoneyOverview = {
  from: '2026-12-01',
  to: '2026-12-31',
  booked: { amount: 250000, count: 1 },
  invoiced: { amount: 118000, turnover: 100000, gst: 18000, count: 1 },
  received: { amount: 90000.5, count: 1 },
  spent: { crew: 20000, expenses: 5000, salaries: 0, overheads: 5000, total: 30000 },
  profit: 60000.5,
  to_collect: { total: 160000, not_invoiced: 132000, ages: [] },
  months: [{ month: '2026-12', invoiced: 118000, received: 90000.5, spent: 30000 }],
  fy_label: 'FY 2026-27',
  filtered: false,
}
const rows: MoneyExport = {
  projects: [{ booked_on: '2026-12-05', name: 'Mehta & Rao <Wedding>', client_name: '=HYPERLINK("x")', value: 250000, to_collect: 160000 }],
  invoices: [{ invoice_number: 'INV-1', invoice_date: '2026-12-06', due_date: null, client_name: 'मेहता', project_name: null, gst_number: null, turnover: 100000, gst: 18000, total: 118000, balance: 28000 }],
  payments: [],
  owed: [],
  cut: false,
}

describe('the Money Excel file', () => {
  const sheets = moneyWorkbook(overview, rows, { label: 'December 2026', filter: null })

  it('has the page, the year and the rows behind it, each list with its total', () => {
    expect(sheets.map((s) => s.name)).toEqual(['Summary', 'FY 2026-27', 'Projects booked', 'Invoices', 'Payments received', 'Who owes today'])
    expect(sheets[3]!.rows.at(-1)).toEqual(['Total', '', '', '', '', { rupees: 100000 }, { rupees: 18000 }, { rupees: 118000 }, { rupees: 28000 }])
    expect(sheets[4]!.rows).toEqual([])
  })

  it('leaves the whole studio\'s money out of a filtered file', () => {
    const f = moneyWorkbook({ ...overview, filtered: true }, rows, { label: 'December 2026', filter: 'One client' })
    expect(JSON.stringify(f)).not.toContain('Money out')
    expect(f[1]!.header).toEqual(['Month', 'Invoiced', 'Received'])
    expect(f[0]!.rows).toContainEqual(['Only', 'One client'])
  })

  it('writes a file our own reader opens, with text as text', async () => {
    const blob = xlsxBlob([sheets[2]!])
    expect(await readXlsxRows(blob)).toEqual([
      ['Booked on', 'Project', 'Client', 'Value', 'Still to collect'],
      [String(excelDay('2026-12-05')), 'Mehta & Rao <Wedding>', '=HYPERLINK("x")', '250000', '160000'],
      ['Total', '', '', '250000', '160000'],
    ])
    expect(excelDay('2026-01-01')).toBe(46023)
  })

  it('draws an amount below zero in a format with its minus', async () => {
    const xml = await xlsxBlob([{ name: 'A', widths: [], rows: [[{ rupees: 5 }, { rupees: -52000 }, { rupees: -200000 }, { rupees: -20000000 }]] }]).text()
    expect([...xml.matchAll(/<c r="\w+" s="(\d+)"/g)].map((m) => m[1])).toEqual(['3', '5', '7', '9'])
    expect(xml).toContain('formatCode="0.00;\\-##,##0.00"')
  })
})
