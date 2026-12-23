-- Meta ads automation, phase 2: optimise for buyers, not chats.
--
-- A purchase campaign asks Meta to find people likely to order. It ships
-- switched off. It needs, for each manufacturer:
--   * enough Purchase events sent in the last 30 days. Meta's docs (checked
--     2026-12-24) give no number; 10 is what third-party guides report, so it
--     is a setting labelled as our assumption, and an admin can override it.
--   * a passed purchase check: the connections function asks Meta, in
--     validate-only mode, which documented ad set form it accepts, because its
--     pages disagree. The accepted form is stored and used at launch.
-- Changing the goal can restart Meta's learning, so a purchase campaign is a
-- new campaign beside the old one, never an edit of it.
--
-- Which orders are reported: Meta says messaging events "should only represent
-- customer interactions that occur in the messaging thread". An order counts
-- when its purchase order arrived as a WhatsApp message. Orders a rep closes
-- by phone and uploads by hand are recorded as skipped and never sent.

-- ---------------------------------------------------------------------------
-- 1. Settings and columns
-- ---------------------------------------------------------------------------
create table public.ad_settings (
  id boolean primary key default true check (id),
  purchase_enabled boolean not null default false,
  -- Our assumption, not Meta's rule.
  purchase_min_events integer not null default 10 check (purchase_min_events between 1 and 1000),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.ad_settings default values;
alter table public.ad_settings enable row level security;
revoke all on public.ad_settings from anon, authenticated;
grant select, insert, update on public.ad_settings to service_role;

alter table public.ad_campaigns
  add column optimize_for text not null default 'conversations' check (optimize_for in ('conversations', 'purchase')),
  -- the conversations campaign a purchase campaign was started from
  add column source_campaign_id uuid references public.ad_campaigns(id) on delete set null,
  -- the headline, text and message that actually went to Meta: a copy uses
  -- these, so a template edited later never slips an unapproved creative in
  add column launched_copy jsonb;
-- One open purchase campaign per source.
create unique index ad_campaigns_one_purchase on public.ad_campaigns (source_campaign_id)
  where optimize_for = 'purchase' and status not in ('ended', 'rejected', 'rejected_by_meta');

alter table public.meta_assets
  -- {"ok", "sandbox", "variant", "detail", "at"} from the last purchase check
  add column purchase_check jsonb,
  -- lets a manufacturer start before the minimum number of events
  add column purchase_override boolean not null default false,
  add column purchase_override_reason text;

-- ---------------------------------------------------------------------------
-- 2. Only orders from the WhatsApp thread are reported
-- ---------------------------------------------------------------------------
create or replace function public.conversion_on_order()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  v_id := public.record_conversion_event(new.prospect_id, 'Purchase', new.id, new.total_paise,
    exists (select 1 from public.purchase_orders po where po.id = new.po_id and po.message_id is not null));
  return null;
end
$$;

-- p_in_thread false records the event as skipped: visible in signal health,
-- never sent.
drop function public.record_conversion_event(uuid, text, uuid, bigint);
create or replace function public.record_conversion_event(
  p_prospect uuid, p_event text, p_order uuid default null, p_value_paise bigint default null,
  p_in_thread boolean default true
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_mid uuid;
  v_clid text;
  v_id uuid;
begin
  select a.manufacturer_id, a.ctwa_clid into v_mid, v_clid
  from public.prospect_attributions a
  where a.prospect_id = p_prospect and a.kind = 'ctwa_ad' and nullif(a.ctwa_clid, '') is not null
  order by a.created_at desc
  limit 1;
  if v_clid is null then
    return null;
  end if;
  insert into public.meta_conversion_events (manufacturer_id, prospect_id, order_id, event_name, event_key, ctwa_clid,
    value_paise, status, error)
  values (v_mid, p_prospect, p_order, p_event,
    case when p_order is not null then 'order:' || p_order else 'prospect:' || p_prospect || ':' || p_event end,
    v_clid, p_value_paise, case when p_in_thread then 'pending' else 'skipped' end,
    case when not p_in_thread then 'Closed outside WhatsApp, so it is not a messaging event' end)
  on conflict (event_key) do nothing
  returning id into v_id;
  if v_id is not null and p_in_thread then
    perform public.queue_send('meta_conversions', jsonb_build_object('event_id', v_id));
  end if;
  return v_id;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Eligibility
-- ---------------------------------------------------------------------------
create or replace function public.ad_purchase_eligibility(p_manufacturer uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_s public.ad_settings%rowtype;
  v_a public.meta_assets%rowtype;
  v_n integer;
  v_reasons text[] := '{}';
  v_sandbox boolean;
begin
  select * into v_s from public.ad_settings;
  select * into v_a from public.meta_assets where manufacturer_id = p_manufacturer;
  v_sandbox := coalesce((v_a.purchase_check ->> 'sandbox')::boolean, false);
  -- Sandbox events never count towards a live campaign.
  select count(*) into v_n from public.meta_conversion_events e
  where e.manufacturer_id = p_manufacturer and e.event_name = 'Purchase' and e.status = 'sent'
    and e.sent_at > now() - interval '30 days' and (v_sandbox or e.response ->> 'provider' is distinct from 'sandbox');
  if not v_s.purchase_enabled then
    v_reasons := v_reasons || 'Ads that look for buyers are not switched on yet'::text;
  end if;
  if v_a.dataset_id is null or v_a.waba_id is null then
    v_reasons := v_reasons || 'Orders are not being reported to Meta yet: the dataset or WhatsApp account is missing'::text;
  end if;
  if not coalesce((v_a.purchase_check ->> 'ok')::boolean, false) then
    v_reasons := v_reasons || 'Meta has not yet accepted this kind of ad for the account'::text;
  end if;
  if v_n < v_s.purchase_min_events and not coalesce(v_a.purchase_override, false) then
    v_reasons := v_reasons || (v_n || ' of ' || v_s.purchase_min_events || ' WhatsApp orders reported to Meta in the last 30 days');
  end if;
  return jsonb_build_object('eligible', cardinality(v_reasons) = 0, 'reasons', to_jsonb(v_reasons), 'purchases_30d', v_n,
    'min_events', v_s.purchase_min_events, 'override', coalesce(v_a.purchase_override, false));
end
$$;

-- The images a campaign really runs with: those sent to Meta, else its own
-- choice, else what its template would use.
create or replace function public.ad_campaign_images(p_id uuid)
returns text[]
language sql stable security definer
set search_path = public
as $$
  select coalesce(
    nullif(array(select m.image_path from public.ad_mappings m where m.ad_campaign_id = c.id and m.image_path is not null order by m.label, m.meta_ad_id), '{}'),
    case when c.creative_overrides ->> 'image_path' is not null then array[c.creative_overrides ->> 'image_path'] end,
    case when t.image_slot = 'fixed' then t.image_paths
         else (select p.image_paths[1:1] from public.products p
               where p.id = coalesce(c.product_id, (select cp.product_ids[1] from public.campaigns cp where cp.id = c.campaign_id))) end,
    '{}')
  from public.ad_campaigns c join public.ad_templates t on t.id = c.template_id where c.id = p_id
$$;

-- For the Ads page: the running campaigns worth a purchase campaign beside them.
create or replace function public.purchase_suggestions()
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_mid uuid := public.auth_mid();
  v_e jsonb;
begin
  if v_mid is null or not public.is_manager() then
    perform public.app_error('forbidden', 'Owners and sales heads only', null);
  end if;
  v_e := public.ad_purchase_eligibility(v_mid);
  if not (v_e ->> 'eligible')::boolean then
    return jsonb_build_object('eligible', false, 'campaigns', '[]'::jsonb);
  end if;
  return jsonb_build_object('eligible', true, 'purchases_30d', v_e -> 'purchases_30d',
    'early', (v_e ->> 'purchases_30d')::integer < (v_e ->> 'min_events')::integer, 'campaigns', coalesce((
    select jsonb_agg(jsonb_build_object('ad_campaign_id', c.id, 'name', c.name, 'daily_budget_paise', c.daily_budget_paise) order by c.created_at)
    from public.ad_campaigns c join public.ad_templates t on t.id = c.template_id
    where c.manufacturer_id = v_mid and c.status = 'active' and c.optimize_for = 'conversations' and c.meta_review_status = 'approved'
      and cardinality(public.ad_campaign_images(c.id)) > 0
      and t.status = 'active' and (c.ends_on is null or c.ends_on > (now() at time zone 'Asia/Kolkata')::date)
      and not exists (select 1 from public.ad_campaigns s where s.source_campaign_id = c.id and s.optimize_for = 'purchase'
                        and s.status not in ('ended', 'rejected', 'rejected_by_meta'))), '[]'::jsonb));
end
$$;

-- The manufacturer's yes. The creative is the one Distrik already approved, so
-- it goes straight to "approved" and an admin launches it, like any campaign
-- the manufacturer has approved. The old campaign keeps running untouched.
create or replace function public.start_purchase_campaign(p_source uuid, p_daily_budget_paise bigint)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_c public.ad_campaigns%rowtype;
  v_e jsonb;
  v_name text;
  v_campaign uuid;
  v_id uuid;
  v_products uuid[];
  v_images text[];
  v_state text;
begin
  if not public.has_permission('approve_ads') then
    perform public.app_error('forbidden', 'You do not have permission to approve ads', null);
  end if;
  select * into v_c from public.ad_campaigns where id = p_source for update;
  if not found or v_c.manufacturer_id is distinct from public.auth_mid() then
    perform public.app_error('not_found', 'Ad campaign not found', 'id');
  end if;
  if v_c.optimize_for <> 'conversations' or v_c.status <> 'active' or v_c.meta_review_status is distinct from 'approved' then
    perform public.app_error('invalid_state', 'Start from a running ad that Meta has approved', 'id');
  end if;
  if exists (select 1 from public.ad_campaigns s where s.source_campaign_id = p_source and s.optimize_for = 'purchase'
             and s.status not in ('ended', 'rejected', 'rejected_by_meta')) then
    perform public.app_error('already_started', 'This ad already has one that looks for buyers', 'id');
  end if;
  v_e := public.ad_purchase_eligibility(v_c.manufacturer_id);
  if not (v_e ->> 'eligible')::boolean then
    perform public.app_error('not_eligible', (select string_agg(r, '. ') from jsonb_array_elements_text(v_e -> 'reasons') r), null);
  end if;
  if p_daily_budget_paise is null or p_daily_budget_paise < 10000 then
    perform public.app_error('invalid_budget', 'The daily budget must be at least ₹100', 'daily_budget_paise');
  end if;
  v_images := public.ad_campaign_images(p_source);
  if cardinality(v_images) = 0 then
    perform public.app_error('image_required', 'This ad has no image to copy. Create a new ad with a photo instead.', 'id');
  end if;
  perform public.ad_budget_guard(v_c.manufacturer_id, p_daily_budget_paise);

  v_name := left(v_c.name, 108) || ' · Buyers';
  select product_ids, target_state into v_products, v_state from public.campaigns where id = v_c.campaign_id;
  v_campaign := public.create_inbound_campaign_for(v_c.manufacturer_id, v_name, v_products, v_c.city, v_state);
  insert into public.ad_campaigns (manufacturer_id, campaign_id, template_id, name, city, radius_km, language, creative_overrides,
    daily_budget_paise, starts_on, ends_on, status, proposed_by, approved_by, approved_at, origin, goal, category, product_id,
    check_result, latitude, longitude, optimize_for, source_campaign_id)
  values (v_c.manufacturer_id, v_campaign, v_c.template_id, v_name, v_c.city, v_c.radius_km, v_c.language,
    v_c.creative_overrides || coalesce(v_c.launched_copy, '{}'::jsonb) || jsonb_build_object('image_path', v_images[1], 'image_paths', to_jsonb(v_images)),
    p_daily_budget_paise, (now() at time zone 'Asia/Kolkata')::date, v_c.ends_on, 'approved', auth.uid(), auth.uid(), now(), v_c.origin,
    v_c.goal, v_c.category, v_c.product_id, v_c.check_result, v_c.latitude, v_c.longitude, 'purchase', p_source)
  returning id into v_id;
  insert into public.lead_sources (manufacturer_id, kind, campaign_id, label, config, created_by)
  values (v_c.manufacturer_id, 'ctwa_ad', v_campaign, v_name, jsonb_build_object('ad_campaign_id', v_id), auth.uid());

  perform public.write_audit(v_c.manufacturer_id, 'start_purchase_campaign', 'ad_campaign', v_id,
    jsonb_build_object('source', p_source, 'daily_budget_paise', p_daily_budget_paise, 'eligibility', v_e));
  perform public.notify_users(null, public.sysadmin_users(), 'ad_campaign_decided', v_name || ' approved, ready to launch',
    'It looks for buyers instead of chats', '/system/ads', 'purchase_started:' || v_id, '{in_app}');
  return v_id;
end
$$;

create or replace function public.sysadmin_launch_ad_campaign(p_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_c public.ad_campaigns%rowtype;
  v_missing text[];
  v_e jsonb;
begin
  perform public.require_system_admin();
  select * into v_c from public.ad_campaigns where id = p_id for update;
  if not found then
    perform public.app_error('not_found', 'Ad campaign not found', 'id');
  end if;
  if v_c.status <> 'approved' or v_c.meta_campaign_id is not null then
    perform public.app_error('invalid_state', 'Only an approved campaign that is not on Meta yet can be launched', 'id');
  end if;
  if v_c.ends_on is not null and v_c.ends_on < (now() at time zone 'Asia/Kolkata')::date then
    perform public.app_error('campaign_ended', 'This campaign has passed its end date', 'id');
  end if;
  -- Approved campaigns already count in the guard; this re-checks the wallet today.
  perform public.ad_budget_guard(v_c.manufacturer_id, 0);
  if v_c.waiting_since is not null then
    perform public.app_error('confirm_required', 'This ad was waiting for Meta. Confirm it under Waiting ads, which checks it again first', 'id');
  end if;
  if v_c.optimize_for = 'purchase' then
    v_e := public.ad_purchase_eligibility(v_c.manufacturer_id);
    if not (v_e ->> 'eligible')::boolean then
      perform public.app_error('not_eligible', (select string_agg(r, '. ') from jsonb_array_elements_text(v_e -> 'reasons') r), 'id');
    end if;
  end if;
  -- Nothing to launch on yet: the ad waits, and an admin confirms it later.
  v_missing := public.meta_assets_missing(v_c.manufacturer_id);
  if cardinality(v_missing) > 0 then
    perform public.ad_set_waiting(p_id, 'Not connected yet: ' || array_to_string(v_missing, ', '));
    return jsonb_build_object('queued', false, 'waiting', true, 'missing', to_jsonb(v_missing));
  end if;
  update public.ad_campaigns
  set launch_requested_at = now(), meta_sync_pending = true, meta_sync_error = null, updated_at = now()
  where id = p_id;
  perform public.queue_send('ad_ops', jsonb_build_object('ad_campaign_id', p_id));
  perform public.write_audit(v_c.manufacturer_id, 'launch_ad_campaign', 'ad_campaign', p_id, '{}'::jsonb);
  return jsonb_build_object('queued', true);
end
$$;

drop function public.ad_op_created(uuid, text, text, jsonb);
create or replace function public.ad_op_created(
  p_ad_campaign uuid, p_meta_campaign_id text, p_meta_adset_id text, p_ads jsonb, p_copy jsonb default null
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
      meta_synced_at = now(), meta_sync_error = null,
      launched_copy = coalesce(p_copy, launched_copy)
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

-- ---------------------------------------------------------------------------
-- 4. Admin: settings, override, signal health
-- ---------------------------------------------------------------------------
create or replace function public.sysadmin_ad_settings()
returns public.ad_settings
language plpgsql stable security definer
set search_path = public
as $$
declare
  v public.ad_settings%rowtype;
begin
  perform public.require_system_admin();
  select * into v from public.ad_settings;
  return v;
end
$$;

create or replace function public.sysadmin_set_ad_settings(p_purchase_enabled boolean, p_purchase_min_events integer)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  if p_purchase_min_events is null or p_purchase_min_events not between 1 and 1000 then
    perform public.app_error('invalid_input', 'Enter a number from 1 to 1000', 'purchase_min_events');
  end if;
  update public.ad_settings set purchase_enabled = coalesce(p_purchase_enabled, purchase_enabled),
    purchase_min_events = p_purchase_min_events, updated_by = auth.uid(), updated_at = now() where id;
  perform public.write_audit(null, 'set_ad_settings', 'ad_settings', null,
    jsonb_build_object('purchase_enabled', p_purchase_enabled, 'purchase_min_events', p_purchase_min_events));
end
$$;

create or replace function public.sysadmin_set_purchase_override(p_manufacturer uuid, p_on boolean, p_reason text default null)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  if p_on and coalesce(length(btrim(p_reason)), 0) < 3 then
    perform public.app_error('reason_required', 'Say why it may start early', 'reason');
  end if;
  insert into public.meta_assets (manufacturer_id) values (p_manufacturer) on conflict do nothing;
  update public.meta_assets set purchase_override = p_on, purchase_override_reason = case when p_on then btrim(p_reason) end, updated_at = now()
  where manufacturer_id = p_manufacturer;
  perform public.write_audit(p_manufacturer, 'set_purchase_override', 'manufacturer', p_manufacturer,
    jsonb_build_object('on', p_on, 'reason', p_reason));
end
$$;

create or replace function public.record_purchase_check(p_manufacturer uuid, p_result jsonb)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  update public.meta_assets set purchase_check = p_result where manufacturer_id = p_manufacturer;
end
$$;

-- Buyers keep arriving from ads but nothing has reached Meta for 2 days.
create or replace function public.ad_signal_stopped(p_manufacturer uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.meta_conversion_events where manufacturer_id = p_manufacturer and status <> 'skipped'
                 and created_at between now() - interval '2 days' and now() - interval '2 hours')
     and exists (select 1 from public.meta_conversion_events where manufacturer_id = p_manufacturer and status = 'sent')
     and not exists (select 1 from public.meta_conversion_events where manufacturer_id = p_manufacturer and status = 'sent'
                     and sent_at > now() - interval '2 days')
$$;

create or replace function public.sysadmin_signal_health()
returns table (
  manufacturer_id uuid, manufacturer_name text, sent bigint, waiting bigint, failed bigint, expired bigint, outside_whatsapp bigint,
  ad_orders bigint, ad_orders_sent bigint, median_delay_seconds numeric, last_sent_at timestamptz, last_error text, stopped boolean,
  purchase jsonb, purchase_check jsonb, override_reason text
)
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  return query
  select m.id, m.name,
    count(*) filter (where e.status = 'sent'),
    count(*) filter (where e.status in ('waiting', 'pending')),
    count(*) filter (where e.status = 'failed'),
    count(*) filter (where e.status = 'expired'),
    count(*) filter (where e.status = 'skipped'),
    (select count(distinct o.id) from public.orders o join public.prospect_attributions a on a.prospect_id = o.prospect_id and a.kind = 'ctwa_ad'
      where o.manufacturer_id = m.id and o.status <> 'cancelled' and o.created_at > now() - interval '30 days'),
    count(*) filter (where e.event_name = 'Purchase' and e.status = 'sent' and e.value_paise > 0),
    round(percentile_cont(0.5) within group (order by extract(epoch from e.sent_at - e.event_time))
          filter (where e.event_name = 'Purchase' and e.status = 'sent')::numeric),
    max(e.sent_at),
    (array_agg(e.error order by e.created_at desc) filter (where e.error is not null and e.status in ('failed', 'waiting', 'expired')))[1],
    public.ad_signal_stopped(m.id), public.ad_purchase_eligibility(m.id), a.purchase_check, a.purchase_override_reason
  from public.manufacturers m
  left join public.meta_assets a on a.manufacturer_id = m.id
  left join public.meta_conversion_events e on e.manufacturer_id = m.id and e.created_at > now() - interval '30 days'
  where a.manufacturer_id is not null
  group by m.id, m.name, a.purchase_check, a.purchase_override_reason
  order by m.name;
end
$$;

create or replace function public.alert_stopped_signals()
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  r record;
  v_n integer := 0;
begin
  for r in select m.id, m.name from public.manufacturers m where public.ad_signal_stopped(m.id) loop
    perform public.notify_users(null, public.sysadmin_users(), 'ad_signal_stopped', 'Meta stopped getting events for ' || r.name,
      'Buyers are arriving from ads, but no event has been sent for 2 days', '/system/integrations',
      'signal_stopped:' || r.id || ':' || to_char(now(), 'YYYYMMDD'), '{in_app,email}');
    v_n := v_n + 1;
  end loop;
  return v_n;
end
$$;
select cron.schedule('alert-stopped-signals', '20 */3 * * *', $$ select public.alert_stopped_signals() $$);

-- ---------------------------------------------------------------------------
-- 5. The Ads page and the console show the goal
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
  image_paths text[], origin text, template_id uuid, product_id uuid, goal text, review_note text, waiting_since timestamptz, questions text[], optimize_for text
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
    c.origin, c.template_id, c.product_id, c.goal, c.review_note, c.waiting_since, public.ad_questions(t, c.language), c.optimize_for
  from public.ad_campaigns c
  join public.ad_templates t on t.id = c.template_id
  where c.manufacturer_id = v_mid
  order by c.status in ('pending_approval', 'pending_review') desc, c.status in ('ended', 'rejected'), c.created_at desc;
end
$$;

drop function public.sysadmin_ad_campaign_ops();
create function public.sysadmin_ad_campaign_ops()
returns table (
  ad_campaign_id uuid, meta_campaign_id text, meta_review_status text, launch_requested_at timestamptz,
  meta_sync_pending boolean, meta_synced_at timestamptz, meta_sync_error text, ads integer,
  waiting_since timestamptz, waiting_reason text, optimize_for text
)
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  return query select c.id, c.meta_campaign_id, c.meta_review_status, c.launch_requested_at, c.meta_sync_pending,
    c.meta_synced_at, c.meta_sync_error, (select count(*)::integer from public.ad_mappings m where m.ad_campaign_id = c.id),
    c.waiting_since, c.waiting_reason, c.optimize_for
  from public.ad_campaigns c;
end
$$;

-- ---------------------------------------------------------------------------
-- 6. Privileges
-- ---------------------------------------------------------------------------
revoke execute on function
  public.conversion_on_order(),
  public.record_conversion_event(uuid, text, uuid, bigint, boolean),
  public.ad_purchase_eligibility(uuid),
  public.ad_campaign_images(uuid),
  public.ad_op_created(uuid, text, text, jsonb, jsonb),
  public.purchase_suggestions(),
  public.start_purchase_campaign(uuid, bigint),
  public.sysadmin_ad_settings(),
  public.sysadmin_set_ad_settings(boolean, integer),
  public.sysadmin_set_purchase_override(uuid, boolean, text),
  public.record_purchase_check(uuid, jsonb),
  public.ad_signal_stopped(uuid),
  public.sysadmin_signal_health(),
  public.alert_stopped_signals(),
  public.ads_overview(),
  public.sysadmin_ad_campaign_ops()
from public, anon, authenticated;

grant execute on function
  public.record_purchase_check(uuid, jsonb),
  public.ad_op_created(uuid, text, text, jsonb, jsonb)
to service_role;
grant execute on function
  public.purchase_suggestions(),
  public.start_purchase_campaign(uuid, bigint),
  public.sysadmin_ad_settings(),
  public.sysadmin_set_ad_settings(boolean, integer),
  public.sysadmin_set_purchase_override(uuid, boolean, text),
  public.sysadmin_signal_health(),
  public.ads_overview(),
  public.sysadmin_ad_campaign_ops()
to authenticated, service_role;
