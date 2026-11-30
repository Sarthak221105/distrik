-- Local demo data for the Ads and Ad wallet screens (sandbox only).
--
-- Gives Shakti Foods Meta assets, a funded wallet, a running campaign with
-- two weeks of spend and a few buyers who arrived from the ad, plus a second
-- campaign awaiting the owner's approval and a change request.
--
-- Run against the LOCAL database only, after `supabase db reset`:
--   docker exec -i supabase_db_<project> psql -U postgres -d postgres < supabase/demo/ads_demo.sql
-- The database tests expect the plain seed, so reset again before `supabase test db`.

do $$
declare
  v_mid constant uuid := '11111111-1111-4111-8111-111111111111';
  v_product uuid;
  v_template uuid;
  v_running uuid;
  v_pending uuid;
  v_day date;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_i integer;
  v_spend bigint;
begin
  if exists (select 1 from public.ad_campaigns where manufacturer_id = v_mid) then
    raise notice 'Shakti already has ad campaigns; nothing to do';
    return;
  end if;

  select id into v_product from public.products where manufacturer_id = v_mid and status = 'active' order by name limit 1;

  -- supabase/demo/ad_templates.sql may have created it already.
  select id into v_template from public.ad_templates where name = 'Kirana distributor rates';
  v_template := public.sysadmin_upsert_ad_template(v_template, jsonb_build_object(
    'name', 'Kirana distributor rates',
    'goal', 'new_retailers',
    'audience', jsonb_build_array('kirana', 'general_trade'),
    'categories', jsonb_build_array('spices', 'masala'),
    'headline', 'Distributor rates from {brand}',
    'body', 'Kirana and general store owners in {city}: {product} at distributor rates.[ Only {price}.] Better margins, weekly delivery, no minimum for the first order.',
    'prefilled_text', 'Hi, please send me distributor rates and offers',
    'consent_phrase', 'send me distributor rates and offers',
    'languages', jsonb_build_array('en', 'hi'),
    'variants', jsonb_build_object('hi', jsonb_build_object(
      'headline', '{brand} के डिस्ट्रीब्यूटर रेट',
      'body', '{city} के किराना और जनरल स्टोर मालिक: {product} सीधे कंपनी के रेट पर।[ सिर्फ {price}।] बेहतर मार्जिन, हर हफ्ते डिलीवरी।',
      'prefilled_text', 'नमस्ते, please send me distributor rates and offers')),
    'image_slot', 'product_photo',
    'status', 'active'));

  perform public.sysadmin_set_meta_assets(v_mid, jsonb_build_object(
    'page_id', '104455667788990', 'ad_account_id', 'act_2211334455', 'waba_id', '102290129340398',
    'dataset_id', '880011223344', 'business_verification', 'verified', 'status', 'connected'));

  perform public.wallet_top_up(v_mid, 5000000, 'DEMO-UTR-0001', 'HDFC ••4821', 'Opening balance');

  -- A campaign that has been running for two weeks
  v_running := public.sysadmin_propose_ad_campaign(v_mid, v_template, array[v_product], 'Bhopal', 150000, 20,
    v_today - 14, null, 'hi');
  update public.ad_campaigns
  set status = 'active', approved_by = 'a0000000-0000-4000-8000-000000000001', approved_at = now() - interval '14 days',
      meta_campaign_id = '120200000000000001', meta_adset_id = '120200000000000002', meta_review_status = 'approved',
      created_at = now() - interval '15 days'
  where id = v_running;
  perform public.sysadmin_map_ad(v_running, '120211234567890123', '120200000000000002', 'Hindi creative A');
  perform public.sysadmin_map_ad(v_running, '120211234567890124', '120200000000000002', 'English creative B');

  for v_i in 1..14 loop
    v_day := v_today - (14 - v_i);
    v_spend := 90000 + ((v_i * 7919) % 60000);
    perform public.record_ad_spend(v_running, v_day, v_spend, v_spend * 12, v_spend / 900, (v_spend / 18000)::integer,
      jsonb_build_object(
        '120211234567890123', jsonb_build_object('spend_paise', v_spend * 6 / 10, 'conversations', (v_spend / 18000) * 6 / 10),
        '120211234567890124', jsonb_build_object('spend_paise', v_spend - v_spend * 6 / 10,
                                                 'conversations', (v_spend / 18000) - (v_spend / 18000) * 6 / 10)));
    perform public.wallet_debit_spend(v_running, v_day);
  end loop;

  -- Buyers who messaged from the ad
  perform public.ingest_inbound_message('sandbox-shakti-001', '919827010077', 'wamid.DEMO-AD-1',
    'Hi, please send me distributor rates and offers', now() - interval '6 days', 'Suresh Kirana', null, null, null, null, 'whatsapp',
    '{"source_id": "120211234567890123", "source_type": "ad", "headline": "Distributor rates on Shakti masala", "ctwa_clid": "DEMO-CLID-1"}');
  perform public.ingest_inbound_message('sandbox-shakti-001', '919827010078', 'wamid.DEMO-AD-2',
    'Hi, rates please', now() - interval '3 days', 'Gupta General Store', null, null, null, null, 'whatsapp',
    '{"source_id": "120211234567890124", "source_type": "ad", "headline": "Distributor rates on Shakti masala", "ctwa_clid": "DEMO-CLID-2"}');
  perform public.ingest_inbound_message('sandbox-shakti-001', '919827010079', 'wamid.DEMO-POST-1',
    'Price list?', now() - interval '1 day', 'Sharma Provision', null, null, null, null, 'whatsapp',
    '{"source_id": "987654321", "source_type": "post"}');
  update public.prospects set stage = 'qualified', stage_changed_at = now() - interval '2 days'
  where id = (select prospect_id from public.prospect_attributions where external_id = 'wamid.DEMO-AD-1');

  -- A second campaign waiting for the owner, and a budget change request
  v_pending := public.sysadmin_propose_ad_campaign(v_mid, v_template, array[v_product], 'Indore', 120000, 15,
    v_today + 1, v_today + 30, 'en');
  perform public.request_ad_change(v_running, '{"daily_budget_paise": 200000}', 'Bhopal is converting; raise the budget');

  raise notice 'Demo ads ready: running %, pending %', v_running, v_pending;
end
$$;
