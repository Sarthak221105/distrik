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
create or replace function pg_temp.as_rep() returns void language sql as $$
  select pg_temp.as_user('a0000000-0000-4000-8000-000000000003', 'rep', '11111111-1111-4111-8111-111111111111')
$$;
create or replace function pg_temp.as_admin() returns void language sql as $$
  select pg_temp.as_user('a0000000-0000-4000-8000-000000000004', 'system_admin', null)
$$;
create or replace function pg_temp.file(p_name text, p_mime text, p_size bigint) returns void language sql as $$
  insert into storage.objects (bucket_id, name, metadata) values ('catalogues', p_name, jsonb_build_object('mimetype', p_mime, 'size', p_size))
$$;

select plan(39);
create temp table k (key text primary key, v uuid);
grant select, insert on k to authenticated;
select pg_temp.as_service();
select pg_temp.file('11111111-1111-4111-8111-111111111111/products/' || n || '.jpg', 'image/jpeg', 200000) from generate_series(1, 7) n;
select pg_temp.file('11111111-1111-4111-8111-111111111111/products/doc.pdf', 'application/pdf', 200000);
select pg_temp.file('11111111-1111-4111-8111-111111111111/products/huge.jpg', 'image/jpeg', 9000000);
select pg_temp.file('22222222-2222-4222-8222-222222222222/products/theirs.jpg', 'image/jpeg', 200000);
insert into k values ('p', (select id from products where manufacturer_id = '11111111-1111-4111-8111-111111111111'
  and status = 'active' and distributor_price_paise is not null order by name limit 1));
create or replace function pg_temp.photos(variadic p text[]) returns void language sql as $$
  update products set image_paths = (select array_agg('11111111-1111-4111-8111-111111111111/products/' || x) from unnest(p) x)
  where id = (select v from k where key = 'p')
$$;

-- ---------------------------------------------------------------------------
-- Photos
-- ---------------------------------------------------------------------------
select pg_temp.as_owner();
select lives_ok($$ select pg_temp.photos('1.jpg', '2.jpg') $$, 'an owner adds photos');
select lives_ok($$ select pg_temp.photos('2.jpg', '1.jpg') $$, 'and reorders them');
select throws_ok($$ select pg_temp.photos('1.jpg', '2.jpg', '3.jpg', '4.jpg', '5.jpg', '6.jpg', '7.jpg') $$, 'P0001', 'too_many_photos', 'six at most');
select throws_ok($$ select pg_temp.photos('doc.pdf') $$, 'P0001', 'invalid_photo', 'a PDF is not a photo');
select throws_ok($$ select pg_temp.photos('huge.jpg') $$, 'P0001', 'invalid_photo', 'nor a file over 8 MB');
select throws_ok($$ select pg_temp.photos('missing.jpg') $$, 'P0001', 'invalid_photo', 'nor a file that is not there');
select throws_ok($$ update products set image_paths = '{22222222-2222-4222-8222-222222222222/products/theirs.jpg}' where id = (select v from k where key = 'p') $$,
  'P0001', 'invalid_photo', 'another company''s photo cannot be borrowed');
select throws_ok($$ update products set image_paths = '{11111111-1111-4111-8111-111111111111/products/../../22222222-2222-4222-8222-222222222222/products/theirs.jpg}'
  where id = (select v from k where key = 'p') $$, 'P0001', 'invalid_photo', 'by any spelling');
select lives_ok($$ insert into storage.objects (bucket_id, name) values ('catalogues', '11111111-1111-4111-8111-111111111111/products/new.jpg') $$,
  'an owner can upload to the photo folder');
select pg_temp.as_rep();
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('catalogues', '11111111-1111-4111-8111-111111111111/products/rep.jpg') $$,
  '42501', null, 'a rep cannot');
select throws_ok($$ select create_product_from_photo('11111111-1111-4111-8111-111111111111/products/1.jpg') $$, 'P0001', 'forbidden', 'or add products');

-- ---------------------------------------------------------------------------
-- A product from a photo stays a draft until confirmed
-- ---------------------------------------------------------------------------
select pg_temp.as_owner();
insert into k values ('d', create_product_from_photo('11111111-1111-4111-8111-111111111111/products/3.jpg'));
insert into k values ('d2', create_product_from_photo('11111111-1111-4111-8111-111111111111/products/4.jpg'));
select ok((select status = 'draft' and photo_read ->> 'state' = 'reading' from products where id = (select v from k where key = 'd')), 'it starts as a draft');
select ok((select sku ~ '^P-[0-9]{4,}$' from products where id = (select v from k where key = 'd')), 'with a SKU of its own');
select isnt((select sku from products where id = (select v from k where key = 'd')), (select sku from products where id = (select v from k where key = 'd2')), 'different for each');
select throws_ok($$ select create_product_from_photo('22222222-2222-4222-8222-222222222222/products/theirs.jpg') $$, 'P0001', 'invalid_photo', 'only from the company''s own photo');
select throws_ok($$ update products set status = 'active' where id = (select v from k where key = 'd') $$, 'P0001', 'confirm_required', 'it cannot be sold unconfirmed');
select throws_ok($$ update products set status = 'active', photo_read = '{"state": "confirmed"}' where id = (select v from k where key = 'd') $$,
  'P0001', 'confirm_required', 'or without a trade price');
select lives_ok($$ update products set status = 'active', distributor_price_paise = 4500, moq = 12, photo_read = '{"state": "confirmed"}'
  where id = (select v from k where key = 'd') $$, 'confirmed with a trade price, it goes live');

-- ---------------------------------------------------------------------------
-- The admin sees a photo only while its ad is under review
-- ---------------------------------------------------------------------------
select pg_temp.as_service();
select wallet_top_up('11111111-1111-4111-8111-111111111111', 100000000, 'UTR-PH-1', 'HDFC ••1234') is not null as funded;
create temp table tpl as select jsonb_build_object('name', 'Questions test', 'headline', 'Distributor rates', 'body', 'Order from {brand}.',
  'prefilled_text', 'Hi, please send me rates and offers', 'consent_phrase', 'send me rates and offers', 'status', 'active',
  'default_targeting', '{"radius_km": 15, "age_min": 25}'::jsonb, 'greeting', 'questions',
  'quick_replies', jsonb_build_array('Send me rates and offers', 'Minimum order?')) as t;
grant select on tpl to authenticated;
select pg_temp.as_admin();
insert into k values ('t', sysadmin_upsert_ad_template(null, (select t from tpl)));
select pg_temp.as_service();
insert into k values ('c', submit_ad_campaign('a0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', jsonb_build_object(
  'template_id', (select v from k where key = 't'), 'product_id', (select v from k where key = 'p'), 'language', 'en', 'headline', 'Distributor rates',
  'body', 'Order direct.', 'prefilled_text', 'Hi, please send me rates and offers',
  'image_path', '11111111-1111-4111-8111-111111111111/products/2.jpg'), '{"ok": true}', 'Indore', 50000));
select pg_temp.as_admin();
select is((select string_agg(name, ',') from storage.objects where bucket_id = 'catalogues'), '11111111-1111-4111-8111-111111111111/products/2.jpg',
  'the admin sees the photo under review and no other file');
select is((select creative -> 'questions' from sysadmin_ad_review_queue() where ad_campaign_id = (select v from k where key = 'c')),
  '["Send me rates and offers", "Minimum order?"]'::jsonb, 'and the questions the ad shows');
select sysadmin_review_ad_campaign((select v from k where key = 'c'), 'send_back', 'Clearer photo please') is not null as back;
select is((select count(*)::integer from storage.objects where bucket_id = 'catalogues'), 0, 'once decided, access ends');

-- ---------------------------------------------------------------------------
-- Tappable questions and age
-- ---------------------------------------------------------------------------
select throws_ok($$ select sysadmin_upsert_ad_template(null, (select t from tpl) || '{"quick_replies": ["Minimum order?", "Send me rates and offers"]}') $$,
  'P0001', 'consent_phrase_missing', 'the first question must carry the consent line');
select throws_ok($$ select sysadmin_upsert_ad_template(null, (select t from tpl) || '{"quick_replies": []}') $$, 'P0001', 'invalid_questions', 'questions need at least one');
select throws_ok($$ select sysadmin_upsert_ad_template(null, (select t from tpl) || '{"quick_replies": ["Send me rates and offers", "a", "b", "c"]}') $$,
  'P0001', 'invalid_questions', 'and at most three');
select throws_ok($$ select sysadmin_upsert_ad_template(null, (select t from tpl) || '{"variants": {"hi": {"headline": "क", "body": "ख", "prefilled_text": "send me rates and offers", "quick_replies": ["कीमत?"]}}}') $$,
  'P0001', 'consent_phrase_missing', 'in every language');
select lives_ok($$ select sysadmin_upsert_ad_template(null, (select t from tpl) || '{"greeting": "prefilled", "quick_replies": ["Minimum order?"]}') $$,
  'a prefilled ad is free of that rule');
select throws_ok($$ select sysadmin_upsert_ad_template(null, (select t from tpl) || '{"default_targeting": {"age_min": 15}}') $$, 'P0001', 'invalid_input', 'never under 18');
select pg_temp.as_service();
select is((select default_targeting ->> 'age_min' from ad_templates where id = (select v from k where key = 't')), '25', 'the template''s age is kept');

-- What arrives decides consent, whichever question was tapped.
insert into k values ('c2', submit_ad_campaign('a0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', jsonb_build_object(
  'template_id', (select v from k where key = 't'), 'product_id', (select v from k where key = 'p'), 'language', 'en', 'headline', 'Distributor rates',
  'body', 'Order direct.', 'prefilled_text', 'Hi, please send me rates and offers'), '{"ok": true}', 'Indore', 50000));
select ad_op_created((select v from k where key = 'c2'), 'CMP-PH', 'SET-PH',
  '[{"meta_ad_id": "AD-A", "label": "Creative A", "image_path": "x/products/a.jpg"}, {"meta_ad_id": "AD-B", "label": "Creative B", "image_path": "x/products/b.jpg"}]') is null as made;
create or replace function pg_temp.tap(p_from text, p_id text, p_ad text, p_text text) returns uuid language sql as $$
  select (ingest_inbound_message('sandbox-shakti-001', p_from, p_id, p_text, now(), 'Buyer', null, null, null, null, 'whatsapp',
    jsonb_build_object('source_id', p_ad, 'source_type', 'ad', 'ctwa_clid', p_id)) ->> 'prospect_id')::uuid
$$;
insert into k values ('b1', pg_temp.tap('919900077201', 'wamid.Q1', 'AD-A', 'Send me rates and offers')), ('b2', pg_temp.tap('919900077202', 'wamid.Q2', 'AD-B', 'Minimum order?'));
create or replace function pg_temp.consent(p text) returns text language sql as $$
  select cs.status::text from consents cs join contacts c on c.id = cs.contact_id where c.prospect_id = (select v from k where key = $1)
$$;
select is(pg_temp.consent('b1'), 'opted_in', 'tapping the first question opts the buyer in');
select is(pg_temp.consent('b2'), 'engaged', 'tapping another does not');

-- ---------------------------------------------------------------------------
-- Results per creative
-- ---------------------------------------------------------------------------
select pg_temp.tap('919900077201', 'wamid.Q3', 'AD-B', 'Hello again') is not null as again;
select record_ad_spend((select v from k where key = 'c2'), (now() at time zone 'Asia/Kolkata')::date, 60000, 0, 0, 5,
  '{"AD-A": {"spend_paise": 45000, "conversations": 4}, "AD-B": {"spend_paise": 15000, "conversations": 1}}') is not null as spend;
select set_stage_internal((select v from k where key = 'b1'), 'qualified', 'test', null) is null as q;
insert into orders (manufacturer_id, prospect_id, number, total_paise) values ('11111111-1111-4111-8111-111111111111', (select v from k where key = 'b1'), 'PH-1', 500000);
select pg_temp.as_owner();
create temp table r as select * from ad_creative_results() where ad_campaign_id = (select v from k where key = 'c2');
select is((select spend_paise || '/' || conversations || '/' || leads || '/' || qualified || '/' || orders from r where meta_ad_id = 'AD-A'), '45000/4/1/1/1', 'creative A''s own results');
select is((select spend_paise || '/' || conversations || '/' || leads || '/' || qualified || '/' || orders from r where meta_ad_id = 'AD-B'), '15000/1/1/0/0',
  'a buyer who tapped both ads counts once, for the first');
select is((select image_path from r where meta_ad_id = 'AD-B'), 'x/products/b.jpg', 'with its image');
select is((select questions from ads_overview() where ad_campaign_id = (select v from k where key = 'c2')), array['Send me rates and offers', 'Minimum order?'], 'the Ads page shows the questions');
select pg_temp.as_rep();
select throws_ok($$ select ad_creative_results() $$, 'P0001', 'forbidden', 'reps do not see ad results');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000006', 'owner', '22222222-2222-4222-8222-222222222222');
select is((select count(*)::integer from ad_creative_results() where ad_campaign_id = (select v from k where key = 'c2')), 0, 'nor does another company');
select throws_ok($$ select ad_creative_totals('11111111-1111-4111-8111-111111111111') $$, '42501', null, 'the shared query is internal');
select pg_temp.as_admin();
select is((select count(*)::integer from sysadmin_ad_creative_results() where ad_campaign_id = (select v from k where key = 'c2')), 2, 'the admin sees totals per creative');
select pg_temp.as_service();
select ok((select (x ->> 'products_with_photo')::int >= 1 from jsonb_array_elements(connection_targets() -> 'manufacturers') x
  where x ->> 'id' = '11111111-1111-4111-8111-111111111111'), 'the setup checklist counts products with a photo');

select * from finish();
rollback;
