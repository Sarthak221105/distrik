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
create or replace function pg_temp.as_admin() returns void language sql as $$
  select pg_temp.as_user('a0000000-0000-4000-8000-000000000004', 'system_admin', null)
$$;
create or replace function pg_temp.jobs(p_queue text, p_key text, p_id uuid) returns integer language plpgsql as $$
declare n integer;
begin
  execute format('select count(*)::integer from pgmq.%I where message ->> %L = %L', 'q_' || p_queue, p_key, p_id) into n;
  return n;
end $$;
-- An ad the manufacturer submitted and the admin approved.
create or replace function pg_temp.submit(p_creative jsonb, p_starts date default null, p_ends date default null) returns uuid language sql as $$
  select submit_ad_campaign('a0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', p_creative, '{"ok": true}',
    'Indore', 50000, 15, p_starts, p_ends)
$$;
create or replace function pg_temp.blocking(p_id uuid) returns text language sql as $$
  select coalesce(string_agg(i ->> 'code', ',' order by i ->> 'code'), '') from jsonb_array_elements(ad_launch_issues(p_id)) i
  where (i ->> 'blocking')::boolean
$$;

select plan(38);
create temp table k (key text primary key, v uuid);
grant select, insert on k to authenticated;

select pg_temp.as_service();
select wallet_top_up('11111111-1111-4111-8111-111111111111', 100000000, 'UTR-CONN-1', 'HDFC ••1234') is not null as funded;
update meta_assets set page_id = null, ad_account_id = null, dataset_id = null, waba_id = null
where manufacturer_id = '11111111-1111-4111-8111-111111111111';
delete from connection_checks;
insert into k values ('t', sysadmin_upsert_ad_template(null, jsonb_build_object('name', 'Conn test', 'headline', 'Distributor rates',
  'body', 'Order from {brand}.', 'prefilled_text', 'Hi, please send me rates and offers', 'consent_phrase', 'send me rates and offers', 'status', 'active')));
insert into k values ('p', (select id from products where manufacturer_id = '11111111-1111-4111-8111-111111111111'
  and status = 'active' and distributor_price_paise is not null order by name limit 1));
create temp table cr as select jsonb_build_object('template_id', (select v from k where key = 't'), 'product_id', (select v from k where key = 'p'),
  'language', 'en', 'headline', 'Distributor rates', 'body', 'Order direct from the brand.', 'prefilled_text', 'Hi, please send me rates and offers') as j;
insert into k values ('c', pg_temp.submit((select j from cr)));

-- ---------------------------------------------------------------------------
-- No assets: approving makes the ad wait instead of failing
-- ---------------------------------------------------------------------------
select pg_temp.as_admin();
select is(sysadmin_review_ad_campaign((select v from k where key = 'c'), 'approve'), 'approved', 'an ad can be approved before Meta is connected');
select pg_temp.as_service();
select ok((select waiting_since is not null and status = 'approved' from ad_campaigns where id = (select v from k where key = 'c')), 'it waits');
select ok((select waiting_reason like '%Facebook Page%ad account%' from ad_campaigns where id = (select v from k where key = 'c')), 'and says what is missing');
select is((select meta_sync_error from ad_campaigns where id = (select v from k where key = 'c')), null, 'waiting is not an error');
select is(pg_temp.jobs('ad_ops', 'ad_campaign_id', (select v from k where key = 'c')), 0, 'nothing is queued');
select is(ad_op_load((select v from k where key = 'c')) ->> 'action', 'none', 'and the worker has nothing to create');
select ad_op_waiting((select v from k where key = 'c'), 'Not connected yet: Meta token') is null as again;
select ad_op_waiting((select v from k where key = 'c'), 'Not connected yet: Meta token') is null as again2;
select is((select count(*)::integer from notifications where dedupe_key = 'ad_waiting:' || (select v from k where key = 'c')
  and user_id = 'a0000000-0000-4000-8000-000000000004'), 1, 'the admin is told once, however often it is checked');

select pg_temp.as_owner();
select ok((select waiting_since is not null from ads_overview() where ad_campaign_id = (select v from k where key = 'c')), 'the manufacturer sees it is waiting');
select throws_ok($$ select sysadmin_waiting_ads() $$, 'P0001', 'forbidden', 'the waiting list is for the admin');
select throws_ok($$ select sysadmin_confirm_waiting_ad((select v from k where key = 'c')) $$, 'P0001', 'forbidden', 'a manufacturer cannot confirm a launch');

-- ---------------------------------------------------------------------------
-- Connecting does not launch it; the admin confirms after a fresh check
-- ---------------------------------------------------------------------------
select pg_temp.as_admin();
select is((select count(*)::integer from sysadmin_waiting_ads() where ad_campaign_id = (select v from k where key = 'c')), 1, 'the admin sees it listed');
select throws_ok($$ select sysadmin_confirm_waiting_ad((select v from k where key = 'c')) $$, 'P0001', 'launch_blocked', 'it cannot launch with no connection');
select throws_ok($$ select sysadmin_launch_ad_campaign((select v from k where key = 'c')) $$, 'P0001', 'confirm_required', 'nor skip the fresh check');
select pg_temp.as_service();
select sysadmin_set_meta_assets('11111111-1111-4111-8111-111111111111', '{"page_id": "PAGE-W", "ad_account_id": "act_888001"}') is not null as assets;
select is(pg_temp.blocking((select v from k where key = 'c')), 'connection', 'ids alone are not enough: the check must pass');
select is(record_connection_check('meta_assets', '11111111-1111-4111-8111-111111111111', 'connected', 'ok'), 'not_connected', 'the first pass is a change');
select is(record_connection_check('meta_assets', '11111111-1111-4111-8111-111111111111', 'connected', 'ok'), 'connected', 'the next is not');
select ok((select waiting_since is not null from ad_campaigns where id = (select v from k where key = 'c')), 'connecting does not launch the ad by itself');
select is(pg_temp.blocking((select v from k where key = 'c')), '', 'nothing blocks it now');

-- Dates, prices, template and wallet are looked at again.
update ad_campaigns set ends_on = current_date - 2, starts_on = current_date - 5 where id = (select v from k where key = 'c');
select is(pg_temp.blocking((select v from k where key = 'c')), 'dates', 'an ad past its end date is blocked');
update ad_campaigns set ends_on = null where id = (select v from k where key = 'c');
select is(pg_temp.blocking((select v from k where key = 'c')), '', 'a passed start date alone only warns');
update ad_campaigns set creative_overrides = creative_overrides || '{"body": "Only ₹1 per unit"}' where id = (select v from k where key = 'c');
select is(pg_temp.blocking((select v from k where key = 'c')), 'price', 'a price the rules no longer allow is blocked');
update ad_campaigns set creative_overrides = creative_overrides || '{"body": "Order direct"}' where id = (select v from k where key = 'c');
update ad_templates set status = 'archived' where id = (select v from k where key = 't');
select is(pg_temp.blocking((select v from k where key = 'c')), 'template', 'a retired template is blocked');
update ad_templates set status = 'active' where id = (select v from k where key = 't');
update ad_wallets set balance_paise = 0 where manufacturer_id = '11111111-1111-4111-8111-111111111111';
select is(pg_temp.blocking((select v from k where key = 'c')), 'wallet', 'an empty wallet is blocked');
update ad_wallets set balance_paise = 100000000 where manufacturer_id = '11111111-1111-4111-8111-111111111111';

select pg_temp.as_admin();
select is(sysadmin_confirm_waiting_ad((select v from k where key = 'c')) ->> 'queued', 'true', 'the admin confirms it');
select pg_temp.as_service();
select is(pg_temp.jobs('ad_ops', 'ad_campaign_id', (select v from k where key = 'c')), 1, 'and it is queued for Meta');
select is(ad_op_load((select v from k where key = 'c')) ->> 'action', 'create', 'to be created');

-- ---------------------------------------------------------------------------
-- Conversion events wait, resume and expire
-- ---------------------------------------------------------------------------
select ingest_inbound_message('sandbox-shakti-001', '919900077101', 'wamid.CN-1', 'Hi, please send me rates and offers', now(), 'Ad Buyer', null, null,
  null, null, 'whatsapp', '{"source_id": "ad-x", "source_type": "ad", "ctwa_clid": "CLID-W"}') is not null as lead;
insert into k values ('e', (select id from meta_conversion_events where ctwa_clid = 'CLID-W'));
delete from pgmq.q_meta_conversions;
select conversion_event_result((select v from k where key = 'e'), 'waiting', 'Not connected yet: Meta token') is null as waits;
select is((select status || ':' || attempts from meta_conversion_events where id = (select v from k where key = 'e')), 'waiting:0', 'an event waits, and waiting is not an attempt');
select is(resume_waiting_conversions('22222222-2222-4222-8222-222222222222'), 0, 'another company''s connection does not send it');
select is(resume_waiting_conversions('11111111-1111-4111-8111-111111111111'), 1, 'its own does');
select is((select status from meta_conversion_events where id = (select v from k where key = 'e')) || ':' ||
  pg_temp.jobs('meta_conversions', 'event_id', (select v from k where key = 'e')), 'pending:1', 'it is queued again');
select is(resume_waiting_conversions('11111111-1111-4111-8111-111111111111'), 0, 'once');
update meta_conversion_events set status = 'waiting', event_time = now() - interval '7 days' where id = (select v from k where key = 'e');
select is(resume_waiting_conversions('11111111-1111-4111-8111-111111111111'), 0, 'an event past Meta''s 7 days is not sent');
select is((select status from meta_conversion_events where id = (select v from k where key = 'e')), 'expired', 'it expires');

-- ---------------------------------------------------------------------------
-- Go-live results and isolation
-- ---------------------------------------------------------------------------
select record_go_live('11111111-1111-4111-8111-111111111111', '{"ok": true, "sandbox": true, "steps": []}') is null as g1;
select is((select go_live_passed_at from meta_assets where manufacturer_id = '11111111-1111-4111-8111-111111111111'), null, 'a sandbox run never counts as passed');
select record_go_live('11111111-1111-4111-8111-111111111111', '{"ok": true, "sandbox": false, "steps": []}') is null as g2;
select isnt((select go_live_passed_at from meta_assets where manufacturer_id = '11111111-1111-4111-8111-111111111111'), null, 'a live one does');

select pg_temp.as_owner();
select throws_ok($$ select * from connection_checks $$, '42501', null, 'tenants cannot read the checks');
select throws_ok($$ select record_connection_check('meta_token', null, 'connected', 'x') $$, '42501', null, 'or write them');
select pg_temp.as_admin();
select throws_ok($$ select connection_targets() $$, '42501', null, 'even the admin goes through the connections function');

select * from finish();
rollback;
