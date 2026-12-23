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
-- What the ledger charged for a campaign, day and kind (from the balance or into arrears).
create or replace function pg_temp.charged(p_campaign uuid, p_day date, p_kind text) returns bigint language sql as $$
  select coalesce(sum(-amount_paise + arrears_delta_paise), 0)::bigint from ad_wallet_ledger
  where ad_campaign_id = p_campaign and day = p_day and kind = p_kind
$$;

select plan(47);
select pg_temp.as_service();

create temp table k (key text primary key, v uuid);
grant select, insert on k to authenticated;
insert into k values ('template', sysadmin_upsert_ad_template(null, jsonb_build_object(
  'name', 'Kirana rates', 'headline', 'Distributor rates', 'body', 'Margins that work',
  'prefilled_text', 'Hi, please send me rates and offers', 'consent_phrase', 'send me rates and offers', 'status', 'active')));
select sysadmin_set_meta_assets('11111111-1111-4111-8111-111111111111', '{"page_id": "PAGE-1", "ad_account_id": "act_111"}');
insert into k values ('c1', sysadmin_propose_ad_campaign('11111111-1111-4111-8111-111111111111',
  (select v from k where key = 'template'),
  array[(select id from products where manufacturer_id = '11111111-1111-4111-8111-111111111111' and status = 'active' limit 1)],
  'Bhopal', 100000));
insert into k values ('c2', sysadmin_propose_ad_campaign('11111111-1111-4111-8111-111111111111',
  (select v from k where key = 'template'),
  array[(select id from products where manufacturer_id = '11111111-1111-4111-8111-111111111111' and status = 'active' limit 1)],
  'Indore', 600000));

-- ---------------------------------------------------------------------------
-- Top up and approval with the budget guard
-- ---------------------------------------------------------------------------
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'owner', '11111111-1111-4111-8111-111111111111');
select throws_ok($$ select decide_ad_campaign((select v from k where key = 'c1'), 'approve') $$,
  'P0001', 'insufficient_balance', 'an empty wallet cannot back a campaign');
select throws_ok($$ select wallet_top_up('11111111-1111-4111-8111-111111111111', 1000000, 'UTR1', 'HDFC ...1234') $$,
  'P0001', 'forbidden', 'a manufacturer cannot credit its own wallet');

select pg_temp.as_service();
create temp table t1 as select wallet_top_up('11111111-1111-4111-8111-111111111111', 1000000, 'UTR1', 'HDFC ...1234') as j;
grant select on t1 to authenticated;
select matches((select j ->> 'receipt_no' from t1), '^DAW-\d{4}-\d{6}$', 'each top up gets a receipt number');
select is((select balance_paise from ad_wallets where manufacturer_id = '11111111-1111-4111-8111-111111111111'),
  1000000::bigint, 'the top up credits the wallet');
select throws_ok($$ select wallet_top_up('11111111-1111-4111-8111-111111111111', 5000, 'UTR1', 'HDFC ...1234') $$,
  'P0001', 'duplicate_reference', 'the same payment reference cannot be recorded twice');

select pg_temp.as_user('a0000000-0000-4000-8000-000000000002', 'sales_head', '11111111-1111-4111-8111-111111111111');
select throws_ok($$ select decide_ad_campaign((select v from k where key = 'c1'), 'approve') $$,
  'P0001', 'forbidden', 'a sales head without approve_ads cannot approve ads');

select pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'owner', '11111111-1111-4111-8111-111111111111');
select is(decide_ad_campaign((select v from k where key = 'c1'), 'approve'), 'approved',
  'the owner approves when the wallet covers 1.75 days of budget');
select pg_temp.as_service();
select ok((select meta_sync_pending from ad_campaigns where id = (select v from k where key = 'c1')),
  'the approval waits to be pushed to Meta');
update ad_campaigns set status = 'active', meta_sync_pending = false where id = (select v from k where key = 'c1');

select pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'owner', '11111111-1111-4111-8111-111111111111');
select throws_ok($$ select decide_ad_campaign((select v from k where key = 'c2'), 'approve') $$,
  'P0001', 'insufficient_balance', 'a second campaign beyond the wallet is blocked');
select throws_ok($$ select request_ad_change((select v from k where key = 'c1'), '{"daily_budget_paise": 900000}') $$,
  'P0001', 'insufficient_balance', 'a budget raise beyond the wallet is blocked');

-- ---------------------------------------------------------------------------
-- Spend and revisions: the total charged always equals Meta's latest figure
-- ---------------------------------------------------------------------------
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'owner', '11111111-1111-4111-8111-111111111111');
select throws_ok($$ select record_ad_spend((select v from k where key = 'c1'), (current_date - 12), 50000) $$,
  '42501', null, 'a manufacturer cannot record spend');

select pg_temp.as_service();
select is((record_ad_spend((select v from k where key = 'c1'), (current_date - 12), 50000) ->> 'charged')::bigint, 57080::bigint,
  'spend 500 + 12% fee + 18% GST on the fee');
select is((record_ad_spend((select v from k where key = 'c1'), (current_date - 12), 50000) ->> 'charged')::bigint, 0::bigint,
  'replaying the same figure charges nothing');
select is((select count(*) from ad_wallet_ledger where ad_campaign_id = (select v from k where key = 'c1'))::int, 3,
  'and writes no new rows');

select record_ad_spend((select v from k where key = 'c1'), (current_date - 12), 80000);
select is(pg_temp.charged((select v from k where key = 'c1'), (current_date - 12), 'spend'), 80000::bigint,
  'after a revision up the spend charged equals the new figure');
select is(pg_temp.charged((select v from k where key = 'c1'), (current_date - 12), 'fee'), 9600::bigint, 'the fee follows it');
select is(pg_temp.charged((select v from k where key = 'c1'), (current_date - 12), 'fee_gst'), 1728::bigint, 'and the GST');

select record_ad_spend((select v from k where key = 'c1'), (current_date - 12), 30000);
select is(pg_temp.charged((select v from k where key = 'c1'), (current_date - 12), 'spend'), 30000::bigint,
  'after a revision down the spend charged equals the new figure');
select is(pg_temp.charged((select v from k where key = 'c1'), (current_date - 12), 'fee') +
          pg_temp.charged((select v from k where key = 'c1'), (current_date - 12), 'fee_gst'), 4248::bigint,
  'fee and GST are credited back too');
select is((select debited_paise from ad_spend_daily where ad_campaign_id = (select v from k where key = 'c1')
           and day = (current_date - 12)), 30000::bigint, 'the day records what was charged');
select is((select balance_paise from ad_wallets where manufacturer_id = '11111111-1111-4111-8111-111111111111'),
  965752::bigint, 'the balance is 10,000 less 342.48');
select is((select max(revision) from ad_wallet_ledger where ad_campaign_id = (select v from k where key = 'c1')
           and kind = 'spend'), 3, 'each revision is a new set of rows');

select throws_ok($$ update ad_wallet_ledger set amount_paise = 0 where kind = 'top_up' $$,
  'P0001', 'ledger_immutable', 'ledger rows cannot be changed');
select throws_ok($$ delete from ad_wallet_ledger where kind = 'spend' $$,
  'P0001', 'ledger_immutable', 'ledger rows cannot be deleted');

-- ---------------------------------------------------------------------------
-- Arrears: the balance never goes negative; campaigns pause
-- ---------------------------------------------------------------------------
select record_ad_spend((select v from k where key = 'c1'), (current_date - 11), 2000000);
select is((select balance_paise from ad_wallets where manufacturer_id = '11111111-1111-4111-8111-111111111111'),
  0::bigint, 'the balance stops at zero');
select is((select arrears_paise from ad_wallets where manufacturer_id = '11111111-1111-4111-8111-111111111111'),
  1317448::bigint, 'the rest is arrears');
select is(pg_temp.charged((select v from k where key = 'c1'), (current_date - 11), 'spend'), 2000000::bigint,
  'the full spend is still charged');
select is((select status from ad_campaigns where id = (select v from k where key = 'c1')), 'paused_low_balance',
  'the campaign pauses');
select ok((select meta_sync_pending from ad_campaigns where id = (select v from k where key = 'c1')),
  'and the pause waits to be pushed to Meta');
select ok(exists (select 1 from notifications where kind = 'ads_paused_low_balance'
                  and user_id = 'a0000000-0000-4000-8000-000000000001'), 'the owner is told');

select pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'owner', '11111111-1111-4111-8111-111111111111');
select throws_ok($$ select decide_ad_campaign((select v from k where key = 'c2'), 'approve') $$,
  'P0001', 'arrears_due', 'nothing new is approved while arrears are due');

select pg_temp.as_service();
select is((wallet_top_up('11111111-1111-4111-8111-111111111111', 5000000, 'UTR2', 'HDFC ...1234')
           ->> 'arrears_settled_paise')::bigint, 1317448::bigint, 'a top up pays the arrears first');
select is((select balance_paise || '/' || arrears_paise from ad_wallets
           where manufacturer_id = '11111111-1111-4111-8111-111111111111'), '3682552/0', 'and the rest is balance');
-- Not launched on Meta yet, so it resumes as approved (it would be active once on Meta).
select is((select status from ad_campaigns where id = (select v from k where key = 'c1')), 'approved',
  'the paused campaign resumes');

-- ---------------------------------------------------------------------------
-- Refunds: only to the source account, never more than the top up
-- ---------------------------------------------------------------------------
select throws_ok($$ select wallet_refund('11111111-1111-4111-8111-111111111111', (select (j ->> 'ledger_id')::uuid from t1),
  1000001, 'Closing the account') $$, 'P0001', 'refund_too_large', 'a refund cannot exceed its top up');
select is((wallet_refund('11111111-1111-4111-8111-111111111111', (select (j ->> 'ledger_id')::uuid from t1), 100000,
  'Partial refund on request') ->> 'refunded_to'), 'HDFC ...1234', 'a refund goes back to the source account');
select throws_ok($$ select wallet_refund('11111111-1111-4111-8111-111111111111',
  (select id from ad_wallet_ledger where kind = 'spend' limit 1), 100, 'Refund a spend row') $$,
  'P0001', 'not_found', 'only a top up can be refunded');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and (p.proname ilike '%transfer%' or p.proname ilike '%withdraw%'))::int, 0,
  'there is no transfer or withdrawal function');
select ok((select bool_and(balance_after >= 0 and arrears_after >= 0) from ad_wallet_ledger),
  'no ledger row ever left a negative balance');

-- ---------------------------------------------------------------------------
-- Who sees what
-- ---------------------------------------------------------------------------
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'owner', '11111111-1111-4111-8111-111111111111');
select ok((select count(*) from ad_wallet_ledger)::int > 0, 'the owner reads the ledger');
select is((wallet_projection() ->> 'balance_paise')::bigint, 3582552::bigint, 'the owner sees the balance');
select lives_ok($$ select request_wallet_top_up(500000, 'NEFT tomorrow') $$, 'the owner can ask to top up');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003', 'rep', '11111111-1111-4111-8111-111111111111');
select is((select count(*) from ad_wallets)::int, 0, 'a rep does not see the wallet');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000006', 'owner', '22222222-2222-4222-8222-222222222222');
select is((select count(*) from ad_wallet_ledger)::int + (select count(*) from ad_campaigns)::int, 0,
  'another tenant sees nothing');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000004', 'system_admin', null);
select is((select count(*) from ad_wallets)::int, 0, 'the system admin has no direct read on wallets');
select is((select balance_paise from sysadmin_wallets() where manufacturer_id = '11111111-1111-4111-8111-111111111111'),
  3582552::bigint, 'the console reads balances through its function');
select is((select spend_30d_paise from sysadmin_ads_overview() where ad_campaign_id = (select v from k where key = 'c1')),
  2030000::bigint, 'the ads overview sums the last 30 days of spend');

select * from finish();
rollback;
