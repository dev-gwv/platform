import { Hono } from 'hono'
import { moneyExport, moneySummary, type MoneyExport } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { fail } from '../../middleware/errors'
import { attempt } from '../../lib/attempt'
import { todayInIndia } from '../../lib/dates'
import { withUser } from '../../lib/db'
import { moneyTotals, monthOf } from '../../lib/money-totals'
import { DAY, inProjects, openInvoices, readFilter, round, uninvoicedWork } from './routes-overview'

/** Rows one sheet of the Excel download can hold: years of a busy studio. */
const EXPORT_ROWS = 5000

export const billingMoneyExportRoutes = new Hono<AppEnv>()
  /** Home's money card: this month, by the overview's rules, without its chart and lists. */
  .get('/money-summary', async (c) => {
    const { from, to } = monthOf(todayInIndia())
    const t = await attempt(c, 'billing.money_summary', () => withUser(c.env, c.get('auth').userId, (sql) => moneyTotals(sql, from, to)))
    if (!t) fail(400, 'We could not load the month.')
    return c.json(moneySummary.parse({ from, to, ...t }))
  })

  /** The rows behind Money → Overview's figures, for its Excel download: same period, same Filter, same rules. */
  .get('/money-overview/export', async (c) => {
    const from = c.req.query('from') ?? ''
    const to = c.req.query('to') ?? ''
    if (!DAY.test(from) || !DAY.test(to)) fail(422, 'Pick a start and an end date.')
    if (to < from) fail(422, 'The end date is before the start date.')
    const f = readFilter(c)
    const today = todayInIndia()
    const data = await attempt(c, 'billing.money_export', () =>
      withUser(c.env, c.get('auth').userId, async (sql) => {
        const projects = await sql<MoneyExport['projects']>`
          select (p.created_at at time zone 'Asia/Kolkata')::date::text as booked_on, p.name, cl.name as client_name,
                 coalesce(p.total_cost, 0)::float8 as value, project_outstanding(p.id)::float8 as to_collect
            from projects p left join clients cl on cl.id = p.client_id
           where p.status <> 'cancelled' and ${inProjects(sql, f, sql.unsafe('p.id'))}
             and (p.created_at at time zone 'Asia/Kolkata')::date between ${from}::date and ${to}::date
           order by p.created_at limit ${EXPORT_ROWS}`
        const invoices = await sql<MoneyExport['invoices']>`
          select i.invoice_number, i.invoice_date::text as invoice_date, i.due_date::text as due_date, cl.name as client_name, p.name as project_name,
                 nullif(btrim(i.gst_number), '') as gst_number,
                 greatest(i.total - coalesce(i.tax, 0), 0)::float8 as turnover, coalesce(i.tax, 0)::float8 as gst, i.total::float8 as total,
                 greatest(coalesce(i.balance_due, 0), 0)::float8 as balance
            from invoices i
            left join projects p on p.id = i.project_id
            left join clients cl on cl.id = coalesce(i.client_id, p.client_id)
           where i.status not in ('draft', 'cancelled') and i.invoice_date between ${from}::date and ${to}::date
             and ${inProjects(sql, f, sql.unsafe('i.project_id'))}
           order by i.invoice_date, i.invoice_number limit ${EXPORT_ROWS}`
        const payments = await sql<MoneyExport['payments']>`
          select coalesce(rp.date_received, rp.paid_on)::text as received_on, rp.receipt_number, cl.name as client_name, p.name as project_name,
                 i.invoice_number, rp.mode, rp.reference, rp.amount::float8 as amount
            from received_payments rp
            left join invoices i on i.id = rp.invoice_id
            left join projects p on p.id = coalesce(rp.project_id, i.project_id)
            left join clients cl on cl.id = coalesce(p.client_id, i.client_id, rp.client_id)
           where rp.status = 'paid' and coalesce(rp.date_received, rp.paid_on) between ${from}::date and ${to}::date
             and ${inProjects(sql, f, sql.unsafe('coalesce(rp.project_id, i.project_id)'))}
           order by coalesce(rp.date_received, rp.paid_on), rp.created_at limit ${EXPORT_ROWS}`
        const open = await openInvoices(sql, f, today, EXPORT_ROWS)
        const work = await uninvoicedWork(sql, f, EXPORT_ROWS)
        return { projects, invoices, payments, open, work }
      }),
    )
    if (!data) fail(400, 'We could not make the Excel file.')
    return c.json(
      moneyExport.parse({
        projects: data.projects.map((p) => ({ ...p, value: round(p.value), to_collect: round(p.to_collect) })),
        invoices: data.invoices.map((i) => ({ ...i, turnover: round(i.turnover), gst: round(i.gst), total: round(i.total), balance: round(i.balance) })),
        payments: data.payments.map((p) => ({ ...p, amount: round(p.amount) })),
        owed: [...data.open, ...data.work].map((r) => ({ ...r, amount: round(r.amount) })),
        cut: [data.projects, data.invoices, data.payments, data.open, data.work].some((x) => x.length >= EXPORT_ROWS),
      }),
    )
  })
