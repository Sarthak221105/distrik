begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

create or replace function pg_temp.as_user(p_user uuid, p_role text, p_mid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated',
    'app_role', p_role, 'manufacturer_id', p_mid)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create or replace function pg_temp.as_postgres() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;

select plan(10);

select pg_temp.as_postgres();
create temp table job as select pgmq.send('score', '{"dead_letter_test": true}') as id;
grant select on job to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- A job with attempts left stays on its queue
-- ---------------------------------------------------------------------------
select set_config('role', 'service_role', true);
select is(queue_retry('score', (select id from job), 4, 'boom'), 'retrying', 'a job with attempts left is retried');
select pg_temp.as_postgres();
select is((select count(*) from pgmq.q_score where msg_id = (select id from job)), 1::bigint, 'it stays on the queue');
select is((select count(*) from notifications where dedupe_key = 'dead:score:' || (select id from job)), 0::bigint, 'and nobody is alerted');

-- ---------------------------------------------------------------------------
-- An exhausted job is archived and every system admin is alerted
-- ---------------------------------------------------------------------------
select set_config('role', 'service_role', true);
select is(queue_retry('score', (select id from job), 5, 'boom'), 'archived', 'a job without attempts left is archived');
select pg_temp.as_postgres();
select is((select count(*) from pgmq.q_score where msg_id = (select id from job)), 0::bigint, 'it leaves the queue');
select is((select count(*) from pgmq.a_score where msg_id = (select id from job)), 1::bigint, 'and is kept as a dead letter');
select set_eq(
  $$select user_id from notifications where dedupe_key = 'dead:score:' || (select id from job)$$,
  $$select unnest(sysadmin_users())$$,
  'only the system admins are alerted, once each');

select pg_temp.as_user('a0000000-0000-4000-8000-000000000004', 'system_admin', null);
select results_eq(
  $$select kind, title, body, link from notifications where dedupe_key = 'dead:score:' || (select id from job)$$,
  $$values ('dead_letter', 'Dead letter in score', 'boom', '/system/health')$$,
  'the alert says what failed and links to the Health page');

-- ---------------------------------------------------------------------------
-- Only the workers can call it
-- ---------------------------------------------------------------------------
select throws_ok($$select queue_retry('score', 1, 5)$$, '42501', null, 'a signed-in user cannot call it, not even a system admin');
select pg_temp.as_postgres();
select ok((select p.prosecdef and p.proconfig @> array['search_path=public'] from pg_proc p
  where p.oid = 'public.queue_retry(text, bigint, integer, text, integer)'::regprocedure),
  'it runs as its owner with a fixed search path');

select * from finish();
rollback;
