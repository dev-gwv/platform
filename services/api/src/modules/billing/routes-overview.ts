import { Hono, type Context } from 'hono'
import type { TransactionSql as Sql } from 'postgres'
import { moneyOverview, moneyOwedGroup, moneyOwedRow, type MoneyOverviewAge } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { fail } from '../../middleware/errors'
import { todayInIndia } from '../../lib/dates'
import { withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { rpcJson } from '../../lib/rpc'

export const DAY = /^\d{4}-\d{2}-\d{2}$/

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

export interface PnlLines {
  income?: number
  team_crew?: number
  team_payouts?: number
  project_expenses?: number
  salaries?: number
  overheads?: number
  studio_expenses?: number
}
export const spentOf = (l: PnlLines) => ({
  crew: (l.team_crew ?? 0) + (l.team_payouts ?? 0),
  expenses: (l.project_expenses ?? 0) + (l.studio_expenses ?? 0),
  salaries: l.salaries ?? 0,
  overheads: l.overheads ?? 0,
})
export const round = (n: number) => Math.round(n * 100) / 100

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** `a|b|c`: a studio's own event or source word may hold a comma. */
const list = (raw: string | undefined, max = 30) =>
  (raw ?? '')
    .split('|')
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, max)

/** Phase 2's Filter: clients, and the event type and source of the lead a project came from. */
export interface OverviewFilter {
  clients: string[]
  events: string[]
  sources: string[]
}
export function readFilter(c: Context<AppEnv>): OverviewFilter {
  const clients = list(c.req.query('clients'))
  if (clients.some((x) => !UUID.test(x))) fail(422, 'Please check the clients.')
  return {
    clients,
    events: list(c.req.query('events')).map((x) => x.toLowerCase().slice(0, 80)),
    sources: list(c.req.query('sources')).map((x) => x.toLowerCase().slice(0, 80)),
  }
}
export const isFiltered = (f: OverviewFilter) => f.clients.length + f.events.length + f.sources.length > 0

/** `col in (the filtered projects)`, or true when no Filter is on (money on no project still counts then). */
export function inProjects(sql: Sql, f: OverviewFilter, col: ReturnType<Sql['unsafe']>) {
  if (!isFiltered(f)) return sql`true`
  return sql`${col} in (
    select p2.id from projects p2
     where p2.status <> 'cancelled'
       and ${f.clients.length ? sql`p2.client_id = any(${f.clients}::uuid[])` : sql`true`}
       and ${f.events.length ? sql`exists (select 1 from crm_leads l where l.converted_project_id = p2.id and lower(l.event_type) = any(${f.events}::text[]))` : sql`true`}
       and ${f.sources.length ? sql`exists (select 1 from crm_leads l where l.converted_project_id = p2.id and lower(l.source) = any(${f.sources}::text[]))` : sql`true`})`
}

/** Open invoices, oldest due first, with the client's phone and how late each is. */
export async function openInvoices(sql: Sql, f: OverviewFilter, today: string, limit: number) {
  const open = await sql<{ invoice_id: string; invoice_number: string; project_id: string | null; project_name: string | null; client_name: string | null; client_phone: string | null; amount: number; due_date: string | null; due_on: string | null }[]>`
    select i.id as invoice_id, i.invoice_number, i.project_id, pj.name as project_name, cl.name as client_name, cl.phone as client_phone,
           i.balance_due::float8 as amount, i.due_date::text as due_date, coalesce(i.due_date, i.invoice_date)::text as due_on
      from invoices i
      left join projects pj on pj.id = i.project_id
      left join clients cl on cl.id = coalesce(i.client_id, pj.client_id)
     where i.balance_due > 0 and i.status not in ('draft', 'cancelled')
       and ${inProjects(sql, f, sql.unsafe('i.project_id'))}
     order by coalesce(i.due_date, i.invoice_date) nulls last
     limit ${limit}`
  return open.map((r) => ({
    kind: 'invoice' as const,
    ...r,
    days_late: r.due_on && r.due_on < today ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${r.due_on}T00:00:00Z`)) / 86_400_000) : 0,
  }))
}

/** Projects with work no live invoice covers yet, most first. */
export async function uninvoicedWork(sql: Sql, f: OverviewFilter, limit: number) {
  const rows = await sql<{ project_id: string; project_name: string; client_name: string | null; client_phone: string | null; amount: number }[]>`
    select x.project_id, x.project_name, x.client_name, x.client_phone,
           (x.owed - x.open)::float8 as amount
      from (
        select p.id as project_id, p.name as project_name, cl.name as client_name, cl.phone as client_phone,
               project_outstanding(p.id) as owed,
               coalesce((select sum(greatest(i.balance_due, 0)) from invoices i
                          where i.project_id = p.id and i.status not in ('draft', 'cancelled')), 0) as open
          from projects p left join clients cl on cl.id = p.client_id
         where p.status <> 'cancelled' and ${inProjects(sql, f, sql.unsafe('p.id'))}
      ) x
     where x.owed - x.open > 0.5
     order by x.owed - x.open desc
     limit ${limit}`
  return rows.map((x) => ({ kind: 'project' as const, invoice_id: null, invoice_number: null, ...x, due_date: null, days_late: 0 }))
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
    // The chart is the financial year the period ends in -- or this one, for a period that runs past today.
    const fy = financialYearOf(to > today ? today : to)
    const f = readFilter(c)
    const data = await attempt(c, 'billing.money_overview', () =>
      withUser(c.env, c.get('auth').userId, async (sql) => {
        const [booked] = await sql<{ amount: number; count: number }[]>`
          select coalesce(sum(p.total_cost), 0)::float8 as amount, count(*)::int as count
            from projects p
           where p.status <> 'cancelled' and ${inProjects(sql, f, sql.unsafe('p.id'))}
             and (p.created_at at time zone 'Asia/Kolkata')::date between ${from}::date and ${to}::date`
        const [inv] = await sql<{ amount: number; gst: number; count: number }[]>`
          select coalesce(sum(i.total), 0)::float8 as amount, coalesce(sum(i.tax), 0)::float8 as gst, count(*)::int as count
            from invoices i
           where i.status not in ('draft', 'cancelled') and i.invoice_date between ${from}::date and ${to}::date
             and ${inProjects(sql, f, sql.unsafe('i.project_id'))}`
        const [rec] = await sql<{ amount: number; count: number }[]>`
          select coalesce(sum(rp.amount), 0)::float8 as amount, count(*)::int as count
            from received_payments rp
           where rp.status = 'paid' and coalesce(rp.date_received, rp.paid_on) between ${from}::date and ${to}::date
             and ${inProjects(sql, f, sql.unsafe('coalesce(rp.project_id, (select ri.project_id from invoices ri where ri.id = rp.invoice_id))'))}`
        const pnl = await sql<{ r: unknown }[]>`select profit_and_loss(${from}::date, ${to}::date, 'cash', null) as r`
        const fyPnl = await sql<{ r: unknown }[]>`select profit_and_loss(${fy.from}::date, ${fy.to}::date, 'cash', null) as r`
        const [owed] = await sql<{ total: number }[]>`
          select coalesce(sum(project_outstanding(p.id)), 0)::float8 as total from projects p
           where p.status <> 'cancelled' and ${inProjects(sql, f, sql.unsafe('p.id'))}`
        const open = await sql<{ balance: number; due_on: string | null }[]>`
          select i.balance_due::float8 as balance, coalesce(i.due_date, i.invoice_date)::text as due_on
            from invoices i
           where i.balance_due > 0 and i.status not in ('draft', 'cancelled')
             and ${inProjects(sql, f, sql.unsafe('i.project_id'))}`
        const monthsIn = await sql<{ month: string; invoiced: number; received: number }[]>`
          with m as (
            select to_char(d, 'YYYY-MM') as month from generate_series(${fy.from}::date, ${fy.to}::date, interval '1 month') d
          )
          select m.month,
                 coalesce((select sum(i.total) from invoices i
                            where i.status not in ('draft', 'cancelled') and to_char(i.invoice_date, 'YYYY-MM') = m.month
                              and ${inProjects(sql, f, sql.unsafe('i.project_id'))}), 0)::float8 as invoiced,
                 coalesce((select sum(rp.amount) from received_payments rp
                            where rp.status = 'paid' and to_char(coalesce(rp.date_received, rp.paid_on), 'YYYY-MM') = m.month
                              and ${inProjects(sql, f, sql.unsafe('coalesce(rp.project_id, (select ri.project_id from invoices ri where ri.id = rp.invoice_id))'))}), 0)::float8 as received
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
        filtered: isFiltered(f),
      }),
    )
  })

  /**
   * Who is behind one owed group (phase 2): the open invoices that late, or
   * the projects with work no invoice covers yet -- each with the client's
   * phone for a WhatsApp reminder. Same Filter as the overview.
   */
  .get('/money-overview/owed', async (c) => {
    const g = moneyOwedGroup.safeParse(c.req.query('group'))
    if (!g.success) fail(422, 'Pick a group.')
    const f = readFilter(c)
    const today = todayInIndia()
    const rows = await attempt(c, 'billing.money_overview_owed', () =>
      withUser(c.env, c.get('auth').userId, async (sql) => {
        if (g.data === 'no_invoice') return uninvoicedWork(sql, f, 200)
        return (await openInvoices(sql, f, today, 1000)).filter((r) => ageOf(r.due_on, today) === g.data).slice(0, 200)
      }),
    )
    if (!rows) fail(400, 'We could not load who owes this.')
    return c.json({ items: moneyOwedRow.array().parse(rows.map((r) => ({ ...r, amount: round(r.amount) }))) })
  })
