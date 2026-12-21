-- 0338: the same terms can go to more people, each signing their own copy; signed terms can be sent again. Claimed 21 Dec.
--
-- Owner, 21 Dec: "We want to have a feature where we can send multiple terms
-- and conditions to multiple people ... when a term and condition gets
-- signed, there is no option to send terms again ... multiple signatures from
-- multiple people." A project's terms went to one person: the client agreed,
-- and the card had nothing left but Edit & resend. The bride, the groom and a
-- parent each need to sign the same words.
--
-- A signer copy is a document of its own (same words, payment plan, total and
-- legal note) with its own link, so the client's page, "I agree", the
-- signature, the bell and the owner's email all work as they do now:
--
--   project_terms_documents.copy_of      the version it copies (null = a version)
--   project_terms_documents.signer_name  who this copy is for ("Rahul Sharma")
--
-- issue_terms_copy(doc, name) makes one, from any version -- agreed or not --
-- and never touches the others. A new version (issue_client_terms, 0215)
-- already withdraws every unsigned document of the project, copies included,
-- so nobody can agree to words the studio has since changed.
-- list_project_terms gains both columns (copied from 0215; the return type
-- changes, so it is dropped first). Safe to run twice.

alter table project_terms_documents
  add column if not exists copy_of uuid references project_terms_documents (id) on delete cascade,
  add column if not exists signer_name text;
create index if not exists ptd_copy_of_idx on project_terms_documents (copy_of) where copy_of is not null;

create or replace function issue_terms_copy(p_doc uuid, p_signer_name text, p_ttl_hours int default 336)
returns table (document_id uuid, token text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company uuid := get_current_company_id();
  v_src     project_terms_documents;
  v_doc     uuid;
  v_token   text;
  v_name    text := nullif(regexp_replace(btrim(coalesce(p_signer_name, '')), '\s+', ' ', 'g'), '');
begin
  if v_company is null or not is_current_user_active() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_name is null or length(v_name) < 2 then
    raise exception 'Write the name of the person who will sign.' using errcode = '22023';
  end if;
  select * into v_src from project_terms_documents where id = p_doc and company_id = v_company;
  if v_src.id is null or v_src.is_draft then
    raise exception 'That document was not found.' using errcode = 'P0001';
  end if;
  if v_src.revoked_at is not null and v_src.acknowledged_at is null then
    raise exception 'These terms were replaced. Send the latest version instead.' using errcode = '22023';
  end if;

  insert into project_terms_documents
    (company_id, project_id, template_id, rendered_body, title, payment_terms,
     total_cost, legal_note, expires_at, copy_of, signer_name)
  values
    (v_company, v_src.project_id, v_src.template_id, v_src.rendered_body, v_src.title,
     coalesce(v_src.payment_terms, '[]'::jsonb), v_src.total_cost, v_src.legal_note,
     case when p_ttl_hours is null then null else now() + make_interval(hours => p_ttl_hours) end,
     coalesce(v_src.copy_of, v_src.id), v_name)
  returning id into v_doc;

  v_token := issue_access_token('terms_ack', v_doc, p_ttl_hours);
  insert into terms_share_links (document_id, company_id, token)
  values (v_doc, v_company, v_token)
  on conflict on constraint terms_share_links_pkey
  do update set token = excluded.token, created_at = now();

  return query select v_doc, v_token;
end;
$$;
revoke all on function issue_terms_copy(uuid, text, int) from public, anon;
grant execute on function issue_terms_copy(uuid, text, int) to authenticated;

drop function if exists list_project_terms(uuid);
create function list_project_terms(p_project_id uuid)
returns table (
  id uuid, title text, created_at timestamptz, expires_at timestamptz,
  revoked_at timestamptz, acknowledged_at timestamptz, acknowledged_by_name text,
  acknowledged_by_email text, access_count int, link_live boolean, emailed_to text,
  share_token text,
  last_email_to text, last_email_status text, last_email_at timestamptz, last_email_error text,
  copy_of uuid, signer_name text
)
language sql
stable
security definer
set search_path = public
as $$
  select d.id, d.title, d.created_at, d.expires_at, d.revoked_at, d.acknowledged_at,
         d.acknowledged_by_name, d.acknowledged_by_email, coalesce(d.access_count, 0),
         exists (
           select 1 from access_tokens t
            where t.purpose = 'terms_ack' and t.subject_id = d.id
              and t.revoked_at is null and t.used_at is null
              and (t.expires_at is null or t.expires_at > now())
         ),
         (select l.to_email from project_terms_email_logs l
           where l.document_id = d.id and l.status = 'sent'
           order by l.created_at desc limit 1),
         terms_live_share_token(d.id),
         e.to_email, e.status, e.created_at, e.error,
         d.copy_of, d.signer_name
    from project_terms_documents d
    left join lateral (
      select l.to_email, l.status, l.created_at, l.error
        from project_terms_email_logs l
       where l.document_id = d.id
       order by l.created_at desc
       limit 1
    ) e on true
   where d.project_id = p_project_id
     and d.company_id = get_current_company_id()
     and not d.is_draft
   order by d.created_at desc
$$;
revoke all on function list_project_terms(uuid) from public, anon;
grant execute on function list_project_terms(uuid) to authenticated;
