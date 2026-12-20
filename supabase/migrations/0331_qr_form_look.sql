-- 0331: every QR's form can carry its own brand name, heading and intro; the main form its own brand name. Claimed 20 Dec.
--
-- Owner, 20 Dec: "people need to have customization ... the brand name, the
-- headline, whatever they want to write in the main title". The main form
-- already had its own heading and intro (title, intro); it now has a brand
-- name too, shown big at the top in place of the studio's name. Every partner
-- QR and wedding QR can override all three for its own guests; the thank-you
-- line was already theirs (0281, in After they send).
--
--   enquiry_forms.brand_name       null = the studio's name
--   enquiry_partners.brand_name    null = the form's
--   enquiry_partners.form_title    null = the form's heading (a wedding QR's
--                                  own default, 0313)
--   enquiry_partners.form_intro    null = the form's line under it
--
-- enquiry_public is 0330's body (the latest) with only 'studio', 'title' and
-- 'intro' changed. Same argument list; safe to run twice.

alter table enquiry_forms add column if not exists brand_name text
  check (brand_name is null or char_length(trim(brand_name)) between 1 and 80);
alter table enquiry_partners
  add column if not exists brand_name text check (brand_name is null or char_length(trim(brand_name)) between 1 and 80),
  add column if not exists form_title text check (form_title is null or char_length(trim(form_title)) between 1 and 120),
  add column if not exists form_intro text check (form_intro is null or char_length(trim(form_intro)) between 1 and 300);
grant update (brand_name) on enquiry_forms to authenticated;
grant update (brand_name, form_title, form_intro) on enquiry_partners to authenticated;

create or replace function enquiry_public(p_key text, p_partner text default null, p_count boolean default true)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_ids     record;
  v_form    enquiry_forms;
  v_company companies;
  v_partner enquiry_partners;
  v_goes    text;
  v_after   text;
  v_wedding boolean;
  v_phone   text;
begin
  select * into v_ids from enquiry_resolve(p_key, p_partner);
  if v_ids.form_id is null then return null; end if;
  select * into v_form from enquiry_forms where id = v_ids.form_id;
  if not v_form.is_active then return null; end if;
  select * into v_company from companies where id = v_form.company_id;

  -- A refresh in the same visit is not another scan (the page says so).
  if v_ids.partner_id is not null then
    if p_count then
      update enquiry_partners set scans = scans + 1 where id = v_ids.partner_id returning * into v_partner;
    else
      select * into v_partner from enquiry_partners where id = v_ids.partner_id;
    end if;
  elsif p_count then
    update enquiry_forms set scans = scans + 1 where id = v_form.id;
  end if;

  -- A wedding QR (0313) asks its own few questions and has its own
  -- after-send, which follows the main form until the studio sets one.
  v_wedding := coalesce(v_partner.kind = 'wedding', false);

  -- A partner's QR may have its own after-send (0281); unset follows the
  -- wedding QRs' (for a wedding QR), then the form's.
  v_after := coalesce(v_partner.after_submit, case when v_wedding then v_form.wedding_after_submit end, v_form.after_submit);
  v_phone := coalesce(v_partner.whatsapp_phone, case when v_wedding then v_form.wedding_whatsapp_phone end, v_form.whatsapp_phone);
  v_goes := case v_after
    when 'link' then 'link'
    when 'whatsapp' then case when coalesce(regexp_replace(coalesce(v_phone, ''), '\D', '', 'g'), '') <> ''
      or enquiry_default_whatsapp(v_form.company_id) is not null then 'whatsapp' end
  end;

  return jsonb_build_object(
    'studio', coalesce(v_partner.brand_name, v_form.brand_name, v_company.name),
    'city', v_company.city,
    'form_name', v_form.name,
    'is_open', true,
    'purpose', v_form.purpose,
    'title', coalesce(v_partner.form_title, case when v_wedding then 'Loved our work? Tell us about your wedding' else v_form.title end),
    'intro', coalesce(v_partner.form_intro, case when v_wedding then 'Leave your number and we will get in touch.' else v_form.intro end),
    'thank_you', coalesce(v_partner.thank_you, case when v_wedding then v_form.wedding_thank_you end, v_form.thank_you),
    'accent', v_form.accent,
    'logo_url', case when v_form.show_logo then v_company.invoice_logo_url end,
    'fields', case when v_wedding then enquiry_wedding_fields() else v_form.fields end,
    'wedding', v_wedding,
    'services', to_jsonb(enquiry_services(v_form.company_id)),
    'event_types', to_jsonb(enquiry_event_types(v_form.company_id)),
    'partner', v_partner.name,
    'occasion', v_partner.occasion,
    'questions', coalesce(v_partner.questions, '[]'::jsonb),
    'goes_to', v_goes);
end;
$$;
revoke all on function enquiry_public(text, text, boolean) from public, anon, authenticated;
grant execute on function enquiry_public(text, text, boolean) to service_role;
