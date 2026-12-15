import type { PendingQuery, Row, TransactionSql } from 'postgres'
import { QUIET_SQL, STUCK_SQL } from './lead-reads'

/**
 * The five numbers above the Leads toolbar (owner-approved design, 12 Dec):
 * my calls today against the studio's daily target, how many of them picked
 * up, quotes waiting for a reply (and how many have gone quiet), what was
 * booked this India month against the monthly goal, and the stuck leads.
 *
 * One statement. RLS keeps it to the caller's studio; `mine` narrows the lead
 * counts to the caller's own leads for someone who does not see everyone's.
 * The calls and the quotes sent today are always the caller's own. `money` false sends no rupees.
 */
export function selectStrip(sql: TransactionSql, me: string, mine: boolean, money: boolean): PendingQuery<Row[]> {
  const whose = mine ? sql`l.assigned_to = ${me}` : sql`true`
  const open = sql`l.is_archived = false and l.status not in ('converted', 'lost')`
  return sql`
    with b as (
      select (india_today()::timestamp at time zone 'Asia/Kolkata') as t0,
             ((india_today() + 1)::timestamp at time zone 'Asia/Kolkata') as t1,
             (date_trunc('month', india_today())::date::timestamp at time zone 'Asia/Kolkata') as m0
    ), s as (
      select coalesce((select st.daily_call_target from crm_settings st where st.company_id = get_current_company_id()), 40) as target,
             (select st.monthly_booking_goal from crm_settings st where st.company_id = get_current_company_id()) as goal
    ), calls as (
      select count(*)::int as n,
             count(*) filter (where a.outcome in ('answered', 'callback'))::int as spoke
        from crm_activities a, b
       where a.type = 'call' and a.actor_id = ${me} and a.created_at >= b.t0 and a.created_at < b.t1
    ), quotes as (
      select count(*)::int as n, count(*) filter (where ${sql.unsafe(QUIET_SQL)})::int as quiet
        from crm_leads l
       where ${open} and ${whose}
         and exists (select 1 from crm_quotes q where q.lead_id = l.id and q.status = 'sent')
    ), booked as (
      select count(*)::int as n, coalesce(sum(l.deal_value), 0)::float8 as v
        from crm_leads l, b
       where l.status = 'converted' and l.merged_into is null and l.converted_at >= b.m0 and ${whose}
    ), sent as (
      select count(*)::int as n
        from crm_quotes q, b
       where q.created_by = ${me} and q.sent_at >= b.t0 and q.sent_at < b.t1
    ), today as (
      select count(*)::int as n
        from crm_leads l, b
       where l.status = 'converted' and l.merged_into is null and l.converted_at >= b.t0 and l.converted_at < b.t1 and ${whose}
    ), stuck as (
      select count(*)::int as n from crm_leads l where ${sql.unsafe(STUCK_SQL)} and ${whose}
    )
    select ${mine ? 'mine' : 'all'}::text as scope,
           calls.n as calls_today, s.target as call_target, calls.spoke as spoke_today,
           quotes.n as quotes_waiting, quotes.quiet as quotes_quiet,
           booked.n as booked_count,
           ${money ? sql`booked.v` : sql`null::float8`} as booked_value,
           ${money ? sql`s.goal::float8` : sql`null::float8`} as booking_goal,
           stuck.n as stuck,
           sent.n as quotes_sent_today, today.n as booked_today
      from s, calls, quotes, booked, stuck, sent, today`
}
