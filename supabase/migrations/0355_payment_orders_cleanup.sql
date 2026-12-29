-- 0355: drop an unused alternate payment path and put plan checkout back on
-- Razorpay only, as before. Restores create_payment_order to returning
-- (order_id, amount). Order rows, subscriptions and uploaded files are kept;
-- only the extra columns go. Safe to run twice.

-- Functions that read the extra columns, so the columns can be dropped.
drop function if exists claim_upi_payment(uuid, uuid);
drop function if exists platform_check_upi_payment(uuid, boolean);
drop function if exists platform_upi_payment_file(uuid);
drop function if exists platform_upi_payments();
drop function if exists platform_plan_upi();
drop function if exists platform_set_plan_upi(boolean, text, text);
drop function if exists plan_pay_method_for(uuid, uuid);
drop function if exists is_plan_upi_owner();

-- create_payment_order back to the earlier shape (the return list changes, so
-- drop first, per CLAUDE.md).
drop function if exists create_payment_order(uuid);
create function create_payment_order(p_plan_id uuid)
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

-- The columns and index that path added.
drop index if exists payment_orders_upi_idx;
alter table payment_orders
  drop column if exists method,
  drop column if exists proof_file_id,
  drop column if exists claimed_at,
  drop column if exists checked_at,
  drop column if exists checked_by,
  drop column if exists check_result,
  drop column if exists prev_plan,
  drop column if exists prev_plan_expiry,
  drop column if exists prev_period_start;
alter table companies drop column if exists plan_pay_method;
alter table platform_secrets
  drop column if exists plan_upi_on,
  drop column if exists plan_upi_id,
  drop column if exists plan_upi_name,
  drop column if exists plan_upi_last;
