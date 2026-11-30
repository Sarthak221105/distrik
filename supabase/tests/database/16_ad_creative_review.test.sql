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

select plan(25);

create temp table k (key text primary key, v uuid);
grant select, insert on k to authenticated;
create temp table creative (j jsonb);
grant select on creative to authenticated;

select pg_temp.as_admin();
insert into k values ('t', sysadmin_upsert_ad_template(null, jsonb_build_object(
  'name', 'Review test', 'goal', 'new_retailers', 'headline', '{product} rates', 'body', 'Order from {brand}.',
  'prefilled_text', 'Hi, please send me rates and offers', 'consent_phrase', 'send me rates and offers', 'status', 'active')));

select pg_temp.as_service();
insert into k values ('p', (select id from products where manufacturer_id = '11111111-1111-4111-8111-111111111111'
  and status = 'active' and distributor_price_paise is not null order by name limit 1));
insert into creative select jsonb_build_object('template_id', (select v from k where key = 't'),
  'product_id', (select v from k where key = 'p'), 'language', 'en',
  'headline', 'Distributor rates', 'body', 'Order direct from the brand.',
  'prefilled_text', 'Hi, please send me rates and offers');
-- Enough in the wallet for a ₹500 a day ad (on top of any demo campaigns).
select wallet_top_up('11111111-1111-4111-8111-111111111111', 100000000, 'UTR-STUDIO-1', 'HDFC ••1234');

-- ---------------------------------------------------------------------------
-- Only the ad studio (service role) can submit
-- ---------------------------------------------------------------------------
select pg_temp.as_owner();
select throws_ok($$ select submit_ad_campaign('a0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
    (select j from creative), '{}', 'Bhopal', 50000) $$,
  '42501', null, 'a manufacturer cannot call submit directly and skip the checks');

select pg_temp.as_service();
select throws_ok($$ select submit_ad_campaign('a0000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111',
    (select j from creative), '{}', 'Bhopal', 50000) $$,
  'P0001', 'forbidden', 'a rep cannot submit ads');
select throws_ok($$ select submit_ad_campaign('a0000000-0000-4000-8000-000000000006', '11111111-1111-4111-8111-111111111111',
    (select j from creative), '{}', 'Bhopal', 50000) $$,
  'P0001', 'forbidden', 'another company''s owner cannot submit for Shakti');
select throws_ok($$ select submit_ad_campaign('a0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
    (select j from creative) || '{"prefilled_text": "Hi, please send me rates"}', '{}', 'Bhopal', 50000) $$,
  'P0001', 'consent_phrase_missing', 'no campaign without the consent line');
select throws_ok($$ select submit_ad_campaign('a0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
    (select j from creative) || '{"body": "Only ₹1 per unit!"}', '{}', 'Bhopal', 50000) $$,
  'P0001', 'price_below_rules', 'no price below the price rules');
select throws_ok($$ select submit_ad_campaign('a0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
    (select j from creative) || '{"headline": "{product} rates"}', '{}', 'Bhopal', 50000) $$,
  'P0001', 'unfilled_placeholder', 'no unfilled placeholder');
select throws_ok($$ select submit_ad_campaign('a0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
    (select j from creative), '{}', 'Bhopal', 100000000) $$,
  'P0001', 'insufficient_balance', 'the budget guard blocks a budget the wallet cannot cover');
select throws_ok($$ select submit_ad_campaign('a0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
    (select j from creative) || jsonb_build_object('product_id', (select id from products
      where manufacturer_id = '22222222-2222-4222-8222-222222222222' limit 1)), '{}', 'Bhopal', 50000) $$,
  'P0001', 'products_required', 'another company''s product cannot be advertised');

insert into k values ('c', submit_ad_campaign('a0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
  (select j from creative), '{"ok": true, "errors": []}', 'bhopal', 50000));
select is((select status from ad_campaigns where id = (select v from k where key = 'c')), 'pending_review',
  'a submitted ad waits for Distrik');
select is((select origin from ad_campaigns where id = (select v from k where key = 'c')), 'manufacturer', 'it is marked as the manufacturer''s');
select is((select creative_overrides ->> 'headline' from ad_campaigns where id = (select v from k where key = 'c')), 'Distributor rates',
  'the filled creative is stored');
select ok(exists (select 1 from notifications where dedupe_key = 'ad_submitted:' || (select v from k where key = 'c')),
  'the Distrik team is notified');

-- ---------------------------------------------------------------------------
-- The manufacturer cannot launch or approve its own ad
-- ---------------------------------------------------------------------------
select pg_temp.as_owner();
select throws_ok($$ select sysadmin_launch_ad_campaign((select v from k where key = 'c')) $$, 'P0001', 'forbidden',
  'the manufacturer cannot launch it');
select throws_ok($$ select decide_ad_campaign((select v from k where key = 'c'), 'approve') $$, 'P0001', 'already_decided',
  'the manufacturer cannot approve its own ad');
select throws_ok($$ select sysadmin_review_ad_campaign((select v from k where key = 'c'), 'approve') $$, 'P0001', 'forbidden',
  'the manufacturer cannot review it');
select is((select headline from ads_overview() where ad_campaign_id = (select v from k where key = 'c')), 'Distributor rates',
  'the Ads page shows the manufacturer''s own copy');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000006', 'owner', '22222222-2222-4222-8222-222222222222');
select is((select count(*)::int from ad_campaigns where id = (select v from k where key = 'c')), 0, 'another company cannot see it');

-- ---------------------------------------------------------------------------
-- Admin review
-- ---------------------------------------------------------------------------
select pg_temp.as_admin();
select throws_ok($$ select sysadmin_launch_ad_campaign((select v from k where key = 'c')) $$, 'P0001', 'invalid_state',
  'an ad under review cannot be launched without review');
select ok((select count(*) from sysadmin_ad_review_queue() where ad_campaign_id = (select v from k where key = 'c')) = 1,
  'it is in the review queue');
select throws_ok($$ select sysadmin_review_ad_campaign((select v from k where key = 'c'), 'send_back') $$, 'P0001', 'reason_required',
  'sending back needs a reason');

-- Send one back
select pg_temp.as_service();
insert into k values ('c2', submit_ad_campaign('a0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
  (select j from creative), '{"ok": true, "errors": []}', 'Indore', 50000));
select pg_temp.as_admin();
select is(sysadmin_review_ad_campaign((select v from k where key = 'c2'), 'send_back', 'Use a clearer product photo'), 'sent_back',
  'the admin sends it back');
select pg_temp.as_service();
select is((select rejection_reason from ad_campaigns where id = (select v from k where key = 'c2')), 'Use a clearer product photo',
  'the reason is kept for the manufacturer');
select ok(exists (select 1 from notifications where dedupe_key = 'ad_reviewed:' || (select v from k where key = 'c2')
  and user_id = 'a0000000-0000-4000-8000-000000000001'), 'the owner is told what to change');

-- Approve the other: launches through meta-ads-manage
select sysadmin_set_meta_assets('11111111-1111-4111-8111-111111111111', '{"page_id": "PAGE-S", "ad_account_id": "act_777"}');
select pg_temp.as_admin();
select is(sysadmin_review_ad_campaign((select v from k where key = 'c'), 'approve'), 'approved', 'the admin approves it');
select pg_temp.as_service();
select ok((select launch_requested_at is not null and status = 'approved' from ad_campaigns where id = (select v from k where key = 'c')),
  'approval queues the launch on Meta');

select * from finish();
rollback;
