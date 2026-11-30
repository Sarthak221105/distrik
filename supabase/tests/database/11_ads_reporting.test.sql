begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

create or replace function pg_temp.as_user(p_user uuid, p_role text, p_mid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated',
    'app_role', p_role, 'manufacturer_id', p_mid)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create or replace function pg_temp.as_service() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
create or replace function pg_temp.as_owner() returns void language sql as $$
  select pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'owner', '11111111-1111-4111-8111-111111111111')
$$;

select plan(17);
select pg_temp.as_service();

create temp table k (key text primary key, v uuid);
grant select, insert on k to authenticated;
insert into k values ('template', sysadmin_upsert_ad_template(null, jsonb_build_object(
  'name', 'Kirana rates', 'headline', 'Distributor rates', 'body', 'Margins that work',
  'prefilled_text', 'Hi, please send me rates and offers', 'consent_phrase', 'send me rates and offers', 'status', 'active')));
select sysadmin_set_meta_assets('11111111-1111-4111-8111-111111111111', '{"page_id": "PAGE-R", "ad_account_id": "act_444"}');
insert into k values ('c', sysadmin_propose_ad_campaign('11111111-1111-4111-8111-111111111111',
  (select v from k where key = 'template'),
  array[(select id from products where manufacturer_id = '11111111-1111-4111-8111-111111111111' and status = 'active' limit 1)],
  'Bhopal', 100000));
select sysadmin_map_ad((select v from k where key = 'c'), 'AD-REP-1');
select record_ad_spend((select v from k where key = 'c'), (now() at time zone 'Asia/Kolkata')::date - 1, 40000, 1000, 50, 4);
select record_ad_spend((select v from k where key = 'c'), (now() at time zone 'Asia/Kolkata')::date, 25000, 600, 30, 2);
-- A buyer arrives from the mapped ad
select ingest_inbound_message('sandbox-shakti-001', '919900022201', 'wamid.REP-1',
  'Hi, please send me rates and offers', now(), 'Report Buyer', null, null, null, null, 'whatsapp',
  '{"source_id": "AD-REP-1", "source_type": "ad", "headline": "Distributor rates"}');

-- ---------------------------------------------------------------------------
-- Reporting
-- ---------------------------------------------------------------------------
select pg_temp.as_owner();
select is((select count(*) from ads_overview())::int, 1, 'the owner sees its ad campaign');
select is((select status from ads_overview()), 'pending_approval', 'with its status');
select is((select spend_total_paise from ads_overview()), 65000::bigint, 'total spend adds every day');
select is((select spend_today_paise from ads_overview()), 25000::bigint, 'today''s spend is today only');
select is((select conversations from ads_overview()), 6::bigint, 'conversations come from the daily rows');
select is((select leads from ads_overview()), 1::bigint, 'the buyer from the ad counts as a lead');
select is((select headline from ads_overview()), 'Distributor rates', 'the template headline comes along for the preview');
select is((select count(*) from ads_spend_by_day(7))::int, 7, 'spend by day fills every day');
select is((select sum(spend_paise) from ads_spend_by_day(7))::bigint, 65000::bigint, 'spend by day adds up');

select pg_temp.as_user('a0000000-0000-4000-8000-000000000006', 'owner', '22222222-2222-4222-8222-222222222222');
select is((select count(*) from ads_overview())::int, 0, 'another tenant sees none of it');
select throws_ok($$ select set_ad_campaign_paused((select v from k where key = 'c'), true) $$,
  'P0001', 'not_found', 'another tenant cannot pause it');

select pg_temp.as_user('a0000000-0000-4000-8000-000000000003', 'rep', '11111111-1111-4111-8111-111111111111');
select throws_ok($$ select * from ads_overview() $$, 'P0001', 'forbidden', 'a rep cannot read ad reporting');

-- ---------------------------------------------------------------------------
-- Pause and resume
-- ---------------------------------------------------------------------------
select pg_temp.as_owner();
select throws_ok($$ select set_ad_campaign_paused((select v from k where key = 'c'), true) $$,
  'P0001', 'invalid_state', 'a campaign awaiting approval cannot be paused');

select pg_temp.as_service();
select wallet_top_up('11111111-1111-4111-8111-111111111111', 1000000, 'UTR-REP-1', 'HDFC ••1234');
select pg_temp.as_owner();
select decide_ad_campaign((select v from k where key = 'c'), 'approve');
select is(set_ad_campaign_paused((select v from k where key = 'c'), true), 'paused', 'the owner pauses one campaign');
select is(set_ad_campaign_paused((select v from k where key = 'c'), false), 'approved',
  'resuming a campaign not yet on Meta returns it to approved');

-- Resuming runs the budget guard
select set_ad_campaign_paused((select v from k where key = 'c'), true);
select pg_temp.as_service();
select wallet_adjust('11111111-1111-4111-8111-111111111111', -800000, 'Test: drain the wallet');
select pg_temp.as_owner();
select throws_ok($$ select set_ad_campaign_paused((select v from k where key = 'c'), false) $$,
  'P0001', 'insufficient_balance', 'a campaign does not resume without the money for a day of ads');

-- A sales head needs approve_ads
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002', 'sales_head', '11111111-1111-4111-8111-111111111111');
select throws_ok($$ select set_ad_campaign_paused((select v from k where key = 'c'), false) $$,
  'P0001', 'not_found', 'a sales head without approve_ads cannot resume');

select * from finish();
rollback;
