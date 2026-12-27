-- 0351: the way a plan is paid, once the second way is switched on (owner, 28 Dec).
--
-- 0350 gave studios a turn each. Now, while the switch is on, every plan --
-- regular and Diamond -- is paid the second way, with two exceptions that
-- stay on Razorpay: a buyer who is a platform admin, and a studio sent back
-- to Razorpay by "Not received" (companies.plan_pay_method = 'razorpay').
-- Off, or with no ID saved, everything is Razorpay as before.
--
-- Copied from 0350 (the only definition); same arguments. Safe to run twice.
create or replace function plan_pay_method_for(p_company uuid, p_plan uuid) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_s    platform_secrets;
  v_mine text;
begin
  select * into v_s from platform_secrets limit 1;
  if not coalesce(v_s.plan_upi_on, false) or v_s.plan_upi_id is null then
    return 'razorpay';
  end if;
  if is_platform_admin() then
    return 'razorpay';
  end if;
  select plan_pay_method into v_mine from companies where id = p_company;
  if v_mine = 'razorpay' then
    return 'razorpay';
  end if;
  return 'upi_qr';
end $$;
revoke all on function plan_pay_method_for(uuid, uuid) from public, anon, authenticated;
grant execute on function plan_pay_method_for(uuid, uuid) to service_role;

-- Nobody was given a turn under 0350's rule that should outlive it.
update companies set plan_pay_method = null where plan_pay_method = 'upi_qr';
