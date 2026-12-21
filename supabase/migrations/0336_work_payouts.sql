-- 0336: a crew payout can belong to a project and a piece of work (an editor's payout). Claimed 21 Dec.
--
-- Owner, 21 Dec: "When we are assigning any editing to any editor in the
-- post-production, there should be an option to add the payout as well ...
-- In the finance section, all the crew payouts should be visible ... If they
-- have to add any crew payout additionally, there should be an option at the
-- relevant places." Shoot payouts live on the booking (team_assignment_slots,
-- 0233); everything else was a bare team_payouts row with only a period. Now a
-- team_payouts row may name its project and its deliverable, so Give work can
-- set the editor's payout and Money -> Crew payouts lists it with the shoots.
--
--   team_payouts.project_id      the project it is for (null = general)
--   team_payouts.deliverable_id  the piece of work (Wedding Teaser), if any
--   0063's one-payout-per-period rule now covers only payouts with no project
--
-- create_team_payout is 0059's body (the only one) with two more arguments
-- and a check that the person and project are this studio's. The argument
-- list changes, so the old one is dropped first. Safe to run twice.

alter table team_payouts
  add column if not exists project_id uuid references projects (id) on delete set null,
  add column if not exists deliverable_id uuid references deliverables (id) on delete set null;
create index if not exists team_payouts_project_idx on team_payouts (project_id) where project_id is not null;
create index if not exists team_payouts_deliverable_idx on team_payouts (deliverable_id) where deliverable_id is not null;

-- 0063 allowed one payout per person per period -- right for a month's pay
-- entered twice, wrong for work: two edits given to one editor on one day
-- each carry a payout. The rule now covers only payouts with no project.
drop index if exists team_payouts_user_period_uidx;
create unique index if not exists team_payouts_user_period_uidx on team_payouts (company_id, user_id, period_start, period_end)
  where project_id is null and deliverable_id is null;

drop function if exists create_team_payout(uuid, numeric, date, date, text, text, text);
create or replace function create_team_payout(
  p_user_id        uuid,
  p_amount         numeric,
  p_period_start   date,
  p_period_end     date,
  p_payment_mode   text default null,
  p_reference      text default null,
  p_notes          text default null,
  p_project_id     uuid default null,
  p_deliverable_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company uuid := get_current_company_id();
  v_id      uuid;
  v_project uuid := p_project_id;
begin
  if v_company is null or not is_current_user_active() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from users where user_id = p_user_id and company_id = v_company) then
    raise exception 'That person is not on your team.' using errcode = 'P0002';
  end if;
  if p_deliverable_id is not null then
    select d.project_id into v_project from deliverables d where d.id = p_deliverable_id and d.company_id = v_company;
    if v_project is null then raise exception 'That work was not found.' using errcode = 'P0002'; end if;
  end if;
  if v_project is not null and not exists (select 1 from projects where id = v_project and company_id = v_company) then
    raise exception 'That project was not found.' using errcode = 'P0002';
  end if;

  insert into team_payouts (company_id, user_id, amount, period_start, period_end, payment_mode, reference, notes, created_by,
                            project_id, deliverable_id)
  values (v_company, p_user_id, p_amount, p_period_start, p_period_end, p_payment_mode, p_reference, p_notes, auth.uid(),
          v_project, p_deliverable_id)
  returning id into v_id;

  return v_id;
end;
$$;
revoke all on function create_team_payout(uuid, numeric, date, date, text, text, text, uuid, uuid) from public, anon;
grant execute on function create_team_payout(uuid, numeric, date, date, text, text, text, uuid, uuid) to authenticated;
