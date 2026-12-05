-- 0319: a Google Sheet of sales, access and support calls (owner, 5 Dec).
--
-- "An automation that tracks all the sales and access that I have given to
-- people through my account ... connect to a google sheet where only sales and
-- access given through my account will be recorded. We can also track the
-- support calls too in that sheet." The owner chose an Apps Script in his own
-- sheet: the API posts rows to the script's web app address with a shared
-- secret, and the script writes them. No Google key is held here.
--
-- Two tabs:
--   * Sales & access: one row per action a tracked account takes in Studio
--     Access Manager (give plan, extend, custom expiry, revoke, gallery photos,
--     Diamond, offers, wallet credit, new studio). Fed by a trigger on
--     audit_logs, so whatever records an action records its row; only actors
--     whose email is in sheet_track_emails count.
--   * Support calls: one row per ticket, written again whenever it changes.
--
-- Rows wait in sheet_outbox and are sent on the five-minute messages tick.
-- Everything starts off. Service-only. Safe to run twice.

alter table platform_settings add column if not exists sheet_on          boolean not null default false;
alter table platform_settings add column if not exists sheet_hook_url    text;
alter table platform_settings add column if not exists sheet_hook_secret text;
alter table platform_settings add column if not exists sheet_track_emails text[] not null default '{solankiharsh0217@gmail.com}';
alter table platform_settings add column if not exists sheet_checked_at  timestamptz;
alter table platform_settings add column if not exists sheet_error       text;

do $$ begin
  alter table platform_settings add constraint platform_settings_sheet_hook_url_check
    check (sheet_hook_url is null or sheet_hook_url ~ '^https://script\.google(usercontent)?\.com/');
exception when duplicate_object then null; end $$;

create table if not exists sheet_outbox (
  id         uuid primary key default gen_random_uuid(),
  tab        text not null check (tab in ('sales', 'support')),
  -- The audit row (sales) or the ticket (support): one sheet row each.
  ref        uuid not null,
  status     text not null default 'queued' check (status in ('queued', 'sent', 'failed')),
  attempts   int not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at    timestamptz,
  unique (tab, ref)
);
create index if not exists sheet_outbox_queued_idx on sheet_outbox (created_at) where status = 'queued';

alter table sheet_outbox enable row level security;
revoke all on sheet_outbox from public, anon, authenticated;
grant select, insert, update, delete on sheet_outbox to service_role;

-- The actions that are a sale or access given.
create or replace function sheet_sales_action(p_action text) returns boolean
language sql immutable as $$
  select p_action in (
    'platform.plan_assign', 'platform.plan_until', 'platform.plan_extend', 'platform.plan_custom',
    'platform.plan_expire', 'platform.plan_trial', 'platform.gallery_photos', 'platform.diamond_grant',
    'platform.diamond_revoke', 'platform.offers_made', 'platform.wallet_credit', 'platform.studio_create',
    'platform.payment_credit')
$$;

-- An action by a tracked account waits for the sheet. Never stops the action.
create or replace function sheet_queue_sale() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if sheet_sales_action(new.action) and exists (
       select 1 from auth.users u, platform_settings s
        where u.id = new.actor_user_id and lower(u.email) = any (select lower(e) from unnest(s.sheet_track_emails) e)) then
    insert into sheet_outbox (tab, ref) values ('sales', new.id) on conflict (tab, ref) do nothing;
  end if;
  return new;
exception when others then
  return new;
end $$;

drop trigger if exists audit_logs_sheet on audit_logs;
create trigger audit_logs_sheet after insert on audit_logs for each row execute function sheet_queue_sale();

-- A ticket that changes is written again.
create or replace function sheet_queue_ticket() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into sheet_outbox (tab, ref) values ('support', new.id)
  on conflict (tab, ref) do update set status = 'queued', attempts = 0, last_error = null, updated_at = now();
  return new;
exception when others then
  return new;
end $$;

drop trigger if exists support_tickets_sheet on support_tickets;
create trigger support_tickets_sheet after insert or update on support_tickets for each row execute function sheet_queue_ticket();
