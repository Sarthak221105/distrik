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

select plan(43);
select pg_temp.as_service();

-- ---------------------------------------------------------------------------
-- Setup: a template with a consent line, Meta assets, a proposed ad campaign
-- for Shakti and one mapped ad.
-- ---------------------------------------------------------------------------
create temp table k (key text primary key, v uuid);
grant select, insert on k to authenticated;
insert into k values ('template', sysadmin_upsert_ad_template(null, jsonb_build_object(
  'name', 'Kirana rates', 'headline', 'Distributor rates on Shakti masala', 'body', 'Margins that work for your shop',
  'prefilled_text', 'Hi, please send me distributor rates and offers', 'consent_phrase', 'send me distributor rates and offers',
  'status', 'active')));
select sysadmin_set_meta_assets('11111111-1111-4111-8111-111111111111',
  '{"page_id": "PAGE-1", "ad_account_id": "act_111", "waba_id": "WABA-1"}');
insert into k values ('ad_campaign', sysadmin_propose_ad_campaign('11111111-1111-4111-8111-111111111111',
  (select v from k where key = 'template'),
  array[(select id from products where manufacturer_id = '11111111-1111-4111-8111-111111111111' and status = 'active' limit 1)],
  'Bhopal', 150000));
insert into k values ('campaign', (select campaign_id from ad_campaigns where id = (select v from k where key = 'ad_campaign')));
select sysadmin_map_ad((select v from k where key = 'ad_campaign'), 'AD-1', 'SET-1', 'Creative A');

select is((select kind from campaigns where id = (select v from k where key = 'campaign')), 'inbound',
  'an ad campaign feeds an inbound Distrik campaign');
select is((select status::text from campaigns where id = (select v from k where key = 'campaign')), 'live',
  'the inbound campaign is live without discovery');
select is((select count(*) from campaign_jobs where campaign_id = (select v from k where key = 'campaign'))::int, 0,
  'no discovery jobs for an inbound campaign');
select is(advance_campaign((select v from k where key = 'campaign'))::text, 'live',
  'advance_campaign leaves an inbound campaign alone');
select throws_ok($$ select sysadmin_upsert_ad_template(null, '{"name":"x","headline":"x","body":"x",
    "prefilled_text":"Hi there","consent_phrase":"send me offers"}') $$,
  'P0001', 'consent_phrase_missing', 'a template cannot be saved without its consent line in the prefilled message');

-- ---------------------------------------------------------------------------
-- 1. The old call without a referral behaves as before
-- ---------------------------------------------------------------------------
select is((ingest_inbound_message('sandbox-shakti-001', '919900011101', 'wamid.LS-1', 'Rate kya hai?', now(), 'Plain Buyer')
           ->> 'lead_source'), null, 'a message without referral or code has no lead source');
select is((select cs.status from consents cs join contacts c on c.id = cs.contact_id where c.phone_e164 = '+919900011101'),
  'engaged'::consent_status, 'a buyer who writes first is still engaged');
select is((select count(*) from prospect_attributions a join contacts c on c.prospect_id = a.prospect_id
           where c.phone_e164 = '+919900011101')::int, 0, 'no attribution row without a source');
select is((select p.first_source from prospects p join contacts c on c.prospect_id = p.id where c.phone_e164 = '+919900011101'),
  'whatsapp_inbound', 'the prospect is marked as a WhatsApp inbound lead');

-- ---------------------------------------------------------------------------
-- 2. Ad lead that kept the consent line: opted in to offers
-- ---------------------------------------------------------------------------
create temp table r as select ingest_inbound_message('sandbox-shakti-001', '919900011102', 'wamid.LS-2',
  'Hi, please send me distributor rates and offers', now(), 'Ad Buyer', null, null, null, null, 'whatsapp',
  '{"source_id": "AD-1", "source_type": "ad", "headline": "Distributor rates on Shakti masala", "ctwa_clid": "CLID-2"}') as j;
select is((select j ->> 'consent' from r), 'opted_in', 'the consent line in the text opts the buyer in');
select is((select cs.evidence ->> 'text' from consents cs join contacts c on c.id = cs.contact_id where c.phone_e164 = '+919900011102'),
  'Hi, please send me distributor rates and offers', 'the evidence is the text that arrived');
select is((select cs.evidence ->> 'scope' from consents cs join contacts c on c.id = cs.contact_id where c.phone_e164 = '+919900011102'),
  'marketing', 'the consent covers offers');
select is((select cs.source from consents cs join contacts c on c.id = cs.contact_id where c.phone_e164 = '+919900011102'),
  'ctwa_ad', 'the consent source is the ad');
select is((select a.campaign_id from prospect_attributions a where a.external_id = 'wamid.LS-2'),
  (select v from k where key = 'campaign'), 'the attribution links the ad''s campaign');
select ok((select a.lead_source_id is not null and a.is_first_touch and a.ctwa_clid = 'CLID-2'
           from prospect_attributions a where a.external_id = 'wamid.LS-2'),
  'the attribution keeps the lead source, the click id and first touch');
select is((select p.first_source || '|' || (p.campaign_id = (select v from k where key = 'campaign'))::text
           from prospects p where p.id = (select (j ->> 'prospect_id')::uuid from r)),
  'ctwa_ad|true', 'the new prospect records the ad and joins the campaign');
select is((select t.context ->> 'ad_headline' from ai_turns t where t.id = (select (j ->> 'turn_id')::uuid from r)),
  'Distributor rates on Shakti masala', 'the AI turn knows which ad the buyer came from');

-- Replaying the same delivery changes nothing
select is((ingest_inbound_message('sandbox-shakti-001', '919900011102', 'wamid.LS-2',
  'Hi, please send me distributor rates and offers', now(), 'Ad Buyer', null, null, null, null, 'whatsapp',
  '{"source_id": "AD-1", "source_type": "ad"}') ->> 'duplicate'), 'true', 'a replayed ad message is a duplicate');
select is((select count(*) from prospect_attributions where external_id = 'wamid.LS-2')::int, 1, 'still one attribution');

-- The same buyer taps another ad later: no new prospect, not a first touch, no arrival note
create temp table r2 as select ingest_inbound_message('sandbox-shakti-001', '919900011102', 'wamid.LS-2b',
  'Hello again', now(), 'Ad Buyer', null, null, null, null, 'whatsapp',
  '{"source_id": "AD-1", "source_type": "ad", "ctwa_clid": "CLID-2b"}') as j;
select is((select j ->> 'new_prospect' from r2), 'false', 'a returning buyer is not a new prospect');
select is((select is_first_touch from prospect_attributions where external_id = 'wamid.LS-2b'), false,
  'the second ad tap is not the first touch');
select is((select t.context ->> 'lead_source' from ai_turns t where t.id = (select (j ->> 'turn_id')::uuid from r2)), null,
  'no first-contact note for a returning buyer');
select is((select cs.status from consents cs join contacts c on c.id = cs.contact_id where c.phone_e164 = '+919900011102'),
  'opted_in'::consent_status, 'an earlier opt in is not downgraded');

-- ---------------------------------------------------------------------------
-- 3. Ad lead that edited the text: engaged, service only
-- ---------------------------------------------------------------------------
select is((ingest_inbound_message('sandbox-shakti-001', '919900011103', 'wamid.LS-3', 'Hi, what is the price?', now(),
  'Edited Buyer', null, null, null, null, 'whatsapp', '{"source_id": "AD-1", "source_type": "ad"}') ->> 'consent'),
  'engaged', 'without the consent line the buyer is engaged, not opted in');
select is((select cs.evidence ->> 'scope' from consents cs join contacts c on c.id = cs.contact_id where c.phone_e164 = '+919900011103'),
  'service', 'the consent covers replies only');

-- ---------------------------------------------------------------------------
-- 4. Boosted post or an ad made outside Distrik: recorded, never fails
-- ---------------------------------------------------------------------------
select lives_ok($$ select ingest_inbound_message('sandbox-shakti-001', '919900011104', 'wamid.LS-4',
  'Hi, please send me distributor rates and offers', now(), 'Post Buyer', null, null, null, null, 'whatsapp',
  '{"source_id": "POST-9", "source_type": "post", "headline": "Diwali stock"}') $$, 'an unmatched referral does not fail');
select ok((select kind = 'ctwa_ad' and campaign_id is null and lead_source_id is null and source_type = 'post'
           from prospect_attributions where external_id = 'wamid.LS-4'),
  'the boosted post is recorded as an ad lead with no campaign');
select is((select cs.status from consents cs join contacts c on c.id = cs.contact_id where c.phone_e164 = '+919900011104'),
  'engaged'::consent_status, 'an unmatched ad has no consent line to check, so the buyer is engaged');

-- ---------------------------------------------------------------------------
-- 5. Policy ad_lead_reply = approval: the buyer waits in Lead Review
-- ---------------------------------------------------------------------------
update autonomy_policies set tier = 'approval'
where manufacturer_id = '11111111-1111-4111-8111-111111111111' and action_type = 'ad_lead_reply';
create temp table r5 as select ingest_inbound_message('sandbox-shakti-001', '919900011105', 'wamid.LS-5',
  'Hi, please send me distributor rates and offers', now(), 'Held Buyer', null, null, null, null, 'whatsapp',
  '{"source_id": "AD-1", "source_type": "ad"}') as j;
select is((select review_status::text from prospects where id = (select (j ->> 'prospect_id')::uuid from r5)), 'pending',
  'the ad lead waits in Lead Review');
select is((select j ->> 'turn_id' from r5), null, 'the AI does not reply yet');
select ok((select ai_paused and paused_reason = 'ad_lead_review' from conversations
           where id = (select (j ->> 'conversation_id')::uuid from r5)), 'the conversation is paused for review');
grant select on r5 to authenticated;
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'owner', '11111111-1111-4111-8111-111111111111');
select is((review_prospects(array[(select (j ->> 'prospect_id')::uuid from r5)], 'approve') ->> 'updated'), '1',
  'the owner approves the lead');
select pg_temp.as_service();
select ok((select not ai_paused from conversations where id = (select (j ->> 'conversation_id')::uuid from r5)),
  'approval releases the AI');
select is((select count(*) from ai_turns where conversation_id = (select (j ->> 'conversation_id')::uuid from r5))::int, 1,
  'and queues its first reply');

-- human_only: the AI stays paused
update autonomy_policies set tier = 'human_only'
where manufacturer_id = '11111111-1111-4111-8111-111111111111' and action_type = 'ad_lead_reply';
select is((ingest_inbound_message('sandbox-shakti-001', '919900011106', 'wamid.LS-6', 'Hi', now(), 'Rep Buyer', null, null,
  null, null, 'whatsapp', '{"source_id": "AD-1", "source_type": "ad"}') ->> 'turn_id'), null,
  'human only: no AI reply');
update autonomy_policies set tier = 'autonomous'
where manufacturer_id = '11111111-1111-4111-8111-111111111111' and action_type = 'ad_lead_reply';

-- ---------------------------------------------------------------------------
-- 6. Short codes (QR codes, referral links, expos)
-- ---------------------------------------------------------------------------
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'owner', '11111111-1111-4111-8111-111111111111');
select lives_ok($$ select create_lead_source('qr', 'Indore expo stall', 'qr-idr-01') $$, 'an owner adds a QR lead source');
select throws_ok($$ select create_lead_source('ctwa_ad', 'Sneaky ad', 'AD-X') $$, 'P0001', 'invalid_kind',
  'ad sources are created by Distrik only');
select pg_temp.as_service();
select is((ingest_inbound_message('sandbox-shakti-001', '919900011107', 'wamid.LS-7', 'Hi Shakti, QR-IDR-01', now(),
  'Expo Buyer') ->> 'lead_source'), 'qr', 'the short code in the text sets the lead source');
select is((select first_source from prospects p join contacts c on c.prospect_id = p.id where c.phone_e164 = '+919900011107'),
  'qr', 'the prospect is marked as a QR lead');

-- ---------------------------------------------------------------------------
-- 7. Discovery never queues inbound sources
-- ---------------------------------------------------------------------------
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'owner', '11111111-1111-4111-8111-111111111111');
insert into k values ('discovery', create_campaign('Kirana stores in Ujjain',
  array[(select id from products where manufacturer_id = '11111111-1111-4111-8111-111111111111' and status = 'active' limit 1)],
  'Ujjain', 'Madhya Pradesh'));
select pg_temp.as_service();
select is((select count(*) from campaign_jobs j join sources s on s.id = j.source_id
           where j.campaign_id = (select v from k where key = 'discovery') and s.kind = 'inbound')::int, 0,
  'create_campaign queues no inbound source');

-- ---------------------------------------------------------------------------
-- 8. Isolation: another tenant and the system admin see none of it
-- ---------------------------------------------------------------------------
select pg_temp.as_user('a0000000-0000-4000-8000-000000000006', 'owner', '22222222-2222-4222-8222-222222222222');
select is((select count(*) from prospect_attributions)::int, 0, 'another tenant sees no attributions');
select is((select count(*) from lead_sources)::int, 0, 'another tenant sees no lead sources');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000004', 'system_admin', null);
select is((select count(*) from prospect_attributions)::int, 0, 'the system admin cannot read attributions');

select * from finish();
rollback;
