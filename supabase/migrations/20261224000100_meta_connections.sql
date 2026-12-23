-- Meta ads automation, phase 0: ready to switch on.
--
-- Everything is built before the keys exist, so a missing key must mean
-- "waiting", never "failed", and never invented results:
--   * a launch with no token or assets marks the campaign as waiting
--     (waiting_since). Its status stays approved, so its budget is still
--     reserved in the wallet guard.
--   * conversion events with no dataset or token wait (status waiting) and
--     expire at Meta's 7 day limit.
--   * once a connection check passes, waiting events are queued by themselves.
--     Waiting ads are not: an admin confirms each one, after its dates, prices,
--     wallet and template are checked again.
-- connection_checks keeps the last result of each check: a state and a plain
-- reason. Secrets never reach the database.

-- ---------------------------------------------------------------------------
-- 1. Connection checks
-- ---------------------------------------------------------------------------
create table public.connection_checks (
  id uuid primary key default gen_random_uuid(),
  service text not null check (service in ('meta_token', 'meta_assets', 'conversions', 'whatsapp', 'anthropic', 'creative')),
  -- null for services shared by the whole platform
  manufacturer_id uuid references public.manufacturers(id) on delete cascade,
  state text not null check (state in ('not_connected', 'connected', 'error')),
  reason text not null,
  details jsonb not null default '{}'::jsonb,
  -- sandbox results are never proof that the live service works
  sandbox boolean not null default false,
  checked_at timestamptz not null default now(),
  unique nulls not distinct (service, manufacturer_id)
);
alter table public.connection_checks enable row level security;
-- No policies: tenants never see it, and the admin reads it through the
-- connections function.
revoke all on public.connection_checks from anon, authenticated;
grant select, insert, update, delete on public.connection_checks to service_role;

alter table public.meta_assets
  -- Last go-live test: {ok, sandbox, steps: [...], at}. Passed only counts live.
  add column go_live jsonb,
  add column go_live_passed_at timestamptz;

create or replace function public.record_connection_check(
  p_service text, p_manufacturer uuid, p_state text, p_reason text, p_details jsonb default '{}'::jsonb,
  p_sandbox boolean default false
)
returns text
language plpgsql security definer
set search_path = public
as $$
declare
  v_before text;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  select state into v_before from public.connection_checks
  where service = p_service and manufacturer_id is not distinct from p_manufacturer;
  insert into public.connection_checks (service, manufacturer_id, state, reason, details, sandbox, checked_at)
  values (p_service, p_manufacturer, p_state, left(p_reason, 500), coalesce(p_details, '{}'::jsonb), p_sandbox, now())
  on conflict (service, manufacturer_id) do update
    set state = excluded.state, reason = excluded.reason, details = excluded.details, sandbox = excluded.sandbox,
        checked_at = now();
  return coalesce(v_before, 'not_connected');
end
$$;

-- What is missing before a manufacturer's ads can run, in plain words.
create or replace function public.meta_assets_missing(p_manufacturer uuid)
returns text[]
language sql stable security definer
set search_path = public
as $$
  select array_remove(array[
    case when a.page_id is null then 'Facebook Page' end,
    case when a.ad_account_id is null then 'ad account' end,
    case when m.whatsapp_phone_number_id is null then 'WhatsApp number' end], null)
  from public.manufacturers m left join public.meta_assets a on a.manufacturer_id = m.id
  where m.id = p_manufacturer
$$;

-- ---------------------------------------------------------------------------
-- 2. Waiting launches
-- ---------------------------------------------------------------------------
alter table public.ad_campaigns
  add column waiting_since timestamptz,
  add column waiting_reason text;
create index on public.ad_campaigns (waiting_since) where waiting_since is not null;

-- One notice per campaign, however often it is checked.
create or replace function public.ad_set_waiting(p_ad_campaign uuid, p_reason text)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_name text;
begin
  update public.ad_campaigns
  set waiting_since = coalesce(waiting_since, now()), waiting_reason = left(p_reason, 500),
      launch_requested_at = null, meta_sync_pending = false, meta_sync_error = null
  where id = p_ad_campaign and meta_campaign_id is null
  returning name into v_name;
  if v_name is null then
    return;
  end if;
  perform public.notify_users(null, public.sysadmin_users(), 'ad_waiting', v_name || ' is waiting for the Meta connection',
    left(p_reason, 300), '/system/meta', 'ad_waiting:' || p_ad_campaign, '{in_app}');
end
$$;

-- For meta-ads-manage: the token is missing or refused.
create or replace function public.ad_op_waiting(p_ad_campaign uuid, p_reason text)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  perform public.ad_set_waiting(p_ad_campaign, p_reason);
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

-- What changed while an ad waited. Blocking issues stop the launch; the rest
-- are for the admin to weigh.
create or replace function public.ad_launch_issues(p_ad_campaign uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_c public.ad_campaigns%rowtype;
  v_t public.ad_templates%rowtype;
  v_p public.products%rowtype;
  v_out jsonb := '[]'::jsonb;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_min bigint;
  v_amount bigint;
  v_missing text[];
  v_text text;
begin
  select * into v_c from public.ad_campaigns where id = p_ad_campaign;
  if v_c.ends_on is not null and v_c.ends_on < v_today then
    v_out := v_out || jsonb_build_object('code', 'dates', 'blocking', true, 'message', 'Its end date has passed');
  elsif v_c.starts_on < v_today then
    v_out := v_out || jsonb_build_object('code', 'dates', 'blocking', false,
      'message', 'It was due to start on ' || to_char(v_c.starts_on, 'FMDD Mon YYYY') || '; it will start now');
  end if;

  select * into v_t from public.ad_templates where id = v_c.template_id;
  if v_t.status <> 'active' then
    v_out := v_out || jsonb_build_object('code', 'template', 'blocking', true, 'message', 'Its template has been retired');
  elsif position(lower(v_t.consent_phrase) in lower(coalesce(v_c.creative_overrides ->> 'prefilled_text', v_t.prefilled_text))) = 0 then
    v_out := v_out || jsonb_build_object('code', 'template', 'blocking', true,
      'message', 'Its WhatsApp message no longer has the template''s opt-in line');
  end if;

  select p.* into v_p from public.products p
  where p.id = coalesce(v_c.product_id, (select cp.product_ids[1] from public.campaigns cp where cp.id = v_c.campaign_id));
  if v_p.id is null or v_p.status <> 'active' then
    v_out := v_out || jsonb_build_object('code', 'product', 'blocking', true, 'message', 'Its product is no longer active');
  else
    v_text := concat_ws(' ', v_c.creative_overrides ->> 'headline', v_c.creative_overrides ->> 'body', v_c.creative_overrides ->> 'offer');
    v_min := public.ad_min_price(v_p.id);
    foreach v_amount in array public.ad_text_amounts(v_text) loop
      if v_min is null or v_amount < v_min then
        v_out := v_out || jsonb_build_object('code', 'price', 'blocking', true,
          'message', 'It shows ₹' || to_char(v_amount / 100.0, 'FM99,99,99,990.##') || ', which the price rules no longer allow');
      elsif v_amount is distinct from v_p.distributor_price_paise and v_amount is distinct from v_p.mrp_paise then
        v_out := v_out || jsonb_build_object('code', 'price', 'blocking', false,
          'message', 'It shows ₹' || to_char(v_amount / 100.0, 'FM99,99,99,990.##') || ', which is not the product''s current price');
      end if;
    end loop;
  end if;

  begin
    perform public.ad_budget_guard(v_c.manufacturer_id, 0);
  exception when sqlstate 'P0001' then
    v_out := v_out || jsonb_build_object('code', 'wallet', 'blocking', true,
      'message', 'The ad wallet does not cover it: top up first');
  end;

  v_missing := public.meta_assets_missing(v_c.manufacturer_id);
  if cardinality(v_missing) > 0 then
    v_out := v_out || jsonb_build_object('code', 'connection', 'blocking', true,
      'message', 'Not connected yet: ' || array_to_string(v_missing, ', '));
  elsif not exists (select 1 from public.connection_checks
                    where service = 'meta_assets' and manufacturer_id = v_c.manufacturer_id and state = 'connected') then
    v_out := v_out || jsonb_build_object('code', 'connection', 'blocking', true,
      'message', 'Its Meta connection has not passed a check yet');
  end if;
  return v_out;
end
$$;

create or replace function public.sysadmin_waiting_ads()
returns table (
  ad_campaign_id uuid, manufacturer_name text, name text, city text, daily_budget_paise bigint, starts_on date,
  ends_on date, waiting_since timestamptz, waiting_reason text, issues jsonb
)
language plpgsql security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  return query
  select c.id, m.name, c.name, c.city, c.daily_budget_paise, c.starts_on, c.ends_on, c.waiting_since, c.waiting_reason,
    public.ad_launch_issues(c.id)
  from public.ad_campaigns c join public.manufacturers m on m.id = c.manufacturer_id
  where c.waiting_since is not null and c.status = 'approved' and c.meta_campaign_id is null
  order by c.waiting_since;
end
$$;

create or replace function public.sysadmin_confirm_waiting_ad(p_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_c public.ad_campaigns%rowtype;
  v_block text;
begin
  perform public.require_system_admin();
  select * into v_c from public.ad_campaigns where id = p_id for update;
  if not found or v_c.waiting_since is null or v_c.status <> 'approved' then
    perform public.app_error('invalid_state', 'This ad is not waiting for a launch', 'id');
  end if;
  select string_agg(i ->> 'message', '; ') into v_block
  from jsonb_array_elements(public.ad_launch_issues(p_id)) i where (i ->> 'blocking')::boolean;
  if v_block is not null then
    perform public.app_error('launch_blocked', v_block, 'id');
  end if;
  update public.ad_campaigns set waiting_since = null, waiting_reason = null where id = p_id;
  return public.sysadmin_launch_ad_campaign(p_id);
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Waiting conversion events
-- ---------------------------------------------------------------------------
alter table public.meta_conversion_events drop constraint meta_conversion_events_status_check;
alter table public.meta_conversion_events add constraint meta_conversion_events_status_check
  check (status in ('pending', 'sent', 'failed', 'skipped', 'expired', 'waiting'));
create index on public.meta_conversion_events (manufacturer_id, event_time) where status = 'waiting';
-- Events skipped for want of a dataset can still be sent if Meta would take them.
update public.meta_conversion_events set status = 'waiting'
where status = 'skipped' and event_time > now() - interval '7 days';

create or replace function public.conversion_event_result(
  p_id uuid, p_status text, p_error text default null, p_response jsonb default null
)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  if p_status not in ('sent', 'failed', 'skipped', 'expired', 'waiting') then
    perform public.app_error('invalid_status', 'Unknown status', 'status');
  end if;
  update public.meta_conversion_events
  set status = p_status, attempts = attempts + case when p_status = 'waiting' then 0 else 1 end, error = left(p_error, 500), response = p_response,
      sent_at = case when p_status = 'sent' then now() else sent_at end
  where id = p_id and status <> 'sent';
end
$$;

drop function public.sysadmin_conversion_stats();
create function public.sysadmin_conversion_stats()
returns table (
  manufacturer_id uuid, manufacturer_name text, dataset_id text, sent_30d bigint, failed bigint, pending bigint,
  skipped_30d bigint, last_sent_at timestamptz, last_error text, waiting bigint
)
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  return query
  select m.id, m.name, a.dataset_id,
         count(*) filter (where e.status = 'sent' and e.created_at > now() - interval '30 days'),
         count(*) filter (where e.status = 'failed'),
         count(*) filter (where e.status = 'pending'),
         count(*) filter (where e.status in ('skipped', 'expired') and e.created_at > now() - interval '30 days'),
         max(e.sent_at),
         (array_agg(e.error order by e.created_at desc) filter (where e.error is not null))[1],
         count(*) filter (where e.status = 'waiting')
  from public.meta_conversion_events e
  join public.manufacturers m on m.id = e.manufacturer_id
  left join public.meta_assets a on a.manufacturer_id = e.manufacturer_id
  group by m.id, m.name, a.dataset_id
  order by m.name;
end
$$;

-- Meta refuses events older than 7 days (10 minutes kept as a margin, as in
-- meta-conversions).
create or replace function public.expire_waiting_conversions()
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  v_n integer;
begin
  update public.meta_conversion_events
  set status = 'expired', error = 'Meta was not connected within 7 days, so it can no longer be sent'
  where status = 'waiting' and event_time <= now() - interval '7 days' + interval '10 minutes';
  get diagnostics v_n = row_count;
  return v_n;
end
$$;

-- Called when the conversions check passes for a manufacturer.
create or replace function public.resume_waiting_conversions(p_manufacturer uuid)
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_n integer := 0;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  perform public.expire_waiting_conversions();
  for v_id in
    update public.meta_conversion_events set status = 'pending', error = null
    where manufacturer_id = p_manufacturer and status = 'waiting' returning id
  loop
    perform public.queue_send('meta_conversions', jsonb_build_object('event_id', v_id));
    v_n := v_n + 1;
  end loop;
  return v_n;
end
$$;

-- Pauses and edits of campaigns already on Meta that failed while the
-- connection was down. The worker pushes the campaign's current state.
create or replace function public.resume_failed_ad_ops(p_manufacturer uuid)
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_n integer := 0;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  for v_id in
    select id from public.ad_campaigns
    where manufacturer_id = p_manufacturer and meta_campaign_id is not null and meta_sync_pending and meta_sync_error is not null
  loop
    perform public.queue_send('ad_ops', jsonb_build_object('ad_campaign_id', v_id));
    v_n := v_n + 1;
  end loop;
  return v_n;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. What the connections function works from
-- ---------------------------------------------------------------------------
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
        'waiting_events', (select count(*) from public.meta_conversion_events e where e.manufacturer_id = m.id and e.status = 'waiting'),
        'waiting_ads', (select count(*) from public.ad_campaigns c where c.manufacturer_id = m.id
                        and c.waiting_since is not null and c.status = 'approved'))
        order by m.name), '[]'::jsonb)
      from public.manufacturers m left join public.meta_assets a on a.manufacturer_id = m.id));
end
$$;

create or replace function public.record_go_live(p_manufacturer uuid, p_result jsonb)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  insert into public.meta_assets (manufacturer_id) values (p_manufacturer) on conflict do nothing;
  update public.meta_assets
  set go_live = p_result,
      go_live_passed_at = case when (p_result ->> 'ok')::boolean and not (p_result ->> 'sandbox')::boolean then now()
                               else go_live_passed_at end
  where manufacturer_id = p_manufacturer;
end
$$;

-- Tells the admin once that waiting ads can be confirmed.
create or replace function public.notify_waiting_ads_ready()
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_n integer;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  select count(*) into v_n from public.ad_campaigns where waiting_since is not null and status = 'approved';
  if v_n > 0 then
    perform public.notify_users(null, public.sysadmin_users(), 'ads_ready_to_confirm', 'Meta is connected',
      v_n || case when v_n = 1 then ' ad is' else ' ads are' end || ' waiting for you to confirm the launch', '/system/meta',
      'ads_ready:' || to_char(now(), 'YYYYMMDD'), '{in_app,email}');
  end if;
end
$$;

-- Wakes the connections function only while something waits, so keys added in
-- Supabase are noticed without anyone opening the console.
create or replace function public.wake_connections()
returns boolean
language plpgsql security definer
set search_path = public
as $$
begin
  perform public.expire_waiting_conversions();
  if exists (select 1 from public.meta_conversion_events where status = 'waiting')
     or exists (select 1 from public.ad_campaigns where waiting_since is not null and status = 'approved')
     or exists (select 1 from public.ad_campaigns where meta_campaign_id is not null and meta_sync_pending and meta_sync_error is not null) then
    perform public.invoke_edge_function('connections', '{"action": "sweep"}'::jsonb);
    return true;
  end if;
  return false;
end
$$;
select cron.schedule('wake-connections', '*/15 * * * *', $$ select public.wake_connections() $$);

-- ---------------------------------------------------------------------------
-- 5. Console and Ads page
-- ---------------------------------------------------------------------------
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
                  when p_health ->> 'state' = 'not_connected' then 'pending'
                  when (p_health ->> 'ok')::boolean then 'connected' else 'error' end,
    updated_at = now()
  where manufacturer_id = p_manufacturer;
end
$$;

drop function public.sysadmin_ad_campaign_ops();
create function public.sysadmin_ad_campaign_ops()
returns table (
  ad_campaign_id uuid, meta_campaign_id text, meta_review_status text, launch_requested_at timestamptz,
  meta_sync_pending boolean, meta_synced_at timestamptz, meta_sync_error text, ads integer,
  waiting_since timestamptz, waiting_reason text
)
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  return query select c.id, c.meta_campaign_id, c.meta_review_status, c.launch_requested_at, c.meta_sync_pending,
    c.meta_synced_at, c.meta_sync_error, (select count(*)::integer from public.ad_mappings m where m.ad_campaign_id = c.id),
    c.waiting_since, c.waiting_reason
  from public.ad_campaigns c;
end
$$;

drop function public.ads_overview();
create function public.ads_overview()
returns table (
  ad_campaign_id uuid, campaign_id uuid, name text, city text, radius_km integer, language text, status text,
  daily_budget_paise bigint, starts_on date, ends_on date, created_at timestamptz,
  rejection_reason text, meta_review_status text,
  template_name text, headline text, body text, prefilled_text text,
  spend_today_paise bigint, spend_7d_paise bigint, spend_30d_paise bigint, spend_total_paise bigint,
  conversations bigint, leads bigint, qualified bigint, quoted bigint, orders bigint, revenue_paise bigint,
  image_paths text[], origin text, template_id uuid, product_id uuid, goal text, review_note text, waiting_since timestamptz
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
    c.origin, c.template_id, c.product_id, c.goal, c.review_note, c.waiting_since
  from public.ad_campaigns c
  join public.ad_templates t on t.id = c.template_id
  where c.manufacturer_id = v_mid
  order by c.status in ('pending_approval', 'pending_review') desc, c.status in ('ended', 'rejected'), c.created_at desc;
end
$$;

-- ---------------------------------------------------------------------------
-- 6. Privileges
-- ---------------------------------------------------------------------------
revoke execute on function
  public.record_connection_check(text, uuid, text, text, jsonb, boolean),
  public.meta_assets_missing(uuid),
  public.ad_set_waiting(uuid, text),
  public.ad_op_waiting(uuid, text),
  public.ad_launch_issues(uuid),
  public.sysadmin_waiting_ads(),
  public.sysadmin_confirm_waiting_ad(uuid),
  public.sysadmin_conversion_stats(),
  public.expire_waiting_conversions(),
  public.resume_waiting_conversions(uuid),
  public.resume_failed_ad_ops(uuid),
  public.connection_targets(),
  public.record_go_live(uuid, jsonb),
  public.notify_waiting_ads_ready(),
  public.wake_connections(),
  public.sysadmin_ad_campaign_ops(),
  public.ads_overview()
from public, anon, authenticated;

grant execute on function
  public.record_connection_check(text, uuid, text, text, jsonb, boolean),
  public.ad_op_waiting(uuid, text),
  public.resume_waiting_conversions(uuid),
  public.resume_failed_ad_ops(uuid),
  public.connection_targets(),
  public.record_go_live(uuid, jsonb),
  public.notify_waiting_ads_ready()
to service_role;

grant execute on function
  public.sysadmin_waiting_ads(),
  public.sysadmin_confirm_waiting_ad(uuid),
  public.sysadmin_conversion_stats(),
  public.sysadmin_ad_campaign_ops(),
  public.ads_overview()
to authenticated, service_role;
