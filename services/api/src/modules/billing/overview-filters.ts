import type { TransactionSql } from 'postgres'
import { moneyOverviewFilters, type MoneyOverviewFilters } from '@ipc/contracts'
import { fail } from '../../middleware/errors'

/**
 * Money → Overview's filters (phase 2, owner 21 Dec): client, event type,
 * source and GST. Read from the address as repeated keys (`client=…&client=…`)
 * so a value may hold a comma.
 */
export function filtersFrom(q: (name: string) => string[] | undefined): MoneyOverviewFilters {
  const list = (k: string) => (q(k) ?? []).map((v) => v.trim()).filter(Boolean)
  const gst = list('gst')[0] ?? null
  const parsed = moneyOverviewFilters.safeParse({
    clients: list('client'),
    events: list('event'),
    sources: list('source'),
    gst: gst === 'with' || gst === 'without' ? gst : null,
  })
  if (!parsed.success)
    fail(422, 'One of the filters could not be read. Clear the filters and pick again.')
  return parsed.data
}

export const isFiltered = (f: MoneyOverviewFilters): boolean =>
  f.clients.length > 0 || f.events.length > 0 || f.sources.length > 0 || f.gst !== null

const lower = (xs: readonly string[]) => xs.map((x) => x.toLowerCase())

/**
 * A project (alias `p`) the filters keep. Event type is any of its shoots by
 * name, or an event on the lead it came from; source is that lead's source;
 * GST is a live invoice with tax on it or a paid payment marked GST.
 */
export function projectMatch(sql: TransactionSql, f: MoneyOverviewFilters) {
  const gstOn = sql`(exists (select 1 from invoices gi where gi.project_id = p.id and gi.tax > 0 and gi.status not in ('draft', 'cancelled'))
                  or exists (select 1 from received_payments gp where gp.project_id = p.id and gp.status = 'paid' and gp.is_gst))`
  return sql`${f.clients.length ? sql`p.client_id = any(${f.clients}::uuid[])` : sql`true`}
    and ${
      f.events.length
        ? sql`(exists (select 1 from shoots fs where fs.project_id = p.id and fs.status <> 'cancelled' and lower(btrim(fs.name)) = any(${lower(f.events)}::text[]))
            or exists (select 1 from crm_leads fl join crm_lead_functions ff on ff.lead_id = fl.id
                        where fl.converted_project_id = p.id and lower(btrim(ff.event_type)) = any(${lower(f.events)}::text[])))`
        : sql`true`
    }
    and ${
      f.sources.length
        ? sql`exists (select 1 from crm_leads fl where fl.converted_project_id = p.id and lower(btrim(fl.source)) = any(${lower(f.sources)}::text[]))`
        : sql`true`
    }
    and ${f.gst === 'with' ? gstOn : f.gst === 'without' ? sql`not ${gstOn}` : sql`true`}`
}

/** The live projects the filters keep, as a sub-select of ids. */
export function matchingProjects(sql: TransactionSql, f: MoneyOverviewFilters) {
  return sql`select p.id from projects p where p.status <> 'cancelled' and ${projectMatch(sql, f)}`
}

/**
 * An invoice (alias `i`) the filters keep: its project is kept, or -- with no
 * event or source asked for -- it has no project and its client is. GST is
 * the invoice's own: tax on it, or none.
 */
export function invoiceMatch(sql: TransactionSql, f: MoneyOverviewFilters) {
  if (!isFiltered(f)) return sql`true`
  const own = { ...f, gst: null }
  const gst =
    f.gst === 'with'
      ? sql`i.tax > 0`
      : f.gst === 'without'
        ? sql`coalesce(i.tax, 0) = 0`
        : sql`true`
  const noProject =
    f.events.length || f.sources.length
      ? sql`false`
      : sql`(i.project_id is null and ${f.clients.length ? sql`i.client_id = any(${f.clients}::uuid[])` : sql`true`})`
  return sql`(${isFiltered(own) ? sql`(i.project_id in (${matchingProjects(sql, own)}) or ${noProject})` : sql`true`} and ${gst})`
}

/** A payment (alias `rp`), the same way: its project, else its client; GST as marked, or by its invoice. */
export function paymentMatch(sql: TransactionSql, f: MoneyOverviewFilters) {
  if (!isFiltered(f)) return sql`true`
  const own = { ...f, gst: null }
  const gstOn = sql`(rp.is_gst or exists (select 1 from invoices gi where gi.id = rp.invoice_id and gi.tax > 0))`
  const gst = f.gst === 'with' ? gstOn : f.gst === 'without' ? sql`not ${gstOn}` : sql`true`
  const noProject =
    f.events.length || f.sources.length
      ? sql`false`
      : sql`(rp.project_id is null and ${f.clients.length ? sql`rp.client_id = any(${f.clients}::uuid[])` : sql`true`})`
  return sql`(${isFiltered(own) ? sql`(rp.project_id in (${matchingProjects(sql, own)}) or ${noProject})` : sql`true`} and ${gst})`
}
