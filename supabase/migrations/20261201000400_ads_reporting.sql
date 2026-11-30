-- Lead acquisition, part 4: reporting for the manufacturer's Ads page.
--
-- One row per ad campaign of the caller's tenant with spend and results.
-- Managers already read ad_campaigns and ad_spend_daily directly; results
-- (leads, qualified, orders) join prospects and orders, so the counts are
-- computed here in one place, the same way sysadmin_ads_overview does.

create or replace function public.ads_overview()
returns table (
  ad_campaign_id uuid, campaign_id uuid, name text, city text, radius_km integer, language text, status text,
  daily_budget_paise bigint, starts_on date, ends_on date, created_at timestamptz,
  rejection_reason text, meta_review_status text,
  template_name text, headline text, body text, prefilled_text text,
  spend_today_paise bigint, spend_7d_paise bigint, spend_30d_paise bigint, spend_total_paise bigint,
  conversations bigint, leads bigint, qualified bigint, quoted bigint, orders bigint, revenue_paise bigint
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
        and o.prospect_id in (select l.prospect_id from leads l where l.campaign_id = c.campaign_id)), 0)::bigint
  from public.ad_campaigns c
  join public.ad_templates t on t.id = c.template_id
  where c.manufacturer_id = v_mid
  order by c.status = 'pending_approval' desc, c.status in ('ended', 'rejected') , c.created_at desc;
end
$$;

-- Spend by day for the tenant's Ads page chart (last 30 days, all campaigns).
create or replace function public.ads_spend_by_day(p_days integer default 30)
returns table (day date, spend_paise bigint, conversations bigint)
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_mid uuid := public.auth_mid();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_days integer := least(greatest(coalesce(p_days, 30), 1), 180);
begin
  if v_mid is null or not public.is_manager() then
    perform public.app_error('forbidden', 'Owners and sales heads only', null);
  end if;
  return query
  select d::date,
         coalesce(sum(s.spend_paise), 0)::bigint,
         coalesce(sum(s.conversations_started), 0)::bigint
  from generate_series(v_today - (v_days - 1), v_today, interval '1 day') d
  left join public.ad_spend_daily s on s.manufacturer_id = v_mid and s.day = d::date
  group by d
  order by d;
end
$$;

-- Pause or resume one campaign. pause_all_ads is the kill switch; this is the
-- everyday control, and the only way back from a manual pause. Resuming runs
-- the same budget guard as approval. Campaigns paused for a low balance resume
-- on their own after a top-up.
create or replace function public.set_ad_campaign_paused(p_id uuid, p_paused boolean)
returns text
language plpgsql security definer
set search_path = public
as $$
declare
  v_c public.ad_campaigns%rowtype;
  v_status text;
begin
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
    if v_c.ends_on is not null and v_c.ends_on < (now() at time zone 'Asia/Kolkata')::date then
      perform public.app_error('campaign_ended', 'This campaign has passed its end date', 'id');
    end if;
    perform public.ad_budget_guard(v_c.manufacturer_id, v_c.daily_budget_paise);
    v_status := case when v_c.meta_campaign_id is null then 'approved' else 'active' end;
  end if;
  update public.ad_campaigns set status = v_status, meta_sync_pending = true, updated_at = now() where id = p_id;
  perform public.write_audit(v_c.manufacturer_id, case when p_paused then 'pause_ad_campaign' else 'resume_ad_campaign' end,
    'ad_campaign', p_id, jsonb_build_object('from', v_c.status, 'to', v_status));
  return v_status;
end
$$;

-- Ledger order: rows written in one transaction (a top-up and the arrears it
-- pays, or several days of spend) share created_at. seq keeps write order.
alter table public.ad_wallet_ledger add column seq bigint generated always as identity;
create index on public.ad_wallet_ledger (manufacturer_id, seq desc);

create or replace function public.sysadmin_wallet_ledger(p_manufacturer uuid, p_limit integer default 200)
returns setof public.ad_wallet_ledger
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  return query select * from public.ad_wallet_ledger where manufacturer_id = p_manufacturer
  order by seq desc limit least(coalesce(p_limit, 200), 1000);
end
$$;

revoke execute on function public.ads_overview(), public.ads_spend_by_day(integer), public.set_ad_campaign_paused(uuid, boolean)
  from public, anon;
grant execute on function public.ads_overview(), public.ads_spend_by_day(integer), public.set_ad_campaign_paused(uuid, boolean)
  to authenticated, service_role;
