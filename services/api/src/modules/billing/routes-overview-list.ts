import { Hono } from 'hono'
import {
  moneyOverviewAge,
  moneyOverviewClients,
  moneyOverviewList,
  moneyOverviewListKind,
  type MoneyOverviewAge,
  type MoneyOverviewListRow,
} from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { fail } from '../../middleware/errors'
import { todayInIndia } from '../../lib/dates'
import { withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { filtersFrom, invoiceMatch, paymentMatch, projectMatch } from './overview-filters'
import { ageOf } from './routes-overview'

const DAY = /^\d{4}-\d{2}-\d{2}$/
/** How many lines one tap sends; the count and the total are for all of them. */
export const OVERVIEW_LIST_MAX = 300

const round = (n: number) => Math.round(n * 100) / 100
const lateBy = (dueOn: string | null, today: string) =>
  !dueOn || dueOn >= today
    ? 0
    : Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dueOn}T00:00:00Z`)) / 86_400_000)

/** Owed lines, most late first, then the biggest. */
export function sortOwed(rows: MoneyOverviewListRow[]): MoneyOverviewListRow[] {
  return [...rows].sort((a, b) => (b.late_days ?? -1) - (a.late_days ?? -1) || b.amount - a.amount)
}

interface Base {
  id: string
  title: string
  project_id: string | null
  project_name: string | null
  client_name: string | null
  client_phone: string | null
  client_email: string | null
  date: string | null
  amount: number
}
const row = (
  kind: MoneyOverviewListRow['kind'],
  b: Base,
  extra: Partial<MoneyOverviewListRow> = {},
): MoneyOverviewListRow => ({
  kind,
  ...b,
  amount: round(b.amount),
  invoice_total: null,
  invoice_number: null,
  late_days: null,
  age: null,
  ...extra,
})

export const billingOverviewListRoutes = new Hono<AppEnv>()
  /**
   * What a figure on Money → Overview is made of (phase 2): tap Booked,
   * Invoiced, Received, To collect or an age group and see the projects,
   * invoices or payments behind it, with the same filters -- and remind
   * whoever owes from the line.
   */
  .get('/money-overview/list', async (c) => {
    const kind = moneyOverviewListKind.safeParse(c.req.query('kind'))
    if (!kind.success) fail(422, 'Pick booked, invoiced, received or owed.')
    const ageQ = c.req.query('age')
    const age = ageQ === 'none' ? 'none' : ageQ ? moneyOverviewAge.safeParse(ageQ) : null
    if (age && age !== 'none' && !age.success) fail(422, 'That is not one of the late groups.')
    const wantAge: MoneyOverviewAge | 'none' | null =
      age === 'none' ? 'none' : age?.success ? age.data : null
    const from = c.req.query('from') ?? ''
    const to = c.req.query('to') ?? ''
    if (kind.data !== 'owed' && (!DAY.test(from) || !DAY.test(to)))
      fail(422, 'Pick a start and an end date.')
    if (kind.data !== 'owed' && to < from) fail(422, 'The end date is before the start date.')
    const f = filtersFrom((k) => c.req.queries(k))
    const today = todayInIndia()

    const rows = await attempt(c, 'billing.money_overview_list', () =>
      withUser(c.env, c.get('auth').userId, async (sql): Promise<MoneyOverviewListRow[]> => {
        if (kind.data === 'booked') {
          const xs = await sql<Base[]>`
            select p.id, p.name as title, p.id as project_id, p.name as project_name,
                   cl.name as client_name, cl.phone as client_phone, cl.email as client_email,
                   (p.created_at at time zone 'Asia/Kolkata')::date::text as date, p.total_cost::float8 as amount
              from projects p left join clients cl on cl.id = p.client_id
             where p.status <> 'cancelled'
               and (p.created_at at time zone 'Asia/Kolkata')::date between ${from}::date and ${to}::date
               and ${projectMatch(sql, f)}
             order by p.created_at desc`
          return xs.map((x) => row('project', x))
        }
        if (kind.data === 'invoiced') {
          const xs = await sql<(Base & { total: number; number: string })[]>`
            select i.id, i.invoice_number as title, i.invoice_number as number, i.project_id, pj.name as project_name,
                   cl.name as client_name, cl.phone as client_phone, cl.email as client_email,
                   i.invoice_date::text as date, i.total::float8 as amount, i.total::float8 as total
              from invoices i
              left join clients cl on cl.id = i.client_id
              left join projects pj on pj.id = i.project_id
             where i.status not in ('draft', 'cancelled') and i.invoice_date between ${from}::date and ${to}::date
               and ${invoiceMatch(sql, f)}
             order by i.invoice_date desc, i.invoice_number desc`
          return xs.map(({ total, number, ...x }) =>
            row('invoice', x, { invoice_total: round(total), invoice_number: number }),
          )
        }
        if (kind.data === 'received') {
          const xs = await sql<Base[]>`
            select rp.id, coalesce(nullif(btrim(rp.description), ''), pj.name, 'Payment') as title, rp.project_id, pj.name as project_name,
                   cl.name as client_name, cl.phone as client_phone, cl.email as client_email,
                   coalesce(rp.date_received, rp.paid_on)::text as date, rp.amount::float8 as amount
              from received_payments rp
              left join projects pj on pj.id = rp.project_id
              left join clients cl on cl.id = coalesce(rp.client_id, pj.client_id)
             where rp.status = 'paid' and coalesce(rp.date_received, rp.paid_on) between ${from}::date and ${to}::date
               and ${paymentMatch(sql, f)}
             order by coalesce(rp.date_received, rp.paid_on) desc, rp.created_at desc`
          return xs.map((x) => row('payment', x))
        }
        // Owed, today whatever the period: open invoices, then what projects owe past them.
        const out: MoneyOverviewListRow[] = []
        if (wantAge !== 'none') {
          const xs = await sql<(Base & { total: number; number: string })[]>`
            select i.id, i.invoice_number as title, i.invoice_number as number, i.project_id, pj.name as project_name,
                   cl.name as client_name, cl.phone as client_phone, cl.email as client_email,
                   coalesce(i.due_date, i.invoice_date)::text as date, i.balance_due::float8 as amount, i.total::float8 as total
              from invoices i
              left join clients cl on cl.id = i.client_id
              left join projects pj on pj.id = i.project_id
             where i.balance_due > 0 and i.status not in ('draft', 'cancelled') and ${invoiceMatch(sql, f)}`
          for (const { total, number, ...x } of xs) {
            const a = ageOf(x.date, today)
            if (wantAge && a !== wantAge) continue
            out.push(
              row('invoice', x, {
                invoice_total: round(total),
                invoice_number: number,
                late_days: lateBy(x.date, today),
                age: a,
              }),
            )
          }
        }
        if (wantAge === null || wantAge === 'none') {
          const xs = await sql<Base[]>`
            select * from (
              select p.id, p.name as title, p.id as project_id, p.name as project_name,
                     cl.name as client_name, cl.phone as client_phone, cl.email as client_email,
                     null::text as date,
                     greatest(project_outstanding(p.id) - coalesce((
                       select sum(oi.balance_due) from invoices oi
                        where oi.project_id = p.id and oi.balance_due > 0 and oi.status not in ('draft', 'cancelled')), 0), 0)::float8 as amount
                from projects p left join clients cl on cl.id = p.client_id
               where p.status <> 'cancelled' and ${projectMatch(sql, f)}
            ) x where x.amount > 0.5`
          for (const x of xs) out.push(row('project', x))
        }
        return sortOwed(out)
      }),
    )
    if (!rows) fail(400, 'We could not load these lines.')
    return c.json(
      moneyOverviewList.parse({
        kind: kind.data,
        count: rows.length,
        amount: round(rows.reduce((a, r) => a + r.amount, 0)),
        rows: rows.slice(0, OVERVIEW_LIST_MAX),
      }),
    )
  })

  /** The Client filter's list: clients with a live project, busiest first (at most 500). */
  .get('/money-overview/clients', async (c) => {
    const rows = await attempt(c, 'billing.money_overview_clients', () =>
      withUser(
        c.env,
        c.get('auth').userId,
        (sql) => sql<{ id: string; name: string; projects: number }[]>`
        select cl.id, cl.name, count(p.id)::int as projects
          from clients cl join projects p on p.client_id = cl.id and p.status <> 'cancelled'
         group by cl.id, cl.name
         order by count(p.id) desc, max(p.created_at) desc
         limit 500`,
      ),
    )
    return c.json(moneyOverviewClients.parse(rows ?? []))
  })
