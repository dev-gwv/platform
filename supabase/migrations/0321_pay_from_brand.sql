-- 0321: a plan paid from a brand goes to the first studio (owner, 10 Dec check).
--
-- Brands (0276) ride on their first studio's plan: brands_follow_plan copies
-- the first studio's plan, expiry and plan year to every brand, never the other
-- way. An owner who pressed Pay while inside a brand made an order for the
-- brand alone; it would have run until the first studio's next change wrote
-- over it, and the first studio would not have had the plan at all. The order
-- (its price, audience and offer too) is now for the first studio, whichever
-- of its studios the owner pays from.
--
-- create_payment_order is copied from 0320 with that one change. Safe to run twice.

create or replace function create_payment_order(p_plan_id uuid)
returns table (order_id uuid, amount numeric)
language plpgsql
security definer
set search_path = public
as $$
declare
  -- 0321: a brand rides on its first studio's plan (0276), so the plan is
  -- bought for the first studio; brands_follow_plan then carries it to every brand.
  v_company uuid := brand_root(get_current_company_id());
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
