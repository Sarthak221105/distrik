-- One catalogue in three places: what is public, who approves, carts at trade prices.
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

-- What may be shown
insert into storage.objects (bucket_id, name, metadata)
select 'catalogues', pg_temp.id('mid') || '/products/' || f || '.jpg', '{"mimetype": "image/jpeg", "size": 90000}' from unnest(array['a', 'b', 'c', 'd']) f;
select is((select count(*) from catalogue_items where manufacturer_id = pg_temp.id('mid')), (select count(*) from products where manufacturer_id = pg_temp.id('mid')), 'every product has its catalogue row');
update products set image_paths = array[pg_temp.id('mid') || '/products/a.jpg'] where id = pg_temp.id('sko1l');
update products set image_paths = array[pg_temp.id('mid') || '/products/b.jpg'] where id = pg_temp.id('sko5l');
update products set image_paths = array[pg_temp.id('mid') || '/products/c.jpg'], mrp_paise = null where id = pg_temp.id('stp500');
update products set image_paths = array[pg_temp.id('mid') || '/products/d.jpg'], mrp_paise = distributor_price_paise - 1 where id = pg_temp.id('sgm100');
select isnt((select dirty_at from catalogue_settings where manufacturer_id = pg_temp.id('mid')), null, 'a change marks the catalogue for publishing');
select is(jsonb_array_length(catalogue_load(pg_temp.id('mid')) -> 'photos'), 3, 'photos are copied for products that have an MRP');
select is(catalogue_photo_done(pg_temp.id('sko1l'), pg_temp.id('mid') || '/products/a.jpg', 'one.jpg', null) ->> 'more', 'true', 'and the next one follows');
select catalogue_photo_done(pg_temp.id('sko5l'), pg_temp.id('mid') || '/products/b.jpg', 'five.jpg', null) is not null as ok;
select catalogue_photo_done(pg_temp.id('sgm100'), pg_temp.id('mid') || '/products/d.jpg', 'masala.jpg', null) is not null as ok;
select is(catalogue_photo_done(gen_random_uuid(), 'x', 'gone.jpg', null) ->> 'old', 'gone.jpg', 'a copy for a deleted product is thrown away');

select pg_temp.as_owner();
select is(jsonb_array_length(catalogue_overview() -> 'products'), 2, 'only complete products are in');
select matches(pg_temp.item('stp500') ->> 'blocker', '^Add the MRP. Trade prices are never shown', 'no MRP: left out, and the owner is told why');
select matches(pg_temp.item('sgm100') ->> 'blocker', 'lower than your trade price', 'an MRP under the trade price is questioned');
select is(pg_temp.item('scp200') ->> 'blocker', 'Add a photo', 'no photo');
select is((select string_agg(key, ',' order by key) from jsonb_object_keys(catalogue_overview() #> '{products,0}') key),
  'brand,category,description,id,in_stock,moq,mrp_paise,name,pack_size,photo,unit', 'exactly these fields are public');
select ok(catalogue_overview() ->> 'products' not like '%168000%' and catalogue_overview() ->> 'products' not like '%62000%', 'no trade price among them');

-- Approve once
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003', 'rep', pg_temp.id('mid'));
select throws_ok('select catalogue_overview()', 'P0001', 'forbidden', 'a rep does not manage the catalogue');
select throws_ok('select approve_catalogue(true)', 'P0001', 'forbidden', 'nor approve it');
select is((select count(*) from catalogue_settings), 0::bigint, 'nor see its settings');
select pg_temp.as_service();
select set_config('app.slug', (select slug from catalogue_settings where manufacturer_id = pg_temp.id('mid')), true);
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);
select is(public_catalogue(current_setting('app.slug')), null, 'nothing is public before approval');
select throws_ok($$ select catalogue_products('11111111-1111-4111-8111-111111111111') $$, '42501', null, 'and the public cannot ask by company');
select pg_temp.as_owner();
select throws_ok($$ select switch_whatsapp_catalogue(true, '{}') $$, 'P0001', 'not_approved', 'approve first, then connect');
select approve_catalogue(true) is null as ok;
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);
select is(jsonb_array_length(public_catalogue(current_setting('app.slug')) -> 'products'), 2, 'approved: the page shows them');
select is((select count(*) from jsonb_object_keys(public_catalogue(current_setting('app.slug')))), 5::bigint, 'and only the name, city, number, address and products');
select pg_temp.as_owner();
select set_catalogue_item(pg_temp.id('sko5l'), '{"hidden": true}') is null as ok;
select is(jsonb_array_length(catalogue_overview() -> 'products'), 1, 'a hidden product is out');
select pg_temp.as_service();
select is((select photo_path from catalogue_items where product_id = pg_temp.id('sko5l')), null, 'and its public photo goes');
select ok(not catalogue_load(pg_temp.id('mid')) -> 'photos' @> jsonb_build_array(jsonb_build_object('product_id', pg_temp.id('sko5l'))), 'without being copied again while hidden');
select pg_temp.as_owner();
select set_catalogue_item(pg_temp.id('sko5l'), '{"hidden": false, "in_stock": false}') is null as ok;
select pg_temp.as_service();
select catalogue_photo_done(pg_temp.id('sko5l'), pg_temp.id('mid') || '/products/b.jpg', 'five-again.jpg', null) is not null as ok;
select pg_temp.as_owner();
select is(pg_temp.item('sko5l') ->> 'in_stock', 'false', 'out of stock stays listed');
select order_catalogue(array[pg_temp.id('sko5l'), pg_temp.id('sko1l')]) is null as ok;
select is(catalogue_overview() #>> '{products,0,id}', pg_temp.id('sko5l')::text, 'the manufacturer decides the order');
select throws_ok(format('select set_catalogue_item(%L, %L)', pg_temp.id('other'), '{"hidden": true}'), 'P0001', 'not_found', 'another company''s product cannot be touched');
select set_catalogue_item(pg_temp.id('sko5l'), '{"in_stock": true}') is null as ok;

-- Seller details and switching on
create temp table seller as select '{"entity_name": "Shakti Agro Foods Pvt Ltd", "entity_type": "PRIVATE_COMPANY", "grievance": {"name": "A Person", "email": "care@shakti.test", "mobile": "9827010001"}, "care": {"email": "care@shakti.test", "mobile": "9827010001"}}'::jsonb j;
grant select on seller to public;
select throws_ok('select switch_whatsapp_catalogue(true)', 'P0001', 'seller_required', 'the seller details come first');
select throws_ok($$ select switch_whatsapp_catalogue(true, (select j || '{"entity_type": "PVT"}' from seller)) $$, 'P0001', 'invalid_input', 'a type Meta does not know is refused');
select throws_ok($$ select switch_whatsapp_catalogue(true, (select jsonb_set(j, '{grievance,email}', '"nope"') from seller)) $$, 'P0001', 'invalid_input', 'a grievance email is needed');
select switch_whatsapp_catalogue(true, (select j from seller)) is null as ok;
select is((select state from catalogue_settings), 'waiting', 'waiting until the worker has connected it');
select is((select seller #>> '{care,mobile}' from catalogue_settings), '+919827010001', 'the number is stored in full');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002', 'sales_head', pg_temp.id('mid'));
select throws_ok('select switch_whatsapp_catalogue(false)', 'P0001', 'forbidden', 'only the owner switches it');
select throws_ok($$ select catalogue_synced('11111111-1111-4111-8111-111111111111', 'connected', null, false, 'x', true, '[]') $$, '42501', null, 'nobody can mark it connected by hand');

-- What the worker records
select pg_temp.as_service();
select is((catalogue_ready(pg_temp.id('mid')) ->> 'ready')::boolean, false, 'no ad button while it waits');
select catalogue_synced(pg_temp.id('mid'), 'connected', null, true, 'cat-1', true, jsonb_build_array(
  jsonb_build_object('id', pg_temp.id('sko1l'), 'hash', 'h1', 'state', 'approved'), jsonb_build_object('id', pg_temp.id('sko5l'), 'hash', 'h2', 'state', 'rejected', 'reason', 'Image too small'))) is null as ok;
select is((catalogue_ready(pg_temp.id('mid')) ->> 'ready')::boolean, true, 'one approved product in stock is enough for the ad button');
select is((select count(*) from notifications where kind = 'catalogue_item_rejected'), (select cardinality(tenant_users(pg_temp.id('mid'), '{owner,sales_head}')))::bigint, 'a refused product is reported');
update products set in_stock = false where id = pg_temp.id('sko1l');
select is((catalogue_ready(pg_temp.id('mid')) ->> 'ready')::boolean, false, 'nothing in stock: no button');
update products set in_stock = true where id = pg_temp.id('sko1l');

-- The queue: not more than once in three minutes
delete from pgmq.q_catalogue_jobs;
update catalogue_settings set queued_at = null, dirty_at = now();
select cmp_ok(enqueue_catalogues(), '>=', 1, 'a changed catalogue is queued');
update products set mrp_paise = mrp_paise + 100 where id = pg_temp.id('sko1l');
select is(enqueue_catalogues(), 0, 'not again straight away');
update catalogue_settings set queued_at = now() - interval '4 minutes';
select is(enqueue_catalogues(), 1, 'the change follows a few minutes later');

-- A cart from an ad, edited so the opt-in line is gone
create temp table cart as
select ingest_inbound_rich(jsonb_build_object('kind', 'order', 'items', jsonb_build_array(
    jsonb_build_object('id', pg_temp.id('sko1l'), 'qty', 12), jsonb_build_object('id', pg_temp.id('sko5l'), 'qty', 5),
    jsonb_build_object('id', pg_temp.id('sko1l'), 'qty', 3), jsonb_build_object('id', pg_temp.id('other'), 'qty', 2), jsonb_build_object('id', 'nonsense', 'qty', 'x'))
    - 4), (select whatsapp_phone_number_id from manufacturers where id = pg_temp.id('mid')), '919811122233', 'wamid.cart1', null, now(), 'Cart Buyer',
  '{"source_id": "unknown-ad", "source_type": "ad", "ctwa_clid": "c1"}') r;
select is((select r ->> 'consent' from cart), 'engaged', 'a cart alone does not opt a buyer in');
select is((select lines -> 0 ->> 'qty' from buyer_carts), '15', 'the same product twice is added up');
select is((select jsonb_array_length(lines) from buyer_carts), 3, 'three lines');
select is((select lines -> 2 ->> 'product_id' from buyer_carts), null, 'another company''s product is not named');
select ok((select lines::text !~ '(price|paise)' from buyer_carts), 'prices in the cart are not stored');
select is((select ingest_inbound_rich('{"kind": "order", "items": []}', (select whatsapp_phone_number_id from manufacturers where id = pg_temp.id('mid')), '919811122233', 'wamid.cart1', null) ->> 'duplicate'), 'true', 'a repeated delivery changes nothing');
insert into k select 'cart', id from buyer_carts;
select is((select string_agg(coalesce(x ->> 'problem', 'ok'), ',' order by n) from jsonb_array_elements(cart_check(pg_temp.id('cart'))) with ordinality u(x, n)), 'ok,below_moq,unavailable', 'each line is checked');
select is((quote_cart(pg_temp.id('cart')) ->> 'reason'), 'below_moq', 'under the minimum order: ask first');
select is((select status from buyer_carts), 'asked', 'and remember that we asked');
select is((quote_cart(pg_temp.id('cart'), true) ->> 'quoted'), 'true', 'agreed: one quotation');
select is((select jsonb_agg(jsonb_build_array(x -> 'sku', x -> 'qty', x -> 'unit_price_paise') order by n) from quotations q, jsonb_array_elements(q.lines) with ordinality u(x, n)
  where q.id = (select quotation_id from buyer_carts)), '[["SKO-1L", 15, 168000], ["SKO-5L", 20, 62000]]'::jsonb, 'at the trade price, with the minimum order applied');
select is((quote_cart(pg_temp.id('cart'), true) ->> 'reason'), 'quoted', 'the same cart is never quoted twice');

-- The owner decides first: asked once, the chat goes on, quoted when they say yes
create or replace function pg_temp.new_cart(p_ref text, p_items jsonb) returns uuid language sql as $$
  select (ingest_inbound_rich(jsonb_build_object('kind', 'order', 'items', p_items), (select whatsapp_phone_number_id from manufacturers where id = pg_temp.id('mid')),
    '919811122233', p_ref, 'Near the station', now(), 'Cart Buyer') ->> 'cart_id')::uuid
$$;
insert into k select 'cart2', pg_temp.new_cart('wamid.cart2', jsonb_build_array(jsonb_build_object('id', pg_temp.id('sko1l'), 'qty', 20), jsonb_build_object('id', pg_temp.id('sko5l'), 'qty', 30)));
-- An older price request for the first product is still open
insert into negotiations (manufacturer_id, prospect_id, conversation_id, product_id, qty, created_at)
select manufacturer_id, prospect_id, conversation_id, pg_temp.id('sko1l'), 500, now() - interval '1 day' from buyer_carts where id = pg_temp.id('cart2');
insert into k select 'neg', id from negotiations where qty = 500;
insert into k select 'ap2', request_cart_approval(pg_temp.id('cart2'), false);
select is(request_cart_approval(pg_temp.id('cart2'), false), pg_temp.id('ap2'), 'the owner is asked once');
select is((select status from buyer_carts where id = pg_temp.id('cart2')), 'pending', 'and the cart waits by itself');
update conversations set ai_paused = true where id = (select conversation_id from buyer_carts where id = pg_temp.id('cart2'));
select pg_temp.as_owner();
select is(decide_approval(pg_temp.id('ap2'), 'approve') ->> 'ok', 'true', 'the owner agrees');
select pg_temp.as_service();
select is((select status from buyer_carts where id = pg_temp.id('cart2')), 'quoted', 'quoted at once, though a person has taken over the chat');
select is((select jsonb_array_length(lines) from quotations where id = (select quotation_id from buyer_carts where id = pg_temp.id('cart2'))), 2, 'with both lines');
select isnt((select negotiation_id from quotations where id = (select quotation_id from buyer_carts where id = pg_temp.id('cart2'))), pg_temp.id('neg'), 'on its own negotiation, not the older price request');
select is((select status::text from negotiations where id = pg_temp.id('neg')), 'closed', 'and the older talk is over, so "ok" cannot quote it again');
update negotiations set status = 'agreed', agreed_price_paise = 168000 where id = pg_temp.id('neg');
select create_quotation(pg_temp.id('neg')) is not null as ok;
select isnt((select status::text from quotations where id = (select quotation_id from buyer_carts where id = pg_temp.id('cart2'))), 'superseded', 'and agreeing to that one does not replace the cart''s quotation');
select is((select count(*) from quotations q join buyer_carts c on c.quotation_id = q.id where c.id = pg_temp.id('cart2')), 1::bigint, 'one quotation');

insert into k select 'cart3', pg_temp.new_cart('wamid.cart3', jsonb_build_array(jsonb_build_object('id', pg_temp.id('sko1l'), 'qty', 20)));
insert into k select 'ap3', request_cart_approval(pg_temp.id('cart3'), false);
select pg_temp.as_owner();
select decide_approval(pg_temp.id('ap3'), 'reject') is not null as ok;
select pg_temp.as_service();
select is((select status || coalesce(quotation_id::text, '') from buyer_carts where id = pg_temp.id('cart3')), 'handled', 'a no closes the cart');
insert into k select 'cart4', pg_temp.new_cart('wamid.cart4', jsonb_build_array(jsonb_build_object('id', pg_temp.id('sko1l'), 'qty', 20)));
insert into k select 'ap4', request_cart_approval(pg_temp.id('cart4'), false);
insert into k select 'cart5', pg_temp.new_cart('wamid.cart5', jsonb_build_array(jsonb_build_object('id', pg_temp.id('sko1l'), 'qty', 25)));
select is((select status::text from human_approvals where id = pg_temp.id('ap4')), 'expired', 'a newer cart withdraws the question about the older one');
-- Quoted by hand
insert into negotiations (manufacturer_id, prospect_id, conversation_id, product_id, qty, status, agreed_price_paise)
select manufacturer_id, prospect_id, conversation_id, pg_temp.id('sko1l'), 25, 'agreed', 168000 from buyer_carts where id = pg_temp.id('cart5');
select create_quotation((select id from negotiations where qty = 25 and conversation_id = (select conversation_id from buyer_carts where id = pg_temp.id('cart5')))) is not null as ok;
select is(quote_cart(pg_temp.id('cart5')) ->> 'reason', 'quoted', 'a cart someone quoted by hand is not quoted again');
-- An older, smaller request agreed meanwhile does not answer a bigger cart
insert into k select 'cart8', pg_temp.new_cart('wamid.cart8', jsonb_build_array(jsonb_build_object('id', pg_temp.id('sko1l'), 'qty', 100)));
insert into k select 'ap8', request_cart_approval(pg_temp.id('cart8'), false);
insert into negotiations (manufacturer_id, prospect_id, conversation_id, product_id, qty, status, agreed_price_paise)
select manufacturer_id, prospect_id, conversation_id, pg_temp.id('sko1l'), 12, 'agreed', 168000 from buyer_carts where id = pg_temp.id('cart8');
select create_quotation((select id from negotiations where qty = 12 and status = 'agreed')) is not null as ok;
select is((select c.status || a.status::text from buyer_carts c join human_approvals a on a.id = c.approval_id where c.id = pg_temp.id('cart8')), 'pendingpending', 'a smaller quotation leaves the cart with the owner');
update profiles set approval_limit_paise = 100000 where user_id = 'a0000000-0000-4000-8000-000000000002';
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002', 'sales_head', pg_temp.id('mid'));
select throws_ok(format('select decide_approval(%L, ''approve'')', pg_temp.id('ap8')), 'P0001', 'approval_limit_exceeded', 'an approval limit counts for carts too');
select pg_temp.as_service();
select close_cart(pg_temp.id('cart8')) is null as ok;
select is((select c.status || a.status::text from buyer_carts c join human_approvals a on a.id = c.approval_id where c.id = pg_temp.id('cart8')), 'handledexpired', 'the buyer can drop a cart the owner has not decided on');
insert into k select 'cart6', pg_temp.new_cart('wamid.cart6', jsonb_build_array(jsonb_build_object('id', pg_temp.id('sko1l'), 'qty', 20)));
insert into k select 'ap6', request_cart_approval(pg_temp.id('cart6'), false);
update human_approvals set expires_at = now() - interval '1 minute' where id = pg_temp.id('ap6');
select process_approval_timers() >= 1 as ok;
select is((select status from buyer_carts where id = pg_temp.id('cart6')), 'handled', 'no answer in time closes it too');
insert into k select 'cart7', pg_temp.new_cart('wamid.cart7', jsonb_build_array(jsonb_build_object('id', pg_temp.id('sko1l'), 'qty', 20)));
select close_cart(pg_temp.id('cart7')) is null as ok;
select is((select status from buyer_carts where id = pg_temp.id('cart7')), 'handled', 'the buyer can drop a cart');
select is((ingest_inbound_rich(jsonb_build_object('kind', 'about_product', 'id', pg_temp.id('sko1l')), (select whatsapp_phone_number_id from manufacturers where id = pg_temp.id('mid')),
  '919811122233', 'wamid.po', null, now(), null, null, 'whatsapp-media/x/po.pdf', 'document', 'application/pdf', 'po.pdf') ->> 'duplicate'), 'false', 'a file with a product question');
select is((select media_path || (interactive ->> 'kind') from messages where provider_message_id = 'wamid.po'), 'whatsapp-media/x/po.pdfabout_product', 'keeps the file and the product');
update conversations set ai_paused = false where id = (select conversation_id from buyer_carts where id = pg_temp.id('cart2'));

select ingest_inbound_rich(jsonb_build_object('kind', 'about_product', 'id', pg_temp.id('sko1l')), (select whatsapp_phone_number_id from manufacturers where id = pg_temp.id('mid')), '919811122233', 'wamid.ask1', 'Rate?') is not null as ok;
select is((select interactive ->> 'name' from messages where provider_message_id = 'wamid.ask1'), (select name from products where id = pg_temp.id('sko1l')), 'a question from a product page keeps the product');

-- Product cards go out through the same gate
select enqueue_products_message((select (r ->> 'conversation_id')::uuid from cart), 'Our products', jsonb_build_array(jsonb_build_object('id', pg_temp.id('sko1l'), 'name', 'x', 'section', 'y')), 'k1', null, null) is not null as ok;
insert into k select 'msg', id from messages where idempotency_key = 'k1';
select throws_ok($$ update messages set interactive = '{}' where id = (select v from k where key = 'msg') $$, 'P0001', 'message_immutable', 'what was sent cannot be rewritten');
select is(claim_outbound_message(pg_temp.id('msg')) #>> '{interactive,catalogue_id}', 'cat-1', 'the sender gets the catalogue id');
select ingest_inbound_message((select whatsapp_phone_number_id from manufacturers where id = pg_temp.id('mid')), '919811122233', 'wamid.stop', 'STOP') is not null as ok;
select throws_ok($$ select enqueue_products_message((select (r ->> 'conversation_id')::uuid from cart), 'x', '[]', 'k2', null, null) $$, 'P0001', 'consent_required', 'nothing after STOP');

-- Tenants and admin
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'owner', (select manufacturer_id from products where id = pg_temp.id('other')));
select is((select count(*) from buyer_carts) + (select count(*) from catalogue_items where manufacturer_id = pg_temp.id('mid')), 0::bigint, 'another company sees none of this');
select throws_ok(format('select quote_cart(%L)', pg_temp.id('cart')), '42501', null, 'and cannot quote the cart');
select pg_temp.as_admin();
select is((select count(*) from buyer_carts), 0::bigint, 'the system admin does not read carts');
select is((select accepted from sysadmin_catalogues() where manufacturer_id = pg_temp.id('mid')), 1::bigint, 'only counts');
select throws_ok($$ select sysadmin_set_business('11111111-1111-4111-8111-111111111111', 'abc') $$, 'P0001', 'invalid_input', 'a business id has digits only');
select sysadmin_set_business(pg_temp.id('mid'), '123456789') is null as ok;
select pg_temp.as_owner();
select throws_ok($$ select sysadmin_set_business('11111111-1111-4111-8111-111111111111', '1234567') $$, 'P0001', 'forbidden', 'admins only');
select pg_temp.as_service();
delete from pgmq.q_catalogue_jobs;
select pg_temp.as_owner();
select approve_catalogue(false) is null as ok;
select pg_temp.as_service();
select is(public_catalogue(current_setting('app.slug')), null, 'withdrawn: the page is gone');
select is((select state from catalogue_settings where manufacturer_id = pg_temp.id('mid')), 'waiting', 'no card or button from this moment');
select cmp_ok((select count(*) from pgmq.q_catalogue_jobs where message ->> 'op' = 'remove_photo'), '>=', 2::bigint, 'the public photo copies are removed');
select is((select count(*) from pgmq.q_catalogue_jobs where message ->> 'op' = 'publish'), 1::bigint, 'and the worker hides it on WhatsApp');
select catalogue_synced(pg_temp.id('mid'), 'connected', null, true, 'cat-1', true, '[]') is null as ok;
select is((select state from catalogue_settings where manufacturer_id = pg_temp.id('mid')), 'waiting', 'a worker that was busy does not bring it back');
-- Test mode to the real service: nothing made up is kept
select catalogue_synced(pg_temp.id('mid'), 'waiting', 'x', false, null, false, '[]') is null as ok;
select is((select num_nonnulls(meta_catalogue_id, seller_sent_at) from catalogue_settings where manufacturer_id = pg_temp.id('mid')), 0, 'ids from test mode are forgotten');
select is((select count(*) from catalogue_items where manufacturer_id = pg_temp.id('mid') and (pushed_hash is not null or meta_state <> 'none')), 0::bigint, 'and so is what was sent there');
select erase_contact((select contact_id from conversations where id = (select conversation_id from buyer_carts where id = pg_temp.id('cart2'))), 'Request 12345') is not null as ok;
select is((select count(*) from buyer_carts where note is not null), 0::bigint, 'erasing a buyer clears their notes in carts');
delete from manufacturers where id = (select manufacturer_id from products where id = pg_temp.id('other'));
select pass('a company can be removed with its catalogue');
select * from finish();
rollback;
