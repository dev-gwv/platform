-- 0341: a studio with no Facebook page connected is reminded in the bell, six times, then never again. Claimed 22 Dec.
--
-- Owner, 22 Dec: "If they have not connected to the Facebook leads, they
-- should also get at least 5 to 7 notifications to connect it to Facebook."
--
--   facebook_connect_nudges   how many a studio has had, and when the last went
--
-- run_facebook_connect_cron() (the hourly tick) tells the studio's owner, from
-- 10 am to 8 pm in India: the first once the studio is two days old, then 3,
-- 4, 6, 8 and 10 days apart -- six over about a month, each in its own words.
-- It stops the moment a page brings leads, and never writes to a studio whose
-- plan has ended. Disconnecting later does not start it again. Bell only: the
-- type is not one alert_email_due() emails. Safe to run twice.

create table if not exists facebook_connect_nudges (
  company_id uuid primary key references companies (id) on delete cascade,
  sent       int not null default 0 check (sent between 0 and 6),
  last_at    timestamptz not null default now()
);
-- Server only: no policy, no grant.
alter table facebook_connect_nudges enable row level security;
revoke all on facebook_connect_nudges from public, anon, authenticated;

create or replace function run_facebook_connect_cron(p_dry_run boolean default false, p_now timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hour   int := extract(hour from p_now at time zone 'Asia/Kolkata');
  -- Days to wait before the 2nd, 3rd ... 6th.
  v_gap    int[] := array[3, 4, 6, 8, 10];
  v_title  text[] := array[
    'Connect with Facebook to get your leads here',
    'Your Facebook ad leads can come in by themselves',
    'Still copying leads from Facebook?',
    'Answer a Facebook lead in minutes',
    'Know which ad brought the booking',
    'Last reminder: connect with Facebook'];
  v_body   text[] := array[
    'Connect once. Every lead from your Facebook and Instagram ad forms lands in Leads.',
    'No downloading lists: each lead arrives with its name, number and answers.',
    'Connect your Facebook page and the copying stops. It takes about two minutes.',
    'A connected page puts the lead in front of you as soon as the form is sent.',
    'Leads from Facebook carry their source, so Reports shows what your ads bring in.',
    'You can always do it later in Settings, under Lead sources.'];
  v_due    int := 0;
  v_made   int := 0;
  r        record;
begin
  if v_hour >= 10 and v_hour < 20 then
    for r in
      select c.id, c.owner_user_id, coalesce(n.sent, 0) as sent
        from companies c
        join users u on u.user_id = c.owner_user_id and u.deleted_at is null and coalesce(u.status, 'active') = 'active'
        left join facebook_connect_nudges n on n.company_id = c.id
       where coalesce(n.sent, 0) < 6
         and case when coalesce(n.sent, 0) = 0 then c.created_at <= p_now - interval '2 days'
                  else n.last_at <= p_now - make_interval(days => v_gap[n.sent]) end
         and coalesce(company_access_until(c.plan_expiry, c.grandfathered_until, c.grace_until) > p_now, false)
         and not exists (select 1 from fb_pages f where f.company_id = c.id and f.webhook_subscribed)
    loop
      v_due := v_due + 1;
      if not p_dry_run then
        if create_notification(
             r.id, r.owner_user_id, 'facebook_connect',
             v_title[r.sent + 1], v_body[r.sent + 1],
             'facebook_connect:' || r.id || ':' || (r.sent + 1),
             null, null, 'info', '/lead-sources', '{}'::jsonb) then
          v_made := v_made + 1;
        end if;
        insert into facebook_connect_nudges (company_id, sent, last_at) values (r.id, r.sent + 1, p_now)
        on conflict (company_id) do update set sent = excluded.sent, last_at = excluded.last_at;
      end if;
    end loop;
  end if;
  return jsonb_build_object('dry_run', p_dry_run, 'due', v_due, 'notifications_created', v_made);
end;
$$;
revoke all on function run_facebook_connect_cron(boolean, timestamptz) from public, anon, authenticated;
grant execute on function run_facebook_connect_cron(boolean, timestamptz) to service_role;
