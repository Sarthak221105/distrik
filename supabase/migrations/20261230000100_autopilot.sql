-- Ad autopilot: small daily changes to running ads, inside a plan the owner approved.
--
--   * Off twice over: the platform switch (ad_settings.autopilot_enabled) and
--     each company's plan both start off. One tap stops it.
--   * The plan holds a monthly budget, cities, products, images that may be
--     used, and which changes may be made without asking. A change that may
--     not run alone becomes a suggestion with a button.
--   * The daily decisions are made in the ads-autopilot worker
--     (_shared/ads/autopilot.ts). Everything it asks for is checked again
--     here, so a wrong decision can never raise the approved total: budget
--     only ever moves between campaigns, and autopilot_hold_month pauses
--     campaigns before a day's worst case could pass the month's budget.
--   * Every change keeps the state before it and can be undone.
--   * It stops itself, and says so, when the numbers can't be trusted.

alter table public.ad_settings add column autopilot_enabled boolean not null default false;

-- One ad inside a campaign can be paused; the worker makes Meta match.
alter table public.ad_mappings
  add column paused boolean not null default false,
  add column sync_pending boolean not null default false,
  add column sync_error text,
  -- Meta's review of this one ad; the campaign's own status only says "some ad".
  add column review text check (review in ('in_review', 'approved', 'rejected', 'with_issues')),
  add column review_changed_at timestamptz;

alter table public.ad_campaigns
  add column review_changed_at timestamptz,
  -- The daily budget Meta has. A raise can wait here until the cut that pays for it is in.
  add column meta_daily_budget_paise bigint,
  -- The day the owner took it out of the autopilot plan: what it spent until then still counts for that month.
  add column autopilot_left_on date,
  -- When the campaign was put on Meta. Before that it can't have spent anything.
  add column meta_launched_at timestamptz,
  -- When a campaign that Meta has already stopped did stop, kept when it is edited afterwards. Null: see updated_at.
  add column meta_stopped_at timestamptz;
update public.ad_campaigns set meta_launched_at = coalesce(approved_at, created_at) where meta_campaign_id is not null;
update public.ad_campaigns set meta_daily_budget_paise = daily_budget_paise where meta_campaign_id is not null and not meta_sync_pending;

create or replace function public.ad_campaigns_review_time() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.meta_review_status is distinct from old.meta_review_status then
    new.review_changed_at := clock_timestamp();
  end if;
  return new;
end $$;
create trigger ad_campaigns_review_time before update of meta_review_status on public.ad_campaigns
  for each row execute function public.ad_campaigns_review_time();

create or replace function public.ad_campaigns_launched() returns trigger
language plpgsql set search_path = public as $$
begin
  new.meta_launched_at := coalesce(new.meta_launched_at, now());
  return new;
end $$;
create or replace function public.ad_campaigns_stopped() returns trigger
language plpgsql set search_path = public as $$
declare
  c_stopped constant text[] := '{paused,paused_low_balance,ended,rejected_by_meta}';
begin
  if not (new.status = any (c_stopped) and old.status = any (c_stopped)) then
    if new.status is distinct from old.status then
      new.meta_stopped_at := null;
    end if;
  elsif not old.meta_sync_pending and old.meta_synced_at >= old.updated_at
        and (new.updated_at > old.updated_at or new.status is distinct from old.status) then
    new.meta_stopped_at := coalesce(old.meta_stopped_at, old.meta_synced_at);
  end if;
  return new;
end $$;
create trigger ad_campaigns_stopped before update of status, updated_at on public.ad_campaigns
  for each row execute function public.ad_campaigns_stopped();
create trigger ad_campaigns_launched before insert or update of meta_campaign_id on public.ad_campaigns
  for each row when (new.meta_campaign_id is not null) execute function public.ad_campaigns_launched();

-- ---------------------------------------------------------------- tables

create table public.ad_autopilot_plans (
  manufacturer_id uuid primary key references public.manufacturers (id) on delete cascade,
  -- off: never switched on, or switched off by a person. stopped: it stopped itself.
  status text not null default 'off' check (status in ('off', 'on', 'stopped')),
  stop_reason text,
  monthly_budget_paise bigint not null check (monthly_budget_paise between 300000 and 10000000000),
  cities text[] not null check (cardinality(cities) between 1 and 50),
  product_ids uuid[] not null check (cardinality(product_ids) between 1 and 200),
  creative_ids uuid[] not null default '{}' check (cardinality(creative_ids) <= 100),
  allowed_actions text[] not null default '{}'
    check (allowed_actions <@ array['pause_creative', 'move_budget', 'replace_creative']),
  approved_by uuid references auth.users (id) on delete set null,
  approved_at timestamptz,
  switched_on_at timestamptz,
  switched_off_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One decision a day per company, however often the job runs.
create table public.ad_autopilot_runs (
  manufacturer_id uuid not null references public.manufacturers (id) on delete cascade,
  day date not null,
  result jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  primary key (manufacturer_id, day)
);

create table public.ad_autopilot_actions (
  id uuid primary key default gen_random_uuid(),
  manufacturer_id uuid not null references public.manufacturers (id) on delete cascade,
  day date not null,
  kind text not null check (kind in ('pause_creative', 'move_budget', 'replace_creative', 'pause_campaign',
    'resume_campaign', 'suggest_city', 'suggest_product', 'suggest_template', 'suggest_creative')),
  -- queued: the new ad is being made. reviewing: Meta is checking it; the old one still runs.
  status text not null check (status in ('suggested', 'queued', 'reviewing', 'done', 'failed', 'undone', 'dismissed', 'expired')),
  ad_campaign_id uuid references public.ad_campaigns (id) on delete cascade,
  other_campaign_id uuid references public.ad_campaigns (id) on delete cascade,
  meta_ad_id text,
  new_meta_ad_id text,
  creative_id uuid references public.ad_creatives (id) on delete set null,
  -- One plain sentence: `ask` while it waits for a yes, `summary` once done.
  summary text not null check (length(summary) between 5 and 400),
  ask text check (length(ask) between 5 and 400),
  numbers jsonb not null default '{}'::jsonb,
  before jsonb not null default '{}'::jsonb,
  after jsonb not null default '{}'::jsonb,
  error text,
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  undone_by uuid references auth.users (id) on delete set null,
  undone_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.ad_autopilot_actions (manufacturer_id, created_at desc);
create index on public.ad_autopilot_actions (ad_campaign_id);
create index on public.ad_autopilot_actions (other_campaign_id);

alter table public.ad_autopilot_plans enable row level security;
alter table public.ad_autopilot_runs enable row level security;
alter table public.ad_autopilot_actions enable row level security;
revoke all on public.ad_autopilot_plans, public.ad_autopilot_runs, public.ad_autopilot_actions from anon, authenticated;
grant select on public.ad_autopilot_plans, public.ad_autopilot_runs, public.ad_autopilot_actions to authenticated;
grant select, insert, update, delete on public.ad_autopilot_plans, public.ad_autopilot_runs, public.ad_autopilot_actions to service_role;
create policy tenant_read on public.ad_autopilot_plans for select to authenticated
  using (manufacturer_id = public.auth_mid() and public.is_manager());
create policy tenant_read on public.ad_autopilot_runs for select to authenticated
  using (manufacturer_id = public.auth_mid() and public.is_manager());
create policy tenant_read on public.ad_autopilot_actions for select to authenticated
  using (manufacturer_id = public.auth_mid() and public.is_manager());

select pgmq.create('ad_autopilot');

-- ---------------------------------------------------------------- helpers

create or replace function public.today_ist() returns date language sql stable set search_path = public as
$$ select (now() at time zone 'Asia/Kolkata')::date $$;

create or replace function public.ad_campaign_product(p_campaign public.ad_campaigns) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(p_campaign.product_id, (select cp.product_ids[1] from public.campaigns cp where cp.id = p_campaign.campaign_id))
$$;

/* The campaigns a plan covers, whatever their state: its cities and its products. */
create or replace function public.autopilot_campaigns(p_manufacturer uuid) returns setof public.ad_campaigns
language sql stable security definer set search_path = public as $$
  select c.* from public.ad_campaigns c join public.ad_autopilot_plans pl on pl.manufacturer_id = c.manufacturer_id
  where c.manufacturer_id = p_manufacturer
    and lower(btrim(c.city)) = any (select lower(btrim(x)) from unnest(pl.cities) x)
    and public.ad_campaign_product(c) = any (pl.product_ids)
$$;

/*
 * This month against the approved budget. `reserve` is the most Meta could
 * have spent, or still spend, beyond the figures we have: up to 1.75 times a
 * daily budget for today and for every day since the last spend sync. A
 * campaign Meta refused to pause counts as running.
 */
create or replace function public.autopilot_month(p_manufacturer uuid, p_today date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := coalesce(p_today, public.today_ist());
  v_first date := date_trunc('month', v_today)::date;
  v_from date;
  v_total bigint;
  v_spent bigint;
  v_daily bigint;
  v_reserve bigint;
  v_synced timestamptz;
begin
  select monthly_budget_paise into v_total from public.ad_autopilot_plans where manufacturer_id = p_manufacturer;
  select insights_synced_at into v_synced from public.meta_assets where manufacturer_id = p_manufacturer;
  -- The first day whose figures may be incomplete.
  v_from := greatest(v_first, least(v_today, coalesce((v_synced at time zone 'Asia/Kolkata')::date, v_first)));
  select coalesce(sum(s.spend_paise), 0) into v_spent
  from public.ad_spend_daily s join public.ad_campaigns c on c.id = s.ad_campaign_id
  where s.manufacturer_id = p_manufacturer and s.day between v_first and v_today
    and (s.day <= c.autopilot_left_on or c.id in (select x.id from public.autopilot_campaigns(p_manufacturer) x));
  select coalesce(sum(x.daily) filter (where x.running), 0), coalesce(sum(d.most), 0) into v_daily, v_reserve
  from (
    select c.id, c.ends_on, c.daily_budget_paise daily,
      -- Nothing is spent before the campaign is on Meta: one that isn't there yet can only start today.
      greatest(c.starts_on, case when c.meta_campaign_id is null then v_today else (c.meta_launched_at at time zone 'Asia/Kolkata')::date end) starts_on, greatest(c.daily_budget_paise, c.meta_daily_budget_paise) worst,
      -- A pause Meta has refused, or that did not get there within half an hour, has not stopped anything.
      c.status in ('approved', 'active') or (c.status in ('paused', 'paused_low_balance') and c.meta_sync_pending and c.meta_stopped_at is null
        and (c.meta_sync_error is not null or c.updated_at < now() - interval '30 minutes')) running,
      -- One Meta hasn't confirmed yet may still be spending.
      coalesce(c.meta_stopped_at, greatest(c.updated_at, c.meta_synced_at, case when c.meta_sync_pending then now() end)) stopped_at, null::date left_on
    from public.autopilot_campaigns(p_manufacturer) c
    where c.status in ('approved', 'active')
       or (c.meta_campaign_id is not null and c.status in ('paused', 'paused_low_balance', 'ended', 'rejected_by_meta'))
    union all
    -- Taken out of the plan while figures were missing: the days before that still count.
    select c.id, c.ends_on, 0, greatest(c.starts_on, (c.meta_launched_at at time zone 'Asia/Kolkata')::date), greatest(c.daily_budget_paise, c.meta_daily_budget_paise),
      false, now(), c.autopilot_left_on
    from public.ad_campaigns c where c.manufacturer_id = p_manufacturer and c.meta_campaign_id is not null and c.autopilot_left_on >= v_from) x
  cross join lateral (
    -- One that stopped soon after the last sync can't have spent a whole day since: a third of it for each hour.
    select sum(greatest(0, ceil(x.worst * 1.75 * case when x.running or g::date <> (x.stopped_at at time zone 'Asia/Kolkata')::date or x.left_on is not null then 1
      else case when v_synced is null then 1 else least(1, greatest(0, extract(epoch from x.stopped_at - v_synced) / 10800)) end end) - coalesce(s.spend_paise, 0))) most
    from generate_series(greatest(v_from, x.starts_on)::timestamp, least(v_today, x.ends_on, x.left_on)::timestamp, interval '1 day') g
    left join public.ad_spend_daily s on s.ad_campaign_id = x.id and s.day = g::date
    where x.running or g::date <= (x.stopped_at at time zone 'Asia/Kolkata')::date) d;
  return jsonb_build_object('budget_paise', v_total, 'spent_paise', v_spent, 'daily_paise', v_daily,
    'reserve_paise', v_reserve, 'left_paise', v_total - v_spent - v_reserve);
end $$;

/* Why autopilot must not act now; empty when all is well. */
create or replace function public.autopilot_problem(p_manufacturer uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  v_w public.ad_wallets%rowtype;
  v_a public.meta_assets%rowtype;
  v_since timestamptz;
  v_name text;
  v_daily bigint;
begin
  select coalesce(switched_on_at, 'infinity') into v_since from public.ad_autopilot_plans where manufacturer_id = p_manufacturer;
  select * into v_a from public.meta_assets where manufacturer_id = p_manufacturer;
  -- One that only just started has no figures yet, and none are due.
  if exists (select 1 from public.autopilot_campaigns(p_manufacturer) c where c.status = 'active' and c.meta_campaign_id is not null
       and greatest(c.meta_launched_at, c.starts_on::timestamp at time zone 'Asia/Kolkata') < now() - interval '12 hours')
     and (v_a.insights_synced_at is null or v_a.insights_synced_at < now() - interval '12 hours') then
    return 'Spend figures from Meta are late';
  end if;
  if public.ad_signal_stopped(p_manufacturer) then
    return 'Meta has stopped getting order and lead events';
  end if;
  -- Ad by ad, so each rejection counts once and a second one in the same campaign is seen.
  select c.name into v_name from public.ad_mappings m join public.ad_campaigns c on c.id = m.ad_campaign_id
  where m.manufacturer_id = p_manufacturer and not m.paused and m.review in ('rejected', 'with_issues') and m.review_changed_at > v_since
  order by m.review_changed_at desc limit 1;
  if v_name is null then
    -- Meta gave only the campaign's status.
    select c.name into v_name from public.ad_campaigns c
    where c.manufacturer_id = p_manufacturer and c.meta_review_status in ('rejected', 'with_issues') and c.review_changed_at > v_since
      and not exists (select 1 from public.ad_mappings m where m.ad_campaign_id = c.id and m.review in ('rejected', 'with_issues'))
    order by c.review_changed_at desc limit 1;
  end if;
  if v_name is not null then
    return 'Meta rejected an ad in ' || v_name;
  end if;
  select * into v_w from public.ad_wallets where manufacturer_id = p_manufacturer;
  select coalesce(sum(daily_budget_paise), 0) into v_daily from public.ad_campaigns
  where manufacturer_id = p_manufacturer and status in ('approved', 'active');
  if v_w.manufacturer_id is null or v_w.status = 'frozen' or v_w.arrears_paise > 0
     or v_w.balance_paise <= v_w.low_balance_threshold_paise
     or v_w.balance_paise - v_w.low_balance_threshold_paise < ceil(v_daily * 1.75) then
    return 'The ad wallet is low';
  end if;
  return null;
end $$;

/* Changes on their way are taken back, and ones waiting for a yes lapse: their numbers are not to be acted on later. */
create or replace function public.autopilot_cancel_open(p_manufacturer uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_ad text;
begin
  for v_ad in update public.ad_autopilot_actions set status = 'dismissed', decided_at = clock_timestamp(), decided_by = auth.uid()
    where manufacturer_id = p_manufacturer and status in ('queued', 'reviewing') returning new_meta_ad_id
  loop
    if v_ad is not null then
      perform public.ad_set_ad_paused(v_ad, true);
    end if;
  end loop;
  update public.ad_autopilot_actions set status = 'expired'
  where manufacturer_id = p_manufacturer and status = 'suggested' and kind in ('pause_creative', 'move_budget', 'replace_creative');
end $$;

create or replace function public.autopilot_stop(p_manufacturer uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.ad_autopilot_plans set status = 'stopped', stop_reason = left(p_reason, 200), switched_off_at = now(), updated_at = now()
  where manufacturer_id = p_manufacturer and status = 'on';
  if not found then
    return;
  end if;
  perform public.autopilot_cancel_open(p_manufacturer);
  perform public.write_audit(p_manufacturer, 'autopilot_stopped', 'manufacturer', p_manufacturer, jsonb_build_object('reason', p_reason));
  perform public.notify_users(null, public.sysadmin_users(), 'autopilot_stopped',
    'Ad autopilot stopped for ' || (select name from public.manufacturers where id = p_manufacturer), p_reason,
    '/system/ads', 'autopilot_stopped_admin:' || p_manufacturer || ':' || extract(epoch from now())::bigint, '{in_app,email}');
  perform public.notify_users(p_manufacturer, public.permitted_users(p_manufacturer, 'approve_ads'), 'autopilot_stopped',
    'Ad autopilot stopped itself', p_reason || '. Your ads keep running, still inside the month''s budget. Switch autopilot on again once this is sorted out.',
    '/ads#autopilot', 'autopilot_stopped:' || p_manufacturer || ':' || extract(epoch from now())::bigint, '{in_app,email}');
end $$;

/* A person or autopilot changed this campaign's daily budget: when, last? */
create or replace function public.ad_budget_changed_on(p_ad_campaign uuid) returns date
language sql stable security definer set search_path = public as $$
  select max(d) from (
    select (r.decided_at at time zone 'Asia/Kolkata')::date d from public.ad_change_requests r
    where r.ad_campaign_id = p_ad_campaign and r.status = 'approved' and r.changes ? 'daily_budget_paise'
    union all
    select (coalesce(a.undone_at, a.decided_at) at time zone 'Asia/Kolkata')::date from public.ad_autopilot_actions a
    where a.kind = 'move_budget' and a.status in ('done', 'undone') and a.decided_at is not null
      and p_ad_campaign in (a.ad_campaign_id, a.other_campaign_id)) x
$$;

/* May this image run in this campaign? Same product, language and offer, today's prices, and not used there before. */
create or replace function public.autopilot_creative_fits(p_campaign public.ad_campaigns, p_creative uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  v_c public.ad_creatives%rowtype;
  v_min bigint;
  v_offer text := regexp_replace(coalesce(p_campaign.creative_overrides ->> 'offer', ''), '\W', '', 'g');
begin
  select * into v_c from public.ad_creatives where id = p_creative;
  if not found or v_c.manufacturer_id <> p_campaign.manufacturer_id or v_c.status <> 'ready' or v_c.kind <> 'still' or v_c.path is null
     or v_c.product_id is distinct from public.ad_campaign_product(p_campaign)
     or coalesce(v_c.words ->> 'language', p_campaign.language) <> p_campaign.language
     or regexp_replace(coalesce(v_c.words ->> 'offer', ''), '\W', '', 'g') <> v_offer
     or exists (select 1 from public.ad_mappings m where m.ad_campaign_id = p_campaign.id and m.creative_id = p_creative) then
    return false;
  end if;
  v_min := public.ad_min_price(v_c.product_id);
  return not exists (select 1 from unnest(public.ad_text_amounts(concat_ws(' ', v_c.words ->> 'headline', v_c.words ->> 'offer'))) x
                     where v_min is null or x < v_min);
end $$;

-- ---------------------------------------------------------------- what the worker reads

/*
 * Results per ad for the 14 full days before today, for running campaigns in
 * the plan. A lead counts for the ad that brought it, on the day it came.
 */
create or replace function public.autopilot_load(p_manufacturer uuid, p_today date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_today date := coalesce(p_today, public.today_ist());
  v_plan public.ad_autopilot_plans%rowtype;
  v_problem text;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  select * into v_plan from public.ad_autopilot_plans where manufacturer_id = p_manufacturer;
  if not found or v_plan.status <> 'on' or not coalesce((select autopilot_enabled from public.ad_settings), false) then
    return jsonb_build_object('run', false, 'why', 'off');
  end if;
  if exists (select 1 from public.ad_autopilot_runs where manufacturer_id = p_manufacturer and day = v_today) then
    return jsonb_build_object('run', false, 'why', 'already_ran');
  end if;
  v_problem := public.autopilot_problem(p_manufacturer);
  if v_problem is not null then
    perform public.autopilot_stop(p_manufacturer, v_problem);
    return jsonb_build_object('run', false, 'why', v_problem);
  end if;
  return jsonb_build_object('run', true, 'day', v_today, 'allowed_actions', to_jsonb(v_plan.allowed_actions),
    'ad_account_id', (select ad_account_id from public.meta_assets where manufacturer_id = p_manufacturer),
    'token_ref', (select token_ref from public.meta_assets where manufacturer_id = p_manufacturer),
    'campaigns', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'meta_campaign_id', c.meta_campaign_id, 'name', c.name, 'city', c.city,
        'goal', c.goal, 'optimize_for', c.optimize_for, 'product_id', public.ad_campaign_product(c), 'template_id', c.template_id,
        'product_name', (select p.name from public.products p where p.id = public.ad_campaign_product(c)),
        'daily_budget_paise', c.daily_budget_paise,
        'budget_changed_on', public.ad_budget_changed_on(c.id),
        -- The owner took back a budget move here: leave it alone for a month.
        'keep_budget', exists (select 1 from public.ad_autopilot_actions a where a.kind = 'move_budget' and a.undone_at > now() - interval '30 days'
                                 and c.id in (a.ad_campaign_id, a.other_campaign_id)),
        'spend_paise', coalesce(w.spend, 0), 'conversations', coalesce(w.conv, 0), 'days', coalesce(w.days, 0),
        'qualified', coalesce((select count(*) from public.autopilot_leads(c.id, v_today - 14, v_today - 1) l where l.qualified), 0),
        -- Shops that ordered, not orders: one shop buying ten times is one result.
        'orders', coalesce((select count(*) from public.autopilot_leads(c.id, v_today - 14, v_today - 1) l where l.ordered), 0),
        'creatives', (select coalesce(jsonb_agg(x.id order by x.o), '[]'::jsonb) from unnest(v_plan.creative_ids) with ordinality x(id, o)
                      where public.autopilot_creative_fits(c, x.id)),
        'ads', (select coalesce(jsonb_agg(jsonb_build_object('id', m.meta_ad_id, 'label', coalesce(m.label, 'An image'),
            'spend_paise', coalesce(d.spend, 0), 'conversations', coalesce(d.conv, 0), 'days', coalesce(d.days, 0),
            'qualified', (select count(*) from public.autopilot_leads(c.id, v_today - 14, v_today - 1) l where l.ad_id = m.meta_ad_id and l.qualified),
            'orders', (select count(*) from public.autopilot_leads(c.id, v_today - 14, v_today - 1) l where l.ad_id = m.meta_ad_id and l.ordered),
            -- The owner took back a change to this ad: it stays.
            'keep', exists (select 1 from public.ad_autopilot_actions a where a.status = 'undone' and a.meta_ad_id = m.meta_ad_id),
            'busy', exists (select 1 from public.ad_autopilot_actions a where a.status in ('queued', 'reviewing')
                              and m.meta_ad_id in (a.meta_ad_id, a.new_meta_ad_id))) order by m.label, m.meta_ad_id), '[]'::jsonb)
          from public.ad_mappings m left join lateral (
            select sum((s.per_ad -> m.meta_ad_id ->> 'spend_paise')::bigint) spend, sum((s.per_ad -> m.meta_ad_id ->> 'conversations')::bigint) conv,
                   -- A few paise is not a day of running.
                   count(*) filter (where (s.per_ad -> m.meta_ad_id ->> 'spend_paise')::bigint >= c.daily_budget_paise * 0.05) days
            from public.ad_spend_daily s where s.ad_campaign_id = c.id and s.day between v_today - 14 and v_today - 1) d on true
          where m.ad_campaign_id = c.id and public.ad_mapping_running(m))) order by c.created_at, c.id)
      from public.autopilot_campaigns(p_manufacturer) c left join lateral (
        select sum(s.spend_paise) spend, sum(s.conversations_started) conv, count(*) filter (where s.spend_paise >= c.daily_budget_paise * 0.2) days
        from public.ad_spend_daily s where s.ad_campaign_id = c.id and s.day between v_today - 14 and v_today - 1) w on true
      where c.status = 'active' and c.meta_campaign_id is not null and c.meta_review_status in ('approved', 'with_issues')
        and (c.ends_on is null or c.ends_on > v_today)), '[]'::jsonb),
    -- For suggestions: what is not advertised yet.
    'advertised', (select coalesce(jsonb_agg(distinct jsonb_build_object('city', c.city, 'product_id', public.ad_campaign_product(c), 'template_id', c.template_id)), '[]'::jsonb)
      from public.ad_campaigns c where c.manufacturer_id = p_manufacturer and c.status not in ('ended', 'rejected', 'rejected_by_meta')),
    'products', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by o.n desc, p.name), '[]'::jsonb)
      from public.products p left join lateral (
        select count(*) n from public.orders ord join public.quotations q on q.id = ord.quotation_id
        where ord.manufacturer_id = p_manufacturer and q.lines @> jsonb_build_array(jsonb_build_object('product_id', p.id)) and ord.status <> 'cancelled' and ord.created_at > now() - interval '90 days') o on true
      where p.manufacturer_id = p_manufacturer and p.status = 'active' and p.in_stock and cardinality(p.image_paths) > 0
        and p.distributor_price_paise is not null
        and not exists (select 1 from public.ad_campaigns c where c.manufacturer_id = p_manufacturer
                          and c.status not in ('ended', 'rejected', 'rejected_by_meta') and public.ad_campaign_product(c) = p.id)),
    'templates', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'goal', t.goal, 'label', s.value ->> 'label')
        order by (s.value ->> 'score')::numeric desc), '[]'::jsonb)
      from jsonb_each(public.ad_template_scores(null)) s join public.ad_templates t on t.id = s.key::uuid
      where t.status = 'active' and s.value ->> 'label' is not null
        and not exists (select 1 from public.ad_campaigns c where c.manufacturer_id = p_manufacturer and c.template_id = t.id)),
    'suggested', (select coalesce(jsonb_agg(jsonb_build_object('kind', a.kind, 'day', a.day, 'after', a.after)), '[]'::jsonb)
      from public.ad_autopilot_actions a where a.manufacturer_id = p_manufacturer and a.kind like 'suggest\_%' and a.day > v_today - 60));
end $$;

/* Is this image really being shown: on, taken by Meta, and approved? */
create or replace function public.ad_mapping_running(p_ad public.ad_mappings) returns boolean
language sql stable security definer set search_path = public as $$
  select not p_ad.paused and p_ad.sync_error is null and coalesce(p_ad.review,
    (select coalesce(c.meta_review_status, 'approved') from public.ad_campaigns c where c.id = p_ad.ad_campaign_id)) = 'approved'
$$;

/* First arrivals from a campaign's ads in a range of days, with how far they have come. */
create or replace function public.autopilot_leads(p_ad_campaign uuid, p_from date, p_to date)
returns table (prospect_id uuid, ad_id text, qualified boolean, ordered boolean)
language sql stable security definer set search_path = public as $$
  with firsts as (
    select distinct on (a.prospect_id) a.prospect_id, a.ad_id, a.created_at, a.manufacturer_id
    from public.prospect_attributions a join public.ad_mappings m on m.meta_ad_id = a.ad_id and m.manufacturer_id = a.manufacturer_id
    where a.kind = 'ctwa_ad' and m.ad_campaign_id = p_ad_campaign
    order by a.prospect_id, a.created_at)
  select f.prospect_id, f.ad_id, p.stage in ('qualified', 'negotiating', 'quoted', 'first_order', 'repeat_order'),
    exists (select 1 from public.orders o where o.prospect_id = f.prospect_id and o.status <> 'cancelled' and o.created_at >= f.created_at)
  from firsts f join public.prospects p on p.id = f.prospect_id
  where (f.created_at at time zone 'Asia/Kolkata')::date between p_from and p_to
$$;

-- ---------------------------------------------------------------- doing it

/* Makes one recorded change. Every rule is checked here again, whoever asks. */
/*
 * Every function that touches a plan, its actions or its campaigns takes the
 * plan first, then actions, then campaigns, so two of them can't block each other.
 */
create or replace function public.autopilot_lock(p_manufacturer uuid) returns void
language sql security definer set search_path = public as $$
  select 1 from public.ad_autopilot_plans where manufacturer_id = p_manufacturer for update
$$;

create or replace function public.autopilot_execute(p_action uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_a public.ad_autopilot_actions%rowtype;
  v_c public.ad_campaigns%rowtype;
  v_to public.ad_campaigns%rowtype;
  v_plan public.ad_autopilot_plans%rowtype;
  v_amount bigint;
begin
  select * into v_a from public.ad_autopilot_actions where id = p_action for update;
  select * into v_plan from public.ad_autopilot_plans where manufacturer_id = v_a.manufacturer_id for update;
  if v_a.status <> 'suggested' then
    perform public.app_error('already_decided', 'This was already decided', 'id');
  end if;
  -- Both rows in one order, so two changes can't block each other.
  perform 1 from public.ad_campaigns where id in (v_a.ad_campaign_id, v_a.other_campaign_id) order by id for update;
  select * into v_c from public.autopilot_campaigns(v_a.manufacturer_id) where id = v_a.ad_campaign_id;
  if v_c.id is null then
    perform public.app_error('out_of_plan', 'This campaign is no longer in the autopilot plan', 'id');
  end if;
  if v_a.kind in ('pause_creative', 'move_budget', 'replace_creative') and v_c.status <> 'active' then
    perform public.app_error('invalid_state', 'This campaign is not running now', 'id');
  end if;

  if v_a.kind = 'pause_creative' then
    if not exists (select 1 from public.ad_mappings where meta_ad_id = v_a.meta_ad_id and ad_campaign_id = v_c.id and not paused) then
      perform public.app_error('invalid_state', 'This image is not running now', 'id');
    end if;
    if not exists (select 1 from public.ad_mappings m where m.ad_campaign_id = v_c.id and m.meta_ad_id <> v_a.meta_ad_id and public.ad_mapping_running(m)) then
      perform public.app_error('last_creative', 'This is the only image still running in the campaign', 'id');
    end if;
    perform public.ad_set_ad_paused(v_a.meta_ad_id, true);
    update public.ad_autopilot_actions set status = 'done', before = jsonb_build_object('paused', false), after = jsonb_build_object('paused', true)
    where id = p_action;

  elsif v_a.kind = 'move_budget' then
    select * into v_to from public.autopilot_campaigns(v_a.manufacturer_id) where id = v_a.other_campaign_id;
    v_amount := (v_a.after ->> 'amount_paise')::bigint;
    if v_to.id is null or v_to.status <> 'active' or v_to.id = v_c.id then
      perform public.app_error('invalid_state', 'The campaign that should get the budget is not running now', 'id');
    end if;
    if v_amount is null or v_amount <= 0 or v_amount > v_c.daily_budget_paise * 0.2 or v_amount > v_to.daily_budget_paise * 0.2
       or v_c.daily_budget_paise - v_amount < 10000 then
      perform public.app_error('invalid_amount', 'At most a fifth of a budget moves at once, and ₹100 a day stays', 'id');
    end if;
    if public.today_ist() in (public.ad_budget_changed_on(v_c.id), public.ad_budget_changed_on(v_to.id)) then
      perform public.app_error('changed_today', 'One of these budgets already changed today. Try again tomorrow.', 'id');
    end if;
    -- The total stays what it was; the wallet must still cover it.
    perform public.ad_budget_guard(v_a.manufacturer_id, 0);
    update public.ad_campaigns set daily_budget_paise = daily_budget_paise + case when id = v_c.id then -v_amount else v_amount end,
      meta_sync_pending = true, updated_at = clock_timestamp() where id in (v_c.id, v_to.id);
    update public.ad_autopilot_actions set status = 'done',
      before = jsonb_build_object('from_paise', v_c.daily_budget_paise, 'to_paise', v_to.daily_budget_paise),
      after = jsonb_build_object('amount_paise', v_amount, 'from_paise', v_c.daily_budget_paise - v_amount, 'to_paise', v_to.daily_budget_paise + v_amount)
    where id = p_action;
    if (public.autopilot_month(v_a.manufacturer_id) ->> 'left_paise')::bigint < 0 then
      perform public.app_error('month_budget_used', 'The month''s budget is nearly used up', 'id');
    end if;

  elsif v_a.kind = 'replace_creative' then
    if not v_a.creative_id = any (v_plan.creative_ids) or not public.autopilot_creative_fits(v_c, v_a.creative_id) then
      perform public.app_error('invalid_creative', 'This image can no longer run in this campaign', 'id');
    end if;
    if not exists (select 1 from public.ad_mappings where meta_ad_id = v_a.meta_ad_id and ad_campaign_id = v_c.id and not paused) then
      perform public.app_error('invalid_state', 'The tired image is not running any more', 'id');
    end if;
    if exists (select 1 from public.ad_autopilot_actions where ad_campaign_id = v_c.id and status in ('queued', 'reviewing')) then
      perform public.app_error('busy', 'Another new image is on its way in this campaign', 'id');
    end if;
    update public.ad_autopilot_actions set status = 'queued', before = jsonb_build_object('meta_ad_id', v_a.meta_ad_id),
      after = jsonb_build_object('creative_id', v_a.creative_id) where id = p_action;
    perform public.queue_send('ad_ops', jsonb_build_object('op', 'add_ad', 'action_id', p_action));

  elsif v_a.kind = 'resume_campaign' then
    if v_c.status <> 'paused' then
      perform public.app_error('invalid_state', 'This campaign is not paused now', 'id');
    end if;
    -- The same rules as the Resume button, plus the month's budget.
    perform public.set_ad_campaign_paused(v_c.id, false);
    if (public.autopilot_month(v_a.manufacturer_id) ->> 'left_paise')::bigint < 0 then
      perform public.app_error('month_budget_used', 'This would pass the month''s ad budget. Raise it in the autopilot plan first.', 'id');
    end if;
    update public.ad_autopilot_actions set status = 'done', before = jsonb_build_object('status', 'paused'), after = jsonb_build_object('status', 'active')
    where id = p_action;
  else
    perform public.app_error('invalid_input', 'This suggestion is set up in the ad studio', 'id');
  end if;
  update public.ad_autopilot_actions set decided_at = clock_timestamp(), decided_by = auth.uid(), error = null where id = p_action;
  perform public.write_audit(v_a.manufacturer_id, 'autopilot_' || v_a.kind, 'ad_campaign', v_a.ad_campaign_id,
    jsonb_build_object('action_id', p_action, 'summary', v_a.summary, 'by', coalesce(auth.uid()::text, 'autopilot')));
end $$;

create or replace function public.ad_set_ad_paused(p_meta_ad text, p_paused boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_campaign uuid;
begin
  update public.ad_mappings set paused = p_paused, sync_pending = true, sync_error = null where meta_ad_id = p_meta_ad
  returning ad_campaign_id into v_campaign;
  -- Queued here as well: the campaign's own trigger only fires when one of its columns changes.
  update public.ad_campaigns set meta_sync_pending = true, updated_at = clock_timestamp() where id = v_campaign;
  perform public.queue_send('ad_ops', jsonb_build_object('ad_campaign_id', v_campaign));
end $$;

/*
 * The day's decisions from the worker. What the owner allowed is done; the
 * rest waits for a tap. A change that no longer holds is left out, with the
 * reason in the run. Once per day.
 */
create or replace function public.autopilot_record(p_manufacturer uuid, p_day date, p_actions jsonb, p_notes jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_plan public.ad_autopilot_plans%rowtype;
  v_x jsonb;
  v_id uuid;
  v_kind text;
  v_done integer := 0;
  v_asked integer := 0;
  v_skipped jsonb := '[]'::jsonb;
  v_error text;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  select * into v_plan from public.ad_autopilot_plans where manufacturer_id = p_manufacturer for update;
  -- Stopped while the worker was thinking.
  if not found or v_plan.status <> 'on' or not coalesce((select autopilot_enabled from public.ad_settings), false) then
    return jsonb_build_object('ran', false);
  end if;
  insert into public.ad_autopilot_runs (manufacturer_id, day) values (p_manufacturer, p_day) on conflict do nothing;
  if not found then
    return jsonb_build_object('ran', false);
  end if;
  -- Yesterday's numbers are old: a change nobody took up is worked out afresh.
  update public.ad_autopilot_actions set status = 'expired'
  where manufacturer_id = p_manufacturer and status = 'suggested'
    and (kind in ('pause_creative', 'move_budget', 'replace_creative') or (kind like 'suggest\_%' and day < p_day - 30));

  for v_x in select * from jsonb_array_elements(coalesce(p_actions, '[]'::jsonb)) loop
    v_kind := v_x ->> 'kind';
    if v_kind not in ('pause_creative', 'move_budget', 'replace_creative', 'suggest_city', 'suggest_product', 'suggest_template', 'suggest_creative')
       or not exists (select 1 from public.ad_campaigns where id = (v_x ->> 'ad_campaign_id')::uuid and manufacturer_id = p_manufacturer) then
      v_skipped := v_skipped || jsonb_build_object('kind', v_kind, 'why', 'not allowed');
      continue;
    end if;
    begin
      insert into public.ad_autopilot_actions (manufacturer_id, day, kind, status, ad_campaign_id, other_campaign_id, meta_ad_id, creative_id, summary, ask, numbers, after)
      values (p_manufacturer, p_day, v_kind, 'suggested', (v_x ->> 'ad_campaign_id')::uuid, (v_x ->> 'other_campaign_id')::uuid, v_x ->> 'meta_ad_id',
        (v_x ->> 'creative_id')::uuid, left(v_x ->> 'summary', 400), left(v_x ->> 'ask', 400), coalesce(v_x -> 'numbers', '{}'::jsonb), coalesce(v_x -> 'after', '{}'::jsonb))
      returning id into v_id;
      if v_kind = any (v_plan.allowed_actions) then
        perform public.autopilot_execute(v_id);
        v_done := v_done + 1;
      else
        v_asked := v_asked + 1;
      end if;
    exception when raise_exception then
      get stacked diagnostics v_error = pg_exception_detail;
      v_skipped := v_skipped || jsonb_build_object('kind', v_kind, 'why', coalesce(nullif(v_error, ''), sqlerrm));
    end;
  end loop;

  -- A new month: offer to start again what last month's budget stopped.
  insert into public.ad_autopilot_actions (manufacturer_id, day, kind, status, ad_campaign_id, summary, ask)
  select distinct on (c.id) p_manufacturer, p_day, 'resume_campaign', 'suggested', c.id,
    'Started ' || c.name || ' again for the new month.',
    'A new month has started. Start ' || c.name || ' again at ₹' || to_char(c.daily_budget_paise / 100, 'FM99,99,99,990') || ' a day?'
  from public.ad_autopilot_actions a join public.autopilot_campaigns(p_manufacturer) c on c.id = a.ad_campaign_id
  where a.kind = 'pause_campaign' and a.status = 'done' and c.status = 'paused'
    and date_trunc('month', a.day) < date_trunc('month', p_day) and a.day > p_day - 45
    and (c.ends_on is null or c.ends_on > p_day)
    and not exists (select 1 from public.ad_autopilot_actions r where r.kind = 'resume_campaign' and r.ad_campaign_id = c.id and r.day > a.day);

  select count(*) into v_asked from public.ad_autopilot_actions where manufacturer_id = p_manufacturer and day = p_day and status = 'suggested';
  update public.ad_autopilot_runs set result = coalesce(p_notes, '{}'::jsonb) || jsonb_build_object('done', v_done, 'asked', v_asked, 'skipped', v_skipped)
  where manufacturer_id = p_manufacturer and day = p_day;
  if v_done + v_asked > 0 then
    perform public.notify_users(p_manufacturer, public.permitted_users(p_manufacturer, 'approve_ads'), 'autopilot_update',
      case when v_done > 0 then 'Autopilot changed your ads' else 'Autopilot has a suggestion for your ads' end,
      (select string_agg(case status when 'done' then summary when 'queued' then coalesce(ask, summary) || ' Meta checks the new image first.' else coalesce(ask, summary) end,
         ' ' order by (status = 'suggested'), created_at) from public.ad_autopilot_actions
       where manufacturer_id = p_manufacturer and day = p_day and status in ('done', 'queued', 'suggested')),
      '/ads#autopilot', 'autopilot:' || p_manufacturer || ':' || p_day, '{in_app}');
  end if;
  return jsonb_build_object('ran', true, 'done', v_done, 'asked', v_asked, 'skipped', v_skipped);
end $$;

/*
 * Keeps the month inside the approved budget whatever Meta does: when today's
 * worst case would pass it, campaigns are paused, dearest chats first, until
 * the rest fits. Part of the plan itself, so it needs no permission.
 */
create or replace function public.autopilot_hold(p_manufacturer uuid, p_today date) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_today date := coalesce(p_today, public.today_ist());
  v_c record;
  v_m jsonb;
  v_n integer := 0;
begin
  perform public.autopilot_lock(p_manufacturer);
  -- Still held after it stopped itself or Distrik closed autopilot; not once the owner switched it off.
  if not exists (select 1 from public.ad_autopilot_plans where manufacturer_id = p_manufacturer and status <> 'off') then
    return 0;
  end if;
  loop
    v_m := public.autopilot_month(p_manufacturer, v_today);
    exit when v_m is null or coalesce((v_m ->> 'left_paise')::bigint, 0) >= 0;
    select c.id, c.name, c.status into v_c
    from public.autopilot_campaigns(p_manufacturer) c left join lateral (
      select sum(s.spend_paise)::numeric spend, sum(s.conversations_started) conv from public.ad_spend_daily s
      where s.ad_campaign_id = c.id and s.day between v_today - 14 and v_today - 1) w on true
    where c.status in ('approved', 'active')
    order by case when coalesce(w.conv, 0) = 0 then case when coalesce(w.spend, 0) > 0 then 1e15 else 0 end else w.spend / w.conv end desc, c.created_at desc, c.id
    limit 1;
    exit when v_c.id is null;
    update public.ad_campaigns set status = 'paused', meta_sync_pending = true, meta_sync_error = null, updated_at = clock_timestamp() where id = v_c.id;
    insert into public.ad_autopilot_actions (manufacturer_id, day, kind, status, ad_campaign_id, summary, numbers, before, after, decided_at)
    values (p_manufacturer, v_today, 'pause_campaign', 'done', v_c.id,
      'Paused ' || v_c.name || ': running on could pass this month''s ₹' || to_char((v_m ->> 'budget_paise')::bigint / 100, 'FM99,99,99,990') || ' budget.',
      v_m, jsonb_build_object('status', v_c.status), jsonb_build_object('status', 'paused'), clock_timestamp());
    perform public.write_audit(p_manufacturer, 'autopilot_pause_campaign', 'ad_campaign', v_c.id, v_m);
    v_n := v_n + 1;
  end loop;
  if v_n > 0 then
    perform public.notify_users(p_manufacturer, public.permitted_users(p_manufacturer, 'approve_ads'), 'autopilot_month_used',
      'This month''s ad budget is nearly used up',
      'Autopilot paused ' || v_n || ' campaign' || case when v_n = 1 then '' else 's' end || ' to stay inside it. Raise the monthly budget to go on, or start them again next month.',
      '/ads#autopilot', 'autopilot_month:' || p_manufacturer || ':' || v_today, '{in_app,email}');
  end if;
  return v_n;
end $$;

create or replace function public.autopilot_hold_month(p_manufacturer uuid, p_today date default null) returns integer
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  return public.autopilot_hold(p_manufacturer, p_today);
end $$;

/* A campaign started or its budget rose, by whatever way: the month is checked at once, not at the next hour. */
create or replace function public.ad_campaigns_hold_month() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- Someone else is working on this plan: they, or the hourly check, will see this change.
  perform 1 from public.ad_autopilot_plans where manufacturer_id = new.manufacturer_id and status <> 'off' for update skip locked;
  if found then
    perform public.autopilot_hold(new.manufacturer_id, null);
  end if;
  return null;
end $$;
create constraint trigger ad_campaigns_hold_month after update on public.ad_campaigns deferrable initially deferred for each row
  when (new.status in ('approved', 'active') and (old.status not in ('approved', 'active') or new.daily_budget_paise > old.daily_budget_paise))
  execute function public.ad_campaigns_hold_month();
create constraint trigger ad_campaigns_hold_month_new after insert on public.ad_campaigns deferrable initially deferred for each row
  when (new.status in ('approved', 'active')) execute function public.ad_campaigns_hold_month();

/* As before, and a campaign in the plan can't be started past the month's budget. */
create or replace function public.set_ad_campaign_paused(p_id uuid, p_paused boolean) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_c public.ad_campaigns%rowtype;
  v_status text;
begin
  perform public.autopilot_lock((select manufacturer_id from public.ad_campaigns where id = p_id
    and (public.is_system_admin() or public.is_trusted() or manufacturer_id = public.auth_mid())));
  select * into v_c from public.ad_campaigns where id = p_id for update;
  if not found or not (public.is_system_admin() or public.is_trusted()
                       or (v_c.manufacturer_id = public.auth_mid() and public.has_permission('approve_ads'))) then
    perform public.app_error('not_found', 'Ad campaign not found', 'id');
  end if;
  if p_paused then
    if v_c.status not in ('approved', 'active', 'paused_low_balance') then
      perform public.app_error('invalid_state', 'Only a running or approved campaign can be paused', 'id');
    end if;
    v_status := 'paused';
  else
    if v_c.status <> 'paused' then
      perform public.app_error('invalid_state', 'Only a paused campaign can be resumed', 'id');
    end if;
    if v_c.ends_on is not null and v_c.ends_on < public.today_ist() then
      perform public.app_error('campaign_ended', 'This campaign has passed its end date', 'id');
    end if;
    perform public.ad_budget_guard(v_c.manufacturer_id, v_c.daily_budget_paise);
    v_status := case when v_c.meta_campaign_id is null then 'approved' else 'active' end;
  end if;
  update public.ad_campaigns set status = v_status, meta_sync_pending = true, updated_at = now() where id = p_id;
  if not p_paused and exists (select 1 from public.ad_autopilot_plans where manufacturer_id = v_c.manufacturer_id and status <> 'off')
     and exists (select 1 from public.autopilot_campaigns(v_c.manufacturer_id) c where c.id = p_id)
     and (public.autopilot_month(v_c.manufacturer_id) ->> 'left_paise')::bigint < 0 then
    perform public.app_error('month_budget_used', 'This would pass the month''s ad budget. Raise it in the autopilot plan first.', 'id');
  end if;
  perform public.write_audit(v_c.manufacturer_id, case when p_paused then 'pause_ad_campaign' else 'resume_ad_campaign' end,
    'ad_campaign', p_id, jsonb_build_object('from', v_c.status, 'to', v_status));
  return v_status;
end $$;

-- ---------------------------------------------------------------- the new ad on Meta

create or replace function public.autopilot_ad_load(p_action uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_a public.ad_autopilot_actions%rowtype;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  select * into v_a from public.ad_autopilot_actions where id = p_action;
  if not found or v_a.status <> 'queued' or v_a.kind <> 'replace_creative' then
    return jsonb_build_object('go', false);
  end if;
  return jsonb_build_object('go', true, 'ad_campaign_id', v_a.ad_campaign_id, 'creative_id', v_a.creative_id,
    'path', (select path from public.ad_creatives where id = v_a.creative_id),
    'thumb', (select thumb_path from public.ad_creatives where id = v_a.creative_id),
    'copy', (select launched_copy from public.ad_campaigns where id = v_a.ad_campaign_id),
    'label', 'Creative ' || chr(65 + least(25, (select count(*) from public.ad_mappings where ad_campaign_id = v_a.ad_campaign_id))::integer));
end $$;

/* The new ad exists, paused. Recording it is what switches it on; the old one runs until Meta approves the new one. */
create or replace function public.autopilot_ad_made(p_action uuid, p_meta_ad text, p_label text) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_a public.ad_autopilot_actions%rowtype;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  perform public.autopilot_lock((select manufacturer_id from public.ad_autopilot_actions where id = p_action));
  select * into v_a from public.ad_autopilot_actions where id = p_action for update;
  if not found or v_a.status <> 'queued' then
    return false;
  end if;
  insert into public.ad_mappings (meta_ad_id, meta_adset_id, ad_campaign_id, manufacturer_id, label, image_path, creative_id, review)
  select p_meta_ad, c.meta_adset_id, c.id, c.manufacturer_id, p_label, (select coalesce(thumb_path, path) from public.ad_creatives where id = v_a.creative_id), v_a.creative_id, 'in_review'
  from public.ad_campaigns c where c.id = v_a.ad_campaign_id;
  update public.ad_autopilot_actions set status = 'reviewing', new_meta_ad_id = p_meta_ad where id = p_action;
  perform public.ad_set_ad_paused(p_meta_ad, false);
  -- Distrik did not see this image before Meta did: the owner allowed it in the plan.
  perform public.notify_users(null, public.sysadmin_users(), 'autopilot_new_ad',
    'Autopilot put a new image on Meta for ' || (select name from public.manufacturers where id = v_a.manufacturer_id),
    coalesce(v_a.ask, v_a.summary), '/system/ads', 'autopilot_new_ad:' || p_action, '{in_app}');
  return true;
end $$;

create or replace function public.autopilot_ad_failed(p_action uuid, p_error text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  update public.ad_autopilot_actions set status = 'failed', error = left(p_error, 300), decided_at = clock_timestamp()
  where id = p_action and status in ('queued', 'reviewing');
end $$;

/* New ads Meta is still checking, once they are switched on. */
create or replace function public.autopilot_ads_in_review(p_manufacturer uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('action_id', a.id, 'meta_ad_id', a.new_meta_ad_id)), '[]'::jsonb)
    from public.ad_autopilot_actions a join public.ad_mappings m on m.meta_ad_id = a.new_meta_ad_id and not m.sync_pending
    where a.manufacturer_id = p_manufacturer and a.status = 'reviewing');
end $$;

create or replace function public.autopilot_ad_reviewed(p_action uuid, p_review text, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_a public.ad_autopilot_actions%rowtype;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  perform public.autopilot_lock((select manufacturer_id from public.ad_autopilot_actions where id = p_action));
  select * into v_a from public.ad_autopilot_actions where id = p_action for update;
  if not found or v_a.status <> 'reviewing' or p_review = 'in_review' then
    return;
  end if;
  update public.ad_mappings set review = p_review, review_changed_at = clock_timestamp()
  where meta_ad_id = v_a.new_meta_ad_id and review is distinct from p_review;
  if p_review = 'approved' then
    perform public.ad_set_ad_paused(v_a.meta_ad_id, true);
    update public.ad_autopilot_actions set status = 'done', decided_at = clock_timestamp() where id = p_action;
  else
    perform public.ad_set_ad_paused(v_a.new_meta_ad_id, true);
    perform public.autopilot_ad_failed(p_action, 'Meta rejected the new image' || coalesce(': ' || nullif(p_reason, ''), ''));
    perform public.autopilot_stop(v_a.manufacturer_id, 'Meta rejected an ad in ' || (select name from public.ad_campaigns where id = v_a.ad_campaign_id));
  end if;
end $$;

/* Meta's review, ad by ad. Only a change is dated. */
create or replace function public.ad_ads_reviewed(p_ad_campaign uuid, p_ads jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  update public.ad_mappings m set review = x ->> 'status', review_changed_at = clock_timestamp()
  from jsonb_array_elements(coalesce(p_ads, '[]'::jsonb)) x
  where m.ad_campaign_id = p_ad_campaign and m.meta_ad_id = x ->> 'meta_ad_id' and m.review is distinct from x ->> 'status';
end $$;

/* What the worker applied to single ads. An ad switched again meanwhile stays pending. */
create or replace function public.ad_op_ads_synced(p_ads jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  v record;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  perform public.autopilot_lock(m.manufacturer_id) from (select distinct manufacturer_id from public.ad_mappings
    where meta_ad_id in (select x ->> 'meta_ad_id' from jsonb_array_elements(coalesce(p_ads, '[]'::jsonb)) x)) m;
  -- An image Meta did not pause still runs: it stays open and is asked again every hour.
  update public.ad_mappings m set sync_pending = m.paused and x ->> 'error' is not null, sync_error = left(x ->> 'error', 300)
  from jsonb_array_elements(coalesce(p_ads, '[]'::jsonb)) x
  where m.meta_ad_id = x ->> 'meta_ad_id' and m.paused = (x ->> 'paused')::boolean;
  -- A new image Meta would not switch on never gets a review: the change has failed, the old image goes on.
  for v in select a.id, m.meta_ad_id, m.sync_error from public.ad_autopilot_actions a join public.ad_mappings m on m.meta_ad_id = a.new_meta_ad_id
    where a.status = 'reviewing' and not m.paused and not m.sync_pending and m.sync_error is not null
      and m.meta_ad_id in (select x ->> 'meta_ad_id' from jsonb_array_elements(coalesce(p_ads, '[]'::jsonb)) x)
  loop
    update public.ad_mappings set paused = true where meta_ad_id = v.meta_ad_id; -- it was made switched off
    perform public.autopilot_ad_failed(v.id, v.sync_error);
  end loop;
end $$;

/* Is this campaign's raise still waiting for the cut that pays for it to reach Meta? */
create or replace function public.ad_budget_waits(p_ad_campaign uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.ad_autopilot_actions a
    join public.ad_campaigns giver on giver.id = case a.status when 'done' then a.ad_campaign_id else a.other_campaign_id end
    where a.kind = 'move_budget' and a.status in ('done', 'undone') and coalesce(a.undone_at, a.decided_at) > now() - interval '30 days'
      and p_ad_campaign = case a.status when 'done' then a.other_campaign_id else a.ad_campaign_id end
      and giver.meta_sync_pending and giver.meta_daily_budget_paise > giver.daily_budget_paise)
$$;

create or replace function public.ad_op_load(p_ad_campaign uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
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
    -- A raise goes to Meta only after the cut it comes from, or a failed cut would leave both budgets high.
    'campaign', to_jsonb(v_c) || case when v_c.daily_budget_paise > v_c.meta_daily_budget_paise and public.ad_budget_waits(v_c.id)
                                      then jsonb_build_object('daily_budget_paise', v_c.meta_daily_budget_paise) else '{}'::jsonb end,
    'template', (select to_jsonb(t) from public.ad_templates t where t.id = v_c.template_id),
    'assets', (select to_jsonb(a) - 'health' from public.meta_assets a where a.manufacturer_id = v_c.manufacturer_id),
    'whatsapp_phone_number_id', (select whatsapp_phone_number_id from public.manufacturers where id = v_c.manufacturer_id),
    'whatsapp_display_number', (select whatsapp_display_number from public.manufacturers where id = v_c.manufacturer_id),
    'manufacturer_name', (select name from public.manufacturers where id = v_c.manufacturer_id),
    -- Single ads to switch on or off.
    'ads', (select coalesce(jsonb_agg(jsonb_build_object('meta_ad_id', m.meta_ad_id, 'label', m.label, 'paused', m.paused)), '[]'::jsonb)
            from public.ad_mappings m where m.ad_campaign_id = v_c.id and m.sync_pending),
    -- Fills {product} {price} {moq} in an admin-proposed campaign's template copy.
    'product', (select jsonb_build_object('name', p.name, 'unit', p.unit,
                  'distributor_price_paise', p.distributor_price_paise, 'moq', p.moq, 'image_paths', p.image_paths)
                from public.products p where p.id = public.ad_campaign_product(v_c)));
end $$;

/* The worker finished. It says which daily budget it set, so a raise that is still waiting stays open. */
drop function public.ad_op_done(uuid, text, timestamptz);
create or replace function public.ad_op_done(p_ad_campaign uuid, p_applied text, p_seen_updated_at timestamptz, p_budget_paise bigint default null) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_c public.ad_campaigns%rowtype;
  v_budget bigint;
  v_result text := 'done';
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  select * into v_c from public.ad_campaigns where id = p_ad_campaign for update;
  if not found then
    return 'not_found';
  end if;
  if p_applied = 'activate' then
    v_budget := coalesce(p_budget_paise, v_c.daily_budget_paise);
    if v_c.status = 'approved' then
      v_c.status := 'active';
    end if;
  end if;
  if v_c.updated_at > p_seen_updated_at then
    v_result := 'requeued';
  elsif v_budget < v_c.daily_budget_paise then
    v_result := 'waiting';
  end if;
  update public.ad_campaigns
  set status = v_c.status, meta_sync_pending = v_result <> 'done', meta_synced_at = now(), meta_sync_error = null,
    meta_daily_budget_paise = coalesce(v_budget, meta_daily_budget_paise)
  where id = p_ad_campaign;
  if v_result = 'requeued' or (v_result = 'waiting' and not public.ad_budget_waits(p_ad_campaign)) then
    perform public.queue_send('ad_ops', jsonb_build_object('ad_campaign_id', p_ad_campaign));
  end if;
  -- A cut is in: the raise it pays for can go.
  perform public.queue_send('ad_ops', jsonb_build_object('ad_campaign_id', t.id))
  from public.ad_campaigns t
  where t.meta_sync_pending and t.daily_budget_paise > t.meta_daily_budget_paise and not public.ad_budget_waits(t.id)
    and t.id in (select case a.status when 'done' then a.other_campaign_id else a.ad_campaign_id end from public.ad_autopilot_actions a
                 where a.kind = 'move_budget' and a.status in ('done', 'undone')
                   and p_ad_campaign = case a.status when 'done' then a.ad_campaign_id else a.other_campaign_id end);
  return v_result;
end $$;

-- ---------------------------------------------------------------- the owner

create or replace function public.save_autopilot_plan(p_plan jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_mid uuid := public.auth_mid();
  v_budget bigint := (p_plan ->> 'monthly_budget_paise')::bigint;
  v_cities text[];
  v_products uuid[];
  v_creatives uuid[];
  v_actions text[];
  v_before uuid[];
  v_ad text;
begin
  if not public.has_permission('approve_ads') then
    perform public.app_error('forbidden', 'Only the owner or someone allowed to approve ads can do this', null);
  end if;
  select array_agg(distinct initcap(btrim(x))) into v_cities from jsonb_array_elements_text(coalesce(p_plan -> 'cities', '[]')) x where btrim(x) <> '';
  select array_agg(distinct x::uuid) into v_products from jsonb_array_elements_text(coalesce(p_plan -> 'product_ids', '[]')) x;
  select coalesce(array_agg(x::uuid order by o), '{}') into v_creatives from jsonb_array_elements_text(coalesce(p_plan -> 'creative_ids', '[]')) with ordinality y(x, o);
  select coalesce(array_agg(distinct x), '{}') into v_actions from jsonb_array_elements_text(coalesce(p_plan -> 'allowed_actions', '[]')) x;
  if v_budget is null or v_budget < 300000 then
    perform public.app_error('invalid_budget', 'The monthly budget must be at least ₹3,000', 'monthly_budget_paise');
  end if;
  if v_budget > 10000000000 then
    perform public.app_error('invalid_budget', 'That is more than ₹10 crore a month. Check the amount.', 'monthly_budget_paise');
  end if;
  if v_cities is null or cardinality(v_cities) > 50 then
    perform public.app_error('invalid_input', 'Pick at least one city', 'cities');
  end if;
  if v_products is null or exists (select 1 from unnest(v_products) x
       where not exists (select 1 from public.products p where p.id = x and p.manufacturer_id = v_mid)) then
    perform public.app_error('invalid_input', 'Pick at least one of your products', 'product_ids');
  end if;
  if cardinality(v_creatives) > 100 or exists (select 1 from unnest(v_creatives) x
       where not exists (select 1 from public.ad_creatives c where c.id = x and c.manufacturer_id = v_mid and c.status = 'ready' and c.kind = 'still')) then
    perform public.app_error('invalid_input', 'Pick images you made in the ad studio', 'creative_ids');
  end if;
  if not v_actions <@ array['pause_creative', 'move_budget', 'replace_creative'] then
    perform public.app_error('invalid_input', 'Unknown action', 'allowed_actions');
  end if;
  perform 1 from public.ad_autopilot_plans where manufacturer_id = v_mid for update;
  select coalesce(array_agg(id), '{}') into v_before from public.autopilot_campaigns(v_mid);
  insert into public.ad_autopilot_plans (manufacturer_id, monthly_budget_paise, cities, product_ids, creative_ids, allowed_actions, approved_by, approved_at)
  values (v_mid, v_budget, v_cities, v_products, v_creatives, v_actions, auth.uid(), now())
  on conflict (manufacturer_id) do update set monthly_budget_paise = excluded.monthly_budget_paise, cities = excluded.cities,
    product_ids = excluded.product_ids, creative_ids = excluded.creative_ids, allowed_actions = excluded.allowed_actions,
    approved_by = excluded.approved_by, approved_at = excluded.approved_at, updated_at = now();
  -- Taking a city out must not make room in this month's budget.
  update public.ad_campaigns c set autopilot_left_on = case when c.id in (select x.id from public.autopilot_campaigns(v_mid) x) then null else public.today_ist() end
  where c.manufacturer_id = v_mid and (c.id = any (v_before) or c.id in (select x.id from public.autopilot_campaigns(v_mid) x))
    and (c.autopilot_left_on is null) is distinct from (c.id in (select x.id from public.autopilot_campaigns(v_mid) x));
  -- What is no longer allowed does not go live, even when it is already on its way.
  for v_ad in update public.ad_autopilot_actions set status = 'dismissed', decided_at = clock_timestamp(), decided_by = auth.uid()
    where manufacturer_id = v_mid and status in ('queued', 'reviewing') and creative_id is not null and (not creative_id = any (v_creatives)
      or not 'replace_creative' = any (v_actions) and decided_by is null or not ad_campaign_id in (select x.id from public.autopilot_campaigns(v_mid) x))
    returning new_meta_ad_id
  loop
    if v_ad is not null then
      perform public.ad_set_ad_paused(v_ad, true);
    end if;
  end loop;
  perform public.write_audit(v_mid, 'save_autopilot_plan', 'manufacturer', v_mid, p_plan);
  -- A smaller budget, or one more city, holds from now on.
  perform public.autopilot_hold(v_mid, null);
end $$;

create or replace function public.set_autopilot(p_on boolean) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_mid uuid := public.auth_mid();
  v_plan public.ad_autopilot_plans%rowtype;
  v_problem text;
begin
  if not public.has_permission('approve_ads') then
    perform public.app_error('forbidden', 'Only the owner or someone allowed to approve ads can do this', null);
  end if;
  select * into v_plan from public.ad_autopilot_plans where manufacturer_id = v_mid for update;
  if not found then
    perform public.app_error('no_plan', 'Save the plan first', null);
  end if;
  if coalesce(p_on, false) then
    if not coalesce((select autopilot_enabled from public.ad_settings), false) then
      perform public.app_error('not_available', 'Distrik has not opened autopilot yet', null);
    end if;
    if v_plan.status = 'on' then
      return 'on';
    end if;
    update public.ad_autopilot_plans set status = 'on', stop_reason = null, switched_on_at = clock_timestamp(), updated_at = now() where manufacturer_id = v_mid;
    -- What stopped it may still be there.
    v_problem := public.autopilot_problem(v_mid);
    if v_problem is not null then
      perform public.app_error('not_ready', v_problem || '. Autopilot can start once this is sorted out.', null);
    end if;
  else
    update public.ad_autopilot_plans set status = 'off', stop_reason = null, switched_off_at = now(), updated_at = now() where manufacturer_id = v_mid;
    perform public.autopilot_cancel_open(v_mid);
  end if;
  perform public.write_audit(v_mid, case when p_on then 'autopilot_on' else 'autopilot_off' end, 'manufacturer', v_mid, '{}'::jsonb);
  if p_on then
    perform public.autopilot_hold(v_mid, null);
  end if;
  return case when p_on then 'on' else 'off' end;
end $$;

create or replace function public.decide_autopilot_action(p_id uuid, p_decision text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_a public.ad_autopilot_actions%rowtype;
begin
  if not public.has_permission('approve_ads') then
    perform public.app_error('forbidden', 'Only the owner or someone allowed to approve ads can do this', null);
  end if;
  perform 1 from public.ad_autopilot_plans where manufacturer_id = public.auth_mid() for update;
  select * into v_a from public.ad_autopilot_actions where id = p_id and manufacturer_id = public.auth_mid() for update;
  if not found then
    perform public.app_error('not_found', 'Not found', 'id');
  end if;
  if v_a.status <> 'suggested' then
    perform public.app_error('already_decided', 'This was already decided', 'id');
  end if;
  if p_decision = 'accept' and v_a.kind in ('pause_creative', 'move_budget', 'replace_creative') and v_a.day < public.today_ist() - 1 then
    perform public.app_error('too_old', 'The numbers behind this are old. Autopilot looks again tonight.', 'id');
  end if;
  if p_decision = 'accept' then
    if v_a.kind like 'suggest\_%' then
      -- Set up, reviewed and approved in the ad studio like any other ad.
      update public.ad_autopilot_actions set status = 'done', decided_by = auth.uid(), decided_at = now() where id = p_id;
    else
      perform public.autopilot_execute(p_id);
    end if;
  elsif p_decision = 'dismiss' then
    update public.ad_autopilot_actions set status = 'dismissed', decided_by = auth.uid(), decided_at = now() where id = p_id;
  else
    perform public.app_error('invalid_decision', 'Decision must be accept or dismiss', 'decision');
  end if;
  return p_decision;
end $$;

/* Puts back what a change changed, from the state kept with it. */
create or replace function public.undo_autopilot_action(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_a public.ad_autopilot_actions%rowtype;
  v_c public.ad_campaigns%rowtype;
  v_o public.ad_campaigns%rowtype;
begin
  if not public.has_permission('approve_ads') then
    perform public.app_error('forbidden', 'Only the owner or someone allowed to approve ads can do this', null);
  end if;
  perform 1 from public.ad_autopilot_plans where manufacturer_id = public.auth_mid() for update;
  select * into v_a from public.ad_autopilot_actions where id = p_id and manufacturer_id = public.auth_mid() for update;
  if not found then
    perform public.app_error('not_found', 'Not found', 'id');
  end if;
  if v_a.status not in ('done', 'queued', 'reviewing') or v_a.kind like 'suggest\_%' then
    perform public.app_error('invalid_state', 'There is nothing to undo here', 'id');
  end if;
  perform 1 from public.ad_campaigns where id in (v_a.ad_campaign_id, v_a.other_campaign_id) order by id for update;
  select * into v_c from public.ad_campaigns where id = v_a.ad_campaign_id;
  if v_c.status in ('ended', 'rejected_by_meta') then
    perform public.app_error('campaign_ended', 'This campaign has ended', 'id');
  end if;

  if v_a.kind = 'pause_creative' then
    perform public.ad_set_ad_paused(v_a.meta_ad_id, false);
  elsif v_a.kind = 'replace_creative' then
    if v_a.new_meta_ad_id is not null then
      perform public.ad_set_ad_paused(v_a.meta_ad_id, false);
      perform public.ad_set_ad_paused(v_a.new_meta_ad_id, true);
    end if;
  elsif v_a.kind = 'move_budget' then
    select * into v_o from public.ad_campaigns where id = v_a.other_campaign_id;
    if v_o.status in ('ended', 'rejected_by_meta') then
      perform public.app_error('campaign_ended', v_o.name || ' has ended, so its budget can''t move back', 'id');
    end if;
    if v_c.daily_budget_paise <> (v_a.after ->> 'from_paise')::bigint or v_o.daily_budget_paise <> (v_a.after ->> 'to_paise')::bigint then
      perform public.app_error('changed_since', 'These budgets changed again since then. Set them on the campaigns below.', 'id');
    end if;
    -- Only one of the two running: moving back raises what is spent each day.
    if v_c.status in ('approved', 'active') and v_o.status not in ('approved', 'active') then
      perform public.ad_budget_guard(v_a.manufacturer_id, (v_a.after ->> 'amount_paise')::bigint);
    end if;
    update public.ad_campaigns set daily_budget_paise = case when id = v_c.id then (v_a.before ->> 'from_paise')::bigint else (v_a.before ->> 'to_paise')::bigint end,
      meta_sync_pending = meta_sync_pending or status in ('approved', 'active'), updated_at = clock_timestamp() where id in (v_c.id, v_o.id);
  elsif v_a.kind = 'pause_campaign' then
    if v_c.status <> 'paused' then
      perform public.app_error('invalid_state', 'This campaign is not paused now', 'id');
    end if;
    perform public.set_ad_campaign_paused(v_c.id, false);
  elsif v_a.kind = 'resume_campaign' then
    perform public.set_ad_campaign_paused(v_c.id, true);
  end if;
  if v_a.kind in ('move_budget', 'pause_campaign') and (public.autopilot_month(v_a.manufacturer_id) ->> 'left_paise')::bigint < 0
     and exists (select 1 from public.ad_autopilot_plans where manufacturer_id = v_a.manufacturer_id and status <> 'off') then
    perform public.app_error('month_budget_used', 'This would pass the month''s ad budget. Raise it in the autopilot plan first.', 'id');
  end if;
  update public.ad_autopilot_actions set status = 'undone', undone_at = clock_timestamp(), undone_by = auth.uid() where id = p_id;
  perform public.write_audit(v_a.manufacturer_id, 'undo_autopilot', 'ad_campaign', v_a.ad_campaign_id, jsonb_build_object('action_id', p_id, 'summary', v_a.summary));
end $$;

/* One week in numbers: spend, shops that ordered for the first time, and what that cost each. */
create or replace function public.autopilot_week(p_manufacturer uuid, p_to date) returns jsonb
language sql stable security definer set search_path = public as $$
  with spend as (select coalesce(sum(spend_paise), 0)::bigint s from public.ad_spend_daily where manufacturer_id = p_manufacturer and day between p_to - 6 and p_to),
  firsts as (
    select o.prospect_id, min(o.created_at) at from public.orders o
    where o.manufacturer_id = p_manufacturer and o.status <> 'cancelled' and o.prospect_id is not null
      and exists (select 1 from public.prospect_attributions a where a.prospect_id = o.prospect_id and a.kind = 'ctwa_ad' and a.is_first_touch)
    group by o.prospect_id),
  new as (select count(*) n from firsts where (at at time zone 'Asia/Kolkata')::date between p_to - 6 and p_to)
  select jsonb_build_object('from', p_to - 6, 'to', p_to, 'spend_paise', spend.s, 'new_customers', new.n,
    'cost_per_first_order_paise', case when new.n > 0 then round(spend.s::numeric / new.n)::bigint end,
    -- By the day it was done: a change can wait for the owner's yes.
    'changes', (select coalesce(jsonb_agg(a.summary || case when a.status = 'undone' then ' You undid this.' else '' end order by a.decided_at), '[]'::jsonb) from public.ad_autopilot_actions a
                where a.manufacturer_id = p_manufacturer and a.status in ('done', 'undone') and a.kind not like 'suggest\_%'
                  and (a.decided_at at time zone 'Asia/Kolkata')::date between p_to - 6 and p_to),
    'next_step', coalesce(
      (select 'Autopilot stopped: ' || pl.stop_reason || '. Sort this out, then switch it on again.' from public.ad_autopilot_plans pl where pl.manufacturer_id = p_manufacturer and pl.status = 'stopped'),
      (select coalesce(a.ask, a.summary) from public.ad_autopilot_actions a where a.manufacturer_id = p_manufacturer and a.status = 'suggested' order by a.created_at desc limit 1),
      case when spend.s = 0 then 'No ads ran this week. Create one, or resume a paused campaign.'
           when new.n = 0 then 'No first orders yet. Open the chats from your ads and check what buyers asked for last.'
           else 'Nothing needs doing. Let the ads run another week.' end))
  from spend, new
$$;

create or replace function public.autopilot_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_mid uuid := public.auth_mid();
  v_plan public.ad_autopilot_plans%rowtype;
begin
  if v_mid is null or not public.is_manager() then
    perform public.app_error('forbidden', 'Owners and sales heads only', null);
  end if;
  select * into v_plan from public.ad_autopilot_plans where manufacturer_id = v_mid;
  return jsonb_build_object(
    'available', coalesce((select autopilot_enabled from public.ad_settings), false),
    'plan', case when v_plan.manufacturer_id is not null then to_jsonb(v_plan) end,
    'month', case when v_plan.manufacturer_id is not null then public.autopilot_month(v_mid) end,
    'covered', case when v_plan.manufacturer_id is not null then (select count(*) from public.autopilot_campaigns(v_mid) c where c.status = 'active') else 0 end,
    'actions', (select coalesce(jsonb_agg(x order by x.created_at desc), '[]'::jsonb) from (
        select a.id, a.day, a.kind, a.status, a.ad_campaign_id, case when a.status in ('suggested', 'queued', 'reviewing') then coalesce(a.ask, a.summary) else a.summary end as summary, a.error, a.after, a.created_at, a.undone_at, a.decided_at
        from public.ad_autopilot_actions a where a.manufacturer_id = v_mid and a.status not in ('dismissed', 'expired')
        order by a.created_at desc limit 30) x),
    'week', case when v_plan.manufacturer_id is not null then public.autopilot_week(v_mid, public.today_ist() - 1) end,
    'cities', (select coalesce(jsonb_agg(distinct initcap(btrim(c.city))), '[]'::jsonb) from public.ad_campaigns c
               where c.manufacturer_id = v_mid and c.status not in ('ended', 'rejected', 'rejected_by_meta')),
    'products', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'advertised',
                   exists (select 1 from public.ad_campaigns c where c.manufacturer_id = v_mid and c.status not in ('ended', 'rejected', 'rejected_by_meta')
                             and public.ad_campaign_product(c) = p.id)) order by p.name), '[]'::jsonb)
                 from public.products p where p.manufacturer_id = v_mid and p.status = 'active'),
    'creatives', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'path', coalesce(c.thumb_path, c.path), 'product_id', c.product_id,
                    'headline', c.words ->> 'headline') order by c.created_at desc), '[]'::jsonb)
                  from (select * from public.ad_creatives where manufacturer_id = v_mid and kind = 'still' and status = 'ready' order by created_at desc limit 60) c));
end $$;

-- ---------------------------------------------------------------- Distrik

create or replace function public.sysadmin_set_autopilot_available(p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v uuid;
begin
  perform public.require_system_admin();
  update public.ad_settings set autopilot_enabled = coalesce(p_on, false), updated_by = auth.uid(), updated_at = now() where id;
  -- Owners are told, and their month's budget is still held.
  if not coalesce(p_on, false) then
    for v in select manufacturer_id from public.ad_autopilot_plans where status = 'on' loop
      perform public.autopilot_stop(v, 'Distrik has closed autopilot for now');
    end loop;
  end if;
  perform public.write_audit(null, 'set_autopilot_available', 'ad_settings', null, jsonb_build_object('on', p_on));
end $$;

create or replace function public.sysadmin_autopilot_available() returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_system_admin();
  return coalesce((select autopilot_enabled from public.ad_settings), false);
end $$;

create or replace function public.sysadmin_stop_autopilot(p_manufacturer uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_system_admin();
  if length(btrim(coalesce(p_reason, ''))) < 3 then
    perform public.app_error('invalid_input', 'Say why, the owner will read it', 'reason');
  end if;
  perform public.autopilot_stop(p_manufacturer, 'Stopped by Distrik: ' || btrim(p_reason));
end $$;

create or replace function public.sysadmin_autopilots()
returns table (manufacturer_id uuid, manufacturer_name text, status text, stop_reason text, monthly_budget_paise bigint, spent_paise bigint,
  allowed_actions text[], changes_30d bigint, undone_30d bigint, last_run date)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_system_admin();
  return query select pl.manufacturer_id, m.name, pl.status, pl.stop_reason, pl.monthly_budget_paise,
    (public.autopilot_month(pl.manufacturer_id) ->> 'spent_paise')::bigint, pl.allowed_actions,
    (select count(*) from public.ad_autopilot_actions a where a.manufacturer_id = pl.manufacturer_id and a.status in ('done', 'undone') and a.kind not like 'suggest\_%' and a.created_at > now() - interval '30 days'),
    (select count(*) from public.ad_autopilot_actions a where a.manufacturer_id = pl.manufacturer_id and a.status = 'undone' and a.created_at > now() - interval '30 days'),
    (select max(r.day) from public.ad_autopilot_runs r where r.manufacturer_id = pl.manufacturer_id)
  from public.ad_autopilot_plans pl join public.manufacturers m on m.id = pl.manufacturer_id
  order by (pl.status = 'stopped') desc, m.name;
end $$;

-- Results per creative now say which are paused.
drop function public.ad_creative_results();
drop function public.sysadmin_ad_creative_results();
drop function public.ad_creative_totals(uuid);
create function public.ad_creative_totals(p_manufacturer uuid)
returns table (ad_campaign_id uuid, meta_ad_id text, label text, image_path text, spend_paise bigint, conversations bigint, leads bigint,
  qualified bigint, orders bigint, paused boolean)
language sql stable security definer set search_path = public as $$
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
      where f.meta_ad_id = m.meta_ad_id and o.status <> 'cancelled' and o.created_at >= c.created_at),
    m.paused
  from public.ad_mappings m
  join public.ad_campaigns c on c.id = m.ad_campaign_id
  left join spend sp on sp.ad_campaign_id = m.ad_campaign_id and sp.ad = m.meta_ad_id
  where p_manufacturer is null or m.manufacturer_id = p_manufacturer
  order by m.ad_campaign_id, m.label, m.meta_ad_id
$$;
create function public.ad_creative_results()
returns table (ad_campaign_id uuid, meta_ad_id text, label text, image_path text, spend_paise bigint, conversations bigint, leads bigint,
  qualified bigint, orders bigint, paused boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if public.auth_mid() is null or not public.is_manager() then
    perform public.app_error('forbidden', 'Owners and sales heads only', null);
  end if;
  return query select * from public.ad_creative_totals(public.auth_mid());
end $$;
create function public.sysadmin_ad_creative_results()
returns table (ad_campaign_id uuid, meta_ad_id text, label text, image_path text, spend_paise bigint, conversations bigint, leads bigint,
  qualified bigint, orders bigint, paused boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_system_admin();
  return query select * from public.ad_creative_totals(null);
end $$;

-- ---------------------------------------------------------------- the clock

/* After the nightly spend sync, and once more later for anyone it missed. */
create or replace function public.enqueue_autopilots(p_manufacturer uuid default null) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v uuid;
  v_n integer := 0;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  if not coalesce((select autopilot_enabled from public.ad_settings), false) then
    return 0;
  end if;
  for v in select pl.manufacturer_id from public.ad_autopilot_plans pl
    where pl.status = 'on' and (p_manufacturer is null or pl.manufacturer_id = p_manufacturer)
      and not exists (select 1 from public.ad_autopilot_runs r where r.manufacturer_id = pl.manufacturer_id and r.day = public.today_ist())
  loop
    perform public.queue_send('ad_autopilot', jsonb_build_object('manufacturer_id', v));
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

/* Every hour, after the spend sync: stop when something is wrong, and hold the month's budget. */
create or replace function public.check_autopilots() returns integer
language plpgsql security definer set search_path = public as $$
declare
  v uuid;
  v_problem text;
  v_ad uuid;
  v_n integer := 0;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  for v in select manufacturer_id from public.ad_autopilot_plans where status <> 'off' loop
   begin -- one company's trouble must not cost the others their check
    -- A pause or a cut Meta has not taken is money still being spent: asked again every hour. So is anything that got lost.
    perform public.queue_send('ad_ops', jsonb_build_object('ad_campaign_id', c.id)) from public.ad_campaigns c
    where c.manufacturer_id = v and c.meta_campaign_id is not null and c.meta_sync_pending
      and case when c.status in ('paused', 'paused_low_balance', 'ended') then c.meta_sync_error is not null or c.updated_at < now() - interval '30 minutes'
               when public.ad_budget_waits(c.id) then false
               else c.meta_sync_error is null and c.updated_at < now() - interval '30 minutes' or c.daily_budget_paise < c.meta_daily_budget_paise end;
    -- So is an image it did not pause.
    for v_ad in update public.ad_campaigns c set meta_sync_pending = true, updated_at = clock_timestamp()
      where c.manufacturer_id = v and not c.meta_sync_pending and c.status = 'active'
        and exists (select 1 from public.ad_mappings m where m.ad_campaign_id = c.id and m.sync_pending and m.paused and m.sync_error is not null) returning c.id
    loop
      perform public.queue_send('ad_ops', jsonb_build_object('ad_campaign_id', v_ad));
    end loop;
    -- The budget first: it holds even after autopilot stopped itself, until the owner switches it off.
    perform public.autopilot_hold_month(v);
    -- Late in the evening for tomorrow too, so nothing is spent after midnight before the first check.
    if ((now() + interval '90 minutes') at time zone 'Asia/Kolkata')::date > public.today_ist() then
      perform public.autopilot_hold_month(v, public.today_ist() + 1);
    end if;
    v_problem := public.autopilot_problem(v);
    if v_problem is not null then
      perform public.autopilot_stop(v, v_problem);
      v_n := v_n + 1;
    end if;
    update public.ad_autopilot_actions set status = 'expired'
    where manufacturer_id = v and status = 'suggested' and (kind in ('pause_creative', 'move_budget', 'replace_creative') and day < public.today_ist() - 1
      or kind = 'resume_campaign' and (day < public.today_ist() - 14 or not exists (select 1 from public.ad_campaigns c where c.id = ad_campaign_id and c.status = 'paused')));
    -- A new image for a campaign that has ended will never be reviewed.
    update public.ad_autopilot_actions a set status = 'failed', error = 'The campaign ended first', decided_at = clock_timestamp()
    where a.manufacturer_id = v and a.status in ('queued', 'reviewing')
      and exists (select 1 from public.ad_campaigns c where c.id = a.ad_campaign_id and c.status in ('ended', 'rejected_by_meta'));
   exception when deadlock_detected or lock_not_available then
    raise warning 'autopilot check skipped for one company, next try in an hour';
   end;
  end loop;
  return v_n;
end $$;

create or replace function public.send_autopilot_weekly() returns integer
language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_w jsonb;
  v_changes integer;
  v_n integer := 0;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  for r in select pl.manufacturer_id from public.ad_autopilot_plans pl
    where pl.status in ('on', 'stopped') or exists (select 1 from public.ad_autopilot_actions a where a.manufacturer_id = pl.manufacturer_id and a.created_at > now() - interval '7 days')
  loop
    v_w := public.autopilot_week(r.manufacturer_id, public.today_ist() - 1);
    v_changes := jsonb_array_length(v_w -> 'changes');
    v_n := v_n + public.notify_users(r.manufacturer_id, public.tenant_users(r.manufacturer_id, '{owner}'), 'autopilot_weekly', 'Your ads last week',
      'Spent ₹' || to_char((v_w ->> 'spend_paise')::bigint / 100, 'FM99,99,99,990') || '. New customers: ' || (v_w ->> 'new_customers') || '. '
      || case when v_w ->> 'cost_per_first_order_paise' is null then 'No first orders, so no cost per first order yet. '
              else 'Each first order cost ₹' || to_char((v_w ->> 'cost_per_first_order_paise')::bigint / 100, 'FM99,99,99,990') || '. ' end
      || case when v_changes = 0 then 'Autopilot changed nothing. '
              else 'Autopilot made ' || v_changes || ' change' || case when v_changes = 1 then '' else 's' end || ': '
                || (select string_agg(x, ' ') from (select x from jsonb_array_elements_text(v_w -> 'changes') x limit 5) y) || ' ' end
      || 'Next step: ' || (v_w ->> 'next_step'),
      '/ads#autopilot', 'autopilot_weekly:' || r.manufacturer_id || ':' || public.today_ist(), '{in_app,email}', v_w);
  end loop;
  return v_n;
end $$;

revoke all on function
  public.ad_campaigns_review_time(), public.ad_campaigns_launched(), public.ad_campaigns_stopped(), public.autopilot_lock(uuid), public.ad_campaign_product(public.ad_campaigns), public.autopilot_campaigns(uuid),
  public.autopilot_month(uuid, date), public.autopilot_problem(uuid), public.autopilot_stop(uuid, text), public.ad_budget_changed_on(uuid),
  public.autopilot_cancel_open(uuid), public.ad_mapping_running(public.ad_mappings), public.autopilot_hold(uuid, date), public.ad_campaigns_hold_month(),
  public.ad_ads_reviewed(uuid, jsonb), public.ad_budget_waits(uuid), public.ad_op_done(uuid, text, timestamptz, bigint),
  public.autopilot_creative_fits(public.ad_campaigns, uuid), public.autopilot_load(uuid, date), public.autopilot_leads(uuid, date, date),
  public.autopilot_execute(uuid), public.ad_set_ad_paused(text, boolean), public.autopilot_record(uuid, date, jsonb, jsonb),
  public.autopilot_hold_month(uuid, date), public.autopilot_ad_load(uuid), public.autopilot_ad_made(uuid, text, text),
  public.autopilot_ad_failed(uuid, text), public.autopilot_ads_in_review(uuid), public.autopilot_ad_reviewed(uuid, text, text),
  public.ad_op_ads_synced(jsonb), public.ad_op_load(uuid), public.save_autopilot_plan(jsonb), public.set_autopilot(boolean),
  public.decide_autopilot_action(uuid, text), public.undo_autopilot_action(uuid), public.autopilot_week(uuid, date), public.autopilot_overview(),
  public.sysadmin_set_autopilot_available(boolean), public.sysadmin_autopilot_available(), public.sysadmin_stop_autopilot(uuid, text), public.sysadmin_autopilots(),
  public.ad_creative_totals(uuid), public.ad_creative_results(), public.sysadmin_ad_creative_results(),
  public.enqueue_autopilots(uuid), public.check_autopilots(), public.send_autopilot_weekly()
from public, anon, authenticated;
grant execute on function
  public.save_autopilot_plan(jsonb), public.set_autopilot(boolean), public.decide_autopilot_action(uuid, text), public.undo_autopilot_action(uuid),
  public.autopilot_overview(), public.sysadmin_set_autopilot_available(boolean), public.sysadmin_autopilot_available(), public.sysadmin_stop_autopilot(uuid, text), public.sysadmin_autopilots(),
  public.ad_creative_results(), public.sysadmin_ad_creative_results()
to authenticated, service_role;
grant execute on function
  public.autopilot_load(uuid, date), public.autopilot_record(uuid, date, jsonb, jsonb), public.autopilot_hold_month(uuid, date),
  public.autopilot_ad_load(uuid), public.autopilot_ad_made(uuid, text, text), public.autopilot_ad_failed(uuid, text),
  public.autopilot_ads_in_review(uuid), public.autopilot_ad_reviewed(uuid, text, text), public.ad_op_ads_synced(jsonb), public.ad_op_load(uuid),
  public.ad_ads_reviewed(uuid, jsonb), public.ad_op_done(uuid, text, timestamptz, bigint),
  public.enqueue_autopilots(uuid), public.check_autopilots(), public.send_autopilot_weekly(), public.ad_creative_totals(uuid)
to service_role;

select cron.schedule('wake-ads-autopilot', '30 seconds', $$ select public.wake_worker('ads-autopilot', 'ad_autopilot') $$);
-- The nightly spend sync runs at 21:00 UTC (2:30 am in India) and queues autopilot itself; this catches what it missed.
select cron.schedule('enqueue-autopilots', '30 22 * * *', $$ select public.enqueue_autopilots() $$);
select cron.schedule('check-autopilots', '37 * * * *', $$ select public.check_autopilots() $$);
-- Monday 9:00 am in India.
select cron.schedule('autopilot-weekly', '30 3 * * 1', $$ select public.send_autopilot_weekly() $$);
