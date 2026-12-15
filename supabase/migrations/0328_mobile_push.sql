-- 0328: what a native phone app needs from the API (owner, 15 Dec).
--
-- "Does the backend API work for a mobile app?" It does -- bearer tokens with
-- the refresh token in the body, JSON, multipart uploads -- except for three
-- things, added here and in the API:
--   * Push notifications. Each phone's Firebase token is kept per person
--     (device_tokens). Every bell notification (notifications, 0015) is queued
--     for push (push_outbox) by a trigger and sent by the API through Firebase
--     Cloud Messaging, which reaches Android and, through Firebase, iPhones.
--     Only a person with a phone registered is queued, so nothing grows for
--     the web-only studios.
--   * The oldest app version that may still talk to the API, per platform
--     (platform_settings.app_min_version_*): an older app gets 426 with the
--     update link, so a change to the API never silently breaks a phone that
--     has not updated.
--   * Google sign-in from the app (more client ids) is an env setting, no
--     migration.
-- Service-only. Safe to run twice.

create table if not exists device_tokens (
  id           uuid primary key default gen_random_uuid(),
  -- The login (auth.users) the bell rings for, and the studio it was signed into.
  user_uid     uuid not null references auth.users (id) on delete cascade,
  company_id   uuid not null references companies (id) on delete cascade,
  platform     text not null check (platform in ('android', 'ios')),
  -- Firebase's registration token for this install. One row per token: a
  -- phone that signs into another studio or login takes the token with it.
  token        text not null unique check (char_length(token) between 20 and 4096),
  app_version  text check (app_version is null or app_version ~ '^\d{1,4}(\.\d{1,4}){0,3}$'),
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  -- Firebase said the token is gone (app removed, data cleared): never sent again.
  disabled_at  timestamptz
);
create index if not exists device_tokens_user_idx on device_tokens (user_uid, company_id) where disabled_at is null;

alter table device_tokens enable row level security;
revoke all on device_tokens from public, anon, authenticated;
grant select, insert, update, delete on device_tokens to service_role;

create table if not exists push_outbox (
  id              uuid primary key default gen_random_uuid(),
  notification_id uuid not null unique references notifications (id) on delete cascade,
  status          text not null default 'queued' check (status in ('queued', 'sent', 'failed', 'skipped')),
  attempts        int not null default 0,
  last_error      text,
  -- When a sender last took it: another sender leaves it alone for a minute.
  tried_at        timestamptz,
  created_at      timestamptz not null default now(),
  sent_at         timestamptz
);
create index if not exists push_outbox_queued_idx on push_outbox (created_at) where status = 'queued';

alter table push_outbox enable row level security;
revoke all on push_outbox from public, anon, authenticated;
grant select, insert, update, delete on push_outbox to service_role;

-- A new bell notification for someone with a phone registered waits for push,
-- and the API is told at once (LISTEN push_outbox). Never stops the notification.
create or replace function notifications_queue_push() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from device_tokens d
              where d.user_uid = new.recipient_uid and d.company_id = new.company_id and d.disabled_at is null) then
    insert into push_outbox (notification_id) values (new.id) on conflict (notification_id) do nothing;
    perform pg_notify('push_outbox', new.id::text);
  end if;
  return new;
exception when others then
  return new;
end $$;

drop trigger if exists notifications_push on notifications;
create trigger notifications_push after insert on notifications for each row execute function notifications_queue_push();

-- The oldest app version allowed, per platform, and where to update. Null = no check.
alter table platform_settings add column if not exists app_min_version_android text;
alter table platform_settings add column if not exists app_min_version_ios     text;
alter table platform_settings add column if not exists app_update_url_android  text;
alter table platform_settings add column if not exists app_update_url_ios      text;

do $$ begin
  alter table platform_settings add constraint platform_settings_app_min_versions_check check (
    (app_min_version_android is null or app_min_version_android ~ '^\d{1,4}(\.\d{1,4}){0,3}$') and
    (app_min_version_ios     is null or app_min_version_ios     ~ '^\d{1,4}(\.\d{1,4}){0,3}$'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table platform_settings add constraint platform_settings_app_update_urls_check check (
    (app_update_url_android is null or app_update_url_android ~ '^https://') and
    (app_update_url_ios     is null or app_update_url_ios     ~ '^https://'));
exception when duplicate_object then null; end $$;
