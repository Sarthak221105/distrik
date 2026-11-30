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
create or replace function pg_temp.ops_jobs(p_campaign uuid) returns integer language sql as $$
  select count(*)::integer from pgmq.q_ad_ops where message ->> 'ad_campaign_id' = p_campaign::text
$$;

select plan(31);
select pg_temp.as_service();

create temp table k (key text primary key, v uuid);
grant select, insert on k to authenticated;
insert into k values ('template', sysadmin_upsert_ad_template(null, jsonb_build_object(
  'name', 'Kirana rates', 'headline', 'Distributor rates', 'body', 'Margins that work',
  'prefilled_text', 'Hi, please send me rates and offers', 'consent_phrase', 'send me rates and offers', 'status', 'active')));
select sysadmin_set_meta_assets('11111111-1111-4111-8111-111111111111', '{"page_id": "PAGE-L", "ad_account_id": "act_555"}');
insert into k values ('c', sysadmin_propose_ad_campaign('11111111-1111-4111-8111-111111111111',
  (select v from k where key = 'template'),
  array[(select id from products where manufacturer_id = '11111111-1111-4111-8111-111111111111' and status = 'active' limit 1)],
  'Bhopal', 100000));
select wallet_top_up('11111111-1111-4111-8111-111111111111', 1000000, 'UTR-LIVE-1', 'HDFC ••1234');

-- ---------------------------------------------------------------------------
-- Launch
-- ---------------------------------------------------------------------------
select pg_temp.as_admin();
select throws_ok($$ select sysadmin_launch_ad_campaign((select v from k where key = 'c')) $$,
  'P0001', 'invalid_state', 'a campaign awaiting the manufacturer cannot be launched');
select pg_temp.as_owner();
select decide_ad_campaign((select v from k where key = 'c'), 'approve');
select throws_ok($$ select sysadmin_launch_ad_campaign((select v from k where key = 'c')) $$,
  'P0001', 'forbidden', 'the manufacturer cannot launch');
select pg_temp.as_admin();
select is(sysadmin_launch_ad_campaign((select v from k where key = 'c')) ->> 'queued', 'true', 'the admin launches');
select pg_temp.as_service();
select is(pg_temp.ops_jobs((select v from k where key = 'c')), 1, 'launching queues one job for meta-ads-manage');
select is(ad_op_load((select v from k where key = 'c')) ->> 'action', 'create', 'the worker is told to create it');
select is(ad_op_load((select v from k where key = 'c')) -> 'template' ->> 'prefilled_text',
  'Hi, please send me rates and offers', 'with the template');
select is(ad_op_load((select v from k where key = 'c')) ->> 'whatsapp_phone_number_id', 'sandbox-shakti-001',
  'and the manufacturer''s WhatsApp number');

-- ---------------------------------------------------------------------------
-- Created on Meta, then activated
-- ---------------------------------------------------------------------------
create temp table seen as select updated_at from ad_campaigns where id = (select v from k where key = 'c');
select ad_op_created((select v from k where key = 'c'), 'CMP-1', 'SET-1',
  '[{"meta_ad_id": "AD-L1", "label": "Creative A"}, {"meta_ad_id": "AD-L2", "label": "Creative B"}]');
select is((select count(*)::integer from ad_mappings where ad_campaign_id = (select v from k where key = 'c')), 2,
  'both ads are mapped, so arriving buyers are attributed');
select is(ad_op_load((select v from k where key = 'c')) ->> 'action', 'activate', 'once created, the next step is to activate');
select is(ad_op_done((select v from k where key = 'c'), 'activate', (select updated_at from seen)), 'done',
  'recording ids does not count as a change made meanwhile');
select is((select status from ad_campaigns where id = (select v from k where key = 'c')), 'active', 'the campaign is running');
select is((select meta_sync_pending from ad_campaigns where id = (select v from k where key = 'c')), false, 'and in step with Meta');
select throws_ok($$ select ad_op_created((select v from k where key = 'c'), 'CMP-OTHER', 'SET-2', '[]') $$,
  'P0001', 'conflict', 'a campaign is never created on Meta twice');

-- ---------------------------------------------------------------------------
-- Changes go out by themselves
-- ---------------------------------------------------------------------------
select pg_temp.as_owner();
select set_ad_campaign_paused((select v from k where key = 'c'), true);
select pg_temp.as_service();
select is(pg_temp.ops_jobs((select v from k where key = 'c')), 2, 'pausing a campaign on Meta queues a job');
select is(ad_op_load((select v from k where key = 'c')) ->> 'action', 'pause', 'which pauses it');
truncate seen;
insert into seen select updated_at - interval '1 minute' from ad_campaigns where id = (select v from k where key = 'c');
select is(ad_op_done((select v from k where key = 'c'), 'pause', (select updated_at from seen)), 'requeued',
  'a change made while the worker ran is pushed again');
select is((select meta_sync_pending from ad_campaigns where id = (select v from k where key = 'c')), true, 'and stays pending');

-- ---------------------------------------------------------------------------
-- Spend cap and sync targets
-- ---------------------------------------------------------------------------
select is(ad_spend_cap_target('11111111-1111-4111-8111-111111111111', 500000), 1400000::bigint,
  'the cap is what Meta spent plus the balance above the threshold');
select is((ad_sync_targets('11111111-1111-4111-8111-111111111111') -> 'campaigns' -> 0 ->> 'meta_campaign_id'), 'CMP-1',
  'the sync pulls the campaign');
select ok(enqueue_ad_sync(2) >= 1, 'the hourly job queues a sync for the manufacturer');
select wallet_adjust('11111111-1111-4111-8111-111111111111', -950000, 'Test: drain the wallet');
select is(ad_spend_cap_target('11111111-1111-4111-8111-111111111111', 500000), 500000::bigint,
  'below the threshold the cap is what was already spent');

-- ---------------------------------------------------------------------------
-- Review, low balance before launch, end dates, access
-- ---------------------------------------------------------------------------
select ad_op_review((select v from k where key = 'c'), 'rejected', 'Image text policy');
select is((select status || ':' || rejection_reason from ad_campaigns where id = (select v from k where key = 'c')),
  'rejected_by_meta:Image text policy', 'a rejection in Meta''s review stops the campaign with the reason');

insert into k values ('c2', sysadmin_propose_ad_campaign('11111111-1111-4111-8111-111111111111',
  (select v from k where key = 'template'),
  array[(select id from products where manufacturer_id = '11111111-1111-4111-8111-111111111111' and status = 'active' limit 1)],
  'Indore', 100000));
select wallet_top_up('11111111-1111-4111-8111-111111111111', 1000000, 'UTR-LIVE-2', 'HDFC ••1234');
select pg_temp.as_owner();
select decide_ad_campaign((select v from k where key = 'c2'), 'approve');
select pg_temp.as_service();
select wallet_adjust('11111111-1111-4111-8111-111111111111', -1000000, 'Test: drain again');
select is((select status from ad_campaigns where id = (select v from k where key = 'c2')), 'paused_low_balance',
  'an approved campaign pauses for a low balance');
select wallet_top_up('11111111-1111-4111-8111-111111111111', 1000000, 'UTR-LIVE-3', 'HDFC ••1234');
select is((select status from ad_campaigns where id = (select v from k where key = 'c2')), 'approved',
  'after a top-up a campaign never launched goes back to approved, so it can still launch');

update ad_campaigns set ends_on = current_date - 1, starts_on = current_date - 10 where id = (select v from k where key = 'c2');
select ok(end_finished_ad_campaigns() >= 1, 'campaigns past their end date are ended');
select is((select status from ad_campaigns where id = (select v from k where key = 'c2')), 'ended', 'including this one');

select pg_temp.as_owner();
select throws_ok($$ select ad_op_load((select v from k where key = 'c')) $$, '42501', null,
  'worker functions are closed to signed-in users');
select pg_temp.as_admin();
select ok((select count(*) from sysadmin_tenant_products('11111111-1111-4111-8111-111111111111')) > 0,
  'the admin can list a manufacturer''s products to build a campaign');

-- Creatives: a manager sees images of templates its campaigns use; nobody else does.
select pg_temp.as_service();
insert into storage.objects (bucket_id, name) values
  ('ad-creatives', 'templates/' || (select v from k where key = 'template') || '/a.png'),
  ('ad-creatives', 'templates/00000000-0000-4000-8000-0000000000aa/b.png');
select pg_temp.as_owner();
select is((select count(*)::integer from storage.objects where bucket_id = 'ad-creatives'), 1,
  'the owner sees the creative of its own campaign''s template only');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000006', 'owner', '22222222-2222-4222-8222-222222222222');
select is((select count(*)::integer from storage.objects where bucket_id = 'ad-creatives'), 0, 'another tenant sees none');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003', 'rep', '11111111-1111-4111-8111-111111111111');
select is((select count(*)::integer from storage.objects where bucket_id = 'ad-creatives'), 0, 'a rep sees none');

select * from finish();
rollback;
