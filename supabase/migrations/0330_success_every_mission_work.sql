-- 0330: Success Tracker -- every mission carries an assignment, any file or link. Claimed 15 Dec.
--
-- The owner opened a student's mission and found nowhere to send work: a
-- weekly assignment existed only once an admin wrote one by hand. Now every
-- mission has one from the moment it is made, open to whatever the student
-- has -- photos or screenshots, a PDF, a link (YouTube, Google Drive or any
-- page) and a note. The admin can still rewrite it (title, what to send, the
-- criteria the AI checks) from the Missions tab; nothing here touches an
-- assignment someone already wrote.
--
--   st_default_assignment()  after insert on st_missions: the mission's
--                            assignment, unless one is already there
--   backfill                 the same for every mission made before this
--
-- Which files and links count is the API's and @ipc/domain's (videoLink);
-- the table already allows any link text. Points follow (1,000 a mission:
-- the assignment's 500 + up to 100 counts once a mission has one).
--
--   st_assignments.auto     true on one made here and never edited; an admin
--                           who writes the mission's assignment replaces it
--                           (while nobody has sent to it), an edit clears it
--
-- Safe to run twice: add column if not exists, create or replace, the
-- trigger dropped first, the backfill skips missions that have an assignment.

alter table st_assignments add column if not exists auto boolean not null default false;

create or replace function st_default_assignment()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  insert into st_assignments (company_id, batch_id, mission_id, kind, title, instructions,
                              photos_min, photos_max, link_rule, text_rule, auto)
  values (new.company_id, new.batch_id, new.id, 'weekly', 'Mission ' || new.number || ' assignment',
          'Send your work for this mission: photos or screenshots, a PDF, or a link (YouTube, Google Drive or any page), with a short note on what you did.',
          0, 10, 'optional', 'optional', true)
  on conflict (mission_id) where mission_id is not null do nothing;
  return new;
end
$$;
revoke all on function st_default_assignment() from public, anon;

drop trigger if exists st_missions_default_assignment on st_missions;
create trigger st_missions_default_assignment
  after insert on st_missions
  for each row execute function st_default_assignment();

insert into st_assignments (company_id, batch_id, mission_id, kind, title, instructions,
                            photos_min, photos_max, link_rule, text_rule, auto)
select m.company_id, m.batch_id, m.id, 'weekly', 'Mission ' || m.number || ' assignment',
       'Send your work for this mission: photos or screenshots, a PDF, or a link (YouTube, Google Drive or any page), with a short note on what you did.',
       0, 10, 'optional', 'optional', true
  from st_missions m
 where not exists (select 1 from st_assignments a where a.mission_id = m.id)
on conflict (mission_id) where mission_id is not null do nothing;
