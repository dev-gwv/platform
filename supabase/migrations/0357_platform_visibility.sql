alter table companies add column if not exists hidden boolean not null default false;

create or replace function platform_list_studios()
returns table (
  id                   uuid,
  name                 text,
  owner_email          text,
  plan_gate            text,
  plan_expiry          timestamptz,
  user_count           bigint,
  project_count        bigint,
  created_at           timestamptz,
  access_until         timestamptz,
  member_tier          text,
  owner_name           text,
  owner_phone          text,
  plan_key             text,
  plan_name            text,
  gallery_photos_extra int
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not is_platform_admin() then
    raise exception 'platform access only' using errcode = '42501';
  end if;
  return query
    select
      c.id,
      c.name,
      owner.email,
      platform_plan_gate(c.plan_expiry, c.grandfathered_until, c.grace_until),
      c.plan_expiry,
      (select count(*) from users u where u.company_id = c.id and u.deleted_at is null),
      (select count(*) from projects p where p.company_id = c.id),
      c.created_at,
      company_access_until(c.plan_expiry, c.grandfathered_until, c.grace_until),
      c.member_tier,
      nullif(btrim(owner.name), ''),
      coalesce(nullif(btrim(owner.phone), ''), nullif(btrim(c.invoice_phone), '')),
      c.plan,
      p.name::text,
      c.gallery_photos_extra
    from companies c
    left join users owner on owner.user_id = c.owner_user_id
    left join plans p on p.key = c.plan
   where not c.hidden
   order by c.created_at desc;
end;
$$;
revoke all on function platform_list_studios() from public, anon;
grant execute on function platform_list_studios() to authenticated;

create or replace function platform_legacy_studios()
returns table (
  id                 uuid,
  old_company_id     text,
  studio_name        text,
  owner_name         text,
  email              text,
  phone              text,
  plan               text,
  expires_at         text,
  old_created_at     text,
  joined_company_id  uuid,
  joined_name        text,
  carried_at         timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not is_platform_admin() then
    raise exception 'platform access only' using errcode = '42501';
  end if;
  return query
    select l.id, l.old_company_id, l.studio_name, l.owner_name, l.email, l.phone, l.plan,
           l.expires_at::text, l.old_created_at::text, l.joined_company_id, c.name, l.carried_at
      from legacy_studios l
      left join companies c on c.id = l.joined_company_id
     where not coalesce(c.hidden, false)
     order by l.old_created_at desc nulls last, l.studio_name;
end;
$$;
revoke all on function platform_legacy_studios() from public, anon;
grant execute on function platform_legacy_studios() to authenticated;

create or replace function platform_studio_activity()
returns table (
  company_id     uuid,
  projects       int,
  invoices       int,
  leads          int,
  shoots         int,
  team           int,
  active_days_7  int,
  active_days_30 int,
  last_active    timestamptz,
  last_made      timestamptz,
  bought         boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not is_platform_admin() then
    raise exception 'platform access only' using errcode = '42501';
  end if;
  return query
    with p as (select x.company_id, count(*)::int n, max(x.created_at) last from projects x group by 1),
         i as (select x.company_id, count(*)::int n, max(x.created_at) last from invoices x group by 1),
         l as (select x.company_id, count(*)::int n from crm_leads x group by 1),
         s as (select x.company_id, count(*)::int n from shoots x group by 1),
         t as (select u.company_id, count(*)::int n
                 from users u join companies c on c.id = u.company_id
                where u.deleted_at is null and u.status <> 'inactive'
                  and u.user_id is distinct from c.owner_user_id
                group by 1),
         a as (select e.company_id,
                      (count(distinct (e.occurred_at at time zone 'Asia/Kolkata')::date)
                         filter (where e.occurred_at > now() - interval '7 days'))::int d7,
                      count(distinct (e.occurred_at at time zone 'Asia/Kolkata')::date)::int d30,
                      max(e.occurred_at) last
                 from usage_events e
                where e.occurred_at > now() - interval '30 days'
                group by 1),
         b as (select cs.company_id from company_subscriptions cs
               union
               select po.company_id from payment_orders po where po.status = 'paid')
    select c.id,
           coalesce(p.n, 0), coalesce(i.n, 0), coalesce(l.n, 0), coalesce(s.n, 0), coalesce(t.n, 0),
           coalesce(a.d7, 0), coalesce(a.d30, 0),
           a.last,
           greatest(p.last, i.last),
           exists (select 1 from b where b.company_id = c.id)
      from companies c
      left join p on p.company_id = c.id
      left join i on i.company_id = c.id
      left join l on l.company_id = c.id
      left join s on s.company_id = c.id
      left join t on t.company_id = c.id
      left join a on a.company_id = c.id
     where not c.hidden;
end;
$$;
revoke all on function platform_studio_activity() from public, anon;
grant execute on function platform_studio_activity() to authenticated;

create or replace function platform_list_offers()
returns table (
  id uuid, company_id uuid, studio text, percent int, tiers text[], for_diamond boolean,
  ends_at timestamptz, note text, created_at timestamptz,
  seen_at timestamptz, asked_at timestamptz, used_at timestamptz, used_plan text, cancelled_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not is_platform_admin() then
    raise exception 'platform access only' using errcode = '42501';
  end if;
  return query
    select o.id, o.company_id, c.name, o.percent, o.tiers, o.for_diamond, o.ends_at, o.note, o.created_at,
           o.seen_at, o.asked_at, o.used_at, o.used_plan, o.cancelled_at
      from studio_offers o join companies c on c.id = o.company_id
     where not c.hidden
     order by o.created_at desc
     limit 500;
end;
$$;
revoke all on function platform_list_offers() from public, anon;
grant execute on function platform_list_offers() to authenticated;

create or replace function platform_make_offers(
  p_companies uuid[],
  p_percent   int,
  p_tiers     text[],
  p_until     date,
  p_note      text,
  p_diamond   boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ends    timestamptz;
  v_made    int := 0;
  v_skipped jsonb := '[]'::jsonb;
  v_c       companies;
begin
  if not is_platform_admin() then
    raise exception 'platform access only' using errcode = '42501';
  end if;
  if p_percent is null or p_percent < 1 or p_percent > 90 then
    raise exception 'pick a discount from 1 to 90 percent' using errcode = '22023';
  end if;
  if p_until is null or p_until < (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'pick today or a later date' using errcode = '22023';
  end if;
  if p_tiers is null or cardinality(p_tiers) = 0 or not (p_tiers <@ array['starter', 'pro', 'max']) then
    raise exception 'pick at least one plan' using errcode = '22023';
  end if;
  v_ends := (p_until + 1)::timestamp at time zone 'Asia/Kolkata';

  for v_c in select * from companies where id = any (coalesce(p_companies, '{}')) and not hidden loop
    if studio_has_bought(v_c.id) then
      v_skipped := v_skipped || jsonb_build_object('company_id', v_c.id, 'name', v_c.name, 'reason', 'has bought a plan before');
    elsif v_c.member_tier = 'diamond' and not coalesce(p_diamond, false) then
      v_skipped := v_skipped || jsonb_build_object('company_id', v_c.id, 'name', v_c.name, 'reason', 'IPC Diamond member');
    else
      update studio_offers set cancelled_at = now()
       where company_id = v_c.id and cancelled_at is null and used_at is null and ends_at > now();
      insert into studio_offers (company_id, percent, tiers, for_diamond, ends_at, note, created_by)
        values (v_c.id, p_percent, p_tiers, coalesce(p_diamond, false), v_ends, nullif(btrim(p_note), ''), auth.uid());
      v_made := v_made + 1;
    end if;
  end loop;
  return jsonb_build_object('made', v_made, 'skipped', v_skipped);
end;
$$;
revoke all on function platform_make_offers(uuid[], int, text[], date, text, boolean) from public, anon;
grant execute on function platform_make_offers(uuid[], int, text[], date, text, boolean) to authenticated;

create or replace function platform_login_lookup(p_email text)
returns table (
  profile_id   uuid,
  company_id   uuid,
  company_name text,
  role         app_role,
  is_owner     boolean,
  plan_gate    text,
  access_until timestamptz,
  opens_first  boolean,
  last_in      boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_identity uuid;
  v_first    uuid;
  v_last     uuid;
begin
  if not is_platform_admin() then
    raise exception 'platform access only' using errcode = '42501';
  end if;
  select au.id, au.last_profile_id into v_identity, v_last
    from auth.users au
   where lower(au.email) = lower(btrim(p_email)) and au.identity_id is null
   limit 1;
  if v_identity is null then
    return;
  end if;
  v_first := pick_login_profile(v_identity);
  return query
    select lp.profile_id, lp.company_id, lp.company_name, lp.role, lp.is_owner,
           platform_plan_gate(c.plan_expiry, c.grandfathered_until, c.grace_until),
           company_access_until(c.plan_expiry, c.grandfathered_until, c.grace_until),
           lp.profile_id = v_first,
           coalesce(lp.profile_id = v_last, false)
      from list_login_profiles(v_identity) lp
      join companies c on c.id = lp.company_id and not c.hidden
     order by lp.profile_id = v_first desc, lower(lp.company_name);
end;
$$;
revoke all on function platform_login_lookup(text) from public, anon;
grant execute on function platform_login_lookup(text) to authenticated;

create or replace function platform_open_first(p_email text, p_company uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_identity uuid;
  v_profile  uuid;
begin
  if not is_platform_admin() then
    raise exception 'platform access only' using errcode = '42501';
  end if;
  if exists (select 1 from companies where id = p_company and hidden) then
    raise exception 'that login does not open that studio' using errcode = '22023';
  end if;
  select au.id into v_identity
    from auth.users au
   where lower(au.email) = lower(btrim(p_email)) and au.identity_id is null
   limit 1;
  select lp.profile_id into v_profile
    from list_login_profiles(v_identity) lp
   where lp.company_id = p_company
   limit 1;
  if v_profile is null then
    raise exception 'that login does not open that studio' using errcode = '22023';
  end if;
  update auth.users set last_profile_id = v_profile where id = v_identity;
end;
$$;
revoke all on function platform_open_first(text, uuid) from public, anon;
grant execute on function platform_open_first(text, uuid) to authenticated;

create or replace function platform_plan_counts()
returns table (paying int, on_trial int)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not is_platform_admin() then
    raise exception 'platform access only' using errcode = '42501';
  end if;
  return query
    select count(*) filter (where c.plan_expiry > now())::int,
           count(*) filter (where coalesce(c.plan_expiry, 'epoch'::timestamptz) <= now()
                              and c.grandfathered_until > now())::int
      from companies c
     where not c.hidden;
end;
$$;
revoke all on function platform_plan_counts() from public, anon;
grant execute on function platform_plan_counts() to authenticated;

create or replace function platform_plans()
returns table (id uuid, key text, name text, price numeric, billing_interval text,
               duration_days int, audience text, is_active boolean,
               tier text, limits jsonb, sort_order int, studios int)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not is_platform_admin() then
    raise exception 'platform access only' using errcode = '42501';
  end if;
  return query
    select p.id, p.key, p.name, p.price, p.billing_interval, p.duration_days, p.audience, p.is_active,
           p.tier, coalesce(p.limits, '{}'::jsonb), p.sort_order,
           (select count(*)::int from companies c where c.plan = p.key and c.plan_expiry > now() and not c.hidden)
      from plans p
     order by p.is_active desc, p.audience desc, p.sort_order, p.price;
end;
$$;
revoke all on function platform_plans() from public, anon;
grant execute on function platform_plans() to authenticated;

create or replace function platform_diamond_misses()
returns table (company_id uuid, studio text, owner_email text, phone text, why text,
               tries int, last_at timestamptz, used_by text, on_list boolean)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not is_platform_admin() then
    raise exception 'platform access only' using errcode = '42501';
  end if;
  return query
    select c.id, c.name, u.email::text, m.phone, m.why, m.tries::int, m.last_at,
           (select o.name from companies o where o.diamond_phone = m.phone and o.id <> c.id and not o.hidden limit 1),
           exists (select 1 from diamond_roster r where r.phone = m.phone)
      from (select e.company_id, e.detail ->> 'phone' as phone,
                   (array_agg(e.detail ->> 'why' order by e.created_at desc))[1] as why,
                   count(*) as tries, max(e.created_at) as last_at
              from billing_events e
             where e.kind = 'diamond_phone_miss' and e.created_at > now() - interval '30 days'
             group by e.company_id, e.detail ->> 'phone') m
      join companies c on c.id = m.company_id
      left join auth.users u on u.id = c.owner_user_id
     where c.member_tier is distinct from 'diamond'
       and not c.hidden
     order by m.last_at desc
     limit 200;
end;
$$;
revoke all on function platform_diamond_misses() from public, anon;
grant execute on function platform_diamond_misses() to authenticated;

create or replace function platform_diamond_lookup(p_phone text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_digits text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_phone  text;
begin
  if not is_platform_admin() then
    raise exception 'platform access only' using errcode = '42501';
  end if;
  if length(v_digits) < 10 then
    raise exception 'Type a ten-digit mobile number.' using errcode = '22023';
  end if;
  v_phone := right(v_digits, 10);
  return jsonb_build_object(
    'phone', v_phone,
    'on_list', exists (select 1 from diamond_roster where phone = v_phone),
    'name', (select name from diamond_roster where phone = v_phone),
    'studio', (select name from companies where diamond_phone = v_phone and not hidden limit 1));
end;
$$;
revoke all on function platform_diamond_lookup(text) from public, anon;
grant execute on function platform_diamond_lookup(text) to authenticated;

create or replace function platform_list_diamond_claims(p_status text default null)
returns table (
  id uuid, company_id uuid, company_name text, member_tier text, owner_email text,
  file_id uuid, status text, decided_by text, decided_at timestamptz, reason text,
  reading jsonb, created_at timestamptz, access_until timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not is_platform_admin() then
    raise exception 'platform access only' using errcode = '42501';
  end if;
  return query
    select d.id, d.company_id, c.name, c.member_tier, o.email,
           d.file_id, d.status, d.decided_by, d.decided_at, d.reason,
           d.reading, d.created_at,
           company_access_until(c.plan_expiry, c.grandfathered_until, c.grace_until)
      from diamond_claims d
      join companies c on c.id = d.company_id
      left join users o on o.user_id = c.owner_user_id
     where (p_status is null or d.status = p_status)
       and d.decided_by is distinct from 'superseded'
       and not c.hidden
     order by d.created_at desc
     limit 500;
end;
$$;
revoke all on function platform_list_diamond_claims(text) from public, anon;
grant execute on function platform_list_diamond_claims(text) to authenticated;

create or replace function platform_payment_recovery()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare v_stuck jsonb; v_unmatched jsonb;
begin
  if not is_platform_admin() then
    raise exception 'platform access only' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(r order by r.created_at desc), '[]'::jsonb) into v_stuck
    from (
      select o.id as order_id, o.company_id, c.name as company_name, p.name as plan_name,
             o.amount, o.created_at, o.razorpay_order_id,
             (select e.payload #>> '{payload,payment,entity,id}'
                from razorpay_webhook_events e
               where e.payload #>> '{payload,payment,entity,order_id}' = o.razorpay_order_id
                 and e.payload ->> 'event' in ('payment.captured', 'order.paid')
               order by e.processed_at desc limit 1) as captured_payment_id
        from payment_orders o
        join companies c on c.id = o.company_id
        left join plans p on p.id = o.plan_id
       where o.status = 'created'
         and o.razorpay_order_id is not null
         and o.created_at > now() - interval '60 days'
         and o.created_at < now() - interval '10 minutes'
         and not c.hidden
       limit 200
    ) r;
  select coalesce(jsonb_agg(u order by u.processed_at desc), '[]'::jsonb) into v_unmatched
    from (
      select e.event_id, e.processed_at,
             e.payload #>> '{payload,payment,entity,id}' as payment_id,
             e.payload #>> '{payload,payment,entity,order_id}' as razorpay_order_id,
             (e.payload #>> '{payload,payment,entity,amount}')::numeric / 100 as amount,
             e.payload #>> '{payload,payment,entity,email}' as email
        from razorpay_webhook_events e
       where e.payload ->> 'event' = 'payment.captured'
         and e.processed_at > now() - interval '60 days'
         and not exists (select 1 from payment_orders o
                          where o.razorpay_order_id = e.payload #>> '{payload,payment,entity,order_id}')
         and not exists (
               select 1 from users u join companies c on c.id = u.company_id
                where c.hidden
                  and lower(u.email) = lower(e.payload #>> '{payload,payment,entity,email}'))
       limit 100
    ) u;
  return jsonb_build_object('stuck', v_stuck, 'unmatched', v_unmatched);
end;
$$;
revoke all on function platform_payment_recovery() from public, anon;
grant execute on function platform_payment_recovery() to authenticated;

create or replace function platform_usage_summary()
returns table (
  studio_count         bigint,
  active_studio_count  bigint,
  total_users          bigint,
  revenue_last_30d     numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not is_platform_admin() then
    raise exception 'platform access only' using errcode = '42501';
  end if;
  return query
    select
      (select count(*) from companies where not hidden),
      (select count(*) from companies c
         where not c.hidden
           and platform_plan_gate(c.plan_expiry, c.grandfathered_until, c.grace_until)
               in ('active', 'grandfathered')),
      (select count(*) from users u
         where u.deleted_at is null
           and not exists (select 1 from companies c where c.id = u.company_id and c.hidden)),
      coalesce((select sum(pt.amount) from payment_transactions pt
         where pt.created_at > now() - interval '30 days'
           and not exists (select 1 from companies c where c.id = pt.company_id and c.hidden)), 0);
end;
$$;
revoke all on function platform_usage_summary() from public, anon;
grant execute on function platform_usage_summary() to authenticated;

create or replace function platform_usage_detailed(p_days int default 30)
returns table (
  company_id uuid, company_name text, owner_email text,
  active_today bigint, active_week bigint, active_month bigint,
  sessions_30d bigint, events_30d bigint, last_seen timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select c.id, c.name,
         (select u.email from users u where u.user_id = c.owner_user_id),
         (select count(distinct ue.session_id) from usage_events ue
           where ue.company_id = c.id and ue.occurred_at > now() - interval '1 day'),
         (select count(distinct ue.session_id) from usage_events ue
           where ue.company_id = c.id and ue.occurred_at > now() - interval '7 days'),
         (select count(distinct ue.session_id) from usage_events ue
           where ue.company_id = c.id and ue.occurred_at > now() - interval '30 days'),
         (select count(distinct ue.session_id) from usage_events ue
           where ue.company_id = c.id and ue.occurred_at > now() - make_interval(days => p_days)),
         (select count(*) from usage_events ue
           where ue.company_id = c.id and ue.occurred_at > now() - make_interval(days => p_days)),
         (select max(ue.occurred_at) from usage_events ue where ue.company_id = c.id) as last_seen
    from companies c
   where is_platform_admin()
     and not c.hidden
   order by last_seen desc nulls last
   limit 500;
$$;
revoke all on function platform_usage_detailed(int) from public, anon;
grant execute on function platform_usage_detailed(int) to authenticated;

create or replace function platform_messaging_wallets()
returns table (
  company_id uuid, company_name text, balance_paise bigint, low_balance_paise bigint, overdraft_paise bigint,
  pending_requests int, month_whatsapp int, month_emails int, month_charged_paise bigint, last_activity timestamptz,
  email_monthly_cap int
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not is_platform_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
    select c.id, c.name, coalesce(w.balance_paise, 0), coalesce(w.low_balance_paise, 10000), coalesce(w.overdraft_paise, 0),
           (select count(*)::int from wallet_recharge_requests r where r.company_id = c.id and r.status = 'pending'),
           (select count(*)::int from message_outbox o where o.company_id = c.id and o.channel = 'whatsapp'
               and o.status in ('queued', 'sending', 'sent', 'delivered', 'read') and o.created_at >= messaging_month_start()),
           messaging_month_emails(c.id),
           (select coalesce(sum(o.cost_paise), 0)::bigint from message_outbox o where o.company_id = c.id
               and o.status in ('queued', 'sending', 'sent', 'delivered', 'read') and o.created_at >= messaging_month_start()),
           greatest(w.updated_at, (select max(l.created_at) from wallet_ledger l where l.company_id = c.id)),
           coalesce(w.email_monthly_cap, 10000)
      from companies c
      left join wallets w on w.company_id = c.id
     where not c.hidden
     order by coalesce(w.balance_paise, 0) desc, c.name;
end;
$$;
revoke all on function platform_messaging_wallets() from public, anon;
grant execute on function platform_messaging_wallets() to authenticated;

create or replace function platform_recharge_requests(p_status text)
returns table (
  id uuid, company_id uuid, company_name text, amount_paise bigint, note text, status text,
  requested_by_name text, created_at timestamptz, decided_at timestamptz, admin_note text, balance_paise bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not is_platform_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
    select r.id, r.company_id, c.name, r.amount_paise, r.note, r.status, u.name, r.created_at, r.decided_at,
           r.admin_note, coalesce(w.balance_paise, 0)
      from wallet_recharge_requests r
      join companies c on c.id = r.company_id and not c.hidden
      left join users u on u.user_id = r.requested_by
      left join wallets w on w.company_id = r.company_id
     where p_status is null or r.status = p_status
     order by (r.status = 'pending') desc, r.created_at desc
     limit 300;
end;
$$;
revoke all on function platform_recharge_requests(text) from public, anon;
grant execute on function platform_recharge_requests(text) to authenticated;

create or replace function platform_message_outbox(p_status text, p_limit int)
returns table (
  id uuid, company_id uuid, company_name text, channel text, to_address text, template_key text, status text,
  cost_paise bigint, error text, created_at timestamptz, sent_at timestamptz, refunded boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not is_platform_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
    select o.id, o.company_id, c.name, o.channel, o.to_address, o.template_key, o.status,
           o.cost_paise, o.error, o.created_at, o.sent_at, o.refunded_at is not null
      from message_outbox o
      join companies c on c.id = o.company_id and not c.hidden
     where p_status is null or o.status = p_status
     order by o.created_at desc
     limit greatest(1, least(coalesce(p_limit, 100), 500));
end;
$$;
revoke all on function platform_message_outbox(text, int) from public, anon;
grant execute on function platform_message_outbox(text, int) to authenticated;

create or replace function platform_messaging_totals()
returns table (whatsapp_enabled boolean, month_emails int, month_whatsapp int, month_skipped_limit int)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not is_platform_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
    select messaging_whatsapp_enabled(),
           count(*) filter (where o.channel = 'email' and o.status in ('queued', 'sending', 'sent', 'delivered', 'read'))::int,
           count(*) filter (where o.channel = 'whatsapp' and o.status in ('queued', 'sending', 'sent', 'delivered', 'read'))::int,
           count(*) filter (where o.status = 'skipped_limit')::int
      from message_outbox o
     where o.created_at >= messaging_month_start()
       and not exists (select 1 from companies c where c.id = o.company_id and c.hidden);
end;
$$;
revoke all on function platform_messaging_totals() from public, anon;
grant execute on function platform_messaging_totals() to authenticated;

create or replace function platform_list_feature_requests(p_status text default null)
returns table (
  id uuid, company_id uuid, company_name text, user_id uuid, user_name text, user_email text,
  body text, voice_file_id uuid, voice_seconds int, screenshot_file_id uuid,
  page_url text, user_agent text, status text, admin_note text, created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not is_platform_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
    select r.id, r.company_id, c.name, r.user_id, u.name, u.email,
           r.body, r.voice_file_id, r.voice_seconds, r.screenshot_file_id,
           r.page_url, r.user_agent, r.status, r.admin_note, r.created_at
      from feature_requests r
      join companies c on c.id = r.company_id
      left join users u on u.user_id = r.user_id
     where (p_status is null or r.status = p_status)
       and not c.hidden
     order by r.created_at desc
     limit 500;
end;
$$;
revoke all on function platform_list_feature_requests(text) from public;
grant execute on function platform_list_feature_requests(text) to authenticated;
