-- 0327: Success Tracker -- open sign-in: any mobile number joins the batch (owner, 15 Dec). Claimed 15 Dec.
--
-- The owner (15 Dec): "For the time being, let any number go in. Any number
-- does not have to be tallied with the database. Any number which we put in
-- should be able to see the board."
--
--   st_batches.open_signin   on (the default, existing batches too): anyone
--                            with a mobile number can join the batch; off:
--                            only the student list, the 0324 rule
--   st_members.source 'self' a student who joined themselves (paid false)
--   st_open_batches()        the running open batches, for the picker
--   st_sign_in(..., p_name)  0324's sign-in, which can now add the member
--
-- Archived members stay out: their number cannot sign in, nor join that batch
-- again. The unique (batch, phone) index stays; a join that races another
-- takes the row the other made (on conflict do nothing).
--
-- Safe to run twice: add column if not exists, the check is dropped and made
-- again, the old three-argument st_sign_in is dropped before the new one.

alter table st_batches add column if not exists open_signin boolean not null default true;

alter table st_members drop constraint if exists st_members_source_check;
alter table st_members add constraint st_members_source_check
  check (source in ('sheet', 'zoom', 'manual', 'csv', 'self'));

-- ── Running batches anyone can join ────────────────────────────────────
-- p_phone (optional): leave out the batches where this number was archived.
create or replace function st_open_batches(p_phone text default null)
returns jsonb
language sql
stable
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('batch_id', b.id, 'batch_name', b.name, 'program_name', p.name)
                            order by b.starts_on desc nulls last, b.name), '[]'::jsonb)
    from st_batches b
    join st_programs p on p.id = b.program_id
   where b.status = 'active' and b.open_signin
     and not exists (select 1 from st_members m
                      where m.batch_id = b.id and m.archived_at is not null
                        and m.phone_norm = right(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'), 10))
$$;
revoke all on function st_open_batches(text) from public, anon, authenticated;
grant execute on function st_open_batches(text) to service_role;

-- ── A student signs in with their number (0324, now with open batches) ──
-- p_phone: what they typed; the last ten digits count. p_batch: the batch they
-- picked. p_token_hash: sha-256 (hex) of a random token the API made and hands
-- back once. p_name: their name, when they join an open batch.
--
-- A member signs in to an active batch where they are on the paid list, Zoom
-- has seen them, or the batch is open. A number no batch knows joins an open
-- batch. The answer names no one else:
--   {status:'invalid'}                          not a ten-digit Indian mobile
--   {status:'none'}                             no batch knows it, none is open
--   {status:'pick', batches:[...]}              more than one: which?
--   {status:'name', batch_id, batch_name, ...}  joining: what is your name?
--   {status:'ok', member_id, batch_id, joined}  signed in; the session is stored
drop function if exists st_sign_in(text, uuid, text);
create or replace function st_sign_in(p_phone text, p_batch uuid, p_token_hash text, p_name text)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_phone  text := right(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'), 10);
  v_name   text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_list   jsonb;
  v_n      int;
  v_member uuid;
  v_batch  uuid;
  v_company uuid;
  v_joined boolean := false;
  v_open   jsonb;
  v_pick   jsonb;
begin
  if v_phone !~ '^[6-9][0-9]{9}$' then
    return jsonb_build_object('status', 'invalid');
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'A sign-in needs a token.' using errcode = '22023';
  end if;

  select count(*)::int,
         coalesce(jsonb_agg(jsonb_build_object('batch_id', c.batch_id, 'batch_name', c.batch_name,
                                               'program_name', c.program_name)
                            order by c.starts_on desc nulls last, c.batch_name), '[]'::jsonb)
    into v_n, v_list
    from (
      select m.id as member_id, b.id as batch_id, b.name as batch_name, p.name as program_name, b.starts_on
        from st_members m
        join st_batches b on b.id = m.batch_id
        join st_programs p on p.id = b.program_id
       where m.phone_norm = v_phone and m.archived_at is null and b.status = 'active'
         and (b.open_signin or m.paid or exists (select 1 from st_attendance a where a.member_id = m.id))
    ) c
   where p_batch is null or c.batch_id = p_batch;

  if v_n > 1 then
    return jsonb_build_object('status', 'pick', 'batches', v_list);
  end if;

  if v_n = 1 then
    select m.id, m.batch_id, m.company_id into v_member, v_batch, v_company
      from st_members m
      join st_batches b on b.id = m.batch_id
     where m.phone_norm = v_phone and m.archived_at is null and b.status = 'active'
       and (b.open_signin or m.paid or exists (select 1 from st_attendance a where a.member_id = m.id))
       and (p_batch is null or m.batch_id = p_batch)
     limit 1;
  else
    -- Nobody knows this number: an open batch takes it.
    v_open := st_open_batches(v_phone);
    if p_batch is not null then
      select coalesce(jsonb_agg(e), '[]'::jsonb) into v_open
        from jsonb_array_elements(v_open) e where (e ->> 'batch_id')::uuid = p_batch;
    end if;
    if jsonb_array_length(v_open) = 0 then
      return jsonb_build_object('status', 'none');
    end if;
    if jsonb_array_length(v_open) > 1 then
      return jsonb_build_object('status', 'pick', 'batches', v_open);
    end if;
    v_pick := v_open -> 0;
    v_batch := (v_pick ->> 'batch_id')::uuid;
    if v_name = '' then
      return jsonb_build_object('status', 'name', 'batch_id', v_batch,
                                'batch_name', v_pick ->> 'batch_name', 'program_name', v_pick ->> 'program_name');
    end if;
    if char_length(v_name) not between 2 and 60 then
      raise exception 'A name is 2 to 60 letters.' using errcode = '22023';
    end if;

    -- The member belongs to the batch's own studio.
    insert into st_members (company_id, batch_id, name, phone_norm, source, paid)
    select b.company_id, b.id, v_name, v_phone, 'self', false from st_batches b where b.id = v_batch
    on conflict (batch_id, phone_norm) where phone_norm is not null do nothing
    returning id, company_id into v_member, v_company;
    v_joined := v_member is not null;
    if v_member is null then
      -- Someone made the row a moment ago (the same phone, twice): use theirs.
      select m.id, m.company_id into v_member, v_company
        from st_members m where m.batch_id = v_batch and m.phone_norm = v_phone and m.archived_at is null;
      if v_member is null then
        return jsonb_build_object('status', 'none');
      end if;
    end if;
  end if;

  insert into st_sessions (company_id, member_id, token_hash) values (v_company, v_member, p_token_hash);
  update st_members set linked_at = coalesce(linked_at, now()), last_seen_at = now() where id = v_member;
  return jsonb_build_object('status', 'ok', 'member_id', v_member, 'batch_id', v_batch, 'joined', v_joined);
end
$$;
revoke all on function st_sign_in(text, uuid, text, text) from public, anon, authenticated;
grant execute on function st_sign_in(text, uuid, text, text) to service_role;
