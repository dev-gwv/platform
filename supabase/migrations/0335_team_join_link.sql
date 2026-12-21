-- 0335: one join link per studio: a person opens it, fills in their own details, and waits for the studio to add them. Claimed 21 Dec.
--
-- Owner, 21 Dec: "There should be an invitation link as well, which is just
-- one link, and it can be sent into the group. All the details will be shared
-- by the team member only." The studio sends one link to its WhatsApp group;
-- each person opens it and gives their name, mobile, email (optional), city
-- and what they do. They wait under Team -> People -> Waiting to join until
-- the studio presses Add (which makes them a team member the usual way, with
-- no login) or Decline. Nobody joins a studio by themselves.
--
--   team_join_links     one per studio: its token, on or off. A new token
--                       ("Make a new link") stops the old one at once.
--   team_join_requests  one per person who sent the form: what they typed,
--                       waiting / added / declined. The same mobile again
--                       while still waiting updates that request.
--   team_join_public()  what the page shows: the studio's name and job roles.
--   team_join_submit()  the form's send; rings the studio's owner.
--
-- RLS: the studio's own rows. The public page reaches only the two functions,
-- as service_role, by token. Safe to run twice.

create table if not exists team_join_links (
  company_id  uuid primary key references companies (id) on delete cascade,
  token       text not null unique check (token ~ '^[A-Za-z0-9_-]{16,64}$'),
  is_on       boolean not null default true,
  created_at  timestamptz not null default now()
);

create table if not exists team_join_requests (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references companies (id) on delete cascade,
  name           text not null check (char_length(trim(name)) between 2 and 120),
  phone          text not null check (char_length(phone) between 6 and 20),
  phone_norm     text not null check (phone_norm ~ '^[0-9]{10}$'),
  email          text check (email is null or char_length(email) <= 200),
  city           text check (city is null or char_length(city) <= 120),
  -- The studio's job roles they ticked, and any they typed themselves.
  role_ids       uuid[] not null default '{}' check (cardinality(role_ids) <= 20),
  other_roles    text check (other_roles is null or char_length(other_roles) <= 200),
  note           text check (note is null or char_length(note) <= 500),
  status         text not null default 'waiting' check (status in ('waiting', 'added', 'declined')),
  member_user_id uuid,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  decided_at     timestamptz
);
create unique index if not exists team_join_requests_waiting_key on team_join_requests (company_id, phone_norm) where status = 'waiting';
create index if not exists team_join_requests_company_idx on team_join_requests (company_id, status, created_at desc);

alter table team_join_links enable row level security;
alter table team_join_requests enable row level security;
do $$
begin
  if not exists (select 1 from pg_policies where policyname = 'team_join_links_studio') then
    create policy team_join_links_studio on team_join_links for all to authenticated
      using (company_id = (select get_current_company_id()) and (select is_current_user_active()))
      with check (company_id = (select get_current_company_id()) and (select is_current_user_active()));
  end if;
  if not exists (select 1 from pg_policies where policyname = 'team_join_requests_studio') then
    create policy team_join_requests_studio on team_join_requests for all to authenticated
      using (company_id = (select get_current_company_id()) and (select is_current_user_active()))
      with check (company_id = (select get_current_company_id()) and (select is_current_user_active()));
  end if;
end $$;
grant select, insert, update on team_join_links to authenticated, service_role;
grant select, update on team_join_requests to authenticated;
grant select, insert, update on team_join_requests to service_role;

/** What the join page shows for a token: the studio and its job roles; null when off or unknown. */
create or replace function team_join_public(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
           'studio', c.name,
           'roles', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.type_name) order by r.type_name)
                                from employee_roles r where r.company_id = c.id), '[]'::jsonb))
    from team_join_links l join companies c on c.id = l.company_id
   where l.token = p_token and l.is_on
$$;
revoke all on function team_join_public(text) from public, anon, authenticated;
grant execute on function team_join_public(text) to service_role;

/**
 * A person sends the join form. Returns {status:'off'} for a stopped or
 * unknown link, {status:'invalid', field} for a bad name or mobile, else
 * {status:'ok', again}. Only the studio's own job roles are kept.
 */
create or replace function team_join_submit(
  p_token text, p_name text, p_phone text, p_email text, p_city text, p_role_ids uuid[], p_other_roles text, p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company uuid;
  v_name    text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_digits  text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_ten     text;
  v_email   text := nullif(lower(trim(coalesce(p_email, ''))), '');
  v_roles   uuid[];
  v_id      uuid;
  v_again   boolean := false;
  v_owner   uuid;
begin
  select l.company_id into v_company from team_join_links l where l.token = p_token and l.is_on;
  if v_company is null then return jsonb_build_object('status', 'off'); end if;
  if char_length(v_name) not between 2 and 120 then return jsonb_build_object('status', 'invalid', 'field', 'name'); end if;
  v_ten := right(v_digits, 10);
  if length(v_digits) < 10 or length(v_digits) > 13 or v_ten !~ '^[6-9][0-9]{9}$' then
    return jsonb_build_object('status', 'invalid', 'field', 'phone');
  end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    return jsonb_build_object('status', 'invalid', 'field', 'email');
  end if;
  select coalesce(array_agg(r.id), '{}') into v_roles
    from employee_roles r where r.company_id = v_company and r.id = any(coalesce(p_role_ids, '{}'));

  update team_join_requests
     set name = v_name, phone = '+91' || v_ten, email = left(v_email, 200), city = nullif(left(trim(coalesce(p_city, '')), 120), ''),
         role_ids = v_roles, other_roles = nullif(left(trim(coalesce(p_other_roles, '')), 200), ''),
         note = nullif(left(trim(coalesce(p_note, '')), 500), ''), updated_at = now()
   where company_id = v_company and phone_norm = v_ten and status = 'waiting'
  returning id into v_id;
  v_again := v_id is not null;
  if v_id is null then
    insert into team_join_requests (company_id, name, phone, phone_norm, email, city, role_ids, other_roles, note)
    values (v_company, v_name, '+91' || v_ten, v_ten, left(v_email, 200), nullif(left(trim(coalesce(p_city, '')), 120), ''),
            v_roles, nullif(left(trim(coalesce(p_other_roles, '')), 200), ''), nullif(left(trim(coalesce(p_note, '')), 500), ''))
    returning id into v_id;
    select owner_user_id into v_owner from companies where id = v_company;
    if v_owner is not null then
      perform create_notification(v_company, v_owner, 'team_join', v_name || ' wants to join your team',
                                  'Open Team → People → Waiting to join to add them.', 'team-join:' || v_id::text,
                                  null, null, 'info', '/employees?tab=join');
    end if;
  end if;
  return jsonb_build_object('status', 'ok', 'again', v_again);
end;
$$;
revoke all on function team_join_submit(text, text, text, text, text, uuid[], text, text) from public, anon, authenticated;
grant execute on function team_join_submit(text, text, text, text, text, uuid[], text, text) to service_role;
