-- 0334: a WhatsApp message from a click-to-WhatsApp ad becomes a lead marked "WhatsApp ad", with the ad it came from. Claimed 21 Dec.
--
-- Owner, 21 Dec: "we are running WhatsApp campaigns ... people directly
-- message us ... I want the leads to be directly fetched into Studio
-- AutoPilot." Since 0203 a message to a studio's own connected number already
-- becomes a lead (or joins the lead with that number). Now, when Meta says
-- the chat was opened from an ad (the message's `referral`), the new lead's
-- source is 'whatsapp_ad' ("WhatsApp ad", green, in the studio's sources
-- list for everyone), the ad is kept on it (crm_leads.source_meta.ad: id,
-- headline, body, url, ctwa_clid, type) and the first timeline entry says
-- which ad. A number already known keeps its lead; its entry names the ad.
--
-- crm_whatsapp_inbound is 0203's body (the only one) with a seventh argument,
-- p_ad. The argument list changes, so the old one is dropped first.
-- Safe to run twice.

drop function if exists crm_whatsapp_inbound(text, text, text, text, text, timestamptz);
create or replace function crm_whatsapp_inbound(
  p_phone_number_id text, p_from text, p_name text, p_body text, p_wamid text, p_at timestamptz default now(),
  p_ad jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company uuid;
  v_norm    text := crm_normalize_phone(p_from);
  v_lead    crm_leads;
  v_created boolean := false;
  v_act     uuid;
  v_to      uuid;
  v_ad      jsonb := case when jsonb_typeof(p_ad) = 'object' then p_ad end;
  v_adline  text;
begin
  select company_id into v_company from company_whatsapp where phone_number_id = p_phone_number_id;
  if v_company is null or v_norm is null then
    return jsonb_build_object('matched', false);
  end if;
  if p_wamid is not null and exists (
    select 1 from crm_activities where company_id = v_company and provider = 'whatsapp' and external_id = p_wamid
  ) then
    return jsonb_build_object('matched', true, 'duplicate', true);
  end if;

  -- "From the ad: Book your wedding shoot" (its headline, else its link).
  if v_ad is not null then
    v_adline := 'From the ad: ' || coalesce(nullif(trim(v_ad ->> 'headline'), ''), nullif(trim(v_ad ->> 'url'), ''), 'a WhatsApp ad');
  end if;

  select * into v_lead from crm_leads
   where company_id = v_company and phone_norm = v_norm and merged_into is null
   order by (status not in ('converted', 'lost') and not is_archived) desc, created_at desc
   limit 1;
  if not found then
    insert into crm_leads (company_id, name, phone, source, source_meta)
    values (v_company, coalesce(nullif(trim(p_name), ''), '+' || v_norm), '+' || v_norm,
            case when v_ad is not null then 'whatsapp_ad' else 'whatsapp' end,
            case when v_ad is not null then jsonb_build_object('ad', v_ad) else '{}'::jsonb end)
    returning * into v_lead;
    v_created := true;
    if v_ad is not null then
      -- The studio's sources list has the word, so its filters and pickers do too.
      insert into custom_lookups (company_id, category, value, sort_order, is_active, color)
      values (v_company, 'lead_source', 'whatsapp_ad', 11, true, 'green')
      on conflict (company_id, category, value) do nothing;
    end if;
  end if;

  insert into crm_activities (company_id, lead_id, type, direction, subject, body, provider, external_id, started_at)
  values (v_company, v_lead.id, 'whatsapp', 'in',
          case when v_ad is not null then 'WhatsApp message from an ad' else 'WhatsApp message' end,
          left(concat_ws(E'\n', v_adline, nullif(coalesce(p_body, ''), '')), 4000),
          'whatsapp', p_wamid, coalesce(p_at, now()))
  returning id into v_act;

  v_to := crm_alert_recipient(v_company, v_lead.assigned_to);
  if v_to is not null then
    perform create_notification(
      v_company, v_to, 'crm_whatsapp_in',
      coalesce(v_lead.name, '+' || v_norm) || case
        when v_created and v_ad is not null then ' messaged you from your WhatsApp ad'
        when v_created then ' messaged you on WhatsApp'
        else ' replied on WhatsApp' end,
      left(coalesce(p_body, ''), 140),
      'wa-in:' || coalesce(p_wamid, v_act::text),
      'crm_lead', v_lead.id);
  end if;
  return jsonb_build_object('matched', true, 'lead_id', v_lead.id, 'created', v_created, 'from_ad', v_ad is not null);
end;
$$;
revoke all on function crm_whatsapp_inbound(text, text, text, text, text, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function crm_whatsapp_inbound(text, text, text, text, text, timestamptz, jsonb) to service_role;
