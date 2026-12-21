-- 0339: a message to the booked crew goes from the studio's own WhatsApp number, one at a time, a few seconds apart. Claimed 21 Dec.
--
-- Owner, 21 Dec: "they can integrate the WhatsApp API directly ... 'Send
-- WhatsApp message' or 'Send bulk message' ... pause timing ... default 15,
-- 20 seconds ... so that the number does not get banned ... decentralized."
-- Each studio sends from its own number (company_whatsapp, 0203), with one of
-- its own approved templates (company_whatsapp_templates), filled in per
-- person (their name, the function, the date, the time, the venue).
--
--   company_whatsapp.crew_gap_min_s / crew_gap_max_s   the pause, 15-20 s by
--       default, which the studio can change (5 s to 10 min)
--   crew_whatsapp_messages   one row per person per send: who, the number,
--       the template and its filled words, when it may go (send_after), and
--       what happened (queued, sending, sent, failed, cancelled)
--
-- crew_whatsapp_queue() lines the people up behind whatever this studio
-- already has waiting: each one a random pause (between the studio's two
-- numbers) after the one before. crew_whatsapp_claim() hands the sender at
-- most one message per studio at a time, and only once its moment has come,
-- so two sends never go out together. Safe to run twice.

alter table company_whatsapp
  add column if not exists crew_gap_min_s int not null default 15,
  add column if not exists crew_gap_max_s int not null default 20;
do $$ begin
  alter table company_whatsapp add constraint company_whatsapp_crew_gap_ok
    check (crew_gap_min_s between 5 and 600 and crew_gap_max_s between crew_gap_min_s and 600);
exception when duplicate_object then null; end $$;

create table if not exists crew_whatsapp_messages (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references companies (id) on delete cascade,
  project_id    uuid references projects (id) on delete cascade,
  shoot_id      uuid references shoots (id) on delete set null,
  user_id       uuid references users (user_id) on delete set null,
  person_name   text,
  to_phone      text not null check (to_phone ~ '^[0-9]{8,15}$'),
  template_name text not null,
  template_lang text not null,
  params        text[] not null default '{}',
  send_after    timestamptz not null,
  status        text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'cancelled')),
  error         text,
  wa_message_id text,
  attempts      int not null default 0,
  created_by    uuid,
  created_at    timestamptz not null default now(),
  sent_at       timestamptz
);
create index if not exists crew_wa_due_idx on crew_whatsapp_messages (company_id, send_after) where status = 'queued';
create index if not exists crew_wa_project_idx on crew_whatsapp_messages (project_id, created_at desc);

alter table crew_whatsapp_messages enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where policyname = 'crew_whatsapp_messages_select') then
    create policy crew_whatsapp_messages_select on crew_whatsapp_messages for select to authenticated
      using (company_id = get_current_company_id());
  end if;
end $$;
grant select on crew_whatsapp_messages to authenticated;

-- p_rows: [{"user_id", "person_name", "to_phone", "shoot_id", "params": [..]}]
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
  v_company uuid := get_current_company_id();
  v_min     int;
  v_max     int;
  v_at      timestamptz;
  v_busy    boolean;
  v_first   timestamptz;
  v_n       int := 0;
  r         jsonb;
begin
  if v_company is null or not is_current_user_active() or not is_current_admin_or_manager() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_project_id is not null and not exists (select 1 from projects where id = p_project_id and company_id = v_company) then
    raise exception 'That project was not found.' using errcode = 'P0002';
  end if;
  select crew_gap_min_s, crew_gap_max_s into v_min, v_max
    from company_whatsapp where company_id = v_company and status = 'connected'
     for update;
  if v_min is null then
    raise exception 'Connect your WhatsApp number first.' using errcode = '22023';
  end if;
  if not exists (select 1 from company_whatsapp_templates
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
      (company_id, project_id, shoot_id, user_id, person_name, to_phone, template_name, template_lang, params, send_after, created_by)
    values
      (v_company, p_project_id,
       (select id from shoots where id = nullif(r ->> 'shoot_id', '')::uuid and company_id = v_company),
       (select user_id from users where user_id = nullif(r ->> 'user_id', '')::uuid and company_id = v_company),
       left(r ->> 'person_name', 120), r ->> 'to_phone', p_template_name, p_template_lang,
       coalesce(array(select left(x, 1000) from jsonb_array_elements_text(coalesce(r -> 'params', '[]'::jsonb)) x), '{}'),
       v_at, auth.uid());
    v_first := coalesce(v_first, v_at);
    v_n := v_n + 1;
  end loop;
  return query select v_n, v_first, v_at;
end;
$$;
revoke all on function crew_whatsapp_queue(uuid, text, text, jsonb) from public, anon;
grant execute on function crew_whatsapp_queue(uuid, text, text, jsonb) to authenticated;

-- The sender's turn: per studio, the earliest message whose moment has come,
-- only while nothing of that studio's is mid-send. Marked 'sending' here.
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
     order by m.company_id, m.send_after
  ), picked as (
    select m.id from crew_whatsapp_messages m join due on due.id = m.id
     limit greatest(1, least(p_limit, 100))
       for update of m skip locked
  )
  update crew_whatsapp_messages m
     set status = 'sending', attempts = m.attempts + 1
    from picked
   where m.id = picked.id
  returning m.*
$$;
revoke all on function crew_whatsapp_claim(int) from public, anon, authenticated;
grant execute on function crew_whatsapp_claim(int) to service_role;

-- Stop what has not gone yet (a wrong template, a wrong day).
create or replace function crew_whatsapp_cancel(p_project_id uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n int;
begin
  if get_current_company_id() is null or not is_current_admin_or_manager() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update crew_whatsapp_messages set status = 'cancelled', error = 'Stopped before it went'
   where company_id = get_current_company_id() and project_id = p_project_id and status = 'queued';
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function crew_whatsapp_cancel(uuid) from public, anon;
grant execute on function crew_whatsapp_cancel(uuid) to authenticated;
