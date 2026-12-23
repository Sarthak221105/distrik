-- Meta ads automation, phase 1: product photos, products from a photo of the
-- pack, tappable questions, and results per creative.
--
-- Photos: up to 6 per product in catalogues/<manufacturer_id>/products/...,
-- added by owners and sales heads. A path is accepted only if it is a real
-- JPG or PNG of the company's own: ads are built from these paths with the
-- service role, so a borrowed path would leak another company's file.
-- Removing a photo from a product keeps the file: a running or duplicated ad
-- may still use it, and the original is always kept.

-- ---------------------------------------------------------------------------
-- 1. Product photos
-- ---------------------------------------------------------------------------
-- What was read from the pack and whether the manufacturer has confirmed it:
-- {"state": "reading" | "read" | "empty" | "failed" | "confirmed", "unsure": [...], "problem", "retake", "method"}
alter table public.products add column photo_read jsonb;

create or replace function public.products_check_photos()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_path text;
begin
  -- A product started from a photo is sold only once its details are confirmed.
  if new.status = 'active' and new.photo_read is not null
     and (new.distributor_price_paise is null or new.photo_read ->> 'state' <> 'confirmed') then
    perform public.app_error('confirm_required', 'Confirm the details and add the trade price first', 'status');
  end if;
  if tg_op = 'UPDATE' and new.image_paths is not distinct from old.image_paths then
    return new;
  end if;
  if cardinality(new.image_paths) = 0 or public.is_trusted() then
    return new;
  end if;
  if cardinality(new.image_paths) > 6 then
    perform public.app_error('too_many_photos', 'A product can have up to 6 photos', 'image_paths');
  end if;
  foreach v_path in array new.image_paths loop
    if v_path not like new.manufacturer_id || '/products/%' or not exists (
         select 1 from storage.objects o
         where o.bucket_id = 'catalogues' and o.name = v_path
           and o.metadata ->> 'mimetype' in ('image/jpeg', 'image/png')
           and coalesce((o.metadata ->> 'size')::bigint, 0) between 1 and 8388608) then
      perform public.app_error('invalid_photo', 'Upload a JPG or PNG of up to 8 MB', 'image_paths');
    end if;
  end loop;
  return new;
end
$$;
create trigger products_check_photos before insert or update on public.products
  for each row execute function public.products_check_photos();

-- The catalogues bucket lets anyone in the company upload; photos are for managers.
create policy product_photos_managers_only on storage.objects as restrictive for insert to authenticated
  with check (bucket_id <> 'catalogues' or (storage.foldername(name))[2] is distinct from 'products' or public.is_manager());

-- The system admin may see a product photo only while an ad using it is under review.
create or replace function public.photo_under_review(p_name text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select public.is_system_admin() and exists (
    select 1 from public.ad_campaigns c
    where c.status = 'pending_review' and c.creative_overrides ->> 'image_path' = p_name
      and split_part(p_name, '/', 1) = c.manufacturer_id::text)
$$;
create policy product_photos_under_review on storage.objects for select to authenticated
  using (bucket_id = 'catalogues' and public.photo_under_review(name));

-- One draft per photo, with a SKU of its own. The product-photo function then
-- fills in what it can read.
create or replace function public.create_product_from_photo(p_path text)
returns uuid
language plpgsql security invoker
set search_path = public
as $$
declare
  v_mid uuid := public.auth_mid();
  v_n integer;
  v_id uuid;
begin
  if not public.is_manager() then
    perform public.app_error('forbidden', 'Only the owner or a sales head can add products', null);
  end if;
  -- Two uploads at once must not pick the same SKU.
  perform pg_advisory_xact_lock(hashtext('product_sku:' || v_mid));
  select coalesce(max(substring(sku from '^P-([0-9]{1,8})$')::integer), 0) + 1 into v_n
  from public.products where manufacturer_id = v_mid;
  insert into public.products (manufacturer_id, name, sku, status, image_paths, photo_read)
  values (v_mid, 'New product', 'P-' || lpad(v_n::text, 4, '0'), 'draft', array[p_path], '{"state": "reading"}')
  returning id into v_id;
  return v_id;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. The greeting: a prefilled message, or up to three questions to tap
-- ---------------------------------------------------------------------------
-- Meta's docs (checked 2026-12-24, v27.0) show customer_action_type as either
-- autofill_message or ice_breakers, never both in one ad. With questions, the
-- first carries the consent phrase in every language, so tapping it opts the
-- buyer in exactly as the prefilled message does; tapping another does not.
-- Consent is still decided only by the text that arrives.
alter table public.ad_templates
  add column greeting text not null default 'prefilled' check (greeting in ('prefilled', 'questions'));

-- A language's questions: its own when it has them, else the main ones.
create or replace function public.ad_questions(p_template public.ad_templates, p_lang text)
returns text[]
language sql immutable
as $$
  select case
    when p_template.greeting <> 'questions' then '{}'::text[]
    when jsonb_array_length(coalesce(p_template.variants -> p_lang -> 'quick_replies', '[]'::jsonb)) > 0
      then array(select jsonb_array_elements_text(p_template.variants -> p_lang -> 'quick_replies'))
    else p_template.quick_replies end
$$;

create or replace function public.ad_check_questions(p_lang text, p_questions text[], p_phrase text)
returns void
language plpgsql immutable
as $$
declare
  v_suffix text := case when p_lang is null then '' else ' (' || p_lang || ')' end;
  v_q text;
begin
  if coalesce(cardinality(p_questions), 0) not between 1 and 3 then
    perform public.app_error('invalid_questions', 'Give one to three questions' || v_suffix, 'quick_replies');
  end if;
  foreach v_q in array p_questions loop
    if btrim(v_q) = '' or length(v_q) > 80 or v_q ~ '[{}\[\]]' then
      perform public.app_error('invalid_questions', 'Keep each question under 80 characters, with no placeholders' || v_suffix, 'quick_replies');
    end if;
  end loop;
  if position(lower(p_phrase) in lower(p_questions[1])) = 0 then
    perform public.app_error('consent_phrase_missing', 'The first question must contain the consent line' || v_suffix, 'quick_replies');
  end if;
end
$$;

create or replace function public.sysadmin_upsert_ad_template(p_id uuid, p_template jsonb)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_id uuid := p_id;
  v_old public.ad_templates%rowtype;
  v_prefilled text := btrim(coalesce(p_template ->> 'prefilled_text', ''));
  v_phrase text := btrim(coalesce(p_template ->> 'consent_phrase', ''));
  v_status text;
  v_variants jsonb;
  v_editable jsonb;
  v_images text[];
  v_slot text;
  v_lang text;
  v_v jsonb;
  v_key text;
  v_max int;
  v_limit int;
  v_greeting text;
  v_replies text[];
  v_targeting jsonb;
begin
  perform public.require_system_admin();
  if v_id is not null then
    select * into v_old from public.ad_templates where id = v_id for update;
    if not found then
      perform public.app_error('not_found', 'Template not found', 'id');
    end if;
  end if;
  if coalesce(btrim(p_template ->> 'name'), '') = '' then
    perform public.app_error('invalid_input', 'Name is required', 'name');
  end if;
  if v_prefilled = '' or v_phrase = '' then
    perform public.app_error('consent_phrase_required',
      'The prefilled message needs a consent line, for example "please send me rates and offers"', 'consent_phrase');
  end if;
  if v_phrase ~ '[{}\[\]]' then
    perform public.app_error('invalid_consent_phrase', 'The consent line cannot contain placeholders or brackets',
      'consent_phrase');
  end if;
  perform public.ad_check_copy(null, p_template ->> 'headline', p_template ->> 'body', v_prefilled, v_phrase);

  v_status := coalesce(p_template ->> 'status', v_old.status, 'draft');
  if v_status not in ('draft', 'active', 'archived') then
    perform public.app_error('invalid_input', 'Unknown status', 'status');
  end if;

  v_variants := coalesce(p_template -> 'variants', v_old.variants, '{}'::jsonb);
  if jsonb_typeof(v_variants) <> 'object' then
    perform public.app_error('invalid_input', 'Variants must be an object', 'variants');
  end if;
  for v_lang, v_v in select * from jsonb_each(v_variants) loop
    if v_lang not in ('en', 'hi', 'hinglish') then
      perform public.app_error('invalid_input', 'Unknown language ' || v_lang, 'variants');
    end if;
    perform public.ad_check_copy(v_lang, v_v ->> 'headline', v_v ->> 'body', v_v ->> 'prefilled_text', v_phrase);
  end loop;

  v_editable := coalesce(p_template -> 'editable_fields', v_old.editable_fields,
    '{"headline": {"max_length": 40}, "body": {"max_length": 300}, "image": {}, "offer": {"max_length": 40}}'::jsonb);
  if jsonb_typeof(v_editable) <> 'object' then
    perform public.app_error('invalid_input', 'Editable fields must be an object', 'editable_fields');
  end if;
  for v_key in select jsonb_object_keys(v_editable) loop
    if v_key not in ('headline', 'body', 'image', 'offer') then
      perform public.app_error('invalid_input', 'Unknown editable field ' || v_key, 'editable_fields');
    end if;
    if v_key <> 'image' then
      v_max := (v_editable -> v_key ->> 'max_length')::int;
      v_limit := 600;
      if v_key = 'headline' then
        v_limit := 40;
      elsif v_key = 'offer' then
        v_limit := 60;
      end if;
      if v_max is null or v_max < 1 or v_max > v_limit then
        perform public.app_error('invalid_input', 'Set a sensible maximum length for ' || v_key, 'editable_fields');
      end if;
    end if;
  end loop;

  -- array(select ...) of a missing key is '{}', not null, so test for the key.
  v_images := case when p_template ? 'image_paths' then array(select jsonb_array_elements_text(p_template -> 'image_paths'))
                   else coalesce(v_old.image_paths, '{}') end;
  v_slot := coalesce(p_template ->> 'image_slot', v_old.image_slot, 'product_photo');
  if v_status = 'active' and v_slot = 'fixed' and cardinality(v_images) = 0 then
    perform public.app_error('image_required', 'Add at least one image before making it active', 'status');
  end if;
  if (p_template ->> 'season_start' is null) <> (p_template ->> 'season_end' is null) then
    perform public.app_error('invalid_input', 'Give both a season start and end, or neither', 'season_start');
  end if;

  v_greeting := coalesce(p_template ->> 'greeting', v_old.greeting, 'prefilled');
  v_replies := case when p_template ? 'quick_replies' then array(select btrim(jsonb_array_elements_text(p_template -> 'quick_replies')))
                    else coalesce(v_old.quick_replies, '{}') end;
  if v_greeting = 'questions' then
    perform public.ad_check_questions(null, v_replies, v_phrase);
    for v_lang, v_v in select * from jsonb_each(v_variants) loop
      if jsonb_array_length(coalesce(v_v -> 'quick_replies', '[]'::jsonb)) > 0 then
        perform public.ad_check_questions(v_lang, array(select jsonb_array_elements_text(v_v -> 'quick_replies')), v_phrase);
      end if;
    end loop;
  elsif v_greeting <> 'prefilled' then
    perform public.app_error('invalid_input', 'Unknown greeting', 'greeting');
  end if;
  v_targeting := coalesce(p_template -> 'default_targeting', v_old.default_targeting, '{"radius_km": 15, "age_min": 21}'::jsonb);
  -- Trade buyers only: Meta allows 13 and up, we never go below 18.
  if coalesce((v_targeting ->> 'age_min')::numeric, 21) not between 18 and 65 then
    perform public.app_error('invalid_input', 'The minimum age must be between 18 and 65', 'age_min');
  end if;

  if v_id is null then
    insert into public.ad_templates (name, headline, body, image_paths, languages, prefilled_text, consent_phrase,
      quick_replies, default_targeting, placements, status, created_by, goal, audience, categories, season_start,
      season_end, editable_fields, image_slot, variants, greeting)
    values (btrim(p_template ->> 'name'), btrim(p_template ->> 'headline'), btrim(p_template ->> 'body'), v_images,
      coalesce(nullif(array(select jsonb_array_elements_text(p_template -> 'languages')), '{}'), '{en}'),
      v_prefilled, v_phrase,
      v_replies,
      v_targeting,
      coalesce(nullif(array(select jsonb_array_elements_text(p_template -> 'placements')), '{}'),
               '{facebook_feed,instagram_feed,instagram_stories}'),
      v_status, auth.uid(), coalesce(p_template ->> 'goal', 'new_retailers'),
      coalesce(array(select jsonb_array_elements_text(p_template -> 'audience')), '{}'),
      coalesce(array(select btrim(jsonb_array_elements_text(p_template -> 'categories'))), '{}'),
      p_template ->> 'season_start', p_template ->> 'season_end', v_editable, v_slot, v_variants, v_greeting)
    returning id into v_id;
  else
    update public.ad_templates set
      name = btrim(p_template ->> 'name'), headline = btrim(p_template ->> 'headline'), body = btrim(p_template ->> 'body'),
      image_paths = v_images,
      languages = coalesce(nullif(array(select jsonb_array_elements_text(p_template -> 'languages')), '{}'), languages),
      prefilled_text = v_prefilled, consent_phrase = v_phrase,
      quick_replies = v_replies,
      default_targeting = v_targeting,
      placements = coalesce(nullif(array(select jsonb_array_elements_text(p_template -> 'placements')), '{}'), placements),
      status = v_status,
      goal = coalesce(p_template ->> 'goal', goal),
      audience = case when p_template ? 'audience'
                      then array(select jsonb_array_elements_text(p_template -> 'audience')) else audience end,
      categories = case when p_template ? 'categories'
                        then array(select btrim(jsonb_array_elements_text(p_template -> 'categories'))) else categories end,
      season_start = case when p_template ? 'season_start' then p_template ->> 'season_start' else season_start end,
      season_end = case when p_template ? 'season_end' then p_template ->> 'season_end' else season_end end,
      editable_fields = v_editable, image_slot = v_slot, variants = v_variants, greeting = v_greeting,
      updated_at = now()
    where id = v_id;
  end if;
  return v_id;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Which image each Meta ad shows, and how each did
-- ---------------------------------------------------------------------------
alter table public.ad_mappings add column image_path text;

create or replace function public.ad_op_created(
  p_ad_campaign uuid, p_meta_campaign_id text, p_meta_adset_id text, p_ads jsonb
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_c public.ad_campaigns%rowtype;
  v_ad jsonb;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  select * into v_c from public.ad_campaigns where id = p_ad_campaign for update;
  if not found then
    perform public.app_error('not_found', 'Ad campaign not found', 'ad_campaign_id');
  end if;
  if v_c.meta_campaign_id is not null and v_c.meta_campaign_id <> p_meta_campaign_id then
    perform public.app_error('conflict', 'This campaign is already on Meta', 'meta_campaign_id');
  end if;
  update public.ad_campaigns
  -- updated_at is left alone: it marks changes the worker has to push.
  set meta_campaign_id = p_meta_campaign_id, meta_adset_id = p_meta_adset_id, meta_review_status = 'in_review',
      meta_synced_at = now(), meta_sync_error = null
  where id = p_ad_campaign;
  for v_ad in select * from jsonb_array_elements(coalesce(p_ads, '[]'::jsonb)) loop
    insert into public.ad_mappings (meta_ad_id, meta_adset_id, ad_campaign_id, manufacturer_id, label, image_path)
    values (v_ad ->> 'meta_ad_id', p_meta_adset_id, p_ad_campaign, v_c.manufacturer_id, v_ad ->> 'label', v_ad ->> 'image_path')
    on conflict (meta_ad_id) do nothing;
  end loop;
  perform public.write_audit(v_c.manufacturer_id, 'ad_campaign_created_on_meta', 'ad_campaign', p_ad_campaign,
    jsonb_build_object('meta_campaign_id', p_meta_campaign_id, 'ads', jsonb_array_length(coalesce(p_ads, '[]'::jsonb))));
end
$$;

create or replace function public.ad_sync_targets(p_manufacturer uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  return jsonb_build_object(
    'manufacturer_id', p_manufacturer,
    'ad_account_id', (select ad_account_id from public.meta_assets where manufacturer_id = p_manufacturer),
    'campaigns', coalesce((
      select jsonb_agg(jsonb_build_object('ad_campaign_id', c.id, 'meta_campaign_id', c.meta_campaign_id,
               'daily_budget_paise', c.daily_budget_paise, 'starts_on', c.starts_on, 'ends_on', c.ends_on,
               'status', c.status, 'meta_review_status', c.meta_review_status,
               'ad_ids', (select coalesce(jsonb_agg(m.meta_ad_id order by m.label, m.meta_ad_id), '[]'::jsonb)
                          from public.ad_mappings m where m.ad_campaign_id = c.id)) order by c.created_at)
      from public.ad_campaigns c
      where c.manufacturer_id = p_manufacturer and c.meta_campaign_id is not null
        and c.starts_on <= v_today
        and (c.status in ('approved', 'active', 'paused', 'paused_low_balance')
             or (c.status in ('ended', 'rejected_by_meta') and c.updated_at > now() - interval '28 days'))), '[]'::jsonb),
    'spent_total_paise', (select coalesce(sum(spend_paise), 0) from public.ad_spend_daily where manufacturer_id = p_manufacturer),
    'daily_budgets_paise', (select coalesce(sum(daily_budget_paise), 0) from public.ad_campaigns
                            where manufacturer_id = p_manufacturer and status in ('approved', 'active')));
end
$$;

-- Internal: totals per ad. A buyer who tapped several of a campaign's ads
-- counts for the first one, so the ads add up to the campaign.
create or replace function public.ad_creative_totals(p_manufacturer uuid)
returns table (
  ad_campaign_id uuid, meta_ad_id text, label text, image_path text,
  spend_paise bigint, conversations bigint, leads bigint, qualified bigint, orders bigint
)
language sql stable security definer
set search_path = public
as $$
  with spend as (
    select s.ad_campaign_id, a.key as ad, sum((a.value ->> 'spend_paise')::bigint)::bigint as spend,
           sum((a.value ->> 'conversations')::bigint)::bigint as conv
    from public.ad_spend_daily s, jsonb_each(s.per_ad) a
    where p_manufacturer is null or s.manufacturer_id = p_manufacturer
    group by s.ad_campaign_id, a.key
  ),
  firsts as (
    select distinct on (m.ad_campaign_id, a.prospect_id) m.ad_campaign_id, m.meta_ad_id, a.prospect_id
    from public.prospect_attributions a join public.ad_mappings m on m.meta_ad_id = a.ad_id and m.manufacturer_id = a.manufacturer_id
    where a.kind = 'ctwa_ad' and (p_manufacturer is null or a.manufacturer_id = p_manufacturer)
    order by m.ad_campaign_id, a.prospect_id, a.created_at
  )
  select m.ad_campaign_id, m.meta_ad_id, m.label, m.image_path, coalesce(sp.spend, 0), coalesce(sp.conv, 0),
    (select count(*) from firsts f where f.meta_ad_id = m.meta_ad_id),
    (select count(*) from firsts f join public.prospects p on p.id = f.prospect_id
      where f.meta_ad_id = m.meta_ad_id and p.stage in ('qualified', 'negotiating', 'quoted', 'first_order', 'repeat_order')),
    (select count(distinct o.id) from firsts f join public.orders o on o.prospect_id = f.prospect_id
      where f.meta_ad_id = m.meta_ad_id and o.status <> 'cancelled' and o.created_at >= c.created_at)
  from public.ad_mappings m
  join public.ad_campaigns c on c.id = m.ad_campaign_id
  left join spend sp on sp.ad_campaign_id = m.ad_campaign_id and sp.ad = m.meta_ad_id
  where p_manufacturer is null or m.manufacturer_id = p_manufacturer
  order by m.ad_campaign_id, m.label, m.meta_ad_id
$$;

create or replace function public.ad_creative_results()
returns table (
  ad_campaign_id uuid, meta_ad_id text, label text, image_path text,
  spend_paise bigint, conversations bigint, leads bigint, qualified bigint, orders bigint
)
language plpgsql stable security definer
set search_path = public
as $$
begin
  if public.auth_mid() is null or not public.is_manager() then
    perform public.app_error('forbidden', 'Owners and sales heads only', null);
  end if;
  return query select * from public.ad_creative_totals(public.auth_mid());
end
$$;

create or replace function public.sysadmin_ad_creative_results()
returns table (
  ad_campaign_id uuid, meta_ad_id text, label text, image_path text,
  spend_paise bigint, conversations bigint, leads bigint, qualified bigint, orders bigint
)
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  return query select * from public.ad_creative_totals(null);
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Screens: questions in previews, photos on the setup checklist
-- ---------------------------------------------------------------------------
drop function public.ads_overview();
create function public.ads_overview()
returns table (
  ad_campaign_id uuid, campaign_id uuid, name text, city text, radius_km integer, language text, status text,
  daily_budget_paise bigint, starts_on date, ends_on date, created_at timestamptz,
  rejection_reason text, meta_review_status text,
  template_name text, headline text, body text, prefilled_text text,
  spend_today_paise bigint, spend_7d_paise bigint, spend_30d_paise bigint, spend_total_paise bigint,
  conversations bigint, leads bigint, qualified bigint, quoted bigint, orders bigint, revenue_paise bigint,
  image_paths text[], origin text, template_id uuid, product_id uuid, goal text, review_note text, waiting_since timestamptz, questions text[]
)
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_mid uuid := public.auth_mid();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_mid is null or not public.is_manager() then
    perform public.app_error('forbidden', 'Owners and sales heads only', null);
  end if;
  return query
  with leads as (
    select a.campaign_id, a.prospect_id
    from public.prospect_attributions a
    where a.manufacturer_id = v_mid and a.kind = 'ctwa_ad' and a.campaign_id is not null
    group by a.campaign_id, a.prospect_id
  )
  select c.id, c.campaign_id, c.name, c.city, c.radius_km, c.language, c.status,
    c.daily_budget_paise, c.starts_on, c.ends_on, c.created_at, c.rejection_reason, c.meta_review_status,
    t.name, coalesce(c.creative_overrides ->> 'headline', t.headline), coalesce(c.creative_overrides ->> 'body', t.body),
    coalesce(c.creative_overrides ->> 'prefilled_text', t.prefilled_text),
    coalesce((select sum(s.spend_paise) from public.ad_spend_daily s where s.ad_campaign_id = c.id and s.day = v_today), 0)::bigint,
    coalesce((select sum(s.spend_paise) from public.ad_spend_daily s where s.ad_campaign_id = c.id and s.day > v_today - 7), 0)::bigint,
    coalesce((select sum(s.spend_paise) from public.ad_spend_daily s where s.ad_campaign_id = c.id and s.day > v_today - 30), 0)::bigint,
    coalesce((select sum(s.spend_paise) from public.ad_spend_daily s where s.ad_campaign_id = c.id), 0)::bigint,
    coalesce((select sum(s.conversations_started) from public.ad_spend_daily s where s.ad_campaign_id = c.id), 0)::bigint,
    (select count(*) from leads l where l.campaign_id = c.campaign_id),
    (select count(*) from leads l join public.prospects p on p.id = l.prospect_id
      where l.campaign_id = c.campaign_id and p.stage in ('qualified', 'negotiating', 'quoted', 'first_order', 'repeat_order')),
    (select count(*) from leads l join public.prospects p on p.id = l.prospect_id
      where l.campaign_id = c.campaign_id and p.stage in ('quoted', 'first_order', 'repeat_order')),
    (select count(distinct o.id) from public.orders o join leads l on l.prospect_id = o.prospect_id
      where l.campaign_id = c.campaign_id and o.created_at >= c.created_at),
    coalesce((select sum(o.total_paise) from public.orders o
      where o.created_at >= c.created_at
        and o.prospect_id in (select l.prospect_id from leads l where l.campaign_id = c.campaign_id)), 0)::bigint,
    case when c.creative_overrides ->> 'image_path' is not null then array[c.creative_overrides ->> 'image_path']
         else t.image_paths end,
    c.origin, c.template_id, c.product_id, c.goal, c.review_note, c.waiting_since, public.ad_questions(t, c.language)
  from public.ad_campaigns c
  join public.ad_templates t on t.id = c.template_id
  where c.manufacturer_id = v_mid
  order by c.status in ('pending_approval', 'pending_review') desc, c.status in ('ended', 'rejected'), c.created_at desc;
end
$$;

create or replace function public.sysadmin_ad_review_queue()
returns table (
  ad_campaign_id uuid, manufacturer_id uuid, manufacturer_name text, name text, city text, radius_km integer,
  language text, daily_budget_paise bigint, starts_on date, ends_on date, created_at timestamptz,
  template_name text, goal text, product_name text, creative jsonb, check_result jsonb, wallet jsonb, assets_ready boolean
)
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  return query
  select c.id, c.manufacturer_id, m.name, c.name, c.city, c.radius_km, c.language, c.daily_budget_paise, c.starts_on,
    c.ends_on, c.created_at, t.name, c.goal, p.name,
    c.creative_overrides || jsonb_build_object('consent_phrase', t.consent_phrase,
      'questions', to_jsonb(public.ad_questions(t, c.language))), c.check_result,
    public.wallet_projection(c.manufacturer_id),
    exists (select 1 from public.meta_assets a where a.manufacturer_id = c.manufacturer_id and a.ad_account_id is not null
            and a.page_id is not null) and m.whatsapp_phone_number_id is not null
  from public.ad_campaigns c
  join public.manufacturers m on m.id = c.manufacturer_id
  join public.ad_templates t on t.id = c.template_id
  left join public.products p on p.id = c.product_id
  where c.status = 'pending_review'
  order by c.created_at;
end
$$;

create or replace function public.connection_targets()
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  return jsonb_build_object(
    'checks', (select coalesce(jsonb_agg(to_jsonb(k) - 'id'), '[]'::jsonb) from public.connection_checks k),
    'manufacturers', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', m.id, 'name', m.name, 'page_id', a.page_id, 'ad_account_id', a.ad_account_id, 'waba_id', a.waba_id,
        'dataset_id', a.dataset_id, 'token_ref', a.token_ref, 'whatsapp_phone_number_id', m.whatsapp_phone_number_id,
        'whatsapp_display_number', m.whatsapp_display_number, 'go_live', a.go_live, 'go_live_passed_at', a.go_live_passed_at,
        'products', (select count(*) from public.products p where p.manufacturer_id = m.id and p.status = 'active'),
        'products_with_photo', (select count(*) from public.products p where p.manufacturer_id = m.id and p.status = 'active'
                                and cardinality(p.image_paths) > 0),
        'waiting_events', (select count(*) from public.meta_conversion_events e where e.manufacturer_id = m.id and e.status = 'waiting'),
        'waiting_ads', (select count(*) from public.ad_campaigns c where c.manufacturer_id = m.id
                        and c.waiting_since is not null and c.status = 'approved'))
        order by m.name), '[]'::jsonb)
      from public.manufacturers m left join public.meta_assets a on a.manufacturer_id = m.id));
end
$$;

-- ---------------------------------------------------------------------------
-- 5. Privileges
-- ---------------------------------------------------------------------------
revoke execute on function
  public.products_check_photos(),
  public.photo_under_review(text),
  public.create_product_from_photo(text),
  public.ad_questions(public.ad_templates, text),
  public.ad_check_questions(text, text[], text),
  public.ad_creative_totals(uuid),
  public.ad_creative_results(),
  public.sysadmin_ad_creative_results(),
  public.ads_overview()
from public, anon, authenticated;

grant execute on function
  public.photo_under_review(text),
  public.create_product_from_photo(text),
  public.ad_creative_results(),
  public.sysadmin_ad_creative_results(),
  public.ads_overview()
to authenticated, service_role;
