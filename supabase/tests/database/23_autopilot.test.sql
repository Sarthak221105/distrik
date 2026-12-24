-- Autopilot: off until the owner says so, inside the approved month, every change undoable.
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
select * from no_plan();
create temp table k (key text primary key, v uuid);
grant all on k to public;
insert into k values ('mid', '11111111-1111-4111-8111-111111111111');
insert into k select lower(replace(sku, '-', '')), id from products where manufacturer_id = (select v from k where key = 'mid');
insert into k select 'other', id from products where manufacturer_id <> (select v from k where key = 'mid') limit 1;
create or replace function pg_temp.id(p text) returns uuid language sql stable as $$ select v from k where key = p $$;
create or replace function pg_temp.item(p text) returns jsonb language sql stable as $$
  select x from jsonb_array_elements(catalogue_overview() -> 'items') x where x ->> 'id' = pg_temp.id(p)::text
$$;

-- Three running campaigns in Bhopal and Nagpur, with money in the wallet
select pg_temp.as_service();
select sysadmin_set_meta_assets(pg_temp.id('mid'), '{"page_id": "P1", "ad_account_id": "act_1"}') is null as ok;
select wallet_top_up(pg_temp.id('mid'), 100000000, 'UTR-AUTO-1', 'HDFC ••1234') is not null as ok;
select pg_temp.as_admin();
insert into k values ('tpl', sysadmin_upsert_ad_template(null, jsonb_build_object('name', 'Auto', 'goal', 'new_retailers', 'headline', 'Better margins', 'body', 'Order from {brand}.',
  'prefilled_text', 'Hi, please send me rates and offers', 'consent_phrase', 'send me rates and offers', 'status', 'active')));
select pg_temp.as_service();
create or replace function pg_temp.camp(p_key text, p_product text, p_city text, p_daily bigint) returns void language plpgsql as $$
declare v uuid;
begin
  v := sysadmin_propose_ad_campaign(pg_temp.id('mid'), pg_temp.id('tpl'), array[pg_temp.id(p_product)], p_city, p_daily);
  update ad_campaigns set status = 'active', name = p_key, meta_campaign_id = 'm-' || p_key, meta_adset_id = 's-' || p_key, meta_review_status = 'approved', meta_sync_pending = false,
    starts_on = today_ist() - 30, created_at = now() - interval '30 days', meta_launched_at = now() - interval '30 days' where id = v;
  insert into ad_mappings (meta_ad_id, meta_adset_id, ad_campaign_id, manufacturer_id, label)
  select p_key || x, 's-' || p_key, v, pg_temp.id('mid'), 'Creative ' || x from unnest(array['A', 'B']) x;
  insert into k values (p_key, v);
end $$;
select pg_temp.camp('one', 'sko1l', 'Bhopal', 100000), pg_temp.camp('two', 'sko1l', 'Nagpur', 100000), pg_temp.camp('out', 'sko5l', 'Bhopal', 50000);
insert into ad_spend_daily (ad_campaign_id, manufacturer_id, day, spend_paise, conversations_started, per_ad)
select c.v, pg_temp.id('mid'), today_ist() - g, 90000, 20, jsonb_build_object(c.key || 'A', jsonb_build_object('spend_paise', 45000, 'conversations', 15), c.key || 'B', jsonb_build_object('spend_paise', 45000, 'conversations', 5))
from k c, generate_series(1, 14) g where c.key in ('one', 'two');
update meta_assets set insights_synced_at = now() where manufacturer_id = pg_temp.id('mid');
create temp table plan as select jsonb_build_object('monthly_budget_paise', 20000000, 'cities', '["bhopal", " Nagpur"]'::jsonb, 'product_ids', jsonb_build_array(pg_temp.id('sko1l')),
  'allowed_actions', '["pause_creative"]'::jsonb) j;
grant select on plan to public;
create or replace function pg_temp.status(p text) returns text language sql stable security definer as $$ select status from public.ad_campaigns where id = (select v from pg_temp.k where key = p) $$;

-- Off by default, twice over
select is((select autopilot_enabled from ad_settings), false, 'Distrik has it switched off');
select is(autopilot_load(pg_temp.id('mid')) ->> 'why', 'off', 'nothing runs without a plan');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002', 'sales_head', pg_temp.id('mid'));
select throws_ok('select save_autopilot_plan((select j from plan))', 'P0001', 'forbidden', 'a sales head without the permission cannot approve a plan');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003', 'rep', pg_temp.id('mid'));
select throws_ok('select autopilot_overview()', 'P0001', 'forbidden', 'a rep does not see it');
select pg_temp.as_owner();
select throws_ok('select set_autopilot(true)', 'P0001', 'no_plan', 'the plan comes first');
select throws_ok($$ select save_autopilot_plan((select j || '{"monthly_budget_paise": 1000}' from plan)) $$, 'P0001', 'invalid_budget', 'a real budget');
select throws_ok($$ select save_autopilot_plan((select j || '{"allowed_actions": ["raise_budget"]}' from plan)) $$, 'P0001', 'invalid_input', 'no other action exists');
select throws_ok(format($$ select save_autopilot_plan((select j || '{"product_ids": ["%s"]}' from plan)) $$, pg_temp.id('other')), 'P0001', 'invalid_input', 'only your own products');
select save_autopilot_plan((select j from plan)) is null as ok;
select is((select status from ad_autopilot_plans), 'off', 'saving the plan does not start it');
select throws_ok('select set_autopilot(true)', 'P0001', 'not_available', 'Distrik opens it first');
select throws_ok('select sysadmin_set_autopilot_available(true)', 'P0001', null, 'which an owner cannot do');
select throws_ok($$ select autopilot_record('11111111-1111-4111-8111-111111111111', current_date, '[]') $$, '42501', null, 'nor play the worker');
select throws_ok('update ad_autopilot_plans set status = ''on''', '42501', null, 'nor write the plan directly');
select pg_temp.as_admin();
select sysadmin_set_autopilot_available(true) is null as ok;
select is((select count(*) from ad_autopilot_plans), 0::bigint, 'the admin reads no company data directly');
select is((select status from sysadmin_autopilots()), 'off', 'only the summary');
select pg_temp.as_owner();
select is(set_autopilot(true), 'on', 'now it can start');

-- What the worker reads
select pg_temp.as_service();
create temp table l as select autopilot_load(pg_temp.id('mid')) j;
select is((select string_agg(c ->> 'name', ',' order by c ->> 'name') from l, jsonb_array_elements(j -> 'campaigns') c), 'one,two', 'only the cities and products in the plan');
select is((select (c -> 'ads' -> 1) - 'label' from l, jsonb_array_elements(j -> 'campaigns') c where c ->> 'name' = 'one'),
  '{"id": "oneB", "spend_paise": 630000, "conversations": 70, "days": 14, "qualified": 0, "orders": 0, "keep": false, "busy": false}'::jsonb, 'fourteen full days for each image');

-- One run a day: what is allowed is done, the rest is asked, nonsense is refused
create or replace function pg_temp.act(p_kind text, p_c text, p_ad text, p_more jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('kind', p_kind, 'ad_campaign_id', pg_temp.id(p_c), 'meta_ad_id', p_ad, 'summary', 'Did ' || p_kind, 'ask', 'Do ' || p_kind) || p_more $$;
create temp table r as select autopilot_record(pg_temp.id('mid'), today_ist(), jsonb_build_array(
  pg_temp.act('pause_creative', 'one', 'oneB'), pg_temp.act('pause_creative', 'one', 'oneA'), pg_temp.act('pause_creative', 'out', 'outA'),
  pg_temp.act('move_budget', 'one', null, jsonb_build_object('other_campaign_id', pg_temp.id('two'), 'after', '{"amount_paise": 20000}'::jsonb)),
  pg_temp.act('delete_everything', 'one', null))) j;
select is((select (j ->> 'done') || '/' || (j ->> 'asked') || '/' || jsonb_array_length(j -> 'skipped') from r), '1/1/3', 'one done, one asked, three refused');
select is((select string_agg(meta_ad_id, ',') from ad_mappings where paused), 'oneB', 'the loser is paused, never the last image');
select is((select jsonb_array_length(ad_op_load(pg_temp.id('one')) -> 'ads')), 1, 'and Meta is told');
select is((select daily_budget_paise from ad_campaigns where id = pg_temp.id('one')), 100000::bigint, 'budget waits for a yes');
select is(autopilot_record(pg_temp.id('mid'), today_ist(), jsonb_build_array(pg_temp.act('pause_creative', 'two', 'twoB'))) ->> 'ran', 'false', 'once a day');
select ad_op_ads_synced('[{"meta_ad_id": "oneB", "paused": false}]') is null as ok;
select is((select sync_pending from ad_mappings where meta_ad_id = 'oneB'), true, 'an old answer does not settle a newer change');
select ad_op_ads_synced('[{"meta_ad_id": "oneB", "paused": true}]') is null as ok;
select is((select sync_pending from ad_mappings where meta_ad_id = 'oneB'), false, 'the right one does');
select is((select count(*) from notifications where kind = 'autopilot_update' and body like 'Did pause_creative Do move_budget%'), (select cardinality(permitted_users(pg_temp.id('mid'), 'approve_ads')))::bigint, 'the owner is told what was done and what is asked');

-- The owner says yes, then takes both back
select pg_temp.as_owner();
insert into k select kind, id from ad_autopilot_actions;
grant select on k to public;
select is((select count(*) from jsonb_array_elements(autopilot_overview() -> 'actions') a where a ->> 'summary' in ('Do move_budget', 'Did pause_creative')), 2::bigint, 'each in one plain sentence');
select is(decide_autopilot_action(pg_temp.id('move_budget'), 'accept'), 'accept', 'yes');
select is((select string_agg(daily_budget_paise::text, ',' order by name) from ad_campaigns where name in ('one', 'two')), '80000,120000', 'a fifth moved; the total is the same');
select throws_ok(format('select decide_autopilot_action(%L, ''accept'')', pg_temp.id('move_budget')), 'P0001', 'already_decided', 'once');
select undo_autopilot_action(pg_temp.id('move_budget')) is null as ok;
select is((select string_agg(daily_budget_paise::text, ',' order by name) from ad_campaigns where name in ('one', 'two')), '100000,100000', 'budgets are as before');
select undo_autopilot_action(pg_temp.id('pause_creative')) is null as ok;
select is((select count(*) from ad_mappings where paused), 0::bigint, 'the image runs again');
select throws_ok(format('select undo_autopilot_action(%L)', pg_temp.id('pause_creative')), 'P0001', 'invalid_state', 'nothing left to undo');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'owner', (select manufacturer_id from products where id = pg_temp.id('other')));
select is((select count(*) from ad_autopilot_actions) + (select count(*) from ad_autopilot_plans) + (select count(*) from ad_autopilot_runs), 0::bigint, 'another company sees none of it');
select throws_ok(format('select undo_autopilot_action(%L)', pg_temp.id('move_budget')), 'P0001', null, 'and changes none of it');
select pg_temp.as_service();
delete from ad_autopilot_runs;
create temp table l2 as select autopilot_load(pg_temp.id('mid')) j;
select is((select bool_and((c ->> 'keep_budget')::boolean) and (select (a ->> 'keep')::boolean from l2, jsonb_array_elements(j -> 'campaigns') x, jsonb_array_elements(x -> 'ads') a where a ->> 'id' = 'oneB')
  from l2, jsonb_array_elements(j -> 'campaigns') c), true, 'what the owner took back is left alone from now on');

-- The limits hold even if the worker is wrong and everything is allowed
update ad_autopilot_plans set allowed_actions = '{pause_creative,move_budget,replace_creative}';
update ad_autopilot_actions set decided_at = now() - interval '9 days', undone_at = null, status = 'done' where kind = 'move_budget';
create or replace function pg_temp.try(p_amount bigint, p_to text default 'two') returns text language sql as $$
  with d as (delete from ad_autopilot_runs) select 1;
  select coalesce(j #>> '{skipped,0,why}', 'done') from autopilot_record(pg_temp.id('mid'), today_ist(), jsonb_build_array(pg_temp.act('move_budget', 'one', null,
    jsonb_build_object('other_campaign_id', pg_temp.id(p_to), 'after', jsonb_build_object('amount_paise', p_amount))))) j $$;
select matches(pg_temp.try(20001), 'fifth', 'not more than a fifth');
select matches(pg_temp.try(-5000), 'fifth', 'not backwards');
select matches(pg_temp.try(5000, 'out'), 'not running now', 'not into a campaign outside the plan');
select is(pg_temp.try(20000), 'done', 'a fair step is made');
select matches(pg_temp.try(10000), 'already changed today', 'and only one a day');

-- A tired image: the new one is made, reviewed, and only then the old one stops
insert into ad_creatives (id, manufacturer_id, product_id, batch_id, kind, scene, format, status, path, words) select ('00000000-0000-4000-8000-00000000000' || n)::uuid, pg_temp.id('mid'), pg_temp.id(case when n = 3 then 'sko5l' else 'sko1l' end),
  gen_random_uuid(), 'still', 'studio', '1:1', 'ready', 'ads/x' || n || '.png', jsonb_build_object('language', 'en') from generate_series(1, 4) n;
update ad_creatives set words = words || '{"headline": "Only ₹1"}' where id = '00000000-0000-4000-8000-000000000004';
update ad_autopilot_plans set creative_ids = array(select ('00000000-0000-4000-8000-00000000000' || n)::uuid from unnest(array[1, 3, 4]) n);
create or replace function pg_temp.swap(p_n integer) returns text language sql as $$
  with d as (delete from ad_autopilot_runs) select 1;
  select coalesce(j #>> '{skipped,0,why}', 'done') from autopilot_record(pg_temp.id('mid'), today_ist(), jsonb_build_array(pg_temp.act('replace_creative', 'two', 'twoA',
    jsonb_build_object('creative_id', '00000000-0000-4000-8000-00000000000' || p_n)))) j $$;
select matches(pg_temp.swap(2), 'can no longer run', 'not an image the owner did not allow');
select matches(pg_temp.swap(3), 'can no longer run', 'not another product');
select matches(pg_temp.swap(4), 'can no longer run', 'not a price under the floor');
select is(pg_temp.swap(1), 'done', 'an allowed one');
select matches(pg_temp.swap(1), 'on its way|can no longer', 'one at a time');
insert into k select 'swap', id from ad_autopilot_actions where status = 'queued';
select is(autopilot_ad_load(pg_temp.id('swap')) ->> 'label', 'Creative C', 'the worker makes the next image');
select is(autopilot_ad_made(pg_temp.id('swap'), 'twoC', 'Creative C'), true, 'it is on Meta');
select is((select string_agg(meta_ad_id || paused::text, ',' order by meta_ad_id) from ad_mappings where ad_campaign_id = pg_temp.id('two')), 'twoAfalse,twoBfalse,twoCfalse', 'the old one still runs');
select is(jsonb_array_length(autopilot_ads_in_review(pg_temp.id('mid'))), 0, 'not asked about before it is switched on');
select ad_op_ads_synced('[{"meta_ad_id": "twoC", "paused": false}]') is null as ok;
select is(autopilot_ads_in_review(pg_temp.id('mid')) #>> '{0,meta_ad_id}', 'twoC', 'then Meta''s review is followed');
select autopilot_ad_reviewed(pg_temp.id('swap'), 'in_review') is null as ok;
select is((select status from ad_autopilot_actions where id = pg_temp.id('swap')), 'reviewing', 'waiting');
savepoint s;
select autopilot_ad_reviewed(pg_temp.id('swap'), 'approved') is null as ok;
select is((select string_agg(meta_ad_id, ',') from ad_mappings where ad_campaign_id = pg_temp.id('two') and paused), 'twoA', 'approved: the old one stops');
select pg_temp.as_owner();
select undo_autopilot_action(pg_temp.id('swap')) is null as ok;
select is((select string_agg(meta_ad_id, ',') from ad_mappings where ad_campaign_id = pg_temp.id('two') and paused), 'twoC', 'undone: the old one is back');
rollback to s;
select pg_temp.as_service();
select autopilot_ad_reviewed(pg_temp.id('swap'), 'rejected', 'Bad claim') is null as ok;
select is((select string_agg(meta_ad_id, ',') from ad_mappings where ad_campaign_id = pg_temp.id('two') and paused), 'twoC', 'refused: the old one goes on');
select is((select status || ': ' || stop_reason from ad_autopilot_plans), 'stopped: Meta rejected an ad in two', 'and autopilot stops');
select is((select count(*) from notifications where kind = 'autopilot_stopped'), (select cardinality(sysadmin_users()) + cardinality(permitted_users(pg_temp.id('mid'), 'approve_ads')))::bigint, 'the admin and the owner are told');

-- It stops by itself when the numbers can't be trusted
create or replace function pg_temp.start() returns text language plpgsql as $$
begin perform pg_temp.as_owner(); perform set_autopilot(true); perform pg_temp.as_service(); return 'on';
exception when others then perform pg_temp.as_service(); return sqlerrm; end $$;
select is(pg_temp.start(), 'on', 'started again');
update meta_assets set insights_synced_at = now() - interval '13 hours' where manufacturer_id = pg_temp.id('mid');
select is(check_autopilots(), 1, 'spend is late');
select is((select stop_reason from ad_autopilot_plans), 'Spend figures from Meta are late', 'said plainly');
select is(pg_temp.start(), 'not_ready', 'and it does not start before that is sorted out');
update meta_assets set insights_synced_at = now() where manufacturer_id = pg_temp.id('mid');
select is(pg_temp.start(), 'on', 'then it does');
update ad_wallets set low_balance_threshold_paise = balance_paise where manufacturer_id = pg_temp.id('mid');
select is(check_autopilots(), 1, 'a low wallet');
select is((select stop_reason from ad_autopilot_plans), 'The ad wallet is low', 'stops it as well');
update ad_wallets set low_balance_threshold_paise = 0 where manufacturer_id = pg_temp.id('mid');
select is(pg_temp.start(), 'on', 'topped up');
select ad_op_review(pg_temp.id('one'), 'with_issues', 'x') is null as ok;
select check_autopilots() is not null as ok;
select is((select stop_reason from ad_autopilot_plans), 'Meta rejected an ad in one', 'so does a rejected ad');
select is(pg_temp.start(), 'on', 'the owner has seen it');
insert into meta_conversion_events (manufacturer_id, prospect_id, ctwa_clid, event_name, event_key, status, created_at, sent_at)
select pg_temp.id('mid'), (select id from prospects where manufacturer_id = pg_temp.id('mid') limit 1), 'c', 'QualifiedLead', x, case when x = 'a' then 'sent' else 'failed' end,
  now() - case when x = 'a' then interval '9 days' else interval '5 hours' end, case when x = 'a' then now() - interval '9 days' end from unnest(array['a', 'b']) x;
select check_autopilots() is not null as ok;
select is((select stop_reason from ad_autopilot_plans), 'Meta has stopped getting order and lead events', 'and events that stopped');
delete from meta_conversion_events where event_key in ('a', 'b');
select is(pg_temp.start(), 'on', 'on again');
select pg_temp.as_admin();
select throws_ok(format('select sysadmin_stop_autopilot(%L, '''')', pg_temp.id('mid')), 'P0001', 'invalid_input', 'Distrik says why');
select sysadmin_stop_autopilot(pg_temp.id('mid'), 'Checking the account') is null as ok;
select pg_temp.as_service();
select is((select stop_reason from ad_autopilot_plans), 'Stopped by Distrik: Checking the account', 'and the owner reads it');
select is(pg_temp.start(), 'on', 'on');
select pg_temp.as_owner();
select is(set_autopilot(false), 'off', 'one tap stops it');
select pg_temp.as_service();
select is(enqueue_autopilots(), 0, 'and nothing is queued');

-- The week, in numbers the owner cares about
select is(autopilot_week(pg_temp.id('mid'), today_ist() - 1) ->> 'spend_paise', '1260000', 'spend');
select is(autopilot_week(pg_temp.id('mid'), today_ist() - 1) -> 'cost_per_first_order_paise', 'null'::jsonb, 'no orders: no made-up cost');
select send_autopilot_weekly() is not null as ok;
select matches((select body from notifications where kind = 'autopilot_weekly' limit 1), '^Spent ₹12,600. New customers: [0-9]+\. .*Next step: ', 'one summary');

-- Thirty days in which Meta spends 1.75 times every budget, every day. The approved month is never passed.
delete from ad_spend_daily where manufacturer_id = pg_temp.id('mid');
update ad_autopilot_plans set status = 'on', monthly_budget_paise = 4000000;
update ad_campaigns set daily_budget_paise = 100000, status = 'active' where name in ('one', 'two');
create temp table replay (d date, spent bigint, running integer);
do $$
declare v_d date := date '2027-04-01'; v_s bigint;
begin
  while v_d <= date '2027-04-30' loop
    update meta_assets set insights_synced_at = (v_d - 1 + time '23:40') at time zone 'Asia/Kolkata' where manufacturer_id = pg_temp.id('mid');
    perform autopilot_hold_month(pg_temp.id('mid'), v_d);
    insert into ad_spend_daily (ad_campaign_id, manufacturer_id, day, spend_paise, conversations_started)
    select id, manufacturer_id, v_d, ceil(daily_budget_paise * 1.75), case name when 'one' then 10 else 40 end from ad_campaigns where name in ('one', 'two') and status = 'active';
    select coalesce(sum(spend_paise), 0) into v_s from ad_spend_daily where manufacturer_id = pg_temp.id('mid');
    insert into replay select v_d, v_s, (select count(*) from ad_campaigns where name in ('one', 'two') and status = 'active');
    v_d := v_d + 1;
  end loop;
end $$;
select cmp_ok((select max(spent) from replay), '<=', 4000000::bigint, 'never past the approved budget');
select cmp_ok((select max(spent) from replay), '>=', 3600000::bigint, 'and it is used');
select is((select string_agg(c.name, ',' order by a.created_at, a.day) from ad_autopilot_actions a join ad_campaigns c on c.id = a.ad_campaign_id where a.kind = 'pause_campaign'), 'one,two', 'the dearer chats stop first');
select is(pg_temp.status('out'), 'active', 'a campaign outside the plan is not touched');
-- May: started again only with a yes, and not past the budget
insert into ad_autopilot_runs (manufacturer_id, day) values (pg_temp.id('mid'), '2027-04-30');
select autopilot_record(pg_temp.id('mid'), '2027-05-01', '[]') is not null as ok;
select is((select count(*) from ad_autopilot_actions where kind = 'resume_campaign' and status = 'suggested'), 2::bigint, 'a new month offers to start them again');
select autopilot_record(pg_temp.id('mid'), '2027-05-02', '[]') is not null as ok;
select is((select count(*) from ad_autopilot_actions where kind = 'resume_campaign'), 2::bigint, 'once');

-- What an independent test found: figures that stop coming, answers that never come, one ad among many
update ad_campaigns set status = 'active', meta_sync_pending = false, meta_sync_error = null, meta_daily_budget_paise = 100000, daily_budget_paise = 100000, meta_review_status = 'approved', starts_on = '2026-01-01' where name in ('one', 'two');
delete from ad_spend_daily where manufacturer_id = pg_temp.id('mid');
delete from ad_autopilot_actions;
update meta_assets set insights_synced_at = timestamptz '2027-04-15 12:00+05:30' where manufacturer_id = pg_temp.id('mid');
select is((autopilot_month(pg_temp.id('mid'), '2027-04-20') ->> 'reserve_paise')::bigint, 2 * 6 * 175000::bigint, 'every day without figures is counted at its worst');
select is((autopilot_month(pg_temp.id('mid'), '2027-05-02') ->> 'reserve_paise')::bigint, 2 * 2 * 175000::bigint, 'and only this month''s days');
savepoint o;
truncate replay;
do $$
declare v_d date := date '2027-04-01'; v_real bigint := 0;
begin
  while v_d <= date '2027-04-30' loop
    -- No figures from the 8th on, while Meta goes on spending 1.75 times each budget.
    if v_d < date '2027-04-08' then update meta_assets set insights_synced_at = (v_d - 1 + time '23:40') at time zone 'Asia/Kolkata' where manufacturer_id = pg_temp.id('mid'); end if;
    -- The check of the evening before. A pause is stamped with the real clock, so it is given the evening's time here.
    for i in 1..2 loop
      perform autopilot_hold_month(pg_temp.id('mid'), v_d);
      update ad_campaigns set updated_at = (v_d - 1 + time '23:40') at time zone 'Asia/Kolkata' where name in ('one', 'two') and status = 'paused' and updated_at < '2027-01-01';
    end loop;
    select v_real + coalesce(sum(ceil(daily_budget_paise * 1.75)), 0) into v_real from ad_campaigns where name in ('one', 'two') and status = 'active';
    if v_d < date '2027-04-07' then
      insert into ad_spend_daily (ad_campaign_id, manufacturer_id, day, spend_paise) select id, manufacturer_id, v_d, ceil(daily_budget_paise * 1.75) from ad_campaigns where name in ('one', 'two') and status = 'active';
    end if;
    insert into replay values (v_d, v_real, 0);
    v_d := v_d + 1;
  end loop;
end $$;
select cmp_ok((select max(spent) from replay), '<=', 4000000::bigint, 'three weeks without figures and the budget still holds');
select cmp_ok((select max(spent) from replay), '>=', 3000000::bigint, 'without stopping far too early');
rollback to o;
update meta_assets set insights_synced_at = now() where manufacturer_id = pg_temp.id('mid');
update ad_campaigns set status = 'paused', meta_sync_pending = true, meta_sync_error = 'Meta said no' where name = 'one';
select is((autopilot_month(pg_temp.id('mid')) ->> 'daily_paise')::bigint, 200000::bigint, 'a campaign Meta did not pause still counts');
select pgmq.purge_queue('ad_ops') is not null as ok;
select check_autopilots() is not null as ok;
select is((select count(*) from pgmq.q_ad_ops where message ->> 'ad_campaign_id' = pg_temp.id('one')::text), 1::bigint, 'and Meta is asked again');
update ad_campaigns set status = 'active', meta_sync_pending = false, meta_sync_error = null where name = 'one';

-- A budget move: the cut first, then the raise
update ad_autopilot_plans set status = 'on', monthly_budget_paise = 20000000, switched_on_at = now();
update ad_autopilot_actions set decided_at = now() - interval '9 days', undone_at = null where kind = 'move_budget';
select is(pg_temp.try(20000), 'done', 'moved');
select is(ad_op_load(pg_temp.id('two')) #>> '{campaign,daily_budget_paise}', '100000', 'the raise waits for the cut');
select is(ad_op_done(pg_temp.id('two'), 'activate', clock_timestamp(), 100000), 'waiting', 'and stays open');
select pgmq.purge_queue('ad_ops') is not null as ok;
select is(ad_op_done(pg_temp.id('one'), 'activate', clock_timestamp(), 80000), 'done', 'the cut is in');
select is((select count(*) from pgmq.q_ad_ops where message ->> 'ad_campaign_id' = pg_temp.id('two')::text), 1::bigint, 'then the raise goes');
select is(ad_op_load(pg_temp.id('two')) #>> '{campaign,daily_budget_paise}', '120000', 'in full');
select is(ad_op_done(pg_temp.id('two'), 'activate', clock_timestamp(), 120000), 'done', 'and is settled');

-- Reviews, ad by ad
select ad_ads_reviewed(pg_temp.id('one'), '[{"meta_ad_id": "oneA", "status": "approved"}, {"meta_ad_id": "oneB", "status": "approved"}]') is null as ok;
select is(autopilot_problem(pg_temp.id('mid')), null, 'all well');
select ad_ads_reviewed(pg_temp.id('one'), '[{"meta_ad_id": "oneB", "status": "rejected"}]') is null as ok;
select ad_op_review(pg_temp.id('one'), 'with_issues', 'x') is null as ok;
select is(check_autopilots(), 1, 'a rejected ad stops it');
select is(pg_temp.start(), 'on', 'the owner restarts it');
select ad_ads_reviewed(pg_temp.id('one'), '[{"meta_ad_id": "oneB", "status": "rejected"}]') is null as ok;
select is(check_autopilots(), 0, 'the same ad does not stop it twice');
select is((select sum(jsonb_array_length(c -> 'ads')) from jsonb_array_elements(autopilot_load(pg_temp.id('mid'), today_ist() + 1) -> 'campaigns') c where c ->> 'name' = 'one'), 1::bigint, 'a rejected image is not one of those compared');
create temp table last_one as select autopilot_record(pg_temp.id('mid'), today_ist() + 1, jsonb_build_array(pg_temp.act('pause_creative', 'one', 'oneA'))) j;
select matches((select j #>> '{skipped,0,why}' from last_one), 'only image', 'the only one really running is never paused');
select ad_ads_reviewed(pg_temp.id('one'), '[{"meta_ad_id": "oneA", "status": "rejected"}]') is null as ok;
select is(check_autopilots(), 1, 'a second rejection in the same campaign does');
select is(pg_temp.start(), 'on', 'on');

-- A swap on its way ends with the plan that allowed it
delete from ad_mappings where meta_ad_id = 'twoC';
update ad_mappings set paused = false, sync_pending = false where ad_campaign_id = pg_temp.id('two');
create or replace function pg_temp.review_swap() returns void language plpgsql as $$
begin
  delete from ad_mappings where meta_ad_id = 'twoD';
  perform pg_temp.swap(1);
  perform autopilot_ad_made((select id from ad_autopilot_actions where status = 'queued'), 'twoD', 'Creative D');
end $$;
select pg_temp.review_swap() is null as ok;
select pg_temp.as_owner();
select is((select string_agg(a ->> 'summary', ',') from jsonb_array_elements(autopilot_overview() -> 'actions') a where a ->> 'status' = 'reviewing'), 'Do replace_creative', 'not said to be done before it is');
select save_autopilot_plan((select j || '{"monthly_budget_paise": 20000000, "allowed_actions": ["replace_creative"]}' from plan)) is null as ok;
select pg_temp.as_service();
select is((select paused from ad_mappings where meta_ad_id = 'twoD'), true, 'an image no longer allowed is stopped');
update ad_autopilot_plans set creative_ids = array['00000000-0000-4000-8000-000000000001'::uuid];
select pg_temp.review_swap() is null as ok;
select ad_op_ads_synced('[{"meta_ad_id": "twoD", "paused": false, "error": "Could not start Creative D"}]') is null as ok;
select is((select string_agg(distinct status || ': ' || error, ',') from ad_autopilot_actions where new_meta_ad_id = 'twoD' and status = 'failed'), 'failed: Could not start Creative D', 'an image Meta will not start is not waited for');
select pg_temp.review_swap() is null as ok;
select pg_temp.as_owner();
select is(set_autopilot(false), 'off', 'off');
select pg_temp.as_service();
select is((select paused from ad_mappings where meta_ad_id = 'twoD'), true, 'nor does one go live after it is switched off');
select is((select count(*) from ad_autopilot_actions where status in ('queued', 'reviewing')), 0::bigint, 'nothing is left open');

-- The month: a city taken out still counts, and Resume can't pass it
insert into ad_spend_daily (ad_campaign_id, manufacturer_id, day, spend_paise) values (pg_temp.id('two'), pg_temp.id('mid'), today_ist(), 5000000);
select is(pg_temp.start(), 'on', 'on');
select pg_temp.as_owner();
select save_autopilot_plan((select j || '{"monthly_budget_paise": 5100000, "cities": ["Bhopal"]}' from plan)) is null as ok;
select is(autopilot_overview() #>> '{month,spent_paise}', '5000000', 'what Nagpur spent this month still counts');
select pg_temp.as_service();
update ad_campaigns set status = 'paused' where name = 'one';
select pg_temp.as_owner();
select throws_ok(format('select set_ad_campaign_paused(%L, false)', pg_temp.id('one')), 'P0001', 'month_budget_used', 'the Resume button keeps to the month too');
select pg_temp.as_service();
update ad_campaigns set status = 'active', updated_at = clock_timestamp() where name = 'one';
set constraints all immediate;
select is(pg_temp.status('one'), 'paused', 'started some other way, it is held at once');
set constraints all deferred;

-- A smaller budget holds from the moment it is saved
update ad_spend_daily set spend_paise = 0 where day = today_ist() and manufacturer_id = pg_temp.id('mid');
update ad_campaigns set status = 'active', meta_sync_pending = false where name in ('one', 'two');
select pg_temp.as_owner();
select save_autopilot_plan((select j || '{"monthly_budget_paise": 300000}' from plan)) is null as ok;
select pg_temp.as_service();
select is((select count(*) from autopilot_campaigns(pg_temp.id('mid')) where status = 'active') < 2, true, 'saving less pauses at once');

-- A first campaign waiting for the start: nothing can have been spent
savepoint first;
update meta_assets set insights_synced_at = null where manufacturer_id = pg_temp.id('mid');
delete from ad_spend_daily where manufacturer_id = pg_temp.id('mid');
update ad_campaigns set status = 'ended', meta_sync_pending = false, updated_at = now() - interval '40 days', meta_synced_at = now() - interval '40 days', ends_on = today_ist() - 40, starts_on = today_ist() - 60 where name in ('two', 'out');
update ad_autopilot_plans set monthly_budget_paise = 2000000;
update ad_campaigns set status = 'approved', meta_campaign_id = null, meta_launched_at = null, daily_budget_paise = 100000, starts_on = today_ist() - 14, updated_at = clock_timestamp() where name = 'one';
set constraints all immediate;
select is(pg_temp.status('one'), 'approved', 'a first campaign that starts late is not paused with nothing spent');
select check_autopilots() >= 0 as ok;
select is(pg_temp.status('one'), 'approved', 'nor by the hourly check');
update ad_campaigns set meta_campaign_id = 'm-first' where name = 'one';
select isnt((select meta_launched_at from ad_campaigns where name = 'one'), null, 'the start is dated');
rollback to first;

-- A campaign paused long ago is still paused long ago after somebody edits it
savepoint edited;
update ad_campaigns set status = 'paused', updated_at = now() - interval '8 days' where name = 'two';
update ad_campaigns set meta_sync_pending = false, meta_synced_at = now() - interval '8 days' + interval '1 minute' where name = 'two';
update meta_assets set insights_synced_at = now() - interval '55 minutes' where manufacturer_id = pg_temp.id('mid');
create temp table before_edit as select autopilot_month(pg_temp.id('mid')) as m;
update ad_campaigns set updated_at = clock_timestamp() where name = 'two';
select is((select autopilot_month(pg_temp.id('mid'))), (select m from before_edit), 'an edit to a campaign paused last week reserves nothing');
update ad_campaigns set status = 'paused_low_balance', updated_at = clock_timestamp(), meta_sync_pending = true where name = 'two';
select is((select autopilot_month(pg_temp.id('mid'))), (select m from before_edit), 'nor does pausing it for another reason');
update ad_campaigns set status = 'active', updated_at = clock_timestamp() where name = 'two';
select is((select meta_stopped_at from ad_campaigns where name = 'two'), null, 'and it is forgotten when it runs again');
rollback to edited;
-- A pause Meta has not confirmed: figures newer than the click prove nothing
savepoint unsent;
update ad_campaigns set status = 'paused', meta_sync_pending = true, meta_sync_error = null, updated_at = now() - interval '25 minutes' where name = 'two';
update meta_assets set insights_synced_at = now() - interval '20 minutes' where manufacturer_id = pg_temp.id('mid');
select ok((autopilot_month(pg_temp.id('mid')) ->> 'reserve_paise')::bigint > 0, 'a pause still on its way reserves for the time since');
rollback to unsent;

-- Late figures are late, whatever was pushed to Meta since
savepoint late;
update ad_wallets set balance_paise = 100000000, arrears_paise = 0 where manufacturer_id = pg_temp.id('mid');
update ad_campaigns set status = 'active', meta_synced_at = now() - interval '1 hour' where name = 'one';
update meta_assets set insights_synced_at = now() - interval '10 days' where manufacturer_id = pg_temp.id('mid');
select is(autopilot_problem(pg_temp.id('mid')), 'Spend figures from Meta are late', 'a recent change does not hide late figures');
rollback to late;

-- What Meta refused to stop is asked again
savepoint again;
delete from pgmq.q_ad_ops;
update ad_campaigns set status = 'active', meta_sync_pending = false, meta_sync_error = null where name = 'one';
select ad_set_ad_paused('oneB', true) is null as ok;
select ad_op_ads_synced('[{"meta_ad_id": "oneB", "paused": true, "error": "Try later"}]') is null as ok;
select is((select sync_pending from ad_mappings where meta_ad_id = 'oneB'), true, 'an image Meta did not pause stays open');
update ad_campaigns set meta_sync_pending = false where name = 'one';
delete from pgmq.q_ad_ops;
select check_autopilots() >= 0 as ok;
select isnt((select count(*) from pgmq.q_ad_ops where message ->> 'ad_campaign_id' = pg_temp.id('one')::text), 0::bigint, 'and is asked again');
insert into ad_autopilot_actions (manufacturer_id, day, kind, status, ad_campaign_id, other_campaign_id, summary, decided_at) values (pg_temp.id('mid'), today_ist(), 'move_budget', 'done', pg_temp.id('one'), pg_temp.id('two'), 'Moved it', now());
update ad_campaigns set meta_daily_budget_paise = daily_budget_paise + 100, meta_sync_pending = true, meta_sync_error = 'No' where name = 'one';
update ad_campaigns set status = 'paused', meta_sync_pending = true, meta_sync_error = 'No' where name = 'two';
delete from pgmq.q_ad_ops;
select check_autopilots() >= 0 as ok;
select isnt((select count(*) from pgmq.q_ad_ops where message ->> 'ad_campaign_id' = pg_temp.id('two')::text), 0::bigint, 'a pause never waits for a budget move');
rollback to again;

-- Suggestions and swaps don't outlive their campaign
savepoint done;
update ad_campaigns set status = 'active', meta_sync_pending = false where name = 'one';
update ad_campaigns set status = 'ended', meta_sync_pending = false where name = 'two';
insert into ad_autopilot_actions (manufacturer_id, day, kind, status, ad_campaign_id, summary) values (pg_temp.id('mid'), today_ist() - 1, 'resume_campaign', 'suggested', pg_temp.id('one'), 'Start one'),
  (pg_temp.id('mid'), today_ist(), 'replace_creative', 'reviewing', pg_temp.id('two'), 'Swap two');
select check_autopilots() >= 0 as ok;
select is((select string_agg(summary || ':' || status, ',' order by summary) from ad_autopilot_actions where summary in ('Start one', 'Swap two')), 'Start one:expired,Swap two:failed', 'nor does "start again" once it runs');
rollback to done;

-- The week: by the day it was done, and what stopped comes first
insert into ad_autopilot_actions (manufacturer_id, day, kind, status, ad_campaign_id, summary, decided_at, undone_at)
values (pg_temp.id('mid'), today_ist() - 12, 'move_budget', 'done', pg_temp.id('one'), 'Moved late', now() - interval '2 days', null),
  (pg_temp.id('mid'), today_ist() - 3, 'pause_creative', 'undone', pg_temp.id('one'), 'Paused A.', now() - interval '3 days', now());
insert into ad_autopilot_actions (manufacturer_id, day, kind, status, ad_campaign_id, summary) values (pg_temp.id('mid'), today_ist() - 20, 'suggest_city', 'suggested', pg_temp.id('one'), 'Try Sagar');
select is(autopilot_week(pg_temp.id('mid'), today_ist() - 1) -> 'changes', '["Paused A. You undid this.", "Moved late"]'::jsonb, 'changes count on the day they were made');
select pg_temp.as_admin();
select sysadmin_set_autopilot_available(false) is null as ok;
select pg_temp.as_service();
select is((select status || ': ' || stop_reason from ad_autopilot_plans), 'stopped: Distrik has closed autopilot for now', 'the owner is told when Distrik closes it');
select matches(autopilot_week(pg_temp.id('mid'), today_ist() - 1) ->> 'next_step', '^Autopilot stopped', 'and that is the next step');

select * from finish();
rollback;
