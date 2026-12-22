import type { MoneyExport, MoneyOverview } from '@ipc/contracts'
import type { XlsxCell, XlsxSheet } from '@/shared/xlsx-write'

const r = (rupees: number): XlsxCell => ({ rupees })
const d = (date: string | null): XlsxCell => ({ date })
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const sum = <T,>(rows: readonly T[], of: (row: T) => number) => r(Math.round(rows.reduce((a, x) => a + of(x), 0) * 100) / 100)

/** A list with its Total row under it, bold; just the header when it is empty. */
function listed(name: string, header: string[], widths: number[], rows: XlsxCell[][], total: XlsxCell[]): XlsxSheet {
  return { name, header, widths, rows: rows.length ? [...rows, total] : rows, bold: rows.length ? [rows.length] : [] }
}

/**
 * Money → Overview as an Excel file (phase 4): the page's own figures first,
 * then the financial year, then the rows behind each figure, so the studio or
 * its accountant can add them up and find the same numbers.
 */
export function moneyWorkbook(o: MoneyOverview, x: MoneyExport, about: { label: string; filter: string | null }): XlsxSheet[] {
  const blank: XlsxCell[] = []
  const summary: XlsxCell[][] = [
    [`Money · ${about.label}`],
    ['From', d(o.from)],
    ['To', d(o.to)],
    ...(about.filter ? [['Only', about.filter]] : []),
    blank,
    ['Booked', r(o.booked.amount), many(o.booked.count, 'project')],
    ['Invoiced (sales, with GST)', r(o.invoiced.amount), many(o.invoiced.count, 'invoice')],
    ['Turnover (without GST)', r(o.invoiced.turnover)],
    ['GST on invoices', r(o.invoiced.gst)],
    ['Received', r(o.received.amount), many(o.received.count, 'payment')],
    blank,
    // Money out is the whole studio's, so a filtered file leaves it out, as the page does.
    ...(o.filtered
      ? []
      : [
          ['Crew and payouts', r(o.spent.crew)],
          ['Expenses', r(o.spent.expenses)],
          ['Salaries', r(o.spent.salaries)],
          ['Fixed overheads', r(o.spent.overheads)],
          ['Money out', r(o.spent.total)],
          ['Left over (received less money out)', r(o.profit)],
          blank,
        ]),
    ['To collect today', r(o.to_collect.total), 'What clients owe on every date, not only this period'],
    ['Of that, no invoice yet', r(o.to_collect.not_invoiced)],
    ...(x.cut ? [blank, ['Only the first 5,000 rows of a long list are in this file. Pick a shorter period for the rest.']] : []),
  ]
  const months: XlsxCell[][] = o.months.map((m) => [
    new Date(`${m.month}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' }),
    r(m.invoiced),
    r(m.received),
    ...(o.filtered ? [] : [r(m.spent), r(Math.round((m.received - m.spent) * 100) / 100)]),
  ])
  return [
    { name: 'Summary', widths: [36, 18, 48], rows: summary, bold: [0] },
    listed(
      o.fy_label,
      ['Month', 'Invoiced', 'Received', ...(o.filtered ? [] : ['Spent', 'Left over'])],
      [14, 18, 18, 18, 18],
      months,
      ['Total', sum(o.months, (m) => m.invoiced), sum(o.months, (m) => m.received), ...(o.filtered ? [] : [sum(o.months, (m) => m.spent), sum(o.months, (m) => m.received - m.spent)])],
    ),
    listed(
      'Projects booked',
      ['Booked on', 'Project', 'Client', 'Value', 'Still to collect'],
      [14, 34, 26, 18, 18],
      x.projects.map((p) => [d(p.booked_on), p.name, p.client_name, r(p.value), r(p.to_collect)]),
      ['Total', '', '', sum(x.projects, (p) => p.value), sum(x.projects, (p) => p.to_collect)],
    ),
    listed(
      'Invoices',
      ['Date', 'Invoice', 'Client', 'Project', 'GST number', 'Without GST', 'GST', 'Total', 'Still owed', 'Due'],
      [14, 18, 26, 34, 20, 18, 16, 18, 18, 14],
      x.invoices.map((i) => [d(i.invoice_date), i.invoice_number, i.client_name, i.project_name, i.gst_number, r(i.turnover), r(i.gst), r(i.total), r(i.balance), d(i.due_date)]),
      ['Total', '', '', '', '', sum(x.invoices, (i) => i.turnover), sum(x.invoices, (i) => i.gst), sum(x.invoices, (i) => i.total), sum(x.invoices, (i) => i.balance)],
    ),
    listed(
      'Payments received',
      ['Date', 'Receipt', 'Client', 'Project', 'Invoice', 'Paid by', 'Reference', 'Amount'],
      [14, 18, 26, 34, 18, 16, 24, 18],
      x.payments.map((p) => [d(p.received_on), p.receipt_number, p.client_name, p.project_name, p.invoice_number, p.mode, p.reference, r(p.amount)]),
      ['Total', '', '', '', '', '', '', sum(x.payments, (p) => p.amount)],
    ),
    listed(
      'Who owes today',
      ['Client', 'Phone', 'Project', 'Invoice', 'Due', 'Days late', 'Owed'],
      [26, 18, 34, 18, 14, 12, 18],
      x.owed.map((w) => [w.client_name, w.client_phone, w.project_name, w.kind === 'invoice' ? w.invoice_number : 'No invoice yet', d(w.due_date), w.days_late || null, r(w.amount)]),
      ['Total', '', '', '', '', '', sum(x.owed, (w) => w.amount)],
    ),
  ]
}
