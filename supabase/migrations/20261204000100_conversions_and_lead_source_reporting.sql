-- Lead acquisition, part 5: telling Meta which ad leads turned into buyers,
-- and comparing lead sources by what they cost and what they sold.
--
-- Conversions API for business messaging: for a prospect who arrived from a
-- Click to WhatsApp ad (an attribution with a ctwa_clid), three events go to
-- the manufacturer's dataset so Meta optimises toward buyers who order:
--   LeadSubmitted  the buyer's first message from the ad
--   QualifiedLead  the prospect reaches 'qualified'
--   Purchase       each confirmed order, with its value
-- Meta accepts only its standard business messaging event names (a custom
-- "QuotationSent" is rejected) and only events from the last 7 days. Meta does
-- not deduplicate these events, so event_key makes each one unique here.

-- ---------------------------------------------------------------------------
-- 1. Events
-- ---------------------------------------------------------------------------
create table public.meta_conversion_events (
  id uuid primary key default gen_random_uuid(),
  manufacturer_id uuid not null references public.manufacturers(id) on delete cascade,
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  event_name text not null check (event_name in ('LeadSubmitted', 'QualifiedLead', 'Purchase')),
  -- prospect:<id>:<event> once per prospect, order:<id> once per order; also Meta's event_id
  event_key text not null unique,
  ctwa_clid text not null,
  event_time timestamptz not null default now(),
  value_paise bigint check (value_paise is null or value_paise >= 0),
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'skipped', 'expired')),
  attempts integer not null default 0,
  error text,
  response jsonb,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.meta_conversion_events (manufacturer_id, created_at desc);
create index on public.meta_conversion_events (status) where status in ('pending', 'failed');

alter table public.meta_conversion_events enable row level security;
grant select on public.meta_conversion_events to authenticated;
create policy tenant_read on public.meta_conversion_events for select to authenticated
  using (manufacturer_id = public.auth_mid() and public.is_manager());

select pgmq.create('meta_conversions');

-- Records an event for a prospect who came from an ad and queues it. Returns
-- null when the prospect has no click id or the event was already recorded.
create or replace function public.record_conversion_event(
  p_prospect uuid, p_event text, p_order uuid default null, p_value_paise bigint default null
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
    value_paise)
  values (v_mid, p_prospect, p_order, p_event,
    case when p_order is not null then 'order:' || p_order else 'prospect:' || p_prospect || ':' || p_event end,
    v_clid, p_value_paise)
  on conflict (event_key) do nothing
  returning id into v_id;
  if v_id is not null then
    perform public.queue_send('meta_conversions', jsonb_build_object('event_id', v_id));
  end if;
  return v_id;
end
$$;

create or replace function public.conversion_on_ad_lead()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  perform public.record_conversion_event(new.prospect_id, 'LeadSubmitted');
  return null;
end
$$;
create trigger prospect_attributions_conversion after insert on public.prospect_attributions
  for each row when (new.kind = 'ctwa_ad' and new.ctwa_clid is not null)
  execute function public.conversion_on_ad_lead();

create or replace function public.conversion_on_qualified()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  perform public.record_conversion_event(new.id, 'QualifiedLead');
  return null;
end
$$;
create trigger prospects_conversion_qualified after update of stage on public.prospects
  for each row when (new.stage = 'qualified' and old.stage is distinct from 'qualified')
  execute function public.conversion_on_qualified();

create or replace function public.conversion_on_order()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  perform public.record_conversion_event(new.prospect_id, 'Purchase', new.id, new.total_paise);
  return null;
end
$$;
create trigger orders_conversion after insert on public.orders
  for each row when (new.status <> 'cancelled')
  execute function public.conversion_on_order();

-- ---------------------------------------------------------------------------
-- 2. Worker functions (service role only)
-- ---------------------------------------------------------------------------
create or replace function public.conversion_event_load(p_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_e public.meta_conversion_events%rowtype;
  v_a public.meta_assets%rowtype;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  select * into v_e from public.meta_conversion_events where id = p_id;
  if v_e.id is null then
    return jsonb_build_object('send', false, 'reason', 'not_found');
  end if;
  if v_e.status in ('sent', 'skipped', 'expired') then
    return jsonb_build_object('send', false, 'reason', v_e.status);
  end if;
  select * into v_a from public.meta_assets where manufacturer_id = v_e.manufacturer_id;
  return jsonb_build_object(
    'send', true,
    'event', jsonb_build_object('id', v_e.id, 'event_name', v_e.event_name, 'event_key', v_e.event_key,
      'ctwa_clid', v_e.ctwa_clid, 'event_time', v_e.event_time, 'value_paise', v_e.value_paise),
    'dataset_id', v_a.dataset_id, 'waba_id', v_a.waba_id, 'token_ref', v_a.token_ref);
end
$$;

-- p_status: sent | failed (will retry) | skipped (no dataset) | expired (older than 7 days)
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
  if p_status not in ('sent', 'failed', 'skipped', 'expired') then
    perform public.app_error('invalid_status', 'Unknown status', 'status');
  end if;
  update public.meta_conversion_events
  set status = p_status, attempts = attempts + 1, error = left(p_error, 500), response = p_response,
      sent_at = case when p_status = 'sent' then now() else sent_at end
  where id = p_id and status <> 'sent';
end
$$;

-- System console: per manufacturer counts only.
create or replace function public.sysadmin_conversion_stats()
returns table (
  manufacturer_id uuid, manufacturer_name text, dataset_id text, sent_30d bigint, failed bigint, pending bigint,
  skipped_30d bigint, last_sent_at timestamptz, last_error text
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
         (array_agg(e.error order by e.created_at desc) filter (where e.error is not null))[1]
  from public.meta_conversion_events e
  join public.manufacturers m on m.id = e.manufacturer_id
  left join public.meta_assets a on a.manufacturer_id = e.manufacturer_id
  group by m.id, m.name, a.dataset_id
  order by m.name;
end
$$;

select cron.schedule('wake-meta-conversions', '30 seconds', $$ select public.wake_worker('meta-conversions', 'meta_conversions') $$);

-- ---------------------------------------------------------------------------
-- 3. Lead source comparison
-- Leads that arrived in [p_from, p_to] by first source, and what became of
-- them (orders and revenue up to today). Ad cost is the wallet charge (spend,
-- fee and GST) for days in the period. Runs with the caller's rights, so RLS
-- decides: managers see the whole company, reps only their own leads and no
-- cost.
-- ---------------------------------------------------------------------------
create or replace function public.lead_source_performance(p_from date, p_to date)
returns table (
  channel text, leads bigint, conversations bigint, qualified bigint, customers bigint, orders bigint,
  revenue_paise bigint, cost_paise bigint, median_first_response_minutes numeric
)
language sql stable security invoker
set search_path = public
as $$
  with p as (
    select pr.id, pr.created_at, pr.stage,
           coalesce(pr.first_source, case s.adapter when 'csv_upload' then 'csv_upload' else 'discovery' end) as channel
    from public.prospects pr
    left join public.sources s on s.id = pr.source_id
    where pr.manufacturer_id = public.auth_mid()
      and pr.review_status in ('approved', 'pending')
      and pr.created_at >= p_from::timestamptz
      and pr.created_at < (p_to + 1)::timestamptz
  ),
  per as (
    select p.channel, p.id, p.stage,
           exists (select 1 from public.conversations c where c.prospect_id = p.id and c.last_inbound_at is not null) as talked,
           o.n as orders, o.revenue,
           -- Time to the first human or AI response to a buyer who came to us.
           case when p.channel not in ('discovery', 'csv_upload') then
             extract(epoch from (least(
               (select min(m.created_at) from public.messages m join public.conversations c on c.id = m.conversation_id
                where c.prospect_id = p.id and m.direction = 'outbound' and m.created_at >= p.created_at),
               (select min(e.created_at) from public.prospect_events e
                where e.prospect_id = p.id and e.kind = 'call_log' and e.created_at >= p.created_at),
               -- a call task marked done by hand (called from another phone)
               (select min(t.closed_at) from public.rep_tasks t
                where t.prospect_id = p.id and t.closed_reason in ('call_logged', 'manual'))
             ) - p.created_at)) / 60.0
           end as first_response_min
    from p
    left join lateral (
      select count(*) as n, coalesce(sum(total_paise), 0) as revenue
      from public.orders where prospect_id = p.id and status <> 'cancelled'
    ) o on true
  ),
  cost as (
    select coalesce(sum(-l.amount_paise + l.arrears_delta_paise), 0)::bigint as paise
    from public.ad_wallet_ledger l
    where l.manufacturer_id = public.auth_mid() and l.kind in ('spend', 'fee', 'fee_gst')
      and l.day between p_from and p_to
  )
  select per.channel,
         count(*),
         count(*) filter (where per.talked),
         count(*) filter (where per.stage in ('qualified', 'negotiating', 'quoted', 'first_order', 'repeat_order')),
         count(*) filter (where per.orders > 0),
         coalesce(sum(per.orders), 0)::bigint,
         coalesce(sum(per.revenue), 0)::bigint,
         case when per.channel = 'ctwa_ad' and public.is_manager() then (select paise from cost) end,
         round(percentile_cont(0.5) within group (order by per.first_response_min)::numeric, 1)
  from per
  group by per.channel
  union all
  -- Ad spend in a period with no ad leads still shows up.
  select 'ctwa_ad', 0, 0, 0, 0, 0, 0, (select paise from cost), null
  where public.is_manager() and (select paise from cost) > 0 and not exists (select 1 from p where p.channel = 'ctwa_ad')
$$;

-- ---------------------------------------------------------------------------
-- 4. Privileges
-- ---------------------------------------------------------------------------
revoke execute on function
  public.record_conversion_event(uuid, text, uuid, bigint),
  public.conversion_on_ad_lead(),
  public.conversion_on_qualified(),
  public.conversion_on_order(),
  public.conversion_event_load(uuid),
  public.conversion_event_result(uuid, text, text, jsonb),
  public.sysadmin_conversion_stats(),
  public.lead_source_performance(date, date)
from public, anon, authenticated;

grant execute on function
  public.conversion_event_load(uuid),
  public.conversion_event_result(uuid, text, text, jsonb)
to service_role;

grant execute on function
  public.sysadmin_conversion_stats(),
  public.lead_source_performance(date, date)
to authenticated, service_role;
