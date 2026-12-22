-- 0343: December audit fixes (owner, 22 Dec: "audit the whole app ... security checks ... fix them").
--
-- Five reviewers read what was written since the 22 Nov audit. Nothing critical;
-- this file holds the database half of the fixes. Safe to run twice.
--
--   1. Payments. An order's price was fixed when it was made and never looked at
--      again, and Razorpay orders do not expire: several discounted orders could
--      be made while an offer was live and paid one by one (a year each), and an
--      upgrade order made on day 1 could be paid on day 364 with day 1's credit.
--      A paid order is now priced again before its plan starts when it is older
--      than an hour or another order of the studio was paid since; if less was
--      paid than the plan costs now, the plan is not started: the order is held
--      (payment_orders.held_at / held_reason) for the platform owner to credit
--      or refund from Platform -> Payments.
--   2. The Google Sheet secret moves out of platform_settings, which every
--      signed-in role may read, into a service-only table.
--   3. The overpayment check (0337) reads only the payment's own studio.
--   4. The team join form (0335): two quick sends no longer fail, and at most
--      200 people wait per studio.
--   5. is_platform_studio(): the studios the platform's own Zoom keys may sync.
--   6. Phone push stops with the session: device tokens of a login with no live
--      session are not queued (the sender checks too).

-- ── 1. payments ──────────────────────────────────────────────────────────
alter table payment_orders add column if not exists held_at     timestamptz;
alter table payment_orders add column if not exists held_reason text;

-- What a plan costs a studio now: the quote, the studio's live offer, GST.
-- Null amount: the plan is not this studio's to buy (audience) or must wait.
create or replace function payment_order_price(p_company uuid, p_plan uuid)
returns table (kind text, credit numeric, amount numeric, offer_id uuid, offer_percent int, plan_name text, blocked_until timestamptz, current_name text)
language plpgsql stable security definer set search_path = public as $$
declare
  v_name text; v_tier text; v_aud text; v_ok boolean;
  v_q record; v_offer record;
begin
  select true, p.name, p.tier, p.audience into v_ok, v_name, v_tier, v_aud
    from plans p join companies c on c.id = p_company
   where p.id = p_plan and p.is_active and p.audience = c.member_tier;
  if v_ok is null then
    return query select null::text, null::numeric, null::numeric, null::uuid, null::int, null::text, null::timestamptz, null::text;
    return;
  end if;
  select * into v_q from plan_quote(p_company, p_plan);
  if v_q.kind = 'later' then
    return query select 'later'::text, v_q.credit, null::numeric, null::uuid, null::int, v_name, v_q.blocked_until, v_q.current_name;
    return;
  end if;
  select o.id, o.percent into v_offer
    from studio_offers o
   where o.company_id = p_company
     and o.cancelled_at is null and o.used_at is null and o.ends_at > now()
     and not studio_has_bought(p_company)
     and v_tier = any (o.tiers)
     and (v_aud <> 'diamond' or o.for_diamond)
   order by o.created_at desc limit 1;
  return query select v_q.kind, v_q.credit,
    case when v_offer.id is null then v_q.amount else offer_amount(v_q.price, v_q.credit, v_offer.percent) end,
    v_offer.id, v_offer.percent, v_name, null::timestamptz, v_q.current_name;
end $$;
revoke all on function payment_order_price(uuid, uuid) from public, anon, authenticated;
grant execute on function payment_order_price(uuid, uuid) to service_role;

-- Copied from 0321, pricing through payment_order_price (the same answers).
create or replace function create_payment_order(p_plan_id uuid)
returns table (order_id uuid, amount numeric)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company uuid := brand_root(get_current_company_id());
  v_p       record;
  v_id      uuid;
begin
  if not is_current_owner() then
    raise exception 'only the owner can start a subscription' using errcode = '42501';
  end if;
  select * into v_p from payment_order_price(v_company, p_plan_id);
  if v_p.plan_name is null then
    raise exception 'unknown plan' using errcode = '42501';
  end if;
  if v_p.kind = 'later' then
    raise exception 'Your % plan runs until %. You can move to % then.',
      v_p.current_name, to_char(v_p.blocked_until at time zone 'Asia/Kolkata', 'FMDD Mon YYYY'), v_p.plan_name
      using errcode = '22023';
  end if;
  insert into payment_orders (company_id, plan_id, amount, created_by, kind, credit, offer_id, offer_percent)
    values (v_company, p_plan_id, v_p.amount, auth.uid(), v_p.kind, v_p.credit, v_p.offer_id, v_p.offer_percent)
    returning id into v_id;
  return query select v_id, v_p.amount;
end;
$$;
revoke all on function create_payment_order(uuid) from public, anon;
grant execute on function create_payment_order(uuid) to authenticated;

-- Copied from 0242, with the price check before the plan starts. The return
-- gains `held`, so the two-argument function is dropped first (CLAUDE.md).
drop function if exists activate_subscription(uuid, text);
drop function if exists activate_subscription(uuid, text, boolean);
create function activate_subscription(
  p_order_id   uuid,
  p_payment_id text,
  p_force      boolean default false
)
returns table (duplicate boolean, expires_at timestamptz, held boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order   payment_orders;
  v_months  int := 1;
  v_days    int;
  v_key     text;
  v_expires timestamptz;
  v_base    timestamptz;
  v_running boolean;
  v_now     record;
  v_why     text;
  -- Only the platform's own hand (Platform -> Payments, as the service or a
  -- platform admin) may start a held order's plan.
  v_force   boolean := p_force and (is_platform_admin() or current_user = 'service_role');
begin
  select * into v_order from payment_orders where id = p_order_id for update;
  if not found then
    raise exception 'unknown order' using errcode = '42501';
  end if;
  if v_order.status = 'paid' then
    select cs.expires_at into v_expires from company_subscriptions cs
      where cs.company_id = v_order.company_id order by cs.expires_at desc limit 1;
    return query select true, v_expires, false;
    return;
  end if;

  -- 0343: an old order, or one made before another of the studio's orders was
  -- paid, is priced again. Paid less than the plan costs now: held, not started.
  if not v_force and (
       v_order.created_at < now() - interval '1 hour'
       or exists (select 1 from payment_transactions t
                   where t.company_id = v_order.company_id and t.order_id <> v_order.id and t.created_at > v_order.created_at)) then
    select * into v_now from payment_order_price(v_order.company_id, v_order.plan_id);
    v_why := case
      when v_now.plan_name is null then 'This plan is no longer this studio''s to buy.'
      when v_now.kind = 'later' then 'The studio is on a higher plan now; this one waits for it to end.'
      when v_order.amount + 1 < v_now.amount then
        format('Paid %s; the plan costs %s now (the offer or the credit this order was priced with no longer applies).', v_order.amount, v_now.amount)
      end;
    if v_why is not null then
      update payment_orders set held_at = coalesce(held_at, now()), held_reason = v_why where id = p_order_id;
      if v_order.held_at is null then
        insert into billing_events (company_id, kind, detail)
          values (v_order.company_id, 'payment_held',
                  jsonb_build_object('order_id', p_order_id, 'payment_id', p_payment_id, 'paid', v_order.amount, 'now', v_now.amount, 'why', v_why));
      end if;
      return query select false, null::timestamptz, true;
      return;
    end if;
  end if;

  select case when p.billing_interval = 'yearly' then 12 else 1 end, p.duration_days, p.key
    into v_months, v_days, v_key
    from plans p where p.id = v_order.plan_id;

  select coalesce(plan_expiry > now(), false) into v_running
    from companies where id = v_order.company_id for update;
  -- An upgrade starts now (what was left came off its price); anything else
  -- extends from the later of now / current expiry (no lost days).
  if v_order.kind = 'upgrade' then
    v_base := now();
  else
    select greatest(now(), coalesce(plan_expiry, now())) into v_base
      from companies where id = v_order.company_id;
  end if;
  -- A plan with its own duration_days wins over the monthly/yearly interval.
  v_expires := case
                 when v_days is not null then v_base + make_interval(days => v_days)
                 else v_base + make_interval(months => v_months)
               end;

  update payment_orders set status = 'paid', held_at = null, held_reason = null where id = p_order_id;
  insert into payment_transactions (order_id, company_id, razorpay_payment_id, amount)
    values (p_order_id, v_order.company_id, p_payment_id, v_order.amount);
  insert into company_subscriptions (company_id, plan_id, expires_at, order_id)
    values (v_order.company_id, v_order.plan_id, v_expires, p_order_id);
  update companies
     set plan_expiry = v_expires,
         plan = coalesce(v_key, plan),
         plan_period_start = case
           when v_order.kind = 'upgrade' or not v_running or plan_period_start is null then now()
           else plan_period_start
         end
   where id = v_order.company_id;
  insert into billing_events (company_id, kind, detail)
    values (v_order.company_id, 'subscription_activated',
            jsonb_build_object('order_id', p_order_id, 'kind', v_order.kind, 'credit', v_order.credit));

  return query select false, v_expires, false;
end;
$$;
revoke all on function activate_subscription(uuid, text, boolean) from public, anon;
grant execute on function activate_subscription(uuid, text, boolean) to authenticated, service_role;

-- ── 2. the sheet's secret, out of a table every login may read ───────────
create table if not exists platform_secrets (
  id                boolean primary key default true check (id),
  sheet_hook_secret text,
  sheet_hook_url    text check (sheet_hook_url is null or sheet_hook_url ~ '^https://script\.google(usercontent)?\.com/')
);
alter table platform_secrets enable row level security;
revoke all on platform_secrets from public, anon, authenticated;
grant select, insert, update on platform_secrets to service_role;

insert into platform_secrets (id, sheet_hook_secret, sheet_hook_url)
select true, s.sheet_hook_secret, s.sheet_hook_url from platform_settings s limit 1
on conflict (id) do update set
  sheet_hook_secret = coalesce(platform_secrets.sheet_hook_secret, excluded.sheet_hook_secret),
  sheet_hook_url    = coalesce(platform_secrets.sheet_hook_url, excluded.sheet_hook_url);
insert into platform_secrets (id) values (true) on conflict (id) do nothing;
update platform_settings set sheet_hook_secret = null, sheet_hook_url = null
 where sheet_hook_secret is not null or sheet_hook_url is not null;

-- ── 3. the overpayment check reads its own studio only (copied from 0337) ─
create or replace function received_payments_not_above_owed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inv_total numeric;
  v_on_inv    numeric;
  v_bill      numeric;
  v_on_proj   numeric;
  v_left      numeric;
  v_project   uuid := new.project_id;
begin
  if new.status is distinct from 'paid' then
    return new;
  end if;
  -- 0343: the invoice and the project are the payment's own studio's. This
  -- function reads them as its owner, so without this a payment carrying
  -- another studio's id was answered with that studio's balance in words.
  if (new.invoice_id is not null and not exists (select 1 from invoices i where i.id = new.invoice_id and i.company_id = new.company_id))
     or (new.project_id is not null and not exists (select 1 from projects p where p.id = new.project_id and p.company_id = new.company_id)) then
    raise exception 'That invoice or project was not found.' using errcode = '23503';
  end if;
  if tg_op = 'UPDATE'
     and old.status = 'paid'
     and new.amount <= old.amount
     and new.invoice_id is not distinct from old.invoice_id
     and new.project_id is not distinct from old.project_id then
    return new;
  end if;

  -- A payment on an invoice may carry no project of its own (0145).
  if v_project is null and new.invoice_id is not null then
    select project_id into v_project from invoices where id = new.invoice_id;
  end if;
  perform 1 from projects where id = v_project for update;

  if new.invoice_id is not null then
    select coalesce(total, 0) into v_inv_total from invoices where id = new.invoice_id;
    select coalesce(sum(amount), 0) into v_on_inv
      from received_payments
     where invoice_id = new.invoice_id and status = 'paid' and id <> new.id;
    if v_inv_total > 0 and v_on_inv + new.amount > v_inv_total + 0.005 then
      v_left := greatest(0, v_inv_total - v_on_inv);
      raise exception '%', case when v_left > 0
          then format('More than is still owed: only %s is left to receive on this invoice.', inr_words(v_left))
          else 'More than is still owed: this invoice is already fully paid.' end
        using errcode = '23514';
    end if;
  end if;

  with inv as (
    select coalesce(sum(i.total), 0) as total, coalesce(sum(i.tax), 0) as tax
      from invoices i
     where i.project_id = v_project and i.status not in ('draft', 'cancelled')
  )
  select inv.total + greatest(0, coalesce(p.total_cost, 0) - (inv.total - inv.tax))
    into v_bill
    from projects p, inv
   where p.id = v_project;
  if coalesce(v_bill, 0) > 0 then
    select coalesce(sum(received_payments.amount), 0) into v_on_proj
      from received_payments
      left join invoices i on i.id = received_payments.invoice_id
     where coalesce(received_payments.project_id, i.project_id) = v_project
       and received_payments.status = 'paid' and received_payments.id <> new.id;
    if v_on_proj + new.amount > v_bill + 0.005 then
      v_left := greatest(0, v_bill - v_on_proj);
      raise exception '%', case when v_left > 0
          then format('More than is still owed: only %s is left to receive on this project (%s in all).', inr_words(v_left), inr_words(v_bill))
          else format('More than is still owed: this project (%s) is already fully paid.', inr_words(v_bill)) end
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

-- ── 4. the team join form (copied from 0335) ─────────────────────────────
create or replace function team_join_submit(
  p_token text, p_name text, p_phone text, p_email text, p_city text, p_role_ids uuid[], p_other_roles text, p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company uuid;
  v_name    text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_digits  text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_ten     text;
  v_email   text := nullif(lower(trim(coalesce(p_email, ''))), '');
  v_roles   uuid[];
  v_id      uuid;
  v_again   boolean := false;
  v_owner   uuid;
begin
  select l.company_id into v_company from team_join_links l where l.token = p_token and l.is_on;
  if v_company is null then return jsonb_build_object('status', 'off'); end if;
  if char_length(v_name) not between 2 and 120 then return jsonb_build_object('status', 'invalid', 'field', 'name'); end if;
  v_ten := right(v_digits, 10);
  if length(v_digits) < 10 or length(v_digits) > 13 or v_ten !~ '^[6-9][0-9]{9}$' then
    return jsonb_build_object('status', 'invalid', 'field', 'phone');
  end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    return jsonb_build_object('status', 'invalid', 'field', 'email');
  end if;
  select coalesce(array_agg(r.id), '{}') into v_roles
    from employee_roles r where r.company_id = v_company and r.id = any(coalesce(p_role_ids, '{}'));

  -- 0343: two quick sends of the same number wait for each other (the second
  -- used to hit the unique index and the form answered 500), and a leaked link
  -- cannot fill the owner's bell: past 200 people waiting, the link reads off.
  perform pg_advisory_xact_lock(hashtextextended(v_company::text || ':' || v_ten, 0));
  if not exists (select 1 from team_join_requests where company_id = v_company and phone_norm = v_ten and status = 'waiting')
     and (select count(*) from team_join_requests where company_id = v_company and status = 'waiting') >= 200 then
    return jsonb_build_object('status', 'off');
  end if;

  update team_join_requests
     set name = v_name, phone = '+91' || v_ten, email = left(v_email, 200), city = nullif(left(trim(coalesce(p_city, '')), 120), ''),
         role_ids = v_roles, other_roles = nullif(left(trim(coalesce(p_other_roles, '')), 200), ''),
         note = nullif(left(trim(coalesce(p_note, '')), 500), ''), updated_at = now()
   where company_id = v_company and phone_norm = v_ten and status = 'waiting'
  returning id into v_id;
  v_again := v_id is not null;
  if v_id is null then
    insert into team_join_requests (company_id, name, phone, phone_norm, email, city, role_ids, other_roles, note)
    values (v_company, v_name, '+91' || v_ten, v_ten, left(v_email, 200), nullif(left(trim(coalesce(p_city, '')), 120), ''),
            v_roles, nullif(left(trim(coalesce(p_other_roles, '')), 200), ''), nullif(left(trim(coalesce(p_note, '')), 500), ''))
    returning id into v_id;
    select owner_user_id into v_owner from companies where id = v_company;
    if v_owner is not null then
      perform create_notification(v_company, v_owner, 'team_join', v_name || ' wants to join your team',
                                  'Open Team → People → Waiting to join to add them.', 'team-join:' || v_id::text,
                                  null, null, 'info', '/employees?tab=join');
    end if;
  end if;
  return jsonb_build_object('status', 'ok', 'again', v_again);
end;
$$;
revoke all on function team_join_submit(text, text, text, text, text, uuid[], text, text) from public, anon, authenticated;
grant execute on function team_join_submit(text, text, text, text, text, uuid[], text, text) to service_role;

-- ── 5. the platform's own studios ────────────────────────────────────────
-- A studio a platform admin owns or runs (as 0288 opens them for life). The
-- platform's Zoom keys read meetings for these alone.
create or replace function is_platform_studio(p_company uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from companies c
      join users u on u.company_id = c.id
      join platform_admins pa on pa.user_id in (u.user_id, auth_identity_of(u.user_id))
     where c.id = p_company and u.deleted_at is null
       and (u.user_id = c.owner_user_id or u.role = 'super_admin'))
$$;
revoke all on function is_platform_studio(uuid) from public, anon, authenticated;
grant execute on function is_platform_studio(uuid) to service_role;

-- ── 6. push stops with the session (copied from 0328) ────────────────────
create or replace function notifications_queue_push() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from device_tokens d
              where d.user_uid = new.recipient_uid and d.company_id = new.company_id and d.disabled_at is null)
     and exists (select 1 from refresh_tokens rt
                  where rt.user_id = new.recipient_uid and rt.revoked_at is null and rt.expires_at > now()) then
    insert into push_outbox (notification_id) values (new.id) on conflict (notification_id) do nothing;
    perform pg_notify('push_outbox', new.id::text);
  end if;
  return new;
exception when others then
  return new;
end $$;
