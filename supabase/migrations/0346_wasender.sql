-- 0346: a studio can send WhatsApp through its own WasenderAPI account, beside Meta's Cloud API. Claimed 24 Dec.
--
-- Owner, 24 Dec: "i want whatsapp api integration of wasender api today. So
-- that people can use their api and can send message."
--
-- WasenderAPI links an ordinary WhatsApp (like WhatsApp Web) and gives it an
-- API key. The studio pastes that key in Settings -> WhatsApp; it is sealed
-- like Meta's token. company_whatsapp stays one row per studio, with:
--
--   provider       'meta' (0203) or 'wasender'
--   phone_number_id for Wasender, the linked number's own digits (there is no
--                  Meta id), so one number still belongs to one studio
--   app_secret_enc for Wasender, its webhook secret
--   new_leads      a message from a number nobody knows becomes a new lead.
--                  On for Meta as before; off for Wasender, because the
--                  linked phone may also carry the owner's own chats
--   next_send_at   Wasender only: nothing sent by itself goes before this, so
--                  crew messages and follow-ups together keep one pause
--                  (crew_gap_min_s .. crew_gap_max_s) and never burst
--   checked_at     when a broken Wasender link was last looked at again
--   crew_text      the crew message the studio last sent, offered next time
--
-- Wasender takes plain text at any time, so there are no templates and no 24
-- hour window for it. Safe to run twice.

alter table company_whatsapp
  add column if not exists provider text not null default 'meta',
  add column if not exists new_leads boolean not null default true,
  add column if not exists next_send_at timestamptz,
  add column if not exists checked_at timestamptz,
  add column if not exists crew_text text;
alter table company_whatsapp alter column waba_id drop not null;
do $$ begin
  alter table company_whatsapp add constraint company_whatsapp_provider_ok
    check (provider = 'wasender' or (provider = 'meta' and waba_id is not null));
exception when duplicate_object then null; end $$;

-- A crew message is an approved template (Meta) or its own words (Wasender).
alter table crew_whatsapp_messages add column if not exists body text;
alter table crew_whatsapp_messages alter column template_name drop not null;
alter table crew_whatsapp_messages alter column template_lang drop not null;
do $$ begin
  alter table crew_whatsapp_messages add constraint crew_whatsapp_messages_words_ok
    check (body is not null or (template_name is not null and template_lang is not null));
exception when duplicate_object then null; end $$;

-- 0203's, saying which service and whether unknown numbers become leads.
drop function if exists company_whatsapp_status();
create function company_whatsapp_status()
returns table (
  connected boolean, phone_number_id text, waba_id text, display_phone text, verified_name text,
  via text, status text, last_error text, connected_at timestamptz, templates_synced_at timestamptz,
  webhook_key text, verify_token text, has_app_secret boolean, provider text, new_leads boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select true, w.phone_number_id, w.waba_id, w.display_phone, w.verified_name,
         w.via, w.status, w.last_error, w.connected_at, w.templates_synced_at,
         w.webhook_key, w.verify_token, w.app_secret_enc is not null, w.provider, w.new_leads
    from company_whatsapp w
   where w.company_id = get_current_company_id()
$$;
revoke all on function company_whatsapp_status() from public, anon;
grant execute on function company_whatsapp_status() to authenticated;

-- 0203's: Wasender has no 24-hour window and no templates.
create or replace function crm_whatsapp_can_send(p_company uuid, p_lead uuid, p_has_template boolean)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select crm_whatsapp_connected(p_company)
     and (p_has_template
          or exists (select 1 from company_whatsapp w where w.company_id = p_company and w.provider = 'wasender')
          or exists (
           select 1 from crm_activities a
            where a.lead_id = p_lead and a.type = 'whatsapp' and a.direction = 'in'
              and coalesce(a.started_at, a.created_at) > now() - interval '24 hours'))
$$;
revoke all on function crm_whatsapp_can_send(uuid, uuid, boolean) from public, anon;
grant execute on function crm_whatsapp_can_send(uuid, uuid, boolean) to authenticated, service_role;

-- 0334's, with one more question before it makes a lead: does this studio
-- want unknown numbers as leads (new_leads)? If not, the message is left
-- alone -- nothing of it is kept.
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
  v_new     boolean;
  v_norm    text := crm_normalize_phone(p_from);
  v_lead    crm_leads;
  v_created boolean := false;
  v_act     uuid;
  v_to      uuid;
  v_ad      jsonb := case when jsonb_typeof(p_ad) = 'object' then p_ad end;
  v_adline  text;
begin
  select company_id, new_leads into v_company, v_new from company_whatsapp where phone_number_id = p_phone_number_id;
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
    if not v_new then
      return jsonb_build_object('matched', false, 'unknown_number', true);
    end if;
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

-- 0202's hourly claim, leaving a connected Wasender studio's WhatsApp rows
-- to the paced claim below. One whose link broke is still claimed here: the
-- sender then puts its message in Send now.
create or replace function crm_sequence_sends_claim(p_limit int default 50)
returns setof crm_sequence_sends
language sql
security definer
set search_path = public
as $$
  update crm_sequence_sends s
     set status = 'sending', attempts = s.attempts + 1
   where s.id in (
     select q.id from crm_sequence_sends q
      where q.status = 'queued' and q.due_at <= now()
        and not (q.channel = 'whatsapp' and exists (
              select 1 from company_whatsapp w
               where w.company_id = q.company_id and w.provider = 'wasender' and w.status = 'connected'))
      order by q.due_at
      limit greatest(1, least(p_limit, 200))
      for update of q skip locked)
  returning s.*
$$;
revoke all on function crm_sequence_sends_claim(int) from public, anon, authenticated;
grant execute on function crm_sequence_sends_claim(int) to service_role;

-- One follow-up per Wasender studio whose pause is over, and the pause
-- starts again. Called every few seconds.
create or replace function crm_sequence_sends_claim_paced(p_limit int default 20)
returns setof crm_sequence_sends
language plpgsql
security definer
set search_path = public
as $$
declare
  v_w   record;
  v_row crm_sequence_sends;
begin
  for v_w in
    select w.company_id, w.crew_gap_min_s as lo, w.crew_gap_max_s as hi
      from company_whatsapp w
     where w.provider = 'wasender' and w.status = 'connected'
       and coalesce(w.next_send_at, '-infinity'::timestamptz) <= now()
       and exists (select 1 from crm_sequence_sends q
                    where q.company_id = w.company_id and q.channel = 'whatsapp' and q.status = 'queued' and q.due_at <= now())
     limit greatest(1, least(p_limit, 100))
       for update of w skip locked
  loop
    update crm_sequence_sends s
       set status = 'sending', attempts = s.attempts + 1
     where s.id = (select q.id from crm_sequence_sends q
                    where q.company_id = v_w.company_id and q.channel = 'whatsapp' and q.status = 'queued' and q.due_at <= now()
                    order by q.due_at limit 1 for update skip locked)
    returning s.* into v_row;
    if v_row.id is null then continue; end if;
    update company_whatsapp
       set next_send_at = now() + make_interval(secs => v_w.lo + floor(random() * (v_w.hi - v_w.lo + 1)))
     where company_id = v_w.company_id;
    return next v_row;
  end loop;
end;
$$;
revoke all on function crm_sequence_sends_claim_paced(int) from public, anon, authenticated;
grant execute on function crm_sequence_sends_claim_paced(int) to service_role;

-- 0339's, taking a Wasender message by its words (row "body"), no template.
create or replace function crew_whatsapp_queue(
  p_project_id    uuid,
  p_template_name text,
  p_template_lang text,
  p_rows          jsonb
)
returns table (queued int, first_at timestamptz, last_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company  uuid := get_current_company_id();
  v_provider text;
  v_min      int;
  v_max      int;
  v_at       timestamptz;
  v_busy     boolean;
  v_first    timestamptz;
  v_n        int := 0;
  r          jsonb;
begin
  if v_company is null or not is_current_user_active() or not is_current_admin_or_manager() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_project_id is not null and not exists (select 1 from projects where id = p_project_id and company_id = v_company) then
    raise exception 'That project was not found.' using errcode = 'P0002';
  end if;
  select crew_gap_min_s, crew_gap_max_s, provider into v_min, v_max, v_provider
    from company_whatsapp where company_id = v_company and status = 'connected'
     for update;
  if v_min is null then
    raise exception 'Connect your WhatsApp number first.' using errcode = '22023';
  end if;
  if v_provider = 'meta' and not exists (select 1 from company_whatsapp_templates
                  where company_id = v_company and name = p_template_name and language = p_template_lang
                    and upper(status) = 'APPROVED') then
    raise exception 'That template is not approved on your WhatsApp account.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'Pick who to message.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_rows) > 300 then
    raise exception 'At most 300 people at a time.' using errcode = '22023';
  end if;
  if v_provider = 'wasender' and exists (
       select 1 from jsonb_array_elements(p_rows) x where nullif(trim(x ->> 'body'), '') is null) then
    raise exception 'Write the message first.' using errcode = '22023';
  end if;

  -- Behind whatever this studio already has waiting, never alongside it.
  select max(send_after) into v_at
    from crew_whatsapp_messages where company_id = v_company and status in ('queued', 'sending');
  v_busy := v_at is not null;
  v_at := greatest(now(), coalesce(v_at, now()));

  for r in select * from jsonb_array_elements(p_rows) loop
    if v_n > 0 or v_busy then
      v_at := v_at + make_interval(secs => v_min + floor(random() * (v_max - v_min + 1)));
    end if;
    insert into crew_whatsapp_messages
      (company_id, project_id, shoot_id, user_id, person_name, to_phone, template_name, template_lang, params, body, send_after, created_by)
    values
      (v_company, p_project_id,
       (select id from shoots where id = nullif(r ->> 'shoot_id', '')::uuid and company_id = v_company),
       (select user_id from users where user_id = nullif(r ->> 'user_id', '')::uuid and company_id = v_company),
       left(r ->> 'person_name', 120), r ->> 'to_phone',
       case when v_provider = 'meta' then p_template_name end, case when v_provider = 'meta' then p_template_lang end,
       coalesce(array(select left(x, 1000) from jsonb_array_elements_text(coalesce(r -> 'params', '[]'::jsonb)) x), '{}'),
       case when v_provider = 'wasender' then left(r ->> 'body', 4000) end,
       v_at, auth.uid());
    v_first := coalesce(v_first, v_at);
    v_n := v_n + 1;
  end loop;
  return query select v_n, v_first, v_at;
end;
$$;
revoke all on function crew_whatsapp_queue(uuid, text, text, jsonb) from public, anon;
grant execute on function crew_whatsapp_queue(uuid, text, text, jsonb) to authenticated;

-- 0339's: a Wasender studio's crew message also waits for the studio's pause
-- (a follow-up may have just gone), and starts it again.
create or replace function crew_whatsapp_claim(p_limit int default 20)
returns setof crew_whatsapp_messages
language sql
security definer
set search_path = public
as $$
  with due as (
    select distinct on (m.company_id) m.id
      from crew_whatsapp_messages m
     where m.status = 'queued' and m.send_after <= now()
       and not exists (select 1 from crew_whatsapp_messages s
                        where s.company_id = m.company_id and s.status = 'sending'
                          and s.send_after > now() - interval '10 minutes')
       and not exists (select 1 from company_whatsapp w
                        where w.company_id = m.company_id and w.provider = 'wasender' and w.next_send_at > now())
     order by m.company_id, m.send_after
  ), picked as (
    select m.id, m.company_id from crew_whatsapp_messages m join due on due.id = m.id
     limit greatest(1, least(p_limit, 100))
       for update of m skip locked
  ), paced as (
    update company_whatsapp w
       set next_send_at = now() + make_interval(secs => w.crew_gap_min_s + floor(random() * (w.crew_gap_max_s - w.crew_gap_min_s + 1)))
      from picked
     where w.company_id = picked.company_id and w.provider = 'wasender'
  )
  update crew_whatsapp_messages m
     set status = 'sending', attempts = m.attempts + 1
    from picked
   where m.id = picked.id
  returning m.*
$$;
revoke all on function crew_whatsapp_claim(int) from public, anon, authenticated;
grant execute on function crew_whatsapp_claim(int) to service_role;
