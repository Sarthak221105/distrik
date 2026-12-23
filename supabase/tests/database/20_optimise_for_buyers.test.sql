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
create or replace function pg_temp.why() returns text language sql as $$
  select array_to_string(array(select jsonb_array_elements_text(ad_purchase_eligibility('11111111-1111-4111-8111-111111111111') -> 'reasons')), ' | ')
$$;

select plan(47);
create temp table k (key text primary key, v uuid);
grant select, insert on k to authenticated;
select pg_temp.as_service();
delete from meta_conversion_events;
update ad_settings set purchase_enabled = false, purchase_min_events = 10;
select wallet_top_up('11111111-1111-4111-8111-111111111111', 100000000, 'UTR-BUY-1', 'HDFC ••1234') is not null as funded;
select sysadmin_set_meta_assets('11111111-1111-4111-8111-111111111111',
  '{"page_id": "PAGE-B", "ad_account_id": "act_99001", "waba_id": "102", "dataset_id": "777"}') is not null as assets;
update meta_assets set purchase_check = null, purchase_override = false where manufacturer_id = '11111111-1111-4111-8111-111111111111';
insert into k values ('t', sysadmin_upsert_ad_template(null, jsonb_build_object('name', 'Buyers test', 'headline', 'Rates', 'body', 'Order from {brand}.',
  'prefilled_text', 'Hi, please send me rates and offers', 'consent_phrase', 'send me rates and offers', 'status', 'active')));
insert into k values ('p', (select id from products where manufacturer_id = '11111111-1111-4111-8111-111111111111' and status = 'active' order by name limit 1));
insert into k values ('c', sysadmin_propose_ad_campaign('11111111-1111-4111-8111-111111111111', (select v from k where key = 't'),
  array[(select v from k where key = 'p')], 'Indore', 50000));
update products set image_paths = '{}' where id = (select v from k where key = 'p');
update ad_campaigns set status = 'active', meta_review_status = 'approved' where id = (select v from k where key = 'c');

-- ---------------------------------------------------------------------------
-- Which orders are reported
-- ---------------------------------------------------------------------------
insert into k values ('b', (select (ingest_inbound_message('sandbox-shakti-001', '919900077401', 'wamid.BY-1', 'Hi, please send me rates and offers', now(),
  'Buyer', null, null, null, null, 'whatsapp', '{"source_id": "ad-buy", "source_type": "ad", "ctwa_clid": "CLID-BUY"}') ->> 'prospect_id')::uuid));
insert into purchase_orders (id, manufacturer_id, prospect_id, message_id, file_path, uploaded_by) values
  ('dddddddd-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', (select v from k where key = 'b'),
   (select id from messages where provider_message_id = 'wamid.BY-1'), 'x/a.pdf', null),
  ('dddddddd-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', (select v from k where key = 'b'), null, 'x/b.pdf',
   'a0000000-0000-4000-8000-000000000003');
insert into orders (id, manufacturer_id, prospect_id, number, total_paise, po_id) values
  ('eeeeeeee-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', (select v from k where key = 'b'), 'BY-1', 500000, 'dddddddd-0000-4000-8000-000000000001'),
  ('eeeeeeee-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', (select v from k where key = 'b'), 'BY-2', 700000, 'dddddddd-0000-4000-8000-000000000002');
create or replace function pg_temp.ev(p text) returns uuid language sql as $$ select id from meta_conversion_events where event_key = 'order:' || p $$;
select is((select status from meta_conversion_events where id = pg_temp.ev('eeeeeeee-0000-4000-8000-000000000001')), 'pending', 'an order that came as a WhatsApp message is reported');
select is((select status from meta_conversion_events where id = pg_temp.ev('eeeeeeee-0000-4000-8000-000000000002')), 'skipped', 'one a rep closed by phone is not');
select is((select count(*)::integer from pgmq.q_meta_conversions where message ->> 'event_id' = pg_temp.ev('eeeeeeee-0000-4000-8000-000000000002')::text), 0, 'nor queued');
select is(conversion_event_load(pg_temp.ev('eeeeeeee-0000-4000-8000-000000000002')) ->> 'send', 'false', 'nor ever sent by the worker');

-- ---------------------------------------------------------------------------
-- Eligibility: each condition on its own
-- ---------------------------------------------------------------------------
select ok(pg_temp.why() like '%not switched on%' and pg_temp.why() like '%not yet accepted%' and pg_temp.why() like '%0 of 10%', 'everything missing is named');
select pg_temp.as_owner();
select is(purchase_suggestions() ->> 'eligible', 'false', 'nothing is suggested');
select throws_ok($$ select start_purchase_campaign((select v from k where key = 'c'), 50000) $$, 'P0001', 'not_eligible', 'and it is refused if asked for');
select throws_ok($$ select sysadmin_set_ad_settings(true, 2) $$, 'P0001', 'forbidden', 'a manufacturer cannot switch it on');
select throws_ok($$ select sysadmin_set_purchase_override('11111111-1111-4111-8111-111111111111', true, 'please') $$, 'P0001', 'forbidden', 'or let itself in early');
select throws_ok($$ select ad_purchase_eligibility('22222222-2222-4222-8222-222222222222') $$, '42501', null, 'or read another company''s figures');

select pg_temp.as_admin();
select throws_ok($$ select sysadmin_set_ad_settings(true, 0) $$, 'P0001', 'invalid_input', 'the minimum must make sense');
select lives_ok($$ select sysadmin_set_ad_settings(true, 2) $$, 'the admin switches it on');
select throws_ok($$ select record_purchase_check('11111111-1111-4111-8111-111111111111', '{"ok": true}') $$, '42501', null, 'the check result comes only from the connections function');
select pg_temp.as_service();
select record_purchase_check('11111111-1111-4111-8111-111111111111', '{"ok": true, "sandbox": false, "variant": "offsite"}') is null as checked;
select is(pg_temp.why(), '0 of 2 WhatsApp orders reported to Meta in the last 30 days', 'then only the volume is missing');

insert into meta_conversion_events (manufacturer_id, prospect_id, event_name, event_key, ctwa_clid, value_paise, status, sent_at, response)
select '11111111-1111-4111-8111-111111111111', (select v from k where key = 'b'), 'Purchase', 'test:' || n, 'c', 100, 'sent', now(), r
from (values (1, '{"provider": "sandbox"}'::jsonb), (2, '{"provider": "sandbox"}')) x(n, r);
select ok(pg_temp.why() like '0 of 2%', 'sandbox orders never count towards a live campaign');
update meta_conversion_events set response = '{"provider": "meta"}', sent_at = now() - interval '31 days' where event_key like 'test:%';
select ok(pg_temp.why() like '0 of 2%', 'nor do orders older than 30 days');
update meta_conversion_events set sent_at = now() where event_key = 'test:1';
select ok(pg_temp.why() like '1 of 2%', 'recent ones do');

select pg_temp.as_admin();
select throws_ok($$ select sysadmin_set_purchase_override('11111111-1111-4111-8111-111111111111', true) $$, 'P0001', 'reason_required', 'starting early needs a reason');
select lives_ok($$ select sysadmin_set_purchase_override('11111111-1111-4111-8111-111111111111', true, 'Pilot') $$, 'the admin can allow it');
select pg_temp.as_service();
select is(pg_temp.why(), '', 'which lifts only the volume rule');
update meta_assets set purchase_check = '{"ok": false}' where manufacturer_id = '11111111-1111-4111-8111-111111111111';
select ok(pg_temp.why() like '%not yet accepted%', 'never Meta''s own answer');
update meta_assets set purchase_check = '{"ok": true, "sandbox": false, "variant": "offsite"}' where manufacturer_id = '11111111-1111-4111-8111-111111111111';

-- ---------------------------------------------------------------------------
-- Starting one
-- ---------------------------------------------------------------------------
select pg_temp.as_owner();
select ok(not purchase_suggestions() -> 'campaigns' @> jsonb_build_array(jsonb_build_object('ad_campaign_id', (select v from k where key = 'c'))),
  'an ad with no image to copy is not suggested');
select throws_ok($$ select start_purchase_campaign((select v from k where key = 'c'), 50000) $$, 'P0001', 'image_required', 'or accepted');
select pg_temp.as_service();
select ad_op_created((select v from k where key = 'c'), 'CMP-BUY', 'SET-BUY', '[{"meta_ad_id": "BUY-A", "label": "Creative A", "image_path": "ads/x/a.png"},
  {"meta_ad_id": "BUY-B", "label": "Creative B", "image_path": "ads/x/b.png"}]', '{"headline": "Rates", "body": "Order from Shakti.", "prefilled_text": "Hi, please send me rates and offers"}') is null as made;
update ad_campaigns set meta_review_status = 'approved' where id = (select v from k where key = 'c');
update ad_templates set headline = 'Changed later' where id = (select v from k where key = 't');
select pg_temp.as_owner();
select ok(purchase_suggestions() -> 'campaigns' @> jsonb_build_array(jsonb_build_object('ad_campaign_id', (select v from k where key = 'c'))), 'the running ad is suggested');
select is(purchase_suggestions() ->> 'early', 'true', 'and says it is early, not that Meta has learned');
select throws_ok($$ select start_purchase_campaign((select v from k where key = 'c'), 5000) $$, 'P0001', 'invalid_budget', 'with a real budget');
select throws_ok($$ select start_purchase_campaign((select v from k where key = 'c'), 900000000) $$, 'P0001', 'insufficient_balance', 'the wallet can cover');
insert into k values ('n', start_purchase_campaign((select v from k where key = 'c'), 60000));
select is((select optimize_for || ':' || status || ':' || daily_budget_paise from ad_campaigns where id = (select v from k where key = 'n')), 'purchase:approved:60000',
  'a new campaign, approved by the manufacturer');
select is((select status || ':' || daily_budget_paise || ':' || optimize_for from ad_campaigns where id = (select v from k where key = 'c')), 'active:50000:conversations',
  'the old one is left exactly as it was');
select isnt((select campaign_id from ad_campaigns where id = (select v from k where key = 'n')), (select campaign_id from ad_campaigns where id = (select v from k where key = 'c')),
  'its leads are counted apart');
select is((select creative_overrides -> 'image_paths' from ad_campaigns where id = (select v from k where key = 'n')), '["ads/x/a.png", "ads/x/b.png"]'::jsonb,
  'with the images Meta already runs');
select is((select creative_overrides ->> 'headline' from ad_campaigns where id = (select v from k where key = 'n')), 'Rates', 'and the approved words, not the edited template''s');
select throws_ok($$ select start_purchase_campaign((select v from k where key = 'c'), 60000) $$, 'P0001', 'already_started', 'one at a time');
select ok(not purchase_suggestions() -> 'campaigns' @> jsonb_build_array(jsonb_build_object('ad_campaign_id', (select v from k where key = 'c'))),
  'it is not suggested again');
select is((select optimize_for from ads_overview() where ad_campaign_id = (select v from k where key = 'n')), 'purchase', 'the Ads page knows its goal');
select throws_ok($$ select sysadmin_launch_ad_campaign((select v from k where key = 'n')) $$, 'P0001', 'forbidden', 'the manufacturer cannot launch it');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000006', 'owner', '22222222-2222-4222-8222-222222222222');
select throws_ok($$ select start_purchase_campaign((select v from k where key = 'c'), 60000) $$, 'P0001', 'not_found', 'another company cannot use it');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003', 'rep', '11111111-1111-4111-8111-111111111111');
select throws_ok($$ select start_purchase_campaign((select v from k where key = 'c'), 60000) $$, 'P0001', 'forbidden', 'nor a rep');

select pg_temp.as_admin();
select sysadmin_set_ad_settings(false, 2) is null as off;
select throws_ok($$ select sysadmin_launch_ad_campaign((select v from k where key = 'n')) $$, 'P0001', 'not_eligible', 'eligibility is checked again at launch');
select sysadmin_set_ad_settings(true, 2) is null as onn;
select is(sysadmin_launch_ad_campaign((select v from k where key = 'n')) ->> 'queued', 'true', 'then it launches');

-- ---------------------------------------------------------------------------
-- Signal health
-- ---------------------------------------------------------------------------
create temp table h as select * from sysadmin_signal_health() where manufacturer_id = '11111111-1111-4111-8111-111111111111';
select is((select outside_whatsapp::integer from h), 1, 'orders closed outside WhatsApp are counted, not hidden');
select ok((select ad_orders >= 2 and ad_orders_sent = 2 from h), 'against orders from ads and those sent with a value');
select is((select stopped from h), false, 'events are flowing');
select pg_temp.as_service();
update meta_conversion_events set sent_at = now() - interval '3 days' where status = 'sent' and manufacturer_id = '11111111-1111-4111-8111-111111111111';
select is(ad_signal_stopped('11111111-1111-4111-8111-111111111111'), false, 'a buyer who just arrived is not yet a problem');
update meta_conversion_events set created_at = now() - interval '5 hours' where event_key = 'order:eeeeeeee-0000-4000-8000-000000000001';
select is(ad_signal_stopped('11111111-1111-4111-8111-111111111111'), true, 'hours later, with nothing sent for 2 days, it is');
select alert_stopped_signals() >= 1 and alert_stopped_signals() >= 1 as twice;
select is((select count(*)::integer from notifications where kind = 'ad_signal_stopped' and user_id = 'a0000000-0000-4000-8000-000000000004'
  and dedupe_key like 'signal_stopped:11111111%'), 1, 'and the admin is told once a day');
select pg_temp.as_owner();
select throws_ok($$ select sysadmin_signal_health() $$, 'P0001', 'forbidden', 'the report is for the admin');

select * from finish();
rollback;
