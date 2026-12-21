import { Hono } from 'hono'
import { moneyOverview, type MoneyOverviewAge } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { fail } from '../../middleware/errors'
import { todayInIndia } from '../../lib/dates'
import { withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { rpcJson } from '../../lib/rpc'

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
    // The chart is the financial year the period ends in -- or this one, for a period that runs past today.
    const fy = financialYearOf(to > today ? today : to)
    const data = await attempt(c, 'billing.money_overview', () =>
      withUser(c.env, c.get('auth').userId, async (sql) => {
        const [booked] = await sql<{ amount: number; count: number }[]>`
          select coalesce(sum(p.total_cost), 0)::float8 as amount, count(*)::int as count
            from projects p
           where p.status <> 'cancelled'
             and (p.created_at at time zone 'Asia/Kolkata')::date between ${from}::date and ${to}::date`
        const [inv] = await sql<{ amount: number; gst: number; count: number }[]>`
          select coalesce(sum(i.total), 0)::float8 as amount, coalesce(sum(i.tax), 0)::float8 as gst, count(*)::int as count
            from invoices i
           where i.status not in ('draft', 'cancelled') and i.invoice_date between ${from}::date and ${to}::date`
        const [rec] = await sql<{ amount: number; count: number }[]>`
          select coalesce(sum(rp.amount), 0)::float8 as amount, count(*)::int as count
            from received_payments rp
           where rp.status = 'paid' and coalesce(rp.date_received, rp.paid_on) between ${from}::date and ${to}::date`
        const pnl = await sql<{ r: unknown }[]>`select profit_and_loss(${from}::date, ${to}::date, 'cash', null) as r`
        const fyPnl = await sql<{ r: unknown }[]>`select profit_and_loss(${fy.from}::date, ${fy.to}::date, 'cash', null) as r`
        const [owed] = await sql<{ total: number }[]>`
          select coalesce(sum(project_outstanding(p.id)), 0)::float8 as total from projects p where p.status <> 'cancelled'`
        const open = await sql<{ balance: number; due_on: string | null }[]>`
          select i.balance_due::float8 as balance, coalesce(i.due_date, i.invoice_date)::text as due_on
            from invoices i
           where i.balance_due > 0 and i.status not in ('draft', 'cancelled')`
        const monthsIn = await sql<{ month: string; invoiced: number; received: number }[]>`
          with m as (
            select to_char(d, 'YYYY-MM') as month from generate_series(${fy.from}::date, ${fy.to}::date, interval '1 month') d
          )
          select m.month,
                 coalesce((select sum(i.total) from invoices i
                            where i.status not in ('draft', 'cancelled') and to_char(i.invoice_date, 'YYYY-MM') = m.month), 0)::float8 as invoiced,
                 coalesce((select sum(rp.amount) from received_payments rp
                            where rp.status = 'paid' and to_char(coalesce(rp.date_received, rp.paid_on), 'YYYY-MM') = m.month), 0)::float8 as received
            from m order by m.month`
        return { booked, inv, rec, pnl: rpcJson(pnl[0]?.r, null), fyPnl: rpcJson(fyPnl[0]?.r, null), owed, open, monthsIn }
      }),
    )
    if (!data) fail(400, 'We could not load the money overview.')

    const lines = ((data.pnl as { lines?: PnlLines } | null)?.lines ?? {}) as PnlLines
    const spentParts = spentOf(lines)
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
    const total = data.owed?.total ?? 0

    const fyMonthly = new Map(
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
      }),
    )
  })
