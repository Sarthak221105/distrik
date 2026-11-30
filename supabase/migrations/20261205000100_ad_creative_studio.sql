-- Ad creative studio, phase 1: the template library learns what each template
-- is for (goal, buyer types, categories, season), which facts it needs
-- (placeholders), what a manufacturer may change, and per-language copy.
--
-- Placeholders: {product} {brand} {city} {offer} {price} {moq}. Text in square
-- brackets is optional: "[Only {price} per jar.]" is dropped when the product
-- has no price, so one template reads well for every catalogue. A placeholder
-- outside brackets is required; templates whose required facts a manufacturer
-- lacks are not suggested to it.
--
-- The consent phrase never contains a placeholder and must appear, word for
-- word, in the prefilled message of every language. Manufacturers cannot edit
-- the prefilled message at all (enforced by ad-creative's check).

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------
alter table public.ad_templates
  add column goal text not null default 'new_retailers' check (goal in
    ('new_retailers', 'distributors', 'festive', 'launch', 'horeca_bulk', 'first_order', 'reorder')),
  add column audience text[] not null default '{}' check (audience <@ array[
    'kirana', 'general_trade', 'distributor', 'wholesaler', 'horeca', 'pharmacy', 'modern_trade']),
  -- Product categories it suits, as written in the catalogue. Empty means any.
  add column categories text[] not null default '{}',
  add column season_start text check (season_start ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),
  add column season_end text check (season_end ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),
  -- {"headline": {"max_length": 40}, "body": {"max_length": 300}, "image": {}, "offer": {"max_length": 40}}
  add column editable_fields jsonb not null default
    '{"headline": {"max_length": 40}, "body": {"max_length": 300}, "image": {}, "offer": {"max_length": 40}}'::jsonb,
  -- product_photo: the ad uses the manufacturer's product photo.
  -- fixed: the ad uses the images uploaded to the template.
  add column image_slot text not null default 'product_photo' check (image_slot in ('product_photo', 'fixed')),
  -- {"hi": {"headline", "body", "prefilled_text"}, "hinglish": {...}}. The base
  -- fields are the copy for languages[1].
  add column variants jsonb not null default '{}'::jsonb,
  add constraint ad_templates_season_pair check ((season_start is null) = (season_end is null));

-- Templates made before this were built around uploaded images.
update public.ad_templates set image_slot = 'fixed' where cardinality(image_paths) > 0;

-- ---------------------------------------------------------------------------
-- 2. Validation helpers
-- ---------------------------------------------------------------------------
create or replace function public.ad_placeholders()
returns text[]
language sql immutable
as $$ select array['product', 'brand', 'city', 'offer', 'price', 'moq'] $$;

-- Placeholders in a text that are not known, e.g. {produt}.
create or replace function public.ad_unknown_placeholders(p_text text)
returns text[]
language sql immutable
as $$
  select coalesce(array_agg(distinct m[1]), '{}')
  from regexp_matches(coalesce(p_text, ''), '\{([^{}]*)\}', 'g') as m
  where m[1] <> all (public.ad_placeholders())
$$;

-- Raises when a template's copy is unusable. p_lang names the language in the
-- message so the editor can point at the right tab.
create or replace function public.ad_check_copy(
  p_lang text, p_headline text, p_body text, p_prefilled text, p_phrase text
)
returns void
language plpgsql immutable
as $$
declare
  v_bad text[];
  v_suffix text := case when p_lang is null then '' else ' (' || p_lang || ')' end;
begin
  if coalesce(btrim(p_headline), '') = '' or coalesce(btrim(p_body), '') = '' or coalesce(btrim(p_prefilled), '') = '' then
    perform public.app_error('invalid_input', 'Headline, ad copy and prefilled message are required' || v_suffix,
      coalesce('variant_' || p_lang, 'headline'));
  end if;
  v_bad := public.ad_unknown_placeholders(p_headline) || public.ad_unknown_placeholders(p_body)
           || public.ad_unknown_placeholders(p_prefilled);
  if cardinality(v_bad) > 0 then
    perform public.app_error('unknown_placeholder', 'Unknown placeholder {' || v_bad[1] || '}' || v_suffix ||
      '. Use {product}, {brand}, {city}, {offer}, {price} or {moq}', coalesce('variant_' || p_lang, 'body'));
  end if;
  if position(lower(p_phrase) in lower(p_prefilled)) = 0 then
    perform public.app_error('consent_phrase_missing',
      'The consent line must appear in the prefilled message' || v_suffix, coalesce('variant_' || p_lang, 'consent_phrase'));
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Saving a template
-- ---------------------------------------------------------------------------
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

  if v_id is null then
    insert into public.ad_templates (name, headline, body, image_paths, languages, prefilled_text, consent_phrase,
      quick_replies, default_targeting, placements, status, created_by, goal, audience, categories, season_start,
      season_end, editable_fields, image_slot, variants)
    values (btrim(p_template ->> 'name'), btrim(p_template ->> 'headline'), btrim(p_template ->> 'body'), v_images,
      coalesce(nullif(array(select jsonb_array_elements_text(p_template -> 'languages')), '{}'), '{en}'),
      v_prefilled, v_phrase,
      coalesce(array(select jsonb_array_elements_text(p_template -> 'quick_replies')), '{}'),
      coalesce(p_template -> 'default_targeting', '{"radius_km": 15, "age_min": 21}'::jsonb),
      coalesce(nullif(array(select jsonb_array_elements_text(p_template -> 'placements')), '{}'),
               '{facebook_feed,instagram_feed,instagram_stories}'),
      v_status, auth.uid(), coalesce(p_template ->> 'goal', 'new_retailers'),
      coalesce(array(select jsonb_array_elements_text(p_template -> 'audience')), '{}'),
      coalesce(array(select btrim(jsonb_array_elements_text(p_template -> 'categories'))), '{}'),
      p_template ->> 'season_start', p_template ->> 'season_end', v_editable, v_slot, v_variants)
    returning id into v_id;
  else
    update public.ad_templates set
      name = btrim(p_template ->> 'name'), headline = btrim(p_template ->> 'headline'), body = btrim(p_template ->> 'body'),
      image_paths = v_images,
      languages = coalesce(nullif(array(select jsonb_array_elements_text(p_template -> 'languages')), '{}'), languages),
      prefilled_text = v_prefilled, consent_phrase = v_phrase,
      quick_replies = coalesce(array(select jsonb_array_elements_text(p_template -> 'quick_replies')), quick_replies),
      default_targeting = coalesce(p_template -> 'default_targeting', default_targeting),
      placements = coalesce(nullif(array(select jsonb_array_elements_text(p_template -> 'placements')), '{}'), placements),
      status = v_status,
      goal = coalesce(p_template ->> 'goal', goal),
      audience = case when p_template ? 'audience'
                      then array(select jsonb_array_elements_text(p_template -> 'audience')) else audience end,
      categories = case when p_template ? 'categories'
                        then array(select btrim(jsonb_array_elements_text(p_template -> 'categories'))) else categories end,
      season_start = case when p_template ? 'season_start' then p_template ->> 'season_start' else season_start end,
      season_end = case when p_template ? 'season_end' then p_template ->> 'season_end' else season_end end,
      editable_fields = v_editable, image_slot = v_slot, variants = v_variants,
      updated_at = now()
    where id = v_id;
  end if;
  return v_id;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. What ad-creative needs to suggest and check ads for the caller's company
-- ---------------------------------------------------------------------------
-- Catalogue facts only: names, categories, list prices, the lowest price the
-- price rules allow, MOQ and photos. Never cost, never buyer data.
create or replace function public.ad_creative_context()
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_mid uuid := public.auth_mid();
begin
  if not public.has_permission('approve_ads') then
    perform public.app_error('forbidden', 'Only the owner or someone allowed to approve ads can create ads', null);
  end if;
  return jsonb_build_object(
    'today', (now() at time zone 'Asia/Kolkata')::date,
    'manufacturer', (select jsonb_build_object('name', m.name, 'city', m.city, 'state', m.state,
        'industry', m.settings ->> 'industry', 'buyer_types', coalesce(m.settings -> 'taxonomy', '[]'::jsonb))
      from public.manufacturers m where m.id = v_mid),
    'cities', (select coalesce(jsonb_agg(distinct c), '[]'::jsonb) from (
        select m.city as c from public.manufacturers m where m.id = v_mid and m.city is not null
        union select a.city from public.ad_campaigns a where a.manufacturer_id = v_mid
        union select cp.target_city from public.campaigns cp where cp.manufacturer_id = v_mid and cp.target_city is not null) x),
    'products', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'sku', p.sku, 'category', p.category, 'unit', p.unit,
        'mrp_paise', p.mrp_paise, 'distributor_price_paise', p.distributor_price_paise, 'moq', p.moq,
        'image_paths', p.image_paths,
        'min_price_paise', coalesce((select min(r.floor_price_paise) from public.discount_rules r where r.product_id = p.id),
                                    p.distributor_price_paise),
        'max_discount_pct', (select max(r.max_discount_pct) from public.discount_rules r where r.product_id = p.id))
        order by p.name), '[]'::jsonb)
      from public.products p where p.manufacturer_id = v_mid and p.status = 'active'),
    'templates', (select coalesce(jsonb_agg(to_jsonb(t) - 'created_by' order by t.name), '[]'::jsonb)
      from public.ad_templates t where t.status = 'active'));
end
$$;

-- ---------------------------------------------------------------------------
-- 5. Privileges
-- ---------------------------------------------------------------------------
revoke execute on function
  public.ad_check_copy(text, text, text, text, text),
  public.ad_creative_context()
from public, anon, authenticated;

grant execute on function public.ad_creative_context() to authenticated, service_role;
grant execute on function public.ad_placeholders(), public.ad_unknown_placeholders(text) to authenticated, service_role;
