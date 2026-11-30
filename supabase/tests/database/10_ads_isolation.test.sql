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

select plan(14);
select pg_temp.as_service();

-- Shakti has assets, a template in use, a mapped ad, spend and a change request.
create temp table k (key text primary key, v uuid);
grant select on k to authenticated;
insert into k values ('template', sysadmin_upsert_ad_template(null, jsonb_build_object(
  'name', 'Rates', 'headline', 'Rates', 'body', 'Body', 'prefilled_text', 'Hi, send me rates and offers',
  'consent_phrase', 'send me rates and offers', 'status', 'active')));
insert into k values ('unused', sysadmin_upsert_ad_template(null, jsonb_build_object(
  'name', 'Unused', 'headline', 'Unused', 'body', 'Body', 'prefilled_text', 'Hi, send me offers',
  'consent_phrase', 'send me offers', 'status', 'active')));
select sysadmin_set_meta_assets('11111111-1111-4111-8111-111111111111', '{"page_id": "P", "ad_account_id": "act_9"}');
insert into k values ('c', sysadmin_propose_ad_campaign('11111111-1111-4111-8111-111111111111',
  (select v from k where key = 'template'),
  array[(select id from products where manufacturer_id = '11111111-1111-4111-8111-111111111111' and status = 'active' limit 1)],
  'Bhopal', 100000));
select sysadmin_map_ad((select v from k where key = 'c'), 'AD-ISO');
select record_ad_spend((select v from k where key = 'c'), '2026-11-25', 1000);
select request_ad_change((select v from k where key = 'c'), '{"radius_km": 20}', 'Wider');

select throws_ok($$ select sysadmin_set_meta_assets('22222222-2222-4222-8222-222222222222', '{"ad_account_id": "act_9"}') $$,
  'P0001', 'conflict', 'one ad account belongs to one tenant');

-- The owning tenant's managers see their rows
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'owner', '11111111-1111-4111-8111-111111111111');
select is((select count(*) from meta_assets)::int, 1, 'the owner sees its Meta assets');
select is((select count(*) from ad_templates)::int, 1, 'the owner sees only templates used in its campaigns');
select is((select count(*) from ad_mappings)::int, 1, 'the owner sees its ad mappings');
select is((select count(*) from ad_spend_daily)::int, 1, 'the owner sees its spend');
select is((select count(*) from ad_change_requests)::int, 1, 'the owner sees change requests');

-- Another tenant sees nothing
select pg_temp.as_user('a0000000-0000-4000-8000-000000000006', 'owner', '22222222-2222-4222-8222-222222222222');
select is((select count(*) from meta_assets)::int + (select count(*) from ad_templates)::int
        + (select count(*) from ad_mappings)::int + (select count(*) from ad_spend_daily)::int
        + (select count(*) from ad_change_requests)::int, 0, 'another tenant sees no ad data');
select throws_ok($$ select decide_ad_change((select id from ad_change_requests limit 1), 'approve') $$,
  'P0001', 'not_found', 'another tenant cannot decide a change it cannot see');

-- Reps don't see ad data
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003', 'rep', '11111111-1111-4111-8111-111111111111');
select is((select count(*) from ad_campaigns)::int + (select count(*) from ad_spend_daily)::int, 0,
  'a rep sees no ad campaigns or spend');

-- System admin: no direct reads; works through functions
select pg_temp.as_user('a0000000-0000-4000-8000-000000000004', 'system_admin', null);
select is((select count(*) from meta_assets)::int + (select count(*) from ad_campaigns)::int
        + (select count(*) from ad_spend_daily)::int, 0, 'the system admin has no direct table reads');
select is((select ad_account_id from sysadmin_meta_assets() where manufacturer_id = '11111111-1111-4111-8111-111111111111'),
  'act_9', 'the system admin reads assets through its function');
select is((select count(*) from sysadmin_ad_templates())::int, 2, 'the system admin sees every template');

-- Nobody writes tables directly
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'owner', '11111111-1111-4111-8111-111111111111');
select throws_ok($$ update ad_campaigns set daily_budget_paise = 99999999 $$, '42501', null,
  'an owner cannot edit a campaign budget directly');
select throws_ok($$ insert into ad_mappings (meta_ad_id, ad_campaign_id, manufacturer_id)
  values ('X', (select v from k where key = 'c'), '11111111-1111-4111-8111-111111111111') $$, '42501', null,
  'an owner cannot map ads directly');

select * from finish();
rollback;
