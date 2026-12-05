-- 0318: Book a support call asks about the problem first (owner, 30 Nov).
--
-- "It should open a modal or form where it asks the users about their problem."
-- Every Book a support call button now opens a short form: what it is about,
-- the problem in their words, where it happens, how urgent, their WhatsApp
-- number, an optional screenshot and the call's language. Sending it opens a
-- ticket at once (source 'form'), then the form shows the booking page. When
-- the Google Calendar booking arrives it joins this ticket (by studio, number
-- or email), so the brief before the call is written from what they said.
--
-- Something broken, or blocking their work, is posted in the support group
-- straight away. A form whose person never books stays open on Platform ->
-- Support calls ("asked for help, hasn't booked").
--
-- Service-only, like the rest of support. Safe to run twice.

alter table support_tickets drop constraint if exists support_tickets_source_check;
alter table support_tickets add constraint support_tickets_source_check check (source in ('call', 'chat', 'form'));

-- Who asked (the signed-in person) and how to reach them.
alter table support_tickets add column if not exists user_id      uuid;
alter table support_tickets add column if not exists email        text;
-- What they told us.
alter table support_tickets add column if not exists topic        text;
alter table support_tickets add column if not exists urgency      text;
alter table support_tickets add column if not exists page         text;
alter table support_tickets add column if not exists problem      text;
alter table support_tickets add column if not exists language     text;
alter table support_tickets add column if not exists screenshot_file_id uuid references files(id) on delete set null;

do $$ begin
  alter table support_tickets add constraint support_tickets_urgency_check check (urgency is null or urgency in ('later', 'today', 'blocking'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table support_tickets add constraint support_tickets_language_check check (language is null or language in ('en', 'hi'));
exception when duplicate_object then null; end $$;

-- A booking looks for the studio's form still waiting for its call.
create index if not exists support_tickets_form_wait_idx on support_tickets (company_id, created_at)
  where source = 'form' and booking_id is null;
-- Ten forms a day per person, counted here.
create index if not exists support_tickets_form_user_idx on support_tickets (user_id, created_at) where source = 'form';
