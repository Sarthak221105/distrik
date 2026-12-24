-- The creative factory: enhanced photos, limits, who may ask, what may be submitted.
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
insert into k select 'mid', '11111111-1111-4111-8111-111111111111';
insert into k select 'owner', user_id from profiles where manufacturer_id = (select v from k where key = 'mid') and role = 'owner' limit 1;
insert into k select 'p' || row_number() over (order by sku), id from products where manufacturer_id = (select v from k where key = 'mid') and status = 'active' limit 4;
insert into k select 'other', id from products where manufacturer_id <> (select v from k where key = 'mid') limit 1;
insert into k select 'tpl', id from ad_templates where status = 'active' limit 1;
delete from pgmq.q_creatives;
delete from ad_creatives;

-- ---------------------------------------------------------------------------
-- Enhanced photos
-- ---------------------------------------------------------------------------
select pg_temp.as_service();
update products set image_paths = array[(select v from k where key = 'mid') || '/products/a.jpg', (select v from k where key = 'mid') || '/products/b.jpg'], enhanced = null
where id in (select v from k where key like 'p_');
select pg_temp.as_service();
select is((select count(*)::integer from pgmq.q_creatives where message ->> 'op' = 'enhance'), (select count(*)::integer from k where key like 'p_'), 'a new main photo is enhanced by itself');
select pg_temp.as_service();
update products set name = name where id = (select v from k where key = 'p1');
select pg_temp.as_service();
select is((select count(*)::integer from pgmq.q_creatives), (select count(*)::integer from k where key like 'p_'), 'other changes queue nothing');

select pg_temp.as_service();
create temp view mid as select v::text as m from k where key = 'mid';
grant select on mid to public;
insert into storage.objects (bucket_id, name, metadata) select 'catalogues', m || '/products/' || f, '{"mimetype": "image/png", "size": 90000}'
  from mid, unnest(array['a.jpg', 'b.jpg', 'c.jpg', 'enhanced/1.png', 'enhanced/p1.png', 'enhanced/p2.png']) f;
select creative_enhanced((select v from k where key = 'p1'), jsonb_build_object('source_path', m || '/products/a.jpg', 'path', m || '/products/enhanced/1.png', 'method', 'cutout'), 0) is null as saved from mid;
select is((select enhanced ->> 'state' from products where id = (select v from k where key = 'p1')), 'proposed', 'it is proposed');
select is((select image_paths[1] from products where id = (select v from k where key = 'p1')), (select m || '/products/a.jpg' from mid), 'and changes nothing until the manufacturer says yes');
select creative_enhanced((select v from k where key = 'p2'), jsonb_build_object('source_path', m || '/products/old.jpg', 'path', m || '/products/enhanced/2.png'), 0) is null as late from mid;
select is((select enhanced from products where id = (select v from k where key = 'p2')), null, 'a result for a replaced photo is dropped');

select pg_temp.as_owner();
select decide_enhanced_photo((select v from k where key = 'p1'), true) is null as yes;
select is((select image_paths from products where id = (select v from k where key = 'p1')), (select array[m || '/products/enhanced/1.png', m || '/products/a.jpg', m || '/products/b.jpg'] from mid), 'Use this puts it first and keeps the originals');
select decide_enhanced_photo((select v from k where key = 'p1'), false) is null as no;
select is((select image_paths[1] from products where id = (select v from k where key = 'p1')), (select m || '/products/a.jpg' from mid), 'Keep original puts it back');
select throws_ok($$ select decide_enhanced_photo((select v from k where key = 'p2'), true) $$, 'P0001', 'not_found', 'nothing to choose yet');
select throws_ok($$ select decide_enhanced_photo((select v from k where key = 'other'), true) $$, 'P0001', 'not_found', 'another company''s product is out of reach');
select throws_ok($$ select request_enhance((select v from k where key = 'other')) $$, 'P0001', 'not_found', 'also for trying again');

select pg_temp.as_service();
select creative_enhanced(v, jsonb_build_object('source_path', m || '/products/a.jpg', 'path', m || '/products/enhanced/' || key || '.png', 'method', 'cutout'), 0) is null as saved from k, mid where key in ('p1', 'p2');
select pg_temp.as_owner();
select is(accept_all_enhanced_photos(), 2, 'Use all accepts every proposal');
select pg_temp.as_service();
update products set image_paths = (select array[m || '/products/enhanced/p1.png', m || '/products/c.jpg'] from mid) where id = (select v from k where key = 'p1');
select is((select image_paths from products where id = (select v from k where key = 'p1')), (select array[m || '/products/c.jpg'] from mid), 'a new main photo drops the version made from the old one');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003', 'rep', '11111111-1111-4111-8111-111111111111');
select throws_ok($$ select accept_all_enhanced_photos(), decide_enhanced_photo((select v from k where key = 'p2'), true) $$, 'P0001', 'forbidden', 'a rep cannot choose photos');

-- ---------------------------------------------------------------------------
-- Asking for creatives
-- ---------------------------------------------------------------------------
select pg_temp.as_service();
delete from pgmq.q_creatives;
select pg_temp.as_owner();
select throws_ok($$ insert into ad_creatives (manufacturer_id, batch_id, kind, scene, format) values ((select v from k where key = 'mid'), gen_random_uuid(), 'still', 'studio', '1:1') $$, '42501', null, 'nobody writes a creative directly');
select throws_ok($$ select * from creative_jobs $$, '42501', null, 'costs are not for tenants');
select throws_ok($$ select request_creatives(gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), null, '{}', '[]') $$, '42501', null, 'the words must go through the checks first');
select pg_temp.as_service();
create temp table made as select request_creatives((select v from k where key = 'owner'), (select v from k where key = 'mid'), (select v from k where key = 'p1'), (select v from k where key = 'tpl'),
  '{"headline": "Rates", "offer": "5% off", "language": "en"}',
  jsonb_build_array('{"kind":"still","scene":"studio","format":"1:1"}'::jsonb, '{"kind":"still","scene":"colour","format":"9:16"}'::jsonb,
    jsonb_build_object('kind', 'carousel', 'scene', 'cards', 'format', '1:1', 'cards', (select jsonb_agg(jsonb_build_object('product_id', v, 'title', key)) from k where key in ('p1', 'p2', 'p3'))))) as batch;
grant select on made to public;
select pg_temp.as_service();
select is((select count(*)::integer from pgmq.q_creatives), 5, 'one message per image: two stills and three cards');
select pg_temp.as_service();
select throws_ok($$ select request_creatives(null, (select v from k where key = 'mid'), (select v from k where key = 'other'), null, '{}', '[{"kind":"still","scene":"studio","format":"1:1"}]') $$, 'P0001', 'photo_required', 'not for another company''s product');
select throws_ok($$ select request_creatives(null, (select v from k where key = 'mid'), (select v from k where key = 'p1'), null, '{}',
  jsonb_build_array(jsonb_build_object('kind', 'carousel', 'scene', 'cards', 'format', '1:1', 'cards', jsonb_build_array(jsonb_build_object('product_id', (select v from k where key = 'other')))))) $$, 'P0001', 'invalid_input', 'nor another company''s product on a card');

insert into k select 'still', id from ad_creatives where scene = 'studio';
insert into k select 'tall', id from ad_creatives where format = '9:16';
insert into k select 'car', id from ad_creatives where kind = 'carousel';
select creative_done((select v from k where key = 'still'), null, 'ads/x/s.png', '[{"key":"pack_unchanged","ok":true}]', 'studio', 'fake', true, 300, 'a.jpg') is null as d;
select creative_done((select v from k where key = 'tall'), null, 'ads/x/t.png', '[]', 'colour', 'none', false, 0, 'a.jpg') is null as d;
select creative_done((select v from k where key = 'car'), 0, 'ads/x/c0.png', '[]', null, 'none', false, 0, 'a.jpg') is null as d;
select is((select status from ad_creatives where id = (select v from k where key = 'car')), 'queued', 'a carousel waits for its last card');
select creative_done((select v from k where key = 'car'), i, 'ads/x/c' || i || '.png', '[]', null, 'none', false, 0, 'a.jpg') is null as d from generate_series(1, 2) i;
select is((select status || ' ' || path from ad_creatives where id = (select v from k where key = 'car')), 'ready ads/x/c0.png', 'and is then ready');
select is((select cost_paise from ad_creatives where id = (select v from k where key = 'still')), 300, 'its cost is recorded');
select is((creative_load((select v from k where key = 'still'), null) ->> 'paid_allowed')::boolean, true, 'under the daily cap paid images are allowed');
update ad_settings set creative_daily_cap_paise = 300;
select is((creative_load((select v from k where key = 'still'), null) ->> 'paid_allowed')::boolean, false, 'at the cap only free layouts are made');
update ad_settings set creative_monthly_limit = 4;
select throws_ok($$ select request_creatives(null, (select v from k where key = 'mid'), (select v from k where key = 'p1'), null, '{}', '[{"kind":"still","scene":"studio","format":"1:1"},{"kind":"still","scene":"colour","format":"1:1"}]') $$, 'P0001', 'limit_reached', 'the monthly number is a limit');
select pg_temp.as_owner();
select is(creative_allowance(), '{"left": 1, "limit": 4}'::jsonb, 'the studio shows what is left');
select is((select count(*)::integer from ad_creatives), 3, 'the owner sees their creatives');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000006', 'owner', '22222222-2222-4222-8222-222222222222');
select is((select count(*)::integer from ad_creatives), 0, 'another company does not');

-- ---------------------------------------------------------------------------
-- Video
-- ---------------------------------------------------------------------------
select pg_temp.as_service();
insert into storage.objects (bucket_id, name, metadata) select 'ad-creatives', 'ads/' || m || '/made/v.mp4', '{"mimetype": "video/mp4", "size": 400000}' from mid;
select pg_temp.as_owner();
select throws_ok($$ select save_creative_video((select v from k where key = 'still'), (select 'ads/' || m || '/made/v.mp4' from mid), 8, 'push_in') $$, 'P0001', 'invalid_input', 'a video comes from a tall image');
select throws_ok($$ select save_creative_video((select v from k where key = 'tall'), 'ads/other/made/v.mp4', 8, 'push_in') $$, 'P0001', 'invalid_video', 'from the company''s own folder');
select throws_ok($$ select save_creative_video((select v from k where key = 'tall'), (select 'ads/' || m || '/made/v.mp4' from mid), 45, 'push_in') $$, 'P0001', 'invalid_input', 'and is short');
insert into k select 'vid', save_creative_video((select v from k where key = 'tall'), (select 'ads/' || m || '/made/v.mp4' from mid), 8, 'push_in');
select is((select kind || ' ' || status from ad_creatives where id = (select v from k where key = 'vid')), 'video ready', 'then it is ready');

-- ---------------------------------------------------------------------------
-- Submitting them
-- ---------------------------------------------------------------------------
select pg_temp.as_service();
create function pg_temp.pick(p_offer text, variadic p_keys text[]) returns jsonb language sql as $$
  select public.ad_pick_creatives((select v from k where key = 'mid'), (select v from k where key = 'p1'), 'en', p_offer,
    (select jsonb_agg(k.v order by x.i) from unnest(p_keys) with ordinality x(key, i) join k using (key))) $$;
select pg_temp.as_service();
select is((select string_agg(x ->> 'kind', ',') from jsonb_array_elements(pg_temp.pick('5% off', 'vid', 'car', 'still')) x), 'still,video,carousel', 'images come first whatever the order picked');
select throws_ok($$ select pg_temp.pick('10% off', 'still') $$, 'P0001', 'invalid_creatives', 'an image may not show another offer than the ad');
select throws_ok($$ select pg_temp.pick('5% off', 'vid', 'car') $$, 'P0001', 'invalid_creatives', 'a video or carousel needs an image beside it');
select throws_ok($$ select ad_pick_creatives((select v from k where key = 'mid'), (select v from k where key = 'p2'), 'en', '5% off', jsonb_build_array((select v from k where key = 'still'))) $$, 'P0001', 'invalid_creatives', 'nor show another product');
select throws_ok($$ select ad_pick_creatives((select manufacturer_id from products where id = (select v from k where key = 'other')), (select v from k where key = 'p1'), 'en', '5% off', jsonb_build_array((select v from k where key = 'still'))) $$, 'P0001', 'invalid_creatives', 'nor belong to someone else');

-- ---------------------------------------------------------------------------
-- Admin
-- ---------------------------------------------------------------------------
select pg_temp.as_owner();
select throws_ok($$ select sysadmin_set_creative_limits(10, 100) $$, 'P0001', 'forbidden', 'limits are the admin''s');
select pg_temp.as_admin();
select sysadmin_set_creative_limits(80, 90000) is null as setl;
select is((select made_this_month || ' ' || cost_today_paise || ' ' || monthly_limit || ' ' || daily_cap_paise from sysadmin_creative_usage()), '4 300 80 90000', 'the admin sees numbers, not pictures');
select is((select count(*)::integer from ad_creatives), 0, 'and no tenant rows');

-- ---------------------------------------------------------------------------
-- The image service: retries and money
-- ---------------------------------------------------------------------------
select pg_temp.as_service();
delete from pgmq.q_creatives;
update products set image_paths = (select array[m || '/products/a.jpg'] from mid), enhanced = null where id = (select v from k where key = 'p3');
delete from pgmq.q_creatives;
select creative_enhanced(v, jsonb_build_object('source_path', m || '/products/a.jpg', 'path', m || '/products/enhanced/f.png', 'method', 'framed'), 0) is null as framed from k, mid where key = 'p3';
update products set enhanced = enhanced || '{"state": "declined"}' where id = (select v from k where key = 'p3');
savepoint asked;
update products set enhanced = enhanced || '{"asked": true, "asked_by": "bria"}' where enhanced ->> 'method' = 'framed';
select is(retry_framed_photos('bria'), 0, 'a photo this service already tried is not paid for again');
rollback to asked;
select is(retry_framed_photos('bria'), 1, 'only framed photos get another try once a service is connected');
select is(retry_framed_photos('bria'), 0, 'and only once: a service that comes and goes pays for nothing twice');
select is((select message ->> 'product_id' from pgmq.q_creatives), (select v::text from k where key = 'p3'), 'and it is queued');
select creative_enhanced(v, jsonb_build_object('source_path', m || '/products/a.jpg', 'path', m || '/products/enhanced/g.png', 'method', 'framed'), 180) is null as again from k, mid where key = 'p3';
select is(retry_framed_photos('bria'), 0, 'not on the same day when the budget was used');
update products set enhanced = jsonb_set(enhanced, '{retry,at}', to_jsonb(now() - interval '1 day')) where id = (select v from k where key = 'p3');
select is(retry_framed_photos('bria'), 1, 'but the next day');
select is((select enhanced ->> 'state' || (enhanced ->> 'path' like '%f.png') from products where id = (select v from k where key = 'p3')), 'declinedtrue', 'still only framed: the answer already given stands');
select creative_enhanced(v, jsonb_build_object('source_path', m || '/products/a.jpg', 'path', m || '/products/enhanced/h.png', 'method', 'cutout'), 180) is null as better from k, mid where key = 'p3';
select is((select enhanced ->> 'state' from products where id = (select v from k where key = 'p3')), 'proposed', 'a cut-out is proposed afresh');
update ad_settings set creative_daily_cap_paise = (select coalesce(sum(cost_paise), 0) + 320 from creative_jobs);
select is((creative_load(null, (select v from k where key = 'p3')) ->> 'paid_allowed')::boolean, true, 'under the cap');
select creative_spent((select m::uuid from mid), null, (select v from k where key = 'p3'), 'bria', 320, 'Bria took too long') is null as spent;
select is((creative_load(null, (select v from k where key = 'p3')) ->> 'paid_allowed')::boolean, false, 'a paid call that failed counts towards the daily cap');
select pg_temp.as_owner();
select pg_temp.as_service();
select creative_spent((select m::uuid from mid), gen_random_uuid(), gen_random_uuid(), 'bria', 7, null) is null as spent;
select is((select cost_paise from creative_jobs where cost_paise = 7), 7, 'a cost is kept when its product and ad are gone');
select lives_ok($$ select creative_done(gen_random_uuid(), null, 'x', '[]', 'studio', 'bria', false, 0, 'y') $$, 'an ad removed meanwhile is not an error');
select pg_temp.as_owner();
select throws_ok($$ select retry_framed_photos('bria') $$, '42501', null, 'a manufacturer cannot start retries');
select throws_ok($$ select creative_spent((select m::uuid from mid), null, (select v from k where key = 'p3'), 'bria', 1, '') $$, '42501', null, 'nor write costs');

select pg_temp.as_service();
select * from finish();
rollback;
