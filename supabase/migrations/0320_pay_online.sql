-- 0320: plan payments in the app, by Razorpay (owner, 8 Dec).
--
-- "I want to connect the Razorpay API for taking the plan payments on the app
-- itself." Checkout, the signature check, the webhook and activation were
-- built in 0016 and kept unused while buying was a WhatsApp conversation
-- (0256). This adds:
--   * plan_pay_online on platform_settings: the owner's switch. The plan
--     cards say "Pay" only while it is on and the server has the Razorpay
--     keys; otherwise they stay "Talk to us on WhatsApp".
--   * The studio's personal offer (0268) at checkout: create_payment_order
--     takes its percent off the plan price (before GST), as the cards show,
--     and the order remembers which offer it used. A paid order marks the
--     offer used, so it is never taken twice.
-- create_payment_order is copied from 0242 with the offer added. Safe to run twice.

alter table platform_settings add column if not exists plan_pay_online boolean not null default false;

alter table payment_orders add column if not exists offer_id uuid references studio_offers (id) on delete set null;
alter table payment_orders add column if not exists offer_percent int;

-- Whether the plan cards take payment in the app. Anyone may read it: it is a switch, not a secret.
create or replace function plan_pay_online() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select plan_pay_online from platform_settings limit 1), false)
$$;
revoke all on function plan_pay_online() from public;
grant execute on function plan_pay_online() to anon, authenticated, service_role;

create or replace function platform_set_plan_pay_online(p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then
    raise exception 'platform access only' using errcode = '42501';
  end if;
  update platform_settings set plan_pay_online = p_on;
end $$;
revoke all on function platform_set_plan_pay_online(boolean) from public, anon;
grant execute on function platform_set_plan_pay_online(boolean) to authenticated;

-- The price with the offer: the percent off the plan price to the rupee, as
-- the cards round it (offerPrice), then any credit off, then GST.
create or replace function offer_amount(p_price numeric, p_credit numeric, p_percent int) returns numeric
language sql immutable as $$
  select round(greatest(0, round(p_price * (100 - p_percent) / 100.0) - coalesce(p_credit, 0)) * 1.18, 2)
$$;

create or replace function create_payment_order(p_plan_id uuid)
returns table (order_id uuid, amount numeric)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company uuid := get_current_company_id();
  v_ok      boolean;
  v_q       record;
  v_name    text;
  v_tier    text;
  v_aud     text;
  v_id      uuid;
  v_offer   record;
  v_amount  numeric;
begin
  if not is_current_owner() then
    raise exception 'only the owner can start a subscription' using errcode = '42501';
  end if;
  select true, p.name, p.tier, p.audience into v_ok, v_name, v_tier, v_aud
    from plans p
    join companies c on c.id = v_company
   where p.id = p_plan_id and p.is_active and p.audience = c.member_tier;
  if v_ok is null then
    raise exception 'unknown plan' using errcode = '42501';
  end if;
  select * into v_q from plan_quote(v_company, p_plan_id);
  if v_q.kind = 'later' then
    raise exception 'Your % plan runs until %. You can move to % then.',
      v_q.current_name, to_char(v_q.blocked_until at time zone 'Asia/Kolkata', 'FMDD Mon YYYY'), v_name
      using errcode = '22023';
  end if;

  -- 0320: a live personal offer on this plan (the regular price, or Diamond when it says so).
  select o.id, o.percent into v_offer
    from studio_offers o
   where o.company_id = v_company
     and o.cancelled_at is null and o.used_at is null and o.ends_at > now()
     and not studio_has_bought(v_company)
     and v_tier = any (o.tiers)
     and (v_aud <> 'diamond' or o.for_diamond)
   order by o.created_at desc
   limit 1;
  v_amount := case when v_offer.id is null then v_q.amount
                   else offer_amount(v_q.price, v_q.credit, v_offer.percent) end;

  insert into payment_orders (company_id, plan_id, amount, created_by, kind, credit, offer_id, offer_percent)
    values (v_company, p_plan_id, v_amount, auth.uid(), v_q.kind, v_q.credit, v_offer.id, v_offer.percent)
    returning id into v_id;
  return query select v_id, v_amount;
end;
$$;
revoke all on function create_payment_order(uuid) from public, anon;
grant execute on function create_payment_order(uuid) to authenticated;

-- A paid order uses its offer, whichever way it was paid (checkout or webhook).
create or replace function payment_orders_offer_used() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'paid' and old.status is distinct from 'paid' and new.offer_id is not null then
    update studio_offers set used_at = coalesce(used_at, now()),
                             used_plan = coalesce(used_plan, (select key from plans where id = new.plan_id))
     where id = new.offer_id;
  end if;
  return new;
end $$;

drop trigger if exists payment_orders_offer_used on payment_orders;
create trigger payment_orders_offer_used after update of status on payment_orders
  for each row execute function payment_orders_offer_used();
