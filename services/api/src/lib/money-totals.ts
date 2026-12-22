import type { TransactionSql as Sql } from 'postgres'
import { rpcJson } from './rpc'

/**
 * The Money Overview's five headline figures for a period, on their own: what
 * Home's card and the Monday email show. The same rules as
 * `GET /billing/money-overview` -- paid money only, live invoices only, money
 * out on a cash basis -- so the three never disagree.
 */
export interface MoneyTotals {
  booked: number
  invoiced: number
  received: number
  spent: number
  profit: number
}

const round = (n: number) => Math.round(n * 100) / 100
const MONEY_OUT = ['team_crew', 'team_payouts', 'project_expenses', 'studio_expenses', 'salaries', 'overheads']

export async function moneyTotals(sql: Sql, from: string, to: string): Promise<MoneyTotals> {
  const [r] = await sql<{ booked: number; invoiced: number; received: number; pnl: unknown }[]>`
    select
      (select coalesce(sum(p.total_cost), 0) from projects p
        where p.status <> 'cancelled'
          and (p.created_at at time zone 'Asia/Kolkata')::date between ${from}::date and ${to}::date)::float8 as booked,
      (select coalesce(sum(i.total), 0) from invoices i
        where i.status not in ('draft', 'cancelled')
          and i.invoice_date between ${from}::date and ${to}::date)::float8 as invoiced,
      (select coalesce(sum(rp.amount), 0) from received_payments rp
        where rp.status = 'paid'
          and coalesce(rp.date_received, rp.paid_on) between ${from}::date and ${to}::date)::float8 as received,
      pnl_totals(${from}::date, ${to}::date, 'cash') as pnl`
  const lines = rpcJson<Record<string, number>>(r?.pnl, {})
  const spent = MONEY_OUT.reduce((a, k) => a + Number(lines[k] ?? 0), 0)
  const received = r?.received ?? 0
  return { booked: round(r?.booked ?? 0), invoiced: round(r?.invoiced ?? 0), received: round(received), spent: round(spent), profit: round(received - spent) }
}

const iso = (d: Date) => d.toISOString().slice(0, 10)

/** The calendar month a day falls in: its first and last day. */
export function monthOf(day: string): { from: string; to: string } {
  return { from: `${day.slice(0, 7)}-01`, to: iso(new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0))) }
}

/** The month up to the day before `day`: on the 1st that is the whole month that just closed. */
export function monthBefore(day: string): { from: string; to: string; label: string } {
  const y = new Date(`${day}T00:00:00Z`)
  y.setUTCDate(y.getUTCDate() - 1)
  const to = iso(y)
  const m = monthOf(to)
  const name = y.toLocaleDateString('en-IN', { month: 'long', timeZone: 'UTC' })
  return { from: m.from, to, label: to === m.to ? name : `${name} so far` }
}
