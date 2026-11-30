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
create or replace function pg_temp.as_head() returns void language sql as $$
  select pg_temp.as_user('a0000000-0000-4000-8000-000000000002', 'sales_head', '11111111-1111-4111-8111-111111111111')
$$;
create or replace function pg_temp.as_rep(p_n integer) returns void language sql as $$
  select pg_temp.as_user(case when p_n = 1 then 'a0000000-0000-4000-8000-000000000003'
    else 'a0000000-0000-4000-8000-000000000005' end::uuid, 'rep', '11111111-1111-4111-8111-111111111111')
$$;
create or replace function pg_temp.as_kaveri() returns void language sql as $$
  select pg_temp.as_user('a0000000-0000-4000-8000-000000000006', 'owner', '22222222-2222-4222-8222-222222222222')
$$;
create or replace function pg_temp.as_admin() returns void language sql as $$
  select pg_temp.as_user('a0000000-0000-4000-8000-000000000004', 'system_admin', null)
$$;
create or replace function pg_temp.lead(p_id text, p_mobile text, p_name text default 'Gupta Traders') returns jsonb language sql as $$
  select jsonb_build_object('query_id', p_id, 'query_type', 'W', 'query_time', '2026-11-30 10:15:00',
    'name', 'Rakesh Gupta', 'mobile', p_mobile, 'email', lower(p_id) || '@example.com', 'company', p_name,
    'city', 'bhopal', 'state', 'Madhya Pradesh', 'country_iso', 'IN', 'product', 'Garam masala 100g',
    'message', 'Need distributor rates for 50 cartons a month')
$$;

select plan(48);

-- ---------------------------------------------------------------------------
-- Connect (pull): the key goes to Vault, never to a readable table
-- ---------------------------------------------------------------------------
select pg_temp.as_head();
select throws_ok($$ select indiamart_connect_pull('ABCDEFGHIJKLMNOPQRSTUV1234') $$, 'P0001', 'forbidden',
  'a sales head cannot connect IndiaMART');
select pg_temp.as_owner();
select throws_ok($$ select indiamart_connect_pull('short') $$, 'P0001', 'invalid_key', 'a malformed key is refused');
select is(indiamart_connect_pull('ABCDEFGHIJKLMNOPQRSTUV1234') ->> 'key_hint', '1234', 'the owner connects with a CRM key');
select is((select key_ref from indiamart_connections), 'indiamart_key_' || replace('11111111-1111-4111-8111-111111111111', '-', ''),
  'the connection names the Vault secret');
select ok(not exists (select 1 from indiamart_connections where key_ref like '%ABCDEFGH%' or key_hint like '%ABCD%'),
  'the key itself is not in the table');
select throws_ok($$ select * from vault.decrypted_secrets $$, '42501', null, 'the owner cannot read Vault');

select pg_temp.as_service();
select is((select decrypted_secret from vault.decrypted_secrets where name = 'indiamart_key_' || replace('11111111-1111-4111-8111-111111111111', '-', '')),
  'ABCDEFGHIJKLMNOPQRSTUV1234', 'the key is in Vault');
select is((select count(*)::integer from pgmq.q_indiamart_pull), 1, 'the first pull is queued at once');
select is((select count(*)::integer from lead_sources where kind = 'indiamart'
           and manufacturer_id = '11111111-1111-4111-8111-111111111111'), 1, 'an IndiaMART lead source is created');
select is((select kind from campaigns c join indiamart_connections i on i.campaign_id = c.id), 'inbound',
  'with an inbound campaign');

-- Pull load and the 5 minute guard
select is(indiamart_pull_load('11111111-1111-4111-8111-111111111111') ->> 'key', 'ABCDEFGHIJKLMNOPQRSTUV1234',
  'the worker gets the key');
select is(indiamart_pull_load('11111111-1111-4111-8111-111111111111') ->> 'reason', 'too_soon',
  'a second pull within 5 minutes is refused');
select is(enqueue_indiamart_pulls(), 0, 'cron does not queue a pull that just ran');
update indiamart_connections set last_attempt_at = now() - interval '6 minutes';
delete from pgmq.q_indiamart_pull;
select is(enqueue_indiamart_pulls(), 1, 'cron queues the next pull after 5.5 minutes');
select is(enqueue_indiamart_pulls(), 0, 'and not twice');

select indiamart_record_pull('11111111-1111-4111-8111-111111111111', 'ok', '2026-11-30 10:00+05:30') is not null as recorded;
select is((select status from indiamart_connections), 'active', 'a good pull makes the connection active');
select is((select last_pulled_at from indiamart_connections), '2026-11-30 10:00+05:30'::timestamptz,
  'and moves the window');

-- ---------------------------------------------------------------------------
-- Ingest
-- ---------------------------------------------------------------------------
create temp table r as select ingest_indiamart_enquiry('11111111-1111-4111-8111-111111111111',
  pg_temp.lead('IM-1001', '+91-9876500001'), '{"UNIQUE_QUERY_ID": "IM-1001"}', 'pull') as v;
grant select on r to authenticated;
select is((select v ->> 'new_prospect' from r), 'true', 'an enquiry creates a prospect');
select is((select first_source || ':' || stage || ':' || review_status || ':' || city from prospects
           where id = (select (v ->> 'prospect_id')::uuid from r)), 'indiamart:new:approved:Bhopal',
  'marked IndiaMART, stage new, in Bhopal');
select is((select phone_e164 from contacts where id = (select (v ->> 'contact_id')::uuid from r)), '+919876500001',
  'with the phone normalised');
select is(consent_status_for((select (v ->> 'contact_id')::uuid from r))::text, 'none', 'consent stays none');
select is((select is_first_touch from prospect_attributions where external_id = 'IM-1001'), true,
  'the attribution is the first touch');
select ok((select assigned_rep_id is not null from prospects where id = (select (v ->> 'prospect_id')::uuid from r)),
  'a rep is assigned');
select ok((select due_at between now() + interval '9 minutes' and now() + interval '11 minutes' and status = 'open'
           and assigned_to = (select assigned_rep_id from prospects where id = t.prospect_id)
           from rep_tasks t where prospect_id = (select (v ->> 'prospect_id')::uuid from r)),
  'the assigned rep gets a call task due in 10 minutes');
select is((select count(*)::integer from notifications where kind = 'indiamart_enquiry'), 1, 'and a notification');

select is(ingest_indiamart_enquiry('11111111-1111-4111-8111-111111111111',
  pg_temp.lead('IM-1001', '+91-9876500001'), null, 'push') ->> 'duplicate', 'true',
  'the same enquiry again (push after pull) is a duplicate');
select is((select count(*)::integer from prospect_attributions where kind = 'indiamart'), 1, 'one attribution');

select is(ingest_indiamart_enquiry('11111111-1111-4111-8111-111111111111',
  pg_temp.lead('IM-1002', '9876500001', 'Gupta Traders (2)'), null, 'push') ->> 'prospect_id',
  (select v ->> 'prospect_id' from r), 'a second enquiry from the same phone joins the same prospect');
select is((select count(*)::integer from rep_tasks where status = 'open'), 1, 'without a second open call task');
select is((select is_first_touch from prospect_attributions where external_id = 'IM-1002'), false,
  'and is not the first touch');

-- The consent gate still blocks every message
insert into conversations (manufacturer_id, prospect_id, contact_id)
select '11111111-1111-4111-8111-111111111111', (v ->> 'prospect_id')::uuid, (v ->> 'contact_id')::uuid from r;
select pg_temp.as_owner();
select throws_ok($$ select send_human_message((select id from conversations
  where contact_id = (select (v ->> 'contact_id')::uuid from r)), 'Hello') $$, 'P0001', 'consent_required',
  'nobody can message an IndiaMART buyer who has not written on WhatsApp');

-- The buyer writes on WhatsApp: the task closes and the AI takes over
select pg_temp.as_service();
select is((ingest_inbound_message('sandbox-shakti-001', '919876500001', 'wamid.IM-1', 'Hi, ref from IndiaMART', now(), 'Rakesh')
  ->> 'prospect_id'), (select v ->> 'prospect_id' from r), 'the WhatsApp message joins the IndiaMART prospect');
select is((select closed_reason from rep_tasks where prospect_id = (select (v ->> 'prospect_id')::uuid from r)),
  'buyer_wrote', 'the call task closes');

-- A logged call closes the task
create temp table r2 as select ingest_indiamart_enquiry('11111111-1111-4111-8111-111111111111',
  pg_temp.lead('IM-1003', '+91-9876500003', 'Sharma Stores'), null, 'pull') as v;
grant select on r2 to authenticated;
select pg_temp.as_rep(case when (select assigned_rep_id from prospects where id = (select (v ->> 'prospect_id')::uuid from r2))
  = 'a0000000-0000-4000-8000-000000000003' then 2 else 1 end);
select is((select count(*)::integer from rep_tasks where prospect_id = (select (v ->> 'prospect_id')::uuid from r2)), 0,
  'another rep does not see the task');
select pg_temp.as_service();
select pg_temp.as_user((select assigned_rep_id from prospects where id = (select (v ->> 'prospect_id')::uuid from r2)), 'rep',
  '11111111-1111-4111-8111-111111111111');
select is((select count(*)::integer from rep_tasks where prospect_id = (select (v ->> 'prospect_id')::uuid from r2)), 1,
  'the assigned rep sees it');
select log_prospect_event((select (v ->> 'prospect_id')::uuid from r2), 'call_log', 'Spoke to him',
  '{"outcome": "connected"}');
select is((select closed_reason from rep_tasks where prospect_id = (select (v ->> 'prospect_id')::uuid from r2)),
  'call_logged', 'logging the call closes the task');

-- Escalation
select pg_temp.as_service();
select ingest_indiamart_enquiry('11111111-1111-4111-8111-111111111111', pg_temp.lead('IM-1004', '+91-9876500004', 'Late Call'),
  null, 'pull');
update rep_tasks set due_at = now() - interval '1 minute' where status = 'open';
select is(escalate_overdue_rep_tasks(), 1, 'an overdue call is escalated');
select is(escalate_overdue_rep_tasks(), 0, 'once');
select ok(exists (select 1 from notifications where kind = 'rep_task_overdue'
  and user_id = 'a0000000-0000-4000-8000-000000000001'), 'to the owner');

-- ---------------------------------------------------------------------------
-- Errors and push
-- ---------------------------------------------------------------------------
select indiamart_record_pull('11111111-1111-4111-8111-111111111111', 'expired_key', null, 'Invalid key') is not null as recorded;
select is((select status from indiamart_connections), 'expired_key', 'a rejected key stops the pulls');
select ok(exists (select 1 from notifications where kind = 'indiamart_key_expired'
  and user_id = 'a0000000-0000-4000-8000-000000000001'), 'and tells the owner');

select pg_temp.as_owner();
create temp table push as select indiamart_connect_push() ->> 'token' as token;
grant select on push to authenticated;
select pg_temp.as_service();
select is(indiamart_resolve_push(encode(extensions.digest((select token from push), 'sha256'), 'hex')),
  '11111111-1111-4111-8111-111111111111'::uuid, 'the webhook secret resolves to the manufacturer');
select is((select count(*)::integer from vault.secrets where name like 'indiamart_key_%'), 0,
  'switching to push removes the pull key from Vault');
select pg_temp.as_owner();
select indiamart_disconnect();
select pg_temp.as_service();
select is(indiamart_resolve_push(encode(extensions.digest((select token from push), 'sha256'), 'hex')), null,
  'after disconnecting the URL stops working');

-- ---------------------------------------------------------------------------
-- Isolation and privileges
-- ---------------------------------------------------------------------------
select pg_temp.as_kaveri();
select is((select count(*)::integer from indiamart_connections) + (select count(*)::integer from rep_tasks), 0,
  'another manufacturer sees nothing');
select pg_temp.as_owner();
select throws_ok($$ select count(*) from integration_events $$, '42501', null, 'raw payloads are not readable');
select throws_ok($$ select ingest_indiamart_enquiry('11111111-1111-4111-8111-111111111111', '{"query_id": "X"}') $$,
  '42501', null, 'signed in users cannot ingest');
select pg_temp.as_admin();
select is((select leads_total from sysadmin_integrations() where manufacturer_id = '11111111-1111-4111-8111-111111111111'), 4,
  'the system admin sees counts');

select * from finish();
rollback;
