-- Lead acquisition, part 4: IndiaMART Lead Manager enquiries.
--
-- A manufacturer with a paid IndiaMART seller account connects either:
--   pull: pastes its CRM key; indiamart-pull fetches new enquiries about every
--         6 minutes (IndiaMART allows one call per 5 minutes). The key lives
--         in Vault and is never stored in a table.
--   push: Distrik issues a secret webhook URL; IndiaMART posts each enquiry to
--         indiamart-webhook. Only a hash of the secret is stored.
--
-- Each enquiry becomes a prospect (or joins the existing one with that phone)
-- with consent 'none': IndiaMART has no reply API and the buyer has not
-- written on WhatsApp, so the consent gate in enqueue_outbound_message still
-- blocks every message. Instead the assigned rep gets a call task due in 10
-- minutes, with the click to chat link already on the lead. When the buyer
-- writes on WhatsApp, the normal inbound flow takes over.

-- ---------------------------------------------------------------------------
-- 1. Connections
-- ---------------------------------------------------------------------------
create table public.indiamart_connections (
  manufacturer_id uuid primary key references public.manufacturers(id) on delete cascade,
  mode text not null check (mode in ('pull', 'push')),
  -- pending: connected, nothing received yet
  status text not null default 'pending'
    check (status in ('pending', 'active', 'expired_key', 'error', 'disabled')),
  -- pull: name of the Vault secret holding the CRM key, and its last 4 characters
  key_ref text,
  key_hint text,
  -- push: sha256 (hex) of the secret in the webhook URL
  push_token_hash text unique,
  lead_source_id uuid references public.lead_sources(id) on delete set null,
  campaign_id uuid references public.campaigns(id) on delete set null,
  -- pull window: the end of the last window fetched without error
  last_pulled_at timestamptz,
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_lead_at timestamptz,
  last_error text,
  last_error_at timestamptz,
  consecutive_errors integer not null default 0,
  leads_total integer not null default 0,
  connected_by uuid references auth.users(id) on delete set null,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Raw payloads for replay and debugging, kept 30 days. Contains buyer
-- details, so no one signed in can read it; only Edge Functions and SQL.
create table public.integration_events (
  id bigint generated always as identity primary key,
  manufacturer_id uuid references public.manufacturers(id) on delete cascade,
  provider text not null check (provider in ('indiamart')),
  via text not null check (via in ('push', 'pull', 'simulated')),
  external_id text,
  status text not null check (status in ('ok', 'duplicate', 'error')),
  error text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index on public.integration_events (manufacturer_id, created_at desc);
create index on public.integration_events (created_at);

-- ---------------------------------------------------------------------------
-- 2. Rep tasks: "call this buyer within 10 minutes"
-- followups need a conversation, and an IndiaMART buyer has none yet.
-- ---------------------------------------------------------------------------
create table public.rep_tasks (
  id uuid primary key default gen_random_uuid(),
  manufacturer_id uuid not null references public.manufacturers(id) on delete cascade,
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  assigned_to uuid references auth.users(id) on delete set null,
  kind text not null default 'call' check (kind in ('call')),
  source text not null default 'indiamart',
  title text not null,
  detail text,
  due_at timestamptz not null,
  status text not null default 'open' check (status in ('open', 'done', 'cancelled')),
  closed_reason text check (closed_reason in ('call_logged', 'buyer_wrote', 'manual', 'lost')),
  closed_at timestamptz,
  closed_by uuid references auth.users(id) on delete set null,
  escalated_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index rep_tasks_one_open_call on public.rep_tasks (prospect_id) where status = 'open' and kind = 'call';
create index on public.rep_tasks (manufacturer_id, status, due_at);
create index on public.rep_tasks (assigned_to, status);

alter table public.indiamart_connections enable row level security;
alter table public.integration_events enable row level security;
alter table public.rep_tasks enable row level security;
grant select on public.indiamart_connections, public.rep_tasks to authenticated;

-- Owners and sales heads see the connection; reps see their own leads' tasks.
create policy tenant_read on public.indiamart_connections for select to authenticated
  using (manufacturer_id = public.auth_mid() and public.is_manager());
create policy tenant_read on public.rep_tasks for select to authenticated
  using (manufacturer_id = public.auth_mid() and public.rep_can_see(prospect_id));

alter publication supabase_realtime add table public.rep_tasks;

-- ---------------------------------------------------------------------------
-- 3. Connect, disconnect
-- ---------------------------------------------------------------------------
create or replace function public.indiamart_vault_name(p_manufacturer uuid)
returns text
language sql immutable
as $$ select 'indiamart_key_' || replace(p_manufacturer::text, '-', '') $$;

-- The lead source and inbound campaign every IndiaMART lead is filed under.
create or replace function public.indiamart_ensure_source(p_manufacturer uuid)
returns public.indiamart_connections
language plpgsql security definer
set search_path = public
as $$
declare
  v_conn public.indiamart_connections%rowtype;
  v_campaign uuid;
  v_source uuid;
begin
  select * into v_conn from public.indiamart_connections where manufacturer_id = p_manufacturer for update;
  if v_conn.manufacturer_id is null then
    return v_conn;
  end if;
  v_campaign := v_conn.campaign_id;
  v_source := v_conn.lead_source_id;
  if v_campaign is null or not exists (select 1 from public.campaigns where id = v_campaign) then
    v_campaign := public.create_inbound_campaign_for(p_manufacturer, 'IndiaMART enquiries', '{}', null, null);
  end if;
  if v_source is null or not exists (select 1 from public.lead_sources where id = v_source) then
    insert into public.lead_sources (manufacturer_id, kind, campaign_id, label, created_by)
    values (p_manufacturer, 'indiamart', v_campaign, 'IndiaMART', auth.uid())
    returning id into v_source;
  end if;
  update public.indiamart_connections set campaign_id = v_campaign, lead_source_id = v_source
  where manufacturer_id = p_manufacturer
  returning * into v_conn;
  return v_conn;
end
$$;

create or replace function public.require_owner()
returns uuid
language plpgsql stable
set search_path = public
as $$
begin
  if public.auth_role() is distinct from 'owner' or public.auth_mid() is null then
    perform public.app_error('forbidden', 'Only the owner can change integrations', null);
  end if;
  return public.auth_mid();
end
$$;

-- Pull mode: the CRM key goes to Vault; the first pull is queued at once and
-- tells the owner within a minute whether the key works.
create or replace function public.indiamart_connect_pull(p_key text)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_mid uuid := public.require_owner();
  v_key text := btrim(coalesce(p_key, ''));
  v_name text := public.indiamart_vault_name(v_mid);
  v_secret uuid;
begin
  if v_key !~ '^[A-Za-z0-9+/=_.-]{16,200}$' then
    perform public.app_error('invalid_key', 'Paste the CRM key exactly as IndiaMART shows it', 'key');
  end if;
  select id into v_secret from vault.secrets where name = v_name;
  if v_secret is null then
    perform vault.create_secret(v_key, v_name, 'IndiaMART CRM key');
  else
    perform vault.update_secret(v_secret, v_key, v_name, 'IndiaMART CRM key');
  end if;

  insert into public.indiamart_connections (manufacturer_id, mode, status, key_ref, key_hint, connected_by)
  values (v_mid, 'pull', 'pending', v_name, right(v_key, 4), auth.uid())
  on conflict (manufacturer_id) do update
  set mode = 'pull', status = 'pending', key_ref = excluded.key_ref, key_hint = excluded.key_hint,
      push_token_hash = null, last_error = null, last_error_at = null, consecutive_errors = 0,
      last_attempt_at = null, connected_by = excluded.connected_by, connected_at = now(), updated_at = now();
  perform public.indiamart_ensure_source(v_mid);
  perform public.queue_send('indiamart_pull', jsonb_build_object('manufacturer_id', v_mid));
  perform public.write_audit(v_mid, 'indiamart_connect', 'manufacturer', v_mid,
    jsonb_build_object('mode', 'pull', 'key_hint', right(v_key, 4)));
  return jsonb_build_object('mode', 'pull', 'status', 'pending', 'key_hint', right(v_key, 4));
end
$$;

-- Push mode: returns the secret once; the page builds the webhook URL from
-- it. Calling it again replaces the secret (the old URL stops working).
create or replace function public.indiamart_connect_push()
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_mid uuid := public.require_owner();
  v_token text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  delete from vault.secrets where name = public.indiamart_vault_name(v_mid);
  insert into public.indiamart_connections (manufacturer_id, mode, status, push_token_hash, connected_by)
  values (v_mid, 'push', 'pending', encode(extensions.digest(v_token, 'sha256'), 'hex'), auth.uid())
  on conflict (manufacturer_id) do update
  set mode = 'push', status = 'pending', push_token_hash = excluded.push_token_hash, key_ref = null, key_hint = null,
      last_error = null, last_error_at = null, consecutive_errors = 0, connected_by = excluded.connected_by,
      connected_at = now(), updated_at = now();
  perform public.indiamart_ensure_source(v_mid);
  perform public.write_audit(v_mid, 'indiamart_connect', 'manufacturer', v_mid, jsonb_build_object('mode', 'push'));
  return jsonb_build_object('mode', 'push', 'status', 'pending', 'token', v_token);
end
$$;

create or replace function public.indiamart_disconnect()
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_mid uuid := public.require_owner();
begin
  delete from vault.secrets where name = public.indiamart_vault_name(v_mid);
  update public.indiamart_connections
  set status = 'disabled', key_ref = null, key_hint = null, push_token_hash = null, updated_at = now()
  where manufacturer_id = v_mid;
  perform public.write_audit(v_mid, 'indiamart_disconnect', 'manufacturer', v_mid, '{}'::jsonb);
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Worker functions (service role only)
-- ---------------------------------------------------------------------------
select pgmq.create('indiamart_pull');

-- Push: which manufacturer a webhook secret belongs to.
create or replace function public.indiamart_resolve_push(p_token_hash text)
returns uuid
language sql stable security definer
set search_path = public
as $$
  select manufacturer_id from public.indiamart_connections
  where push_token_hash = lower(p_token_hash) and mode = 'push' and status <> 'disabled'
$$;

-- Pull: the connection and its key, and marks the attempt (the rate guard).
create or replace function public.indiamart_pull_load(p_manufacturer uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_conn public.indiamart_connections%rowtype;
  v_key text;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  select * into v_conn from public.indiamart_connections where manufacturer_id = p_manufacturer for update;
  if v_conn.manufacturer_id is null or v_conn.mode <> 'pull' or v_conn.status in ('disabled', 'expired_key')
     or v_conn.key_ref is null then
    return jsonb_build_object('pull', false, 'reason', coalesce(v_conn.status, 'not_connected'));
  end if;
  -- IndiaMART answers 429 to a second call within 5 minutes.
  if v_conn.last_attempt_at is not null and v_conn.last_attempt_at > now() - interval '300 seconds' then
    return jsonb_build_object('pull', false, 'reason', 'too_soon');
  end if;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = v_conn.key_ref;
  if v_key is null then
    return jsonb_build_object('pull', false, 'reason', 'no_key');
  end if;
  update public.indiamart_connections set last_attempt_at = now() where manufacturer_id = p_manufacturer;
  return jsonb_build_object('pull', true, 'key', v_key, 'last_pulled_at', v_conn.last_pulled_at, 'now', now());
end
$$;

-- p_outcome: ok | rate_limited | expired_key | error
create or replace function public.indiamart_record_pull(
  p_manufacturer uuid, p_outcome text, p_window_end timestamptz default null, p_error text default null
)
returns text
language plpgsql security definer
set search_path = public
as $$
declare
  v_conn public.indiamart_connections%rowtype;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  select * into v_conn from public.indiamart_connections where manufacturer_id = p_manufacturer for update;
  if v_conn.manufacturer_id is null then
    return 'not_connected';
  end if;
  if p_outcome = 'ok' then
    update public.indiamart_connections
    set last_pulled_at = greatest(coalesce(last_pulled_at, p_window_end), p_window_end), last_success_at = now(),
        status = case when status in ('pending', 'error') then 'active' else status end,
        last_error = null, consecutive_errors = 0, updated_at = now()
    where manufacturer_id = p_manufacturer;
  elsif p_outcome = 'rate_limited' then
    -- Not a failure: the next run tries again.
    update public.indiamart_connections set last_attempt_at = now(), updated_at = now()
    where manufacturer_id = p_manufacturer;
  elsif p_outcome = 'expired_key' then
    update public.indiamart_connections
    set status = 'expired_key', last_error = left(coalesce(p_error, 'The CRM key was rejected'), 500),
        last_error_at = now(), consecutive_errors = consecutive_errors + 1, updated_at = now()
    where manufacturer_id = p_manufacturer;
    perform public.notify_users(p_manufacturer, public.tenant_users(p_manufacturer, '{owner}'), 'indiamart_key_expired',
      'IndiaMART stopped sending enquiries',
      'IndiaMART rejected the CRM key. Generate a new key in IndiaMART Lead Manager and paste it in Settings.',
      '/settings?tab=integrations', 'indiamart_key:' || p_manufacturer || ':' || to_char(now(), 'YYYYMMDD'),
      '{in_app,email}');
  else
    update public.indiamart_connections
    set last_error = left(coalesce(p_error, 'error'), 500), last_error_at = now(),
        consecutive_errors = consecutive_errors + 1,
        status = case when consecutive_errors + 1 >= 3 then 'error' else status end, updated_at = now()
    where manufacturer_id = p_manufacturer
    returning * into v_conn;
    if v_conn.consecutive_errors = 3 then
      perform public.notify_users(null, public.sysadmin_users(), 'indiamart_failing',
        'IndiaMART pulls are failing', left(coalesce(p_error, 'error'), 140), '/system/integrations',
        'indiamart_failing:' || p_manufacturer || ':' || to_char(now(), 'YYYYMMDD'), '{in_app}');
    end if;
  end if;
  return p_outcome;
end
$$;

-- Cron, every minute: queue a pull for each connection due one. Healthy
-- connections are pulled about every 6 minutes, failing ones every 30.
create or replace function public.enqueue_indiamart_pulls()
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  v_mid uuid;
  v_n integer := 0;
begin
  for v_mid in
    select c.manufacturer_id from public.indiamart_connections c
    where c.mode = 'pull' and c.key_ref is not null and c.status in ('pending', 'active', 'error')
      and (c.last_attempt_at is null
           or c.last_attempt_at < now() - case when c.status = 'error' then interval '30 minutes' else interval '330 seconds' end)
      and not exists (select 1 from pgmq.q_indiamart_pull q where q.message ->> 'manufacturer_id' = c.manufacturer_id::text)
  loop
    perform public.queue_send('indiamart_pull', jsonb_build_object('manufacturer_id', v_mid));
    v_n := v_n + 1;
  end loop;
  return v_n;
end
$$;

-- ---------------------------------------------------------------------------
-- 5. Ingest one enquiry (idempotent on UNIQUE_QUERY_ID)
-- p_lead is the normalised enquiry built by _shared/indiamart/parse.ts:
--   query_id, query_type, query_time, name, mobile, mobile_alt, email,
--   company, address, city, state, pincode, country_iso, subject, product,
--   message, mcat
-- p_raw is IndiaMART's object as received.
-- ---------------------------------------------------------------------------
create or replace function public.ingest_indiamart_enquiry(
  p_manufacturer uuid, p_lead jsonb, p_raw jsonb default null, p_via text default 'pull'
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_conn public.indiamart_connections%rowtype;
  v_qid text := nullif(btrim(p_lead ->> 'query_id'), '');
  v_digits text;
  v_phone text;
  v_email text := nullif(lower(btrim(p_lead ->> 'email')), '');
  v_contact public.contacts%rowtype;
  v_prospect public.prospects%rowtype;
  v_new boolean := false;
  v_rep uuid;
  v_product text := left(nullif(btrim(p_lead ->> 'product'), ''), 200);
  v_message text := left(nullif(btrim(p_lead ->> 'message'), ''), 2000);
  v_task uuid;
  v_name text;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Integrations only', null);
  end if;
  if p_via not in ('push', 'pull', 'simulated') then
    perform public.app_error('invalid_via', 'Unknown channel', 'via');
  end if;
  if v_qid is null then
    insert into public.integration_events (manufacturer_id, provider, via, status, error, payload)
    values (p_manufacturer, 'indiamart', p_via, 'error', 'missing UNIQUE_QUERY_ID', coalesce(p_raw, p_lead));
    perform public.app_error('invalid_enquiry', 'The enquiry has no UNIQUE_QUERY_ID', 'query_id');
  end if;
  v_conn := public.indiamart_ensure_source(p_manufacturer);
  if v_conn.manufacturer_id is null then
    perform public.app_error('not_connected', 'IndiaMART is not connected for this manufacturer', 'manufacturer_id');
  end if;

  -- The same enquiry from push and pull, or a replay: harmless.
  if exists (select 1 from public.prospect_attributions
             where manufacturer_id = p_manufacturer and kind = 'indiamart' and external_id = v_qid) then
    insert into public.integration_events (manufacturer_id, provider, via, external_id, status, payload)
    values (p_manufacturer, 'indiamart', p_via, v_qid, 'duplicate', coalesce(p_raw, p_lead));
    return jsonb_build_object('duplicate', true, 'query_id', v_qid);
  end if;

  v_digits := regexp_replace(coalesce(p_lead ->> 'mobile', ''), '[^0-9]', '', 'g');
  v_phone := case
    when upper(coalesce(p_lead ->> 'country_iso', 'IN')) = 'IN' then public.normalize_phone_e164(v_digits)
    when v_digits ~ '^[1-9][0-9]{7,14}$' then '+' || v_digits
  end;

  if v_phone is not null then
    select * into v_contact from public.contacts where manufacturer_id = p_manufacturer and phone_e164 = v_phone;
  end if;
  if v_contact.id is null and v_email is not null then
    select * into v_contact from public.contacts
    where manufacturer_id = p_manufacturer and lower(email) = v_email and erased_at is null
    order by created_at limit 1;
  end if;

  if v_contact.id is not null then
    select * into v_prospect from public.prospects where id = v_contact.prospect_id for update;
  else
    v_rep := public.pick_rep(p_manufacturer);
    v_name := coalesce(nullif(btrim(p_lead ->> 'company'), ''), nullif(btrim(p_lead ->> 'name'), ''), 'IndiaMART buyer');
    insert into public.prospects (manufacturer_id, name, normalized_name, type, confidence, pipeline_step,
      review_status, stage, address, city, state, pincode, research, campaign_id, source_id, first_source,
      first_lead_source_id, assigned_rep_id)
    values (p_manufacturer, left(v_name, 200), public.normalize_business_name(v_name), 'other', 'verified', 'done',
      'approved', 'new', nullif(btrim(p_lead ->> 'address'), ''), nullif(initcap(btrim(coalesce(p_lead ->> 'city', ''))), ''),
      nullif(btrim(p_lead ->> 'state'), ''), nullif(btrim(p_lead ->> 'pincode'), ''),
      jsonb_build_object('origin', 'indiamart', 'enquiry', jsonb_build_object('product', v_product,
        'message', left(v_message, 500), 'mcat', p_lead ->> 'mcat', 'query_type', p_lead ->> 'query_type')),
      v_conn.campaign_id, (select id from public.sources where adapter = 'indiamart'), 'indiamart',
      v_conn.lead_source_id, v_rep)
    returning * into v_prospect;
    v_new := true;
    if v_rep is not null then
      insert into public.prospect_events (manufacturer_id, prospect_id, kind, body, data)
      values (p_manufacturer, v_prospect.id, 'assignment', 'Assigned for the IndiaMART enquiry',
              jsonb_build_object('rep_id', v_rep));
    end if;
    -- Consent stays 'none': no consent row is written.
    insert into public.contacts (manufacturer_id, prospect_id, name, phone_e164, email, is_primary)
    values (p_manufacturer, v_prospect.id, nullif(btrim(p_lead ->> 'name'), ''), v_phone, v_email, true)
    returning * into v_contact;
  end if;

  insert into public.prospect_attributions (manufacturer_id, prospect_id, lead_source_id, campaign_id, kind,
    external_id, source_type, headline, payload, is_first_touch)
  values (p_manufacturer, v_prospect.id, v_conn.lead_source_id, v_conn.campaign_id, 'indiamart', v_qid,
    nullif(p_lead ->> 'query_type', ''), v_product, p_lead,
    not exists (select 1 from public.prospect_attributions where prospect_id = v_prospect.id));

  insert into public.prospect_events (manufacturer_id, prospect_id, kind, body, data)
  values (p_manufacturer, v_prospect.id, 'system',
    'IndiaMART enquiry' || coalesce(': ' || v_product, '') || coalesce(E'\n' || left(v_message, 500), ''),
    jsonb_build_object('source', 'indiamart', 'query_id', v_qid, 'query_type', p_lead ->> 'query_type'));

  -- A call task, unless the buyer already has one open or is a lost cause.
  if v_prospect.stage <> 'lost' then
    insert into public.rep_tasks (manufacturer_id, prospect_id, assigned_to, title, detail, due_at)
    values (p_manufacturer, v_prospect.id, v_prospect.assigned_rep_id,
      'Call ' || v_prospect.name || ' about the IndiaMART enquiry',
      coalesce(v_product, 'IndiaMART enquiry') || coalesce(' — ' || left(v_message, 200), ''),
      now() + interval '10 minutes')
    on conflict (prospect_id) where status = 'open' and kind = 'call' do nothing
    returning id into v_task;
    perform public.notify_users(p_manufacturer,
      case when v_prospect.assigned_rep_id is not null then array[v_prospect.assigned_rep_id]
           else public.tenant_users(p_manufacturer, '{owner,sales_head}') end,
      'indiamart_enquiry', 'IndiaMART enquiry: ' || v_prospect.name,
      coalesce(v_product, 'New enquiry') || coalesce(' · ' || v_prospect.city, '') || '. Call within 10 minutes.',
      '/rep/leads/' || v_prospect.id, 'indiamart:' || v_qid, '{in_app,push}',
      jsonb_build_object('prospect_id', v_prospect.id, 'task_id', v_task));
  end if;

  update public.indiamart_connections
  set leads_total = leads_total + 1, last_lead_at = now(),
      status = case when status = 'pending' then 'active' else status end, updated_at = now()
  where manufacturer_id = p_manufacturer;
  insert into public.integration_events (manufacturer_id, provider, via, external_id, status, payload)
  values (p_manufacturer, 'indiamart', p_via, v_qid, 'ok', coalesce(p_raw, p_lead));

  return jsonb_build_object('duplicate', false, 'query_id', v_qid, 'prospect_id', v_prospect.id,
    'new_prospect', v_new, 'task_id', v_task, 'contact_id', v_contact.id);
end
$$;

-- ---------------------------------------------------------------------------
-- 6. Closing and escalating call tasks
-- ---------------------------------------------------------------------------
create or replace function public.close_rep_tasks_on_call()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  update public.rep_tasks
  set status = 'done', closed_reason = 'call_logged', closed_at = now(), closed_by = new.actor_id
  where prospect_id = new.prospect_id and status = 'open' and kind = 'call';
  return null;
end
$$;
create trigger prospect_events_close_rep_tasks after insert on public.prospect_events
  for each row when (new.kind = 'call_log') execute function public.close_rep_tasks_on_call();

create or replace function public.close_rep_tasks_on_inbound()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  update public.rep_tasks t
  set status = 'done', closed_reason = 'buyer_wrote', closed_at = now()
  from public.conversations c
  where c.id = new.conversation_id and t.prospect_id = c.prospect_id and t.status = 'open';
  return null;
end
$$;
create trigger messages_close_rep_tasks after insert on public.messages
  for each row when (new.direction = 'inbound') execute function public.close_rep_tasks_on_inbound();

create or replace function public.close_rep_tasks_on_lost()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  update public.rep_tasks set status = 'cancelled', closed_reason = 'lost', closed_at = now()
  where prospect_id = new.id and status = 'open';
  return null;
end
$$;
create trigger prospects_close_rep_tasks after update of stage on public.prospects
  for each row when (new.stage = 'lost' and old.stage is distinct from 'lost')
  execute function public.close_rep_tasks_on_lost();

-- A rep or manager marks a task done by hand (e.g. called from another phone).
create or replace function public.complete_rep_task(p_task uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_t public.rep_tasks%rowtype;
begin
  select * into v_t from public.rep_tasks where id = p_task for update;
  if v_t.id is null or v_t.manufacturer_id is distinct from public.auth_mid() or not public.rep_can_see(v_t.prospect_id) then
    perform public.app_error('not_found', 'Task not found', 'task_id');
  end if;
  if v_t.status <> 'open' then
    return;
  end if;
  update public.rep_tasks set status = 'done', closed_reason = 'manual', closed_at = now(), closed_by = auth.uid()
  where id = p_task;
end
$$;

-- Cron, every minute: a call not made in time goes to the owner and sales heads.
create or replace function public.escalate_overdue_rep_tasks()
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  v_t record;
  v_n integer := 0;
begin
  for v_t in
    update public.rep_tasks t set escalated_at = now()
    where t.status = 'open' and t.escalated_at is null and t.due_at < now()
    returning t.id, t.manufacturer_id, t.prospect_id, t.title, t.assigned_to
  loop
    perform public.notify_users(v_t.manufacturer_id, public.tenant_users(v_t.manufacturer_id, '{owner,sales_head}'),
      'rep_task_overdue', 'Not called in 10 minutes',
      v_t.title || coalesce(' (assigned to ' || (select full_name from public.profiles where user_id = v_t.assigned_to) || ')', ''),
      '/prospects/' || v_t.prospect_id, 'rep_task_overdue:' || v_t.id, '{in_app,push}');
    v_n := v_n + 1;
  end loop;
  return v_n;
end
$$;

create or replace function public.purge_integration_events()
returns integer
language sql security definer
set search_path = public
as $$
  with d as (delete from public.integration_events where created_at < now() - interval '30 days' returning 1)
  select count(*)::integer from d
$$;

-- ---------------------------------------------------------------------------
-- 7. System console: connection health without buyer details
-- ---------------------------------------------------------------------------
create or replace function public.sysadmin_integrations()
returns table (
  manufacturer_id uuid, manufacturer_name text, mode text, status text, connected_at timestamptz,
  last_success_at timestamptz, last_lead_at timestamptz, last_error text, last_error_at timestamptz,
  consecutive_errors integer, leads_total integer, leads_7d bigint, calls_30d bigint, calls_on_time_30d bigint,
  events_failed_7d bigint
)
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  return query
  select c.manufacturer_id, m.name, c.mode, c.status, c.connected_at, c.last_success_at, c.last_lead_at,
         c.last_error, c.last_error_at, c.consecutive_errors, c.leads_total,
         (select count(*) from public.prospect_attributions a
          where a.manufacturer_id = c.manufacturer_id and a.kind = 'indiamart' and a.created_at > now() - interval '7 days'),
         (select count(*) from public.rep_tasks t
          where t.manufacturer_id = c.manufacturer_id and t.created_at > now() - interval '30 days' and t.status <> 'cancelled'),
         (select count(*) from public.rep_tasks t
          where t.manufacturer_id = c.manufacturer_id and t.created_at > now() - interval '30 days'
            and t.status = 'done' and t.closed_at <= t.due_at),
         (select count(*) from public.integration_events e
          where e.manufacturer_id = c.manufacturer_id and e.status = 'error' and e.created_at > now() - interval '7 days')
  from public.indiamart_connections c
  join public.manufacturers m on m.id = c.manufacturer_id
  order by m.name;
end
$$;

-- ---------------------------------------------------------------------------
-- 8. Schedules
-- ---------------------------------------------------------------------------
select cron.schedule('enqueue-indiamart-pulls', '* * * * *', $$ select public.enqueue_indiamart_pulls() $$);
select cron.schedule('wake-indiamart-pull', '20 seconds', $$ select public.wake_worker('indiamart-pull', 'indiamart_pull') $$);
select cron.schedule('escalate-rep-tasks', '* * * * *', $$ select public.escalate_overdue_rep_tasks() $$);
select cron.schedule('purge-integration-events', '30 20 * * *', $$ select public.purge_integration_events() $$);

-- ---------------------------------------------------------------------------
-- 9. Privileges
-- ---------------------------------------------------------------------------
revoke execute on function
  public.indiamart_vault_name(uuid),
  public.indiamart_ensure_source(uuid),
  public.require_owner(),
  public.indiamart_connect_pull(text),
  public.indiamart_connect_push(),
  public.indiamart_disconnect(),
  public.indiamart_resolve_push(text),
  public.indiamart_pull_load(uuid),
  public.indiamart_record_pull(uuid, text, timestamptz, text),
  public.enqueue_indiamart_pulls(),
  public.ingest_indiamart_enquiry(uuid, jsonb, jsonb, text),
  public.close_rep_tasks_on_call(),
  public.close_rep_tasks_on_inbound(),
  public.close_rep_tasks_on_lost(),
  public.complete_rep_task(uuid),
  public.escalate_overdue_rep_tasks(),
  public.purge_integration_events(),
  public.sysadmin_integrations()
from public, anon, authenticated;

grant execute on function
  public.indiamart_resolve_push(text),
  public.indiamart_pull_load(uuid),
  public.indiamart_record_pull(uuid, text, timestamptz, text),
  public.enqueue_indiamart_pulls(),
  public.ingest_indiamart_enquiry(uuid, jsonb, jsonb, text),
  public.escalate_overdue_rep_tasks(),
  public.purge_integration_events()
to service_role;

grant execute on function
  public.require_owner(),
  public.indiamart_connect_pull(text),
  public.indiamart_connect_push(),
  public.indiamart_disconnect(),
  public.complete_rep_task(uuid),
  public.sysadmin_integrations()
to authenticated, service_role;
