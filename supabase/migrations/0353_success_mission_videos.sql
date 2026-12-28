-- 0353: a mission's own video in Hindi, beside the English one it already has
-- (owner, 28 Dec: "we can make the videos in English and in Hindi").
--
-- how_to_url stays the English one (and what an older page reads).
alter table st_missions add column if not exists how_to_hi_url text;
do $$ begin
  alter table st_missions add constraint st_missions_how_to_hi_len check (how_to_hi_url is null or char_length(how_to_hi_url) <= 500);
exception when duplicate_object then null; end $$;
