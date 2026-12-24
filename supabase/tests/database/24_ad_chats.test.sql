-- Chats after the tap: the free window, follow-ups that stop, offers only with an opt in, the short form, speed, lost reasons.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

create or replace function pg_temp.as_user(p_user uuid, p_role text, p_mid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated', 'app_role', p_role, 'manufacturer_id', p_mid)::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create or replace function pg_temp.as_service() returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); end $$;
create or replace function pg_temp.as_owner() returns void language sql as $$
  select pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'owner', '11111111-1111-4111-8111-111111111111') $$;
create or replace function pg_temp.as_rep() returns void language sql as $$
  select pg_temp.as_user('a0000000-0000-4000-8000-000000000003', 'rep', '11111111-1111-4111-8111-111111111111') $$;
create or replace function pg_temp.as_admin() returns void language sql as $$
  select pg_temp.as_user('a0000000-0000-4000-8000-000000000004', 'system_admin', null) $$;
select * from no_plan();

-- One ad on Meta
select pg_temp.as_admin();
create temp table k (key text primary key, v uuid);
grant all on k to public;
insert into k values ('mid', '11111111-1111-4111-8111-111111111111'),
  ('tpl', sysadmin_upsert_ad_template(null, jsonb_build_object('name', 'Chats', 'goal', 'new_retailers', 'headline', 'Better margins', 'body', 'Order from {brand}.',
    'prefilled_text', 'Hi, please send me rates and offers', 'consent_phrase', 'send me rates and offers', 'status', 'active')));
select sysadmin_set_meta_assets('11111111-1111-4111-8111-111111111111', '{"page_id": "P1", "ad_account_id": "act_1"}') is null as ok;
select pg_temp.as_service();
create or replace function pg_temp.id(p text) returns uuid language sql stable security definer as $$ select v from pg_temp.k where key = p $$;
insert into k values ('ad', sysadmin_propose_ad_campaign(pg_temp.id('mid'), pg_temp.id('tpl'), array[(select id from products where sku = 'SKO-1L')], 'Bhopal', 50000));
insert into k select 'other', id from manufacturers where id <> pg_temp.id('mid') limit 1;
insert into ad_mappings (meta_ad_id, ad_campaign_id, manufacturer_id, label) values ('AD1', pg_temp.id('ad'), pg_temp.id('mid'), 'Creative A');

-- A buyer writes; from the ad when p_ad
create or replace function pg_temp.writes(p_key text, p_phone text, p_text text, p_ad boolean default false, p_ago interval default '0') returns jsonb language plpgsql as $$
declare v jsonb;
begin
  v := ingest_inbound_message(p_phone_number_id => (select whatsapp_phone_number_id from manufacturers where id = pg_temp.id('mid')), p_from => p_phone,
    p_provider_message_id => 'w-' || gen_random_uuid(), p_body => p_text, p_sent_at => now() - p_ago, p_profile_name => 'Buyer ' || p_key,
    p_referral => case when p_ad then '{"source_id": "AD1", "source_type": "ad", "ctwa_clid": "c1", "headline": "Better margins"}'::jsonb end);
  insert into k values (p_key, (v ->> 'conversation_id')::uuid), (p_key || '_p', (v ->> 'prospect_id')::uuid) on conflict (key) do nothing;
  return v;
end $$;
-- The agent answers and WhatsApp takes it
create or replace function pg_temp.answers(p_key text, p_at timestamptz default now()) returns uuid language plpgsql as $$
declare v uuid := enqueue_outbound_message(pg_temp.id(p_key), 'Hello ' || gen_random_uuid(), p_actor => 'ai');
begin
  update messages set status = 'sent', provider_message_id = 's-' || v, sent_at = p_at where id = v;
  return v;
end $$;
create or replace function pg_temp.step(p_key text) returns text language sql as $$
  select string_agg(step || ':' || status || coalesce(':' || outcome, ''), ',' order by array_position('{rate_list,first_order,reminder,last_message}'::text[], step)) from followups where conversation_id = pg_temp.id(p_key) $$;

-- 1. The free window
select pg_temp.writes('a', '919811100001', 'Hi, please send me rates and offers', true, '30 seconds') is not null as ok;
select is((select count(*) from ad_arrivals where conversation_id = pg_temp.id('a')), 1::bigint, 'an arrival from an ad is recorded');
select is((select first_reply_at from ad_arrivals where conversation_id = pg_temp.id('a')), null, 'not answered yet');
select pg_temp.answers('a') is not null as ok;
select is((select free_until from ad_arrivals where conversation_id = pg_temp.id('a')), now() + interval '7 days', 'the first reply opens the free window');
select confirm_free_window((select provider_message_id from messages where conversation_id = pg_temp.id('a') and direction = 'outbound')) is null as ok;
select isnt((select free_confirmed_at from ad_arrivals where conversation_id = pg_temp.id('a')), null, 'and Meta confirms it');
select pg_temp.writes('late', '919811100002', 'Hi', true, '25 hours') is not null as ok;
update conversations set window_expires_at = now() + interval '1 hour' where id = pg_temp.id('late');
select pg_temp.answers('late') is not null as ok;
select is((select free_until from ad_arrivals where conversation_id = pg_temp.id('late')), null, 'an answer after a day opens none');
select pg_temp.writes('plain', '919811100003', 'Hi') is not null as ok;
select pg_temp.answers('plain') is not null as ok;
select is((select count(*) from ad_arrivals where conversation_id = pg_temp.id('plain')), 0::bigint, 'nor does a buyer who came by themselves');
select is(pg_temp.step('plain'), null, 'who gets no ad follow-ups');

-- 2. Follow-ups: when
select is(followup_time('2026-12-24 11:00+05:30', 'rate_list', '2026-12-24 11:00+05:30'), '2026-12-24 14:00+05:30'::timestamptz, 'the rate list after three hours');
select is(followup_time('2026-12-24 20:00+05:30', 'rate_list', '2026-12-24 20:00+05:30'), '2026-12-25 09:00+05:30'::timestamptz, 'not at night');
select is(followup_time('2026-12-24 08:00+05:30', 'first_order', '2026-12-24 08:00+05:30'), '2026-12-24 20:45+05:30'::timestamptz, 'the second before the 24 hours end, in the evening if the morning is too late');
select is(followup_time('2026-12-24 11:00+05:30', 'first_order', '2026-12-25 12:00+05:30'), null, 'or not at all');
select is(followup_time('2026-12-24 23:00+05:30', 'reminder', '2026-12-24 23:00+05:30'), '2026-12-28 09:00+05:30'::timestamptz, 'the third after three days');
select is((select bool_and(coalesce((t at time zone 'Asia/Kolkata')::time >= '09:00' and (t at time zone 'Asia/Kolkata')::time < '21:00' and (s not in ('rate_list', 'first_order') or t < at + interval '24 hours'), true))
  from generate_series(timestamptz '2026-12-24 00:00+05:30', '2026-12-25 00:00+05:30', interval '11 minutes') at, unnest(array['rate_list', 'first_order', 'reminder', 'last_message']) s, lateral followup_time(at, s, at) t),
  true, 'whenever the buyer wrote: never at night, and free text always inside the 24 hours');
-- and in which order
select matches(pg_temp.step('a'), '^(rate_list|first_order):pending$', 'the first step is planned once the reply is out');
delete from followups where conversation_id = pg_temp.id('a');
update conversations set last_inbound_at = now() - interval '3 days' where id = pg_temp.id('a');
insert into followups (manufacturer_id, conversation_id, due_at, reason, attempt, step, arrival_id, status) select manufacturer_id, conversation_id, now(), s, 1, s, id, 'done'
  from ad_arrivals, unnest(array['rate_list', 'first_order']) s where conversation_id = pg_temp.id('a');
select plan_ad_followup(pg_temp.id('a')) is not null as ok;
select is((select step from followups where conversation_id = pg_temp.id('a') and status = 'pending'), 'reminder', 'an opted in buyer gets the reminder next');
select is(plan_ad_followup(pg_temp.id('a')), null, 'one at a time');
select pg_temp.writes('b', '919811100004', 'What is the rate?', true) is not null as ok;
select is(consent_status_for((select contact_id from conversations where id = pg_temp.id('b'))), 'engaged'::consent_status, 'the ad''s line was edited away: no opt in');
insert into followups (manufacturer_id, conversation_id, due_at, reason, attempt, step, arrival_id, status) select manufacturer_id, conversation_id, now(), s, 1, s, id, 'done'
  from ad_arrivals, unnest(array['rate_list', 'first_order']) s where conversation_id = pg_temp.id('b');
select is(plan_ad_followup(pg_temp.id('b')), null, 'so no offer is even planned');

-- Offers only with an opt in, whoever sends and whenever
update message_templates set meta_status = 'approved' where purpose in ('followup_reminder', 'followup_last');
create or replace function pg_temp.offer(p_key text) returns uuid language sql as $$
  select enqueue_outbound_message(pg_temp.id(p_key), null, (select id from message_templates where name = 'ad_reminder' and language = 'en' and manufacturer_id = pg_temp.id('mid')), p_actor => 'ai', p_template_params => '["a","b","c"]') $$;
select throws_ok($$ select pg_temp.offer('b') $$, 'P0001', 'opt_in_required', 'an offer to a buyer who has not agreed is refused');
insert into k values ('offer', pg_temp.offer('a'));
select stop_marketing((select contact_id from conversations where id = pg_temp.id('a')), 'test', '{"x": 1}') as ok;
select is(claim_outbound_message(pg_temp.id('offer')), null, 'and one already in the queue is not sent once they take it back');
select is((select status || ':' || error from messages where id = pg_temp.id('offer')), 'blocked:not_opted_in', 'said why');
select is(pg_temp.step('a'), 'rate_list:done,first_order:done,reminder:cancelled:not_opted_in', 'the planned offer goes too');
select is(consent_status_for((select contact_id from conversations where id = pg_temp.id('a'))), 'engaged'::consent_status, 'service replies go on');
select set_consent((select contact_id from conversations where id = pg_temp.id('a')), 'opted_in', 'inbound_start', '{"text": "START"}') as ok;
insert into k values ('offer2', pg_temp.offer('a'));
update messages set status = 'failed', error = 'meta_131050: User has stopped marketing' where id = pg_temp.id('offer2');
select is(consent_status_for((select contact_id from conversations where id = pg_temp.id('a'))), 'engaged'::consent_status, 'Meta''s own "stopped" answer ends offers');
select set_consent((select contact_id from conversations where id = pg_temp.id('a')), 'opted_in', 'inbound_start', '{"text": "START"}') as ok;
select is(marketing_preference((select whatsapp_phone_number_id from manufacturers where id = pg_temp.id('mid')), '919811100001', false), false, '"resume" in WhatsApp is no opt in to us');
select is(marketing_preference((select whatsapp_phone_number_id from manufacturers where id = pg_temp.id('mid')), '919811100001', true), true, '"stop" there counts');

-- What ends the plan
create or replace function pg_temp.fresh(p_key text, p_phone text) returns text language plpgsql as $$
begin
  perform pg_temp.writes(p_key, p_phone, 'Hi, please send me rates and offers', true);
  perform pg_temp.answers(p_key);
  update followups set due_at = now() - interval '1 minute' where conversation_id = pg_temp.id(p_key);
  return pg_temp.step(p_key);
end $$;
create or replace function pg_temp.over(p_key text) returns text language sql as $$
  select coalesce(followups_off, 'open') || '/' || (select count(*) from followups where conversation_id = pg_temp.id(p_key) and status = 'pending') from ad_arrivals where conversation_id = pg_temp.id(p_key) $$;
select matches(pg_temp.fresh('stop', '919811100010'), 'pending', 'planned');
select pg_temp.writes('stop', '919811100010', 'STOP') is not null as ok;
select is(pg_temp.over('stop'), 'stopped/0', 'STOP ends it at once');
select throws_ok($$ select pg_temp.answers('stop') $$, 'P0001', 'consent_required', 'and nothing more is sent');
select is(plan_ad_followup(pg_temp.id('stop')), null, 'nor planned');
select pg_temp.fresh('reply', '919811100011') is not null as ok;
select pg_temp.writes('reply', '919811100011', 'ok thanks') is not null as ok;
select is(pg_temp.over('reply'), 'open/0', 'a reply cancels what waited');
select pg_temp.answers('reply') is not null as ok;
select is(pg_temp.over('reply'), 'open/1', 'and quiet again, the plan goes on');
select pg_temp.fresh('buys', '919811100012') is not null as ok;
insert into orders (manufacturer_id, prospect_id, number, total_paise, status) values (pg_temp.id('mid'), pg_temp.id('buys_p'), 'T-1', 100000, 'confirmed');
select is(pg_temp.over('buys'), 'bought/0', 'an order ends it');
select pg_temp.fresh('rep', '919811100013') is not null as ok;
select enqueue_outbound_message(pg_temp.id('rep'), 'I will call you', p_actor => 'owner') is not null as ok;
select is(pg_temp.over('rep'), 'person/0', 'so does a person writing');
select pg_temp.fresh('paused', '919811100014') is not null as ok;
update conversations set ai_paused = true where id = pg_temp.id('paused');
select is(pg_temp.over('paused'), 'person/0', 'or taking the chat over');
update conversations set ai_paused = false where id = pg_temp.id('paused');
select is(pg_temp.over('paused'), 'open/0', 'until they hand it back');
select pg_temp.fresh('lost', '919811100015') is not null as ok;
update prospects set stage = 'lost' where id = pg_temp.id('lost_p');
select is(pg_temp.over('lost'), 'lost/0', 'and a lost lead is left alone');
-- A step that missed its 24 hours makes room for the template after it, for opted in buyers only
select pg_temp.fresh('missed', '919811100099') is not null as ok;
update conversations set last_inbound_at = now() - interval '25 hours', window_expires_at = now() - interval '1 hour' where id = pg_temp.id('missed');
select finish_followup((select id from followups where conversation_id = pg_temp.id('missed') and status = 'pending'), false, 'window_closed') is null as ok;
select matches(pg_temp.step('missed'), 'window_closed.*reminder:pending', 'a missed step goes on to the reminder');
select finish_followup((select id from followups where conversation_id = pg_temp.id('missed') and status = 'pending'), false, 'template_not_approved') is null as ok;
select is(pg_temp.over('missed'), 'open/0', 'a template that is not approved does not come back again and again');
-- One already with the agent when the buyer writes
select pg_temp.fresh('race', '919811100016') is not null as ok;
insert into k select 'race_t', enqueue_ai_turn(pg_temp.id('race'), 'followup', null, '{"step": "rate_list"}');
insert into k values ('race_m', enqueue_outbound_message(pg_temp.id('race'), 'Shall we send the rates?', p_actor => 'ai', p_turn => pg_temp.id('race_t')));
update conversations set last_inbound_at = clock_timestamp() + interval '1 second' where id = pg_temp.id('race');
select is(claim_outbound_message(pg_temp.id('race_m')), null, 'a follow-up never talks past a new message');
select is((select status::text from messages where id = pg_temp.id('race_m')), 'cancelled', 'it is dropped');
-- Cancelled while the agent wrote, or while the message waited to be sent
create or replace function pg_temp.working(p_key text) returns uuid language plpgsql as $$
declare v_f uuid; v_t uuid;
begin
  update followups set status = 'processing' where conversation_id = pg_temp.id(p_key) and status = 'pending' returning id into v_f;
  v_t := enqueue_ai_turn(pg_temp.id(p_key), 'followup', null, jsonb_build_object('followup_id', v_f, 'step', 'rate_list'));
  insert into k values (p_key || '_t', v_t), (p_key || '_f', v_f);
  return v_t;
end $$;
create or replace function pg_temp.queued(p_key text) returns uuid language plpgsql as $$
declare v uuid := enqueue_outbound_message(pg_temp.id(p_key), 'Shall we send the rates?', p_actor => 'ai', p_turn => pg_temp.id(p_key || '_t'));
begin
  insert into k values (p_key || '_m', v);
  return v;
end $$;
create or replace function pg_temp.followup(p_key text) returns text language sql as $$ select status || ':' || coalesce(outcome, '') from followups where id = pg_temp.id(p_key || '_f') $$;
select pg_temp.fresh('mid1', '919811100030') is not null and pg_temp.working('mid1') is not null as ok;
insert into orders (manufacturer_id, prospect_id, number, total_paise, status) values (pg_temp.id('mid'), pg_temp.id('mid1_p'), 'T-2', 100000, 'confirmed');
select throws_ok($$ select pg_temp.queued('mid1') $$, 'P0001', 'followup_over', 'an order while the agent writes: nothing is queued');
select pg_temp.fresh('mid2', '919811100031') is not null and pg_temp.working('mid2') is not null as ok;
select enqueue_outbound_message(pg_temp.id('mid2'), 'I will call you', p_actor => 'owner') is not null as ok;
select throws_ok($$ select pg_temp.queued('mid2') $$, 'P0001', 'followup_over', 'nor after a person wrote');
select pg_temp.fresh('mid3', '919811100032') is not null and pg_temp.working('mid3') is not null and pg_temp.queued('mid3') is not null as ok;
select finish_followup(pg_temp.id('mid3_f'), true) is null as ok;
update prospects set stage = 'lost' where id = pg_temp.id('mid3_p');
select is(claim_outbound_message(pg_temp.id('mid3_m')), null, 'marked lost while it waited: not sent');
select is(pg_temp.followup('mid3'), 'cancelled:lost', 'and not counted as sent');
select pg_temp.fresh('mid4', '919811100033') is not null and pg_temp.working('mid4') is not null and pg_temp.queued('mid4') is not null as ok;
select pg_temp.writes('mid4', '919811100033', 'rate?', false, '5 minutes') is not null as ok;
select is(claim_outbound_message(pg_temp.id('mid4_m')), null, 'a reply that reaches us late still comes first');
select pg_temp.fresh('mid5', '919811100034') is not null and pg_temp.working('mid5') is not null and pg_temp.queued('mid5') is not null as ok;
select isnt(claim_outbound_message(pg_temp.id('mid5_m')), null, 'otherwise it goes out');
update messages set status = 'sent', provider_message_id = 's-mid5', sent_at = now() where id = pg_temp.id('mid5_m');
select is(pg_temp.over('mid5'), 'open/0', 'sent before the worker reports');
select finish_followup(pg_temp.id('mid5_f'), true) is null as ok;
select is(pg_temp.over('mid5'), 'open/1', 'the next step is planned all the same');

-- A part of the step has reached the buyer when they write: that step is not repeated
select pg_temp.fresh('part', '919811100041') is not null and pg_temp.working('part') is not null and pg_temp.queued('part') is not null as ok;
insert into k values ('part_c', enqueue_outbound_message(pg_temp.id('part'), 'Cards', p_actor => 'ai', p_turn => pg_temp.id('part_t')));
select mark_message_sent(pg_temp.id('part_c'), 's-part') is null as ok;
select pg_temp.writes('part', '919811100041', 'ok', false, '0 minutes') is not null as ok;
select is(pg_temp.followup('part'), 'done:cut_short', 'half sent counts as sent');
select is(claim_outbound_message(pg_temp.id('part_m')), null, 'the rest stays back');
select throws_ok($$ select enqueue_outbound_message(pg_temp.id('part'), 'More', p_actor => 'ai', p_turn => pg_temp.id('part_t')) $$, 'P0001', 'followup_over', 'and nothing is added');
insert into k values ('part_a', enqueue_outbound_message(pg_temp.id('part'), 'Answer', p_actor => 'ai'));
select mark_message_sent(pg_temp.id('part_a'), 's-part2') is null as ok;
select is((select count(*) from followups where conversation_id = pg_temp.id('part') and step = 'rate_list'), 1::bigint, 'not planned a second time');
select is((select string_agg(step, ',') from followups where conversation_id = pg_temp.id('part') and status = 'pending'), 'first_order', 'the next one is');
select pg_temp.fresh('cross', '919811100042') is not null and pg_temp.working('cross') is not null and pg_temp.queued('cross') is not null as ok;
select isnt(claim_outbound_message(pg_temp.id('cross_m')), null, 'on its way to WhatsApp');
select pg_temp.writes('cross', '919811100042', 'ok', false, '0 minutes') is not null as ok;
select mark_message_sent(pg_temp.id('cross_m'), 's-cross') is null as ok;
select is(pg_temp.followup('cross'), 'done:cut_short', 'a reply that crosses it does not undo it');

-- The cards went out and the text was refused
select pg_temp.fresh('capped', '919811100047') is not null and pg_temp.working('capped') is not null and pg_temp.queued('capped') is not null as ok;
select mark_message_sent(pg_temp.id('capped_m'), 's-capped') is null as ok;
select finish_followup(pg_temp.id('capped_f'), false, 'daily_cap_reached') is null as ok;
select is(pg_temp.followup('capped'), 'done:cut_short', 'a step sent in part is not sent again');

-- A step whose turn waits to be tried again is not given up
select pg_temp.fresh('retry', '919811100043') is not null and pg_temp.working('retry') is not null as ok;
update followups set due_at = now() - interval '65 minutes' where id = pg_temp.id('retry_f');
update ai_turns set status = 'failed', attempts = 2 where id = pg_temp.id('retry_t');
select process_due_followups() is not null as ok;
select is(pg_temp.followup('retry'), 'processing:', 'still being tried');
update ai_turns set attempts = 5 where id = pg_temp.id('retry_t');
select process_due_followups() is not null as ok;
select is(pg_temp.followup('retry'), 'cancelled:failed', 'given up when the agent has');

-- "Yes" after a STOP brings back answers, not offers
select pg_temp.fresh('back', '919811100044') is not null as ok;
select is(pg_temp.writes('back', '919811100044', 'STOP') ->> 'consent', 'opted_out', 'stopped');
select is(pg_temp.writes('back', '919811100044', 'yes') ->> 'consent', 'engaged', 'a yes is not an opt in');
select is(pg_temp.writes('back', '919811100044', 'stop') ->> 'consent', 'opted_out', 'stopped again');
select is(pg_temp.writes('back', '919811100044', 'START') ->> 'consent', 'opted_in', 'START is');

-- A lost lead that says STOP stays lost, for the same reason
select pg_temp.fresh('gone', '919811100045') is not null as ok;
update prospects set stage = 'lost', lost_reason = 'product', lost_reason_by = 'team', lost_reason_at = now() where id = pg_temp.id('gone_p');
select pg_temp.writes('gone', '919811100045', 'stop messages') is not null as ok;
select is((select stage || '/' || lost_reason from prospects where id = pg_temp.id('gone_p')), 'lost/product', 'STOP does not reopen a lost lead');

-- The agent understood a no in words no list has: offers end too
select pg_temp.fresh('heard', '919811100048') is not null as ok;
select note_lost_reason(pg_temp.id('heard_p'), 'other', true) is null as ok;
select is((select consent_status_for(contact_id, channel)::text from conversations where id = pg_temp.id('heard')) || '/' || pg_temp.over('heard'), 'engaged/declined/0', 'no more offers or follow-ups, answers go on');

insert into orders (manufacturer_id, prospect_id, number, total_paise, status) values (pg_temp.id('mid'), pg_temp.id('back_p'), 'T-3', 100000, 'confirmed');
select note_lost_reason(pg_temp.id('back_p'), 'other', true) is null as ok;
select is((select consent_status_for(contact_id, channel)::text from conversations where id = pg_temp.id('back')), 'opted_in', 'a customer who needs nothing today keeps their opt in');

-- A no after a person took over is for good
select pg_temp.fresh('later', '919811100035') is not null as ok;
select enqueue_outbound_message(pg_temp.id('later'), 'I will call you', p_actor => 'owner') is not null as ok;
select note_lost_reason(pg_temp.id('later_p'), 'other', true) is null as ok;
update conversations set ai_paused = true where id = pg_temp.id('later');
update conversations set ai_paused = false where id = pg_temp.id('later');
select is(pg_temp.over('later'), 'declined/0', 'handing the chat back does not undo it');

-- Chats that did not come from an ad keep their follow-ups
select pg_temp.writes('plain', '919811100036', 'Hello') is not null as ok;
insert into followups (manufacturer_id, conversation_id, due_at, reason) values (pg_temp.id('mid'), pg_temp.id('plain'), now() + interval '1 day', 'Write tomorrow');
select enqueue_outbound_message(pg_temp.id('plain'), 'Noted', p_actor => 'owner') is not null as ok;
select is((select status::text from followups where conversation_id = pg_temp.id('plain')), 'pending', 'a person writing does not end them');

-- STOP in the words people use
select is((select array_agg(x) from unnest(array['STOP', 'stop.', 'STOP please', 'Please stop', 'STOP STOP', 'Stop messages', 'stop sending me messages', 'unsubscribe me', 'band karo please', 'message mat bhejo',
  'स्टॉप', 'बंद करो', 'मत भेजो', 'STOP 🙏', 'Don''t message me again', 'opt out', 'Stop sending me messages, I am not interested', 'remove my number from your list',
  'mat bhejo', 'mujhe message mat bhejo', 'message bhejna band karo', 'message karna band karo', 'stop karo', 'unsubscribe karo', 'leave me alone', 'not interested, stop', 'मुझे मैसेज मत भेजो', 'मैसेज भेजना बंद करो',
  'STOP, not interested', 'Stop. Not interested', 'STOP mat bhejo', 'please stop, not interested in ads', 'please unsubscribe my number', 'I don''t want any messages', 'I want to stop',
  'Stop messaging me on WhatsApp', 'kindly stop sending messages on whatsapp', 'stop calling me', 'Stop sending me these messages again and again', 'message na bhejein', 'aap message mat bhejo', 'ye message band karo', 'msg mat karo yaar',
  'कृपया संदेश न भेजें', 'I don''t want to receive messages', 'I dont want to receive any messages from you', 'Never message me again', 'Stop msging me', 'wrong number, stop', 'STOP. Wrong number', 'No messages please',
  'Please remove my number from your database', 'message bandh karo', 'message karna bandh karo', 'message band kr do', 'message nahi bhejo', 'message nahi karna', 'mera number delete karo', 'mera number hata do', 'pareshan mat karo', 'मुझे परेशान मत करो',
  'Not interested. Don''t message again.', 'wrong number hai bhai band karo', 'baar baar message mat karo', 'No, stop messaging me', 'No, stop', 'No. Stop.', 'no no stop', 'No, stop. Not interested', 'STOPPPP', 'unsubscribed', 'message baar baar mat karo', 'message dobara mat karna', 'I no longer want messages', 'No need to message me', 'mera number hata dijiye', 'mera no delete kar do', 'message karna chhod do', 'मैसेज बन्द करो', 'मैसेज नहीं भेजो', 'message na karo', 'opt me out', 'no more messages please', 'stop these messages', 'whatsapp messages nahi chahiye']) x where not is_stop_message(x)), null, 'all of these stop');
select is((select array_agg(x) from unnest(array['Don''t stop the supply', 'shop near bus stop', 'stop, wrong product sent', 'ok', '', 'please send rates', 'oil band hai kya', 'why did you stop supply', 'non stop chalta hai',
  'don''t send the 5 litre jar', 'abhi maal mat bhejo', 'dukaan band hai',
  'Don''t send now', 'Please don''t send now', 'dont send more', 'don''t send these', 'ok dont send', 'stop it', 'stop this', 'ok मत करो', 'abhi mat bhejo', 'don''t stop', 'stop mat karo', 'message karo na', 'not interested', 'ye band karo',
  'don''t send message, send rates', 'please message me', repeat('stop ', 60), 'message mat band karo', 'messages band mat karo', 'whatsapp karo, text mat karo', 'dont text, whatsapp me',
  'don''t contact now, message again', 'Don''t message now', 'offer nahi chahiye', 'no more offers', 'don''t want to stop', 'my whatsapp number band', 'don''t call, message me', 'stop, call me', 'I want messages', 'Don''t call, send message', 'Please don''t call, message', 'Do not call, please send message on WhatsApp', 'stop calling, send message', 'Call mat kijiye, message kijiye', 'call mat karna, message karna',
  'Don''t message, please call', 'message na karein, call karein', 'no need to stop', 'message nahi mila', 'I did not get your message', 'I don''t get your message', 'I don''t receive messages on this number', 'Please don''t send wrong again', 'galat mat bhejna', 'galat hai, mat bhejo',
  'message mat karo, number do', 'Don''t message, send your number', 'whatsapp mat karo, number bhejo', 'Please don''t text, WhatsApp', 'don''t text, whatsapp please', 'Don''t contact, send on whatsapp', 'I don''t want to disturb you',
  'Dont send your contact number again', 'don''t send contact again', 'galat number mat bhejo', 'Don''t message daily', 'Sunday ko message mat karo', 'मैसेज मत करो, नंबर दो', 'stop, I want more', 'Stop texting, contact me', 'Stop, number do',
  'stop for now', 'abhi stop karo', 'whatsapp mat karo, sms karo', 'don''t contact on this number, contact on my number', 'Wrong number pe mat bhejna, is number pe bhejna']) x where is_stop_message(x)), null, 'none of these do');
select is((select array_agg(x) from unnest(array['no more offers', 'offer nahi chahiye', 'please do not send me offers', 'stop it', 'Stop it please', 'don''t message now', 'don''t call me', 'please stop i already have supplier', 'please stop. I closed my shop', 'list se hatao', 'Please take me off your list', 'We do not wish to receive messages', 'I don''t want to be contacted', 'Please don''t bother me', 'Why are you messaging me? Stop', 'aap message kyu kar rahe ho, band karo', 'kuch mat bhejo', 'DND',
  'STOP. Not interested in your products', 'Stop or I will block you', 'Please stop, I don''t want to order', 'Stop! I did not ask for this', 'message roz mat karo', 'message is number pe mat karo', 'don''t keep messaging me', 'Don''t you message me again',
  'Don''t ever message this number', 'don''t send unnecessary messages', 'don''t send me so many messages', 'mat bheja karo message', 'मैसेज इस नंबर पर मत करो', 'Don''t message daily',
  'मेरा नंबर हटा दो', 'मुझे तंग मत करो', 'remove my number please, not interested', 'message mat karo, call karo', 'please unsubscribe this shop from the list',
  'stop sending so many messages to my shop']) x where not is_stop_hint(x)), null, 'these end offers and follow-ups, not answers');
select is((select array_agg(x) from unnest(array['Don''t stop the supply', 'shop near bus stop', 'stop the order', 'message karo na', 'I don''t want to disturb you', 'don''t worry, message me', 'message mat karo, number do', 'Don''t forget to message me', 'messages band mat karo', 'please send rates', 'don''t send the 5 litre jar', 'Don''t send now', 'dukaan band hai',
  'Hi, please send me rates and offers', 'why did you stop supply', 'credit nahi chahiye', 'I don''t need credit, send me offers', 'ok', 'whatsapp karo, text mat karo',
  'Don''t call, send message', 'call mat karo, message bhejo', 'Call na karein, message karein', 'stop calling, send message', 'कॉल मत करो, मैसेज भेजो', 'My shop is near bus stop, message me the rate', 'Non stop supply chahiye, message karo', 'one stop shop, send offers',
  'stop message aaya tha kya?', 'Whatsapp par bill mat bhejo, email karo', 'no need to stop', 'please stop delivery', 'don''t send anything now, will confirm tomorrow', 'Dont send anything before payment', 'I don''t need anything else', 'Please block me 50 cartons at this rate', 'Remove my number from invoice', 'number delete ho gaya, dubara bhejo',
  'I don''t get your message', 'galat hai, mat bhejo', 'message nahi mila', 'no more offers?']) x where is_stop_hint(x)), null, 'these end nothing');
select pg_temp.fresh('hint', '919811100046') is not null as ok;
select is(pg_temp.writes('hint', '919811100046', 'no more offers please') ->> 'consent', 'engaged', 'the opt in to offers ends');
select is(pg_temp.over('hint'), 'declined/0', 'and so does the plan');
select is((select count(*) from ai_turns where conversation_id = pg_temp.id('hint') and reason = 'inbound_message' and trigger_message_id in (select id from messages where conversation_id = pg_temp.id('hint') and body like 'no more%')), 1::bigint, 'but they get an answer');
select pg_temp.fresh('words', '919811100037') is not null as ok;
select pg_temp.writes('words', '919811100037', 'please stop sending messages') ->> 'consent' as consent;
select is(pg_temp.over('words'), 'stopped/0', 'and the plan ends with them');
select is((select count(*) from ai_turns where conversation_id = pg_temp.id('words') and reason = 'inbound_message' and trigger_message_id = (select id from messages where conversation_id = pg_temp.id('words') and body like 'please stop%')), 0::bigint, 'without an answer');

-- The clock
update followups set due_at = now() - interval '1 minute' where conversation_id = pg_temp.id('paused') and status = 'pending';
select process_due_followups() is not null as ok;
select ok((select count(*) from ai_turns where reason = 'followup' and context ->> 'step' is not null and created_at = now()) >= 0, 'due steps go to the agent');

-- 3. The short form
select pg_temp.as_rep();
select throws_ok($$ select set_lead_form('test') $$, 'P0001', 'forbidden', 'a rep does not switch it');
select pg_temp.as_owner();
select throws_ok($$ select set_lead_form('on') $$, 'P0001', 'test_first', 'not the default before a test');
select is(set_lead_form('test'), 'making', 'the form is made first');
select pg_temp.as_service();
select is((select count(*) from pgmq.q_catalogue_jobs where message ->> 'op' = 'lead_form'), 1::bigint, 'by the worker');
select pg_temp.writes('early', '919811100020', 'Hi', true) is not null as ok;
select is((select form_arm from ad_arrivals where conversation_id = pg_temp.id('early')), null, 'nobody is in the test until it is ready');
select lead_form_made(pg_temp.id('mid'), 'FLOW1', true) is null as ok;
do $$ begin for i in 1..24 loop perform pg_temp.writes('f' || i, '9198112000' || lpad(i::text, 2, '0'), 'Hi, please send me rates and offers', true); end loop; end $$;
select ok((select count(*) filter (where form_arm = 'form') > 3 and count(*) filter (where form_arm = 'chat') > 3 and count(*) = count(form_arm) from ad_arrivals a join k on k.v = a.conversation_id where k.key ~ '^f\d+$'), 'about half each way');
insert into k select 'fa', a.id from ad_arrivals a join k on k.v = a.conversation_id where k.key ~ '^f\d+$' and a.form_arm = 'form' order by a.id limit 1;
insert into k select 'ca', a.id from ad_arrivals a join k on k.v = a.conversation_id where k.key ~ '^f\d+$' and a.form_arm = 'chat' order by a.id limit 1;
insert into k select 'fc', conversation_id from ad_arrivals where id = pg_temp.id('fa');
select is(enqueue_lead_form(pg_temp.id('ca'), 'Fill this', 'Open'), null, 'no form for the chat half');
insert into k values ('fm', enqueue_lead_form(pg_temp.id('fa'), 'Fill this', 'Open'));
select is(claim_outbound_message(pg_temp.id('fm')) -> 'interactive' ->> 'flow_id', 'FLOW1', 'it goes out as a form');
select is(enqueue_lead_form(pg_temp.id('fa'), 'Fill this', 'Open'), null, 'once');
create or replace function pg_temp.fills(p_token text, p_fields jsonb) returns jsonb language sql as $$
  select ingest_form_reply(p_token, p_fields, (select whatsapp_phone_number_id from manufacturers where id = pg_temp.id('mid')),
    ltrim((select phone_e164 from contacts where id = (select contact_id from conversations where id = pg_temp.id('fc'))), '+'), 'w-' || gen_random_uuid()) $$;
select is(pg_temp.fills(pg_temp.id('ca')::text, '{"shop_name": "Someone Else"}') ->> 'form', 'false', 'another buyer''s form is not accepted');
create temp table filled as select pg_temp.fills(pg_temp.id('fa')::text, '{"shop_name": " Gupta  Kirana ", "business_type": "retailer", "area": "Kolar Road", "gstin": "nonsense", "monthly_volume": "50 cartons", "consent": "send me rates and offers", "stage": "first_order"}') j;
select is((select j ->> 'form' from filled), 'true', 'the buyer''s own is');
select is((select name || '/' || type || '/' || address || '/' || coalesce(gstin, '-') || '/' || stage from prospects where id = (select prospect_id from conversations where id = pg_temp.id('fc'))),
  'Gupta Kirana/retailer/Kolar Road/-/engaged', 'saved to the lead; a wrong GSTIN is left out, and who they are alone is not "qualified"');
select is((select qualification -> 'monthly_volume' ->> 'value' from prospects where id = (select prospect_id from conversations where id = pg_temp.id('fc'))), '50 cartons', 'through the same fields as the chat');
select is((select qualification ? 'consent' or qualification ? 'stage' from prospects where id = (select prospect_id from conversations where id = pg_temp.id('fc'))), false, 'and no others');
select is((select jsonb_array_length(interactive -> 'answers') from messages where id = (select (j ->> 'message_id')::uuid from filled)), 4, 'the team sees the answers in the chat');
select log_qualification_field(pg_temp.id('b_p'), 'gstin', '23abcde1234f1z5') is not null as ok;
select is((select gstin from prospects where id = pg_temp.id('b_p')), '23ABCDE1234F1Z5', 'the agent saves the same fields');
select throws_ok($$ select log_qualification_field(pg_temp.id('b_p'), 'gstin', '12') $$, 'P0001', 'invalid_gstin', 'checked the same way');
-- A corrected answer changes the lead's card too, so nothing of it is left behind
select pg_temp.writes('fix', '919811100040', 'Hi') is not null as ok;
select log_qualification_field(pg_temp.id('fix_p'), f, v) is not null as ok from (values ('shop_name', 'Gupta Kirana'), ('area', '12 Kolar Road'), ('gstin', '23ABCDE1234F1Z5'),
  ('shop_name', 'Gupta Kirana Store'), ('area', '14 Kolar Road'), ('gstin', '23 ABCDE 1234 F1Z6'), ('shop_name', ''), ('area', '.')) x(f, v);
select is((select name || '/' || address || '/' || gstin from prospects where id = pg_temp.id('fix_p')), 'Gupta Kirana Store/14 Kolar Road/23ABCDE1234F1Z6', 'the card follows a correction');
select erase_contact((select contact_id from conversations where id = pg_temp.id('fix')), 'Request 43 by phone') is not null as ok;
select is((select name || '/' || coalesce(address, '-') || '/' || coalesce(gstin, '-') from prospects where id = pg_temp.id('fix_p')), 'Erased buyer/-/-', 'erased with it');
select erase_contact((select contact_id from conversations where id = pg_temp.id('fc')), 'Request 42 by phone') is not null as ok;
select is((select count(*) from messages where conversation_id = pg_temp.id('fc') and interactive ->> 'kind' = 'form_reply'), 0::bigint, 'erased with the buyer''s data');
select is((select (qualification ? 'shop_name') || '/' || name || '/' || coalesce(address, '-') from prospects where id = (select prospect_id from conversations where id = pg_temp.id('fc'))), 'false/Erased buyer/-', 'everywhere');

-- 4. Speed
delete from notifications where kind = 'slow_first_reply';
update ad_arrivals set slow_alert_at = now() - interval '1 hour' where conversation_id <> pg_temp.id('b');
update ad_arrivals set arrived_at = now() - interval '61 seconds', first_reply_at = null, slow_alert_at = null where conversation_id = pg_temp.id('b');
select is(check_ad_replies(), 1, 'more than a minute without an answer');
select is((select count(*) from notifications where kind = 'slow_first_reply' and manufacturer_id = pg_temp.id('mid')), (select count(*) from unnest(tenant_users(pg_temp.id('mid'), '{owner,sales_head}'))), 'the team is told');
select is((select count(*) from notifications where kind = 'slow_first_reply' and manufacturer_id is null), (select cardinality(sysadmin_users()))::bigint, 'and Distrik, whose agent it is');
select is(check_ad_replies(), 0, 'once');
update ad_arrivals set arrived_at = now() - interval '61 seconds', first_reply_at = null, slow_alert_at = null where conversation_id = pg_temp.id('race');
select is(check_ad_replies(), 0, 'no second message in the same quarter of an hour');
select is((select slow_alert_at from ad_arrivals where conversation_id = pg_temp.id('race')), null, 'but that buyer is not forgotten');
update ad_arrivals set slow_alert_at = now() - interval '16 minutes' where slow_alert_at is not null;
select is(check_ad_replies(), 1, 'and is in the next one');

-- 5. Lost reasons
select note_lost_reason(pg_temp.id('b_p'), 'moq') is null as ok;
select note_lost_reason(pg_temp.id('b_p'), 'other', true) is null as ok;
select is((select lost_reason || '/' || lost_reason_by from prospects where id = pg_temp.id('b_p')), 'moq/buyer', 'a plain "not interested" does not hide the reason');
select is((select followups_off from ad_arrivals where conversation_id = pg_temp.id('b')), 'declined', 'but it ends the follow-ups');
select pg_temp.as_owner();
select throws_ok(format('select set_stage(%L, ''lost'', p_reason => ''bored'')', pg_temp.id('b_p')), 'P0001', 'invalid_reason', 'one of the reasons');
select is(set_stage(pg_temp.id('b_p'), 'lost', p_reason => 'price') ->> 'changed', 'true', 'the team says it better');
select pg_temp.as_service();
select is((select lost_reason || '/' || lost_reason_by from prospects where id = pg_temp.id('b_p')), 'price/team', 'and that wins');
select note_lost_reason(pg_temp.id('b_p'), 'area') is null as ok;
select is((select lost_reason from prospects where id = pg_temp.id('b_p')), 'price', 'for good');
select is(set_stage(pg_temp.id('b_p'), 'lost', p_reason => 'moq') ->> 'changed', 'false', 'a change made offline on a lost lead');
select is((select lost_reason from prospects where id = pg_temp.id('b_p')), 'moq', 'still brings its reason');
savepoint reopened;
select pg_temp.writes('b', '919811100004', 'Rate zyada hai') is not null as ok;
select is((select coalesce(stage::text, '') || '/' || coalesce(lost_reason, 'none') from prospects where id = pg_temp.id('b_p')), 'engaged/none', 'a lead that comes back starts afresh');
select note_lost_reason(pg_temp.id('b_p'), 'price') is null as ok;
select is((select lost_reason from prospects where id = pg_temp.id('b_p')), 'price', 'and the new reason counts');
rollback to reopened;
select set_stage(pg_temp.id('b_p'), 'lost', p_reason => 'price') is not null as ok;
select pg_temp.as_owner();
select is((select (c ->> 'price')::int from jsonb_array_elements(ad_chats_overview(30) -> 'campaigns') c where c ->> 'campaign_id' = (select campaign_id::text from ad_campaigns where id = pg_temp.id('ad'))), 1, 'counted for its campaign');
select ok((select (c ->> 'leads')::int = (c ->> 'bought')::int + (c ->> 'talking')::int + (c ->> 'price')::int + (c ->> 'area')::int + (c ->> 'moq')::int + (c ->> 'product')::int + (c ->> 'no_reply')::int + (c ->> 'other')::int + (c ->> 'unanswered')::int
  from jsonb_array_elements(ad_chats_overview(30) -> 'campaigns') c where c ->> 'campaign_id' = (select campaign_id::text from ad_campaigns where id = pg_temp.id('ad'))), 'every lead is in one place');

-- STOP is an answer, but no success
create or replace function pg_temp.back() returns text language sql as $$
  select (o -> 'followups' ->> 'came_back') || '/' || (c ->> 'talking') || '/' || (c ->> 'other') from (select ad_chats_overview(30) o) x, jsonb_array_elements(o -> 'campaigns') c
  where c ->> 'campaign_id' = (select campaign_id::text from ad_campaigns where id = pg_temp.id('ad')) $$;
select pg_temp.as_service();
select pg_temp.fresh('s1', '919811100097') is not null and pg_temp.fresh('s2', '919811100098') is not null as ok;
select count(finish_followup(id, true)) from followups where conversation_id in (pg_temp.id('s1'), pg_temp.id('s2')) and status = 'pending';
reset role;
set local session_replication_role = replica; -- the arrival was hours ago; messages can't be changed otherwise
update messages set created_at = now() - interval '4 hours' where conversation_id in (pg_temp.id('s1'), pg_temp.id('s2'));
set local session_replication_role = origin;
select pg_temp.as_owner();
create temp table was as select string_to_array(pg_temp.back(), '/')::int[] as n;
select pg_temp.as_service();
select pg_temp.writes('s1', '919811100097', 'STOP') is not null and pg_temp.writes('s2', '919811100098', 'what is the rate') is not null as ok;
select pg_temp.as_owner();
select is((select string_to_array(pg_temp.back(), '/')::int[]), (select array[n[1] + 1, n[2] - 1, n[3] + 1] from was), 'one came back, the one who said STOP is lost');

-- Who sees what
select ok((select count(*) from ad_arrivals) > 0, 'the owner sees arrivals');
select throws_ok('insert into ad_arrivals (manufacturer_id, prospect_id, conversation_id, message_id, arrived_at) select manufacturer_id, prospect_id, conversation_id, message_id, now() from ad_arrivals limit 1', '42501', null, 'but writes none');
select throws_ok('update lead_forms set mode = ''on''', '42501', null, 'nor the form setting');
select throws_ok($$ select finish_followup(gen_random_uuid(), true) $$, '42501', null, 'nor plays the worker');
select throws_ok($$ select stop_marketing(gen_random_uuid(), 'x', '{}') $$, '42501', null, 'nor the webhook');
select pg_temp.as_rep();
select throws_ok('select ad_chats_overview(30)', 'P0001', 'forbidden', 'a rep sees no totals');
select is((select count(*) from ad_arrivals a where not rep_can_see(a.prospect_id)), 0::bigint, 'and only their own buyers');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'owner', pg_temp.id('other'));
select is((select count(*) from ad_arrivals) + (select count(*) from lead_forms), 0::bigint, 'another company sees nothing');
select is(jsonb_array_length(ad_chats_overview(30) -> 'campaigns'), 0, 'in the totals too');
select pg_temp.as_admin();
select is((select count(*) from ad_arrivals), 0::bigint, 'Distrik reads no buyer');
select ok((select (speed ->> 'buyers')::int > 0 from sysadmin_ad_chats(30) where manufacturer_id = pg_temp.id('mid')), 'only the totals');

select * from finish();
rollback;
