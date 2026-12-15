-- 0329: what the store apps need from sign-in (owner, 15 Dec: "build its React Native app").
--
--   * Delete my account, from inside the app. Apple and Google both require it.
--     The request is kept here; the login stops working at once (password and
--     sessions gone, as revoke-demo.sh does) and the platform team removes the
--     data within 30 days, as the Data Deletion page has always promised. A
--     studio owner's request covers their studio's data too, so it is marked.
--   * A one-time link that opens the website already signed in (the app shows
--     the screens it has not rebuilt as the website). Only its SHA-256 is kept;
--     it works once, within two minutes, for the same login and studio.
-- Sign in with Apple needs no table: it signs in by email like Google.
-- Service-only. Safe to run twice.

create table if not exists account_deletion_requests (
  id          uuid primary key default gen_random_uuid(),
  user_uid    uuid not null,
  email       text,
  company_id  uuid references companies (id) on delete set null,
  studio_name text,
  -- The studio's owner asked: the studio's data is part of the request.
  is_owner    boolean not null default false,
  reason      text check (reason is null or char_length(reason) <= 500),
  source      text not null default 'app' check (source in ('app', 'web', 'email')),
  created_at  timestamptz not null default now(),
  done_at     timestamptz,
  done_note   text
);
create index if not exists account_deletion_requests_open_idx on account_deletion_requests (created_at) where done_at is null;

alter table account_deletion_requests enable row level security;
revoke all on account_deletion_requests from public, anon, authenticated;
grant select, insert, update, delete on account_deletion_requests to service_role;

create table if not exists web_handoff_codes (
  code_hash   text primary key,
  user_uid    uuid not null references auth.users (id) on delete cascade,
  next_path   text not null default '/dashboard' check (next_path ~ '^/[^/]' or next_path = '/'),
  expires_at  timestamptz not null,
  used_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists web_handoff_codes_expires_idx on web_handoff_codes (expires_at);

alter table web_handoff_codes enable row level security;
revoke all on web_handoff_codes from public, anon, authenticated;
grant select, insert, update, delete on web_handoff_codes to service_role;
