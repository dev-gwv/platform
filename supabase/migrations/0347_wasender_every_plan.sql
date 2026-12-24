-- 0347: a WasenderAPI number on every plan, for the time being (owner, 24 Dec:
-- "make Wasender available on all plans for the time being"). Any studio whose
-- trial, plan or grace is running may connect and send through Wasender.
-- Meta's official number stays with the whatsapp_api switch (Studio Max).
--
-- To put it back on Studio Max: a later migration makes company_can_wasender()
-- answer company_can(p_company, 'whatsapp_api') alone. Nothing else decides it.

create or replace function company_can_wasender(p_company uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select company_can(p_company, 'whatsapp_api') or is_company_plan_active(p_company)
$$;
revoke all on function company_can_wasender(uuid) from public, anon;
grant execute on function company_can_wasender(uuid) to authenticated, service_role;

-- Copied from 0203; the plan is now asked by how the studio is connected.
create or replace function crm_whatsapp_connected(p_company uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from company_whatsapp w
     where w.company_id = p_company and w.status = 'connected'
       and case when w.provider = 'wasender' then company_can_wasender(p_company) else company_can(p_company, 'whatsapp_api') end)
$$;
revoke all on function crm_whatsapp_connected(uuid) from public, anon;
grant execute on function crm_whatsapp_connected(uuid) to authenticated, service_role;
