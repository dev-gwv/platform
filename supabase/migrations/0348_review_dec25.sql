-- 0348: plans a studio pays for itself by Razorpay become rows on the owner's
-- Google Sheet (Sales & access, 0319), and the SQL fixes from the 25 Dec review
-- of what went live since the December audit (0344-0347).
--
-- Claimed 25 Dec 2026; the body follows in the same number (migrate.sh skips a
-- header-only file without recording it, 0314).

-- ── plans paid online reach the sheet ─────────────────────────────────
-- activate_subscription (0343) writes one payment_transactions row per paid
-- order, whether the studio paid from Plan & billing, the webhook caught it, or
-- Platform -> Payments credited a held one. That row is the sale: its id is the
-- sheet row's key, read by sheet-sync-store.ts. It never stops a payment.
create or replace function sheet_queue_paid() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into sheet_outbox (tab, ref) values ('sales', new.id) on conflict (tab, ref) do nothing;
  return new;
exception when others then
  return new;
end $$;
revoke all on function sheet_queue_paid() from public, anon, authenticated;

drop trigger if exists payment_transactions_sheet on payment_transactions;
create trigger payment_transactions_sheet after insert on payment_transactions
  for each row execute function sheet_queue_paid();

-- ── a delivery receipt marks only its own studio's message ────────────
-- crm_whatsapp_receipt (0203) matched a message by its provider id alone.
-- That was safe while every id was Meta's long, unguessable one. Since 0346 a
-- studio on WasenderAPI stores Wasender's id, a small number, so a
-- Meta-connected studio posting a made-up receipt to its own webhook could
-- have marked another studio's follow-up "failed". The receipt now says which
-- number it is about (the one the webhook address or Meta's signature proved),
-- and only that studio's messages are looked at. The argument list changes,
-- so the old function is dropped first (CLAUDE.md).
drop function if exists crm_whatsapp_receipt(text, text, text);
drop function if exists crm_whatsapp_receipt(text, text, text, text);
create function crm_whatsapp_receipt(p_wamid text, p_status text, p_error text, p_phone_number_id text)
returns boolean
language sql
security definer
set search_path = public
as $$
  with u as (
    update crm_sequence_sends
       set delivery = p_status,
           status = case when p_status = 'failed' then 'failed' else status end,
           error = case when p_status = 'failed' then coalesce(p_error, 'WhatsApp could not deliver it') else error end
     where provider_id = p_wamid and channel = 'whatsapp'
       and company_id = (select w.company_id from company_whatsapp w
                          where w.phone_number_id = p_phone_number_id and w.provider = 'meta')
       -- a later receipt never goes backwards (read, then a late "delivered")
       and coalesce(array_position(array['sent', 'delivered', 'read'], delivery), 0)
           < coalesce(array_position(array['sent', 'delivered', 'read'], p_status), 99)
    returning 1)
  select exists (select 1 from u)
$$;
revoke all on function crm_whatsapp_receipt(text, text, text, text) from public, anon, authenticated;
grant execute on function crm_whatsapp_receipt(text, text, text, text) to service_role;

-- ── crew messages wait while the phone is unlinked ────────────────────
-- Copied from 0346, with two changes. (1) A studio whose Wasender link is
-- broken is passed over: its messages wait, and go when the phone is linked
-- again (recheckWasender, or Check again). They used to be taken one by one
-- and each marked failed, so ten minutes offline lost the whole list.
-- (2) `picked` asks for 'queued' itself, so two API processes ticking in the
-- same instant (a rolling deploy) cannot both take one row.
create or replace function crew_whatsapp_claim(p_limit int default 20)
returns setof crew_whatsapp_messages
language sql
security definer
set search_path = public
as $$
  with due as (
    select distinct on (m.company_id) m.id
      from crew_whatsapp_messages m
     where m.status = 'queued' and m.send_after <= now()
       and not exists (select 1 from crew_whatsapp_messages s
                        where s.company_id = m.company_id and s.status = 'sending'
                          and s.send_after > now() - interval '10 minutes')
       and not exists (select 1 from company_whatsapp w
                        where w.company_id = m.company_id and w.provider = 'wasender'
                          and (w.next_send_at > now() or w.status <> 'connected'))
     order by m.company_id, m.send_after
  ), picked as (
    select m.id, m.company_id from crew_whatsapp_messages m join due on due.id = m.id
     where m.status = 'queued'
     limit greatest(1, least(p_limit, 100))
       for update of m skip locked
  ), paced as (
    update company_whatsapp w
       set next_send_at = now() + make_interval(secs => w.crew_gap_min_s + floor(random() * (w.crew_gap_max_s - w.crew_gap_min_s + 1)))
      from picked
     where w.company_id = picked.company_id and w.provider = 'wasender'
  )
  update crew_whatsapp_messages m
     set status = 'sending', attempts = m.attempts + 1
    from picked
   where m.id = picked.id
  returning m.*
$$;
revoke all on function crew_whatsapp_claim(int) from public, anon, authenticated;
grant execute on function crew_whatsapp_claim(int) to service_role;

-- ── what the brain was asked to do outlives the chat ──────────────────
-- 0345 says brain_actions keeps everything the brain was asked to do, but a
-- deleted chat took its confirmed actions with it (on delete cascade). The
-- record stays; only its link to the message goes.
alter table brain_actions drop constraint if exists brain_actions_message_id_fkey;
alter table brain_actions add constraint brain_actions_message_id_fkey
  foreign key (message_id) references brain_messages (id) on delete set null;

-- ── one studio's share of the brain's day ─────────────────────────────
-- brain_used_today (0345) gains what this studio alone has cost the platform
-- today, so one studio's heavy questions stop at a quarter of the day's
-- budget (STUDIO_SHARE in brain/setup.ts) instead of resting the brain for
-- every studio. The return type changes, so the function is dropped first.
drop function if exists brain_used_today(uuid);
create function brain_used_today(p_company uuid)
returns table (platform_questions integer, own_questions integer, platform_micros bigint, studio_micros bigint)
language sql
stable
security definer
set search_path = public
as $$
  with d as (select date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata' as start)
  select
    (select count(*)::int from brain_usage u, d where u.company_id = p_company and not u.own_key and u.started_at >= d.start),
    (select count(*)::int from brain_usage u, d where u.company_id = p_company and u.own_key and u.started_at >= d.start),
    (select coalesce(sum(u.cost_micros), 0)::bigint from brain_usage u, d where u.started_at >= d.start),
    (select coalesce(sum(u.cost_micros), 0)::bigint from brain_usage u, d
      where u.company_id = p_company and not u.own_key and u.started_at >= d.start)
$$;
revoke all on function brain_used_today(uuid) from public, anon, authenticated;
grant execute on function brain_used_today(uuid) to service_role;
