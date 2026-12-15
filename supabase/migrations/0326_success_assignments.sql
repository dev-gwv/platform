-- 0326: IPC Success Tracker, part 2 -- assignments, submissions and the AI check (0325 stays an empty claim on main). Claimed 15 Dec.
--
-- A batch's missions each carry a weekly assignment ("Post 3 one-flash
-- portraits and a 30-sec behind-the-scenes video"), and a batch can have
-- monthly ones. A student sends photos or screenshots, a YouTube or Google
-- Drive link and a note from their phone; the API asks Claude to check it
-- against the assignment's criteria in the background, and anything the AI is
-- unsure of waits for a mentor (docs/decisions/success-tracker.md).
--
--   st_assignments  what to send, the proof asked for, the criteria the AI
--                   checks, when it opens and when it is due. due_at null on a
--                   weekly one = the mission's live time + the batch's
--                   "deadline days" (settings.deadline_days, 4 by default), at
--                   11:59 pm India time -- worked out in @ipc/domain, so a
--                   moved live moves the deadline with it.
--   st_submissions  one row per student per assignment: the latest version
--                   (files in the app's own `files` table, links, note), how
--                   many times it was sent, the AI's verdict and a mentor's.
--                   A student may send again until it has passed.
--
-- RLS: the studio's own rows (company_id = get_current_company_id()), like
-- 0324. Students never touch these tables: the API reads and writes for them
-- as service_role, after st_session_member() has named the one member a token
-- belongs to, and only ever for that member.
--
-- Safe to run twice: create table / index if not exists, policies guarded,
-- create or replace with the same argument lists.

create table if not exists st_assignments (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references companies (id) on delete cascade,
  batch_id      uuid not null references st_batches (id) on delete cascade,
  -- A weekly assignment belongs to a mission; a monthly one to the batch alone.
  mission_id    uuid references st_missions (id) on delete cascade,
  kind          text not null default 'weekly' check (kind in ('weekly', 'monthly')),
  title         text not null check (char_length(trim(title)) between 1 and 200),
  instructions  text not null default '' check (char_length(instructions) <= 4000),
  -- The proof asked for: photos or screenshots (0 = none), a YouTube or Google
  -- Drive link, and a written answer.
  photos_min    int  not null default 0 check (photos_min between 0 and 10),
  photos_max    int  not null default 0 check (photos_max between 0 and 10 and photos_max >= photos_min),
  link_rule     text not null default 'none' check (link_rule in ('none', 'optional', 'required')),
  text_rule     text not null default 'optional' check (text_rule in ('none', 'optional', 'required')),
  -- Plain sentences the AI checks, e.g. "3 portraits, all indoors".
  criteria      text[] not null default '{}' check (cardinality(criteria) <= 12),
  opens_at      timestamptz,
  due_at        timestamptz,
  how_to_url    text check (how_to_url is null or char_length(how_to_url) <= 500),
  help_email    text check (help_email is null or char_length(help_email) <= 200),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint st_assignments_kind_shape check (
    (kind = 'weekly' and mission_id is not null) or (kind = 'monthly' and mission_id is null and due_at is not null))
);
-- One weekly assignment a mission.
create unique index if not exists st_assignments_mission_key on st_assignments (mission_id) where mission_id is not null;
create index if not exists st_assignments_batch_idx on st_assignments (batch_id);
create index if not exists st_assignments_company_idx on st_assignments (company_id);

create table if not exists st_submissions (
  id                  uuid primary key default gen_random_uuid(),
  company_id          uuid not null references companies (id) on delete cascade,
  assignment_id       uuid not null references st_assignments (id) on delete cascade,
  member_id           uuid not null references st_members (id) on delete cascade,
  -- The latest version: ids in `files`, links, and the student's note.
  files               uuid[] not null default '{}' check (cardinality(files) <= 10),
  links               text[] not null default '{}' check (cardinality(links) <= 3),
  note                text check (note is null or char_length(note) <= 2000),
  first_submitted_at  timestamptz not null default now(),
  submitted_at        timestamptz not null default now(),
  -- From the first send: a redo someone asked for keeps it.
  on_time             boolean not null default true,
  attempts            int not null default 1 check (attempts between 1 and 1000),
  status              text not null default 'submitted'
                      check (status in ('submitted', 'ai_checking', 'passed', 'needs_redo', 'needs_review')),
  -- What the server found at each link: [{url, kind, opens, title, note}].
  link_checks         jsonb not null default '[]'::jsonb,
  ai_score            int check (ai_score is null or ai_score between 0 and 10),
  -- [{criterion, ok, note}]
  ai_checks           jsonb not null default '[]'::jsonb,
  ai_summary          text check (ai_summary is null or char_length(ai_summary) <= 1000),
  ai_checked_at       timestamptz,
  ai_error            text check (ai_error is null or char_length(ai_error) <= 500),
  -- A mentor's decision overrides the AI's.
  reviewed_by         uuid references auth.users (id) on delete set null,
  reviewed_at         timestamptz,
  review_note         text check (review_note is null or char_length(review_note) <= 1000),
  created_at          timestamptz not null default now(),
  unique (assignment_id, member_id)
);
create index if not exists st_submissions_member_idx on st_submissions (member_id);
create index if not exists st_submissions_company_idx on st_submissions (company_id, status);
create index if not exists st_submissions_checking_idx on st_submissions (submitted_at) where status = 'ai_checking';

-- ── RLS ────────────────────────────────────────────────────────────────
alter table st_assignments enable row level security;
alter table st_submissions enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies where policyname = 'st_assignments_studio') then
    create policy st_assignments_studio on st_assignments for all to authenticated
      using (company_id = (select get_current_company_id()) and (select is_current_user_active()))
      with check (company_id = (select get_current_company_id()) and (select is_current_user_active())
                  and exists (select 1 from st_batches b where b.id = batch_id and b.company_id = st_assignments.company_id)
                  and (mission_id is null or exists (select 1 from st_missions m where m.id = mission_id
                                                     and m.batch_id = st_assignments.batch_id)));
  end if;
  if not exists (select 1 from pg_policies where policyname = 'st_submissions_studio') then
    create policy st_submissions_studio on st_submissions for all to authenticated
      using (company_id = (select get_current_company_id()) and (select is_current_user_active()))
      with check (company_id = (select get_current_company_id()) and (select is_current_user_active())
                  and exists (select 1 from st_assignments a join st_members m on m.batch_id = a.batch_id
                               where a.id = assignment_id and m.id = member_id and a.company_id = st_submissions.company_id));
  end if;
end $$;

grant select, insert, update, delete on st_assignments, st_submissions to authenticated, service_role;

-- ── Part 3 seam: who still owes an assignment ──────────────────────────
-- For WhatsApp reminders (part 3): the members of the assignment's batch who
-- have not sent it, or were asked to redo it, with their phone and first name.
-- Server-only: never granted to a signed-in user and never sent to a student.
create or replace function st_assignment_pending(p_assignment uuid)
returns table (member_id uuid, first_name text, phone text, state text)
language sql
stable
set search_path = public
as $$
  select m.id, split_part(trim(m.name), ' ', 1), m.phone_norm,
         case when s.id is null then 'not_sent' else 'needs_redo' end
    from st_assignments a
    join st_members m on m.batch_id = a.batch_id and m.archived_at is null
    left join st_submissions s on s.assignment_id = a.id and s.member_id = m.id
   where a.id = p_assignment
     and (s.id is null or s.status = 'needs_redo')
   order by m.name
$$;
revoke all on function st_assignment_pending(uuid) from public, anon, authenticated;
grant execute on function st_assignment_pending(uuid) to service_role;
