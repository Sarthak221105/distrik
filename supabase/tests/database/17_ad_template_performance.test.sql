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
-- A campaign of p_template for a tenant that spent p_spend over a day with p_conv conversations.
create or replace function pg_temp.spent(p_mid uuid, p_template uuid, p_spend bigint, p_conv integer) returns uuid language plpgsql as $$
declare v uuid;
begin
  v := sysadmin_propose_ad_campaign(p_mid, p_template,
    array[(select id from products where manufacturer_id = p_mid and status = 'active' order by name limit 1)], 'Pune', 100000);
  update ad_campaigns set status = 'active' where id = v;
  perform record_ad_spend(v, (now() at time zone 'Asia/Kolkata')::date - 1, p_spend, 0, 0, p_conv);
  return v;
end $$;

select plan(14);

create temp table k (key text primary key, v uuid);
grant select, insert on k to authenticated;
create temp table ctx (j jsonb);
grant select, insert on ctx to authenticated;

select pg_temp.as_service();
select sysadmin_set_meta_assets('11111111-1111-4111-8111-111111111111', '{"page_id": "P1", "ad_account_id": "act_1"}');
select sysadmin_set_meta_assets('22222222-2222-4222-8222-222222222222', '{"page_id": "P2", "ad_account_id": "act_2"}');
select pg_temp.as_admin();
insert into k values ('cheap', sysadmin_upsert_ad_template(null, jsonb_build_object(
  'name', 'Perf cheap', 'goal', 'distributors', 'headline', 'Distributors wanted', 'body', 'Join {brand}.',
  'prefilled_text', 'Hi, please send me rates and offers', 'consent_phrase', 'send me rates and offers', 'status', 'active')));
insert into k values ('dear', sysadmin_upsert_ad_template(null, jsonb_build_object(
  'name', 'Perf dear', 'goal', 'new_retailers', 'headline', 'Better margins', 'body', 'Order from {brand}.',
  'prefilled_text', 'Hi, please send me rates and offers', 'consent_phrase', 'send me rates and offers', 'status', 'active')));

-- ---------------------------------------------------------------------------
-- Tags on every campaign
-- ---------------------------------------------------------------------------
select pg_temp.as_service();
insert into k values ('c1', pg_temp.spent('11111111-1111-4111-8111-111111111111', (select v from k where key = 'cheap'), 100000, 100));
select is((select goal from ad_campaigns where id = (select v from k where key = 'c1')), 'distributors',
  'an admin-proposed campaign records the template''s goal');
select is((select category from ad_campaigns where id = (select v from k where key = 'c1')),
  (select p.category from products p where p.manufacturer_id = '11111111-1111-4111-8111-111111111111' and p.status = 'active' order by name limit 1),
  'and its product''s category');

-- ---------------------------------------------------------------------------
-- Under 3 campaigns: no numbers
-- ---------------------------------------------------------------------------
select pg_temp.spent('22222222-2222-4222-8222-222222222222', (select v from k where key = 'cheap'), 100000, 100);
select pg_temp.as_admin();
select is((select enough_data from template_performance() where template_id = (select v from k where key = 'cheap')), false,
  'two campaigns are not enough');
select is((select cost_per_conversation_paise from template_performance() where template_id = (select v from k where key = 'cheap')), null,
  'and show no cost');
select is((select spend_paise from template_performance() where template_id = (select v from k where key = 'cheap')), null,
  'and no spend');

select pg_temp.as_service();
select pg_temp.spent('11111111-1111-4111-8111-111111111111', (select v from k where key = 'cheap'), 100000, 100);
select pg_temp.spent('11111111-1111-4111-8111-111111111111', (select v from k where key = 'dear'), 300000, 1);
select pg_temp.spent('11111111-1111-4111-8111-111111111111', (select v from k where key = 'dear'), 300000, 1);
select pg_temp.spent('22222222-2222-4222-8222-222222222222', (select v from k where key = 'dear'), 300000, 1);

select pg_temp.as_admin();
select is((select enough_data from template_performance() where template_id = (select v from k where key = 'cheap')), true,
  'three campaigns show numbers');
select is((select cost_per_conversation_paise from template_performance() where template_id = (select v from k where key = 'cheap')),
  1000::bigint, 'cost per conversation is spend over conversations');
select is((select manufacturers from template_performance() where template_id = (select v from k where key = 'cheap')), 2,
  'brands are counted');
select is(
  (select array_agg(a order by a) from unnest(regexp_split_to_array(pg_get_function_result('public.template_performance(text)'::regprocedure), ',\s*')) a
   where a ~* '(phone|contact|prospect|buyer|email)'),
  null, 'no buyer column in the report');

-- ---------------------------------------------------------------------------
-- Manufacturers get scores and labels, never other companies' figures
-- ---------------------------------------------------------------------------
select pg_temp.as_owner();
select throws_ok($$ select * from template_performance() $$, 'P0001', 'forbidden', 'manufacturers cannot read the report');
insert into ctx select ad_creative_context();
select ok((select (j -> 'performance' -> (select v from k where key = 'cheap')::text ->> 'score')::numeric
             > (j -> 'performance' -> (select v from k where key = 'dear')::text ->> 'score')::numeric from ctx),
  'the cheaper template scores higher');
select is((select array_agg(x order by x) from ctx, jsonb_object_keys(j -> 'performance' -> (select v from k where key = 'cheap')::text) x),
  array['label', 'score'], 'the context holds only a score and a label');
select ok((select j -> 'performance' -> (select v from k where key = 'cheap')::text ->> 'label' like 'Worked well for 2 %' from ctx),
  'a strong template says how many brands it worked for');
select is((select j -> 'performance' -> (select v from k where key = 'dear')::text ->> 'label' from ctx), null,
  'a weak template gets no label');

select * from finish();
rollback;
