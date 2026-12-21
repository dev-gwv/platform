-- 0340: a follow-up set by a lead workflow or automation lands at 10 am India time on the right day. Claimed 21 Dec.
--
-- "Set the follow-up in N days" (a workflow action, crm_workflow_do_action,
-- and an automation rule, crm_apply_automations) worked the day out with
-- date_trunc('day', now()) -- the server's UTC day -- and added 10 hours of
-- UTC. So the call landed at 3:30 pm, not 10 am, and between midnight and
-- 5:30 am in India (still the day before in UTC) it landed a day early: a
-- hot lead marked at 1 am was due "tomorrow" that same day. Found by
-- lead-pages.test.ts, which failed only in that window.
--
-- Now: India's date, plus the days, at 10:00 in India -- the way the
-- sequence sender has always placed a step (0202). Both bodies are copied
-- from their latest definitions (0134 and 0036); only that line changed.
-- The arguments are unchanged, so the grants stay. Safe to run twice.

create or replace function crm_workflow_do_action(p_lead crm_leads, p_cfg jsonb, p_wf crm_workflows)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_action text := p_cfg->>'action';
  v_title text;
  v_cadence uuid;
  v_step crm_cadence_steps;
  v_next timestamptz;
  v_stage crm_pipeline_stages;
  v_user uuid;
  v_key text;
  v_role_user uuid;
  v_roles text[];
begin
  if v_action = 'assign_to' then
    update crm_leads set assigned_to = nullif(p_cfg->>'user_id', '')::uuid where id = p_lead.id;
  elsif v_action = 'set_follow_up_days' then
    update crm_leads
       set follow_up_at = (((now() at time zone 'Asia/Kolkata')::date + coalesce((p_cfg->>'days')::int, 1)) + time '10:00') at time zone 'Asia/Kolkata'
     where id = p_lead.id;
  elsif v_action = 'mark_hot' then
    update crm_leads set is_hot = true where id = p_lead.id;
  elsif v_action = 'add_note' then
    update crm_leads
       set notes = nullif(trim(coalesce(notes, '') || chr(10) || coalesce(p_cfg->>'note', '')), '')
     where id = p_lead.id;
  elsif v_action in ('notify_assignee', 'notify_user') then
    v_title := coalesce(nullif(p_cfg->>'title', ''), p_wf.name || ': ' || coalesce(p_lead.name, p_lead.phone, 'a lead'));

    -- The cooldown window, as a bucket number. The dedupe key used to carry
    -- now()::date, which pinned every workflow to one notification per
    -- calendar day and made the seeded 2h / 72h / 168h cooldowns behave
    -- identically to 24h.
    -- A cooldown of 0 means "never suppress", so the key has to be unique per
    -- run. A clock reading is not: two actions in the same second round to the
    -- same whole-second bucket and the second one is silently dropped.
    v_key := 'crm_wf:' || p_wf.id::text || ':' || p_lead.id::text || ':'
             || case
                  when coalesce(p_wf.cooldown_hours, 0) <= 0 then gen_random_uuid()::text
                  else floor(extract(epoch from now()) / (p_wf.cooldown_hours * 3600))::bigint::text
                end
             || ':' || coalesce(p_cfg->>'step', '0');

    -- The person who owns the lead. notify_assignee can turn this off for a
    -- rule that is only meant to reach a manager; notify_user names someone
    -- explicitly and is never gated by it.
    v_user := case when v_action = 'notify_user' then nullif(p_cfg->>'user_id', '')::uuid else p_lead.assigned_to end;
    if v_user is not null and (v_action = 'notify_user' or coalesce(p_wf.notify_assignee, true)) then
      perform create_notification(
        p_lead.company_id, v_user, 'crm', v_title, nullif(p_cfg->>'note', ''),
        v_key, 'crm_lead', p_lead.id, p_wf.severity);
    end if;

    -- Whoever the rule routes to by role. 'admin' includes the owner: a
    -- super_admin who is told they are not an admin would be news to them.
    v_roles := coalesce(p_wf.notify_roles, '{}'::text[]);
    if 'admin' = any(v_roles) then v_roles := array_append(v_roles, 'super_admin'); end if;
    if coalesce(array_length(v_roles, 1), 0) > 0 then
      for v_role_user in
        select u.user_id from users u
         where u.company_id = p_lead.company_id
           and u.role::text = any(v_roles)
           and u.status = 'active'
           and (v_user is null or u.user_id <> v_user)
      loop
        perform create_notification(
          p_lead.company_id, v_role_user, 'crm', v_title, nullif(p_cfg->>'note', ''),
          v_key, 'crm_lead', p_lead.id, p_wf.severity);
      end loop;
    end if;
  elsif v_action = 'start_cadence' then
    v_cadence := nullif(p_cfg->>'cadence_id', '')::uuid;
    -- A cadence written for one stage or source should not be started on a
    -- lead from another just because a workflow fired. Nobody is watching the
    -- automatic path, so it skips rather than starting the wrong sequence.
    select s.* into v_step from crm_cadence_steps s
      join crm_cadences c on c.id = s.cadence_id
     where s.cadence_id = v_cadence and c.company_id = p_lead.company_id and c.is_active
       and crm_cadence_matches_lead(c, p_lead)
     order by s.step_no limit 1;
    if found then
      v_next := greatest(crm_cadence_step_time(now(), v_step.day_offset), now() + interval '5 minutes');
      insert into crm_lead_cadences (lead_id, company_id, cadence_id, step_no, next_at)
      values (p_lead.id, p_lead.company_id, v_cadence, v_step.step_no, v_next)
      on conflict (lead_id) do nothing;
      if found then update crm_leads set follow_up_at = v_next where id = p_lead.id; end if;
    end if;
  elsif v_action = 'set_stage' then
    select * into v_stage from crm_pipeline_stages where id = nullif(p_cfg->>'stage_id', '')::uuid and company_id = p_lead.company_id;
    if found and v_stage.pipeline_id = p_lead.pipeline_id then
      update crm_leads
         set stage_id = v_stage.id,
             lost_reason = case when v_stage.kind = 'lost' then coalesce(nullif(p_cfg->>'lost_reason', ''), lost_reason, 'Closed by workflow') else null end
       where id = p_lead.id;
    end if;
  elsif v_action = 'create_task' then
    insert into crm_activities (company_id, lead_id, type, subject, due_at, assigned_to, actor_id)
    values (p_lead.company_id, p_lead.id, 'task', coalesce(nullif(p_cfg->>'subject', ''), 'Follow up'),
            now() + make_interval(days => coalesce((p_cfg->>'days')::int, 0)),
            coalesce(nullif(p_cfg->>'user_id', '')::uuid, p_lead.assigned_to), null);
  elsif v_action = 'add_score' then
    update crm_leads set score_adjust = score_adjust + coalesce((p_cfg->>'points')::int, 0) where id = p_lead.id;
  elsif v_action = 'send_template' then
    if exists (select 1 from crm_templates t where t.id = nullif(p_cfg->>'template_id', '')::uuid and t.company_id = p_lead.company_id) then
      insert into crm_outbox (company_id, lead_id, template_id, channel)
      values (p_lead.company_id, p_lead.id, (p_cfg->>'template_id')::uuid, coalesce(nullif(p_cfg->>'channel', ''), 'whatsapp'));
    end if;
  else
    raise exception 'unknown workflow action %', v_action using errcode = '22023';
  end if;
  return v_action;
end;
$$;

create or replace function crm_apply_automations(p_lead_id uuid, p_trigger text, p_from_status text default null)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lead crm_leads;
  v_rule crm_automation_rules;
  v_applied int := 0;
  v_title text;
  v_cadence uuid;
  v_step crm_cadence_steps;
  v_next timestamptz;
begin
  select * into v_lead from crm_leads where id = p_lead_id;
  if not found then return 0; end if;

  for v_rule in
    select * from crm_automation_rules
    where company_id = v_lead.company_id and is_active and trigger = p_trigger
    order by created_at
  loop
    if not crm_rule_matches(v_rule.condition, v_lead, p_from_status) then continue; end if;

    if p_trigger = 'follow_up_overdue' then
      insert into crm_automation_runs (rule_id, lead_id) values (v_rule.id, v_lead.id)
      on conflict do nothing;
      if not found then continue; end if;
    end if;

    if v_rule.action = 'assign_to' then
      update crm_leads set assigned_to = nullif(v_rule.action_value->>'user_id', '')::uuid where id = v_lead.id;
    elsif v_rule.action = 'set_follow_up_days' then
      update crm_leads
         set follow_up_at = (((now() at time zone 'Asia/Kolkata')::date + coalesce((v_rule.action_value->>'days')::int, 1)) + time '10:00') at time zone 'Asia/Kolkata'
       where id = v_lead.id;
    elsif v_rule.action = 'mark_hot' then
      update crm_leads set is_hot = true where id = v_lead.id;
    elsif v_rule.action = 'add_note' then
      update crm_leads
         set notes = nullif(trim(coalesce(notes, '') || chr(10) || coalesce(v_rule.action_value->>'note', '')), '')
       where id = v_lead.id;
    elsif v_rule.action = 'notify_assignee' then
      if v_lead.assigned_to is not null then
        v_title := case p_trigger
          when 'lead_created' then 'New lead: ' || coalesce(v_lead.name, v_lead.phone, 'unnamed')
          when 'stage_changed' then coalesce(v_lead.name, v_lead.phone, 'A lead') || ' moved to ' || v_lead.status
          else 'Follow-up overdue: ' || coalesce(v_lead.name, v_lead.phone, 'unnamed') end;
        perform create_notification(
          v_lead.company_id, v_lead.assigned_to, 'crm', v_title,
          coalesce(v_rule.action_value->>'note', null),
          'crm_auto:' || v_rule.id::text || ':' || v_lead.id::text || ':' || p_trigger || ':' || current_date::text,
          'crm_lead', v_lead.id);
      end if;
    elsif v_rule.action = 'start_cadence' then
      -- Same as start_lead_cadence, without the caller checks: this runs from
      -- a trigger or the cron, as the definer.
      v_cadence := nullif(v_rule.action_value->>'cadence_id', '')::uuid;
      select * into v_step from crm_cadence_steps s
        join crm_cadences c on c.id = s.cadence_id
       where s.cadence_id = v_cadence and c.company_id = v_lead.company_id and c.is_active
       order by s.step_no limit 1;
      if found then
        v_next := greatest(crm_cadence_step_time(now(), v_step.day_offset), now() + interval '5 minutes');
        insert into crm_lead_cadences (lead_id, company_id, cadence_id, step_no, next_at)
        values (v_lead.id, v_lead.company_id, v_cadence, v_step.step_no, v_next)
        on conflict (lead_id) do nothing;
        if found then
          update crm_leads set follow_up_at = v_next where id = v_lead.id;
        end if;
      end if;
    end if;

    insert into crm_lead_events (company_id, lead_id, from_status, to_status, actor_id, note)
    values (v_lead.company_id, v_lead.id, null, null, null, 'automation: ' || v_rule.name);
    v_applied := v_applied + 1;
  end loop;
  return v_applied;
end;
$$;
