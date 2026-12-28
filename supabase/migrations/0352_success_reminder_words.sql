-- 0352: the studio's own words for the Success Tracker's WhatsApp reminders,
-- and Hindi (owner, 28 Dec: "Add Hindi and let me edit the reminder wording").
--
-- {"language": "en" | "hi", "en": {...}, "hi": {...}}, each language holding the
-- studio's own text for class / assignment / redo / at_risk; a text left out is
-- ours (packages/domain/src/success-reminders.ts). A column of its own, like
-- `reminders`: `settings` is saved whole, and an older page would wipe it.
alter table st_batches add column if not exists reminder_words jsonb not null default '{}'::jsonb;
