import { Hono } from 'hono'
import { moneyInsights } from '@ipc/contracts'
import { previousPeriod } from '@ipc/domain'
import type { AppEnv } from '../../context'
import { fail } from '../../middleware/errors'
import { todayInIndia } from '../../lib/dates'
import { withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { rpcJson } from '../../lib/rpc'
import { inProjects, isFiltered, readFilter, round, spentOf, DAY, type PnlLines } from './routes-overview'

const TOP = 5
const PROJECTS = 3

interface PnlProject {
  project_id: string
  name: string
  client_name: string | null
  profit: number
  margin: number | null
}

export const billingInsightRoutes = new Hono<AppEnv>()
  /**
   * Money → Overview's insights for the period (phase 3). Same Filter and the
   * same rules as the overview: paid money only, live invoices only, project
   * profit from profit_and_loss on the work done in the period.
   */
  .get('/money-overview/insights', async (c) => {
    const today = todayInIndia()
    const from = c.req.query('from') ?? ''
    const to = c.req.query('to') ?? ''
    if (!DAY.test(from) || !DAY.test(to)) fail(422, 'Pick a start and an end date.')
    if (to < from) fail(422, 'The end date is before the start date.')
    const f = readFilter(c)
    const filtered = isFiltered(f)
    const prev = previousPeriod(from, to, today)
    const seesLeads = c.get('auth').access.hasModule('crm')
    const data = await attempt(c, 'billing.money_insights', () =>
      withUser(c.env, c.get('auth').userId, async (sql) => {
        const payProject = sql.unsafe('coalesce(rp.project_id, i.project_id)')
        const before = prev
          ? (
              await sql<{ booked: number; invoiced: number; received: number }[]>`
                select
                  (select coalesce(sum(p.total_cost), 0) from projects p
                    where p.status <> 'cancelled' and ${inProjects(sql, f, sql.unsafe('p.id'))}
                      and (p.created_at at time zone 'Asia/Kolkata')::date between ${prev.from}::date and ${prev.to}::date)::float8 as booked,
                  (select coalesce(sum(i.total), 0) from invoices i
                    where i.status not in ('draft', 'cancelled') and ${inProjects(sql, f, sql.unsafe('i.project_id'))}
                      and i.invoice_date between ${prev.from}::date and ${prev.to}::date)::float8 as invoiced,
                  (select coalesce(sum(rp.amount), 0) from received_payments rp left join invoices i on i.id = rp.invoice_id
                    where rp.status = 'paid' and ${inProjects(sql, f, payProject)}
                      and coalesce(rp.date_received, rp.paid_on) between ${prev.from}::date and ${prev.to}::date)::float8 as received`
            )[0]
          : null
        const spentRow = prev && !filtered ? await sql<{ r: unknown }[]>`select profit_and_loss(${prev.from}::date, ${prev.to}::date, 'cash', null) as r` : []
        const clients = await sql<{ client_id: string | null; name: string | null; amount: number }[]>`
          select cl.id as client_id, cl.name, sum(rp.amount)::float8 as amount
            from received_payments rp
            left join invoices i on i.id = rp.invoice_id
            left join projects p on p.id = coalesce(rp.project_id, i.project_id)
            join clients cl on cl.id = coalesce(p.client_id, i.client_id, rp.client_id)
           where rp.status = 'paid' and ${inProjects(sql, f, payProject)}
             and coalesce(rp.date_received, rp.paid_on) between ${from}::date and ${to}::date
           group by cl.id, cl.name order by sum(rp.amount) desc limit ${TOP}`
        const events = await sql<{ name: string | null; amount: number }[]>`
          select min(l.event_type) as name, sum(i.total)::float8 as amount
            from invoices i
            left join lateral (
              select nullif(btrim(x.event_type), '') as event_type from crm_leads x
               where x.converted_project_id = i.project_id order by x.converted_at desc nulls last limit 1
            ) l on true
           where i.status not in ('draft', 'cancelled') and i.invoice_date between ${from}::date and ${to}::date
             and ${inProjects(sql, f, sql.unsafe('i.project_id'))}
           group by lower(l.event_type) order by sum(i.total) desc`
        const sources = seesLeads
          ? await sql<{ name: string | null; leads: number; booked: number; amount: number }[]>`
              select min(nullif(btrim(l.source), '')) as name, count(*)::int as leads, count(p.id)::int as booked, coalesce(sum(p.total_cost), 0)::float8 as amount
                from crm_leads l left join projects p on p.id = l.converted_project_id and p.status <> 'cancelled'
               where not l.is_archived and (l.created_at at time zone 'Asia/Kolkata')::date between ${from}::date and ${to}::date
                 and ${f.clients.length ? sql`p.client_id = any(${f.clients}::uuid[])` : sql`true`}
                 and ${f.events.length ? sql`lower(l.event_type) = any(${f.events}::text[])` : sql`true`}
                 and ${f.sources.length ? sql`lower(l.source) = any(${f.sources}::text[])` : sql`true`}
               group by lower(nullif(btrim(l.source), '')) order by coalesce(sum(p.total_cost), 0) desc, count(*) desc limit ${TOP}`
          : null
        const work = await sql<{ r: unknown }[]>`select profit_and_loss(${from}::date, ${to}::date, 'booked', null) as r`
        const allowed = filtered
          ? new Set((await sql<{ id: string }[]>`select p.id from projects p where ${inProjects(sql, f, sql.unsafe('p.id'))}`).map((r) => r.id))
          : null
        // Money that came in before its invoice was paid on the day: 0 days, never a minus.
        const [pay] = await sql<{ days: number | null; payments: number }[]>`
          select (sum(greatest(coalesce(rp.date_received, rp.paid_on) - i.invoice_date, 0) * rp.amount) / nullif(sum(rp.amount), 0))::float8 as days,
                 count(*)::int as payments
            from received_payments rp join invoices i on i.id = rp.invoice_id
           where rp.status = 'paid' and i.status not in ('draft', 'cancelled') and ${inProjects(sql, f, sql.unsafe('i.project_id'))}
             and coalesce(rp.date_received, rp.paid_on) between ${from}::date and ${to}::date`
        const editors = await sql<{ user_id: string; name: string | null; busy: boolean }[]>`
          select u.user_id, u.name,
                 exists (select 1 from deliverables d join projects p on p.id = d.project_id
                          where d.assignee_id = u.user_id and d.status not in ('completed', 'cancelled') and p.status <> 'cancelled') as busy
            from users u
           where u.status = 'active' and u.deleted_at is null
             and exists (select 1 from deliverables d where d.assignee_id = u.user_id and d.updated_at > now() - interval '6 months')
           order by u.name limit 200`
        return { before, spent: rpcJson(spentRow[0]?.r, null), clients, events, sources, work: rpcJson(work[0]?.r, null), allowed, pay, editors }
      }),
    )
    if (!data) fail(400, 'We could not load the insights.')

    const projects = (((data.work as { projects?: PnlProject[] } | null)?.projects ?? []) as PnlProject[])
      .filter((p) => !data.allowed || data.allowed.has(p.project_id))
      .map((p) => ({ project_id: p.project_id, name: p.name, client_name: p.client_name ?? null, profit: round(p.profit), margin: p.margin ?? null }))
      .sort((a, b) => b.profit - a.profit)
    const s = data.spent ? spentOf(((data.spent as { lines?: PnlLines }).lines ?? {}) as PnlLines) : null
    const sales = data.events.reduce((a, e) => a + e.amount, 0)

    return c.json(
      moneyInsights.parse({
        previous:
          prev && data.before
            ? {
                ...prev,
                booked: round(data.before.booked),
                invoiced: round(data.before.invoiced),
                received: round(data.before.received),
                spent: s ? round(s.crew + s.expenses + s.salaries + s.overheads) : null,
              }
            : null,
        top_clients: data.clients.map((x) => ({ ...x, amount: round(x.amount) })),
        event_types: data.events.filter((e) => e.amount > 0).slice(0, TOP).map((e) => ({ name: e.name, amount: round(e.amount), share: Math.round((e.amount / sales) * 100) })),
        sources: data.sources?.map((x) => ({ ...x, amount: round(x.amount) })) ?? null,
        best_projects: projects.filter((p) => p.profit > 0).slice(0, PROJECTS),
        losing_projects: projects.filter((p) => p.profit < 0).reverse().slice(0, PROJECTS),
        days_to_pay: data.pay?.days != null ? { days: Math.round(data.pay.days), payments: data.pay.payments } : null,
        editors: data.editors.length,
        free_editors: data.editors.filter((e) => !e.busy).slice(0, 10).map((e) => ({ user_id: e.user_id, name: e.name })),
      }),
    )
  })
