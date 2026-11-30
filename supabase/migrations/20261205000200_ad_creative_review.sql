-- Ad creative studio, phase 2: manufacturers write their own ads from the
-- template library, and Distrik reviews them before they go to Meta.
--
--   manufacturer submits (ad-creative function, after its checks)
--     -> pending_review  ("With Distrik")
--   system admin approves -> approved, launched through meta-ads-manage
--   system admin sends back with a reason -> rejected, manufacturer notified
--
-- Campaigns the admin proposes keep the old path (pending_approval, approved
-- by the manufacturer). A manufacturer never approves its own ad: it wrote it.
--
-- submit_ad_campaign is for the ad-creative function only (service role). It
-- re-checks what must never slip through even if that function had a bug:
-- the consent line, unfilled placeholders, prices below the price rules and
-- the wallet's budget guard.

-- ---------------------------------------------------------------------------
-- 1. Columns and status
-- ---------------------------------------------------------------------------
alter table public.ad_campaigns drop constraint ad_campaigns_status_check;
alter table public.ad_campaigns add constraint ad_campaigns_status_check check (status in ('draft', 'pending_review',
  'pending_approval', 'approved', 'active', 'paused', 'paused_low_balance', 'rejected', 'rejected_by_meta', 'ended'));

alter table public.ad_campaigns
  -- who wrote the creative: the Distrik team (admin) or the manufacturer
  add column origin text not null default 'admin' check (origin in ('admin', 'manufacturer')),
  add column goal text check (goal in ('new_retailers', 'distributors', 'festive', 'launch', 'horeca_bulk', 'first_order', 'reorder')),
  add column category text,
  add column product_id uuid references public.products(id) on delete set null,
  -- ad-creative's check result at submission, shown to the reviewer
  add column check_result jsonb,
  add column reviewed_by uuid references auth.users(id) on delete set null,
  add column reviewed_at timestamptz,
  add column review_note text;

-- ---------------------------------------------------------------------------
-- 2. Storage: a company's own ad images, and previews of active templates
-- ---------------------------------------------------------------------------
-- ads/<manufacturer_id>/<file>: uploaded from the ad studio.
create policy ad_creatives_tenant_own on storage.objects for all to authenticated
  using (bucket_id = 'ad-creatives' and (storage.foldername(objects.name))[1] = 'ads'
         and (storage.foldername(objects.name))[2] = public.auth_mid()::text and public.has_permission('approve_ads'))
  with check (bucket_id = 'ad-creatives' and (storage.foldername(objects.name))[1] = 'ads'
              and (storage.foldername(objects.name))[2] = public.auth_mid()::text and public.has_permission('approve_ads'));
-- templates/<template_id>/<file> of active templates, so suggestions can be previewed.
create policy ad_creatives_active_templates on storage.objects for select to authenticated
  using (bucket_id = 'ad-creatives' and (storage.foldername(objects.name))[1] = 'templates'
         and public.has_permission('approve_ads')
         and exists (select 1 from public.ad_templates t
                     where t.id::text = (storage.foldername(objects.name))[2] and t.status = 'active'));

-- ---------------------------------------------------------------------------
-- 3. Submitting a manufacturer's ad
-- ---------------------------------------------------------------------------
-- Lowest price an ad may show for a product: the floor of its cheapest tier,
-- else its list price. Null when the catalogue has no price.
create or replace function public.ad_min_price(p_product uuid)
returns bigint
language sql stable security definer
set search_path = public
as $$
  select coalesce((select min(r.floor_price_paise) from public.discount_rules r where r.product_id = p.id),
                  p.distributor_price_paise)
  from public.products p where p.id = p_product
$$;

-- Rupee amounts written with ₹, Rs or INR, in paise.
create or replace function public.ad_text_amounts(p_text text)
returns bigint[]
language sql immutable
as $$
  select coalesce(array_agg(round(replace(m[1], ',', '')::numeric * 100)::bigint), '{}')
  from regexp_matches(coalesce(p_text, ''), '(?:₹|\mrs\.?|\minr)\s*([0-9][0-9,]*(?:\.[0-9]+)?)', 'gi') as m
$$;

create or replace function public.submit_ad_campaign(
  p_user uuid,
  p_manufacturer uuid,
  p_creative jsonb,
  p_check jsonb,
  p_city text,
  p_daily_budget_paise bigint,
  p_radius_km integer default 15,
  p_starts_on date default null,
  p_ends_on date default null,
  p_goal text default null,
  p_name text default null,
  p_state text default null
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_t public.ad_templates%rowtype;
  v_p public.products%rowtype;
  v_headline text := btrim(coalesce(p_creative ->> 'headline', ''));
  v_body text := btrim(coalesce(p_creative ->> 'body', ''));
  v_prefilled text := btrim(coalesce(p_creative ->> 'prefilled_text', ''));
  v_offer text := btrim(coalesce(p_creative ->> 'offer', ''));
  v_lang text := coalesce(nullif(p_creative ->> 'language', ''), 'en');
  v_min bigint;
  v_amount bigint;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_name text;
  v_campaign uuid;
  v_id uuid;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Submitted through the ad studio only', null);
  end if;
  if not exists (select 1 from public.profiles where user_id = p_user and manufacturer_id = p_manufacturer and active
                   and (role = 'owner' or (role = 'sales_head' and 'approve_ads' = any (permissions)))) then
    perform public.app_error('forbidden', 'Only the owner or someone allowed to approve ads can submit ads', null);
  end if;

  select * into v_t from public.ad_templates where id = (p_creative ->> 'template_id')::uuid;
  if not found or v_t.status <> 'active' then
    perform public.app_error('invalid_template', 'This template is no longer available. Pick another.', 'template_id');
  end if;
  select * into v_p from public.products
  where id = nullif(p_creative ->> 'product_id', '')::uuid and manufacturer_id = p_manufacturer and status = 'active';
  if not found then
    perform public.app_error('products_required', 'Pick one of your active products', 'product_id');
  end if;

  -- The opt-in line, word for word, in what WhatsApp fills in for the buyer.
  if position(lower(v_t.consent_phrase) in lower(v_prefilled)) = 0 then
    perform public.app_error('consent_phrase_missing', 'The WhatsApp message must keep the opt-in line', 'prefilled_text');
  end if;
  if v_headline = '' or v_body = '' then
    perform public.app_error('invalid_input', 'Write a headline and the ad text', 'headline');
  end if;
  if length(v_headline) > 40 then
    perform public.app_error('invalid_input', 'Keep the headline to 40 characters', 'headline');
  end if;
  if (v_headline || v_body || v_prefilled || v_offer) ~ '[{}\[\]]' then
    perform public.app_error('unfilled_placeholder', 'The ad still has a template placeholder', 'body');
  end if;

  -- No price below what the price rules allow.
  v_min := public.ad_min_price(v_p.id);
  foreach v_amount in array public.ad_text_amounts(v_headline || ' ' || v_body || ' ' || v_offer) loop
    if v_min is null then
      perform public.app_error('price_not_allowed', v_p.name || ' has no price in your catalogue, so the ad can''t show one', 'body');
    end if;
    if v_amount < v_min then
      perform public.app_error('price_below_rules', 'A price in the ad is below the lowest price your price rules allow', 'body');
    end if;
  end loop;

  if coalesce(btrim(p_city), '') = '' then
    perform public.app_error('city_required', 'Pick a city', 'city');
  end if;
  if p_daily_budget_paise is null or p_daily_budget_paise < 10000 then
    perform public.app_error('invalid_budget', 'The daily budget must be at least ₹100', 'daily_budget_paise');
  end if;
  if p_radius_km is null or p_radius_km not between 1 and 80 then
    perform public.app_error('invalid_radius', 'Pick a radius between 1 and 80 km', 'radius_km');
  end if;
  if coalesce(p_starts_on, v_today) < v_today then
    perform public.app_error('invalid_dates', 'The start date has passed', 'starts_on');
  end if;
  if p_ends_on is not null and p_ends_on < coalesce(p_starts_on, v_today) then
    perform public.app_error('invalid_dates', 'The end date is before the start date', 'ends_on');
  end if;
  -- The wallet must already cover this budget on top of what is running.
  perform public.ad_budget_guard(p_manufacturer, p_daily_budget_paise);

  v_name := coalesce(nullif(btrim(p_name), ''), 'Ads · ' || initcap(btrim(p_city)) || ' · ' || v_p.name);
  v_campaign := public.create_inbound_campaign_for(p_manufacturer, left(v_name, 120), array[v_p.id], p_city, p_state);

  insert into public.ad_campaigns (manufacturer_id, campaign_id, template_id, name, city, radius_km, language,
    creative_overrides, daily_budget_paise, starts_on, ends_on, status, proposed_by, origin, goal, category, product_id,
    check_result)
  values (p_manufacturer, v_campaign, v_t.id, left(v_name, 120), initcap(btrim(p_city)), p_radius_km, v_lang,
    jsonb_build_object('headline', v_headline, 'body', v_body, 'prefilled_text', v_prefilled,
      'offer', nullif(v_offer, ''), 'image_path', nullif(p_creative ->> 'image_path', ''), 'product_id', v_p.id),
    p_daily_budget_paise, coalesce(p_starts_on, v_today), p_ends_on, 'pending_review', p_user, 'manufacturer',
    coalesce(p_goal, v_t.goal), v_p.category, v_p.id, p_check)
  returning id into v_id;

  insert into public.lead_sources (manufacturer_id, kind, campaign_id, label, config, created_by)
  values (p_manufacturer, 'ctwa_ad', v_campaign, left(v_name, 120), jsonb_build_object('ad_campaign_id', v_id), p_user);

  perform public.write_audit(p_manufacturer, 'submit_ad_campaign', 'ad_campaign', v_id,
    jsonb_build_object('template_id', v_t.id, 'daily_budget_paise', p_daily_budget_paise, 'city', p_city, 'by', p_user));
  perform public.notify_users(null, public.sysadmin_users(), 'ad_campaign_submitted',
    (select name from public.manufacturers where id = p_manufacturer) || ' sent an ad for review',
    initcap(btrim(p_city)) || ' · ₹' || to_char(p_daily_budget_paise / 100.0, 'FM99,99,99,990') || ' a day',
    '/system/ads?review=' || v_id, 'ad_submitted:' || v_id, '{in_app,email}');
  return v_id;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Review by the system admin
-- ---------------------------------------------------------------------------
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
    c.creative_overrides || jsonb_build_object('consent_phrase', t.consent_phrase), c.check_result,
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

-- approve: launches on Meta at once (sandbox or live per META_ADS_PROVIDER).
-- send_back: rejected with a reason the manufacturer sees; they can duplicate
-- the ad, fix it and submit again.
create or replace function public.sysadmin_review_ad_campaign(p_id uuid, p_decision text, p_note text default null)
returns text
language plpgsql security definer
set search_path = public
as $$
declare
  v_c public.ad_campaigns%rowtype;
begin
  perform public.require_system_admin();
  if p_decision not in ('approve', 'send_back') then
    perform public.app_error('invalid_decision', 'Decision must be approve or send_back', 'decision');
  end if;
  select * into v_c from public.ad_campaigns where id = p_id for update;
  if not found then
    perform public.app_error('not_found', 'Ad campaign not found', 'id');
  end if;
  if v_c.status <> 'pending_review' then
    perform public.app_error('already_decided', 'This ad is no longer waiting for review', 'id');
  end if;
  if p_decision = 'send_back' and coalesce(length(btrim(p_note)), 0) < 3 then
    perform public.app_error('reason_required', 'Tell the manufacturer what to change', 'note');
  end if;

  if p_decision = 'approve' then
    perform public.ad_budget_guard(v_c.manufacturer_id, v_c.daily_budget_paise);
    update public.ad_campaigns
    set status = 'approved', approved_by = auth.uid(), approved_at = now(), reviewed_by = auth.uid(), reviewed_at = now(),
        review_note = nullif(btrim(p_note), ''), updated_at = now()
    where id = p_id;
    perform public.sysadmin_launch_ad_campaign(p_id);
  else
    update public.ad_campaigns
    set status = 'rejected', rejection_reason = btrim(p_note), reviewed_by = auth.uid(), reviewed_at = now(),
        review_note = btrim(p_note), updated_at = now()
    where id = p_id;
    update public.campaigns set status = 'completed', status_detail = 'Ad sent back for changes' where id = v_c.campaign_id;
  end if;

  perform public.write_audit(v_c.manufacturer_id, 'review_ad_campaign', 'ad_campaign', p_id,
    jsonb_build_object('decision', p_decision, 'note', p_note));
  perform public.notify_users(v_c.manufacturer_id,
    (select array_agg(distinct u) from unnest(public.permitted_users(v_c.manufacturer_id, 'approve_ads') || v_c.proposed_by) u
     where u is not null),
    'ad_campaign_reviewed',
    case when p_decision = 'approve' then 'Your ad for ' || v_c.city || ' is approved and going to Meta'
         else 'Your ad for ' || v_c.city || ' needs changes' end,
    coalesce(btrim(p_note), ''), '/ads?campaign=' || p_id, 'ad_reviewed:' || p_id, '{in_app,email}');
  return case when p_decision = 'approve' then 'approved' else 'sent_back' end;
end
$$;

-- ---------------------------------------------------------------------------
-- 5. The manufacturer's Ads page: its own creative, and why an ad came back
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
  image_paths text[], origin text, template_id uuid, product_id uuid, goal text, review_note text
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
    c.origin, c.template_id, c.product_id, c.goal, c.review_note
  from public.ad_campaigns c
  join public.ad_templates t on t.id = c.template_id
  where c.manufacturer_id = v_mid
  order by c.status in ('pending_approval', 'pending_review') desc, c.status in ('ended', 'rejected'), c.created_at desc;
end
$$;

-- ---------------------------------------------------------------------------
-- 6. meta-ads-manage gets the product, so admin-proposed copy is filled too
-- ---------------------------------------------------------------------------
create or replace function public.ad_op_load(p_ad_campaign uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_c public.ad_campaigns%rowtype;
  v_action text;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  select * into v_c from public.ad_campaigns where id = p_ad_campaign;
  if not found then
    return jsonb_build_object('action', 'none', 'reason', 'not_found');
  end if;
  v_action := case
    when v_c.meta_campaign_id is null then
      case when v_c.status = 'approved' and v_c.launch_requested_at is not null then 'create' else 'none' end
    when not v_c.meta_sync_pending then 'none'
    when v_c.status in ('approved', 'active') then 'activate'
    else 'pause'
  end;
  return jsonb_build_object(
    'action', v_action,
    'campaign', to_jsonb(v_c),
    'template', (select to_jsonb(t) from public.ad_templates t where t.id = v_c.template_id),
    'assets', (select to_jsonb(a) - 'health' from public.meta_assets a where a.manufacturer_id = v_c.manufacturer_id),
    'whatsapp_phone_number_id', (select whatsapp_phone_number_id from public.manufacturers where id = v_c.manufacturer_id),
    'whatsapp_display_number', (select whatsapp_display_number from public.manufacturers where id = v_c.manufacturer_id),
    'manufacturer_name', (select name from public.manufacturers where id = v_c.manufacturer_id),
    -- Fills {product} {price} {moq} in an admin-proposed campaign's template copy.
    'product', (select jsonb_build_object('name', p.name, 'unit', p.unit,
                  'distributor_price_paise', p.distributor_price_paise, 'moq', p.moq, 'image_paths', p.image_paths)
                from public.products p
                where p.id = coalesce(v_c.product_id,
                  (select cp.product_ids[1] from public.campaigns cp where cp.id = v_c.campaign_id))));
end
$$;

-- ---------------------------------------------------------------------------
-- 7. Privileges
-- ---------------------------------------------------------------------------
revoke execute on function
  public.ad_min_price(uuid),
  public.submit_ad_campaign(uuid, uuid, jsonb, jsonb, text, bigint, integer, date, date, text, text, text),
  public.sysadmin_ad_review_queue(),
  public.sysadmin_review_ad_campaign(uuid, text, text),
  public.ads_overview()
from public, anon, authenticated;

grant execute on function public.submit_ad_campaign(uuid, uuid, jsonb, jsonb, text, bigint, integer, date, date, text, text, text)
  to service_role;
grant execute on function
  public.sysadmin_ad_review_queue(),
  public.sysadmin_review_ad_campaign(uuid, text, text),
  public.ads_overview()
to authenticated, service_role;
grant execute on function public.ad_text_amounts(text) to authenticated, service_role;
