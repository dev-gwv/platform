-- 0350: Diamond plans are paid turn by turn -- one studio through Razorpay,
-- the next on the platform's own UPI QR (owner, 28 Dec).
--
--   * The owner types the UPI ID once (Platform -> Plans) and switches it on.
--     The app draws a QR with the order's exact amount (GST in) filled in.
--   * A studio's turn is given once, on its first Diamond order, and kept:
--     the first studio pays by Razorpay, the next by QR, and so on.
--   * On the QR the owner of the studio pays, adds the payment screenshot
--     (required) and presses "I've paid": the plan starts at once.
--   * The platform owner checks it later on Platform -> Payments: "Money
--     received", or "Not received", which takes the plan back to what the
--     studio had before and sends that studio to Razorpay from then on.
--
--   * Only the platform owner's own login sees any of this (owner, 28 Dec:
--     "data related to it can only be seen by me"): the setting lives in the
--     service-only platform_secrets, and the setting, the list of QR payments
--     and their screenshots answer only to is_plan_upi_owner() -- a platform
--     admin whose email is in platform_settings.sheet_track_emails (the same
--     "my account" list the sales sheet uses, 0319). Other platform admins
--     get nothing. A studio on its QR turn sees the UPI ID it pays to.
--
-- Safe to run twice.

-- ── 1. the setting ──────────────────────────────────────────────────────
-- In platform_secrets (0343): no login reads it, only the functions below.
alter table platform_secrets add column if not exists plan_upi_on   boolean not null default false;
alter table platform_secrets add column if not exists plan_upi_id   text
  check (plan_upi_id is null or plan_upi_id ~ '^[A-Za-z0-9._-]{2,255}@[A-Za-z][A-Za-z0-9.-]{1,64}$');
alter table platform_secrets add column if not exists plan_upi_name text
  check (plan_upi_name is null or char_length(plan_upi_name) between 1 and 60);
-- The way the last studio given a turn pays; the next one gets the other.
alter table platform_secrets add column if not exists plan_upi_last text
  check (plan_upi_last is null or plan_upi_last in ('razorpay', 'upi_qr'));
insert into platform_secrets (id) values (true) on conflict (id) do nothing;

-- The one account this belongs to: a platform admin on the "my account" list.
create or replace function is_plan_upi_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select is_platform_admin() and exists (
    select 1 from auth.users u, platform_settings s
     where u.id = auth.uid() and lower(u.email) = any (select lower(e) from unnest(s.sheet_track_emails) e))
$$;
revoke all on function is_plan_upi_owner() from public, anon;
grant execute on function is_plan_upi_owner() to authenticated;

create or replace function platform_plan_upi()
returns table ("on" boolean, upi_id text, upi_name text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_plan_upi_owner() then
    raise exception 'platform owner only' using errcode = '42501';
  end if;
  return query select s.plan_upi_on, s.plan_upi_id, s.plan_upi_name from platform_secrets s limit 1;
end $$;
revoke all on function platform_plan_upi() from public, anon;
grant execute on function platform_plan_upi() to authenticated;

alter table companies add column if not exists plan_pay_method text
  check (plan_pay_method is null or plan_pay_method in ('razorpay', 'upi_qr'));

alter table payment_orders add column if not exists method text not null default 'razorpay'
  check (method in ('razorpay', 'upi_qr'));
alter table payment_orders add column if not exists proof_file_id uuid references files (id) on delete set null;
alter table payment_orders add column if not exists claimed_at    timestamptz;
alter table payment_orders add column if not exists checked_at    timestamptz;
alter table payment_orders add column if not exists checked_by    uuid references auth.users (id) on delete set null;
alter table payment_orders add column if not exists check_result  text
  check (check_result is null or check_result in ('received', 'not_received'));
-- What the studio had before the plan started, so "Not received" can put it back.
alter table payment_orders add column if not exists prev_plan         text;
alter table payment_orders add column if not exists prev_plan_expiry  timestamptz;
alter table payment_orders add column if not exists prev_period_start timestamptz;
create index if not exists payment_orders_upi_idx on payment_orders (claimed_at desc) where method = 'upi_qr' and claimed_at is not null;

create or replace function platform_set_plan_upi(p_on boolean, p_upi text, p_name text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_upi  text := nullif(btrim(coalesce(p_upi, '')), '');
  v_name text := nullif(btrim(coalesce(p_name, '')), '');
begin
  if not is_plan_upi_owner() then
    raise exception 'platform owner only' using errcode = '42501';
  end if;
  if p_on and (v_upi is null or v_name is null) then
    raise exception 'Add your UPI ID and the name on it first.' using errcode = '22023';
  end if;
  update platform_secrets set plan_upi_on = p_on, plan_upi_id = v_upi, plan_upi_name = v_name;
end $$;
revoke all on function platform_set_plan_upi(boolean, text, text) from public, anon;
grant execute on function platform_set_plan_upi(boolean, text, text) to authenticated;

-- ── 2. whose turn ───────────────────────────────────────────────────────
-- Razorpay for everything but a Diamond plan, and while the QR is off. A
-- studio keeps the way it was first given; a new one takes the other way
-- from the studio before it (the first of all pays by Razorpay).
create or replace function plan_pay_method_for(p_company uuid, p_plan uuid) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_s    platform_secrets;
  v_mine text;
  v_next text;
begin
  if not exists (select 1 from plans p where p.id = p_plan and p.audience = 'diamond') then
    return 'razorpay';
  end if;
  select * into v_s from platform_secrets limit 1 for update;
  if not coalesce(v_s.plan_upi_on, false) or v_s.plan_upi_id is null then
    return 'razorpay';
  end if;
  select plan_pay_method into v_mine from companies where id = p_company;
  if v_mine is not null then
    return v_mine;
  end if;
  v_next := case when v_s.plan_upi_last = 'razorpay' then 'upi_qr' else 'razorpay' end;
  update companies set plan_pay_method = v_next where id = p_company;
  update platform_secrets set plan_upi_last = v_next;
  return v_next;
end $$;
revoke all on function plan_pay_method_for(uuid, uuid) from public, anon, authenticated;
grant execute on function plan_pay_method_for(uuid, uuid) to service_role;

-- Copied from 0343, with the way to pay. The return gains `method`, so the
-- function is dropped first (CLAUDE.md).
drop function if exists create_payment_order(uuid);
create function create_payment_order(p_plan_id uuid)
returns table (order_id uuid, amount numeric, method text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company uuid := brand_root(get_current_company_id());
  v_p       record;
  v_id      uuid;
  v_method  text;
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
  v_method := plan_pay_method_for(v_company, p_plan_id);
  -- One QR payment at a time: the last one is looked at first.
  if v_method = 'upi_qr' and exists (
       select 1 from payment_orders o
        where o.company_id = v_company and o.method = 'upi_qr' and o.claimed_at is not null and o.checked_at is null) then
    raise exception 'We are checking your last payment. You can buy again once it is confirmed.' using errcode = '22023';
  end if;
  insert into payment_orders (company_id, plan_id, amount, created_by, kind, credit, offer_id, offer_percent, method)
    values (v_company, p_plan_id, v_p.amount, auth.uid(), v_p.kind, v_p.credit, v_p.offer_id, v_p.offer_percent, v_method)
    returning id into v_id;
  return query select v_id, v_p.amount, v_method;
end;
$$;
revoke all on function create_payment_order(uuid) from public, anon;
grant execute on function create_payment_order(uuid) to authenticated;

-- ── 3. "I've paid" ──────────────────────────────────────────────────────
-- The studio's owner, their own QR order, with the screenshot they uploaded.
-- The plan starts at once (the owner's choice); the platform checks later.
create or replace function claim_upi_payment(p_order_id uuid, p_file_id uuid)
returns table (expires_at timestamptz, held boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company uuid := brand_root(get_current_company_id());
  v_order   payment_orders;
  v_c       companies;
  v_r       record;
begin
  if not is_current_owner() then
    raise exception 'only the owner can pay for a plan' using errcode = '42501';
  end if;
  select * into v_order from payment_orders where id = p_order_id and company_id = v_company for update;
  if not found or v_order.method <> 'upi_qr' then
    raise exception 'unknown order' using errcode = '42501';
  end if;
  if v_order.claimed_at is not null or v_order.status <> 'created' then
    raise exception 'This payment is already with us.' using errcode = '22023';
  end if;
  if v_order.created_at < now() - interval '2 days' then
    raise exception 'This payment page is too old. Please press the plan again.' using errcode = '22023';
  end if;
  if not exists (
       select 1 from files f
        where f.id = p_file_id and f.created_by = auth.uid() and f.mime in ('image/png', 'image/jpeg', 'image/webp')
          and brand_root(f.company_id) = v_company) then
    raise exception 'Add the payment screenshot (a PNG or JPG picture).' using errcode = '22023';
  end if;

  select * into v_c from companies where id = v_company for update;
  update payment_orders
     set proof_file_id = p_file_id, claimed_at = now(),
         prev_plan = v_c.plan, prev_plan_expiry = v_c.plan_expiry, prev_period_start = v_c.plan_period_start
   where id = p_order_id;

  select * into v_r from activate_subscription(p_order_id, 'upi:' || p_order_id::text);
  if v_r.held then
    -- The price moved since the QR was drawn: the platform starts it by hand.
    return query select null::timestamptz, true;
    return;
  end if;
  insert into billing_events (company_id, kind, detail)
    values (v_company, 'upi_payment_claimed', jsonb_build_object('order_id', p_order_id, 'amount', v_order.amount));
  return query select v_r.expires_at, false;
end;
$$;
revoke all on function claim_upi_payment(uuid, uuid) from public, anon;
grant execute on function claim_upi_payment(uuid, uuid) to authenticated;

-- ── 4. the platform's check ─────────────────────────────────────────────
create or replace function platform_upi_payments()
returns table (
  order_id uuid, company_id uuid, company_name text, plan_name text, amount numeric,
  claimed_at timestamptz, has_proof boolean, check_result text, checked_at timestamptz,
  held boolean, expires_at timestamptz
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_plan_upi_owner() then
    raise exception 'platform owner only' using errcode = '42501';
  end if;
  return query
    select o.id, o.company_id, c.name, p.name, o.amount, o.claimed_at, o.proof_file_id is not null,
           o.check_result, o.checked_at, o.held_at is not null,
           (select s.expires_at from company_subscriptions s where s.order_id = o.id limit 1)
      from payment_orders o
      join companies c on c.id = o.company_id
      left join plans p on p.id = o.plan_id
     where o.method = 'upi_qr' and o.claimed_at is not null
       and o.claimed_at > now() - interval '120 days'
     order by (o.checked_at is null) desc, o.claimed_at desc
     limit 300;
end $$;
revoke all on function platform_upi_payments() from public, anon;
grant execute on function platform_upi_payments() to authenticated;

create or replace function platform_upi_payment_file(p_order uuid)
returns table (name text, mime text, bytes bytea)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_plan_upi_owner() then
    raise exception 'platform owner only' using errcode = '42501';
  end if;
  return query
    select f.name, f.mime, f.bytes
      from payment_orders o join files f on f.id = o.proof_file_id
     where o.id = p_order and o.method = 'upi_qr';
end $$;
revoke all on function platform_upi_payment_file(uuid) from public, anon;
grant execute on function platform_upi_payment_file(uuid) to authenticated;

-- "Money received" closes it. "Not received" takes the plan back to what the
-- studio had before this order, and the studio pays by Razorpay from then on.
create or replace function platform_check_upi_payment(p_order uuid, p_received boolean)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_order payment_orders;
begin
  if not is_plan_upi_owner() then
    raise exception 'platform owner only' using errcode = '42501';
  end if;
  select * into v_order from payment_orders where id = p_order and method = 'upi_qr' for update;
  if not found or v_order.claimed_at is null then
    raise exception 'unknown payment' using errcode = '42501';
  end if;
  if v_order.checked_at is not null then
    return v_order.check_result;
  end if;

  if p_received then
    update payment_orders set checked_at = now(), checked_by = auth.uid(), check_result = 'received' where id = p_order;
    -- A held one (the price moved) starts now: the owner has seen the money.
    if v_order.status = 'created' then
      perform activate_subscription(p_order, 'upi:' || p_order::text, true);
    end if;
    return 'received';
  end if;

  if v_order.status = 'paid' then
    if exists (select 1 from payment_transactions t
                where t.company_id = v_order.company_id and t.order_id <> p_order and t.created_at > v_order.claimed_at) then
      raise exception 'This studio has paid for another plan since. Change its plan from Studios instead.' using errcode = '22023';
    end if;
    delete from company_subscriptions where order_id = p_order;
    delete from payment_transactions where order_id = p_order;
    update companies
       set plan = v_order.prev_plan,
           plan_expiry = v_order.prev_plan_expiry,
           plan_period_start = v_order.prev_period_start
     where id = v_order.company_id;
  end if;
  update payment_orders
     set status = 'failed', held_at = null, held_reason = null,
         checked_at = now(), checked_by = auth.uid(), check_result = 'not_received'
   where id = p_order;
  update companies set plan_pay_method = 'razorpay' where id = v_order.company_id;
  insert into billing_events (company_id, kind, detail)
    values (v_order.company_id, 'upi_payment_not_received', jsonb_build_object('order_id', p_order, 'amount', v_order.amount));
  return 'not_received';
end $$;
revoke all on function platform_check_upi_payment(uuid, boolean) from public, anon;
grant execute on function platform_check_upi_payment(uuid, boolean) to authenticated;
