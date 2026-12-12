import type { TransactionSql } from 'postgres'
import type { ConvertLeadRequest } from '@ipc/contracts'

/**
 * Book it: the lead becomes a client and (usually) a project. One body for
 * POST /leads/:id/convert and the after-call sheet's Booked, so both keep the
 * same rules -- convert_lead_to_project's lock, its "already converted" and
 * "needs a phone" refusals, the lead's city on the new client, and each of
 * the couple's functions as a shoot on the new project.
 */
export async function bookLead(
  sql: TransactionSql,
  leadId: string,
  v: ConvertLeadRequest,
): Promise<{ client_id: string; project_id: string | null } | null> {
  // A number typed in Book it is the lead's number too: the database
  // books only a lead that has one (audit, 5 Nov: the dialog had no
  // phone box and refused at the end).
  const phone = v.client?.phone?.trim()
  if (!v.client_id && phone) {
    await sql`update crm_leads set phone = ${phone} where id = ${leadId} and (phone is null or btrim(phone) = '')`
  }
  // The lead's city goes with it to the new client.
  let client: NonNullable<typeof v.client> = { ...(v.client ?? {}) }
  if (!v.client_id && !client.city) {
    const [lead] = await sql<{ city: string | null }[]>`select city from crm_leads where id = ${leadId}`
    if (lead?.city?.trim()) client = { ...client, city: lead.city.trim() }
  }
  const rows = await sql<{ client_id: string; project_id: string | null }[]>`
    select * from convert_lead_to_project(
      ${leadId}, ${v.client_id ?? null}, ${sql.json(client)}, ${v.project ? sql.json(v.project) : null}, ${v.quote_id ?? null})`
  const made = rows[0] ?? null
  // Each function the couple asked for becomes a shoot on the new
  // project -- Haldi, Wedding, Reception arrive already planned. Not
  // when the project already has shoots (a quote may have brought them).
  if (made?.project_id) {
    await sql`
      insert into shoots (company_id, project_id, name, shoot_date, location, guests)
      select f.company_id, ${made.project_id}, coalesce(f.event_type, 'Shoot'), f.event_date, f.location, f.guests
        from crm_lead_functions f
       where f.lead_id = ${leadId}
         and not exists (select 1 from shoots s where s.project_id = ${made.project_id})
       order by f.event_date nulls last, f.sort`
  }
  return made
}

/** convert_lead_to_project's "already converted" (22023), told apart from other refusals. */
export const alreadyBooked = (code: string, err: unknown): 'done' | undefined =>
  code === '22023' && String((err as { message?: string })?.message ?? '').includes('already') ? 'done' : undefined
