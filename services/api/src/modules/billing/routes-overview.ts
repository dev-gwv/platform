import { Hono } from 'hono'
import type { TransactionSql } from 'postgres'
import { moneyOverview, type MoneyOverviewAge, type MoneyOverviewFilters } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { fail } from '../../middleware/errors'
import { todayInIndia } from '../../lib/dates'
import { withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { rpcJson } from '../../lib/rpc'
import { filtersFrom, invoiceMatch, isFiltered, matchingProjects, paymentMatch, projectMatch } from './overview-filters'

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** The financial year (April to March) a day falls in: its first and last day. */
export function financialYearOf(day: string): { from: string; to: string; label: string } {
  const y = Number(day.slice(0, 4))
  const m = Number(day.slice(5, 7))
  const start = m >= 4 ? y : y - 1
  return { from: `${start}-04-01`, to: `${start + 1}-03-31`, label: `FY ${start}-${String((start + 1) % 100).padStart(2, '0')}` }
}

/** How late an open invoice is, in the groups the overview shows. */
export function ageOf(dueOn: string | null, today: string): MoneyOverviewAge {
  if (!dueOn || dueOn >= today) return 'not_due'
  const late = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dueOn}T00:00:00Z`)) / 86_400_000)
  if (late <= 15) return 'd1_15'
  if (late <= 30) return 'd16_30'
  if (late <= 45) return 'd31_45'
  return 'd45_plus'
}

const AGES: readonly MoneyOverviewAge[] = ['not_due', 'd1_15', 'd16_30', 'd31_45', 'd45_plus']

interface PnlLines {
  income?: number
  team_crew?: number
  team_payouts?: number
  project_expenses?: number
  salaries?: number
  overheads?: number
  studio_expenses?: number
}
const spentOf = (l: PnlLines) => ({
  crew: (l.team_crew ?? 0) + (l.team_payouts ?? 0),
  expenses: (l.project_expenses ?? 0) + (l.studio_expenses ?? 0),
  salaries: l.salaries ?? 0,
  overheads: l.overheads ?? 0,
})
const round = (n: number) => Math.round(n * 100) / 100

/**
 * Money out for the projects a filter keeps, month by month, on the cash
 * rules profit_and_loss uses (pnl_totals, 0167): crew paid by the day it was
 * paid, completed payouts by their period, project expenses by their date.
 * Salaries and overheads are the whole studio's, so a filter leaves them out.
 */
export async function filteredSpent(sql: TransactionSql, f: MoneyOverviewFilters, from: string, to: string) {
  const fp = matchingProjects(sql, f)
  return sql<{ month: string; crew: number; payouts: number; expenses: number }[]>`
    select to_char(x.day, 'YYYY-MM') as month,
           coalesce(sum(x.amount) filter (where x.part = 'crew'), 0)::float8 as crew,
           coalesce(sum(x.amount) filter (where x.part = 'payouts'), 0)::float8 as payouts,
           coalesce(sum(x.amount) filter (where x.part = 'expenses'), 0)::float8 as expenses
      from (
        select 'crew' as part, t.paid_date as day, t.amount_paid as amount
          from team_slot_settlements t
         where t.paid_date between ${from}::date and ${to}::date and t.project_id in (${fp})
        union all
        select 'payouts', coalesce(tp.period_end, tp.created_at::date), tp.amount
          from team_payouts tp
         where tp.status = 'completed' and coalesce(tp.period_end, tp.created_at::date) between ${from}::date and ${to}::date
           and tp.project_id in (${fp})
        union all
        select 'expenses', e.expense_date, expense_cash_out(e)
          from expenses e
         where e.expense_date between ${from}::date and ${to}::date and e.project_id in (${fp})
      ) x
     group by 1 order by 1`
}

export const billingOverviewRoutes = new Hono<AppEnv>()
  /**
   * Money → Overview: booked and invoiced side by side for the period, what
   * came in and went out, what clients owe today by age, and the financial
   * year month by month (owner, 21 Dec: "there is no clarity of the total
   * turnover and total sales").
   */
  .get('/money-overview', async (c) => {
    const today = todayInIndia()
    const from = c.req.query('from') ?? ''
    const to = c.req.query('to') ?? ''
    if (!DAY.test(from) || !DAY.test(to)) fail(422, 'Pick a start and an end date.')
    if (to < from) fail(422, 'The end date is before the start date.')
    const f = filtersFrom((k) => c.req.queries(k))
    const filtered = isFiltered(f)
    // The chart is the financial year the period ends in -- or this one, for a period that runs past today.
    const fy = financialYearOf(to > today ? today : to)
    const data = await attempt(c, 'billing.money_overview', () =>
      withUser(c.env, c.get('auth').userId, async (sql) => {
        const [booked] = await sql<{ amount: number; count: number }[]>`
          select coalesce(sum(p.total_cost), 0)::float8 as amount, count(*)::int as count
            from projects p
           where p.status <> 'cancelled'
             and (p.created_at at time zone 'Asia/Kolkata')::date between ${from}::date and ${to}::date
             and ${projectMatch(sql, f)}`
        const [inv] = await sql<{ amount: number; gst: number; count: number }[]>`
          select coalesce(sum(i.total), 0)::float8 as amount, coalesce(sum(i.tax), 0)::float8 as gst, count(*)::int as count
            from invoices i
           where i.status not in ('draft', 'cancelled') and i.invoice_date between ${from}::date and ${to}::date
             and ${invoiceMatch(sql, f)}`
        const [rec] = await sql<{ amount: number; count: number }[]>`
          select coalesce(sum(rp.amount), 0)::float8 as amount, count(*)::int as count
            from received_payments rp
           where rp.status = 'paid' and coalesce(rp.date_received, rp.paid_on) between ${from}::date and ${to}::date
             and ${paymentMatch(sql, f)}`
        const pnl = filtered ? [] : await sql<{ r: unknown }[]>`select profit_and_loss(${from}::date, ${to}::date, 'cash', null) as r`
        const fyPnl = filtered ? [] : await sql<{ r: unknown }[]>`select profit_and_loss(${fy.from}::date, ${fy.to}::date, 'cash', null) as r`
        const spentPeriod = filtered ? await filteredSpent(sql, f, from, to) : []
        const spentFy = filtered ? await filteredSpent(sql, f, fy.from, fy.to) : []
        // Owed: unfiltered, every project's outstanding (phase 1). Filtered, the
        // kept invoices (below) plus what the kept projects owe past their open invoices.
        const [owed] = filtered
          ? await sql<{ total: number }[]>`
              select coalesce(sum(greatest(project_outstanding(p.id) - coalesce((
                       select sum(oi.balance_due) from invoices oi
                        where oi.project_id = p.id and oi.balance_due > 0 and oi.status not in ('draft', 'cancelled')), 0), 0)), 0)::float8 as total
                from projects p where p.status <> 'cancelled' and ${projectMatch(sql, f)}`
          : await sql<{ total: number }[]>`
              select coalesce(sum(project_outstanding(p.id)), 0)::float8 as total from projects p where p.status <> 'cancelled'`
        const open = await sql<{ balance: number; due_on: string | null }[]>`
          select i.balance_due::float8 as balance, coalesce(i.due_date, i.invoice_date)::text as due_on
            from invoices i
           where i.balance_due > 0 and i.status not in ('draft', 'cancelled') and ${invoiceMatch(sql, f)}`
        const monthsIn = await sql<{ month: string; invoiced: number; received: number }[]>`
          with m as (
            select to_char(d, 'YYYY-MM') as month from generate_series(${fy.from}::date, ${fy.to}::date, interval '1 month') d
          )
          select m.month,
                 coalesce((select sum(i.total) from invoices i
                            where i.status not in ('draft', 'cancelled') and to_char(i.invoice_date, 'YYYY-MM') = m.month
                              and ${invoiceMatch(sql, f)}), 0)::float8 as invoiced,
                 coalesce((select sum(rp.amount) from received_payments rp
                            where rp.status = 'paid' and to_char(coalesce(rp.date_received, rp.paid_on), 'YYYY-MM') = m.month
                              and ${paymentMatch(sql, f)}), 0)::float8 as received
            from m order by m.month`
        return { booked, inv, rec, pnl: rpcJson(pnl[0]?.r, null), fyPnl: rpcJson(fyPnl[0]?.r, null), spentPeriod, spentFy, owed, open, monthsIn }
      }),
    )
    if (!data) fail(400, 'We could not load the money overview.')

    const lines = ((data.pnl as { lines?: PnlLines } | null)?.lines ?? {}) as PnlLines
    const spentParts = filtered
      ? {
          crew: data.spentPeriod.reduce((a, m) => a + m.crew + m.payouts, 0),
          expenses: data.spentPeriod.reduce((a, m) => a + m.expenses, 0),
          salaries: 0,
          overheads: 0,
        }
      : spentOf(lines)
    const spentTotal = spentParts.crew + spentParts.expenses + spentParts.salaries + spentParts.overheads
    const received = data.rec?.amount ?? 0

    const ages = new Map<MoneyOverviewAge, { amount: number; count: number }>(AGES.map((a) => [a, { amount: 0, count: 0 }]))
    let invoicedOpen = 0
    for (const row of data.open) {
      const a = ages.get(ageOf(row.due_on, today))!
      a.amount += row.balance
      a.count += 1
      invoicedOpen += row.balance
    }
    // Filtered, owed is the kept invoices plus the kept projects' remainder past them.
    const total = filtered ? invoicedOpen + (data.owed?.total ?? 0) : (data.owed?.total ?? 0)

    const fyMonthly = filtered
      ? new Map(data.spentFy.map((m) => [m.month, m.crew + m.payouts + m.expenses] as const))
      : new Map(
          (((data.fyPnl as { monthly?: (PnlLines & { month: string })[] } | null)?.monthly ?? []) as (PnlLines & { month: string })[]).map((m) => {
            const s = spentOf(m)
            return [m.month.slice(0, 7), s.crew + s.expenses + s.salaries + s.overheads] as const
          }),
        )

    return c.json(
      moneyOverview.parse({
        from,
        to,
        booked: { amount: round(data.booked?.amount ?? 0), count: data.booked?.count ?? 0 },
        invoiced: {
          amount: round(data.inv?.amount ?? 0),
          turnover: round(Math.max(0, (data.inv?.amount ?? 0) - (data.inv?.gst ?? 0))),
          gst: round(data.inv?.gst ?? 0),
          count: data.inv?.count ?? 0,
        },
        received: { amount: round(received), count: data.rec?.count ?? 0 },
        spent: {
          crew: round(spentParts.crew),
          expenses: round(spentParts.expenses),
          salaries: round(spentParts.salaries),
          overheads: round(spentParts.overheads),
          total: round(spentTotal),
        },
        profit: round(received - spentTotal),
        to_collect: {
          total: round(total),
          // Owed on work no live invoice covers yet (the project's value past its invoices).
          not_invoiced: round(Math.max(0, total - invoicedOpen)),
          ages: AGES.map((age) => ({ age, amount: round(ages.get(age)!.amount), count: ages.get(age)!.count })),
        },
        months: data.monthsIn.map((m) => ({
          month: m.month,
          invoiced: round(m.invoiced),
          received: round(m.received),
          spent: round(fyMonthly.get(m.month) ?? 0),
        })),
        fy_label: fy.label,
        filtered,
      }),
    )
  })
