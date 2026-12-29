-- 0354: the Terms Designer (owner, 29 Dec: "a separate module, a separate tool
-- ... where they can just put their logo ... English and Hindi ... send directly
-- to WhatsApp ... or on email").
--
-- terms_designs: the studio's own documents, edited as often as it likes.
-- terms_design_sends: one row for each client it went to, with the words
-- FROZEN as they were sent -- editing the document later never changes what
-- somebody read or signed. Apart from project_terms_documents (0093): this
-- tool needs no project. Safe to run twice.

create table if not exists terms_designs (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null default get_current_company_id() references companies (id) on delete cascade,
  title       text not null check (char_length(trim(title)) between 1 and 160),
  doc         jsonb not null default '{}'::jsonb check (pg_column_size(doc) <= 200000),
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists terms_designs_company_idx on terms_designs (company_id, updated_at desc);
alter table terms_designs enable row level security;
drop policy if exists terms_designs_select on terms_designs;
create policy terms_designs_select on terms_designs
  for select to authenticated using (company_id = get_current_company_id() and is_current_user_active());
drop policy if exists terms_designs_insert on terms_designs;
create policy terms_designs_insert on terms_designs
  for insert to authenticated with check (company_id = get_current_company_id() and is_current_user_active());
drop policy if exists terms_designs_update on terms_designs;
create policy terms_designs_update on terms_designs
  for update to authenticated
  using (company_id = get_current_company_id() and is_current_user_active())
  with check (company_id = get_current_company_id() and is_current_user_active());
drop policy if exists terms_designs_delete on terms_designs;
create policy terms_designs_delete on terms_designs
  for delete to authenticated using (company_id = get_current_company_id() and is_current_user_active());
revoke all on terms_designs from public, anon, authenticated;
grant select, delete on terms_designs to authenticated;
grant insert (title, doc) on terms_designs to authenticated;
grant update (title, doc, updated_at) on terms_designs to authenticated;
grant all on terms_designs to service_role;

create table if not exists terms_design_sends (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references companies (id) on delete cascade,
  -- Set null: deleting the document never deletes what a client signed.
  design_id     uuid references terms_designs (id) on delete set null,
  -- The booking it is for, when there is one: it shows on that project's Terms tab.
  project_id    uuid references projects (id) on delete set null,
  -- One more person signing the same terms: the first person's copy.
  copy_of       uuid references terms_design_sends (id) on delete set null,
  number        int not null,
  token         text not null unique check (char_length(token) between 20 and 80),
  title         text not null,
  doc           jsonb not null,
  client_name   text not null check (char_length(trim(client_name)) between 1 and 120),
  client_phone  text,
  client_email  text,
  created_by    uuid,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null default now() + interval '14 days',
  emailed_at    timestamptz,
  email_error   text,
  views         int not null default 0,
  last_viewed_at timestamptz,
  signed_at     timestamptz,
  signed_name   text,
  signature     text check (signature is null or char_length(signature) <= 400000),
  signed_lang   text check (signed_lang is null or signed_lang in ('en', 'hi')),
  signed_ip     text,
  signed_agent  text,
  signed_here   boolean not null default false,
  -- sha-256 of the frozen words at the moment of signing: any later change would show.
  signed_hash   text,
  stopped_at    timestamptz
);
create index if not exists terms_design_sends_company_idx on terms_design_sends (company_id, created_at desc);
create index if not exists terms_design_sends_design_idx on terms_design_sends (design_id, created_at desc);
create index if not exists terms_design_sends_project_idx on terms_design_sends (project_id, created_at desc);
create unique index if not exists terms_design_sends_number_idx on terms_design_sends (company_id, number);
-- The token opens the document and the signature is a person's own: only the
-- server reads this table, after its own check of who is asking.
alter table terms_design_sends enable row level security;
revoke all on terms_design_sends from public, anon, authenticated;
grant all on terms_design_sends to service_role;

-- A client signs, once. True when it was recorded just now.
create or replace function terms_design_sign(p_token text, p_name text, p_signature text, p_lang text, p_ip text, p_agent text, p_here boolean default false)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s   terms_design_sends;
  v_who uuid;
begin
  update terms_design_sends
     set signed_at = now(), signed_name = trim(p_name), signature = p_signature, signed_lang = p_lang,
         signed_ip = p_ip, signed_agent = left(p_agent, 400), signed_here = p_here,
         signed_hash = encode(sha256(convert_to(doc::text, 'UTF8')), 'hex')
   where token = p_token and signed_at is null and stopped_at is null and expires_at > now()
  returning * into v_s;
  if v_s.id is null then return false; end if;
  for v_who in
    select distinct u.user_id from users u join companies c on c.id = u.company_id
     where u.company_id = v_s.company_id and u.status = 'active' and u.user_id in (c.owner_user_id, v_s.created_by)
  loop
    perform create_notification(
      v_s.company_id, v_who, 'terms_agreed', trim(p_name) || ' signed your terms', v_s.title,
      'terms_design:' || v_s.id || ':' || v_who, 'terms_design', v_s.design_id, 'info',
      case when v_s.project_id is not null then '/projects/' || v_s.project_id || '?tab=terms'
           else '/ai/terms?tab=sent' end);
  end loop;
  return true;
end;
$$;
revoke all on function terms_design_sign(text, text, text, text, text, text, boolean) from public, anon, authenticated;
grant execute on function terms_design_sign(text, text, text, text, text, text, boolean) to service_role;
