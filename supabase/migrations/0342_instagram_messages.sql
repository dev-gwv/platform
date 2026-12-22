-- 0342: a message on the studio's Instagram becomes a lead, and is answered from the lead. Claimed 22 Dec.
--
-- Owner, 22 Dec: "please build Instagram messages." Off for every studio
-- until Meta approves it: the platform switches 'instagram_dm' on per studio
-- (company_entitlements), and no plan carries it.
--
--   company_instagram    the studio's Instagram accounts found at sign-in and
--       the one it connected, with that page's own sealed token (server only)
--   crm_lead_instagram   which Instagram person is which lead, and when they
--       last wrote: Meta lets a business answer for 24 hours after that
--
-- crm_instagram_message() writes one message: from someone new it makes one
-- lead (source instagram_message, since 'instagram' already means an ad; their name or handle, the ad when it came from one,
-- no phone invented); from someone known it goes on their lead, following a
-- merge. An echo (the studio answered in the Instagram app) goes on as sent,
-- and never makes a lead. The same message id is written once.
-- crm_activities_after_insert and crm_activities_drop_waiting_on_reply are
-- copied from their latest bodies; only 'instagram' joins their lists.
-- Safe to run twice.

alter table company_entitlements drop constraint if exists company_entitlements_key_check;
alter table company_entitlements add constraint company_entitlements_key_check
  check (key in ('sequences_auto', 'whatsapp_api', 'white_label', 'instagram_dm'));
alter table crm_activities drop constraint if exists crm_activities_type_check;
alter table crm_activities add constraint crm_activities_type_check
  check (type in ('call', 'email', 'meeting', 'note', 'task', 'whatsapp', 'sms', 'instagram'));
alter table crm_activities drop constraint if exists crm_activities_provider_check;
alter table crm_activities add constraint crm_activities_provider_check
  check (provider in ('manual', 'twilio', 'gmail', 'o365', 'whatsapp', 'instagram'));

create table if not exists company_instagram (
  company_id   uuid not null references companies (id) on delete cascade,
  ig_user_id   text not null check (ig_user_id ~ '^[0-9]{5,30}$'),
  username     text,
  page_id      text not null check (page_id ~ '^[0-9]{5,30}$'),
  page_name    text,
  token_enc    text not null,
  is_connected boolean not null default false,
  last_error   text,
  found_by     uuid,
  found_at     timestamptz not null default now(),
  connected_at timestamptz,
  primary key (company_id, ig_user_id)
);
-- One account sends to one studio, and a studio has one account connected.
create unique index if not exists company_instagram_account_uq on company_instagram (ig_user_id) where is_connected;
create unique index if not exists company_instagram_one_uq on company_instagram (company_id) where is_connected;
create index if not exists company_instagram_page_idx on company_instagram (page_id);
-- Holds sealed tokens: no policy and no grant, only the service reads it.
alter table company_instagram enable row level security;
revoke all on company_instagram from public, anon, authenticated;

create table if not exists crm_lead_instagram (
  company_id uuid not null references companies (id) on delete cascade,
  igsid      text not null,
  lead_id    uuid not null references crm_leads (id) on delete cascade,
  ig_user_id text not null,
  username   text,
  last_in_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (company_id, igsid)
);
create index if not exists crm_lead_instagram_lead_idx on crm_lead_instagram (lead_id);
alter table crm_lead_instagram enable row level security;
revoke all on crm_lead_instagram from public, anon, authenticated;

-- Whether the server must ask Instagram who this is: a connected, switched-on
-- account, and a person not seen before.
create or replace function crm_instagram_account(p_ig_user_id text, p_igsid text)
returns table (company_id uuid, token_enc text, known boolean)
language sql
stable
security definer
set search_path = public
as $$
  select a.company_id, a.token_enc,
         exists (select 1 from crm_lead_instagram l where l.company_id = a.company_id and l.igsid = p_igsid)
    from company_instagram a
   where a.ig_user_id = p_ig_user_id and a.is_connected and company_can(a.company_id, 'instagram_dm')
$$;
revoke all on function crm_instagram_account(text, text) from public, anon, authenticated;
grant execute on function crm_instagram_account(text, text) to service_role;

create or replace function crm_instagram_message(
  p_ig_user_id text, p_igsid text, p_mid text, p_body text, p_at timestamptz,
  p_out boolean default false, p_name text default null, p_username text default null, p_ad jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company uuid;
  v_lead    crm_leads;
  v_id      uuid;
  v_next    uuid;
  v_created boolean := false;
  v_at      timestamptz := least(coalesce(p_at, now()), now());
  v_ad      jsonb := case when jsonb_typeof(p_ad) = 'object' then p_ad end;
  v_adline  text;
  v_handle  text := nullif(btrim(coalesce(p_username, '')), '');
  v_name    text;
  v_to      uuid;
begin
  select a.company_id into v_company from company_instagram a
   where a.ig_user_id = p_ig_user_id and a.is_connected and company_can(a.company_id, 'instagram_dm');
  if v_company is null or coalesce(p_igsid, '') = '' or coalesce(p_mid, '') = '' then
    return jsonb_build_object('matched', false);
  end if;
  -- One person's messages one at a time: two at once must not make two leads.
  perform pg_advisory_xact_lock(hashtextextended('ig:' || v_company || ':' || p_igsid, 0));
  if exists (select 1 from crm_activities where company_id = v_company and provider = 'instagram' and external_id = p_mid) then
    return jsonb_build_object('matched', true, 'duplicate', true);
  end if;

  select lead_id into v_id from crm_lead_instagram where company_id = v_company and igsid = p_igsid;
  -- Joined into another lead since: the conversation follows it.
  for i in 1..5 loop
    exit when v_id is null;
    select merged_into into v_next from crm_leads where id = v_id;
    exit when v_next is null;
    v_id := v_next;
  end loop;
  if v_id is not null then
    select * into v_lead from crm_leads where id = v_id and company_id = v_company;
  end if;

  if v_lead.id is null then
    if p_out then
      return jsonb_build_object('matched', false);
    end if;
    v_name := left(coalesce(nullif(btrim(coalesce(p_name, '')), ''), '@' || v_handle, 'Someone on Instagram'), 120);
    insert into crm_leads (company_id, name, source, source_meta)
    values (v_company, v_name, 'instagram_message',
            jsonb_strip_nulls(jsonb_build_object('instagram', v_handle, 'ad', v_ad)))
    returning * into v_lead;
    v_created := true;
    insert into custom_lookups (company_id, category, value, sort_order, is_active, color)
    values (v_company, 'lead_source', 'instagram_message', 12, true, 'rose')
    on conflict (company_id, category, value) do nothing;
  end if;

  insert into crm_lead_instagram (company_id, igsid, lead_id, ig_user_id, username, last_in_at)
  values (v_company, p_igsid, v_lead.id, p_ig_user_id, v_handle, case when p_out then null else v_at end)
  on conflict (company_id, igsid) do update
    set lead_id = excluded.lead_id, ig_user_id = excluded.ig_user_id,
        username = coalesce(excluded.username, crm_lead_instagram.username),
        last_in_at = greatest(crm_lead_instagram.last_in_at, excluded.last_in_at);

  if v_ad is not null then
    v_adline := 'From the ad: ' || coalesce(nullif(btrim(v_ad ->> 'title'), ''), 'an Instagram ad');
  end if;
  insert into crm_activities (company_id, lead_id, type, direction, subject, body, provider, external_id, started_at)
  values (v_company, v_lead.id, 'instagram', case when p_out then 'out' else 'in' end,
          case when p_out then 'Answered in Instagram' when v_ad is not null then 'Instagram message from an ad' else 'Instagram message' end,
          left(concat_ws(E'\n', v_adline, nullif(coalesce(p_body, ''), '')), 4000),
          'instagram', p_mid, v_at);

  if not p_out then
    v_to := crm_alert_recipient(v_company, v_lead.assigned_to);
    if v_to is not null then
      perform create_notification(
        v_company, v_to, 'crm_instagram_in',
        coalesce(v_lead.name, 'Someone') || case when v_created then ' messaged you on Instagram' else ' replied on Instagram' end,
        left(coalesce(p_body, ''), 140), 'ig-in:' || p_mid, 'crm_lead', v_lead.id);
    end if;
  end if;
  return jsonb_build_object('matched', true, 'lead_id', v_lead.id, 'created', v_created);
end;
$$;
revoke all on function crm_instagram_message(text, text, text, text, timestamptz, boolean, text, text, jsonb) from public, anon, authenticated;
grant execute on function crm_instagram_message(text, text, text, text, timestamptz, boolean, text, text, jsonb) to service_role;

-- The Instagram side of a lead, for whoever can see that lead (RLS decides).
create or replace function crm_lead_instagram_state(p_lead uuid)
returns table (username text, last_in_at timestamptz, can_reply boolean)
language sql
stable
security definer
set search_path = public
as $$
  select l.username, l.last_in_at,
         coalesce(l.last_in_at > now() - interval '24 hours', false)
           and exists (select 1 from company_instagram a where a.company_id = l.company_id and a.ig_user_id = l.ig_user_id and a.is_connected)
           and company_can(l.company_id, 'instagram_dm')
    from crm_lead_instagram l
   where l.lead_id = p_lead and l.company_id = get_current_company_id()
   order by l.last_in_at desc nulls last limit 1
$$;
revoke all on function crm_lead_instagram_state(uuid) from public, anon;
grant execute on function crm_lead_instagram_state(uuid) to authenticated, service_role;

CREATE OR REPLACE FUNCTION crm_activities_after_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_stopped text;
begin
  if new.lead_id is null then return null; end if;

  if new.type in ('call', 'email', 'meeting', 'whatsapp', 'sms', 'instagram') then
    if new.direction in ('in', 'out') then
      update crm_leads set last_contacted_at = coalesce(last_contacted_at, coalesce(new.started_at, new.created_at))
       where id = new.lead_id;
    end if;
    if new.direction = 'in' then
      update crm_lead_cadences lc
         set stopped_at = now(), stopped_reason = 'replied'
        from crm_cadences c
       where c.id = lc.cadence_id and c.stop_on_reply
         and lc.lead_id = new.lead_id and lc.stopped_at is null and lc.completed_at is null
      returning c.name into v_stopped;
      if v_stopped is not null then
        insert into crm_lead_events (company_id, lead_id, from_status, to_status, actor_id, note)
        values (new.company_id, new.lead_id, null, null, null, 'replied via ' || new.type || ' · cadence stopped: ' || v_stopped);
      end if;
      update crm_workflow_enrollments e
         set status = 'exited', exit_reason = 'replied', next_at = null
        from crm_workflows w
       where w.id = e.workflow_id and e.lead_id = new.lead_id and e.status = 'active' and w.exit_on_reply;
    end if;
  end if;
  if pg_trigger_depth() <= 1 then
    perform crm_enroll_workflows(new.lead_id, 'activity_logged', new.type);
    perform crm_score_lead(new.lead_id);
  end if;
  return null;
end;
$function$

;
CREATE OR REPLACE FUNCTION crm_activities_drop_waiting_on_reply()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.lead_id is null or new.direction <> 'in' or new.type not in ('whatsapp', 'email', 'sms', 'call', 'instagram') then
    return null;
  end if;
  update crm_sequence_sends s
     set status = 'skipped', error = 'They replied'
    from crm_cadences c
   where s.lead_id = new.lead_id and c.id = s.cadence_id and c.stop_on_reply
     and s.status in ('manual', 'queued');
  return null;
end;
$function$

;
