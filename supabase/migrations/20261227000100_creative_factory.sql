-- Meta ads automation, phase 3: the creative factory.
--
-- From one real product photo: an enhanced product image the manufacturer
-- accepts or declines, and ready-to-run ad images, carousels and videos.
--
--   * The pack is always the photo's own pixels. An image service may supply a
--     cut-out mask and an empty background, never the pack.
--   * creative-worker makes one image per queue message, draws all text itself
--     and stores what it checked. Nothing here reaches Meta without the usual
--     review.
--   * Limits: a monthly number of creatives per manufacturer and a daily cost
--     cap for the platform. Over the cap, plain layouts are made instead,
--     which cost nothing.

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
select pgmq.create('creatives');

-- {"source_path", "path", "cutout_path", "method": "cutout" | "framed", "provider", "state": "proposed" | "accepted" | "declined"}
alter table public.products add column enhanced jsonb;

create table public.ad_creatives (
  id uuid primary key default gen_random_uuid(),
  manufacturer_id uuid not null references public.manufacturers(id) on delete cascade,
  product_id uuid references public.products(id) on delete cascade,
  template_id uuid references public.ad_templates(id) on delete set null,
  batch_id uuid not null,
  kind text not null check (kind in ('still', 'carousel', 'video')),
  scene text not null check (scene in ('studio', 'colour', 'kirana', 'bulk', 'festive', 'kitchen', 'cards', 'push_in', 'pan')),
  format text not null check (format in ('1:1', '4:5', '9:16')),
  seed integer not null default 1,
  -- the words drawn on it: {"headline", "offer", "product", "brand", "language"}
  words jsonb not null default '{}'::jsonb,
  -- carousel: [{"product_id", "title", "path"}]
  cards jsonb not null default '[]'::jsonb,
  path text,
  thumb_path text,
  source_photo text,
  checks jsonb not null default '[]'::jsonb,
  status text not null default 'queued' check (status in ('queued', 'ready', 'failed')),
  error text,
  ai_background boolean not null default false,
  provider text,
  cost_paise integer not null default 0 check (cost_paise >= 0),
  -- {"video_id", "ad_account_id"} once uploaded
  meta jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.ad_creatives (manufacturer_id, created_at desc);
create index on public.ad_creatives (batch_id);

-- One row per paid or attempted piece of work.
create table public.creative_jobs (
  id uuid primary key default gen_random_uuid(),
  manufacturer_id uuid not null references public.manufacturers(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  creative_id uuid references public.ad_creatives(id) on delete set null,
  kind text not null check (kind in ('enhance', 'still', 'card')),
  provider text not null,
  cost_paise integer not null default 0 check (cost_paise >= 0),
  status text not null check (status in ('done', 'failed')),
  error text,
  created_at timestamptz not null default now()
);
create index on public.creative_jobs (created_at);

alter table public.ad_creatives enable row level security;
alter table public.creative_jobs enable row level security;
revoke all on public.ad_creatives, public.creative_jobs from anon, authenticated;
grant select on public.ad_creatives to authenticated;
grant select, insert, update, delete on public.ad_creatives, public.creative_jobs to service_role;
create policy tenant_read on public.ad_creatives for select to authenticated
  using (manufacturer_id = public.auth_mid() and public.is_manager());

alter table public.ad_settings
  add column creative_monthly_limit integer not null default 60 check (creative_monthly_limit between 0 and 5000),
  add column creative_daily_cap_paise integer not null default 50000 check (creative_daily_cap_paise between 0 and 10000000);

alter table public.ad_mappings add column creative_id uuid references public.ad_creatives(id) on delete set null;
-- What was left out at launch and why, for example a video Meta refused.
alter table public.ad_campaigns add column launch_notes text;

update storage.buckets set allowed_mime_types = array['image/jpeg', 'image/png', 'video/mp4'], file_size_limit = 31457280 where id = 'ad-creatives';

-- ---------------------------------------------------------------------------
-- 2. Enhanced product photos
-- ---------------------------------------------------------------------------
create or replace function public.is_enhanced_photo(p_path text)
returns boolean language sql immutable as $$ select split_part(p_path, '/', 3) = 'enhanced' $$;

create or replace function public.products_check_photos()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_path text;
begin
  -- A product started from a photo is sold only once its details are confirmed.
  if new.status = 'active' and new.photo_read is not null
     and (new.distributor_price_paise is null or new.photo_read ->> 'state' <> 'confirmed') then
    perform public.app_error('confirm_required', 'Confirm the details and add the trade price first', 'status');
  end if;
  if tg_op = 'UPDATE' and new.image_paths is not distinct from old.image_paths then
    return new;
  end if;
  if cardinality(new.image_paths) = 0 or public.is_trusted() then
    return new;
  end if;
  -- The enhanced version of a photo does not use up one of the six.
  if (select count(*) from unnest(new.image_paths) x where not public.is_enhanced_photo(x)) > 6 then
    perform public.app_error('too_many_photos', 'A product can have up to 6 photos', 'image_paths');
  end if;
  foreach v_path in array new.image_paths loop
    if v_path not like new.manufacturer_id || '/products/%' or not exists (
         select 1 from storage.objects o
         where o.bucket_id = 'catalogues' and o.name = v_path
           and o.metadata ->> 'mimetype' in ('image/jpeg', 'image/png')
           and coalesce((o.metadata ->> 'size')::bigint, 0) between 1 and 8388608) then
      perform public.app_error('invalid_photo', 'Upload a JPG or PNG of up to 8 MB', 'image_paths');
    end if;
  end loop;
  return new;
end
$$;

-- The photo to work from: the first one the manufacturer took.
create or replace function public.product_source_photo(p public.products)
returns text language sql immutable as $$
  select x from unnest(p.image_paths) with ordinality u(x, i) where not public.is_enhanced_photo(x) order by i limit 1
$$;

-- A new main photo is enhanced by itself; the manufacturer then says yes or no.
create or replace function public.products_queue_enhance()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_photo text := public.product_source_photo(new);
begin
  if v_photo is not null and new.enhanced ->> 'source_path' is distinct from v_photo
     and (tg_op = 'INSERT' or public.product_source_photo(old) is distinct from v_photo) then
    perform public.queue_send('creatives', jsonb_build_object('op', 'enhance', 'product_id', new.id));
  end if;
  return null;
end
$$;
create trigger products_queue_enhance after insert or update of image_paths on public.products
  for each row execute function public.products_queue_enhance();

-- Without the photo it was made from, an enhanced version stands for nothing.
create or replace function public.products_drop_stale_enhanced()
returns trigger language plpgsql set search_path = public
as $$
begin
  if public.product_source_photo(new) is distinct from new.enhanced ->> 'source_path' then
    new.image_paths := array(select x from unnest(new.image_paths) with ordinality u(x, i) where not public.is_enhanced_photo(x) order by i);
  end if;
  return new;
end
$$;
create trigger products_drop_stale_enhanced before update of image_paths on public.products
  for each row execute function public.products_drop_stale_enhanced();

-- Products that already have a photo.
select public.queue_send('creatives', jsonb_build_object('op', 'enhance', 'product_id', id))
from public.products where status <> 'archived' and public.product_source_photo(products) is not null;

create or replace function public.decide_enhanced_photo(p_product uuid, p_use boolean)
returns void
language plpgsql security invoker
set search_path = public
as $$
declare
  v_p public.products%rowtype;
  v_rest text[];
begin
  if not public.is_manager() then
    perform public.app_error('forbidden', 'Only the owner or a sales head can change photos', null);
  end if;
  select * into v_p from public.products where id = p_product for update;
  if not found or v_p.enhanced ->> 'path' is null then
    perform public.app_error('not_found', 'There is no enhanced photo to choose', 'product_id');
  end if;
  v_rest := array(select x from unnest(v_p.image_paths) with ordinality u(x, i) where not public.is_enhanced_photo(x) order by i);
  update public.products
  set image_paths = case when p_use then array[v_p.enhanced ->> 'path'] || v_rest else v_rest end,
      enhanced = v_p.enhanced || jsonb_build_object('state', case when p_use then 'accepted' else 'declined' end)
  where id = p_product;
end
$$;

create or replace function public.accept_all_enhanced_photos()
returns integer
language plpgsql security invoker
set search_path = public
as $$
declare
  v_id uuid;
  v_n integer := 0;
begin
  for v_id in select id from public.products where manufacturer_id = public.auth_mid() and enhanced ->> 'state' = 'proposed'
              and enhanced ->> 'source_path' = any (image_paths) loop
    perform public.decide_enhanced_photo(v_id, true);
    v_n := v_n + 1;
  end loop;
  return v_n;
end
$$;

-- Try again, for example once an image service is connected.
create or replace function public.request_enhance(p_product uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_manager() or not exists (select 1 from public.products where id = p_product and manufacturer_id = public.auth_mid()
                                            and cardinality(image_paths) > 0) then
    perform public.app_error('not_found', 'Add a photo first', 'product_id');
  end if;
  perform public.queue_send('creatives', jsonb_build_object('op', 'enhance', 'product_id', p_product));
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Asking for creatives
-- ---------------------------------------------------------------------------
create or replace function public.creatives_left(p_manufacturer uuid)
returns integer
language sql stable security definer
set search_path = public
as $$
  select greatest(0, (select creative_monthly_limit from public.ad_settings) - (
    select count(*)::integer from public.ad_creatives where manufacturer_id = p_manufacturer and status <> 'failed'
      and created_at >= date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'))
$$;

create or replace function public.creative_allowance()
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not public.has_permission('approve_ads') then
    perform public.app_error('forbidden', 'Only the owner or someone allowed to approve ads can make ads', null);
  end if;
  return jsonb_build_object('left', public.creatives_left(public.auth_mid()), 'limit', (select creative_monthly_limit from public.ad_settings));
end
$$;

-- For the ad-creative function, after its checks on the words. p_plan is
-- [{"kind", "scene", "format", "seed", "cards"?}].
create or replace function public.request_creatives(
  p_user uuid, p_manufacturer uuid, p_product uuid, p_template uuid, p_words jsonb, p_plan jsonb
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_batch uuid := gen_random_uuid();
  v_item jsonb;
  v_id uuid;
  v_i integer;
  v_n integer := jsonb_array_length(p_plan);
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Made through the ad studio only', null);
  end if;
  if not exists (select 1 from public.products where id = p_product and manufacturer_id = p_manufacturer and status = 'active' and cardinality(image_paths) > 0) then
    perform public.app_error('photo_required', 'Add a photo to this product first', 'product_id');
  end if;
  if v_n not between 1 and 8 then
    perform public.app_error('invalid_input', 'Ask for 1 to 8 at a time', null);
  end if;
  perform pg_advisory_xact_lock(hashtext('creatives:' || p_manufacturer));
  if public.creatives_left(p_manufacturer) < v_n then
    perform public.app_error('limit_reached', 'You have used this month''s images. More are available next month.', null);
  end if;
  for v_item in select * from jsonb_array_elements(p_plan) loop
    if exists (select 1 from jsonb_array_elements(coalesce(v_item -> 'cards', '[]'::jsonb)) c
               where not exists (select 1 from public.products p where p.id = (c ->> 'product_id')::uuid and p.manufacturer_id = p_manufacturer and p.status = 'active')) then
      perform public.app_error('invalid_input', 'A carousel can only show your own products', null);
    end if;
    insert into public.ad_creatives (manufacturer_id, product_id, template_id, batch_id, kind, scene, format, seed, words, cards, created_by)
    values (p_manufacturer, p_product, p_template, v_batch, v_item ->> 'kind', v_item ->> 'scene', v_item ->> 'format',
      coalesce((v_item ->> 'seed')::integer, 1), p_words, coalesce(v_item -> 'cards', '[]'::jsonb), p_user)
    returning id into v_id;
    if v_item ->> 'kind' = 'carousel' then
      for v_i in 0 .. jsonb_array_length(v_item -> 'cards') - 1 loop
        perform public.queue_send('creatives', jsonb_build_object('op', 'card', 'creative_id', v_id, 'card', v_i));
      end loop;
    else
      perform public.queue_send('creatives', jsonb_build_object('op', 'still', 'creative_id', v_id));
    end if;
  end loop;
  -- Several workers at once: each takes its own message.
  for v_i in 1 .. least(v_n, 4) loop
    perform public.invoke_edge_function('creative-worker', '{}'::jsonb);
  end loop;
  return v_batch;
end
$$;

-- A video the browser made from one of the company's own finished stills.
create or replace function public.save_creative_video(p_still uuid, p_path text, p_seconds numeric, p_move text)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_s public.ad_creatives%rowtype;
  v_mid uuid := public.auth_mid();
  v_id uuid;
begin
  if not public.has_permission('approve_ads') then
    perform public.app_error('forbidden', 'Only the owner or someone allowed to approve ads can make ads', null);
  end if;
  select * into v_s from public.ad_creatives where id = p_still and manufacturer_id = v_mid and kind = 'still' and status = 'ready';
  if not found or v_s.format <> '9:16' then
    perform public.app_error('invalid_input', 'Pick a finished tall image to make a video from', 'still');
  end if;
  if p_seconds is null or p_seconds not between 6 and 10 or p_move not in ('push_in', 'pan') then
    perform public.app_error('invalid_input', 'A video runs for 6 to 10 seconds', 'seconds');
  end if;
  if p_path not like 'ads/' || v_mid || '/made/%.mp4' or not exists (
      select 1 from storage.objects o where o.bucket_id = 'ad-creatives' and o.name = p_path and o.metadata ->> 'mimetype' = 'video/mp4'
        and (o.metadata ->> 'size')::bigint between 1000 and 31457280) then
    perform public.app_error('invalid_video', 'The video did not upload. Try again.', 'path');
  end if;
  if public.creatives_left(v_mid) < 1 then
    perform public.app_error('limit_reached', 'You have used this month''s images. More are available next month.', null);
  end if;
  insert into public.ad_creatives (manufacturer_id, product_id, template_id, batch_id, kind, scene, format, words, path, thumb_path, source_photo, checks,
    status, ai_background, provider, created_by)
  values (v_mid, v_s.product_id, v_s.template_id, v_s.batch_id, 'video', p_move, '9:16', v_s.words, p_path, v_s.path, v_s.source_photo,
    jsonb_build_array(jsonb_build_object('key', 'from_still', 'ok', true, 'detail', 'Moves across an image that passed its checks')),
    'ready', v_s.ai_background, 'browser', auth.uid())
  returning id into v_id;
  return v_id;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. creative-worker (service role only)
-- ---------------------------------------------------------------------------
create or replace function public.creative_load(p_creative uuid, p_product uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_c public.ad_creatives%rowtype;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  select * into v_c from public.ad_creatives where id = p_creative;
  return jsonb_build_object(
    'creative', case when v_c.id is not null then to_jsonb(v_c) end,
    'products', (select coalesce(jsonb_object_agg(p.id, jsonb_build_object('id', p.id, 'manufacturer_id', p.manufacturer_id, 'name', p.name,
        'specs', p.specs, 'photo', public.product_source_photo(p), 'enhanced', p.enhanced)), '{}'::jsonb)
      from public.products p where p.id = p_product or p.id = v_c.product_id
        or p.id in (select (x ->> 'product_id')::uuid from jsonb_array_elements(coalesce(v_c.cards, '[]'::jsonb)) x)),
    -- false: today's budget is used, so only free layouts are made
    'paid_allowed', (select coalesce(sum(j.cost_paise), 0) from public.creative_jobs j
                     where j.created_at >= date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')
                    < (select creative_daily_cap_paise from public.ad_settings));
end
$$;

create or replace function public.creative_enhanced(p_product uuid, p_result jsonb, p_cost_paise integer)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_p public.products%rowtype;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  select * into v_p from public.products where id = p_product for update;
  insert into public.creative_jobs (manufacturer_id, product_id, kind, provider, cost_paise, status)
  values (v_p.manufacturer_id, p_product, 'enhance', coalesce(p_result ->> 'provider', 'none'), p_cost_paise, 'done');
  -- Taken from a photo that is no longer the main one: a newer job is coming.
  if public.product_source_photo(v_p) is distinct from p_result ->> 'source_path' then
    return;
  end if;
  -- A better version of a photo already accepted still has to be accepted.
  update public.products
  set enhanced = p_result || '{"state": "proposed"}',
      image_paths = array(select x from unnest(v_p.image_paths) with ordinality u(x, i) where not public.is_enhanced_photo(x) order by i)
  where id = p_product;
end
$$;

create or replace function public.creative_done(
  p_creative uuid, p_card integer, p_path text, p_checks jsonb, p_scene text, p_provider text, p_ai_background boolean, p_cost_paise integer, p_source_photo text
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_c public.ad_creatives%rowtype;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  select * into v_c from public.ad_creatives where id = p_creative for update;
  if p_card is not null then
    v_c.cards := jsonb_set(v_c.cards, array[p_card::text, 'path'], to_jsonb(p_path));
  end if;
  update public.ad_creatives
  set cards = v_c.cards,
      path = case when p_card is null then p_path else v_c.cards -> 0 ->> 'path' end,
      status = case when p_card is null or not exists (select 1 from jsonb_array_elements(v_c.cards) x where x ->> 'path' is null) then 'ready' else status end,
      checks = case when p_card is null then p_checks else checks || p_checks end,
      scene = coalesce(p_scene, scene), provider = p_provider, ai_background = ai_background or p_ai_background, cost_paise = cost_paise + p_cost_paise,
      source_photo = coalesce(source_photo, p_source_photo), error = null, updated_at = now()
  where id = p_creative;
  insert into public.creative_jobs (manufacturer_id, product_id, creative_id, kind, provider, cost_paise, status)
  values (v_c.manufacturer_id, v_c.product_id, p_creative, case when p_card is null then 'still' else 'card' end, p_provider, p_cost_paise, 'done');
end
$$;

create or replace function public.creative_failed(p_creative uuid, p_product uuid, p_error text, p_cost_paise integer default 0)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  update public.ad_creatives set status = 'failed', error = left(p_error, 300), updated_at = now() where id = p_creative and status <> 'ready';
  insert into public.creative_jobs (manufacturer_id, product_id, creative_id, kind, provider, cost_paise, status, error)
  select p.manufacturer_id, p.id, p_creative, case when p_creative is null then 'enhance' else 'still' end, 'none', p_cost_paise, 'failed', left(p_error, 300)
  from public.products p where p.id = coalesce(p_product, (select product_id from public.ad_creatives where id = p_creative));
end
$$;

create or replace function public.creative_video_uploaded(p_creative uuid, p_meta jsonb)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  update public.ad_creatives set meta = p_meta, updated_at = now() where id = p_creative;
end
$$;

select cron.schedule('wake-creative-worker', '10 seconds', $$ select public.wake_worker('creative-worker', 'creatives') $$);

-- ---------------------------------------------------------------------------
-- 5. Submitting and launching with several creatives
-- ---------------------------------------------------------------------------
-- The chosen creatives as the launch needs them. Raises unless each is the
-- company's own, finished, made for this product and language, and shows the
-- same offer as the ad.
create or replace function public.ad_pick_creatives(p_manufacturer uuid, p_product uuid, p_language text, p_offer text, p_ids jsonb)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_out jsonb;
begin
  if jsonb_array_length(p_ids) not between 1 and 4 then
    perform public.app_error('invalid_creatives', 'Pick one to four', 'image');
  end if;
  select jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'path', c.path, 'thumb', c.thumb_path, 'cards', c.cards,
           'ai_background', c.ai_background, 'format', c.format, 'checks', c.checks) order by (c.kind <> 'still'), x.i) into v_out
  from jsonb_array_elements_text(p_ids) with ordinality x(id, i)
  join public.ad_creatives c on c.id = x.id::uuid and c.manufacturer_id = p_manufacturer and c.status = 'ready'
    and c.product_id = p_product and coalesce(c.words ->> 'language', p_language) = p_language
    and (c.kind = 'carousel' or regexp_replace(coalesce(c.words ->> 'offer', ''), '\W', '', 'g') = regexp_replace(coalesce(p_offer, ''), '\W', '', 'g'));
  if jsonb_array_length(coalesce(v_out, '[]'::jsonb)) <> (select count(distinct y) from jsonb_array_elements_text(p_ids) y) then
    perform public.app_error('invalid_creatives', 'Some images show another product, language or offer. Make new ones.', 'image');
  end if;
  -- Meta may refuse a video or carousel; an image keeps the campaign running.
  if v_out -> 0 ->> 'kind' <> 'still' then
    perform public.app_error('invalid_creatives', 'Pick at least one image; a video or carousel runs beside it', 'image');
  end if;
  return v_out;
end
$$;

create or replace function public.submit_ad_campaign(
  p_user uuid,
  p_manufacturer uuid,
  p_creative jsonb,
  p_check jsonb,
  p_city text,
  p_daily_budget_paise bigint,
  p_radius_km integer default 15,
  p_starts_on date default null,
  p_ends_on date default null,
  p_goal text default null,
  p_name text default null,
  p_state text default null
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_t public.ad_templates%rowtype;
  v_p public.products%rowtype;
  v_headline text := btrim(coalesce(p_creative ->> 'headline', ''));
  v_body text := btrim(coalesce(p_creative ->> 'body', ''));
  v_prefilled text := btrim(coalesce(p_creative ->> 'prefilled_text', ''));
  v_offer text := btrim(coalesce(p_creative ->> 'offer', ''));
  v_lang text := coalesce(nullif(p_creative ->> 'language', ''), 'en');
  v_min bigint;
  v_creatives jsonb;
  v_amount bigint;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_name text;
  v_campaign uuid;
  v_id uuid;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Submitted through the ad studio only', null);
  end if;
  if not exists (select 1 from public.profiles where user_id = p_user and manufacturer_id = p_manufacturer and active
                   and (role = 'owner' or (role = 'sales_head' and 'approve_ads' = any (permissions)))) then
    perform public.app_error('forbidden', 'Only the owner or someone allowed to approve ads can submit ads', null);
  end if;

  select * into v_t from public.ad_templates where id = (p_creative ->> 'template_id')::uuid;
  if not found or v_t.status <> 'active' then
    perform public.app_error('invalid_template', 'This template is no longer available. Pick another.', 'template_id');
  end if;
  select * into v_p from public.products
  where id = nullif(p_creative ->> 'product_id', '')::uuid and manufacturer_id = p_manufacturer and status = 'active';
  if not found then
    perform public.app_error('products_required', 'Pick one of your active products', 'product_id');
  end if;

  -- The opt-in line, word for word, in what WhatsApp fills in for the buyer.
  if position(lower(v_t.consent_phrase) in lower(v_prefilled)) = 0 then
    perform public.app_error('consent_phrase_missing', 'The WhatsApp message must keep the opt-in line', 'prefilled_text');
  end if;
  if v_headline = '' or v_body = '' then
    perform public.app_error('invalid_input', 'Write a headline and the ad text', 'headline');
  end if;
  if length(v_headline) > 40 then
    perform public.app_error('invalid_input', 'Keep the headline to 40 characters', 'headline');
  end if;
  if (v_headline || v_body || v_prefilled || v_offer) ~ '[{}\[\]]' then
    perform public.app_error('unfilled_placeholder', 'The ad still has a template placeholder', 'body');
  end if;

  -- No price below what the price rules allow.
  v_min := public.ad_min_price(v_p.id);
  foreach v_amount in array public.ad_text_amounts(v_headline || ' ' || v_body || ' ' || v_offer) loop
    if v_min is null then
      perform public.app_error('price_not_allowed', v_p.name || ' has no price in your catalogue, so the ad can''t show one', 'body');
    end if;
    if v_amount < v_min then
      perform public.app_error('price_below_rules', 'A price in the ad is below the lowest price your price rules allow', 'body');
    end if;
  end loop;

  if jsonb_array_length(coalesce(p_creative -> 'creative_ids', '[]'::jsonb)) > 0 then
    v_creatives := public.ad_pick_creatives(p_manufacturer, v_p.id, v_lang, v_offer, p_creative -> 'creative_ids');
    -- The words drawn on them, against today's price rules.
    foreach v_amount in array public.ad_text_amounts((select string_agg(concat_ws(' ', c.words ->> 'headline', c.words ->> 'offer'), ' ')
      from public.ad_creatives c join jsonb_array_elements(v_creatives) x on (x ->> 'id')::uuid = c.id)) loop
      if v_min is null or v_amount < v_min then
        perform public.app_error('price_below_rules', 'A price on an image is below the lowest price your price rules allow. Make new images.', 'image');
      end if;
    end loop;
  end if;

  if coalesce(btrim(p_city), '') = '' then
    perform public.app_error('city_required', 'Pick a city', 'city');
  end if;
  if p_daily_budget_paise is null or p_daily_budget_paise < 10000 then
    perform public.app_error('invalid_budget', 'The daily budget must be at least ₹100', 'daily_budget_paise');
  end if;
  if p_radius_km is null or p_radius_km not between 1 and 80 then
    perform public.app_error('invalid_radius', 'Pick a radius between 1 and 80 km', 'radius_km');
  end if;
  if coalesce(p_starts_on, v_today) < v_today then
    perform public.app_error('invalid_dates', 'The start date has passed', 'starts_on');
  end if;
  if p_ends_on is not null and p_ends_on < coalesce(p_starts_on, v_today) then
    perform public.app_error('invalid_dates', 'The end date is before the start date', 'ends_on');
  end if;
  -- The wallet must already cover this budget on top of what is running.
  perform public.ad_budget_guard(p_manufacturer, p_daily_budget_paise);

  v_name := coalesce(nullif(btrim(p_name), ''), 'Ads · ' || initcap(btrim(p_city)) || ' · ' || v_p.name);
  v_campaign := public.create_inbound_campaign_for(p_manufacturer, left(v_name, 120), array[v_p.id], p_city, p_state);

  insert into public.ad_campaigns (manufacturer_id, campaign_id, template_id, name, city, radius_km, language,
    creative_overrides, daily_budget_paise, starts_on, ends_on, status, proposed_by, origin, goal, category, product_id,
    check_result)
  values (p_manufacturer, v_campaign, v_t.id, left(v_name, 120), initcap(btrim(p_city)), p_radius_km, v_lang,
    jsonb_build_object('headline', v_headline, 'body', v_body, 'prefilled_text', v_prefilled,
      'offer', nullif(v_offer, ''), 'image_path', coalesce(v_creatives -> 0 ->> 'path', nullif(p_creative ->> 'image_path', '')), 'product_id', v_p.id)
      || case when v_creatives is not null then jsonb_build_object('creatives', v_creatives) else '{}'::jsonb end,
    p_daily_budget_paise, coalesce(p_starts_on, v_today), p_ends_on, 'pending_review', p_user, 'manufacturer',
    coalesce(p_goal, v_t.goal), v_p.category, v_p.id, p_check)
  returning id into v_id;

  insert into public.lead_sources (manufacturer_id, kind, campaign_id, label, config, created_by)
  values (p_manufacturer, 'ctwa_ad', v_campaign, left(v_name, 120), jsonb_build_object('ad_campaign_id', v_id), p_user);

  perform public.write_audit(p_manufacturer, 'submit_ad_campaign', 'ad_campaign', v_id,
    jsonb_build_object('template_id', v_t.id, 'daily_budget_paise', p_daily_budget_paise, 'city', p_city, 'by', p_user));
  perform public.notify_users(null, public.sysadmin_users(), 'ad_campaign_submitted',
    (select name from public.manufacturers where id = p_manufacturer) || ' sent an ad for review',
    initcap(btrim(p_city)) || ' · ₹' || to_char(p_daily_budget_paise / 100.0, 'FM99,99,99,990') || ' a day',
    '/system/ads?review=' || v_id, 'ad_submitted:' || v_id, '{in_app,email}');
  return v_id;
end
$$;

drop function public.ad_op_created(uuid, text, text, jsonb, jsonb);
create or replace function public.ad_op_created(
  p_ad_campaign uuid, p_meta_campaign_id text, p_meta_adset_id text, p_ads jsonb, p_copy jsonb default null, p_notes text default null
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_c public.ad_campaigns%rowtype;
  v_ad jsonb;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  select * into v_c from public.ad_campaigns where id = p_ad_campaign for update;
  if not found then
    perform public.app_error('not_found', 'Ad campaign not found', 'ad_campaign_id');
  end if;
  if v_c.meta_campaign_id is not null and v_c.meta_campaign_id <> p_meta_campaign_id then
    perform public.app_error('conflict', 'This campaign is already on Meta', 'meta_campaign_id');
  end if;
  update public.ad_campaigns
  -- updated_at is left alone: it marks changes the worker has to push.
  set meta_campaign_id = p_meta_campaign_id, meta_adset_id = p_meta_adset_id, meta_review_status = 'in_review',
      meta_synced_at = now(), meta_sync_error = null,
      launched_copy = coalesce(p_copy, launched_copy), launch_notes = left(p_notes, 500)
  where id = p_ad_campaign;
  for v_ad in select * from jsonb_array_elements(coalesce(p_ads, '[]'::jsonb)) loop
    insert into public.ad_mappings (meta_ad_id, meta_adset_id, ad_campaign_id, manufacturer_id, label, image_path, creative_id)
    values (v_ad ->> 'meta_ad_id', p_meta_adset_id, p_ad_campaign, v_c.manufacturer_id, v_ad ->> 'label', v_ad ->> 'image_path', (v_ad ->> 'creative_id')::uuid)
    on conflict (meta_ad_id) do nothing;
  end loop;
  perform public.write_audit(v_c.manufacturer_id, 'ad_campaign_created_on_meta', 'ad_campaign', p_ad_campaign,
    jsonb_build_object('meta_campaign_id', p_meta_campaign_id, 'ads', jsonb_array_length(coalesce(p_ads, '[]'::jsonb))));
end
$$;

-- A copy for buyers keeps the running ad's creatives as they are.
create or replace function public.start_purchase_campaign(p_source uuid, p_daily_budget_paise bigint)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_c public.ad_campaigns%rowtype;
  v_e jsonb;
  v_name text;
  v_campaign uuid;
  v_id uuid;
  v_products uuid[];
  v_images text[];
  v_state text;
begin
  if not public.has_permission('approve_ads') then
    perform public.app_error('forbidden', 'You do not have permission to approve ads', null);
  end if;
  select * into v_c from public.ad_campaigns where id = p_source for update;
  if not found or v_c.manufacturer_id is distinct from public.auth_mid() then
    perform public.app_error('not_found', 'Ad campaign not found', 'id');
  end if;
  if v_c.optimize_for <> 'conversations' or v_c.status <> 'active' or v_c.meta_review_status is distinct from 'approved' then
    perform public.app_error('invalid_state', 'Start from a running ad that Meta has approved', 'id');
  end if;
  if exists (select 1 from public.ad_campaigns s where s.source_campaign_id = p_source and s.optimize_for = 'purchase'
             and s.status not in ('ended', 'rejected', 'rejected_by_meta')) then
    perform public.app_error('already_started', 'This ad already has one that looks for buyers', 'id');
  end if;
  v_e := public.ad_purchase_eligibility(v_c.manufacturer_id);
  if not (v_e ->> 'eligible')::boolean then
    perform public.app_error('not_eligible', (select string_agg(r, '. ') from jsonb_array_elements_text(v_e -> 'reasons') r), null);
  end if;
  if p_daily_budget_paise is null or p_daily_budget_paise < 10000 then
    perform public.app_error('invalid_budget', 'The daily budget must be at least ₹100', 'daily_budget_paise');
  end if;
  v_images := public.ad_campaign_images(p_source);
  if cardinality(v_images) = 0 then
    perform public.app_error('image_required', 'This ad has no image to copy. Create a new ad with a photo instead.', 'id');
  end if;
  perform public.ad_budget_guard(v_c.manufacturer_id, p_daily_budget_paise);

  v_name := left(v_c.name, 108) || ' · Buyers';
  select product_ids, target_state into v_products, v_state from public.campaigns where id = v_c.campaign_id;
  v_campaign := public.create_inbound_campaign_for(v_c.manufacturer_id, v_name, v_products, v_c.city, v_state);
  insert into public.ad_campaigns (manufacturer_id, campaign_id, template_id, name, city, radius_km, language, creative_overrides,
    daily_budget_paise, starts_on, ends_on, status, proposed_by, approved_by, approved_at, origin, goal, category, product_id,
    check_result, latitude, longitude, optimize_for, source_campaign_id)
  values (v_c.manufacturer_id, v_campaign, v_c.template_id, v_name, v_c.city, v_c.radius_km, v_c.language,
    v_c.creative_overrides || coalesce(v_c.launched_copy, '{}'::jsonb) || jsonb_build_object('image_path', v_images[1])
      || case when v_c.creative_overrides ? 'creatives' then '{}'::jsonb else jsonb_build_object('image_paths', to_jsonb(v_images)) end,
    p_daily_budget_paise, (now() at time zone 'Asia/Kolkata')::date, v_c.ends_on, 'approved', auth.uid(), auth.uid(), now(), v_c.origin,
    v_c.goal, v_c.category, v_c.product_id, v_c.check_result, v_c.latitude, v_c.longitude, 'purchase', p_source)
  returning id into v_id;
  insert into public.lead_sources (manufacturer_id, kind, campaign_id, label, config, created_by)
  values (v_c.manufacturer_id, 'ctwa_ad', v_campaign, v_name, jsonb_build_object('ad_campaign_id', v_id), auth.uid());

  perform public.write_audit(v_c.manufacturer_id, 'start_purchase_campaign', 'ad_campaign', v_id,
    jsonb_build_object('source', p_source, 'daily_budget_paise', p_daily_budget_paise, 'eligibility', v_e));
  perform public.notify_users(null, public.sysadmin_users(), 'ad_campaign_decided', v_name || ' approved, ready to launch',
    'It looks for buyers instead of chats', '/system/ads', 'purchase_started:' || v_id, '{in_app}');
  return v_id;
end
$$;

create or replace function public.sysadmin_set_creative_limits(p_monthly integer, p_daily_cap_paise integer)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  if p_monthly not between 0 and 5000 or p_daily_cap_paise not between 0 and 10000000 then
    perform public.app_error('invalid_input', 'Enter sensible limits', 'creative_monthly_limit');
  end if;
  update public.ad_settings set creative_monthly_limit = p_monthly, creative_daily_cap_paise = p_daily_cap_paise, updated_by = auth.uid(), updated_at = now() where id;
  perform public.write_audit(null, 'set_creative_limits', 'ad_settings', null, jsonb_build_object('monthly', p_monthly, 'daily_cap_paise', p_daily_cap_paise));
end
$$;

create or replace function public.sysadmin_creative_usage()
returns table (made_this_month bigint, failed_this_month bigint, cost_today_paise bigint, cost_this_month_paise bigint,
  monthly_limit integer, daily_cap_paise integer)
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_month timestamptz := date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  v_day timestamptz := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
begin
  perform public.require_system_admin();
  return query select
    (select count(*) from public.ad_creatives where status = 'ready' and created_at >= v_month),
    (select count(*) from public.ad_creatives where status = 'failed' and created_at >= v_month),
    (select coalesce(sum(cost_paise), 0)::bigint from public.creative_jobs where created_at >= v_day),
    (select coalesce(sum(cost_paise), 0)::bigint from public.creative_jobs where created_at >= v_month),
    s.creative_monthly_limit, s.creative_daily_cap_paise
  from public.ad_settings s;
end
$$;

drop function public.ads_overview();
create function public.ads_overview()
returns table (
  ad_campaign_id uuid, campaign_id uuid, name text, city text, radius_km integer, language text, status text,
  daily_budget_paise bigint, starts_on date, ends_on date, created_at timestamptz,
  rejection_reason text, meta_review_status text,
  template_name text, headline text, body text, prefilled_text text,
  spend_today_paise bigint, spend_7d_paise bigint, spend_30d_paise bigint, spend_total_paise bigint,
  conversations bigint, leads bigint, qualified bigint, quoted bigint, orders bigint, revenue_paise bigint,
  image_paths text[], origin text, template_id uuid, product_id uuid, goal text, review_note text, waiting_since timestamptz, questions text[], optimize_for text, launch_notes text, creatives jsonb
)
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_mid uuid := public.auth_mid();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_mid is null or not public.is_manager() then
    perform public.app_error('forbidden', 'Owners and sales heads only', null);
  end if;
  return query
  with leads as (
    select a.campaign_id, a.prospect_id
    from public.prospect_attributions a
    where a.manufacturer_id = v_mid and a.kind = 'ctwa_ad' and a.campaign_id is not null
    group by a.campaign_id, a.prospect_id
  )
  select c.id, c.campaign_id, c.name, c.city, c.radius_km, c.language, c.status,
    c.daily_budget_paise, c.starts_on, c.ends_on, c.created_at, c.rejection_reason, c.meta_review_status,
    t.name, coalesce(c.creative_overrides ->> 'headline', t.headline), coalesce(c.creative_overrides ->> 'body', t.body),
    coalesce(c.creative_overrides ->> 'prefilled_text', t.prefilled_text),
    coalesce((select sum(s.spend_paise) from public.ad_spend_daily s where s.ad_campaign_id = c.id and s.day = v_today), 0)::bigint,
    coalesce((select sum(s.spend_paise) from public.ad_spend_daily s where s.ad_campaign_id = c.id and s.day > v_today - 7), 0)::bigint,
    coalesce((select sum(s.spend_paise) from public.ad_spend_daily s where s.ad_campaign_id = c.id and s.day > v_today - 30), 0)::bigint,
    coalesce((select sum(s.spend_paise) from public.ad_spend_daily s where s.ad_campaign_id = c.id), 0)::bigint,
    coalesce((select sum(s.conversations_started) from public.ad_spend_daily s where s.ad_campaign_id = c.id), 0)::bigint,
    (select count(*) from leads l where l.campaign_id = c.campaign_id),
    (select count(*) from leads l join public.prospects p on p.id = l.prospect_id
      where l.campaign_id = c.campaign_id and p.stage in ('qualified', 'negotiating', 'quoted', 'first_order', 'repeat_order')),
    (select count(*) from leads l join public.prospects p on p.id = l.prospect_id
      where l.campaign_id = c.campaign_id and p.stage in ('quoted', 'first_order', 'repeat_order')),
    (select count(distinct o.id) from public.orders o join leads l on l.prospect_id = o.prospect_id
      where l.campaign_id = c.campaign_id and o.created_at >= c.created_at),
    coalesce((select sum(o.total_paise) from public.orders o
      where o.created_at >= c.created_at
        and o.prospect_id in (select l.prospect_id from leads l where l.campaign_id = c.campaign_id)), 0)::bigint,
    case when c.creative_overrides ->> 'image_path' is not null then array[c.creative_overrides ->> 'image_path']
         else t.image_paths end,
    c.origin, c.template_id, c.product_id, c.goal, c.review_note, c.waiting_since, public.ad_questions(t, c.language), c.optimize_for, c.launch_notes, c.creative_overrides -> 'creatives'
  from public.ad_campaigns c
  join public.ad_templates t on t.id = c.template_id
  where c.manufacturer_id = v_mid
  order by c.status in ('pending_approval', 'pending_review') desc, c.status in ('ended', 'rejected'), c.created_at desc;
end
$$;

-- ---------------------------------------------------------------------------
-- 6. Privileges
-- ---------------------------------------------------------------------------
revoke execute on function
  public.products_check_photos(),
  public.products_queue_enhance(),
  public.products_drop_stale_enhanced(),
  public.decide_enhanced_photo(uuid, boolean),
  public.accept_all_enhanced_photos(),
  public.request_enhance(uuid),
  public.creatives_left(uuid),
  public.creative_allowance(),
  public.request_creatives(uuid, uuid, uuid, uuid, jsonb, jsonb),
  public.save_creative_video(uuid, text, numeric, text),
  public.creative_load(uuid, uuid),
  public.creative_enhanced(uuid, jsonb, integer),
  public.creative_done(uuid, integer, text, jsonb, text, text, boolean, integer, text),
  public.creative_failed(uuid, uuid, text, integer),
  public.creative_video_uploaded(uuid, jsonb),
  public.ad_pick_creatives(uuid, uuid, text, text, jsonb),
  public.ad_op_created(uuid, text, text, jsonb, jsonb, text),
  public.sysadmin_set_creative_limits(integer, integer),
  public.sysadmin_creative_usage(),
  public.ads_overview()
from public, anon, authenticated;

grant execute on function
  public.request_creatives(uuid, uuid, uuid, uuid, jsonb, jsonb),
  public.creative_load(uuid, uuid),
  public.creative_enhanced(uuid, jsonb, integer),
  public.creative_done(uuid, integer, text, jsonb, text, text, boolean, integer, text),
  public.creative_failed(uuid, uuid, text, integer),
  public.creative_video_uploaded(uuid, jsonb),
  public.ad_op_created(uuid, text, text, jsonb, jsonb, text)
to service_role;
grant execute on function
  public.decide_enhanced_photo(uuid, boolean),
  public.accept_all_enhanced_photos(),
  public.request_enhance(uuid),
  public.creative_allowance(),
  public.save_creative_video(uuid, text, numeric, text),
  public.sysadmin_set_creative_limits(integer, integer),
  public.sysadmin_creative_usage(),
  public.ads_overview()
to authenticated, service_role;
