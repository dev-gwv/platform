-- 0345: the AI brain (owner, 21 and 23 Dec).
--
-- One page where whoever runs the studio asks about it in their own words
-- ("which project is losing money?") and gives it work ("give the reel to
-- Kavya"). Safe to run twice.
--
--   * studio_ai: a studio's own AI account (Claude, ChatGPT, Gemini ...). The
--     key is sealed by the API (lib/secret-box) before it gets here, and only
--     its last four characters can ever be shown again.
--   * studio_api_keys: Studio AutoPilot API keys a studio makes for ChatGPT or
--     Claude. Only the SHA-256 is kept. A key acts as the person who made it,
--     so it sees what they see and stops when they leave.
--   * brain_threads / brain_messages: the conversations. A person's own; not
--     the studio's.
--   * brain_usage: one row a question, kept when its chat is deleted: the limits
--     and what the platform paid are counted here, never from the chats.
--   * brain_actions: everything the brain or a key was asked to do, with what
--     the person was shown before they pressed Confirm.
--   * platform_settings: the brain on the platform's own Claude key costs the
--     platform money, so it has a switch, questions a studio a day, and a
--     ceiling in US dollars a day for all studios together.
--
-- Every table is reached by the API's service role alone, after its own check
-- of who is asking; RLS is on with no policy, so nothing else can read them.

create table if not exists studio_ai (
  company_id  uuid primary key references companies(id) on delete cascade,
  provider    text not null check (provider in ('claude', 'openai', 'gemini', 'openrouter', 'groq', 'deepseek')),
  model       text not null check (model ~ '^[A-Za-z0-9._/:@-]{1,120}$'),
  key_sealed  text not null,
  key_hint    text not null check (char_length(key_hint) <= 8),
  -- Off keeps the key but answers on the platform's.
  is_on       boolean not null default true,
  last_error  text,
  last_error_at timestamptz,
  updated_by  uuid references users(user_id) on delete set null,
  updated_at  timestamptz not null default now()
);

create table if not exists studio_api_keys (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references companies(id) on delete cascade,
  user_id      uuid not null references users(user_id) on delete cascade,
  name         text not null check (char_length(name) between 1 and 60),
  key_hash     text not null unique,
  key_hint     text not null,
  -- False: it can look. True: it can also do the few things the brain can do.
  can_act      boolean not null default false,
  uses         integer not null default 0,
  last_used_at timestamptz,
  created_at   timestamptz not null default now(),
  revoked_at   timestamptz
);
create index if not exists studio_api_keys_company on studio_api_keys (company_id, created_at desc);

create table if not exists brain_threads (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  user_id    uuid not null references users(user_id) on delete cascade,
  title      text not null check (char_length(title) between 1 and 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists brain_threads_mine on brain_threads (user_id, updated_at desc);

create table if not exists brain_messages (
  id            uuid primary key default gen_random_uuid(),
  thread_id     uuid not null references brain_threads(id) on delete cascade,
  company_id    uuid not null references companies(id) on delete cascade,
  role          text not null check (role in ('user', 'assistant')),
  text          text not null default '',
  -- What it looked at, in the words the person saw ("Looking at project profit").
  steps         jsonb not null default '[]'::jsonb,
  status        text not null default 'done' check (status in ('working', 'done', 'failed')),
  error         text,
  provider      text,
  model         text,
  own_key       boolean not null default false,
  input_tokens  integer not null default 0,
  output_tokens integer not null default 0,
  created_at    timestamptz not null default now()
);
create index if not exists brain_messages_thread on brain_messages (thread_id, created_at);

create table if not exists brain_usage (
  -- The answer's id; the answer itself may be gone.
  answer_id   uuid primary key,
  company_id  uuid not null references companies(id) on delete cascade,
  user_id     uuid not null,
  own_key     boolean not null,
  -- What the platform paid, in millionths of a dollar; 0 on a studio's own key.
  cost_micros bigint not null default 0,
  started_at  timestamptz not null default now(),
  -- Null while the answer is being written.
  ended_at    timestamptz
);
create index if not exists brain_usage_company_day on brain_usage (company_id, started_at);
create index if not exists brain_usage_day on brain_usage (started_at);
create index if not exists brain_usage_open on brain_usage (user_id) where ended_at is null;

create table if not exists brain_actions (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references companies(id) on delete cascade,
  user_id     uuid not null references users(user_id) on delete cascade,
  message_id  uuid references brain_messages(id) on delete cascade,
  api_key_id  uuid references studio_api_keys(id) on delete set null,
  tool        text not null,
  args        jsonb not null,
  title       text not null,
  lines       jsonb not null default '[]'::jsonb,
  status      text not null default 'proposed' check (status in ('proposed', 'running', 'done', 'failed', 'cancelled')),
  result      text,
  created_at  timestamptz not null default now(),
  decided_at  timestamptz
);
create index if not exists brain_actions_message on brain_actions (message_id);
create index if not exists brain_actions_company on brain_actions (company_id, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['studio_ai', 'studio_api_keys', 'brain_threads', 'brain_messages', 'brain_usage', 'brain_actions'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on %I to service_role', t);
  end loop;
end $$;

alter table platform_settings
  add column if not exists brain_enabled boolean not null default true,
  add column if not exists brain_model text not null default 'claude-opus-5-6'
    check (brain_model ~ '^[A-Za-z0-9._-]{1,80}$'),
  add column if not exists brain_daily_questions integer not null default 20
    check (brain_daily_questions between 0 and 1000),
  add column if not exists brain_daily_usd numeric(8,2) not null default 10
    check (brain_daily_usd between 0 and 10000);

-- What today (India) has used: this studio's questions on the platform's key,
-- its questions on its own key, and the platform's own spend.
create or replace function brain_used_today(p_company uuid)
returns table (platform_questions integer, own_questions integer, platform_micros bigint)
language sql
stable
security definer
set search_path = public
as $$
  with d as (select date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata' as start)
  select
    (select count(*)::int from brain_usage u, d where u.company_id = p_company and not u.own_key and u.started_at >= d.start),
    (select count(*)::int from brain_usage u, d where u.company_id = p_company and u.own_key and u.started_at >= d.start),
    (select coalesce(sum(u.cost_micros), 0)::bigint from brain_usage u, d where u.started_at >= d.start)
$$;
revoke all on function brain_used_today(uuid) from public, anon, authenticated;
grant execute on function brain_used_today(uuid) to service_role;
