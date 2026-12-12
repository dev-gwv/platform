import type { TransactionSql } from 'postgres'
import type { AfterCallRequest } from '@ipc/contracts'
import { afterCallPlan } from '@ipc/domain'
import { todayInIndia } from '../../lib/dates'
import { bookLead } from './book'
import { selectLead } from './routes-leads'

export type AfterCallResult =
  | 'missing'
  | 'not_yours'
  | 'booked_already'
  | 'no_phone'
  | { lead: unknown; activity_id: string; project_id: string | null; replay: boolean }

/**
 * Everything one after-call sheet saves, in the caller's one transaction
 * (CRM step 2). The call row carries the request's id: a second Save finds
 * it and changes nothing. The lead is locked first, so two presses at once
 * queue behind each other instead of both booking.
 *
 * Order matters: the call row goes in first (0201's trigger counts the try
 * and stamps the contact), then the labels, the stage move, Lost or Book it,
 * the advance, and last the next step -- which writes follow_up_at, so 0209's
 * trigger makes or moves the lead's one follow-up task, as every other path
 * does.
 */
export async function applyAfterCall(
  sql: TransactionSql,
  leadId: string,
  me: string,
  v: AfterCallRequest,
  o: { mine: boolean; money: boolean },
): Promise<AfterCallResult> {
  const plan = afterCallPlan(v.outcome)
  const [lead] = await sql<
    { assigned_to: string | null; name: string | null; phone: string | null; deal_value: string | number | null; booked: boolean }[]
  >`
    select assigned_to, name, phone, deal_value,
           (converted_project_id is not null or converted_client_id is not null) as booked
      from crm_leads where id = ${leadId} for update`
  if (!lead) return 'missing'
  // Someone who sees only their own leads acts only on the ones given to them.
  if (o.mine && lead.assigned_to !== me) return 'not_yours'

  const [seen] = await sql<{ lead_id: string | null }[]>`select lead_id from crm_activities where id = ${v.id}`
  if (seen) {
    if (seen.lead_id !== leadId) return 'missing'
    return { lead: await readLead(sql, leadId), activity_id: v.id, project_id: null, replay: true }
  }
  if (plan.books && lead.booked) return 'booked_already'
  if (plan.books && !lead.phone?.trim()) return 'no_phone'

  const seconds = v.duration_s ?? null
  const started = v.dialed_at ?? new Date(Date.now() - (seconds ?? 0) * 1000).toISOString()
  const meta = { after_call: v.outcome, ...(v.tag_ids ? { tag_ids: v.tag_ids } : {}) }
  await sql`
    insert into crm_activities (id, company_id, lead_id, type, direction, body, outcome, started_at, duration_s, provider, meta)
    values (${v.id}, get_current_company_id(), ${leadId}, 'call', 'out', ${v.note?.trim() || null}, ${plan.callOutcome},
            ${started}, ${seconds}, 'manual', ${sql.json(meta)})`

  if (v.tag_ids) {
    await sql`
      select crm_set_lead_tags(${leadId}, array(select jsonb_array_elements_text(${sql.json(v.tag_ids)}::jsonb)::uuid))`
  }

  // Forward only: a lead already past this stage stays where it is.
  if (plan.moveTo) {
    await sql`
      update crm_leads l set stage_id = t.id
        from crm_pipeline_stages t, crm_pipeline_stages cur
       where l.id = ${leadId} and cur.id = l.stage_id
         and t.id = crm_stage_for_status(l.pipeline_id, ${plan.moveTo})
         and cur.kind = 'open' and t.kind = 'open' and cur.position < t.position`
  }

  if (plan.loses) {
    await sql`update crm_leads set status = 'lost', lost_reason = ${v.lost_reason ?? ''} where id = ${leadId}`
  }

  let projectId: string | null = null
  if (plan.books) {
    // As Book it starts: the accepted quote when there is one, the lead's
    // budget as the price (else the quote's total), named after the couple.
    const [quote] = await sql<{ id: string; title: string | null; total: string | number | null }[]>`
      select id, title, total from crm_quotes
       where lead_id = ${leadId} and status = 'accepted' order by created_at desc limit 1`
    const budget = Number(lead.deal_value ?? 0)
    const who = (lead.name ?? '').trim()
    const made = await bookLead(sql, leadId, {
      ...(quote ? { quote_id: quote.id } : {}),
      project: {
        name: quote?.title?.trim() || (who ? `${who} project` : 'New project'),
        package_cost: budget > 0 ? budget : Number(quote?.total ?? 0),
        status: 'active',
      },
    })
    projectId = made?.project_id ?? null
    // Money received there and then: a paid payment on the new project,
    // the same row Record payment writes. Only `paid` counts as money.
    if (projectId && o.money && v.advance && v.advance > 0) {
      const today = todayInIndia()
      await sql`
        insert into received_payments
          (company_id, project_id, client_id, amount, description, status, is_gst, date_received, paid_on, recorded_by)
        select p.company_id, p.id, p.client_id, ${v.advance}, 'Advance', 'paid', false, ${today}, ${today}, ${me}
          from projects p where p.id = ${projectId}`
    }
  }

  if (v.next_at !== undefined) {
    await sql`update crm_leads set follow_up_at = ${v.next_at} where id = ${leadId}`
    if (v.next_at && plan.taskSubject) {
      await sql`
        update crm_activities set subject = ${plan.taskSubject}
         where lead_id = ${leadId} and type = 'task' and done_at is null and due_at = ${v.next_at}`
    }
  }

  return { lead: await readLead(sql, leadId), activity_id: v.id, project_id: projectId, replay: false }
}

async function readLead(sql: TransactionSql, leadId: string): Promise<unknown> {
  const [row] = await sql`${selectLead(sql)} where l.id = ${leadId}`
  return row ?? null
}
