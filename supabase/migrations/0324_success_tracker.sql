-- 0324: IPC Success Tracker, part 1 -- programs, missions, members signed in by phone,
-- live attendance from Zoom, points. Claimed 15 Dec.
--
-- A studio (IPC first) runs paid cohorts: a program ("Wedding Photography
-- Mastery") has batches ("Batch 7"), each with N missions (weekly live Zoom
-- sessions, 12 by default). Students sign in with only their registered mobile
-- number (owner's choice, docs/decisions/success-tracker.md) and see their own
-- progress; owners and admins manage everything from /ai/success.
--
--   st_programs    a course, with the title its student app shows
--   st_batches     one cohort: start, mission count, points rules (settings),
--                  the paid-list Google Sheet and its column map
--   st_missions    a live session: number, title, time, Zoom meeting id, links
--   st_members     a student in one batch, found by the last ten digits of
--                  their phone (unique per batch)
--   st_attendance  who came to a mission, as Zoom saw them; a row nobody could
--                  match keeps member_id null until an admin links it
--   st_sessions    a student's sign-in: only the sha-256 of a random token
--
-- Points and success % are worked out in @ipc/domain (success.ts) from these
-- rows; nothing here stores a score. Assignments (part 2) get their own table.
--
-- RLS: every table is the studio's own (company_id = get_current_company_id()).
-- Who may open the admin screens is the API's success_tracker module. Students
-- never touch these tables: the API reads for them as service_role, after
-- st_session_member() has named the one member a token belongs to.
--
-- Safe to run twice: create table / index if not exists, policies guarded,
-- create or replace with the same argument lists.

-- ── Tables ─────────────────────────────────────────────────────────────
create table if not exists st_programs (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references companies (id) on delete cascade,
  name        text not null check (char_length(trim(name)) between 1 and 120),
  -- What the student app calls itself ("IPC Success Tracker").
  app_title   text not null default 'Success Tracker' check (char_length(trim(app_title)) between 1 and 60),
  created_at  timestamptz not null default now()
);
create index if not exists st_programs_company_idx on st_programs (company_id);

create table if not exists st_batches (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references companies (id) on delete cascade,
  program_id       uuid not null references st_programs (id) on delete cascade,
  name             text not null check (char_length(trim(name)) between 1 and 120),
  starts_on        date,
  mission_count    int  not null default 12 check (mission_count between 1 and 60),
  -- Points and rules; missing keys fall back to the defaults in @ipc/domain.
  settings         jsonb not null default '{}'::jsonb,
  status           text not null default 'active' check (status in ('draft', 'active', 'finished', 'archived')),
  -- The paid list: a Google Sheet shared "anyone with the link can view",
  -- read as CSV, and which column is name / phone / email / paid.
  paid_sheet_url   text check (paid_sheet_url is null or char_length(paid_sheet_url) <= 500),
  paid_sheet_map   jsonb,
  paid_synced_at   timestamptz,
  paid_sync_error  text,
  -- Zoom names and emails an admin marked "Not a student" (the host, a guest):
  -- never offered for linking again in this batch.
  zoom_ignore      text[] not null default '{}',
  created_at       timestamptz not null default now()
);
create index if not exists st_batches_company_idx on st_batches (company_id, status);
create index if not exists st_batches_program_idx on st_batches (program_id);

create table if not exists st_missions (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references companies (id) on delete cascade,
  batch_id         uuid not null references st_batches (id) on delete cascade,
  number           int  not null check (number between 1 and 100),
  title            text not null check (char_length(trim(title)) between 1 and 200),
  live_at          timestamptz,
  duration_min     int  not null default 120 check (duration_min between 5 and 600),
  zoom_meeting_id  text check (zoom_meeting_id is null or zoom_meeting_id ~ '^[0-9]{9,12}$'),
  join_url         text check (join_url is null or char_length(join_url) <= 500),
  recording_url    text check (recording_url is null or char_length(recording_url) <= 500),
  how_to_url       text check (how_to_url is null or char_length(how_to_url) <= 500),
  -- Where its attendance came from, and when ('csv' | 'zoom').
  attendance_source text check (attendance_source is null or attendance_source in ('csv', 'zoom')),
  zoom_synced_at   timestamptz,
  zoom_sync_error  text,
  created_at       timestamptz not null default now(),
  unique (batch_id, number)
);
create index if not exists st_missions_company_idx on st_missions (company_id);
create index if not exists st_missions_live_idx on st_missions (live_at) where zoom_synced_at is null;

create table if not exists st_members (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references companies (id) on delete cascade,
  batch_id      uuid not null references st_batches (id) on delete cascade,
  name          text not null check (char_length(trim(name)) between 1 and 120),
  -- The last ten digits of their mobile: how they sign in.
  phone_norm    text check (phone_norm is null or phone_norm ~ '^[0-9]{10}$'),
  email         text check (email is null or char_length(email) <= 200),
  source        text not null default 'manual' check (source in ('sheet', 'zoom', 'manual', 'csv')),
  paid          boolean not null default false,
  -- Zoom names and emails an admin linked to this person by hand, so next
  -- week's "Priya's iPhone" is matched without asking again.
  zoom_aliases  text[] not null default '{}',
  linked_at     timestamptz,
  last_seen_at  timestamptz,
  archived_at   timestamptz,
  created_at    timestamptz not null default now()
);
create unique index if not exists st_members_batch_phone_key on st_members (batch_id, phone_norm) where phone_norm is not null;
create index if not exists st_members_phone_idx on st_members (phone_norm) where phone_norm is not null and archived_at is null;
create index if not exists st_members_company_idx on st_members (company_id, batch_id);

create table if not exists st_attendance (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references companies (id) on delete cascade,
  mission_id     uuid not null references st_missions (id) on delete cascade,
  -- Null until somebody is matched to the row.
  member_id      uuid references st_members (id) on delete set null,
  zoom_name      text check (zoom_name is null or char_length(zoom_name) <= 200),
  zoom_email     text check (zoom_email is null or char_length(zoom_email) <= 200),
  zoom_phone     text check (zoom_phone is null or zoom_phone ~ '^[0-9]{10}$'),
  joined_at      timestamptz,
  left_at        timestamptz,
  minutes        int not null default 0 check (minutes between 0 and 1440),
  stayed_to_end  boolean not null default false,
  -- 'ignored': an admin said this is not a student (the host, a guest).
  matched_by     text check (matched_by is null or matched_by in ('phone', 'email', 'name', 'manual', 'ignored')),
  source         text not null default 'csv' check (source in ('csv', 'zoom', 'manual')),
  created_at     timestamptz not null default now()
);
create unique index if not exists st_attendance_mission_member_key on st_attendance (mission_id, member_id) where member_id is not null;
create index if not exists st_attendance_mission_idx on st_attendance (mission_id);
create index if not exists st_attendance_member_idx on st_attendance (member_id) where member_id is not null;
create index if not exists st_attendance_company_idx on st_attendance (company_id);

create table if not exists st_sessions (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references companies (id) on delete cascade,
  member_id     uuid not null references st_members (id) on delete cascade,
  -- sha-256 (hex) of the token the phone holds; the token itself is never kept.
  token_hash    text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz not null default now(),
  expires_at    timestamptz not null default (now() + interval '180 days'),
  revoked_at    timestamptz
);
create index if not exists st_sessions_member_idx on st_sessions (member_id);

-- ── RLS ────────────────────────────────────────────────────────────────
alter table st_programs   enable row level security;
alter table st_batches    enable row level security;
alter table st_missions   enable row level security;
alter table st_members    enable row level security;
alter table st_attendance enable row level security;
alter table st_sessions   enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies where policyname = 'st_programs_studio') then
    create policy st_programs_studio on st_programs for all to authenticated
      using (company_id = (select get_current_company_id()) and (select is_current_user_active()))
      with check (company_id = (select get_current_company_id()) and (select is_current_user_active()));
  end if;
  if not exists (select 1 from pg_policies where policyname = 'st_batches_studio') then
    create policy st_batches_studio on st_batches for all to authenticated
      using (company_id = (select get_current_company_id()) and (select is_current_user_active()))
      with check (company_id = (select get_current_company_id()) and (select is_current_user_active())
                  and exists (select 1 from st_programs p where p.id = program_id and p.company_id = st_batches.company_id));
  end if;
  if not exists (select 1 from pg_policies where policyname = 'st_missions_studio') then
    create policy st_missions_studio on st_missions for all to authenticated
      using (company_id = (select get_current_company_id()) and (select is_current_user_active()))
      with check (company_id = (select get_current_company_id()) and (select is_current_user_active())
                  and exists (select 1 from st_batches b where b.id = batch_id and b.company_id = st_missions.company_id));
  end if;
  if not exists (select 1 from pg_policies where policyname = 'st_members_studio') then
    create policy st_members_studio on st_members for all to authenticated
      using (company_id = (select get_current_company_id()) and (select is_current_user_active()))
      with check (company_id = (select get_current_company_id()) and (select is_current_user_active())
                  and exists (select 1 from st_batches b where b.id = batch_id and b.company_id = st_members.company_id));
  end if;
  if not exists (select 1 from pg_policies where policyname = 'st_attendance_studio') then
    create policy st_attendance_studio on st_attendance for all to authenticated
      using (company_id = (select get_current_company_id()) and (select is_current_user_active()))
      with check (company_id = (select get_current_company_id()) and (select is_current_user_active())
                  and exists (select 1 from st_missions m where m.id = mission_id and m.company_id = st_attendance.company_id)
                  and (member_id is null or exists (select 1 from st_members s where s.id = member_id and s.company_id = st_attendance.company_id)));
  end if;
end $$;

-- Sign-ins are the server's alone: no policy, and no grant to a signed-in user.
revoke all on st_sessions from anon, authenticated;
grant all on st_sessions to service_role;

-- ── A student signs in with their number ───────────────────────────────
-- p_phone: what they typed; the last ten digits count. p_batch: the batch they
-- picked when the number is in more than one. p_token_hash: sha-256 (hex) of a
-- random token the API made and hands back once.
--
-- They may sign in to an active batch where they are on the paid list, or
-- where Zoom has seen them at a mission. The answer names no one else:
--   {status:'invalid'}                 not a ten-digit Indian mobile
--   {status:'none'}                    no batch knows this number
--   {status:'pick', batches:[...]}     more than one: which?
--   {status:'ok', member_id, batch_id} signed in; the session is stored
create or replace function st_sign_in(p_phone text, p_batch uuid, p_token_hash text)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_phone  text := right(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'), 10);
  v_list   jsonb;
  v_n      int;
  v_member uuid;
  v_batch  uuid;
  v_company uuid;
begin
  if v_phone !~ '^[6-9][0-9]{9}$' then
    return jsonb_build_object('status', 'invalid');
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'A sign-in needs a token.' using errcode = '22023';
  end if;

  select count(*)::int,
         coalesce(jsonb_agg(jsonb_build_object('batch_id', c.batch_id, 'batch_name', c.batch_name,
                                               'program_name', c.program_name)
                            order by c.starts_on desc nulls last, c.batch_name), '[]'::jsonb)
    into v_n, v_list
    from (
      select m.id as member_id, b.id as batch_id, b.name as batch_name, p.name as program_name, b.starts_on
        from st_members m
        join st_batches b on b.id = m.batch_id
        join st_programs p on p.id = b.program_id
       where m.phone_norm = v_phone and m.archived_at is null and b.status = 'active'
         and (m.paid or exists (select 1 from st_attendance a where a.member_id = m.id))
    ) c
   where p_batch is null or c.batch_id = p_batch;

  if v_n = 0 then
    return jsonb_build_object('status', 'none');
  end if;
  if v_n > 1 then
    return jsonb_build_object('status', 'pick', 'batches', v_list);
  end if;

  select m.id, m.batch_id, m.company_id into v_member, v_batch, v_company
    from st_members m
    join st_batches b on b.id = m.batch_id
   where m.phone_norm = v_phone and m.archived_at is null and b.status = 'active'
     and (m.paid or exists (select 1 from st_attendance a where a.member_id = m.id))
     and (p_batch is null or m.batch_id = p_batch)
   limit 1;

  insert into st_sessions (company_id, member_id, token_hash) values (v_company, v_member, p_token_hash);
  update st_members set linked_at = coalesce(linked_at, now()), last_seen_at = now() where id = v_member;
  return jsonb_build_object('status', 'ok', 'member_id', v_member, 'batch_id', v_batch);
end
$$;
revoke all on function st_sign_in(text, uuid, text) from public, anon, authenticated;
grant execute on function st_sign_in(text, uuid, text) to service_role;

-- The member a token belongs to, or null when it has expired, was signed out,
-- or its batch has been archived. Marks the student as seen.
create or replace function st_session_member(p_token_hash text)
returns uuid
language plpgsql
set search_path = public
as $$
declare
  v_member uuid;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  update st_sessions s set last_used_at = now()
    from st_members m join st_batches b on b.id = m.batch_id
   where s.token_hash = p_token_hash and s.revoked_at is null and s.expires_at > now()
     and m.id = s.member_id and m.archived_at is null and b.status <> 'archived'
  returning s.member_id into v_member;
  if v_member is not null then
    update st_members set last_seen_at = now()
     where id = v_member and (last_seen_at is null or last_seen_at < now() - interval '5 minutes');
  end if;
  return v_member;
end
$$;
revoke all on function st_session_member(text) from public, anon, authenticated;
grant execute on function st_session_member(text) to service_role;

-- Sign out: the token stops working at once. Expired and signed-out sessions
-- older than 30 days are cleared by st_prune_sessions() on the cron tick.
create or replace function st_sign_out(p_token_hash text)
returns void
language sql
set search_path = public
as $$
  update st_sessions set revoked_at = now() where token_hash = p_token_hash and revoked_at is null
$$;
revoke all on function st_sign_out(text) from public, anon, authenticated;
grant execute on function st_sign_out(text) to service_role;

create or replace function st_prune_sessions()
returns int
language sql
set search_path = public
as $$
  with gone as (
    delete from st_sessions
     where coalesce(revoked_at, expires_at) < now() - interval '30 days'
    returning 1
  ) select count(*)::int from gone
$$;
revoke all on function st_prune_sessions() from public, anon, authenticated;
grant execute on function st_prune_sessions() to service_role;
