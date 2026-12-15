-- 0322: the Leads screen strip and pipeline (CRM step 1, owner-approved design 12 Dec):
-- a daily call target and a monthly booking goal on crm_settings. Claimed 12 Dec.
--
-- 1. crm_settings.daily_call_target (default 40) and monthly_booking_goal (null =
--    no goal yet): "My calls today 18 of 40" and "Goal ₹20L · 71%" on the strip.
-- 2. crm_working_days(from, to): the days after `from` up to `to` that are not a
--    Sunday. A lead is stuck when its stage has not changed for 2+ of them
--    (features/crm "Stuck leads"; mirrors workingDaysBetween in @ipc/domain).
-- 3. stage_changed_at also moves when only the stage moves. log_crm_lead_event
--    (0035) stamps it on a status change, so a move between two open stages left
--    it where it was and the lead would read as stuck after being moved on.
--
-- Safe to run twice: add column if not exists, create or replace with the same
-- argument lists, drop trigger if exists.

-- ── 1. Targets ─────────────────────────────────────────────────────────
alter table crm_settings add column if not exists daily_call_target int not null default 40;
alter table crm_settings add column if not exists monthly_booking_goal numeric(14, 2);

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'crm_settings_daily_call_target_range') then
    alter table crm_settings add constraint crm_settings_daily_call_target_range
      check (daily_call_target between 1 and 1000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'crm_settings_monthly_booking_goal_range') then
    alter table crm_settings add constraint crm_settings_monthly_booking_goal_range
      check (monthly_booking_goal is null or monthly_booking_goal between 1 and 1000000000);
  end if;
end $$;

-- ── 2. Working days (Sundays do not count) ─────────────────────────────
-- Closed form, so a count over every open lead costs no series per row:
-- the Sundays in (from, to] are the Sundays up to `to` less those up to
-- `from`, counted from a known Sunday (2 Jan 2000).
create or replace function crm_working_days(p_from date, p_to date)
returns int
language sql
immutable
parallel safe
as $$
  select case
    when p_from is null or p_to is null or p_to <= p_from then 0
    else (p_to - p_from)
         - (floor((p_to - date '2000-01-02')::numeric / 7) - floor((p_from - date '2000-01-02')::numeric / 7))::int
  end
$$;
grant execute on function crm_working_days(date, date) to authenticated, service_role;

-- ── 3. A move between stages is a move ─────────────────────────────────
create or replace function crm_leads_stamp_stage_move()
returns trigger
language plpgsql
as $$
begin
  if new.stage_id is distinct from old.stage_id then
    new.stage_changed_at := now();
  end if;
  return new;
end
$$;

drop trigger if exists crm_leads_stamp_stage_move on crm_leads;
create trigger crm_leads_stamp_stage_move before update of stage_id on crm_leads
  for each row execute function crm_leads_stamp_stage_move();
