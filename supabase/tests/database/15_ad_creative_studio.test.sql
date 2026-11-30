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

select plan(22);

create temp table k (key text primary key, v uuid);
grant select, insert on k to authenticated;

-- A valid template with placeholders, an optional segment and a Hindi variant.
create temp table tpl as select jsonb_build_object(
  'name', 'Studio test', 'goal', 'distributors', 'audience', jsonb_build_array('distributor'),
  'categories', jsonb_build_array('Spices'), 'season_start', '10-01', 'season_end', '11-15',
  'headline', 'Distributor wanted in {city}', 'body', '{brand} is appointing distributors for {product}.[ Only {price}.]',
  'prefilled_text', 'Hi, please send me rates and offers', 'consent_phrase', 'send me rates and offers',
  'languages', jsonb_build_array('en', 'hi'),
  'variants', jsonb_build_object('hi', jsonb_build_object('headline', '{city} में डिस्ट्रीब्यूटर चाहिए',
    'body', '{brand} {product} के लिए डिस्ट्रीब्यूटर नियुक्त कर रहा है।', 'prefilled_text', 'नमस्ते, please send me rates and offers')),
  'editable_fields', jsonb_build_object('headline', jsonb_build_object('max_length', 40), 'offer', jsonb_build_object('max_length', 40)),
  'status', 'active') as t;
grant select on tpl to authenticated;

-- ---------------------------------------------------------------------------
-- Saving templates
-- ---------------------------------------------------------------------------
select pg_temp.as_admin();
insert into k values ('t', sysadmin_upsert_ad_template(null, (select t from tpl)));
-- The admin reads templates through sysadmin_ad_templates(); the table checks run as the database.
select pg_temp.as_service();
select is((select goal from ad_templates where id = (select v from k where key = 't')), 'distributors', 'goal is stored');
select is((select image_slot from ad_templates where id = (select v from k where key = 't')), 'product_photo',
  'templates use the product photo by default');
select ok((select variants ? 'hi' from ad_templates where id = (select v from k where key = 't')), 'the Hindi variant is stored');
select pg_temp.as_admin();

select throws_ok($$ select sysadmin_upsert_ad_template(null, (select t from tpl) || '{"body": "Buy {produt} now"}') $$,
  'P0001', 'unknown_placeholder', 'an unknown placeholder is refused');
select throws_ok($$ select sysadmin_upsert_ad_template(null, (select t from tpl) || jsonb_build_object('variants',
    jsonb_build_object('hi', jsonb_build_object('headline', 'a', 'body', 'b', 'prefilled_text', 'नमस्ते, भेजिए')))) $$,
  'P0001', 'consent_phrase_missing', 'every language must carry the consent line');
select throws_ok($$ select sysadmin_upsert_ad_template(null, (select t from tpl) ||
    '{"consent_phrase": "{brand} rates", "prefilled_text": "Hi, {brand} rates please"}') $$,
  'P0001', 'invalid_consent_phrase', 'the consent line cannot hold a placeholder');
select throws_ok($$ select sysadmin_upsert_ad_template(null, (select t from tpl) || '{"image_slot": "fixed"}') $$,
  'P0001', 'image_required', 'a template with fixed images needs one before it can be active');
select throws_ok($$ select sysadmin_upsert_ad_template(null, (select t from tpl) || '{"editable_fields": {"headline": {"max_length": 90}}}') $$,
  'P0001', 'invalid_input', 'headlines cannot be allowed past 40 characters');
select throws_ok($$ select sysadmin_upsert_ad_template(null, (select t from tpl) || '{"goal": "spam"}') $$,
  '23514', null, 'goal must be a known one');
select throws_ok($$ select sysadmin_upsert_ad_template(null, (select t from tpl) - 'season_end') $$,
  'P0001', 'invalid_input', 'a season needs both ends');

-- Saving without image_paths keeps the images (a missing key is not an empty list).
select pg_temp.as_service();
update ad_templates set image_paths = '{templates/x/a.jpg}' where id = (select v from k where key = 't');
select pg_temp.as_admin();
select sysadmin_upsert_ad_template((select v from k where key = 't'), (select t from tpl) - 'image_paths');
select pg_temp.as_service();
select is((select image_paths from ad_templates where id = (select v from k where key = 't')), '{templates/x/a.jpg}',
  'an update without image_paths keeps the images');

select pg_temp.as_owner();
select throws_ok($$ select sysadmin_upsert_ad_template(null, (select t from tpl)) $$, 'P0001', 'forbidden',
  'manufacturers cannot edit the library');

-- ---------------------------------------------------------------------------
-- The context ad-creative works from
-- ---------------------------------------------------------------------------
create temp table ctx (j jsonb);
grant select, insert on ctx to authenticated;
insert into ctx select ad_creative_context();
select ok((select jsonb_array_length(j -> 'products') > 0 from ctx), 'the owner gets the catalogue');
select ok(not exists (select 1 from ctx, jsonb_array_elements(j -> 'products') p where p ? 'cost_paise'),
  'cost prices are never included');
select ok(not exists (select 1 from ctx, jsonb_array_elements(j -> 'products') p
                      where p ->> 'id' not in (select id::text from products where manufacturer_id = '11111111-1111-4111-8111-111111111111')),
  'only the caller''s own products');
select ok(not exists (select 1 from ctx, jsonb_array_elements(j -> 'templates') t where t ->> 'status' <> 'active'),
  'only active templates');
select ok((select (j -> 'templates') @> jsonb_build_array(jsonb_build_object('id', (select v from k where key = 't'))) from ctx),
  'the new active template is offered');
select ok((select not (j ?| array['prospects', 'contacts', 'conversations', 'messages']) from ctx),
  'no buyer data in the context');
select ok(not exists (select 1 from ctx, jsonb_array_elements(j -> 'templates') t where t ? 'created_by'),
  'who wrote a template is not shown');

select pg_temp.as_user('a0000000-0000-4000-8000-000000000003', 'rep', '11111111-1111-4111-8111-111111111111');
select throws_ok($$ select ad_creative_context() $$, 'P0001', 'forbidden', 'reps cannot create ads');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002', 'sales_head', '11111111-1111-4111-8111-111111111111');
select throws_ok($$ select ad_creative_context() $$, 'P0001', 'forbidden',
  'a sales head without approve_ads cannot create ads');

-- The library itself stays hidden from tenants; they get it only through the context.
select pg_temp.as_owner();
select is((select count(*)::int from ad_templates where id = (select v from k where key = 't')), 0,
  'tenants cannot read unused templates directly');

select * from finish();
rollback;
