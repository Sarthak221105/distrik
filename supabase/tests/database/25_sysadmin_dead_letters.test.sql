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

select plan(11);

-- One dead letter on every queue, archived one minute apart in queue name order, plus two older
-- ones on 'ingest'. The dates are in the future so rows that already exist never come first.
select pg_temp.as_service();
create temp table expected (queue_name text primary key, msg_id bigint, archived_at timestamptz);
grant select on expected to authenticated;
do $$
declare
  q record;
  v_id bigint;
  v_at timestamptz;
begin
  for q in select l.queue_name as name, row_number() over (order by l.queue_name) as n from pgmq.list_queues() l loop
    v_id := pgmq.send(q.name, jsonb_build_object('dead_letter_test', q.name));
    perform pgmq.archive(q.name, v_id);
    v_at := now() + interval '1 day' - q.n * interval '1 minute';
    execute format('update pgmq.%I set archived_at = $1 where msg_id = $2', 'a_' || q.name) using v_at, v_id;
    insert into expected values (q.name, v_id, v_at);
  end loop;
  for i in 1..2 loop
    v_id := pgmq.send('ingest', jsonb_build_object('dead_letter_test', 'older ' || i));
    perform pgmq.archive('ingest', v_id);
    update pgmq.a_ingest set archived_at = now() + interval '1 hour' - i * interval '1 minute' where msg_id = v_id;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- A system admin reads dead letters from every queue
-- ---------------------------------------------------------------------------
select pg_temp.as_admin();
select lives_ok($$select * from sysadmin_dead_letters(50)$$, 'a system admin can list dead letters');
select results_eq(
  $$select d.queue_name, d.msg_id from sysadmin_dead_letters(1000) d where d.message ->> 'dead_letter_test' = d.queue_name order by 1$$,
  $$select e.queue_name, e.msg_id from expected e order by 1$$,
  'every queue is included, under its own name');
select results_eq(
  $$select d.read_ct, d.archived_at, d.message from sysadmin_dead_letters(1) d$$,
  $$select 0, e.archived_at, jsonb_build_object('dead_letter_test', e.queue_name) from expected e order by e.archived_at desc limit 1$$,
  'a row carries its reads, archive time and payload');

-- ---------------------------------------------------------------------------
-- The limit covers all queues together, newest first
-- ---------------------------------------------------------------------------
select is((select count(*) from sysadmin_dead_letters(3)), 3::bigint, 'the limit covers all queues together, not each queue');
select results_eq(
  $$select d.queue_name, d.msg_id from sysadmin_dead_letters(3) d$$,
  $$select e.queue_name, e.msg_id from expected e order by e.archived_at desc limit 3$$,
  'and keeps the newest, in order');
select is((select count(*) from sysadmin_dead_letters(0)), 1::bigint, 'a limit below one is raised to one');
select lives_ok($$select * from sysadmin_dead_letters(null)$$, 'an empty limit falls back to the default');

-- ---------------------------------------------------------------------------
-- Nobody else reads them
-- ---------------------------------------------------------------------------
select pg_temp.as_owner();
select throws_ok($$select * from sysadmin_dead_letters(50)$$, 'P0001', 'forbidden', 'an owner gets forbidden');
select pg_temp.as_service();
select set_config('role', 'anon', true);
select throws_ok($$select * from sysadmin_dead_letters(50)$$, 'P0001', 'forbidden', 'a visitor who is not signed in gets forbidden');
select pg_temp.as_service();

-- ---------------------------------------------------------------------------
-- The definition keeps its security settings
-- ---------------------------------------------------------------------------
select is_definer('public', 'sysadmin_dead_letters', array['integer'], 'it runs as its owner');
select ok((select p.proconfig @> array['search_path=public'] from pg_proc p where p.oid = 'public.sysadmin_dead_letters(integer)'::regprocedure),
  'with a fixed search path');

select * from finish();
rollback;
