-- Lead acquisition, part 2: Meta Click to WhatsApp ads.
--
-- Agency model: Distrik's Business Portfolio holds one ad account per
-- manufacturer; ads run from the manufacturer's Page and WhatsApp number.
-- The system admin sets up assets and proposes campaigns; the manufacturer
-- (owner, or a sales head with approve_ads) approves them.
--
-- Tenants read their own rows. Every write goes through a security definer
-- function. The system admin has no direct table access: the console uses the
-- sysadmin_* functions, which return configuration, money and counts only.

-- ---------------------------------------------------------------------------
-- 1. Permission: approving ad campaigns and budget changes
-- ---------------------------------------------------------------------------
alter table public.profiles drop constraint profiles_permissions_valid;
alter table public.profiles add constraint profiles_permissions_valid check (
  permissions <@ array['review_leads', 'resolve_duplicates', 'assign_leads', 'launch_campaigns', 'override_reviews',
                       'approve_ads']::text[]
);

create or replace function public.set_member_permissions(p_user uuid, p_permissions text[])
returns text[]
language plpgsql security definer
set search_path = public
as $$
declare
  v_target public.profiles%rowtype;
  v_clean text[];
begin
  if public.auth_role() <> 'owner' then
    perform public.app_error('forbidden', 'Only the owner can change team permissions', null);
  end if;
  select * into v_target from public.profiles where user_id = p_user for update;
  if not found or v_target.manufacturer_id is distinct from public.auth_mid() then
    perform public.app_error('not_found', 'Team member not found', 'user_id');
  end if;
  if v_target.role <> 'sales_head' then
    perform public.app_error('invalid_role', 'Lead permissions can be delegated to sales heads only', 'user_id');
  end if;
  select coalesce(array_agg(distinct x order by x), '{}') into v_clean from unnest(coalesce(p_permissions, '{}')) x;
  if not (v_clean <@ array['review_leads', 'resolve_duplicates', 'assign_leads', 'launch_campaigns', 'override_reviews',
                           'approve_ads']::text[]) then
    perform public.app_error('invalid_permission', 'Unknown permission', 'permissions');
  end if;
  update public.profiles set permissions = v_clean where user_id = p_user;
  perform public.write_audit(v_target.manufacturer_id, 'set_member_permissions', 'profile', p_user,
    jsonb_build_object('from', v_target.permissions, 'to', v_clean));
  return v_clean;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------
create table public.meta_assets (
  manufacturer_id uuid primary key references public.manufacturers(id) on delete cascade,
  waba_id text,
  page_id text,
  ad_account_id text unique,
  dataset_id text,
  business_verification text not null default 'unknown'
    check (business_verification in ('unknown', 'pending', 'verified', 'rejected')),
  status text not null default 'pending' check (status in ('pending', 'connected', 'error')),
  health jsonb not null default '{}'::jsonb,
  last_checked_at timestamptz,
  -- Name of the Edge Function secret or Vault entry holding the token. Never the token.
  token_ref text not null default 'META_SYSTEM_USER_TOKEN',
  updated_at timestamptz not null default now()
);

create table public.ad_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  objective text not null default 'conversations' check (objective in ('conversations')),
  headline text not null,
  body text not null,
  image_paths text[] not null default '{}',
  languages text[] not null default '{en}',
  prefilled_text text not null,
  -- The words in prefilled_text that ask for offers. Checked against the text
  -- that actually arrives: a buyer who deletes them has not opted in to offers.
  consent_phrase text not null,
  quick_replies text[] not null default '{}',
  default_targeting jsonb not null default '{"radius_km": 15, "age_min": 21}'::jsonb,
  placements text[] not null default '{facebook_feed,instagram_feed,instagram_stories}',
  status text not null default 'draft' check (status in ('draft', 'active', 'archived')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (position(lower(consent_phrase) in lower(prefilled_text)) > 0)
);

create table public.ad_campaigns (
  id uuid primary key default gen_random_uuid(),
  manufacturer_id uuid not null references public.manufacturers(id) on delete cascade,
  campaign_id uuid not null references public.campaigns(id) on delete restrict,
  template_id uuid not null references public.ad_templates(id) on delete restrict,
  name text not null,
  city text not null,
  radius_km integer not null default 15 check (radius_km between 1 and 80),
  language text not null default 'en',
  creative_overrides jsonb not null default '{}'::jsonb,
  meta_campaign_id text unique,
  meta_adset_id text,
  daily_budget_paise bigint not null check (daily_budget_paise >= 10000),
  starts_on date not null default (now() at time zone 'Asia/Kolkata')::date,
  ends_on date,
  status text not null default 'pending_approval' check (status in ('draft', 'pending_approval', 'approved', 'active',
    'paused', 'paused_low_balance', 'rejected', 'rejected_by_meta', 'ended')),
  meta_review_status text,
  -- Set when the wanted state changed here (approved, paused, resumed) and
  -- meta-ads-manage still has to push it to Meta.
  meta_sync_pending boolean not null default false,
  proposed_by uuid references auth.users(id) on delete set null,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  rejection_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_on is null or ends_on >= starts_on)
);
create index on public.ad_campaigns (manufacturer_id, status);

create table public.ad_mappings (
  meta_ad_id text primary key,
  meta_adset_id text,
  ad_campaign_id uuid not null references public.ad_campaigns(id) on delete cascade,
  manufacturer_id uuid not null references public.manufacturers(id) on delete cascade,
  label text,
  created_at timestamptz not null default now()
);
create index on public.ad_mappings (ad_campaign_id);

create table public.ad_change_requests (
  id uuid primary key default gen_random_uuid(),
  manufacturer_id uuid not null references public.manufacturers(id) on delete cascade,
  ad_campaign_id uuid not null references public.ad_campaigns(id) on delete cascade,
  changes jsonb not null,
  reason text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  proposed_by uuid references auth.users(id) on delete set null,
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now()
);
create index on public.ad_change_requests (manufacturer_id, status);

-- Spend is kept per campaign and day; per_ad breaks it down for creative tests.
-- debited_paise is what the wallet has been charged for this day so far.
create table public.ad_spend_daily (
  id uuid primary key default gen_random_uuid(),
  manufacturer_id uuid not null references public.manufacturers(id) on delete cascade,
  ad_campaign_id uuid not null references public.ad_campaigns(id) on delete cascade,
  day date not null,
  spend_paise bigint not null default 0 check (spend_paise >= 0),
  debited_paise bigint not null default 0 check (debited_paise >= 0),
  impressions bigint not null default 0,
  clicks bigint not null default 0,
  conversations_started integer not null default 0,
  per_ad jsonb not null default '{}'::jsonb,
  synced_at timestamptz not null default now(),
  unique (ad_campaign_id, day)
);
create index on public.ad_spend_daily (manufacturer_id, day);

alter table public.meta_assets enable row level security;
alter table public.ad_templates enable row level security;
alter table public.ad_campaigns enable row level security;
alter table public.ad_mappings enable row level security;
alter table public.ad_change_requests enable row level security;
alter table public.ad_spend_daily enable row level security;
grant select on public.meta_assets, public.ad_templates, public.ad_campaigns, public.ad_mappings,
  public.ad_change_requests, public.ad_spend_daily to authenticated;

-- Managers read their own ad data. Reps don't need it.
create policy tenant_read on public.meta_assets for select to authenticated
  using (manufacturer_id = public.auth_mid() and public.is_manager());
create policy tenant_read on public.ad_campaigns for select to authenticated
  using (manufacturer_id = public.auth_mid() and public.is_manager());
create policy tenant_read on public.ad_mappings for select to authenticated
  using (manufacturer_id = public.auth_mid() and public.is_manager());
create policy tenant_read on public.ad_change_requests for select to authenticated
  using (manufacturer_id = public.auth_mid() and public.is_manager());
create policy tenant_read on public.ad_spend_daily for select to authenticated
  using (manufacturer_id = public.auth_mid() and public.is_manager());
-- Templates hold no tenant data; managers see the ones used in their campaigns.
create policy tenant_read on public.ad_templates for select to authenticated
  using (exists (select 1 from public.ad_campaigns c
                 where c.template_id = ad_templates.id and c.manufacturer_id = public.auth_mid())
         and public.is_manager());

-- ---------------------------------------------------------------------------
-- 3. System admin: assets, templates, proposing campaigns
-- ---------------------------------------------------------------------------
create or replace function public.require_system_admin()
returns void
language plpgsql stable
as $$
begin
  if not (public.is_system_admin() or public.is_trusted()) then
    perform public.app_error('forbidden', 'System administrators only', null);
  end if;
end
$$;

create or replace function public.sysadmin_set_meta_assets(p_manufacturer uuid, p_assets jsonb)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_key text;
begin
  perform public.require_system_admin();
  if not exists (select 1 from public.manufacturers where id = p_manufacturer) then
    perform public.app_error('not_found', 'Tenant not found', null);
  end if;
  for v_key in select jsonb_object_keys(coalesce(p_assets, '{}'::jsonb)) loop
    if v_key not in ('waba_id', 'page_id', 'ad_account_id', 'dataset_id', 'business_verification', 'status',
                     'health', 'token_ref') then
      perform public.app_error('invalid_field', 'Field ' || v_key || ' cannot be set', v_key);
    end if;
  end loop;
  if (p_assets ->> 'ad_account_id') is not null and exists (
      select 1 from public.meta_assets where ad_account_id = btrim(p_assets ->> 'ad_account_id')
        and manufacturer_id <> p_manufacturer) then
    perform public.app_error('conflict', 'This ad account belongs to another tenant', 'ad_account_id');
  end if;

  insert into public.meta_assets (manufacturer_id) values (p_manufacturer) on conflict do nothing;
  update public.meta_assets set
    waba_id = case when p_assets ? 'waba_id' then nullif(btrim(p_assets ->> 'waba_id'), '') else waba_id end,
    page_id = case when p_assets ? 'page_id' then nullif(btrim(p_assets ->> 'page_id'), '') else page_id end,
    ad_account_id = case when p_assets ? 'ad_account_id' then nullif(btrim(p_assets ->> 'ad_account_id'), '') else ad_account_id end,
    dataset_id = case when p_assets ? 'dataset_id' then nullif(btrim(p_assets ->> 'dataset_id'), '') else dataset_id end,
    business_verification = coalesce(p_assets ->> 'business_verification', business_verification),
    status = coalesce(p_assets ->> 'status', status),
    health = coalesce(p_assets -> 'health', health),
    token_ref = coalesce(nullif(btrim(p_assets ->> 'token_ref'), ''), token_ref),
    last_checked_at = case when p_assets ? 'health' then now() else last_checked_at end,
    updated_at = now()
  where manufacturer_id = p_manufacturer;

  perform public.write_audit(p_manufacturer, 'set_meta_assets', 'manufacturer', p_manufacturer,
    p_assets - 'health');
  return (select to_jsonb(a) from public.meta_assets a where manufacturer_id = p_manufacturer);
end
$$;

create or replace function public.sysadmin_meta_assets()
returns table (
  manufacturer_id uuid, manufacturer_name text, whatsapp_phone_number_id text, whatsapp_display_number text,
  waba_id text, page_id text, ad_account_id text, dataset_id text, business_verification text, status text,
  health jsonb, last_checked_at timestamptz
)
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  return query
  select m.id, m.name, m.whatsapp_phone_number_id, m.whatsapp_display_number,
         a.waba_id, a.page_id, a.ad_account_id, a.dataset_id,
         coalesce(a.business_verification, 'unknown'), coalesce(a.status, 'pending'),
         coalesce(a.health, '{}'::jsonb), a.last_checked_at
  from public.manufacturers m
  left join public.meta_assets a on a.manufacturer_id = m.id
  order by m.name;
end
$$;

create or replace function public.sysadmin_upsert_ad_template(p_id uuid, p_template jsonb)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_id uuid := p_id;
  v_prefilled text := btrim(coalesce(p_template ->> 'prefilled_text', ''));
  v_phrase text := btrim(coalesce(p_template ->> 'consent_phrase', ''));
begin
  perform public.require_system_admin();
  if coalesce(btrim(p_template ->> 'name'), '') = '' or coalesce(btrim(p_template ->> 'headline'), '') = ''
     or coalesce(btrim(p_template ->> 'body'), '') = '' then
    perform public.app_error('invalid_input', 'Name, headline and body are required', null);
  end if;
  if v_prefilled = '' or v_phrase = '' then
    perform public.app_error('consent_phrase_required',
      'The prefilled message needs a consent line, for example "please send me rates and offers"', 'consent_phrase');
  end if;
  if position(lower(v_phrase) in lower(v_prefilled)) = 0 then
    perform public.app_error('consent_phrase_missing', 'The consent line must appear in the prefilled message', 'consent_phrase');
  end if;
  if coalesce(p_template ->> 'status', 'draft') not in ('draft', 'active', 'archived') then
    perform public.app_error('invalid_input', 'Unknown status', 'status');
  end if;

  if v_id is null then
    insert into public.ad_templates (name, headline, body, image_paths, languages, prefilled_text, consent_phrase,
      quick_replies, default_targeting, placements, status, created_by)
    values (btrim(p_template ->> 'name'), btrim(p_template ->> 'headline'), btrim(p_template ->> 'body'),
      coalesce(array(select jsonb_array_elements_text(p_template -> 'image_paths')), '{}'),
      coalesce(nullif(array(select jsonb_array_elements_text(p_template -> 'languages')), '{}'), '{en}'),
      v_prefilled, v_phrase,
      coalesce(array(select jsonb_array_elements_text(p_template -> 'quick_replies')), '{}'),
      coalesce(p_template -> 'default_targeting', '{"radius_km": 15, "age_min": 21}'::jsonb),
      coalesce(nullif(array(select jsonb_array_elements_text(p_template -> 'placements')), '{}'),
               '{facebook_feed,instagram_feed,instagram_stories}'),
      coalesce(p_template ->> 'status', 'draft'), auth.uid())
    returning id into v_id;
  else
    update public.ad_templates set
      name = btrim(p_template ->> 'name'), headline = btrim(p_template ->> 'headline'), body = btrim(p_template ->> 'body'),
      image_paths = coalesce(array(select jsonb_array_elements_text(p_template -> 'image_paths')), image_paths),
      languages = coalesce(nullif(array(select jsonb_array_elements_text(p_template -> 'languages')), '{}'), languages),
      prefilled_text = v_prefilled, consent_phrase = v_phrase,
      quick_replies = coalesce(array(select jsonb_array_elements_text(p_template -> 'quick_replies')), quick_replies),
      default_targeting = coalesce(p_template -> 'default_targeting', default_targeting),
      placements = coalesce(nullif(array(select jsonb_array_elements_text(p_template -> 'placements')), '{}'), placements),
      status = coalesce(p_template ->> 'status', status), updated_at = now()
    where id = v_id;
    if not found then
      perform public.app_error('not_found', 'Template not found', 'id');
    end if;
  end if;
  return v_id;
end
$$;

create or replace function public.sysadmin_ad_templates()
returns setof public.ad_templates
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  return query select * from public.ad_templates order by status = 'archived', name;
end
$$;

-- Proposes a campaign. It creates the inbound Distrik campaign the ad feeds,
-- and the ctwa_ad lead source that inbound attribution resolves to.
create or replace function public.sysadmin_propose_ad_campaign(
  p_manufacturer uuid,
  p_template uuid,
  p_product_ids uuid[],
  p_city text,
  p_daily_budget_paise bigint,
  p_radius_km integer default 15,
  p_starts_on date default null,
  p_ends_on date default null,
  p_language text default 'en',
  p_name text default null,
  p_state text default null
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_template public.ad_templates%rowtype;
  v_name text;
  v_campaign uuid;
  v_id uuid;
begin
  perform public.require_system_admin();
  select * into v_template from public.ad_templates where id = p_template;
  if not found or v_template.status <> 'active' then
    perform public.app_error('invalid_template', 'Pick an active ad template', 'template_id');
  end if;
  if coalesce(btrim(p_city), '') = '' then
    perform public.app_error('city_required', 'Pick a city', 'city');
  end if;
  if p_product_ids is null or cardinality(p_product_ids) = 0 then
    perform public.app_error('products_required', 'Pick at least one product', 'product_ids');
  end if;
  if p_daily_budget_paise is null or p_daily_budget_paise < 10000 then
    perform public.app_error('invalid_budget', 'The daily budget must be at least ₹100', 'daily_budget_paise');
  end if;
  if not exists (select 1 from public.meta_assets where manufacturer_id = p_manufacturer and ad_account_id is not null
                 and page_id is not null) then
    perform public.app_error('assets_missing', 'Connect the Page and ad account first', null);
  end if;

  v_name := coalesce(nullif(btrim(p_name), ''), 'Ads · ' || initcap(btrim(p_city)) || ' · ' ||
                     to_char(now() at time zone 'Asia/Kolkata', 'Mon YYYY'));
  v_campaign := public.create_inbound_campaign_for(p_manufacturer, v_name, p_product_ids, p_city, p_state);

  insert into public.ad_campaigns (manufacturer_id, campaign_id, template_id, name, city, radius_km, language,
    daily_budget_paise, starts_on, ends_on, status, proposed_by)
  values (p_manufacturer, v_campaign, p_template, v_name, initcap(btrim(p_city)), coalesce(p_radius_km, 15),
    coalesce(nullif(p_language, ''), 'en'), p_daily_budget_paise,
    coalesce(p_starts_on, (now() at time zone 'Asia/Kolkata')::date), p_ends_on, 'pending_approval', auth.uid())
  returning id into v_id;

  insert into public.lead_sources (manufacturer_id, kind, campaign_id, label, config, created_by)
  values (p_manufacturer, 'ctwa_ad', v_campaign, v_name, jsonb_build_object('ad_campaign_id', v_id), auth.uid());

  perform public.write_audit(p_manufacturer, 'propose_ad_campaign', 'ad_campaign', v_id,
    jsonb_build_object('daily_budget_paise', p_daily_budget_paise, 'city', p_city, 'template_id', p_template));
  perform public.notify_users(p_manufacturer, public.permitted_users(p_manufacturer, 'approve_ads'),
    'ad_campaign_proposed', 'New ad campaign for ' || initcap(btrim(p_city)) || ' awaits your approval',
    'Daily budget ₹' || to_char(p_daily_budget_paise / 100.0, 'FM99,99,99,990'), '/ads?campaign=' || v_id,
    'ad_proposed:' || v_id, '{in_app,email}');
  return v_id;
end
$$;

-- Ad ids come from Meta when the campaign is created (meta-ads-manage) or
-- are entered by hand for ads built in Ads Manager.
create or replace function public.sysadmin_map_ad(
  p_ad_campaign uuid, p_meta_ad_id text, p_meta_adset_id text default null, p_label text default null
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_c public.ad_campaigns%rowtype;
begin
  perform public.require_system_admin();
  select * into v_c from public.ad_campaigns where id = p_ad_campaign;
  if not found then
    perform public.app_error('not_found', 'Ad campaign not found', 'ad_campaign_id');
  end if;
  if coalesce(btrim(p_meta_ad_id), '') = '' then
    perform public.app_error('invalid_input', 'Enter the Meta ad id', 'meta_ad_id');
  end if;
  if exists (select 1 from public.ad_mappings where meta_ad_id = btrim(p_meta_ad_id) and ad_campaign_id <> p_ad_campaign) then
    perform public.app_error('conflict', 'This ad is mapped to another campaign', 'meta_ad_id');
  end if;
  insert into public.ad_mappings (meta_ad_id, meta_adset_id, ad_campaign_id, manufacturer_id, label)
  values (btrim(p_meta_ad_id), nullif(btrim(p_meta_adset_id), ''), p_ad_campaign, v_c.manufacturer_id, p_label)
  on conflict (meta_ad_id) do update set meta_adset_id = excluded.meta_adset_id, label = excluded.label;
  return jsonb_build_object('ok', true);
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Manufacturer: approve or reject proposals and change requests
-- ---------------------------------------------------------------------------
create or replace function public.decide_ad_campaign(p_id uuid, p_decision text, p_note text default null)
returns text
language plpgsql security definer
set search_path = public
as $$
declare
  v_c public.ad_campaigns%rowtype;
begin
  if not public.has_permission('approve_ads') then
    perform public.app_error('forbidden', 'You do not have permission to approve ads', null);
  end if;
  if p_decision not in ('approve', 'reject') then
    perform public.app_error('invalid_decision', 'Decision must be approve or reject', 'decision');
  end if;
  select * into v_c from public.ad_campaigns where id = p_id for update;
  if not found or v_c.manufacturer_id is distinct from public.auth_mid() then
    perform public.app_error('not_found', 'Ad campaign not found', 'id');
  end if;
  if v_c.status <> 'pending_approval' then
    perform public.app_error('already_decided', 'This campaign is no longer waiting for approval', 'id');
  end if;
  if p_decision = 'reject' and coalesce(length(btrim(p_note)), 0) < 3 then
    perform public.app_error('reason_required', 'Give a reason for rejecting', 'note');
  end if;
  if p_decision = 'approve' then
    perform public.ad_budget_guard(v_c.manufacturer_id, v_c.daily_budget_paise);
  end if;

  update public.ad_campaigns
  set status = case when p_decision = 'approve' then 'approved' else 'rejected' end,
      approved_by = case when p_decision = 'approve' then auth.uid() end,
      approved_at = case when p_decision = 'approve' then now() end,
      rejection_reason = case when p_decision = 'reject' then btrim(p_note) end,
      meta_sync_pending = (p_decision = 'approve'),
      updated_at = now()
  where id = p_id;
  if p_decision = 'reject' then
    update public.campaigns set status = 'completed', status_detail = 'Ad campaign rejected' where id = v_c.campaign_id;
  end if;

  perform public.write_audit(v_c.manufacturer_id, 'decide_ad_campaign', 'ad_campaign', p_id,
    jsonb_build_object('decision', p_decision, 'note', p_note));
  perform public.notify_users(null, public.sysadmin_users(), 'ad_campaign_decided',
    v_c.name || case when p_decision = 'approve' then ' approved' else ' rejected' end,
    coalesce(p_note, ''), '/system/ads', 'ad_decided:' || p_id, '{in_app}');
  return case when p_decision = 'approve' then 'approved' else 'rejected' end;
end
$$;

create or replace function public.request_ad_change(p_ad_campaign uuid, p_changes jsonb, p_reason text default null)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_c public.ad_campaigns%rowtype;
  v_key text;
  v_id uuid;
begin
  select * into v_c from public.ad_campaigns where id = p_ad_campaign;
  if not found then
    perform public.app_error('not_found', 'Ad campaign not found', 'ad_campaign_id');
  end if;
  if not (public.is_system_admin() or public.is_trusted()
          or (v_c.manufacturer_id = public.auth_mid() and public.has_permission('approve_ads'))) then
    perform public.app_error('forbidden', 'You cannot change this campaign', null);
  end if;
  if p_changes is null or p_changes = '{}'::jsonb then
    perform public.app_error('invalid_input', 'Nothing to change', 'changes');
  end if;
  for v_key in select jsonb_object_keys(p_changes) loop
    if v_key not in ('daily_budget_paise', 'ends_on', 'radius_km') then
      perform public.app_error('invalid_field', 'Field ' || v_key || ' cannot be changed here', v_key);
    end if;
  end loop;
  if p_changes ? 'daily_budget_paise' and (p_changes ->> 'daily_budget_paise')::bigint < 10000 then
    perform public.app_error('invalid_budget', 'The daily budget must be at least ₹100', 'daily_budget_paise');
  end if;
  insert into public.ad_change_requests (manufacturer_id, ad_campaign_id, changes, reason, proposed_by)
  values (v_c.manufacturer_id, p_ad_campaign, p_changes, p_reason, auth.uid())
  returning id into v_id;
  -- The approver proposing a change for their own tenant approves it directly.
  if v_c.manufacturer_id = public.auth_mid() then
    perform public.decide_ad_change(v_id, 'approve', 'Requested by an approver');
  else
    perform public.notify_users(v_c.manufacturer_id, public.permitted_users(v_c.manufacturer_id, 'approve_ads'),
      'ad_change_proposed', 'A change to ' || v_c.name || ' awaits your approval', coalesce(p_reason, ''),
      '/ads?campaign=' || p_ad_campaign, 'ad_change:' || v_id, '{in_app,email}');
  end if;
  return v_id;
end
$$;

create or replace function public.decide_ad_change(p_id uuid, p_decision text, p_note text default null)
returns text
language plpgsql security definer
set search_path = public
as $$
declare
  v_r public.ad_change_requests%rowtype;
  v_c public.ad_campaigns%rowtype;
begin
  if not public.has_permission('approve_ads') then
    perform public.app_error('forbidden', 'You do not have permission to approve ads', null);
  end if;
  if p_decision not in ('approve', 'reject') then
    perform public.app_error('invalid_decision', 'Decision must be approve or reject', 'decision');
  end if;
  select * into v_r from public.ad_change_requests where id = p_id for update;
  if not found or v_r.manufacturer_id is distinct from public.auth_mid() then
    perform public.app_error('not_found', 'Change request not found', 'id');
  end if;
  if v_r.status <> 'pending' then
    perform public.app_error('already_decided', 'This change was already decided', 'id');
  end if;
  select * into v_c from public.ad_campaigns where id = v_r.ad_campaign_id for update;
  if p_decision = 'approve' then
    if v_r.changes ? 'daily_budget_paise' and (v_r.changes ->> 'daily_budget_paise')::bigint > v_c.daily_budget_paise
       and v_c.status in ('approved', 'active') then
      perform public.ad_budget_guard(v_c.manufacturer_id,
        (v_r.changes ->> 'daily_budget_paise')::bigint - v_c.daily_budget_paise);
    end if;
    update public.ad_campaigns set
      daily_budget_paise = coalesce((v_r.changes ->> 'daily_budget_paise')::bigint, daily_budget_paise),
      ends_on = case when v_r.changes ? 'ends_on' then (v_r.changes ->> 'ends_on')::date else ends_on end,
      radius_km = coalesce((v_r.changes ->> 'radius_km')::integer, radius_km),
      meta_sync_pending = meta_sync_pending or status in ('approved', 'active'),
      updated_at = now()
    where id = v_c.id;
  end if;
  update public.ad_change_requests
  set status = case when p_decision = 'approve' then 'approved' else 'rejected' end,
      decided_by = auth.uid(), decided_at = now(), decision_note = p_note
  where id = p_id;
  perform public.write_audit(v_r.manufacturer_id, 'decide_ad_change', 'ad_campaign', v_c.id,
    jsonb_build_object('decision', p_decision, 'changes', v_r.changes));
  return case when p_decision = 'approve' then 'approved' else 'rejected' end;
end
$$;

-- Kill switch for the owner (or an approver) and the system admin. The
-- meta-ads-manage worker pushes the pause to Meta.
create or replace function public.pause_all_ads(p_manufacturer uuid default null, p_reason text default null)
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  v_mid uuid := coalesce(p_manufacturer, public.auth_mid());
  v_count integer;
begin
  if not (public.is_system_admin() or public.is_trusted()
          or (v_mid = public.auth_mid() and public.has_permission('approve_ads'))) then
    perform public.app_error('forbidden', 'You cannot pause these ads', null);
  end if;
  update public.ad_campaigns set status = 'paused', meta_sync_pending = true, updated_at = now()
  where manufacturer_id = v_mid and status in ('approved', 'active', 'paused_low_balance');
  get diagnostics v_count = row_count;
  perform public.write_audit(v_mid, 'pause_all_ads', 'manufacturer', v_mid,
    jsonb_build_object('reason', p_reason, 'campaigns', v_count));
  return v_count;
end
$$;

-- System admin console: campaigns and results across tenants, counts only.
create or replace function public.sysadmin_ads_overview()
returns table (
  ad_campaign_id uuid, manufacturer_id uuid, manufacturer_name text, name text, city text, status text,
  daily_budget_paise bigint, starts_on date, ends_on date,
  spend_today_paise bigint, spend_7d_paise bigint, spend_30d_paise bigint,
  conversations_30d bigint, leads bigint, qualified bigint, orders bigint, revenue_paise bigint
)
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  return query
  with today as (select (now() at time zone 'Asia/Kolkata')::date as d)
  select c.id, c.manufacturer_id, m.name, c.name, c.city, c.status, c.daily_budget_paise, c.starts_on, c.ends_on,
    coalesce((select sum(s.spend_paise) from public.ad_spend_daily s, today where s.ad_campaign_id = c.id and s.day = today.d), 0)::bigint,
    coalesce((select sum(s.spend_paise) from public.ad_spend_daily s, today where s.ad_campaign_id = c.id and s.day > today.d - 7), 0)::bigint,
    coalesce((select sum(s.spend_paise) from public.ad_spend_daily s, today where s.ad_campaign_id = c.id and s.day > today.d - 30), 0)::bigint,
    coalesce((select sum(s.conversations_started) from public.ad_spend_daily s, today where s.ad_campaign_id = c.id and s.day > today.d - 30), 0)::bigint,
    (select count(distinct a.prospect_id) from public.prospect_attributions a where a.campaign_id = c.campaign_id),
    (select count(distinct a.prospect_id) from public.prospect_attributions a join public.prospects p on p.id = a.prospect_id
      where a.campaign_id = c.campaign_id and p.stage in ('qualified', 'quoted', 'negotiating', 'first_order', 'repeat_order')),
    (select count(distinct o.id) from public.orders o
      where o.prospect_id in (select a.prospect_id from public.prospect_attributions a where a.campaign_id = c.campaign_id)
        and o.created_at >= c.created_at),
    coalesce((select sum(o.total_paise) from public.orders o
      where o.prospect_id in (select a.prospect_id from public.prospect_attributions a where a.campaign_id = c.campaign_id)
        and o.created_at >= c.created_at), 0)::bigint
  from public.ad_campaigns c
  join public.manufacturers m on m.id = c.manufacturer_id
  order by c.status = 'ended', m.name, c.created_at desc;
end
$$;

-- ---------------------------------------------------------------------------
-- 5. Privileges
-- ---------------------------------------------------------------------------
revoke execute on function
  public.require_system_admin(),
  public.sysadmin_set_meta_assets(uuid, jsonb),
  public.sysadmin_meta_assets(),
  public.sysadmin_upsert_ad_template(uuid, jsonb),
  public.sysadmin_ad_templates(),
  public.sysadmin_propose_ad_campaign(uuid, uuid, uuid[], text, bigint, integer, date, date, text, text, text),
  public.sysadmin_map_ad(uuid, text, text, text),
  public.decide_ad_campaign(uuid, text, text),
  public.request_ad_change(uuid, jsonb, text),
  public.decide_ad_change(uuid, text, text),
  public.pause_all_ads(uuid, text),
  public.sysadmin_ads_overview()
from public, anon;

grant execute on function
  public.require_system_admin(),
  public.sysadmin_set_meta_assets(uuid, jsonb),
  public.sysadmin_meta_assets(),
  public.sysadmin_upsert_ad_template(uuid, jsonb),
  public.sysadmin_ad_templates(),
  public.sysadmin_propose_ad_campaign(uuid, uuid, uuid[], text, bigint, integer, date, date, text, text, text),
  public.sysadmin_map_ad(uuid, text, text, text),
  public.decide_ad_campaign(uuid, text, text),
  public.request_ad_change(uuid, jsonb, text),
  public.decide_ad_change(uuid, text, text),
  public.pause_all_ads(uuid, text),
  public.sysadmin_ads_overview()
to authenticated, service_role;
