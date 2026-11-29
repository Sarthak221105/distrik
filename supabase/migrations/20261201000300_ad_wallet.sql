-- Lead acquisition, part 3: the prepaid ad wallet.
--
-- A closed-system prepaid balance: it can only be spent on Distrik's ad
-- service for that manufacturer. Top ups are advances against services and
-- each gets a receipt number. Refunds go back only to the account the top up
-- came from. There is no transfer between manufacturers and no cash out.
--
-- Money is integer paise. The balance never goes below zero: spend that
-- arrives after the balance ran out is recorded as arrears, campaigns pause,
-- and the next top up pays the arrears first. Ledger rows never change.
--
-- For each ledger row the charge is  -amount_paise + arrears_delta_paise :
-- what the row cost the manufacturer, whether it came from the balance or
-- was added to arrears.

create table public.ad_wallets (
  manufacturer_id uuid primary key references public.manufacturers(id) on delete cascade,
  balance_paise bigint not null default 0 check (balance_paise >= 0),
  arrears_paise bigint not null default 0 check (arrears_paise >= 0),
  low_balance_threshold_paise bigint not null default 100000 check (low_balance_threshold_paise >= 0),
  fee_bps integer not null default 1200 check (fee_bps between 0 and 5000),
  gst_on_fee_bps integer not null default 1800 check (gst_on_fee_bps between 0 and 2800),
  status text not null default 'active' check (status in ('active', 'frozen')),
  updated_at timestamptz not null default now()
);

create sequence public.ad_wallet_receipt_seq;

create table public.ad_wallet_ledger (
  id uuid primary key default gen_random_uuid(),
  manufacturer_id uuid not null references public.manufacturers(id) on delete cascade,
  kind text not null check (kind in ('top_up', 'spend', 'fee', 'fee_gst', 'adjustment', 'refund', 'arrears_settled')),
  amount_paise bigint not null,
  arrears_delta_paise bigint not null default 0,
  balance_after bigint not null check (balance_after >= 0),
  arrears_after bigint not null check (arrears_after >= 0),
  ad_campaign_id uuid references public.ad_campaigns(id) on delete restrict,
  day date,
  revision integer,
  reference text,
  receipt_no text unique,
  source_account_ref text,
  refund_of uuid references public.ad_wallet_ledger(id),
  reason text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (manufacturer_id, kind, ad_campaign_id, day, revision),
  check (kind not in ('spend', 'fee', 'fee_gst') or (ad_campaign_id is not null and day is not null and revision is not null)),
  check (kind <> 'top_up' or (amount_paise > 0 and reference is not null and source_account_ref is not null)),
  check (kind <> 'refund' or (amount_paise < 0 and refund_of is not null)),
  check (kind <> 'adjustment' or coalesce(length(btrim(reason)), 0) >= 5)
);
create index on public.ad_wallet_ledger (manufacturer_id, created_at desc);
create index on public.ad_wallet_ledger (ad_campaign_id, day) where ad_campaign_id is not null;

create or replace function public.ad_wallet_ledger_immutable()
returns trigger
language plpgsql
as $$
begin
  raise exception using errcode = 'P0001', message = 'ledger_immutable',
    detail = 'Ledger rows cannot be changed or deleted; add a new row instead';
end
$$;
create trigger ad_wallet_ledger_immutable before update or delete on public.ad_wallet_ledger
  for each row execute function public.ad_wallet_ledger_immutable();

alter table public.ad_wallets enable row level security;
alter table public.ad_wallet_ledger enable row level security;

-- Owners and approvers read their own wallet. No system admin policy: the
-- console uses sysadmin_wallets and sysadmin_wallet_ledger.
create policy tenant_read on public.ad_wallets for select to authenticated
  using (manufacturer_id = public.auth_mid() and public.is_manager());
create policy tenant_read on public.ad_wallet_ledger for select to authenticated
  using (manufacturer_id = public.auth_mid() and public.is_manager());
revoke insert, update, delete, truncate on public.ad_wallets, public.ad_wallet_ledger from anon, authenticated;
grant select on public.ad_wallets, public.ad_wallet_ledger to authenticated;

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------
create or replace function public.wallet_lock(p_manufacturer uuid)
returns public.ad_wallets
language plpgsql security definer
set search_path = public
as $$
declare
  v_w public.ad_wallets%rowtype;
begin
  insert into public.ad_wallets (manufacturer_id) values (p_manufacturer) on conflict do nothing;
  select * into v_w from public.ad_wallets where manufacturer_id = p_manufacturer for update;
  return v_w;
end
$$;

-- Applies one charge (positive) or credit (negative) to the wallet and writes
-- the ledger row. Charges come from the balance first, then arrears; credits
-- clear arrears first, then add to the balance.
create or replace function public.wallet_apply_charge(
  p_manufacturer uuid, p_kind text, p_charge bigint, p_ad_campaign uuid, p_day date, p_revision integer,
  p_reason text default null
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_w public.ad_wallets%rowtype;
  v_from_balance bigint;
  v_to_arrears bigint;
begin
  if p_charge = 0 then
    return;
  end if;
  select * into v_w from public.ad_wallets where manufacturer_id = p_manufacturer for update;
  if p_charge > 0 then
    v_from_balance := least(v_w.balance_paise, p_charge);
    v_to_arrears := p_charge - v_from_balance;
  else
    v_to_arrears := -least(v_w.arrears_paise, -p_charge);
    v_from_balance := p_charge - v_to_arrears;
  end if;
  update public.ad_wallets
  set balance_paise = balance_paise - v_from_balance, arrears_paise = arrears_paise + v_to_arrears, updated_at = now()
  where manufacturer_id = p_manufacturer
  returning * into v_w;
  insert into public.ad_wallet_ledger (manufacturer_id, kind, amount_paise, arrears_delta_paise, balance_after,
    arrears_after, ad_campaign_id, day, revision, reason, created_by)
  values (p_manufacturer, p_kind, -v_from_balance, v_to_arrears, v_w.balance_paise, v_w.arrears_paise,
    p_ad_campaign, p_day, p_revision, p_reason, auth.uid());
end
$$;

-- Money added to the wallet pays arrears first.
create or replace function public.wallet_settle_arrears(p_manufacturer uuid)
returns bigint
language plpgsql security definer
set search_path = public
as $$
declare
  v_w public.ad_wallets%rowtype;
  v_settle bigint;
begin
  select * into v_w from public.ad_wallets where manufacturer_id = p_manufacturer for update;
  v_settle := least(v_w.balance_paise, v_w.arrears_paise);
  if v_settle > 0 then
    update public.ad_wallets
    set balance_paise = balance_paise - v_settle, arrears_paise = arrears_paise - v_settle, updated_at = now()
    where manufacturer_id = p_manufacturer
    returning * into v_w;
    insert into public.ad_wallet_ledger (manufacturer_id, kind, amount_paise, arrears_delta_paise, balance_after,
      arrears_after, reason, created_by)
    values (p_manufacturer, 'arrears_settled', -v_settle, -v_settle, v_w.balance_paise, v_w.arrears_paise,
      'Arrears paid from the new balance', auth.uid());
  end if;
  return v_settle;
end
$$;

-- Pauses campaigns when the balance is at or below the threshold (or there
-- are arrears) and resumes campaigns paused for that reason once it is not.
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
  update public.ad_campaigns set status = 'active', meta_sync_pending = true, updated_at = now()
  where manufacturer_id = p_manufacturer and status = 'paused_low_balance'
    and (ends_on is null or ends_on >= (now() at time zone 'Asia/Kolkata')::date);
  return 'ok';
end
$$;

-- ---------------------------------------------------------------------------
-- Budget guard: Meta may spend up to 75% above a daily budget on one day, so
-- the balance above the threshold must cover 1.75 times the daily budgets of
-- every running campaign plus the new or extra budget.
-- ---------------------------------------------------------------------------
create or replace function public.ad_budget_guard(p_manufacturer uuid, p_extra_daily_paise bigint)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_w public.ad_wallets%rowtype;
  v_budgets bigint;
  v_needed bigint;
  v_available bigint;
begin
  insert into public.ad_wallets (manufacturer_id) values (p_manufacturer) on conflict do nothing;
  select * into v_w from public.ad_wallets where manufacturer_id = p_manufacturer;
  if v_w.arrears_paise > 0 then
    perform public.app_error('arrears_due', 'Clear the ad wallet arrears of ₹' ||
      to_char(v_w.arrears_paise / 100.0, 'FM99,99,99,990.00') || ' first', 'wallet');
  end if;
  select coalesce(sum(daily_budget_paise), 0) into v_budgets from public.ad_campaigns
  where manufacturer_id = p_manufacturer and status in ('approved', 'active');
  v_needed := ceil((v_budgets + greatest(p_extra_daily_paise, 0)) * 1.75)::bigint;
  v_available := v_w.balance_paise - v_w.low_balance_threshold_paise;
  if v_available < v_needed then
    perform public.app_error('insufficient_balance', 'Top up ₹' ||
      to_char(ceil((v_needed - v_available) / 100.0), 'FM99,99,99,990') || ' first: the wallet must cover a full day of ads',
      'wallet');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Spend: recorded per campaign and day; the wallet is charged the difference
-- from what was charged before, so revisions up or down always leave the
-- total charged equal to Meta's latest figure.
-- ---------------------------------------------------------------------------
create or replace function public.wallet_debit_spend(p_ad_campaign uuid, p_day date)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_s public.ad_spend_daily%rowtype;
  v_w public.ad_wallets%rowtype;
  v_delta bigint;
  v_revision integer;
  v_fee_target bigint;
  v_gst_target bigint;
  v_fee_charged bigint;
  v_gst_charged bigint;
  v_state text;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Only the spend sync can charge the wallet', null);
  end if;
  select * into v_s from public.ad_spend_daily where ad_campaign_id = p_ad_campaign and day = p_day for update;
  if not found then
    perform public.app_error('not_found', 'No spend recorded for this campaign and day', null);
  end if;
  v_delta := v_s.spend_paise - v_s.debited_paise;
  if v_delta = 0 then
    return jsonb_build_object('charged', 0);
  end if;

  v_w := public.wallet_lock(v_s.manufacturer_id);
  select coalesce(max(revision), 0) + 1 into v_revision from public.ad_wallet_ledger
  where ad_campaign_id = p_ad_campaign and day = p_day and kind = 'spend';

  -- Fee and GST targets follow the latest spend; charge what is not charged yet.
  v_fee_target := round(v_s.spend_paise * v_w.fee_bps / 10000.0)::bigint;
  v_gst_target := round(v_fee_target * v_w.gst_on_fee_bps / 10000.0)::bigint;
  select coalesce(sum(-amount_paise + arrears_delta_paise) filter (where kind = 'fee'), 0),
         coalesce(sum(-amount_paise + arrears_delta_paise) filter (where kind = 'fee_gst'), 0)
  into v_fee_charged, v_gst_charged
  from public.ad_wallet_ledger where ad_campaign_id = p_ad_campaign and day = p_day;

  perform public.wallet_apply_charge(v_s.manufacturer_id, 'spend', v_delta, p_ad_campaign, p_day, v_revision,
    'Meta ad spend');
  perform public.wallet_apply_charge(v_s.manufacturer_id, 'fee', v_fee_target - v_fee_charged, p_ad_campaign, p_day,
    v_revision, 'Management fee');
  perform public.wallet_apply_charge(v_s.manufacturer_id, 'fee_gst', v_gst_target - v_gst_charged, p_ad_campaign, p_day,
    v_revision, 'GST on management fee');

  update public.ad_spend_daily set debited_paise = spend_paise where id = v_s.id;
  v_state := public.wallet_enforce_threshold(v_s.manufacturer_id);
  return jsonb_build_object('charged', v_delta + (v_fee_target - v_fee_charged) + (v_gst_target - v_gst_charged),
    'revision', v_revision, 'state', v_state);
end
$$;

-- Called by meta-insights-sync for each campaign and day it pulls.
create or replace function public.record_ad_spend(
  p_ad_campaign uuid, p_day date, p_spend_paise bigint, p_impressions bigint default 0, p_clicks bigint default 0,
  p_conversations integer default 0, p_per_ad jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_mid uuid;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Only the spend sync can record spend', null);
  end if;
  if p_spend_paise is null or p_spend_paise < 0 then
    perform public.app_error('invalid_input', 'Spend must be zero or more', 'spend_paise');
  end if;
  select manufacturer_id into v_mid from public.ad_campaigns where id = p_ad_campaign;
  if v_mid is null then
    perform public.app_error('not_found', 'Ad campaign not found', 'ad_campaign_id');
  end if;
  insert into public.ad_spend_daily (manufacturer_id, ad_campaign_id, day, spend_paise, impressions, clicks,
    conversations_started, per_ad, synced_at)
  values (v_mid, p_ad_campaign, p_day, p_spend_paise, coalesce(p_impressions, 0), coalesce(p_clicks, 0),
    coalesce(p_conversations, 0), coalesce(p_per_ad, '{}'::jsonb), now())
  on conflict (ad_campaign_id, day) do update
    set spend_paise = excluded.spend_paise, impressions = excluded.impressions, clicks = excluded.clicks,
        conversations_started = excluded.conversations_started, per_ad = excluded.per_ad, synced_at = now();
  return public.wallet_debit_spend(p_ad_campaign, p_day);
end
$$;

-- ---------------------------------------------------------------------------
-- System admin: top ups, adjustments, refunds
-- ---------------------------------------------------------------------------
create or replace function public.wallet_top_up(
  p_manufacturer uuid, p_amount_paise bigint, p_reference text, p_source_account_ref text, p_note text default null
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_w public.ad_wallets%rowtype;
  v_receipt text;
  v_id uuid;
  v_settled bigint;
  v_state text;
begin
  perform public.require_system_admin();
  if not exists (select 1 from public.manufacturers where id = p_manufacturer) then
    perform public.app_error('not_found', 'Tenant not found', null);
  end if;
  if p_amount_paise is null or p_amount_paise < 100 then
    perform public.app_error('invalid_amount', 'Enter an amount of at least ₹1', 'amount_paise');
  end if;
  if coalesce(btrim(p_reference), '') = '' then
    perform public.app_error('reference_required', 'Enter the payment reference (UTR)', 'reference');
  end if;
  if coalesce(btrim(p_source_account_ref), '') = '' then
    perform public.app_error('source_required', 'Enter the account the money came from', 'source_account_ref');
  end if;
  if exists (select 1 from public.ad_wallet_ledger where manufacturer_id = p_manufacturer and kind = 'top_up'
             and reference = btrim(p_reference)) then
    perform public.app_error('duplicate_reference', 'This payment reference is already recorded', 'reference');
  end if;

  v_w := public.wallet_lock(p_manufacturer);
  if v_w.status = 'frozen' then
    perform public.app_error('wallet_frozen', 'This wallet is frozen', null);
  end if;
  v_receipt := 'DAW-' || to_char(now() at time zone 'Asia/Kolkata', 'YYYY') || '-' ||
               lpad(nextval('public.ad_wallet_receipt_seq')::text, 6, '0');
  update public.ad_wallets set balance_paise = balance_paise + p_amount_paise, updated_at = now()
  where manufacturer_id = p_manufacturer
  returning * into v_w;
  insert into public.ad_wallet_ledger (manufacturer_id, kind, amount_paise, balance_after, arrears_after, reference,
    receipt_no, source_account_ref, reason, created_by)
  values (p_manufacturer, 'top_up', p_amount_paise, v_w.balance_paise, v_w.arrears_paise, btrim(p_reference), v_receipt,
    btrim(p_source_account_ref), coalesce(nullif(btrim(p_note), ''), 'Advance against ad services'), auth.uid())
  returning id into v_id;

  v_settled := public.wallet_settle_arrears(p_manufacturer);
  v_state := public.wallet_enforce_threshold(p_manufacturer);
  perform public.write_audit(p_manufacturer, 'wallet_top_up', 'ad_wallet', p_manufacturer,
    jsonb_build_object('amount_paise', p_amount_paise, 'reference', btrim(p_reference), 'receipt_no', v_receipt));
  perform public.notify_users(p_manufacturer, public.permitted_users(p_manufacturer, 'approve_ads'), 'wallet_top_up',
    'Ad wallet topped up', '₹' || to_char(p_amount_paise / 100.0, 'FM99,99,99,990.00') || ' received. Receipt ' || v_receipt,
    '/settings?tab=wallet', 'wallet_top_up:' || v_id, '{in_app,email}');
  return jsonb_build_object('ledger_id', v_id, 'receipt_no', v_receipt, 'arrears_settled_paise', v_settled,
    'state', v_state);
end
$$;

create or replace function public.wallet_adjust(p_manufacturer uuid, p_amount_paise bigint, p_reason text)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_w public.ad_wallets%rowtype;
begin
  perform public.require_system_admin();
  if p_amount_paise is null or p_amount_paise = 0 then
    perform public.app_error('invalid_amount', 'Enter a non-zero amount', 'amount_paise');
  end if;
  if coalesce(length(btrim(p_reason)), 0) < 5 then
    perform public.app_error('reason_required', 'Explain the adjustment', 'reason');
  end if;
  v_w := public.wallet_lock(p_manufacturer);
  if p_amount_paise < 0 and v_w.balance_paise + p_amount_paise < 0 then
    perform public.app_error('insufficient_balance', 'The adjustment is larger than the balance', 'amount_paise');
  end if;
  update public.ad_wallets set balance_paise = balance_paise + p_amount_paise, updated_at = now()
  where manufacturer_id = p_manufacturer
  returning * into v_w;
  insert into public.ad_wallet_ledger (manufacturer_id, kind, amount_paise, balance_after, arrears_after, reason, created_by)
  values (p_manufacturer, 'adjustment', p_amount_paise, v_w.balance_paise, v_w.arrears_paise, btrim(p_reason), auth.uid());
  if p_amount_paise > 0 then
    perform public.wallet_settle_arrears(p_manufacturer);
  end if;
  perform public.wallet_enforce_threshold(p_manufacturer);
  perform public.write_audit(p_manufacturer, 'wallet_adjust', 'ad_wallet', p_manufacturer,
    jsonb_build_object('amount_paise', p_amount_paise, 'reason', btrim(p_reason)));
  return jsonb_build_object('balance_paise', (select balance_paise from public.ad_wallets where manufacturer_id = p_manufacturer));
end
$$;

-- Refunds go back only to the account the top up came from, and never more
-- than that top up less what was already refunded against it.
create or replace function public.wallet_refund(
  p_manufacturer uuid, p_top_up uuid, p_amount_paise bigint, p_reason text
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_w public.ad_wallets%rowtype;
  v_top public.ad_wallet_ledger%rowtype;
  v_refunded bigint;
  v_id uuid;
begin
  perform public.require_system_admin();
  if p_amount_paise is null or p_amount_paise <= 0 then
    perform public.app_error('invalid_amount', 'Enter the amount to refund', 'amount_paise');
  end if;
  if coalesce(length(btrim(p_reason)), 0) < 5 then
    perform public.app_error('reason_required', 'Explain the refund', 'reason');
  end if;
  select * into v_top from public.ad_wallet_ledger where id = p_top_up;
  if not found or v_top.kind <> 'top_up' or v_top.manufacturer_id <> p_manufacturer then
    perform public.app_error('not_found', 'Pick a top up of this wallet to refund', 'top_up_id');
  end if;
  v_w := public.wallet_lock(p_manufacturer);
  select coalesce(sum(-amount_paise), 0) into v_refunded from public.ad_wallet_ledger
  where refund_of = p_top_up and kind = 'refund';
  if p_amount_paise > v_top.amount_paise - v_refunded then
    perform public.app_error('refund_too_large', 'More than this top up has left to refund', 'amount_paise');
  end if;
  if p_amount_paise > v_w.balance_paise then
    perform public.app_error('insufficient_balance', 'More than the wallet balance', 'amount_paise');
  end if;
  update public.ad_wallets set balance_paise = balance_paise - p_amount_paise, updated_at = now()
  where manufacturer_id = p_manufacturer
  returning * into v_w;
  insert into public.ad_wallet_ledger (manufacturer_id, kind, amount_paise, balance_after, arrears_after, refund_of,
    source_account_ref, reason, created_by)
  values (p_manufacturer, 'refund', -p_amount_paise, v_w.balance_paise, v_w.arrears_paise, p_top_up,
    v_top.source_account_ref, btrim(p_reason), auth.uid())
  returning id into v_id;
  perform public.wallet_enforce_threshold(p_manufacturer);
  perform public.write_audit(p_manufacturer, 'wallet_refund', 'ad_wallet', p_manufacturer,
    jsonb_build_object('amount_paise', p_amount_paise, 'refund_of', p_top_up, 'to', v_top.source_account_ref));
  return jsonb_build_object('ledger_id', v_id, 'refunded_to', v_top.source_account_ref);
end
$$;

create or replace function public.sysadmin_set_wallet_terms(
  p_manufacturer uuid, p_threshold_paise bigint default null, p_fee_bps integer default null,
  p_gst_on_fee_bps integer default null, p_status text default null
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_w public.ad_wallets%rowtype;
begin
  perform public.require_system_admin();
  v_w := public.wallet_lock(p_manufacturer);
  update public.ad_wallets set
    low_balance_threshold_paise = coalesce(p_threshold_paise, low_balance_threshold_paise),
    fee_bps = coalesce(p_fee_bps, fee_bps),
    gst_on_fee_bps = coalesce(p_gst_on_fee_bps, gst_on_fee_bps),
    status = coalesce(p_status, status),
    updated_at = now()
  where manufacturer_id = p_manufacturer
  returning * into v_w;
  perform public.write_audit(p_manufacturer, 'set_wallet_terms', 'ad_wallet', p_manufacturer,
    jsonb_build_object('threshold', p_threshold_paise, 'fee_bps', p_fee_bps, 'gst_on_fee_bps', p_gst_on_fee_bps,
      'status', p_status));
  return to_jsonb(v_w);
end
$$;

-- ---------------------------------------------------------------------------
-- Reading
-- ---------------------------------------------------------------------------
-- Days the balance above the threshold covers at the current daily budgets;
-- a campaign with no end date counts 7 days ahead.
create or replace function public.wallet_projection(p_manufacturer uuid default null)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_mid uuid := coalesce(p_manufacturer, public.auth_mid());
  v_w public.ad_wallets%rowtype;
  v_daily bigint;
  v_next7 bigint;
  v_avg7 bigint;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not (public.is_system_admin() or public.is_trusted() or (v_mid = public.auth_mid() and public.is_manager())) then
    perform public.app_error('forbidden', 'You cannot see this wallet', null);
  end if;
  select * into v_w from public.ad_wallets where manufacturer_id = v_mid;
  select coalesce(sum(daily_budget_paise), 0),
         coalesce(sum(daily_budget_paise * greatest(0, least(7,
           coalesce(ends_on, v_today + 6) - greatest(starts_on, v_today) + 1))), 0)
  into v_daily, v_next7
  from public.ad_campaigns where manufacturer_id = v_mid and status in ('approved', 'active');
  select coalesce(sum(spend_paise) / 7, 0) into v_avg7 from public.ad_spend_daily
  where manufacturer_id = v_mid and day > v_today - 7;
  return jsonb_build_object(
    'balance_paise', coalesce(v_w.balance_paise, 0),
    'arrears_paise', coalesce(v_w.arrears_paise, 0),
    'threshold_paise', coalesce(v_w.low_balance_threshold_paise, 100000),
    'fee_bps', coalesce(v_w.fee_bps, 1200),
    'gst_on_fee_bps', coalesce(v_w.gst_on_fee_bps, 1800),
    'daily_budget_paise', v_daily,
    'avg_spend_7d_paise', v_avg7,
    'needed_next_7d_paise', v_next7,
    'days_covered', case when v_daily = 0 then null
      else greatest(0, floor((coalesce(v_w.balance_paise, 0) - coalesce(v_w.low_balance_threshold_paise, 100000))::numeric
                             / v_daily))::integer end);
end
$$;

create or replace function public.sysadmin_wallets()
returns table (
  manufacturer_id uuid, manufacturer_name text, balance_paise bigint, arrears_paise bigint,
  low_balance_threshold_paise bigint, fee_bps integer, gst_on_fee_bps integer, status text,
  daily_budget_paise bigint, spend_30d_paise bigint, last_top_up_at timestamptz, is_low boolean
)
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  return query
  select m.id, m.name, coalesce(w.balance_paise, 0), coalesce(w.arrears_paise, 0),
         coalesce(w.low_balance_threshold_paise, 100000), coalesce(w.fee_bps, 1200), coalesce(w.gst_on_fee_bps, 1800),
         coalesce(w.status, 'active'),
         coalesce((select sum(c.daily_budget_paise) from public.ad_campaigns c
                   where c.manufacturer_id = m.id and c.status in ('approved', 'active')), 0)::bigint,
         coalesce((select sum(s.spend_paise) from public.ad_spend_daily s
                   where s.manufacturer_id = m.id and s.day > (now() at time zone 'Asia/Kolkata')::date - 30), 0)::bigint,
         (select max(l.created_at) from public.ad_wallet_ledger l where l.manufacturer_id = m.id and l.kind = 'top_up'),
         coalesce(w.balance_paise <= w.low_balance_threshold_paise or w.arrears_paise > 0, false)
  from public.manufacturers m
  left join public.ad_wallets w on w.manufacturer_id = m.id
  where w.manufacturer_id is not null or exists (select 1 from public.ad_campaigns c where c.manufacturer_id = m.id)
  order by m.name;
end
$$;

create or replace function public.sysadmin_wallet_ledger(p_manufacturer uuid, p_limit integer default 200)
returns setof public.ad_wallet_ledger
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  return query select * from public.ad_wallet_ledger where manufacturer_id = p_manufacturer
  order by created_at desc, id limit least(coalesce(p_limit, 200), 1000);
end
$$;

-- Manufacturer asks to add money; the system admin records it once paid.
create or replace function public.request_wallet_top_up(p_amount_paise bigint, p_note text default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_mid uuid := public.auth_mid();
begin
  if not public.has_permission('approve_ads') then
    perform public.app_error('forbidden', 'You do not have permission to manage the ad wallet', null);
  end if;
  if p_amount_paise is null or p_amount_paise < 100000 then
    perform public.app_error('invalid_amount', 'Top ups start at ₹1,000', 'amount_paise');
  end if;
  perform public.write_audit(v_mid, 'request_wallet_top_up', 'ad_wallet', v_mid,
    jsonb_build_object('amount_paise', p_amount_paise, 'note', p_note));
  perform public.notify_users(null, public.sysadmin_users(), 'wallet_top_up_requested',
    (select name from public.manufacturers where id = v_mid) || ' will top up the ad wallet',
    '₹' || to_char(p_amount_paise / 100.0, 'FM99,99,99,990') || coalesce(' · ' || nullif(btrim(p_note), ''), ''),
    '/system/wallets', 'wallet_request:' || v_mid || ':' || extract(epoch from now())::bigint, '{in_app,email}');
  return jsonb_build_object('ok', true);
end
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
revoke execute on function
  public.ad_wallet_ledger_immutable(),
  public.wallet_lock(uuid),
  public.wallet_apply_charge(uuid, text, bigint, uuid, date, integer, text),
  public.wallet_settle_arrears(uuid),
  public.wallet_enforce_threshold(uuid),
  public.ad_budget_guard(uuid, bigint),
  public.wallet_debit_spend(uuid, date),
  public.record_ad_spend(uuid, date, bigint, bigint, bigint, integer, jsonb),
  public.wallet_top_up(uuid, bigint, text, text, text),
  public.wallet_adjust(uuid, bigint, text),
  public.wallet_refund(uuid, uuid, bigint, text),
  public.sysadmin_set_wallet_terms(uuid, bigint, integer, integer, text),
  public.wallet_projection(uuid),
  public.sysadmin_wallets(),
  public.sysadmin_wallet_ledger(uuid, integer),
  public.request_wallet_top_up(bigint, text)
from public, anon, authenticated;

grant execute on function
  public.wallet_lock(uuid),
  public.wallet_apply_charge(uuid, text, bigint, uuid, date, integer, text),
  public.wallet_settle_arrears(uuid),
  public.wallet_enforce_threshold(uuid),
  public.ad_budget_guard(uuid, bigint),
  public.wallet_debit_spend(uuid, date),
  public.record_ad_spend(uuid, date, bigint, bigint, bigint, integer, jsonb)
to service_role;

grant execute on function
  public.wallet_top_up(uuid, bigint, text, text, text),
  public.wallet_adjust(uuid, bigint, text),
  public.wallet_refund(uuid, uuid, bigint, text),
  public.sysadmin_set_wallet_terms(uuid, bigint, integer, integer, text),
  public.wallet_projection(uuid),
  public.sysadmin_wallets(),
  public.sysadmin_wallet_ledger(uuid, integer),
  public.request_wallet_top_up(bigint, text)
to authenticated, service_role;
