import { Hono } from 'hono'
import { moneyList, moneyListKind, type MoneyListRow } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { fail } from '../../middleware/errors'
import { withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { DAY, inProjects, readFilter, round } from './routes-overview'

/** Lines one tap shows, newest first; the count and the total are for all of them. */
export const MONEY_LIST_MAX = 300

type Row = MoneyListRow & { all_count: number; all_amount: number }

export const billingOverviewListRoutes = new Hono<AppEnv>()
  /**
   * What Booked, Invoiced or Received on Money → Overview is made of: the same
   * period, Filter and rules as the figure, so the lines add up to it.
   */
  .get('/money-overview/list', async (c) => {
    const kind = moneyListKind.safeParse(c.req.query('kind'))
    if (!kind.success) fail(422, 'Pick booked, invoiced or received.')
    const from = c.req.query('from') ?? ''
    const to = c.req.query('to') ?? ''
    if (!DAY.test(from) || !DAY.test(to)) fail(422, 'Pick a start and an end date.')
    if (to < from) fail(422, 'The end date is before the start date.')
    const f = readFilter(c)
    const rows = await attempt(c, 'billing.money_overview_list', () =>
      withUser(c.env, c.get('auth').userId, async (sql): Promise<Row[]> => {
        if (kind.data === 'booked')
          return sql<Row[]>`
            select p.id, null::text as invoice_number, p.id as project_id, p.name as project_name, cl.name as client_name,
                   (p.created_at at time zone 'Asia/Kolkata')::date::text as date, coalesce(p.total_cost, 0)::float8 as amount,
                   (count(*) over ())::int as all_count, coalesce(sum(p.total_cost) over (), 0)::float8 as all_amount
              from projects p left join clients cl on cl.id = p.client_id
             where p.status <> 'cancelled' and ${inProjects(sql, f, sql.unsafe('p.id'))}
               and (p.created_at at time zone 'Asia/Kolkata')::date between ${from}::date and ${to}::date
             order by p.created_at desc limit ${MONEY_LIST_MAX}`
        if (kind.data === 'invoiced')
          return sql<Row[]>`
            select i.id, i.invoice_number, i.project_id, p.name as project_name, cl.name as client_name,
                   i.invoice_date::text as date, i.total::float8 as amount,
                   (count(*) over ())::int as all_count, coalesce(sum(i.total) over (), 0)::float8 as all_amount
              from invoices i
              left join projects p on p.id = i.project_id
              left join clients cl on cl.id = coalesce(i.client_id, p.client_id)
             where i.status not in ('draft', 'cancelled') and i.invoice_date between ${from}::date and ${to}::date
               and ${inProjects(sql, f, sql.unsafe('i.project_id'))}
             order by i.invoice_date desc, i.created_at desc limit ${MONEY_LIST_MAX}`
        return sql<Row[]>`
          select rp.id, i.invoice_number, coalesce(rp.project_id, i.project_id) as project_id, p.name as project_name, cl.name as client_name,
                 coalesce(rp.date_received, rp.paid_on)::text as date, rp.amount::float8 as amount,
                 (count(*) over ())::int as all_count, coalesce(sum(rp.amount) over (), 0)::float8 as all_amount
            from received_payments rp
            left join invoices i on i.id = rp.invoice_id
            left join projects p on p.id = coalesce(rp.project_id, i.project_id)
            left join clients cl on cl.id = coalesce(p.client_id, i.client_id, rp.client_id)
           where rp.status = 'paid' and coalesce(rp.date_received, rp.paid_on) between ${from}::date and ${to}::date
             and ${inProjects(sql, f, sql.unsafe('coalesce(rp.project_id, i.project_id)'))}
           order by coalesce(rp.date_received, rp.paid_on) desc, rp.created_at desc limit ${MONEY_LIST_MAX}`
      }),
    )
    if (!rows) fail(400, 'We could not load this list.')
    return c.json(
      moneyList.parse({
        count: rows[0]?.all_count ?? 0,
        amount: round(rows[0]?.all_amount ?? 0),
        rows: rows.map((r) => ({ ...r, amount: round(r.amount) })),
      }),
    )
  })
