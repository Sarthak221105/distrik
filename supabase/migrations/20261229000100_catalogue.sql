-- Meta ads automation, phase 4: one catalogue, three places.
--
-- Confirmed products with a photo and an MRP become a WhatsApp catalogue, a
-- PDF and a web page, all from public.catalogue_products(). That function is
-- the only door out: it names each field it lets through, so a trade price,
-- floor price or cost cannot reach a buyer by accident.
--
--   * The manufacturer approves the catalogue once. After that, changes
--     publish themselves; a new product appears once its details are confirmed.
--   * catalogue-worker does the work from a queue: at most one run every three
--     minutes per manufacturer, plus a nightly comparison with Meta.
--   * A buyer's cart is a request, never an order. It is quoted at the trade
--     price through the same rules as everything else; the prices WhatsApp puts
--     in the cart are not even stored.

select pgmq.create('catalogue_jobs');

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
alter table public.products add column in_stock boolean not null default true;
alter table public.ad_templates add column catalogue_button boolean not null default true;
-- The Meta business that owns the catalogue; entered by the system admin.
alter table public.meta_assets add column business_id text check (business_id ~ '^[0-9]{5,30}$');
-- Outbound: {"kind": "products", "items": [{"id", "name", "section"}]}.
-- Inbound: {"kind": "order", "cart_id", "items": [{"name", "unit", "qty"}]} or {"kind": "about_product", "product_id", "name"}.
alter table public.messages add column interactive jsonb;

create table public.catalogue_settings (
  manufacturer_id uuid primary key references public.manufacturers(id) on delete cascade,
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
  approved_at timestamptz,
  approved_by uuid references auth.users(id) on delete set null,
  use_own_pdf boolean not null default false,
  pdf_path text,
  pdf_hash text,
  pdf_products integer,
  pdf_made_at timestamptz,
  pdf_error text,
  -- changed since the last run; null when everything is up to date
  dirty_at timestamptz default now(),
  queued_at timestamptz,
  -- Indian seller details Meta asks for: {"entity_name", "entity_type", "grievance": {...}, "care": {...}}
  seller jsonb,
  seller_sent_at timestamptz,
  wanted boolean not null default false,
  state text not null default 'off' check (state in ('off', 'waiting', 'connected', 'error')),
  state_reason text,
  sandbox boolean not null default false,
  meta_catalogue_id text,
  synced_at timestamptz,
  updated_at timestamptz not null default now()
);

create table public.catalogue_items (
  product_id uuid primary key references public.products(id) on delete cascade,
  manufacturer_id uuid not null references public.manufacturers(id) on delete cascade,
  hidden boolean not null default false,
  position integer,
  -- the public copy of the product's main photo, and which photo it was made from
  photo_source text,
  photo_path text,
  photo_error text,
  pushed_hash text,
  meta_state text not null default 'none' check (meta_state in ('none', 'in_review', 'approved', 'rejected', 'error')),
  meta_reason text,
  updated_at timestamptz not null default now()
);
create index on public.catalogue_items (manufacturer_id);

create table public.buyer_carts (
  id uuid primary key default gen_random_uuid(),
  manufacturer_id uuid not null references public.manufacturers(id) on delete cascade,
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  message_id uuid not null unique references public.messages(id) on delete cascade,
  note text,
  -- [{"product_id" (null when unknown), "name", "unit", "qty"}]
  lines jsonb not null,
  status text not null default 'new' check (status in ('new', 'asked', 'quoted', 'handled', 'replaced')),
  quotation_id uuid references public.quotations(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.buyer_carts (conversation_id, created_at desc);

alter table public.catalogue_settings enable row level security;
alter table public.catalogue_items enable row level security;
alter table public.buyer_carts enable row level security;
revoke all on public.catalogue_settings, public.catalogue_items, public.buyer_carts from anon, authenticated;
grant select on public.catalogue_settings, public.catalogue_items, public.buyer_carts to authenticated;
grant select, insert, update, delete on public.catalogue_settings, public.catalogue_items, public.buyer_carts to service_role;
create policy tenant_read on public.catalogue_settings for select to authenticated using (manufacturer_id = public.auth_mid() and public.is_manager());
create policy tenant_read on public.catalogue_items for select to authenticated using (manufacturer_id = public.auth_mid() and public.is_manager());
create policy tenant_read on public.buyer_carts for select to authenticated
  using (manufacturer_id = public.auth_mid() and public.rep_can_see_conversation(conversation_id));

-- Copies of catalogue photos, so Meta and the web page can load them. Written
-- only by the worker; files cannot be listed.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('catalogue-public', 'catalogue-public', true, 5242880, array['image/jpeg'])
on conflict (id) do nothing;

-- What was sent cannot be changed afterwards; it can be filled in once.
create or replace function public.messages_immutable()
returns trigger
language plpgsql
as $$
begin
  if coalesce(current_setting('app.erasing', true), '') = 'on' then
    return new;
  end if;
  if new.body is distinct from old.body
     or new.direction is distinct from old.direction
     or new.conversation_id is distinct from old.conversation_id
     or new.actor is distinct from old.actor
     or new.media_path is distinct from old.media_path
     or new.template_id is distinct from old.template_id
     or new.created_at is distinct from old.created_at
     or (old.interactive is not null and new.interactive is distinct from old.interactive) then
    raise exception using errcode = 'P0001', message = 'message_immutable',
      detail = 'Messages cannot be edited once stored';
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. What is in the catalogue
-- ---------------------------------------------------------------------------
/** Why a product is not in the catalogue, in words for the manufacturer; null when it is. */
create or replace function public.catalogue_blocker(p public.products, i public.catalogue_items)
returns text language sql immutable set search_path = public as $$
  select case
    when p.status <> 'active' then 'Confirm the details first'
    when cardinality(p.image_paths) = 0 then 'Add a photo'
    when p.mrp_paise is null or p.mrp_paise <= 0 then 'Add the MRP. Trade prices are never shown, so a product without an MRP stays out.'
    when p.mrp_paise < p.distributor_price_paise then format('The MRP is lower than your trade price. Enter the MRP for one %s.', p.unit)
    when i.photo_source = p.image_paths[1] and i.photo_error is not null then 'The photo could not be read. Upload it again.'
    when i.photo_path is null then 'Getting the photo ready'
  end
$$;

/** "edible_oil" and "Edible oil" are one heading. */
create or replace function public.catalogue_category(p_category text)
returns text language sql immutable set search_path = public as $$
  select upper(left(c, 1)) || substr(c, 2) from (select nullif(btrim(replace(p_category, '_', ' ')), '') c) x
$$;

/** The public details of every product in the catalogue. Fields are named one by one on purpose. */
create or replace function public.catalogue_products(p_manufacturer uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'category', public.catalogue_category(p.category), 'description', nullif(btrim(p.description), ''),
      'unit', p.unit, 'pack_size', nullif(btrim(p.specs ->> 'pack_size'), ''), 'brand', nullif(btrim(p.specs ->> 'brand'), ''),
      'mrp_paise', p.mrp_paise, 'moq', p.moq, 'in_stock', p.in_stock, 'photo', i.photo_path)
    order by i.position nulls last, lower(coalesce(p.category, 'zzz')), p.name), '[]'::jsonb)
  from public.products p join public.catalogue_items i on i.product_id = p.id
  where p.manufacturer_id = p_manufacturer and not i.hidden and public.catalogue_blocker(p, i) is null
$$;

/** The settings row, made on first use with a readable web address. */
create or replace function public.catalogue_ensure(p_manufacturer uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_name text;
  v_slug text;
begin
  if exists (select 1 from public.catalogue_settings where manufacturer_id = p_manufacturer) then
    return;
  end if;
  select name into v_name from public.manufacturers where id = p_manufacturer;
  if v_name is null then
    return; -- being deleted
  end if;
  v_slug := left(trim(both '-' from regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g')), 50);
  if length(v_slug) < 2 then
    v_slug := 'shop';
  end if;
  if exists (select 1 from public.catalogue_settings where slug = v_slug) or v_slug = 'shop' then
    v_slug := v_slug || '-' || left(p_manufacturer::text, 6);
  end if;
  insert into public.catalogue_settings (manufacturer_id, slug) values (p_manufacturer, v_slug)
  on conflict do nothing;
end
$$;

create or replace function public.catalogue_touch(p_manufacturer uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  perform public.catalogue_ensure(p_manufacturer);
  update public.catalogue_settings set dirty_at = now() where manufacturer_id = p_manufacturer and dirty_at is null;
end
$$;

create or replace function public.products_touch_catalogue()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    perform public.catalogue_touch(old.manufacturer_id);
    return old;
  end if;
  if tg_op = 'INSERT' then
    insert into public.catalogue_items (product_id, manufacturer_id) values (new.id, new.manufacturer_id) on conflict do nothing;
  elsif (new.name, new.category, new.description, new.unit, new.specs, new.mrp_paise, new.distributor_price_paise, new.moq, new.in_stock,
         new.image_paths, new.status)
     is not distinct from (old.name, old.category, old.description, old.unit, old.specs, old.mrp_paise, old.distributor_price_paise, old.moq,
         old.in_stock, old.image_paths, old.status) then
    return new;
  end if;
  perform public.catalogue_touch(new.manufacturer_id);
  return new;
end
$$;
create trigger products_touch_catalogue after insert or update or delete on public.products
  for each row execute function public.products_touch_catalogue();

create or replace function public.manufacturers_touch_catalogue()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  perform public.catalogue_touch(new.id);
  return new;
end
$$;
create trigger manufacturers_touch_catalogue after update of name, city, whatsapp_display_number on public.manufacturers
  for each row when (old.name is distinct from new.name or old.city is distinct from new.city
    or old.whatsapp_display_number is distinct from new.whatsapp_display_number)
  execute function public.manufacturers_touch_catalogue();

insert into public.catalogue_items (product_id, manufacturer_id) select id, manufacturer_id from public.products on conflict do nothing;
do $$
declare v uuid;
begin
  for v in select distinct manufacturer_id from public.products loop
    perform public.catalogue_ensure(v);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 3. What the manufacturer does
-- ---------------------------------------------------------------------------
create or replace function public.catalogue_overview()
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_mid uuid := public.auth_mid();
begin
  if v_mid is null or not public.is_manager() then
    perform public.app_error('forbidden', 'Only an owner or sales head can manage the catalogue', null);
  end if;
  perform public.catalogue_ensure(v_mid);
  return (select jsonb_build_object(
      'settings', to_jsonb(s) - 'pdf_hash' - 'approved_by',
      'is_owner', public.auth_role() = 'owner',
      'own_pdf', exists (select 1 from public.documents d where d.manufacturer_id = v_mid and d.approved_for_sharing
                         and d.kind = 'catalogue' and d.status <> 'failed'),
      'maker', (select jsonb_build_object('name', m.name, 'city', m.city, 'whatsapp', m.whatsapp_display_number,
                  'legal_name', m.legal_name, 'email', m.email, 'phone', m.phone) from public.manufacturers m where m.id = v_mid),
      'products', public.catalogue_products(v_mid),
      'items', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'unit', p.unit, 'category', p.category,
            'mrp_paise', p.mrp_paise, 'in_stock', p.in_stock, 'hidden', i.hidden, 'photo', p.image_paths[1],
            'blocker', public.catalogue_blocker(p, i), 'meta_state', i.meta_state, 'meta_reason', i.meta_reason)
          order by i.position nulls last, lower(coalesce(p.category, 'zzz')), p.name), '[]'::jsonb)
        from public.products p join public.catalogue_items i on i.product_id = p.id
        where p.manufacturer_id = v_mid and p.status <> 'archived'))
    from public.catalogue_settings s where s.manufacturer_id = v_mid);
end
$$;

/** Runs the worker soon after something the manufacturer just did. */
create or replace function public.catalogue_queue(p_manufacturer uuid, p_op text)
returns void
language sql security definer
set search_path = public
as $$
  select public.queue_send('catalogue_jobs', jsonb_build_object('op', p_op, 'manufacturer_id', p_manufacturer))
$$;

create or replace function public.approve_catalogue(p_yes boolean)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_mid uuid := public.auth_mid();
begin
  if v_mid is null or not public.is_manager() then
    perform public.app_error('forbidden', 'Only an owner or sales head can approve the catalogue', null);
  end if;
  perform public.catalogue_ensure(v_mid);
  if p_yes and jsonb_array_length(public.catalogue_products(v_mid)) = 0 then
    perform public.app_error('nothing_to_publish', 'No product is ready yet. Each needs a photo, an MRP and confirmed details.', null);
  end if;
  update public.catalogue_settings
  set approved_at = case when p_yes then coalesce(approved_at, now()) end, approved_by = case when p_yes then auth.uid() end, updated_at = now()
  where manufacturer_id = v_mid;
  perform public.write_audit(v_mid, case when p_yes then 'approve_catalogue' else 'withdraw_catalogue' end, 'manufacturer', v_mid, '{}'::jsonb);
  perform public.catalogue_queue(v_mid, 'publish');
end
$$;

/** p_changes: {"hidden": bool, "in_stock": bool}. Leaves out what is not given. */
create or replace function public.set_catalogue_item(p_product uuid, p_changes jsonb)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_manager() or not exists (select 1 from public.products where id = p_product and manufacturer_id = public.auth_mid()) then
    perform public.app_error('not_found', 'Product not found', 'product_id');
  end if;
  if p_changes ? 'hidden' then
    update public.catalogue_items set hidden = (p_changes ->> 'hidden')::boolean, updated_at = now() where product_id = p_product;
    perform public.catalogue_touch(public.auth_mid());
  end if;
  if p_changes ? 'in_stock' then
    update public.products set in_stock = (p_changes ->> 'in_stock')::boolean where id = p_product;
  end if;
end
$$;

create or replace function public.order_catalogue(p_products uuid[])
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if public.auth_mid() is null or not public.is_manager() then
    perform public.app_error('forbidden', 'Only an owner or sales head can manage the catalogue', null);
  end if;
  update public.catalogue_items i set position = u.n, updated_at = now()
  from unnest(p_products) with ordinality u(id, n) where i.product_id = u.id and i.manufacturer_id = public.auth_mid();
  perform public.catalogue_touch(public.auth_mid());
end
$$;

create or replace function public.set_catalogue_pdf_choice(p_use_own boolean)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if public.auth_mid() is null or not public.is_manager() then
    perform public.app_error('forbidden', 'Only an owner or sales head can manage the catalogue', null);
  end if;
  perform public.catalogue_ensure(public.auth_mid());
  update public.catalogue_settings set use_own_pdf = p_use_own, updated_at = now() where manufacturer_id = public.auth_mid();
end
$$;

-- Fields and entity types as in Meta's business_compliance_info (read 2026-12-24).
create or replace function public.switch_whatsapp_catalogue(p_on boolean, p_seller jsonb default null)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_mid uuid := public.auth_mid();
  v_s public.catalogue_settings%rowtype;
  v_seller jsonb;
  v_who text;
  v_c jsonb;
begin
  if v_mid is null or public.auth_role() is distinct from 'owner' then
    perform public.app_error('forbidden', 'Only the owner can switch the WhatsApp catalogue on or off', null);
  end if;
  perform public.catalogue_ensure(v_mid);
  select * into v_s from public.catalogue_settings where manufacturer_id = v_mid for update;
  if p_on then
    if v_s.approved_at is null then
      perform public.app_error('not_approved', 'Approve the catalogue first', null);
    end if;
    if p_seller is not null then
      if length(btrim(coalesce(p_seller ->> 'entity_name', ''))) not between 2 and 128 then
        perform public.app_error('invalid_input', 'Enter the registered business name', 'entity_name');
      end if;
      if coalesce(p_seller ->> 'entity_type', '') not in ('LIMITED_LIABILITY_PARTNERSHIP', 'SOLE_PROPRIETORSHIP', 'PARTNERSHIP', 'PUBLIC_COMPANY',
          'PRIVATE_COMPANY', 'OTHER') then
        perform public.app_error('invalid_input', 'Choose the type of business', 'entity_type');
      end if;
      if p_seller ->> 'entity_type' = 'OTHER' and coalesce(btrim(p_seller ->> 'entity_type_custom'), '') = '' then
        perform public.app_error('invalid_input', 'Say what type of business it is', 'entity_type_custom');
      end if;
      if length(btrim(coalesce(p_seller #>> '{grievance,name}', ''))) < 2 then
        perform public.app_error('invalid_input', 'Enter the grievance officer''s name', 'grievance.name');
      end if;
      foreach v_who in array array['grievance', 'care'] loop
        v_c := coalesce(p_seller -> v_who, '{}'::jsonb);
        if coalesce(v_c ->> 'email', '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
          perform public.app_error('invalid_input', 'Enter a valid email', v_who || '.email');
        end if;
        if public.normalize_phone_e164(v_c ->> 'mobile') is null then
          perform public.app_error('invalid_input', 'Enter a valid mobile number', v_who || '.mobile');
        end if;
      end loop;
      v_seller := jsonb_build_object(
        'entity_name', btrim(p_seller ->> 'entity_name'), 'entity_type', p_seller ->> 'entity_type',
        'entity_type_custom', nullif(btrim(p_seller ->> 'entity_type_custom'), ''),
        'is_registered', coalesce((p_seller ->> 'is_registered')::boolean, true),
        'grievance', jsonb_build_object('name', btrim(p_seller #>> '{grievance,name}'), 'email', btrim(p_seller #>> '{grievance,email}'),
          'mobile', public.normalize_phone_e164(p_seller #>> '{grievance,mobile}')),
        'care', jsonb_build_object('email', btrim(p_seller #>> '{care,email}'), 'mobile', public.normalize_phone_e164(p_seller #>> '{care,mobile}')));
    end if;
    if coalesce(v_seller, v_s.seller) is null then
      perform public.app_error('seller_required', 'Meta needs your business details before the catalogue can be switched on', 'entity_name');
    end if;
    update public.catalogue_settings
    set wanted = true, seller = coalesce(v_seller, seller),
        seller_sent_at = case when v_seller is not null and v_seller is distinct from seller then null else seller_sent_at end,
        state = case when state = 'connected' and v_seller is null then state else 'waiting' end,
        state_reason = case when state = 'connected' and v_seller is null then state_reason else 'Connecting to WhatsApp' end, updated_at = now()
    where manufacturer_id = v_mid;
  else
    update public.catalogue_settings set wanted = false, state = 'off', state_reason = null, updated_at = now() where manufacturer_id = v_mid;
  end if;
  perform public.write_audit(v_mid, case when p_on then 'whatsapp_catalogue_on' else 'whatsapp_catalogue_off' end, 'manufacturer', v_mid, '{}'::jsonb);
  perform public.catalogue_queue(v_mid, 'sync');
end
$$;

/** The public web page. Nothing is shown until the manufacturer has approved. */
create or replace function public.public_catalogue(p_slug text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('slug', s.slug, 'name', m.name, 'city', m.city, 'whatsapp', m.whatsapp_display_number,
    'products', public.catalogue_products(m.id))
  from public.catalogue_settings s join public.manufacturers m on m.id = s.manufacturer_id
  where s.slug = p_slug and s.approved_at is not null
$$;

-- ---------------------------------------------------------------------------
-- 4. What the worker does
-- ---------------------------------------------------------------------------
/** Every minute: manufacturers whose products changed, at most once in three minutes each. */
create or replace function public.enqueue_catalogues()
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  v uuid;
  n integer := 0;
begin
  for v in
    update public.catalogue_settings set queued_at = now(), dirty_at = null
    where dirty_at is not null and coalesce(queued_at, '-infinity') < now() - interval '3 minutes'
    returning manufacturer_id
  loop
    perform public.catalogue_queue(v, 'publish');
    n := n + 1;
  end loop;
  return n;
end
$$;

/** Nightly: finish anything a failed run left behind, compare with Meta, and try waiting connections again. */
create or replace function public.enqueue_catalogue_syncs()
returns integer
language sql security definer
set search_path = public
as $$
  select count(public.queue_send('catalogue_jobs', jsonb_build_object('op', 'publish', 'manufacturer_id', manufacturer_id)))::integer
  from public.catalogue_settings where wanted or approved_at is not null
$$;

create or replace function public.catalogue_load(p_manufacturer uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  return (select jsonb_build_object(
      'settings', to_jsonb(s),
      'maker', jsonb_build_object('name', m.name, 'city', m.city, 'whatsapp', m.whatsapp_display_number, 'phone_number_id', m.whatsapp_phone_number_id),
      'assets', (select jsonb_build_object('business_id', a.business_id, 'waba_id', a.waba_id, 'token_ref', a.token_ref)
                 from public.meta_assets a where a.manufacturer_id = m.id),
      'products', public.catalogue_products(m.id),
      'pushed', (select coalesce(jsonb_object_agg(i.product_id, jsonb_build_object('hash', i.pushed_hash, 'state', i.meta_state)), '{}'::jsonb)
                 from public.catalogue_items i where i.manufacturer_id = m.id and i.pushed_hash is not null),
      -- photos whose public copy is missing or was made from an older photo
      'photos', (select coalesce(jsonb_agg(jsonb_build_object('product_id', p.id, 'source', p.image_paths[1])), '[]'::jsonb)
                 from public.products p join public.catalogue_items i on i.product_id = p.id
                 where p.manufacturer_id = m.id and p.status = 'active' and p.mrp_paise > 0 and cardinality(p.image_paths) > 0
                   and i.photo_source is distinct from p.image_paths[1]))
    from public.catalogue_settings s join public.manufacturers m on m.id = s.manufacturer_id where m.id = p_manufacturer);
end
$$;

/** Stores the public copy of a photo; answers the copy it replaces and whether others are still missing. */
create or replace function public.catalogue_photo_done(p_product uuid, p_source text, p_path text, p_error text)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_i public.catalogue_items%rowtype;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  select * into v_i from public.catalogue_items where product_id = p_product for update;
  if not found then
    return jsonb_build_object('old', p_path, 'more', false); -- deleted meanwhile: the new file is not needed
  end if;
  update public.catalogue_items
  set photo_source = p_source, photo_path = coalesce(p_path, photo_path), photo_error = p_error, updated_at = now()
  where product_id = p_product;
  return jsonb_build_object('old', case when p_path is not null then v_i.photo_path end,
    'more', (select jsonb_array_length(public.catalogue_load(v_i.manufacturer_id) -> 'photos') > 0));
end
$$;

create or replace function public.catalogue_pdf_done(p_manufacturer uuid, p_path text, p_hash text, p_products integer, p_error text)
returns text
language plpgsql security definer
set search_path = public
as $$
declare
  v_old text;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  select pdf_path into v_old from public.catalogue_settings where manufacturer_id = p_manufacturer for update;
  if p_error is not null then
    update public.catalogue_settings set pdf_error = left(p_error, 300), updated_at = now() where manufacturer_id = p_manufacturer;
    return null;
  end if;
  update public.catalogue_settings
  set pdf_path = p_path, pdf_hash = p_hash, pdf_products = p_products, pdf_made_at = now(), pdf_error = null, updated_at = now()
  where manufacturer_id = p_manufacturer;
  -- A PDF a buyer was sent stays readable in the conversation.
  return case when not exists (select 1 from public.messages where media_path = 'catalogues/' || v_old) then v_old end;
end
$$;

/**
 * The outcome of a sync. p_items: [{"id", "hash", "state", "reason"}].
 * Only items named here change; a newly refused one is reported once.
 */
create or replace function public.catalogue_synced(
  p_manufacturer uuid, p_state text, p_reason text, p_sandbox boolean, p_catalogue text, p_seller_sent boolean, p_items jsonb
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_s public.catalogue_settings%rowtype;
  v_bad record;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  select * into v_s from public.catalogue_settings where manufacturer_id = p_manufacturer for update;
  if not found then
    return;
  end if;
  for v_bad in
    select x.*, p.name from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb)) x(id uuid, hash text, state text, reason text)
    join public.catalogue_items i on i.product_id = x.id join public.products p on p.id = x.id
    where x.state = 'rejected' and i.meta_state <> 'rejected'
  loop
    perform public.notify_users(p_manufacturer, public.tenant_users(p_manufacturer, '{owner,sales_head}'), 'catalogue_item_rejected',
      'Meta did not accept ' || v_bad.name, coalesce(v_bad.reason, 'Open the catalogue to see what to change.'), '/products/catalogue',
      'catalogue_rejected:' || v_bad.id || ':' || coalesce(v_bad.hash, ''), '{in_app,email}');
  end loop;
  update public.catalogue_items i
  set pushed_hash = x.hash, meta_state = x.state, meta_reason = left(x.reason, 300), updated_at = now()
  from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb)) x(id uuid, hash text, state text, reason text)
  where i.product_id = x.id and i.manufacturer_id = p_manufacturer;
  update public.catalogue_settings
  -- switched off while the worker was busy: stay off
  set state = case when wanted then p_state else 'off' end, state_reason = case when wanted then left(p_reason, 300) end,
      sandbox = p_sandbox, meta_catalogue_id = coalesce(p_catalogue, meta_catalogue_id),
      seller_sent_at = case when p_seller_sent then coalesce(seller_sent_at, now()) else seller_sent_at end,
      synced_at = case when p_state = 'connected' then now() else synced_at end, updated_at = now()
  where manufacturer_id = p_manufacturer;
  if p_state = 'error' and v_s.state <> 'error' and v_s.wanted then
    perform public.notify_users(p_manufacturer, public.tenant_users(p_manufacturer, '{owner}'), 'catalogue_error',
      'The WhatsApp catalogue has a problem', left(p_reason, 300), '/products/catalogue',
      'catalogue_error:' || p_manufacturer || ':' || to_char(now(), 'YYYYMMDD'), '{in_app,email}');
  end if;
end
$$;

/** Can an ad carry the "View catalogue" button? It needs something approved and in stock to show. */
create or replace function public.catalogue_ready(p_manufacturer uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('sandbox', s.sandbox, 'catalogue_id', s.meta_catalogue_id, 'ready',
      s.approved_at is not null and s.wanted and s.state = 'connected' and s.meta_catalogue_id is not null and exists (
        select 1 from public.products p join public.catalogue_items i on i.product_id = p.id
        where p.manufacturer_id = p_manufacturer and p.in_stock and not i.hidden and i.meta_state = 'approved' and public.catalogue_blocker(p, i) is null))
    from public.catalogue_settings s where s.manufacturer_id = p_manufacturer), '{"ready": false}'::jsonb)
$$;

create or replace function public.my_catalogue_ready()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((public.catalogue_ready(public.auth_mid()) ->> 'ready')::boolean, false)
$$;

-- ---------------------------------------------------------------------------
-- 5. Messages with products, and carts
-- ---------------------------------------------------------------------------
/** Queues a message with product cards through the usual gate: consent, window, daily cap, pause. */
create or replace function public.enqueue_products_message(
  p_conversation uuid, p_body text, p_items jsonb, p_idempotency_key text, p_turn uuid, p_ai_action uuid
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  v_id := public.enqueue_outbound_message(p_conversation => p_conversation, p_body => p_body, p_actor => 'ai',
    p_idempotency_key => p_idempotency_key, p_turn => p_turn, p_ai_action => p_ai_action);
  update public.messages set interactive = jsonb_build_object('kind', 'products', 'items', p_items) where id = v_id and interactive is null;
  return v_id;
end
$$;

create or replace function public.claim_outbound_message(p_message uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_msg public.messages%rowtype;
  v_conv public.conversations%rowtype;
  v_contact public.contacts%rowtype;
  v_mfr public.manufacturers%rowtype;
  v_tpl public.message_templates%rowtype;
  v_consent public.consent_status;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  select * into v_msg from public.messages where id = p_message for update;
  if not found or v_msg.status <> 'queued' then
    return null;
  end if;
  select * into v_conv from public.conversations where id = v_msg.conversation_id;
  select * into v_contact from public.contacts where id = v_conv.contact_id;
  select * into v_mfr from public.manufacturers where id = v_msg.manufacturer_id;
  v_consent := public.consent_status_for(v_contact.id, v_conv.channel);

  if v_consent not in ('engaged', 'opted_in') or v_contact.phone_e164 is null then
    update public.messages set status = 'blocked', error = 'consent_' || v_consent where id = p_message;
    return null;
  end if;
  if v_msg.template_id is null and (v_conv.window_expires_at is null or now() >= v_conv.window_expires_at) then
    update public.messages set status = 'blocked', error = 'window_closed_before_send' where id = p_message;
    return null;
  end if;
  if v_msg.template_id is not null then
    select * into v_tpl from public.message_templates where id = v_msg.template_id;
  end if;

  update public.messages set attempts = attempts + 1 where id = p_message;
  return jsonb_build_object(
    'message_id', v_msg.id,
    'manufacturer_id', v_msg.manufacturer_id,
    'channel', v_conv.channel,
    'to', v_contact.phone_e164,
    'phone_number_id', v_mfr.whatsapp_phone_number_id,
    'body', v_msg.body,
    'media_path', v_msg.media_path,
    'media_type', v_msg.media_type,
    'media_filename', v_msg.media_filename,
    'template', case when v_tpl.id is not null then jsonb_build_object(
      'name', v_tpl.name, 'language', v_tpl.language, 'params', coalesce(v_msg.template_params, '[]'::jsonb)) end,
    'interactive', case when v_msg.interactive ->> 'kind' = 'products' then v_msg.interactive || (
      select jsonb_build_object('catalogue_id', case when s.state = 'connected' then s.meta_catalogue_id end,
        'slug', case when s.approved_at is not null then s.slug end)
      from public.catalogue_settings s where s.manufacturer_id = v_msg.manufacturer_id) end,
    'attempts', v_msg.attempts + 1
  );
end
$$;

/**
 * A buyer's cart, or a question about one product, wrapped around the normal
 * intake. The body passed on is only what the buyer typed: opt-in and STOP are
 * judged on that, never on product names.
 * p_extra: {"kind": "order", "items": [{"id", "qty"}]} or {"kind": "about_product", "id"}
 */
create or replace function public.ingest_inbound_rich(
  p_extra jsonb, p_phone_number_id text, p_from text, p_provider_message_id text, p_body text,
  p_sent_at timestamptz default now(), p_profile_name text default null, p_referral jsonb default null
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_r jsonb;
  v_mid uuid;
  v_conv uuid;
  v_msg uuid;
  v_lines jsonb;
  v_cart uuid;
  v_product public.products%rowtype;
begin
  v_r := public.ingest_inbound_message(p_phone_number_id => p_phone_number_id, p_from => p_from, p_provider_message_id => p_provider_message_id,
    p_body => nullif(btrim(p_body), ''), p_sent_at => p_sent_at, p_profile_name => p_profile_name, p_referral => p_referral);
  if (v_r ->> 'duplicate')::boolean then
    return v_r;
  end if;
  v_msg := (v_r ->> 'message_id')::uuid;
  v_conv := (v_r ->> 'conversation_id')::uuid;
  select manufacturer_id into v_mid from public.messages where id = v_msg;

  if p_extra ->> 'kind' = 'order' then
    -- One line per product, in the buyer's order; quantities of the same product add up.
    select jsonb_agg(jsonb_build_object('product_id', l.product_id, 'name', l.name, 'unit', l.unit, 'qty', l.qty) order by l.at)
    into v_lines
    from (
      select p.id as product_id, coalesce(p.name, 'A product that is no longer listed') as name, p.unit,
        least(sum(x.qty), 1000000)::integer as qty, min(x.at) as at
      from (select e ->> 'id' as id, least(greatest(coalesce((e ->> 'qty')::numeric, 0), 0), 1000000) as qty, at
            from jsonb_array_elements(p_extra -> 'items') with ordinality u(e, at)) x
      left join public.products p on p.id::text = x.id and p.manufacturer_id = v_mid
      where x.qty >= 1
      group by p.id, p.name, p.unit
    ) l;
    if v_lines is not null then
      update public.buyer_carts set status = 'replaced', updated_at = now() where conversation_id = v_conv and status in ('new', 'asked');
      insert into public.buyer_carts (manufacturer_id, prospect_id, conversation_id, message_id, note, lines)
      values (v_mid, (v_r ->> 'prospect_id')::uuid, v_conv, v_msg, nullif(btrim(p_body), ''), v_lines)
      returning id into v_cart;
      update public.messages set interactive = jsonb_build_object('kind', 'order', 'cart_id', v_cart, 'items', v_lines) where id = v_msg;
      update public.conversations set last_message_preview = left('Cart: ' || (select string_agg((x ->> 'qty') || ' × ' || (x ->> 'name'), ', ')
        from jsonb_array_elements(v_lines) x), 140) where id = v_conv;
      v_r := v_r || jsonb_build_object('cart_id', v_cart);
    end if;
  elsif p_extra ->> 'kind' = 'about_product' then
    select * into v_product from public.products where id::text = p_extra ->> 'id' and manufacturer_id = v_mid;
    if found then
      update public.messages set interactive = jsonb_build_object('kind', 'about_product', 'product_id', v_product.id, 'name', v_product.name) where id = v_msg;
    end if;
  end if;
  return v_r;
end
$$;

/** Each cart line against today's products and rules. trade_qty is raised to the minimum order. */
create or replace function public.cart_check(p_cart uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('product_id', l.product_id, 'name', l.name, 'sku', p.sku, 'unit', coalesce(p.unit, l.unit), 'qty', l.qty,
      'moq', p.moq, 'trade_qty', greatest(l.qty, coalesce(p.moq, 1)), 'price_paise', case when e.decision = 'accept' then p.distributor_price_paise end,
      'problem', case
        when p.id is null or p.status <> 'active' or not p.in_stock then 'unavailable'
        when e.decision is distinct from 'accept' then 'no_price'
        when l.qty < p.moq then 'below_moq' end) order by l.n), '[]'::jsonb)
  from public.buyer_carts c
  cross join lateral (select n, (x ->> 'product_id')::uuid as product_id, x ->> 'name' as name, x ->> 'unit' as unit, (x ->> 'qty')::integer as qty
                      from jsonb_array_elements(c.lines) with ordinality u(x, n)) l
  left join public.products p on p.id = l.product_id and p.manufacturer_id = c.manufacturer_id
  left join lateral public.evaluate_offer(p.id, greatest(l.qty, p.moq), p.distributor_price_paise) e on p.id is not null
  where c.id = p_cart
$$;

/**
 * One quotation for the whole cart at trade prices. A line under the minimum
 * order is asked about first; p_accept_changes means the buyer said yes.
 */
create or replace function public.quote_cart(p_cart uuid, p_accept_changes boolean default false, p_turn uuid default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_c public.buyer_carts%rowtype;
  v_lines jsonb;
  v_ok jsonb;
  v_first jsonb;
  v_neg uuid;
  v_quote uuid;
  v_decision text;
begin
  select * into v_c from public.buyer_carts where id = p_cart for update;
  if not found or (not public.is_trusted() and (v_c.manufacturer_id is distinct from public.auth_mid() or not public.is_manager())) then
    perform public.app_error('not_found', 'Cart not found', 'cart_id');
  end if;
  if v_c.status in ('quoted', 'replaced') then
    return jsonb_build_object('quoted', false, 'reason', v_c.status, 'quotation_id', v_c.quotation_id);
  end if;
  v_lines := public.cart_check(p_cart);
  if not p_accept_changes and exists (select 1 from jsonb_array_elements(v_lines) x where x ->> 'problem' = 'below_moq') then
    update public.buyer_carts set status = 'asked', updated_at = now() where id = p_cart;
    return jsonb_build_object('quoted', false, 'reason', 'below_moq', 'lines', v_lines);
  end if;
  select jsonb_agg(jsonb_build_object('product_id', x -> 'product_id', 'qty', x -> 'trade_qty', 'unit_price_paise', x -> 'price_paise') order by n)
  into v_ok
  from jsonb_array_elements(v_lines) with ordinality u(x, n) where x ->> 'problem' is null or x ->> 'problem' = 'below_moq';
  if v_ok is null then
    update public.buyer_carts set status = 'handled', updated_at = now() where id = p_cart;
    return jsonb_build_object('quoted', false, 'reason', 'nothing_to_quote', 'lines', v_lines);
  end if;
  -- The first line carries the negotiation; every line was checked by the same rule.
  v_first := v_ok -> 0;
  v_neg := public.open_negotiation(v_c.conversation_id, (v_first ->> 'product_id')::uuid, (v_first ->> 'qty')::integer);
  select decision into v_decision from public.negotiate_offer(v_neg, (v_first ->> 'unit_price_paise')::bigint, (v_first ->> 'qty')::integer, 'ai', p_turn);
  if v_decision <> 'accept' then
    return jsonb_build_object('quoted', false, 'reason', 'no_price', 'lines', v_lines);
  end if;
  update public.negotiations set status = 'agreed', agreed_price_paise = (v_first ->> 'unit_price_paise')::bigint where id = v_neg;
  v_quote := public.create_quotation(v_neg, v_ok);
  update public.buyer_carts set status = 'quoted', quotation_id = v_quote, updated_at = now() where id = p_cart;
  return jsonb_build_object('quoted', true, 'quotation_id', v_quote, 'lines', v_lines);
end
$$;

-- ---------------------------------------------------------------------------
-- 6. System admin
-- ---------------------------------------------------------------------------
create or replace function public.sysadmin_catalogues()
returns table (manufacturer_id uuid, business_id text, approved boolean, wanted boolean, state text, state_reason text, sandbox boolean,
               meta_catalogue_id text, synced_at timestamptz, in_catalogue bigint, accepted bigint, refused bigint)
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  return query select m.id, a.business_id, s.approved_at is not null, coalesce(s.wanted, false), coalesce(s.state, 'off'), s.state_reason,
      coalesce(s.sandbox, false), s.meta_catalogue_id, s.synced_at, jsonb_array_length(public.catalogue_products(m.id))::bigint,
      (select count(*) from public.catalogue_items i where i.manufacturer_id = m.id and i.meta_state = 'approved'),
      (select count(*) from public.catalogue_items i where i.manufacturer_id = m.id and i.meta_state = 'rejected')
    from public.manufacturers m left join public.catalogue_settings s on s.manufacturer_id = m.id left join public.meta_assets a on a.manufacturer_id = m.id
    order by m.name;
end
$$;

create or replace function public.sysadmin_set_business(p_manufacturer uuid, p_business_id text)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  if nullif(btrim(p_business_id), '') is not null and btrim(p_business_id) !~ '^[0-9]{5,30}$' then
    perform public.app_error('invalid_input', 'A Meta business id has only digits', 'business_id');
  end if;
  insert into public.meta_assets (manufacturer_id) values (p_manufacturer) on conflict do nothing;
  update public.meta_assets set business_id = nullif(btrim(p_business_id), ''), updated_at = now() where manufacturer_id = p_manufacturer;
  perform public.write_audit(p_manufacturer, 'set_meta_business', 'manufacturer', p_manufacturer, jsonb_build_object('business_id', btrim(p_business_id)));
  perform public.catalogue_queue(p_manufacturer, 'sync') from public.catalogue_settings where manufacturer_id = p_manufacturer and wanted;
end
$$;

create or replace function public.sysadmin_sync_catalogue(p_manufacturer uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  perform public.catalogue_queue(p_manufacturer, 'sync');
end
$$;

create or replace function public.sysadmin_set_catalogue_button(p_template uuid, p_on boolean)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  perform public.require_system_admin();
  update public.ad_templates set catalogue_button = p_on, updated_at = now() where id = p_template and catalogue_button <> p_on;
end
$$;

-- ---------------------------------------------------------------------------
-- 7. Schedules and privileges
-- ---------------------------------------------------------------------------
select cron.schedule('enqueue-catalogues', '* * * * *', $$ select public.enqueue_catalogues() $$);
select cron.schedule('catalogue-nightly', '40 21 * * *', $$ select public.enqueue_catalogue_syncs() $$);
select cron.schedule('wake-catalogue-worker', '15 seconds', $$ select public.wake_worker('catalogue-worker', 'catalogue_jobs') $$);

revoke all on function
  public.catalogue_blocker(public.products, public.catalogue_items), public.catalogue_category(text),
  public.catalogue_products(uuid), public.catalogue_ensure(uuid), public.catalogue_touch(uuid),
  public.products_touch_catalogue(), public.manufacturers_touch_catalogue(),
  public.catalogue_overview(), public.catalogue_queue(uuid, text), public.approve_catalogue(boolean), public.set_catalogue_item(uuid, jsonb),
  public.order_catalogue(uuid[]), public.set_catalogue_pdf_choice(boolean), public.switch_whatsapp_catalogue(boolean, jsonb),
  public.public_catalogue(text), public.enqueue_catalogues(), public.enqueue_catalogue_syncs(), public.catalogue_load(uuid),
  public.catalogue_photo_done(uuid, text, text, text), public.catalogue_pdf_done(uuid, text, text, integer, text),
  public.catalogue_synced(uuid, text, text, boolean, text, boolean, jsonb), public.catalogue_ready(uuid), public.my_catalogue_ready(),
  public.enqueue_products_message(uuid, text, jsonb, text, uuid, uuid), public.claim_outbound_message(uuid),
  public.ingest_inbound_rich(jsonb, text, text, text, text, timestamptz, text, jsonb), public.cart_check(uuid), public.quote_cart(uuid, boolean, uuid),
  public.sysadmin_catalogues(), public.sysadmin_set_business(uuid, text), public.sysadmin_sync_catalogue(uuid),
  public.sysadmin_set_catalogue_button(uuid, boolean)
from public, anon, authenticated;

grant execute on function
  public.catalogue_products(uuid), public.enqueue_catalogues(), public.enqueue_catalogue_syncs(), public.catalogue_load(uuid),
  public.catalogue_photo_done(uuid, text, text, text), public.catalogue_pdf_done(uuid, text, text, integer, text),
  public.catalogue_synced(uuid, text, text, boolean, text, boolean, jsonb), public.catalogue_ready(uuid),
  public.enqueue_products_message(uuid, text, jsonb, text, uuid, uuid), public.claim_outbound_message(uuid),
  public.ingest_inbound_rich(jsonb, text, text, text, text, timestamptz, text, jsonb), public.cart_check(uuid), public.quote_cart(uuid, boolean, uuid)
to service_role;
grant execute on function public.public_catalogue(text) to anon, authenticated, service_role;
grant execute on function
  public.catalogue_overview(), public.approve_catalogue(boolean), public.set_catalogue_item(uuid, jsonb), public.order_catalogue(uuid[]),
  public.set_catalogue_pdf_choice(boolean), public.switch_whatsapp_catalogue(boolean, jsonb), public.my_catalogue_ready(),
  public.sysadmin_catalogues(), public.sysadmin_set_business(uuid, text),
  public.sysadmin_sync_catalogue(uuid), public.sysadmin_set_catalogue_button(uuid, boolean)
to authenticated, service_role;
