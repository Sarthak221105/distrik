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
create or replace function pg_temp.events(p_prospect uuid, p_name text) returns integer language sql as $$
  select count(*)::integer from meta_conversion_events where prospect_id = p_prospect and event_name = p_name
$$;

select plan(26);
select pg_temp.as_service();
select sysadmin_set_meta_assets('11111111-1111-4111-8111-111111111111',
  '{"waba_id": "1029384756", "dataset_id": "987654321", "page_id": "PAGE-C"}');

-- ---------------------------------------------------------------------------
-- Events from the pipeline
-- ---------------------------------------------------------------------------
create temp table ad as select ingest_inbound_message('sandbox-shakti-001', '919900077001', 'wamid.CV-1',
  'Hi, please send me rates and offers', now(), 'Ad Buyer', null, null, null, null, 'whatsapp',
  '{"source_id": "ad-unmatched-1", "source_type": "ad", "headline": "Distributor rates", "ctwa_clid": "CLID-AAA"}') as v;
create temp table plain as select ingest_inbound_message('sandbox-shakti-001', '919900077002', 'wamid.CV-2',
  'Rate kya hai?', now(), 'Walk-in Buyer') as v;
create temp table ids as select (select (v ->> 'prospect_id')::uuid from ad) as ad, (select (v ->> 'prospect_id')::uuid from plain) as plain;
grant select on ids to authenticated;

select is(pg_temp.events((select ad from ids), 'LeadSubmitted'), 1, 'a buyer from an ad is reported as a lead');
select is((select ctwa_clid || ':' || status from meta_conversion_events where prospect_id = (select ad from ids)),
  'CLID-AAA:pending', 'with the click id, waiting to be sent');
select is((select count(*)::integer from pgmq.q_meta_conversions
           where message ->> 'event_id' = (select id::text from meta_conversion_events where prospect_id = (select ad from ids))), 1,
  'and queued for meta-conversions');
select is((select count(*)::integer from meta_conversion_events where prospect_id = (select plain from ids)), 0,
  'a buyer who did not come from an ad is never reported');

select ingest_inbound_message('sandbox-shakti-001', '919900077001', 'wamid.CV-3', 'Hello again', now(), 'Ad Buyer', null, null, null,
  null, 'whatsapp', '{"source_id": "ad-unmatched-1", "source_type": "ad", "ctwa_clid": "CLID-BBB"}') is not null as again;
select is(pg_temp.events((select ad from ids), 'LeadSubmitted'), 1, 'tapping the ad again is not a second lead');

select set_stage_internal((select ad from ids), 'qualified', 'test', null) is null as q1;
select is(pg_temp.events((select ad from ids), 'QualifiedLead'), 1, 'reaching qualified is reported');
select set_stage_internal((select ad from ids), 'engaged', 'test', null) is null as back;
select set_stage_internal((select ad from ids), 'qualified', 'test', null) is null as q2;
select is(pg_temp.events((select ad from ids), 'QualifiedLead'), 1, 'once per buyer');
select set_stage_internal((select plain from ids), 'qualified', 'test', null) is null as q3;
select is((select count(*)::integer from meta_conversion_events where prospect_id = (select plain from ids)), 0,
  'not for buyers from elsewhere');

-- Purchase orders that arrived as WhatsApp messages.
insert into purchase_orders (id, manufacturer_id, prospect_id, message_id, file_path)
select v.id, '11111111-1111-4111-8111-111111111111', (select ad from ids), (select m.id from messages m where m.provider_message_id = v.wamid), 'x/po.pdf'
from (values ('cccccccc-0000-4000-8000-000000000001'::uuid, 'wamid.CV-1'), ('cccccccc-0000-4000-8000-000000000002', 'wamid.CV-3')) v(id, wamid);
insert into orders (manufacturer_id, prospect_id, number, total_paise, po_id)
values ('11111111-1111-4111-8111-111111111111', (select ad from ids), 'CV-ORD-1', 1234550, 'cccccccc-0000-4000-8000-000000000001'),
       ('11111111-1111-4111-8111-111111111111', (select ad from ids), 'CV-ORD-2', 500000, 'cccccccc-0000-4000-8000-000000000002'),
       ('11111111-1111-4111-8111-111111111111', (select plain from ids), 'CV-ORD-3', 700000, null);
select is(pg_temp.events((select ad from ids), 'Purchase'), 2, 'every order from the WhatsApp thread is a purchase');
select is((select sum(value_paise)::bigint from meta_conversion_events where event_name = 'Purchase'), 1734550::bigint,
  'with its value');
select ok((select bool_and(event_key = 'order:' || order_id) from meta_conversion_events where event_name = 'Purchase'),
  'keyed by order, so Meta never gets one twice');

-- ---------------------------------------------------------------------------
-- The worker
-- ---------------------------------------------------------------------------
create temp table ev as select id from meta_conversion_events where event_name = 'LeadSubmitted' and prospect_id = (select ad from ids);
select is(conversion_event_load((select id from ev)) ->> 'dataset_id', '987654321', 'the worker gets the dataset');
select is(conversion_event_load((select id from ev)) ->> 'waba_id', '1029384756', 'and the WhatsApp Business Account');
select conversion_event_result((select id from ev), 'sent', null, '{"events_received": 1}') is null as sent;
select is((select status from meta_conversion_events where id = (select id from ev)), 'sent', 'a sent event is marked');
select is(conversion_event_load((select id from ev)) ->> 'send', 'false', 'and never sent again');
select conversion_event_result((select id from ev), 'failed', 'late retry') is null as late;
select is((select status from meta_conversion_events where id = (select id from ev)), 'sent', 'a late failure does not undo it');

-- ---------------------------------------------------------------------------
-- Lead source comparison
-- ---------------------------------------------------------------------------
select pg_temp.as_owner();
create temp table lsp as select * from lead_source_performance(current_date - 3650, current_date);
select is((select leads::integer || '/' || customers || '/' || orders || '/' || revenue_paise from lsp where channel = 'ctwa_ad'),
  '1/1/2/1734550', 'ad leads: one buyer, two orders, their revenue');
select is((select cost_paise from lsp where channel = 'ctwa_ad'), 0::bigint, 'ad cost is the wallet charge (none yet)');
select is((select leads::integer || '/' || customers from lsp where channel = 'whatsapp_inbound'), '1/1',
  'buyers who wrote directly are their own channel');
select is((select cost_paise from lsp where channel = 'whatsapp_inbound'), null, 'with no cost');
select ok((select median_first_response_minutes is null from lsp where channel = 'csv_upload'),
  'no response time for leads Distrik went to');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003', 'rep', '11111111-1111-4111-8111-111111111111');
select ok((select coalesce(sum(leads), 0) from lead_source_performance(current_date - 3650, current_date))
          < (select sum(leads) from lsp), 'a rep sees only their own leads');

-- ---------------------------------------------------------------------------
-- Isolation and privileges
-- ---------------------------------------------------------------------------
select is((select count(*)::integer from meta_conversion_events), 0, 'reps do not see conversion events');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000006', 'owner', '22222222-2222-4222-8222-222222222222');
select is((select count(*)::integer from meta_conversion_events), 0, 'another manufacturer sees none');
select throws_ok($$ select conversion_event_load((select id from meta_conversion_events limit 1)) $$, '42501', null,
  'signed in users cannot load events for sending');
select pg_temp.as_admin();
select is((select sent_30d::integer || '/' || pending from sysadmin_conversion_stats()
           where manufacturer_id = '11111111-1111-4111-8111-111111111111'), '1/3', 'the system admin sees counts');

select * from finish();
rollback;
