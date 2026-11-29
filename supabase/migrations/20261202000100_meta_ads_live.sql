-- Lead acquisition, part 5: running ads on Meta.
--
-- Two workers do the talking to Meta; this file gives them their queues,
-- their inputs and the places they write results:
--   meta-ads-manage    (queue ad_ops)  creates campaigns, pushes pause, resume
--                                      and budget changes, checks account health
--   meta-insights-sync (queue ad_sync) pulls spend per campaign and day, which
--                                      charges the wallet, then resets the
--                                      ad account's spend cap
--
-- A new campaign reaches Meta only when the system admin launches it after
-- the manufacturer approved it. Later changes (pause, resume, budget, end
-- date, radius) go out by themselves.

-- ---------------------------------------------------------------------------
-- 1. Queues, columns, bucket
-- ---------------------------------------------------------------------------
select pgmq.create(q) from unnest(array['ad_ops', 'ad_sync']) as q;

alter table public.ad_campaigns
  add column launch_requested_at timestamptz,
  add column meta_synced_at timestamptz,
  add column meta_sync_error text,
  -- Centre of the radius. Taken from the city list when empty.
  add column latitude numeric(9, 6) check (latitude is null or latitude between -90 and 90),
  add column longitude numeric(9, 6) check (longitude is null or longitude between -180 and 180);

alter table public.meta_assets
  add column amount_spent_paise bigint,
  add column spend_cap_paise bigint,
  add column spend_cap_synced_at timestamptz,
  add column insights_synced_at timestamptz,
  add column sync_error text;

-- Ad creatives: templates/<template_id>/<file>. Admins manage them; a
-- manufacturer can view the images of templates used in its campaigns.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ad-creatives', 'ad-creatives', false, 8388608, array['image/jpeg', 'image/png'])
on conflict (id) do nothing;

create policy ad_creatives_admin_all on storage.objects for all to authenticated
  using (bucket_id = 'ad-creatives' and public.is_system_admin())
  with check (bucket_id = 'ad-creatives' and public.is_system_admin());
create policy ad_creatives_tenant_read on storage.objects for select to authenticated
  using (bucket_id = 'ad-creatives' and public.is_manager() and exists (
    select 1 from public.ad_campaigns c
    -- objects.name, not name: ad_campaigns has a name column too.
    where c.manufacturer_id = public.auth_mid() and c.template_id::text = (storage.foldername(objects.name))[2]));

-- ---------------------------------------------------------------------------
-- 2. Launch and change propagation
-- ---------------------------------------------------------------------------
create or replace function public.sysadmin_launch_ad_campaign(p_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_c public.ad_campaigns%rowtype;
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
  if not exists (select 1 from public.meta_assets a join public.manufacturers m on m.id = a.manufacturer_id
                 where a.manufacturer_id = v_c.manufacturer_id and a.ad_account_id is not null and a.page_id is not null
                   and m.whatsapp_phone_number_id is not null) then
    perform public.app_error('assets_missing', 'Connect the Page, ad account and WhatsApp number first', null);
  end if;
  -- Approved campaigns already count in the guard; this re-checks the wallet today.
  perform public.ad_budget_guard(v_c.manufacturer_id, 0);
  update public.ad_campaigns
  set launch_requested_at = now(), meta_sync_pending = true, meta_sync_error = null, updated_at = now()
  where id = p_id;
  perform public.queue_send('ad_ops', jsonb_build_object('ad_campaign_id', p_id));
  perform public.write_audit(v_c.manufacturer_id, 'launch_ad_campaign', 'ad_campaign', p_id, '{}'::jsonb);
  return jsonb_build_object('queued', true);
end
$$;

-- Changes to a campaign that is already on Meta go out by themselves.
create or replace function public.ad_campaigns_enqueue_sync()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.meta_sync_pending and new.meta_campaign_id is not null and (
       old.meta_sync_pending is distinct from new.meta_sync_pending
       or old.status is distinct from new.status
       or old.daily_budget_paise is distinct from new.daily_budget_paise
       or old.ends_on is distinct from new.ends_on
       or old.radius_km is distinct from new.radius_km) then
    perform public.queue_send('ad_ops', jsonb_build_object('ad_campaign_id', new.id));
  end if;
  return new;
end
$$;
create trigger ad_campaigns_enqueue_sync after update on public.ad_campaigns
  for each row execute function public.ad_campaigns_enqueue_sync();

-- ---------------------------------------------------------------------------
-- 3. meta-ads-manage: what to do, and recording what was done
-- ---------------------------------------------------------------------------
-- action: create (approved and launched, not on Meta yet), activate (should
-- run: status, budget, end date and radius pushed), pause (should not run),
-- or none.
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
    'manufacturer_name', (select name from public.manufacturers where id = v_c.manufacturer_id));
end
$$;

-- Records the Meta objects right after they are created (still paused), so a
-- retry never creates a second campaign.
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
    insert into public.ad_mappings (meta_ad_id, meta_adset_id, ad_campaign_id, manufacturer_id, label)
    values (v_ad ->> 'meta_ad_id', p_meta_adset_id, p_ad_campaign, v_c.manufacturer_id, v_ad ->> 'label')
    on conflict (meta_ad_id) do nothing;
  end loop;
  perform public.write_audit(v_c.manufacturer_id, 'ad_campaign_created_on_meta', 'ad_campaign', p_ad_campaign,
    jsonb_build_object('meta_campaign_id', p_meta_campaign_id, 'ads', jsonb_array_length(coalesce(p_ads, '[]'::jsonb))));
end
$$;

-- Marks the wanted state as pushed. If the campaign changed while the worker
-- was talking to Meta (p_seen_updated_at is stale), it stays pending and is
-- queued again.
create or replace function public.ad_op_done(p_ad_campaign uuid, p_applied text, p_seen_updated_at timestamptz)
returns text
language plpgsql security definer
set search_path = public
as $$
declare
  v_c public.ad_campaigns%rowtype;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  select * into v_c from public.ad_campaigns where id = p_ad_campaign for update;
  if not found then
    return 'not_found';
  end if;
  if p_applied = 'activate' and v_c.status = 'approved' then
    v_c.status := 'active';
  end if;
  if v_c.updated_at > p_seen_updated_at then
    update public.ad_campaigns set status = v_c.status, meta_synced_at = now(), meta_sync_error = null
    where id = p_ad_campaign;
    perform public.queue_send('ad_ops', jsonb_build_object('ad_campaign_id', p_ad_campaign));
    return 'requeued';
  end if;
  update public.ad_campaigns
  set status = v_c.status, meta_sync_pending = false, meta_synced_at = now(), meta_sync_error = null
  where id = p_ad_campaign;
  return 'done';
end
$$;

create or replace function public.ad_op_failed(p_ad_campaign uuid, p_error text, p_final boolean default false)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_c public.ad_campaigns%rowtype;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  select * into v_c from public.ad_campaigns where id = p_ad_campaign;
  if not found then
    return;
  end if;
  update public.ad_campaigns set meta_sync_error = left(p_error, 500) where id = p_ad_campaign;
  if p_final then
    perform public.notify_users(null, public.sysadmin_users(), 'ad_sync_failed',
      'Meta sync failed for ' || v_c.name, left(p_error, 300), '/system/ads',
      'ad_sync_failed:' || p_ad_campaign || ':' || to_char(now(), 'YYYYMMDDHH24'), '{in_app,email}');
  end if;
end
$$;

-- Meta's ad review, read by the insights sync. A rejection stops the campaign
-- and tells the approvers and the admin why.
create or replace function public.ad_op_review(p_ad_campaign uuid, p_review text, p_reason text default null)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_c public.ad_campaigns%rowtype;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  if p_review not in ('in_review', 'approved', 'rejected', 'with_issues') then
    perform public.app_error('invalid_input', 'Unknown review status', 'review');
  end if;
  select * into v_c from public.ad_campaigns where id = p_ad_campaign for update;
  if not found or v_c.meta_review_status is not distinct from p_review then
    return;
  end if;
  update public.ad_campaigns
  set meta_review_status = p_review,
      status = case when p_review = 'rejected' and status in ('approved', 'active', 'paused', 'paused_low_balance')
                    then 'rejected_by_meta' else status end,
      rejection_reason = case when p_review = 'rejected' then left(coalesce(p_reason, 'Rejected in Meta''s ad review'), 500)
                              else rejection_reason end,
      updated_at = now()
  where id = p_ad_campaign;
  if p_review = 'rejected' then
    perform public.write_audit(v_c.manufacturer_id, 'ad_rejected_by_meta', 'ad_campaign', p_ad_campaign,
      jsonb_build_object('reason', p_reason));
    perform public.notify_users(v_c.manufacturer_id, public.permitted_users(v_c.manufacturer_id, 'approve_ads'),
      'ad_rejected_by_meta', v_c.name || ' was rejected by Meta', left(coalesce(p_reason, ''), 300),
      '/ads?campaign=' || p_ad_campaign, 'ad_rejected:' || p_ad_campaign, '{in_app,email}');
    perform public.notify_users(null, public.sysadmin_users(), 'ad_rejected_by_meta', v_c.name || ' was rejected by Meta',
      left(coalesce(p_reason, ''), 300), '/system/ads', 'ad_rejected_admin:' || p_ad_campaign, '{in_app,email}');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. meta-insights-sync
-- ---------------------------------------------------------------------------
-- Campaigns that can still have spend: on Meta, and not ended more than
-- 28 days ago (Meta revises insights for up to 28 days).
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
               'status', c.status, 'meta_review_status', c.meta_review_status) order by c.created_at)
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

-- One sync job per manufacturer with campaigns on Meta. p_days is how many
-- days back to pull, today included.
create or replace function public.enqueue_ad_sync(p_days integer default 2)
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  v_mid uuid;
  v_n integer := 0;
begin
  for v_mid in
    select distinct c.manufacturer_id from public.ad_campaigns c
    where c.meta_campaign_id is not null
      and (c.status in ('approved', 'active', 'paused', 'paused_low_balance')
           or (c.status in ('ended', 'rejected_by_meta') and c.updated_at > now() - interval '28 days'))
  loop
    perform public.queue_send('ad_sync', jsonb_build_object('manufacturer_id', v_mid,
      'days', least(greatest(coalesce(p_days, 2), 1), 28)));
    v_n := v_n + 1;
  end loop;
  return v_n;
end
$$;

-- What the ad account's lifetime spend cap should be: what Meta has already
-- spent plus what the wallet holds above the threshold. With arrears or a low
-- balance that is exactly what was spent, which stops delivery.
create or replace function public.ad_spend_cap_target(p_manufacturer uuid, p_amount_spent_paise bigint)
returns bigint
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_w public.ad_wallets%rowtype;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  select * into v_w from public.ad_wallets where manufacturer_id = p_manufacturer;
  if v_w.manufacturer_id is null or v_w.arrears_paise > 0 or v_w.status = 'frozen' then
    return greatest(p_amount_spent_paise, 0);
  end if;
  return greatest(p_amount_spent_paise, 0) + greatest(v_w.balance_paise - v_w.low_balance_threshold_paise, 0);
end
$$;

create or replace function public.ad_record_account_sync(
  p_manufacturer uuid, p_amount_spent_paise bigint default null, p_spend_cap_paise bigint default null,
  p_error text default null, p_health jsonb default null
)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  update public.meta_assets set
    amount_spent_paise = coalesce(p_amount_spent_paise, amount_spent_paise),
    spend_cap_paise = coalesce(p_spend_cap_paise, spend_cap_paise),
    spend_cap_synced_at = case when p_spend_cap_paise is not null then now() else spend_cap_synced_at end,
    insights_synced_at = case when p_error is null and p_health is null then now() else insights_synced_at end,
    sync_error = case when p_health is null then left(p_error, 500) else sync_error end,
    health = coalesce(p_health, health),
    last_checked_at = case when p_health is not null then now() else last_checked_at end,
    status = case when p_health is null then status
                  when (p_health ->> 'ok')::boolean then 'connected' else 'error' end,
    updated_at = now()
  where manufacturer_id = p_manufacturer;
end
$$;

-- Campaigns past their end date stop counting against the budget guard.
create or replace function public.end_finished_ad_campaigns()
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  v_n integer;
begin
  update public.ad_campaigns set status = 'ended', meta_sync_pending = meta_campaign_id is not null, updated_at = now()
  where ends_on < (now() at time zone 'Asia/Kolkata')::date
    and status in ('pending_approval', 'approved', 'active', 'paused', 'paused_low_balance');
  get diagnostics v_n = row_count;
  return v_n;
end
$$;

-- A campaign paused for low balance before it was launched goes back to
-- approved (not active) when the wallet is topped up, so it can still launch.
create or replace function public.wallet_enforce_threshold(p_manufacturer uuid)
returns text
language plpgsql security definer
set search_path = public
as $$
declare
  v_w public.ad_wallets%rowtype;
  v_count integer;
begin
  select * into v_w from public.ad_wallets where manufacturer_id = p_manufacturer;
  if v_w.manufacturer_id is null then
    return 'no_wallet';
  end if;
  if v_w.balance_paise <= v_w.low_balance_threshold_paise or v_w.arrears_paise > 0 then
    update public.ad_campaigns set status = 'paused_low_balance', meta_sync_pending = true, updated_at = now()
    where manufacturer_id = p_manufacturer and status in ('approved', 'active');
    get diagnostics v_count = row_count;
    if v_count > 0 then
      perform public.write_audit(p_manufacturer, 'ads_paused_low_balance', 'manufacturer', p_manufacturer,
        jsonb_build_object('balance_paise', v_w.balance_paise, 'arrears_paise', v_w.arrears_paise, 'campaigns', v_count));
      perform public.notify_users(p_manufacturer, public.permitted_users(p_manufacturer, 'approve_ads'),
        'ads_paused_low_balance', 'Your ads are paused: the ad wallet is low',
        'Top up the wallet to resume ' || v_count || ' campaign' || case when v_count = 1 then '' else 's' end || '.',
        '/settings?tab=wallet', 'ads_paused:' || p_manufacturer || ':' || to_char(now(), 'YYYYMMDDHH24'),
        '{in_app,email}');
      perform public.notify_users(null, public.sysadmin_users(), 'ads_paused_low_balance',
        'Ads paused for low balance', v_count || ' campaigns', '/system/wallets',
        'ads_paused_admin:' || p_manufacturer || ':' || to_char(now(), 'YYYYMMDDHH24'), '{in_app}');
    end if;
    return 'paused';
  end if;
  update public.ad_campaigns
  set status = case when meta_campaign_id is null then 'approved' else 'active' end,
      meta_sync_pending = true, updated_at = now()
  where manufacturer_id = p_manufacturer and status = 'paused_low_balance'
    and (ends_on is null or ends_on >= (now() at time zone 'Asia/Kolkata')::date);
  return 'ok';
end
$$;

-- ---------------------------------------------------------------------------
-- 5. System admin console
-- ---------------------------------------------------------------------------
create or replace function public.sysadmin_check_meta_assets(p_manufacturer uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  if not exists (select 1 from public.meta_assets where manufacturer_id = p_manufacturer and ad_account_id is not null) then
    perform public.app_error('assets_missing', 'Enter the ad account first', 'ad_account_id');
  end if;
  perform public.queue_send('ad_ops', jsonb_build_object('op', 'health', 'manufacturer_id', p_manufacturer));
  return jsonb_build_object('queued', true);
end
$$;

-- The catalogue (names only) to pick products for a campaign. Products are
-- the manufacturer's own offering, not buyer data.
create or replace function public.sysadmin_tenant_products(p_manufacturer uuid)
returns table (id uuid, name text, sku text, category text)
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  return query select p.id, p.name, p.sku, p.category from public.products p
  where p.manufacturer_id = p_manufacturer and p.status = 'active' order by p.name;
end
$$;

-- Meta state of every campaign, for the console's launch and sync columns.
create or replace function public.sysadmin_ad_campaign_ops()
returns table (
  ad_campaign_id uuid, meta_campaign_id text, meta_review_status text, launch_requested_at timestamptz,
  meta_sync_pending boolean, meta_synced_at timestamptz, meta_sync_error text, ads integer
)
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  return query select c.id, c.meta_campaign_id, c.meta_review_status, c.launch_requested_at, c.meta_sync_pending,
    c.meta_synced_at, c.meta_sync_error, (select count(*)::integer from public.ad_mappings m where m.ad_campaign_id = c.id)
  from public.ad_campaigns c;
end
$$;

-- The console shows spend sync and spend cap next to the ids.
drop function public.sysadmin_meta_assets();
create function public.sysadmin_meta_assets()
returns table (
  manufacturer_id uuid, manufacturer_name text, whatsapp_phone_number_id text, whatsapp_display_number text,
  waba_id text, page_id text, ad_account_id text, dataset_id text, business_verification text, status text,
  health jsonb, last_checked_at timestamptz, amount_spent_paise bigint, spend_cap_paise bigint,
  spend_cap_synced_at timestamptz, insights_synced_at timestamptz, sync_error text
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
         coalesce(a.health, '{}'::jsonb), a.last_checked_at, a.amount_spent_paise, a.spend_cap_paise,
         a.spend_cap_synced_at, a.insights_synced_at, a.sync_error
  from public.manufacturers m
  left join public.meta_assets a on a.manufacturer_id = m.id
  order by m.name;
end
$$;

-- Proposals can carry the centre of the radius.
create or replace function public.sysadmin_set_ad_location(p_id uuid, p_latitude numeric, p_longitude numeric)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  update public.ad_campaigns set latitude = p_latitude, longitude = p_longitude, updated_at = now()
  where id = p_id and meta_campaign_id is null;
  if not found then
    perform public.app_error('invalid_state', 'The location can be set only before launch', 'id');
  end if;
end
$$;

-- The Ads page previews the real creative.
drop function public.ads_overview();
create function public.ads_overview()
returns table (
  ad_campaign_id uuid, campaign_id uuid, name text, city text, radius_km integer, language text, status text,
  daily_budget_paise bigint, starts_on date, ends_on date, created_at timestamptz,
  rejection_reason text, meta_review_status text,
  template_name text, headline text, body text, prefilled_text text,
  spend_today_paise bigint, spend_7d_paise bigint, spend_30d_paise bigint, spend_total_paise bigint,
  conversations bigint, leads bigint, qualified bigint, quoted bigint, orders bigint, revenue_paise bigint,
  image_paths text[]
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
    t.prefilled_text,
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
    t.image_paths
  from public.ad_campaigns c
  join public.ad_templates t on t.id = c.template_id
  where c.manufacturer_id = v_mid
  order by c.status = 'pending_approval' desc, c.status in ('ended', 'rejected') , c.created_at desc;
end
$$;
revoke execute on function public.ads_overview() from public, anon;
grant execute on function public.ads_overview() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Schedules
-- ---------------------------------------------------------------------------
select cron.schedule('wake-meta-ads-manage', '15 seconds', $$ select public.wake_worker('meta-ads-manage', 'ad_ops') $$);
select cron.schedule('wake-meta-insights-sync', '30 seconds', $$ select public.wake_worker('meta-insights-sync', 'ad_sync') $$);
-- Hourly: today and yesterday. Nightly at 02:30 IST: the last 28 days, which Meta may still revise.
select cron.schedule('ad-sync-hourly', '7 * * * *', $$ select public.enqueue_ad_sync(2) $$);
select cron.schedule('ad-sync-nightly', '0 21 * * *', $$ select public.enqueue_ad_sync(28) $$);
-- 00:20 IST
select cron.schedule('end-finished-ad-campaigns', '50 18 * * *', $$ select public.end_finished_ad_campaigns() $$);

-- ---------------------------------------------------------------------------
-- 7. Privileges
-- ---------------------------------------------------------------------------
revoke execute on function
  public.sysadmin_launch_ad_campaign(uuid),
  public.ad_campaigns_enqueue_sync(),
  public.ad_op_load(uuid),
  public.ad_op_created(uuid, text, text, jsonb),
  public.ad_op_done(uuid, text, timestamptz),
  public.ad_op_failed(uuid, text, boolean),
  public.ad_op_review(uuid, text, text),
  public.ad_sync_targets(uuid),
  public.enqueue_ad_sync(integer),
  public.ad_spend_cap_target(uuid, bigint),
  public.ad_record_account_sync(uuid, bigint, bigint, text, jsonb),
  public.end_finished_ad_campaigns(),
  public.sysadmin_check_meta_assets(uuid),
  public.sysadmin_tenant_products(uuid),
  public.sysadmin_ad_campaign_ops(),
  public.sysadmin_meta_assets(),
  public.sysadmin_set_ad_location(uuid, numeric, numeric)
from public, anon, authenticated;

grant execute on function
  public.ad_op_load(uuid),
  public.ad_op_created(uuid, text, text, jsonb),
  public.ad_op_done(uuid, text, timestamptz),
  public.ad_op_failed(uuid, text, boolean),
  public.ad_op_review(uuid, text, text),
  public.ad_sync_targets(uuid),
  public.enqueue_ad_sync(integer),
  public.ad_spend_cap_target(uuid, bigint),
  public.ad_record_account_sync(uuid, bigint, bigint, text, jsonb),
  public.end_finished_ad_campaigns()
to service_role;

grant execute on function
  public.sysadmin_launch_ad_campaign(uuid),
  public.sysadmin_check_meta_assets(uuid),
  public.sysadmin_tenant_products(uuid),
  public.sysadmin_ad_campaign_ops(),
  public.sysadmin_meta_assets(),
  public.sysadmin_set_ad_location(uuid, numeric, numeric)
to authenticated, service_role;
