-- Lead acquisition, part 1: lead sources and attribution.
--
-- Buyers who write first (Click to WhatsApp ads, QR codes, referrals, expos,
-- IndiaMART enquiries) are recorded with where they came from. The consent
-- gate in enqueue_outbound_message is unchanged: nothing here lets Distrik
-- message anyone who has not written first.

-- ---------------------------------------------------------------------------
-- 1. Sources: discovery adapters vs inbound channels
-- ---------------------------------------------------------------------------
alter table public.sources
  add column kind text not null default 'discovery' check (kind in ('discovery', 'inbound'));

insert into public.sources (name, adapter, kind, lawful_basis, terms_note, enabled, config) values
  ('Click to WhatsApp ads', 'ctwa_ad', 'inbound',
   'The buyer starts the chat by tapping an ad and sending a message to the manufacturer''s WhatsApp number.',
   'Recorded per message with the ad id and the text the buyer sent.', true, '{}'),
  ('IndiaMART enquiries', 'indiamart', 'inbound',
   'The buyer sent an enquiry to the manufacturer through IndiaMART Lead Manager.',
   'No WhatsApp message is sent until the buyer writes on WhatsApp.', true, '{}'),
  ('WhatsApp inbound', 'whatsapp_inbound', 'inbound',
   'The buyer wrote to the manufacturer''s WhatsApp number (QR code, referral link or directly).',
   'Recorded per message.', true, '{}')
on conflict (name) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Campaign kind: discovery campaigns find buyers, inbound campaigns
--    receive them (ads, QR codes). Inbound campaigns never run discovery.
-- ---------------------------------------------------------------------------
alter table public.campaigns
  add column kind text not null default 'discovery' check (kind in ('discovery', 'inbound'));

-- create_campaign: unchanged except that inbound sources are never queued.
create or replace function public.create_campaign(
  p_objective text,
  p_product_ids uuid[],
  p_city text,
  p_state text,
  p_category text default null,
  p_target_count integer default 75,
  p_parsed jsonb default '{}'::jsonb,
  p_name text default null
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_mid uuid := public.auth_mid();
  v_id uuid;
  v_source record;
  v_jobs integer := 0;
  v_job uuid;
begin
  if not public.is_manager() then
    perform public.app_error('forbidden', 'Only an owner or sales head can start a campaign', null);
  end if;
  if coalesce(trim(p_objective), '') = '' then
    perform public.app_error('objective_required', 'Describe the market you want to sell into', 'objective');
  end if;
  if coalesce(trim(p_city), '') = '' then
    perform public.app_error('city_required', 'Pick a city for this campaign', 'city');
  end if;
  if p_product_ids is null or cardinality(p_product_ids) = 0 then
    perform public.app_error('products_required', 'Pick at least one product', 'product_ids');
  end if;
  if exists (select 1 from unnest(p_product_ids) pid
             where not exists (select 1 from public.products where id = pid and manufacturer_id = v_mid and status = 'active')) then
    perform public.app_error('invalid_product', 'A selected product is not active in your catalogue', 'product_ids');
  end if;
  if p_target_count is null or p_target_count < 1 or p_target_count > 500 then
    perform public.app_error('invalid_target', 'Target count must be between 1 and 500', 'target_count');
  end if;

  insert into public.campaigns (manufacturer_id, name, product_ids, objective_text, parsed_intent, target_geo,
    target_city, target_state, target_category, target_count, status, status_detail, created_by)
  values (v_mid, coalesce(nullif(trim(p_name), ''), initcap(p_city) || ' · ' || to_char(now() at time zone 'Asia/Kolkata', 'Mon YYYY')),
    p_product_ids, p_objective, coalesce(p_parsed, '{}'::jsonb),
    jsonb_build_object('city', p_city, 'state', p_state), initcap(trim(p_city)), p_state, p_category, p_target_count,
    'discovering', 'Finding buyers', auth.uid())
  returning id into v_id;

  for v_source in
    select * from public.sources
    where enabled and kind = 'discovery' and coalesce(trim(lawful_basis), '') <> '' and adapter <> 'csv_upload'
  loop
    insert into public.campaign_jobs (manufacturer_id, campaign_id, step, source_id)
    values (v_mid, v_id, 'ingest', v_source.id)
    returning id into v_job;
    perform pgmq.send('ingest', jsonb_build_object('campaign_job_id', v_job));
    v_jobs := v_jobs + 1;
  end loop;

  if v_jobs = 0 then
    update public.campaigns
    set status_detail = 'No automatic source is enabled: import your own buyer list in Lead Review', stalled_step = 'ingest'
    where id = v_id;
    perform public.notify_users(v_mid, public.permitted_users(v_mid, 'review_leads'), 'campaign_needs_sourcing',
      'Add buyers to your campaign', p_objective, '/leads?campaign=' || v_id || '&import=1',
      'campaign_sourcing:' || v_id, '{in_app,email}');
  end if;

  insert into public.product_events (manufacturer_id, user_id, name, properties)
  values (v_mid, auth.uid(), 'campaign_started', jsonb_build_object('campaign_id', v_id, 'sources', v_jobs));
  return v_id;
end
$$;

-- Inbound campaigns go live at once and have no discovery steps. Internal:
-- called by create_inbound_campaign and by the system admin ad setup.
create or replace function public.create_inbound_campaign_for(
  p_manufacturer uuid, p_name text, p_product_ids uuid[], p_city text, p_state text default null
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_products uuid[] := coalesce(p_product_ids, '{}');
begin
  if coalesce(trim(p_name), '') = '' then
    perform public.app_error('name_required', 'Name the campaign', 'name');
  end if;
  if exists (select 1 from unnest(v_products) pid
             where not exists (select 1 from public.products where id = pid and manufacturer_id = p_manufacturer and status = 'active')) then
    perform public.app_error('invalid_product', 'A selected product is not active in the catalogue', 'product_ids');
  end if;
  insert into public.campaigns (manufacturer_id, kind, name, product_ids, objective_text, target_geo, target_city,
    target_state, status, status_detail, created_by, launched_at)
  values (p_manufacturer, 'inbound', trim(p_name), v_products, 'Buyers who write first: ' || trim(p_name),
    jsonb_build_object('city', p_city, 'state', p_state), nullif(initcap(trim(coalesce(p_city, ''))), ''), p_state,
    'live', 'Receiving buyer messages', auth.uid(), now())
  returning id into v_id;
  return v_id;
end
$$;

create or replace function public.create_inbound_campaign(
  p_name text, p_product_ids uuid[], p_city text default null, p_state text default null
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_manager() then
    perform public.app_error('forbidden', 'Only an owner or sales head can create a campaign', null);
  end if;
  return public.create_inbound_campaign_for(public.auth_mid(), p_name, p_product_ids, p_city, p_state);
end
$$;

-- advance_campaign drives the discovery state machine; inbound campaigns
-- have none. The discovery body is kept as is under a new name.
alter function public.advance_campaign(uuid) rename to advance_discovery_campaign;

create or replace function public.advance_campaign(p_campaign uuid)
returns public.campaign_status
language plpgsql security definer
set search_path = public
as $$
declare
  v_kind text;
  v_status public.campaign_status;
begin
  select kind, status into v_kind, v_status from public.campaigns where id = p_campaign;
  if v_kind = 'inbound' then
    return v_status;
  end if;
  return public.advance_discovery_campaign(p_campaign);
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Lead sources (per manufacturer) and attribution (per prospect)
-- ---------------------------------------------------------------------------
create table public.lead_sources (
  id uuid primary key default gen_random_uuid(),
  manufacturer_id uuid not null references public.manufacturers(id) on delete cascade,
  kind text not null check (kind in ('ctwa_ad', 'indiamart', 'qr', 'referral', 'expo', 'google_ads', 'whatsapp_inbound')),
  campaign_id uuid references public.campaigns(id) on delete set null,
  label text not null,
  -- Put in a wa.me link's prefilled text (wa.me/<number>?text=Hi%20QR-BPL-01)
  -- so the first message says where the buyer came from.
  short_code text unique check (short_code ~ '^[A-Z0-9][A-Z0-9-]{2,23}$'),
  config jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.lead_sources (manufacturer_id, kind);

create table public.prospect_attributions (
  id uuid primary key default gen_random_uuid(),
  manufacturer_id uuid not null references public.manufacturers(id) on delete cascade,
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  lead_source_id uuid references public.lead_sources(id) on delete set null,
  campaign_id uuid references public.campaigns(id) on delete set null,
  kind text not null check (kind in ('ctwa_ad', 'indiamart', 'qr', 'referral', 'expo', 'google_ads', 'whatsapp_inbound')),
  -- wamid for WhatsApp arrivals, UNIQUE_QUERY_ID for IndiaMART
  external_id text not null,
  ad_id text,
  adset_id text,
  source_type text,
  ctwa_clid text,
  headline text,
  payload jsonb not null default '{}'::jsonb,
  is_first_touch boolean not null default false,
  created_at timestamptz not null default now(),
  unique (manufacturer_id, kind, external_id)
);
create index on public.prospect_attributions (prospect_id, created_at);
create index on public.prospect_attributions (manufacturer_id, kind, created_at desc);
create index on public.prospect_attributions (campaign_id) where campaign_id is not null;

alter table public.prospects
  add column first_source text,
  add column first_lead_source_id uuid references public.lead_sources(id) on delete set null;

alter table public.lead_sources enable row level security;
alter table public.prospect_attributions enable row level security;
-- New tables get no default grants for signed-in users (20261018000300); RLS narrows these.
grant select on public.lead_sources, public.prospect_attributions to authenticated;

-- Tenants read their own rows. Writes go through security definer functions
-- only. No system admin policy: the console uses aggregate functions.
create policy tenant_read on public.lead_sources for select to authenticated
  using (manufacturer_id = public.auth_mid());
create policy tenant_read on public.prospect_attributions for select to authenticated
  using (manufacturer_id = public.auth_mid()
         and (public.auth_role() <> 'rep' or public.rep_can_see(prospect_id)));

create or replace function public.create_lead_source(
  p_kind text, p_label text, p_short_code text default null, p_campaign uuid default null
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_mid uuid := public.auth_mid();
  v_code text := nullif(upper(btrim(coalesce(p_short_code, ''))), '');
  v_id uuid;
begin
  if not public.is_manager() then
    perform public.app_error('forbidden', 'Only an owner or sales head can add a lead source', null);
  end if;
  if p_kind not in ('qr', 'referral', 'expo', 'whatsapp_inbound') then
    perform public.app_error('invalid_kind', 'Ads and IndiaMART are connected by Distrik', 'kind');
  end if;
  if coalesce(btrim(p_label), '') = '' then
    perform public.app_error('label_required', 'Name the lead source', 'label');
  end if;
  if v_code is not null and v_code !~ '^[A-Z0-9][A-Z0-9-]{2,23}$' then
    perform public.app_error('invalid_short_code', 'Use 3 to 24 letters, digits or dashes', 'short_code');
  end if;
  if v_code is not null and exists (select 1 from public.lead_sources where short_code = v_code) then
    perform public.app_error('short_code_taken', 'This code is already in use', 'short_code');
  end if;
  if p_campaign is not null and not exists (select 1 from public.campaigns where id = p_campaign and manufacturer_id = v_mid) then
    perform public.app_error('not_found', 'Campaign not found', 'campaign_id');
  end if;
  insert into public.lead_sources (manufacturer_id, kind, campaign_id, label, short_code, created_by)
  values (v_mid, p_kind, p_campaign, btrim(p_label), v_code, auth.uid())
  returning id into v_id;
  perform public.write_audit(v_mid, 'create_lead_source', 'lead_source', v_id,
    jsonb_build_object('kind', p_kind, 'short_code', v_code));
  return v_id;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Autonomy: what happens when a new buyer arrives from an ad
--    autonomous: the AI replies at once
--    approval:   the buyer waits in Lead Review; approving lets the AI reply
--    human_only: the AI stays paused and the team is notified
-- ---------------------------------------------------------------------------
create or replace function public.seed_autonomy_policies()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  insert into public.autonomy_policies (manufacturer_id, action_type, tier, description) values
    (new.id, 'research', 'autonomous', 'Research buyers'),
    (new.id, 'send_catalogue', 'autonomous', 'Send the approved catalogue'),
    (new.id, 'followup', 'autonomous', 'Follow up on silent conversations'),
    (new.id, 'standard_answer', 'autonomous', 'Answer standard product questions'),
    (new.id, 'schedule_callback', 'autonomous', 'Schedule a callback'),
    (new.id, 'reorder_reminder', 'autonomous', 'Remind a customer when a reorder is due'),
    (new.id, 'standard_quotation', 'autonomous', 'Quote at a price the rules allow'),
    (new.id, 'ad_lead_reply', 'autonomous', 'Reply to new buyers who arrive from an ad'),
    (new.id, 'price_below_floor', 'approval', 'A price below the floor'),
    (new.id, 'special_payment_terms', 'approval', 'Special payment terms'),
    (new.id, 'credit', 'approval', 'Credit'),
    (new.id, 'sample', 'approval', 'Free samples'),
    (new.id, 'custom_quotation', 'approval', 'A custom quotation'),
    (new.id, 'contract_change', 'human_only', 'Contract changes'),
    (new.id, 'legal_commitment', 'human_only', 'Legal commitments'),
    (new.id, 'large_credit', 'human_only', 'Large credit exposure'),
    (new.id, 'appoint_distributor', 'human_only', 'Appointing a strategic distributor')
  on conflict do nothing;
  return new;
end
$$;

insert into public.autonomy_policies (manufacturer_id, action_type, tier, description)
select id, 'ad_lead_reply', 'autonomous', 'Reply to new buyers who arrive from an ad' from public.manufacturers
on conflict do nothing;

-- A buyer held for review (tier approval) is released to the AI when the
-- team approves the prospect in Lead Review.
create or replace function public.release_held_ad_lead()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_conv public.conversations%rowtype;
begin
  if new.review_status = 'approved' and old.review_status is distinct from 'approved'
     and coalesce((new.research ->> 'held_for_review')::boolean, false) then
    update public.prospects set research = research - 'held_for_review' where id = new.id;
    for v_conv in
      select * from public.conversations where prospect_id = new.id and ai_paused and paused_reason = 'ad_lead_review'
    loop
      update public.conversations set ai_paused = false, paused_reason = null, paused_by = null, paused_at = null
      where id = v_conv.id;
      perform public.enqueue_ai_turn(v_conv.id, 'inbound_message',
        (select id from public.messages where conversation_id = v_conv.id and direction = 'inbound'
         order by created_at desc limit 1),
        jsonb_build_object('released_after_review', true));
    end loop;
  end if;
  return new;
end
$$;
create trigger prospects_release_held_ad_lead after update of review_status on public.prospects
  for each row execute function public.release_held_ad_lead();

-- ---------------------------------------------------------------------------
-- 5. Inbound ingestion with CTWA referral and short codes.
--    Same behaviour as before when p_referral is null and no short code is in
--    the text. Replaces the old signature in one step.
-- ---------------------------------------------------------------------------
drop function public.ingest_inbound_message(text, text, text, text, timestamptz, text, text, text, text, text, public.channel);

create function public.ingest_inbound_message(
  p_phone_number_id text,
  p_from text,
  p_provider_message_id text,
  p_body text,
  p_sent_at timestamptz default now(),
  p_profile_name text default null,
  p_media_path text default null,
  p_media_type text default null,
  p_media_mime text default null,
  p_media_filename text default null,
  p_channel public.channel default 'whatsapp',
  p_referral jsonb default null
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_mid uuid;
  v_phone text;
  v_contact public.contacts%rowtype;
  v_prospect public.prospects%rowtype;
  v_conv public.conversations%rowtype;
  v_msg uuid;
  v_turn uuid;
  v_ref text;
  v_lower text := lower(coalesce(p_body, ''));
  v_consent public.consent_status;
  v_po uuid;
  v_new_prospect boolean := false;
  -- attribution
  v_referral jsonb := nullif(p_referral, '{}'::jsonb);
  v_ad_id text;
  v_kind text;
  v_lead_source public.lead_sources%rowtype;
  v_campaign uuid;
  v_ad_campaign uuid;
  v_consent_phrase text;
  v_scope text;
  v_tier public.autonomy_tier := 'autonomous';
  v_source_id uuid;
  v_ai_context jsonb := '{}'::jsonb;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Webhook only', null);
  end if;

  -- duplicate delivery: harmless
  select id into v_msg from public.messages where provider_message_id = p_provider_message_id;
  if v_msg is not null then
    return jsonb_build_object('duplicate', true, 'message_id', v_msg);
  end if;

  select id into v_mid from public.manufacturers where whatsapp_phone_number_id = p_phone_number_id;
  if v_mid is null then
    perform public.app_error('unknown_business_number', 'No manufacturer for this business number', 'phone_number_id');
  end if;

  -- Where the buyer came from: a Click to WhatsApp ad (referral), else a
  -- short code in the text (QR code, referral link, expo).
  if v_referral is not null then
    v_kind := 'ctwa_ad';
    v_ad_id := nullif(v_referral ->> 'source_id', '');
    if v_ad_id is not null and (v_referral ->> 'source_type') is distinct from 'post' then
      select am.ad_campaign_id, ac.campaign_id, t.consent_phrase
      into v_ad_campaign, v_campaign, v_consent_phrase
      from public.ad_mappings am
      join public.ad_campaigns ac on ac.id = am.ad_campaign_id
      left join public.ad_templates t on t.id = ac.template_id
      where am.meta_ad_id = v_ad_id and am.manufacturer_id = v_mid;
      if v_ad_campaign is not null then
        select * into v_lead_source from public.lead_sources
        where manufacturer_id = v_mid and kind = 'ctwa_ad' and (config ->> 'ad_campaign_id') = v_ad_campaign::text
        limit 1;
      end if;
    end if;
    v_ai_context := jsonb_build_object('lead_source', 'ctwa_ad', 'ad_headline', v_referral ->> 'headline',
      'ad_body', left(v_referral ->> 'body', 500), 'campaign_id', v_campaign);
  else
    select * into v_lead_source from public.lead_sources ls
    where ls.manufacturer_id = v_mid and ls.active and ls.short_code is not null
      and position(lower(ls.short_code) in v_lower) > 0
    order by length(ls.short_code) desc
    limit 1;
    if v_lead_source.id is not null then
      v_kind := v_lead_source.kind;
      v_campaign := v_lead_source.campaign_id;
      v_ai_context := jsonb_build_object('lead_source', v_lead_source.kind, 'lead_source_label', v_lead_source.label,
        'campaign_id', v_campaign);
    end if;
  end if;
  if v_kind is not null then
    select id into v_source_id from public.sources
    where adapter = case when v_kind = 'ctwa_ad' then 'ctwa_ad' else 'whatsapp_inbound' end;
  end if;

  v_phone := coalesce(public.normalize_phone_e164(p_from),
                      case when p_from ~ '^\+?[1-9][0-9]{7,14}$' then '+' || ltrim(p_from, '+') end);

  select * into v_contact from public.contacts where manufacturer_id = v_mid and phone_e164 = v_phone;

  if v_contact.id is null then
    -- A click to chat ref code ties the chat to a known prospect.
    v_ref := substring(v_lower from 'ref[:\s#-]*([a-f0-9]{8})');
    if v_ref is not null then
      select * into v_prospect from public.prospects where manufacturer_id = v_mid and ref_code = v_ref;
    end if;
    if v_prospect.id is null then
      if v_kind = 'ctwa_ad' then
        select tier into v_tier from public.autonomy_policies where manufacturer_id = v_mid and action_type = 'ad_lead_reply';
        v_tier := coalesce(v_tier, 'autonomous');
      end if;
      insert into public.prospects (manufacturer_id, name, normalized_name, type, confidence, pipeline_step,
                                    review_status, stage, research, campaign_id, source_id, first_source,
                                    first_lead_source_id)
      values (v_mid, coalesce(nullif(trim(p_profile_name), ''), 'WhatsApp ' || right(v_phone, 4)),
              public.normalize_business_name(coalesce(p_profile_name, v_phone)), 'other', 'verified', 'done',
              case when v_tier = 'approval' then 'pending' else 'approved' end::public.review_status, 'engaged',
              jsonb_build_object('origin', coalesce(v_kind, 'inbound_whatsapp'))
                || case when v_tier = 'approval' then '{"held_for_review": true}'::jsonb else '{}'::jsonb end,
              v_campaign, v_source_id, coalesce(v_kind, 'whatsapp_inbound'), v_lead_source.id)
      returning * into v_prospect;
      v_new_prospect := true;
    end if;
    insert into public.contacts (manufacturer_id, prospect_id, name, phone_e164, is_primary)
    values (v_mid, v_prospect.id, p_profile_name, v_phone,
            not exists (select 1 from public.contacts where prospect_id = v_prospect.id and is_primary))
    returning * into v_contact;
  else
    select * into v_prospect from public.prospects where id = v_contact.prospect_id;
  end if;

  -- Consent: STOP applies immediately; a chat from the contact is engagement.
  -- An ad lead whose message still carries the ad's consent line has opted in
  -- to offers; the evidence is the text that arrived, not the template.
  if v_lower ~ '^\s*(stop|unsubscribe|band karo|बंद करो|मत भेजो|opt out|optout)\s*[.!]*\s*$' then
    v_consent := public.set_consent(v_contact.id, 'opted_out', 'inbound_stop',
      jsonb_build_object('provider_message_id', p_provider_message_id, 'text', left(p_body, 100)), p_channel);
  elsif v_lower ~ '^\s*(start|subscribe|yes|haan|हाँ)\s*[.!]*\s*$'
        and public.consent_status_for(v_contact.id, p_channel) = 'opted_out' then
    v_consent := public.set_consent(v_contact.id, 'opted_in', 'inbound_start',
      jsonb_build_object('provider_message_id', p_provider_message_id, 'text', left(p_body, 100)), p_channel);
  elsif v_kind = 'ctwa_ad' then
    v_scope := case
      when coalesce(btrim(v_consent_phrase), '') <> ''
           and position(regexp_replace(lower(btrim(v_consent_phrase)), '\s+', ' ', 'g')
                        in regexp_replace(v_lower, '\s+', ' ', 'g')) > 0
      then 'marketing' else 'service' end;
    v_consent := public.set_consent(v_contact.id,
      case when v_scope = 'marketing' and public.consent_status_for(v_contact.id, p_channel) <> 'opted_out'
           then 'opted_in' else 'engaged' end::public.consent_status,
      'ctwa_ad',
      jsonb_build_object('provider_message_id', p_provider_message_id, 'text', left(p_body, 500), 'scope', v_scope,
        'ad_id', v_ad_id, 'source_type', v_referral ->> 'source_type', 'ctwa_clid', v_referral ->> 'ctwa_clid'),
      p_channel);
  else
    v_consent := public.set_consent(v_contact.id, 'engaged', 'inbound_message',
      jsonb_build_object('provider_message_id', p_provider_message_id), p_channel);
  end if;

  insert into public.conversations (manufacturer_id, prospect_id, contact_id, channel)
  values (v_mid, v_prospect.id, v_contact.id, p_channel)
  on conflict (contact_id, channel) do nothing;
  select * into v_conv from public.conversations where contact_id = v_contact.id and channel = p_channel for update;

  -- A new ad lead under an approval or human_only policy waits for the team.
  if v_new_prospect and v_tier in ('approval', 'human_only') and not v_conv.ai_paused then
    update public.conversations
    set ai_paused = true, paused_at = now(),
        paused_reason = case when v_tier = 'approval' then 'ad_lead_review' else 'ad_lead_human' end
    where id = v_conv.id
    returning * into v_conv;
  end if;

  insert into public.messages (manufacturer_id, conversation_id, direction, body, media_path, media_type, media_mime,
                               media_filename, provider_message_id, status, actor, created_at)
  values (v_mid, v_conv.id, 'inbound', p_body, p_media_path, p_media_type, p_media_mime, p_media_filename,
          p_provider_message_id, 'received', 'buyer', coalesce(p_sent_at, now()))
  on conflict (provider_message_id) do nothing
  returning id into v_msg;
  if v_msg is null then
    return jsonb_build_object('duplicate', true);
  end if;

  if v_kind is not null then
    insert into public.prospect_attributions (manufacturer_id, prospect_id, lead_source_id, campaign_id, kind,
      external_id, ad_id, adset_id, source_type, ctwa_clid, headline, payload, is_first_touch)
    values (v_mid, v_prospect.id, v_lead_source.id, v_campaign, v_kind, p_provider_message_id, v_ad_id,
      v_referral ->> 'adset_id', v_referral ->> 'source_type', v_referral ->> 'ctwa_clid',
      left(v_referral ->> 'headline', 200), coalesce(v_referral, '{}'::jsonb),
      not exists (select 1 from public.prospect_attributions where prospect_id = v_prospect.id))
    on conflict (manufacturer_id, kind, external_id) do nothing;
  end if;

  update public.conversations
  set window_expires_at = greatest(coalesce(window_expires_at, '-infinity'), coalesce(p_sent_at, now()) + interval '24 hours'),
      last_inbound_at = coalesce(p_sent_at, now()),
      last_message_preview = left(coalesce(p_body, '[' || coalesce(p_media_type, 'attachment') || ']'), 140),
      unread_count = unread_count + 1
  where id = v_conv.id;

  update public.followups set status = 'cancelled' where conversation_id = v_conv.id and status = 'pending';
  update public.prospects set is_stale = false where id = v_prospect.id and is_stale;

  if v_prospect.stage in ('new', 'contacted', 'lost') then
    perform public.set_stage_internal(v_prospect.id, 'engaged', 'Buyer replied on WhatsApp', null);
  end if;

  -- A document or image after a sent quotation is treated as a PO candidate.
  if p_media_path is not null and p_media_type in ('document', 'image')
     and exists (select 1 from public.quotations where prospect_id = v_prospect.id and status in ('sent', 'accepted')) then
    v_po := public.register_purchase_order(v_prospect.id, p_media_path, p_media_mime, v_msg, null);
  end if;

  if v_consent <> 'opted_out' then
    if v_conv.ai_paused then
      perform public.notify_users(v_mid, coalesce(array_remove(array[v_prospect.assigned_rep_id], null), '{}'::uuid[])
          || case when v_prospect.assigned_rep_id is null then public.tenant_users(v_mid, '{owner,sales_head}') else '{}'::uuid[] end,
        case when v_conv.paused_reason = 'ad_lead_review' then 'ad_lead_waiting' else 'buyer_replied' end,
        case when v_conv.paused_reason = 'ad_lead_review' then 'New buyer from an ad: ' || v_prospect.name
             else v_prospect.name || ' replied' end,
        left(coalesce(p_body, '[attachment]'), 140),
        case when v_conv.paused_reason = 'ad_lead_review' then '/leads?status=pending' else '/rep/leads/' || v_prospect.id end,
        'reply:' || v_msg, '{in_app,push}');
    else
      -- The arrival note ("this buyer came from ad X") is for a new buyer only.
      v_turn := public.enqueue_ai_turn(v_conv.id, 'inbound_message', v_msg,
        jsonb_build_object('po_id', v_po) || case when v_new_prospect then v_ai_context else '{}'::jsonb end);
    end if;
  end if;

  return jsonb_build_object('duplicate', false, 'message_id', v_msg, 'conversation_id', v_conv.id,
                            'prospect_id', v_prospect.id, 'turn_id', v_turn, 'consent', v_consent,
                            'po_id', v_po, 'new_prospect', v_new_prospect, 'lead_source', v_kind,
                            'campaign_id', v_campaign);
end
$$;

-- ---------------------------------------------------------------------------
-- 6. Privileges
-- ---------------------------------------------------------------------------
revoke execute on function
  public.ingest_inbound_message(text, text, text, text, timestamptz, text, text, text, text, text, public.channel, jsonb),
  public.create_inbound_campaign_for(uuid, text, uuid[], text, text),
  public.create_inbound_campaign(text, uuid[], text, text),
  public.create_lead_source(text, text, text, uuid),
  public.advance_campaign(uuid),
  public.release_held_ad_lead()
from public, anon, authenticated;

grant execute on function
  public.ingest_inbound_message(text, text, text, text, timestamptz, text, text, text, text, text, public.channel, jsonb),
  public.create_inbound_campaign_for(uuid, text, uuid[], text, text),
  public.advance_campaign(uuid)
to service_role;

grant execute on function
  public.create_inbound_campaign(text, uuid[], text, text),
  public.create_lead_source(text, text, text, uuid)
to authenticated, service_role;
