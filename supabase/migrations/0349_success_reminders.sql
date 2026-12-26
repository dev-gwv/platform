-- 0349: WhatsApp reminders to Success Tracker students, from the studio's own
-- number through WasenderAPI (part 3 of the Success Tracker; owner, 26 Dec:
-- "Build student reminders").
--
-- Claimed 26 Dec 2026; the body follows in the same number (migrate.sh skips a
-- header-only file without recording it, 0314).
--
-- Rules, in the owner's file: docs/decisions/success-tracker.md ("WhatsApp
-- reminders"). In short: three reminders (the live class is today, an
-- assignment is still to send, two classes missed), pressed by the admin or,
-- per batch and OFF until switched on, sent by themselves; always one at a
-- time on the studio's shared pause, after crew messages and follow-ups.
--
-- Nothing here changes a function from 0324, 0326, 0327 or 0344: the tracker's
-- database tests run those files again after this one.

-- ── what a batch has switched on, and who has opted out ───────────────
-- Its own column, not a key inside `settings`: settings are saved whole, and
-- a page from before today would wipe a key it does not know.
alter table st_batches add column if not exists reminders jsonb not null default '{}'::jsonb;
-- The hourly look for "the day before it is due" and "two classes missed".
alter table st_batches add column if not exists reminders_checked_at timestamptz;

alter table st_members add column if not exists no_reminders_at timestamptz;
alter table st_members add column if not exists no_reminders_by text;
do $$ begin
  alter table st_members add constraint st_members_no_reminders_by_check
    check (no_reminders_by is null or no_reminders_by in ('student', 'admin'));
exception when duplicate_object then null; end $$;
-- A reply is matched to the studio's students by its number.
create index if not exists st_members_company_phone_idx on st_members (company_id, phone_norm) where phone_norm is not null;

-- ── the queue, and the record of what went ────────────────────────────
create table if not exists st_reminders (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references companies (id) on delete cascade,
  batch_id      uuid not null references st_batches (id) on delete cascade,
  member_id     uuid not null references st_members (id) on delete cascade,
  kind          text not null check (kind in ('class', 'assignment', 'at_risk')),
  -- Set null, not cascade: a mission removed or an automatic assignment
  -- replaced must not take with it the proof of who was reminded today.
  mission_id    uuid references st_missions (id) on delete set null,
  assignment_id uuid references st_assignments (id) on delete set null,
  -- class: the live time the words were written for. A class that moved is another target.
  target_at     timestamptz,
  dedupe_key    text not null check (char_length(dedupe_key) between 1 and 200),
  -- What was shown before Send; the words are made again the moment it goes, and kept here.
  body          text not null check (char_length(body) between 1 and 2000),
  status        text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'skipped', 'cancelled')),
  attempts      int not null default 0,
  error         text,
  wa_message_id text,
  send_after    timestamptz not null default now(),
  -- A reminder that could not go in time is not sent late.
  expires_at    timestamptz not null,
  sent_at       timestamptz,
  -- Who pressed Send; null = it went by itself.
  created_by    uuid,
  created_at    timestamptz not null default now(),
  unique (member_id, dedupe_key)
);
create index if not exists st_reminders_due_idx on st_reminders (company_id, send_after) where status = 'queued';
create index if not exists st_reminders_batch_idx on st_reminders (batch_id, created_at desc);
create index if not exists st_reminders_day_idx on st_reminders (company_id, created_at);
create index if not exists st_reminders_mission_idx on st_reminders (mission_id) where mission_id is not null;
create index if not exists st_reminders_assignment_idx on st_reminders (assignment_id) where assignment_id is not null;

-- The words carry a student's first name and their own link into the app, so
-- no login reads this table: only the server does, after its own check of who
-- is asking (the Success Tracker's module and the batch's studio).
alter table st_reminders enable row level security;
revoke all on st_reminders from public, anon, authenticated;
grant select, insert, update, delete on st_reminders to service_role;

-- ── one reminder, when the studio's pause is over ─────────────────────
-- Modelled on crm_sequence_sends_claim_paced (0346): at most ONE row a call,
-- so the only row a process holds in 'sending' is the one in its hand.
--   * A number that has sent nothing yet has no next_send_at: that is "free".
--   * The studio's row is locked, so two API processes (a rolling deploy)
--     cannot each take one inside one pause.
--   * A pressed reminder goes at any hour for two hours after the press;
--     anything else only between 8 am and 9 pm India time.
--   * The one that expires soonest goes first: a class reminder dies when the
--     class starts, so it must not wait behind an assignment's.
create or replace function st_reminders_claim()
returns setof st_reminders
language plpgsql
security definer
set search_path = public
as $$
declare
  v_w    record;
  v_row  st_reminders;
  v_hour int := extract(hour from now() at time zone 'Asia/Kolkata');
begin
  for v_w in
    select w.company_id, w.crew_gap_min_s as lo, w.crew_gap_max_s as hi
      from company_whatsapp w
     where w.provider = 'wasender' and w.status = 'connected'
       and coalesce(w.next_send_at, '-infinity'::timestamptz) <= now()
       and company_can_wasender(w.company_id)
       and exists (select 1 from st_reminders q
                    where q.company_id = w.company_id and q.status = 'queued'
                      and q.send_after <= now() and q.expires_at > now()
                      and ((q.created_by is not null and q.created_at > now() - interval '2 hours') or v_hour between 8 and 20))
     order by w.next_send_at nulls first
     limit 1
       for update of w skip locked
  loop
    update st_reminders r
       set status = 'sending', attempts = r.attempts + 1
     where r.id = (select q.id from st_reminders q
                    where q.company_id = v_w.company_id and q.status = 'queued'
                      and q.send_after <= now() and q.expires_at > now()
                      and ((q.created_by is not null and q.created_at > now() - interval '2 hours') or v_hour between 8 and 20)
                    order by q.expires_at, (q.created_by is null), q.created_at
                    limit 1 for update skip locked)
       and r.status = 'queued'
    returning r.* into v_row;
    if v_row.id is null then continue; end if;
    update company_whatsapp
       set next_send_at = now() + make_interval(secs => v_w.lo + floor(random() * (v_w.hi - v_w.lo + 1)))
     where company_id = v_w.company_id;
    return next v_row;
  end loop;
end;
$$;
revoke all on function st_reminders_claim() from public, anon, authenticated;
grant execute on function st_reminders_claim() to service_role;
