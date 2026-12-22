-- 0344: Success Tracker v2 (owner, 22 Dec: "the best success tracker for my
-- students ... once they upload all the assignment, they will be graduated
-- ... they can download their certificates ... the assignment can be
-- auto-deleted after 7 days so that we can free up the space").
--
--   * Graduation and certificates: st_certificates (one per student, a number
--     per studio, a random code anyone can check), given once and kept --
--     later edits to missions or assignments never take one back. None is
--     made under the stand-in a list writes for a missing name.
--   * Files: a send's photos are removed N days after it is checked (the
--     batch's keep_files_days, 7 by default); the send, its result and its
--     points stay, with what was sent recorded on the row. A send that goes
--     away for any reason takes its files with it (trigger).
--   * Attendance: marks set by hand (by_hand) that a Zoom sync leaves alone;
--     a mission can be 'manual'; the batch carries the weekly Zoom meeting
--     and join link for every mission; a row joined from two devices keeps
--     each one (parts), so a wrong one can be taken off again.
--   * The student list: a join link per batch (join_code), a list-push
--     address for TagMango / Pabbly (ingest_key), source 'webhook'.
--   * Sign-in: a graduate of a finished batch can still sign in; a join link
--     always means its batch; the bare address keeps taking new numbers only
--     for the batches that were running before this release (bare_join); a
--     batch moved back to Draft shuts the app for phones already signed in;
--     a student a list brought in without a name is asked for it on the way in.
--   * The server's Zoom keys serve only studios switched on for them
--     (st_zoom_allowed): the platform's own studios (0343), and any other
--     once it is switched on ('success_zoom').
--
-- Safe to run twice: add column / create ... if not exists, constraints and
-- policies guarded, functions replaced (dropped first where the arguments
-- change), backfills only touch rows still empty.

-- ── Codes ──────────────────────────────────────────────────────────────
-- Letters and digits someone can read off a print and type: no 0/O, 1/I/L.
-- From gen_random_uuid(), so they cannot be guessed. At most 26 characters.
create or replace function st_code(p_len int)
returns text
language sql
volatile
set search_path = public
as $$
  select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + (get_byte(x.b, u.i) % 31), 1), '' order by u.n)
    from (select uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()) as b) x,
         -- Every byte but the four that hold a UUID's fixed version and variant bits.
         unnest(array[0,1,2,3,4,5,7,9,10,11,12,13,14,15,16,17,18,19,20,21,23,25,26,27,28,29,30,31]) with ordinality as u(i, n)
   where u.n <= least(greatest(p_len, 1), 26)
$$;
revoke all on function st_code(int) from public, anon;
grant execute on function st_code(int) to authenticated, service_role;

-- ── Batches: the weekly Zoom, the join link, the list push, the certificate ──
alter table st_batches add column if not exists zoom_meeting_id text;
alter table st_batches add column if not exists join_url text;
alter table st_batches add column if not exists join_code text;
alter table st_batches add column if not exists ingest_key text;
alter table st_batches add column if not exists ingest_last_at timestamptz;
alter table st_batches add column if not exists ingest_count int not null default 0;
alter table st_batches add column if not exists certificate jsonb not null default '{}'::jsonb;
-- Why the last push from TagMango / Pabbly could not be read, for the admin.
alter table st_batches add column if not exists ingest_last_error text;
alter table st_batches add column if not exists ingest_last_error_at timestamptz;
-- New numbers may join at the bare /success address (the one already shared).
-- True only for the batches of the studio that was using the tracker before
-- this release; every new batch is joined by its own link.
alter table st_batches add column if not exists bare_join boolean;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'st_batches_zoom_meeting_id_check') then
    alter table st_batches add constraint st_batches_zoom_meeting_id_check
      check (zoom_meeting_id is null or zoom_meeting_id ~ '^[0-9]{9,12}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'st_batches_join_url_check') then
    alter table st_batches add constraint st_batches_join_url_check
      check (join_url is null or char_length(join_url) <= 500);
  end if;
end $$;

update st_batches set join_code = st_code(8) where join_code is null;
update st_batches set ingest_key = replace(gen_random_uuid()::text, '-', '') where ingest_key is null;
alter table st_batches alter column join_code set default st_code(8);
alter table st_batches alter column join_code set not null;
alter table st_batches alter column ingest_key set default replace(gen_random_uuid()::text, '-', '');
alter table st_batches alter column ingest_key set not null;
create unique index if not exists st_batches_join_code_key on st_batches (join_code);

-- The studio whose students are on the tracker today keeps the address it has
-- shared; nobody else's batch was ever meant to be offered there.
update st_batches b
   set bare_join = (b.company_id = (
         select m.company_id from st_members m where m.archived_at is null
          group by m.company_id order by count(*) desc, m.company_id limit 1))
 where b.bare_join is null;
update st_batches set bare_join = false where bare_join is null;
alter table st_batches alter column bare_join set default false;
alter table st_batches alter column bare_join set not null;
create unique index if not exists st_batches_ingest_key_key on st_batches (ingest_key);

-- A batch whose missions all carry one meeting ID: that is the batch's.
update st_batches b
   set zoom_meeting_id = x.id
  from (select batch_id, min(zoom_meeting_id) as id
          from st_missions where zoom_meeting_id is not null
         group by batch_id having count(distinct zoom_meeting_id) = 1) x
 where x.batch_id = b.id and b.zoom_meeting_id is null;
update st_batches b
   set join_url = x.url
  from (select batch_id, min(join_url) as url
          from st_missions where join_url is not null
         group by batch_id having count(distinct join_url) = 1) x
 where x.batch_id = b.id and b.join_url is null;

-- ── Missions and attendance: marks by hand ─────────────────────────────
alter table st_missions drop constraint if exists st_missions_attendance_source_check;
alter table st_missions add constraint st_missions_attendance_source_check
  check (attendance_source is null or attendance_source in ('csv', 'zoom', 'manual'));

-- Set by hand: a later sync from Zoom or a new CSV leaves the row as it is.
alter table st_attendance add column if not exists by_hand boolean not null default false;

-- A row that stands for several Zoom names (a second device linked to a
-- student who already had a row) keeps each one as it was on its own:
-- [{zoom_name, zoom_email, zoom_phone, joined_at, left_at, minutes,
-- stayed_to_end}]. Without them a wrong link could only be undone by moving
-- the student's own attendance away with it. Null for a row of one name.
alter table st_attendance add column if not exists parts jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'st_attendance_parts_check') then
    alter table st_attendance add constraint st_attendance_parts_check
      check (parts is null or case when jsonb_typeof(parts) = 'array' then jsonb_array_length(parts) between 2 and 50 else false end);
  end if;
end $$;

-- ── Students: pushed by TagMango / Pabbly ──────────────────────────────
alter table st_members drop constraint if exists st_members_source_check;
alter table st_members add constraint st_members_source_check
  check (source in ('sheet', 'zoom', 'manual', 'csv', 'self', 'webhook'));
-- Paid switched off by hand stays off: the sheet, a paste and the push leave
-- it alone until someone marks the student paid again.
alter table st_members add column if not exists paid_off_at timestamptz;
-- A student's requests read their batch with no studio in the query.
create index if not exists st_members_batch_idx on st_members (batch_id);

-- ── Sends: when it was decided, what was sent, when the files went ─────
alter table st_submissions add column if not exists decided_at timestamptz;
-- [{name, mime, size}] as sent: what the screens say once the files are gone.
alter table st_submissions add column if not exists files_meta jsonb not null default '[]'::jsonb;
alter table st_submissions add column if not exists files_removed int not null default 0;
alter table st_submissions add column if not exists files_removed_at timestamptz;
-- The phone's own id for a press of Send: sent again after a lost reply, the
-- same press is the same send (no second attempt, no second check).
alter table st_submissions add column if not exists last_send_id uuid;

-- Work decided before this release: its files' days start today, so nothing
-- goes the hour this ships.
update st_submissions
   set decided_at = now()
 where decided_at is null and status in ('passed', 'needs_redo');
update st_submissions s
   set files_meta = coalesce((
         select jsonb_agg(jsonb_build_object('name', f.name, 'mime', f.mime, 'size', f.size_bytes)
                          order by array_position(s.files, f.id))
           from files f where f.id = any (s.files)), '[]'::jsonb)
 where s.files_meta = '[]'::jsonb and cardinality(s.files) > 0;

-- "This file belongs to a send": answered by the index, not a scan of every send.
create index if not exists st_submissions_files_gin on st_submissions using gin (files);
create index if not exists st_submissions_with_files_idx on st_submissions (submitted_at) where files <> '{}';

-- The day a send is passed or sent back is kept on the row, whoever decides
-- (the AI, a mentor) and however the code gets there; a new send clears it.
create or replace function st_submission_decided()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status in ('passed', 'needs_redo') then
    if tg_op = 'INSERT' or old.status is distinct from new.status or new.decided_at is null then
      new.decided_at := now();
    end if;
  else
    new.decided_at := null;
  end if;
  return new;
end
$$;
drop trigger if exists st_submissions_decided on st_submissions;
create trigger st_submissions_decided before insert or update of status on st_submissions
  for each row execute function st_submission_decided();

-- A send's files go with it: when the send is deleted (a removed mission or
-- assignment cascades here) and when a new version replaces the old one.
-- Before this, those bytes stayed in `files` for ever, owned by nothing.
create or replace function st_submission_files_gone()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    delete from files where id = any (old.files) and company_id = old.company_id;
    return old;
  end if;
  delete from files
   where id = any (old.files) and not (id = any (new.files)) and company_id = old.company_id;
  return new;
end
$$;
revoke all on function st_submission_files_gone() from public, anon, authenticated;
drop trigger if exists st_submissions_files_gone on st_submissions;
create trigger st_submissions_files_gone after delete or update of files on st_submissions
  for each row execute function st_submission_files_gone();

-- ── Files are removed N days after a send is checked ───────────────────
-- The batch's own number of days (settings.keep_files_days; 7 when it holds
-- none; 0 = keep).
create or replace function st_keep_files_days(p_settings jsonb)
returns int
language sql
immutable
set search_path = public
as $$
  select case when jsonb_typeof(p_settings -> 'keep_files_days') = 'number'
              then least(365, greatest(0, round((p_settings ->> 'keep_files_days')::numeric)))::int
              else 7 end
$$;

-- From the hourly tick. A send's files go N days after it passed. One that is
-- waiting -- for a check, or for the student to send it again -- keeps them
-- until that happens, and at most 30 days (or N, if longer): a coach's "photo
-- 3 is dark" must not point at photos that are gone. The send keeps its
-- result, its points and the count of what was sent. Returns what this call
-- removed.
create or replace function st_purge_files(p_limit int default 200)
returns table (sends int, files int, bytes bigint)
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_sends int := 0;
  v_files int := 0;
  v_bytes bigint := 0;
  v_n int;
  v_b bigint;
begin
  for r in
    select s.id, s.files as ids
      from st_submissions s
      join st_assignments a on a.id = s.assignment_id
      join st_batches b on b.id = a.batch_id
     where s.files <> '{}'
       and st_keep_files_days(b.settings) > 0
       and ((s.status = 'passed' and s.decided_at is not null
             and s.decided_at < now() - make_interval(days => st_keep_files_days(b.settings)))
         or (coalesce(s.decided_at, s.submitted_at)
               < now() - make_interval(days => greatest(st_keep_files_days(b.settings), 30))))
     order by s.submitted_at
     limit greatest(1, least(coalesce(p_limit, 200), 2000))
       for update of s skip locked
  loop
    select count(*)::int, coalesce(sum(f.size_bytes), 0)::bigint into v_n, v_b
      from files f where f.id = any (r.ids);
    -- The trigger above deletes the rows of `files`.
    update st_submissions s
       set files = '{}', files_removed = cardinality(r.ids), files_removed_at = now(),
           -- A send written while the release was going out has no record of what was sent: keep one now.
           files_meta = case when jsonb_array_length(s.files_meta) = cardinality(r.ids) then s.files_meta
                             else coalesce((select jsonb_agg(jsonb_build_object('name', f.name, 'mime', f.mime, 'size', f.size_bytes)
                                                             order by array_position(r.ids, f.id))
                                              from files f where f.id = any (r.ids)), '[]'::jsonb) end
     where s.id = r.id;
    v_sends := v_sends + 1;
    v_files := v_files + v_n;
    v_bytes := v_bytes + v_b;
  end loop;
  return query select v_sends, v_files, v_bytes;
end
$$;
revoke all on function st_purge_files(int) from public, anon, authenticated;
grant execute on function st_purge_files(int) to service_role;

-- ── Certificates ───────────────────────────────────────────────────────
-- One per student, given once. `name`, `program_name` and `batch_name` are as
-- printed that day; `number` runs per studio ("WPM-0042"); `code` is what the
-- QR and the public page carry. Taking one back keeps the row (revoked_at).
create table if not exists st_certificates (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references companies (id) on delete cascade,
  batch_id      uuid not null references st_batches (id) on delete cascade,
  member_id     uuid not null references st_members (id) on delete cascade,
  number        text not null check (char_length(number) between 3 and 20),
  code          text not null check (code ~ '^[A-Z2-9]{8,16}$'),
  name          text not null check (char_length(trim(name)) between 1 and 120),
  program_name  text not null,
  batch_name    text not null,
  issued_at     timestamptz not null default now(),
  -- Who gave it by hand; null = by the rule.
  issued_by     uuid,
  -- How often the student has corrected the spelling themselves (once at most),
  -- and what it read before, so an admin can put it back.
  name_fixes    int not null default 0,
  name_before   text,
  revoked_at    timestamptz,
  revoked_by    uuid,
  revoke_reason text check (revoke_reason is null or char_length(revoke_reason) <= 300),
  created_at    timestamptz not null default now()
);
create unique index if not exists st_certificates_member_key on st_certificates (member_id);
create unique index if not exists st_certificates_code_key on st_certificates (code);
create unique index if not exists st_certificates_number_key on st_certificates (company_id, number);
create index if not exists st_certificates_batch_idx on st_certificates (batch_id);

-- The next certificate number of a studio.
create table if not exists st_certificate_counters (
  company_id uuid primary key references companies (id) on delete cascade,
  last       int not null default 0
);

alter table st_certificates enable row level security;
alter table st_certificate_counters enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where policyname = 'st_certificates_studio') then
    create policy st_certificates_studio on st_certificates for all to authenticated
      using (company_id = (select get_current_company_id()) and (select is_current_user_active()))
      with check (company_id = (select get_current_company_id()) and (select is_current_user_active())
                  and exists (select 1 from st_members m
                               where m.id = member_id and m.batch_id = st_certificates.batch_id
                                 and m.company_id = st_certificates.company_id));
  end if;
end $$;
-- The studio reads its certificates, corrects a name and takes one back or
-- gives it back; a new one is only ever made by st_issue_certificate.
revoke all on st_certificates from public, anon, authenticated;
grant select, update on st_certificates to authenticated;
grant select, insert, update, delete on st_certificates to service_role;
revoke all on st_certificate_counters from public, anon, authenticated;
grant select, insert, update on st_certificate_counters to service_role;

-- Give a student their certificate. One that exists already (taken back or
-- not) is returned as it is: a sweep never undoes an admin's decision.
-- p_name: as it should be printed, else the student's name. p_by: the admin
-- who pressed Issue, null when the rule gave it. Nothing is made, and no
-- number used, when the name to print is the stand-in a list wrote for a
-- missing one (st_placeholder_name, "Student 2210"): the check page anyone
-- can open would call that a real certificate. Null then, as for a removed
-- student; the student is named first.
create or replace function st_issue_certificate(p_member uuid, p_name text default null, p_by uuid default null)
returns st_certificates
language plpgsql
security definer
set search_path = public
as $$
declare
  v    st_certificates;
  m    record;
  v_seq int;
  v_prefix text;
  v_name text := nullif(trim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), '');
begin
  select * into v from st_certificates where member_id = p_member;
  if found then return v; end if;

  select mb.id, mb.company_id, mb.batch_id, mb.name, b.name as batch_name, p.name as program_name
    into m
    from st_members mb
    join st_batches b on b.id = mb.batch_id
    join st_programs p on p.id = b.program_id
   where mb.id = p_member and mb.archived_at is null;
  if not found then return null; end if;

  v_name := left(coalesce(v_name, nullif(trim(regexp_replace(m.name, '\s+', ' ', 'g')), ''), m.name), 120);
  if st_placeholder_name(v_name) then return null; end if;

  -- The program's initials, four at most: "Wedding Photography Mastery" -> WPM.
  select left(coalesce(string_agg(upper(left(t.w, 1)), '' order by t.n), ''), 4) into v_prefix
    from regexp_split_to_table(m.program_name, '[^A-Za-z0-9]+') with ordinality as t(w, n)
   where t.w <> '';
  if v_prefix is null or v_prefix = '' then v_prefix := 'C'; end if;

  for attempt in 1..5 loop
    begin
      insert into st_certificate_counters (company_id, last) values (m.company_id, 1)
      on conflict (company_id) do update set last = st_certificate_counters.last + 1
      returning last into v_seq;
      insert into st_certificates (company_id, batch_id, member_id, number, code, name, program_name, batch_name, issued_by)
      values (m.company_id, m.batch_id, m.id,
              v_prefix || '-' || case when v_seq < 10000 then lpad(v_seq::text, 4, '0') else v_seq::text end, st_code(10),
              v_name, m.program_name, m.batch_name, p_by)
      on conflict (member_id) do nothing
      returning * into v;
      if v.id is null then
        -- Given a moment ago by another request: that one.
        select * into v from st_certificates where member_id = p_member;
      end if;
      return v;
    exception when unique_violation then
      -- The code or the number is taken: draw again (the block rolls its counter back).
      null;
    end;
  end loop;
  raise exception 'Could not make a certificate.';
end
$$;
revoke all on function st_issue_certificate(uuid, text, uuid) from public, anon, authenticated;
grant execute on function st_issue_certificate(uuid, text, uuid) to service_role;

-- ── The server's Zoom keys serve only studios switched on for them ─────
-- One Zoom account's keys sit on the server; before 0343 any studio could
-- read that account's participants by typing a meeting ID. 0343 kept them to
-- the platform's own studios; this adds a switch for any other studio
-- (Platform -> the studio -> Zoom attendance), off until someone turns it on.
alter table company_entitlements drop constraint if exists company_entitlements_key_check;
alter table company_entitlements add constraint company_entitlements_key_check
  check (key in ('sequences_auto', 'whatsapp_api', 'white_label', 'instagram_dm', 'success_zoom'));

-- May this studio use the server's Zoom keys? The platform's own studios
-- always (0343's is_platform_studio); any other once it is switched on.
create or replace function st_zoom_allowed(p_company uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select is_platform_studio(p_company) or company_can(p_company, 'success_zoom')
$$;
revoke all on function st_zoom_allowed(uuid) from public, anon;
grant execute on function st_zoom_allowed(uuid) to authenticated, service_role;

-- ── Sign-in (0327's body, changed) ─────────────────────────────────────
-- Running batches a new number may join. With a join code: that batch alone.
-- Without one: the batches that take new numbers at the bare address
-- (bare_join: the ones running before 0344), and only while those all belong
-- to one studio -- another studio's batch is never offered to a stranger
-- (before this, a new number was shown every studio's open batches).
drop function if exists st_open_batches(text);
create or replace function st_open_batches(p_phone text default null, p_join text default null)
returns jsonb
language sql
stable
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('batch_id', b.id, 'batch_name', b.name, 'program_name', p.name)
                            order by b.starts_on desc nulls last, b.name), '[]'::jsonb)
    from st_batches b
    join st_programs p on p.id = b.program_id
   where b.status = 'active' and b.open_signin
     and not exists (select 1 from st_members m
                      where m.batch_id = b.id and m.archived_at is not null
                        and m.phone_norm = right(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'), 10))
     and case when nullif(trim(coalesce(p_join, '')), '') is not null
              then b.join_code = upper(trim(p_join))
              else b.bare_join
                   and (select count(distinct o.company_id) from st_batches o
                         where o.status = 'active' and o.open_signin and o.bare_join) <= 1
         end
$$;
revoke all on function st_open_batches(text, text) from public, anon, authenticated;
grant execute on function st_open_batches(text, text) to service_role;

-- What a join link's first screen shows: whose batch it is, and whether it
-- still takes new students. Null for a code no batch has.
create or replace function st_join_info(p_join text)
returns jsonb
language sql
stable
set search_path = public
as $$
  select jsonb_build_object('app_title', p.app_title, 'program_name', p.name, 'batch_name', b.name,
                            'open', b.status = 'active' and b.open_signin)
    from st_batches b
    join st_programs p on p.id = b.program_id
   where b.join_code = upper(trim(coalesce(p_join, ''))) and b.status <> 'archived'
$$;
revoke all on function st_join_info(text) from public, anon, authenticated;
grant execute on function st_join_info(text) to service_role;

-- Is this the name a list gave a student for want of their own? "Student
-- 3210" (a sheet row or a push with no name: the last four digits of the
-- number) or the bare "Student" a sheet row was given before 0344. The one
-- test for it in the database; isPlaceholderName in packages/domain is the
-- same test for the API and the screens.
create or replace function st_placeholder_name(p_name text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select coalesce(p_name, '') ~* '^student( [0-9]{4})?$'
$$;
revoke all on function st_placeholder_name(text) from public, anon;
grant execute on function st_placeholder_name(text) to authenticated, service_role;

-- A student signs in with their number.
-- p_phone: what they typed; the last ten digits count. p_batch: the batch they
-- picked. p_token_hash: sha-256 (hex) of a random token the API made and hands
-- back once. p_name: their name, when they join an open batch or their
-- batch's list had none for them. p_join: the join code of the link they
-- opened, if any.
--
-- A member signs in to a running or finished batch (a graduate comes back for
-- their certificate) where they are on the paid list, Zoom has seen them, the
-- batch is open, or they hold a certificate. A join link always means its
-- batch: a member of it goes straight in; a number not in it joins it while
-- it is open, even when the number is in other batches; a code no batch has
-- (a new link was made) counts as no code. A number no batch knows joins an
-- open batch (see st_open_batches). The answer names no one else:
--   {status:'invalid'}                          not a ten-digit Indian mobile
--   {status:'none'}                             no batch knows it, none is open
--   {status:'pick', batches:[...]}              more than one: which?
--   {status:'name', batch_id, batch_name, ...}  what is your name?
--   {status:'ok', member_id, batch_id, joined}  signed in; the session is stored
-- 'pick' and 'name' for a number that is joining carry unknown:true and
-- by_link (it came with a good join code), so the API can count it fairly.
--
-- A student a list brought in without a name (st_placeholder_name) is asked
-- for it too, before they are let in: 'name' with known:true and
-- unknown:false, since the number is one a batch knows. Without it every
-- student of a list that holds only numbers stayed "Student 3210", and Zoom
-- could match none of them by name. The name they send goes over the list's
-- stand-in only, never over a name a person has typed; 'ok' then carries
-- named:true. A certificate of theirs that still reads a stand-in (printed
-- before anyone asked them) gets the name too, taken back or not, without
-- using up their one correction: the check page must not go on saying
-- "Student 2210" once the student has said who they are.
drop function if exists st_sign_in(text, uuid, text, text);
create or replace function st_sign_in(p_phone text, p_batch uuid, p_token_hash text, p_name text, p_join text default null)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_phone  text := right(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'), 10);
  v_name   text := trim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_join   text := nullif(upper(trim(coalesce(p_join, ''))), '');
  v_batch_in uuid := p_batch;
  v_list   jsonb;
  v_n      int;
  v_member uuid;
  v_batch  uuid;
  v_company uuid;
  v_joined boolean := false;
  v_open   jsonb;
  v_pick   jsonb;
  v_stored text;
  v_batch_name text;
  v_program_name text;
  v_named  boolean := false;
  -- A name is words: no digits, links or symbols. Any script. Never the stand-in a list writes for a missing one.
  v_name_ok boolean := char_length(v_name) between 2 and 60
                       and v_name !~ '[0-9[:cntrl:]<>@/\\:;{}|_=+~^%$#*!?"]'
                       and not st_placeholder_name(v_name);
begin
  if v_phone !~ '^[6-9][0-9]{9}$' then
    return jsonb_build_object('status', 'invalid');
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'A sign-in needs a token.' using errcode = '22023';
  end if;

  -- A join link names its batch, whoever opens it. An old code is no code.
  if v_join is not null then
    -- A draft batch's link is still its link: nobody joins it yet, and nobody is sent to another batch by it.
    select b.id into v_batch from st_batches b where b.join_code = v_join and b.status <> 'archived';
    if v_batch is null then
      v_join := null;
    elsif v_batch_in is null then
      v_batch_in := v_batch;
    end if;
    v_batch := null;
  end if;

  select count(*)::int,
         coalesce(jsonb_agg(jsonb_build_object('batch_id', c.batch_id, 'batch_name', c.batch_name,
                                               'program_name', c.program_name)
                            order by (c.status = 'active') desc, c.starts_on desc nulls last, c.batch_name), '[]'::jsonb)
    into v_n, v_list
    from (
      select m.id as member_id, b.id as batch_id, b.name as batch_name, p.name as program_name, b.starts_on, b.status
        from st_members m
        join st_batches b on b.id = m.batch_id
        join st_programs p on p.id = b.program_id
       where m.phone_norm = v_phone and m.archived_at is null and b.status in ('active', 'finished')
         and (b.open_signin or m.paid
              or exists (select 1 from st_attendance a where a.member_id = m.id and (a.minutes > 0 or a.stayed_to_end))
              or exists (select 1 from st_certificates ct where ct.member_id = m.id))
    ) c
   where v_batch_in is null or c.batch_id = v_batch_in;

  if v_n > 1 then
    return jsonb_build_object('status', 'pick', 'batches', v_list);
  end if;

  if v_n = 1 then
    select m.id, m.batch_id, m.company_id, m.name, b.name, p.name
      into v_member, v_batch, v_company, v_stored, v_batch_name, v_program_name
      from st_members m
      join st_batches b on b.id = m.batch_id
      join st_programs p on p.id = b.program_id
     where m.phone_norm = v_phone and m.archived_at is null and b.status in ('active', 'finished')
       and (b.open_signin or m.paid
            or exists (select 1 from st_attendance a where a.member_id = m.id and (a.minutes > 0 or a.stayed_to_end))
            or exists (select 1 from st_certificates ct where ct.member_id = m.id))
       and (v_batch_in is null or m.batch_id = v_batch_in)
     limit 1;
    -- On the list without a name: asked for it before they go in.
    if st_placeholder_name(v_stored) then
      if v_name = '' then
        return jsonb_build_object('status', 'name', 'batch_id', v_batch, 'unknown', false, 'known', true,
                                  'by_link', v_join is not null, 'batch_name', v_batch_name, 'program_name', v_program_name);
      end if;
      if not v_name_ok then
        raise exception 'A name is 2 to 60 letters.' using errcode = '22023';
      end if;
      -- Only over the stand-in: a name typed meanwhile (by the coach, or on another phone) stays.
      update st_members set name = v_name where id = v_member and st_placeholder_name(name);
      v_named := found;
      if v_named then
        update st_certificates set name = v_name where member_id = v_member and st_placeholder_name(name);
      end if;
    end if;
  else
    -- Not in the batch asked for (or in none at all): an open batch takes it.
    v_open := st_open_batches(v_phone, v_join);
    if p_batch is not null then
      select coalesce(jsonb_agg(e), '[]'::jsonb) into v_open
        from jsonb_array_elements(v_open) e where (e ->> 'batch_id')::uuid = p_batch;
    end if;
    if jsonb_array_length(v_open) = 0 then
      return jsonb_build_object('status', 'none');
    end if;
    if jsonb_array_length(v_open) > 1 then
      return jsonb_build_object('status', 'pick', 'batches', v_open, 'unknown', true, 'by_link', v_join is not null);
    end if;
    v_pick := v_open -> 0;
    v_batch := (v_pick ->> 'batch_id')::uuid;
    if v_name = '' then
      return jsonb_build_object('status', 'name', 'batch_id', v_batch, 'unknown', true, 'by_link', v_join is not null,
                                'batch_name', v_pick ->> 'batch_name', 'program_name', v_pick ->> 'program_name');
    end if;
    if not v_name_ok then
      raise exception 'A name is 2 to 60 letters.' using errcode = '22023';
    end if;

    -- The member belongs to the batch's own studio.
    insert into st_members (company_id, batch_id, name, phone_norm, source, paid)
    select b.company_id, b.id, v_name, v_phone, 'self', false from st_batches b where b.id = v_batch
    on conflict (batch_id, phone_norm) where phone_norm is not null do nothing
    returning id, company_id into v_member, v_company;
    v_joined := v_member is not null;
    if v_member is null then
      -- Someone made the row a moment ago (the same phone, twice): use theirs.
      select m.id, m.company_id into v_member, v_company
        from st_members m where m.batch_id = v_batch and m.phone_norm = v_phone and m.archived_at is null;
      if v_member is null then
        return jsonb_build_object('status', 'none');
      end if;
    end if;
  end if;

  insert into st_sessions (company_id, member_id, token_hash) values (v_company, v_member, p_token_hash);
  update st_members set linked_at = coalesce(linked_at, now()), last_seen_at = now() where id = v_member;
  return jsonb_build_object('status', 'ok', 'member_id', v_member, 'batch_id', v_batch, 'joined', v_joined,
                            'by_link', v_join is not null, 'named', v_named);
end
$$;
revoke all on function st_sign_in(text, uuid, text, text, text) from public, anon, authenticated;
grant execute on function st_sign_in(text, uuid, text, text, text) to service_role;

-- ── A session opens the app only while its batch is running or finished ──
-- (0324's body, one line changed.) The member a token belongs to, or null
-- when it has expired, was signed out, or its batch is not running or
-- finished. Before this only an archived batch shut it: a batch moved back to
-- Draft kept every phone already signed in for 180 days, while the screen
-- said its students could not open the app. Nothing is ended: the same
-- sign-in works again once the batch is running. Marks the student as seen.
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
     and m.id = s.member_id and m.archived_at is null and b.status in ('active', 'finished')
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
