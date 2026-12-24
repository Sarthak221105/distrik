-- What an independent test of the catalogue found.
--
--   * A cart waiting for the owner has its own state: it no longer holds up
--     the rest of the chat, is asked about once, and is quoted at the moment
--     the owner says yes, whoever is in the conversation by then.
--   * A cart's quotation never shares a negotiation with an older price
--     request, so approving that one cannot overwrite it.
--   * Taking the catalogue down hides it everywhere and changes the public
--     photo links.
--   * Ids made up in test mode are forgotten when the real service answers.

alter table public.buyer_carts drop constraint buyer_carts_status_check;
alter table public.buyer_carts add constraint buyer_carts_status_check
  check (status in ('new', 'asked', 'pending', 'quoted', 'handled', 'replaced'));
alter table public.buyer_carts add column approval_id uuid references public.human_approvals (id) on delete set null;

-- ---------------------------------------------------------------- carts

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
  v_lines := public.cart_check(p_cart);
  if v_c.status in ('quoted', 'replaced') then
    return jsonb_build_object('quoted', false, 'reason', v_c.status, 'quotation_id', v_c.quotation_id, 'lines', v_lines);
  end if;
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
  -- The first line carries the negotiation; every line was checked by the same
  -- rule. Always a new one: an open price request for the same product goes its own way.
  v_first := v_ok -> 0;
  insert into public.negotiations (manufacturer_id, prospect_id, conversation_id, product_id, qty)
  values (v_c.manufacturer_id, v_c.prospect_id, v_c.conversation_id, (v_first ->> 'product_id')::uuid, (v_first ->> 'qty')::integer)
  returning id into v_neg;
  select decision into v_decision from public.negotiate_offer(v_neg, (v_first ->> 'unit_price_paise')::bigint, (v_first ->> 'qty')::integer, 'ai', p_turn);
  if v_decision <> 'accept' then
    update public.negotiations set status = 'open' where id = v_neg;
    return jsonb_build_object('quoted', false, 'reason', 'no_price', 'lines', v_lines);
  end if;
  update public.negotiations set status = 'agreed', agreed_price_paise = (v_first ->> 'unit_price_paise')::bigint where id = v_neg;
  v_quote := public.create_quotation(v_neg, v_ok);
  update public.buyer_carts set status = 'quoted', quotation_id = v_quote, updated_at = now() where id = p_cart;
  return jsonb_build_object('quoted', true, 'quotation_id', v_quote, 'lines', v_lines);
end
$$;

/** Asks the owner about a cart, once. The cart then waits by itself and the chat goes on. */
create or replace function public.request_cart_approval(p_cart uuid, p_accept_changes boolean, p_turn uuid default null)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_c public.buyer_carts%rowtype;
  v_lines jsonb;
  v_id uuid;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  select * into v_c from public.buyer_carts where id = p_cart for update;
  if not found or v_c.status not in ('new', 'asked', 'pending') then
    perform public.app_error('not_found', 'Cart not found', 'cart_id');
  end if;
  if v_c.status = 'pending' then
    return v_c.approval_id;
  end if;
  v_lines := public.cart_check(p_cart);
  v_id := public.request_approval(p_conversation => v_c.conversation_id, p_kind => 'custom_quotation',
    p_summary => left((select name from public.prospects where id = v_c.prospect_id) || ' sent a cart: '
      || (select string_agg(concat_ws(' ', x ->> 'trade_qty', x ->> 'unit', x ->> 'name',
            case when x ->> 'problem' in ('unavailable', 'no_price') then '(cannot be quoted, will be left out)' end), ', ')
          from jsonb_array_elements(v_lines) x), 400),
    p_recommendation => 'Issue the quotation at your trade prices',
    p_context => jsonb_build_object('turn_id', p_turn, 'source', 'ai', 'cart_id', p_cart, 'accept_minimums', p_accept_changes));
  update public.buyer_carts set status = 'pending', approval_id = v_id, updated_at = now() where id = p_cart;
  return v_id;
end
$$;

/** The buyer no longer wants an unanswered cart. */
create or replace function public.close_cart(p_cart uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  update public.buyer_carts set status = 'handled', updated_at = now() where id = p_cart and status in ('new', 'asked');
end
$$;

/** The owner's answer settles the cart there and then, whether or not the agent may still write. */
create or replace function public.settle_cart_approval()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_cart uuid := (new.context ->> 'cart_id')::uuid;
begin
  if v_cart is null or old.status <> 'pending' or new.status = 'pending' then
    return null;
  end if;
  if new.status = 'approved' then
    if exists (select 1 from public.buyer_carts where id = v_cart and status = 'pending') then
      perform public.quote_cart(v_cart, coalesce((new.context ->> 'accept_minimums')::boolean, false));
    end if;
  else
    update public.buyer_carts set status = 'handled', updated_at = now() where id = v_cart and status = 'pending';
  end if;
  return null;
end
$$;
create trigger settle_cart_approval after update of status on public.human_approvals
  for each row execute function public.settle_cart_approval();

/** A newer cart, or a quotation someone wrote by hand for the same products, closes the question to the owner. */
create or replace function public.close_cart_approval()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  update public.human_approvals set status = 'expired' where id = new.approval_id and status = 'pending';
  if found then
    update public.notifications set read_at = coalesce(read_at, now()) where dedupe_key = 'approval:' || new.approval_id;
  end if;
  return null;
end
$$;
create trigger close_cart_approval after update of status on public.buyer_carts
  for each row when (old.status = 'pending' and new.status in ('replaced', 'quoted') and new.approval_id is not null)
  execute function public.close_cart_approval();

create or replace function public.cart_quoted_by_hand()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  update public.buyer_carts c set status = 'quoted', quotation_id = new.id, updated_at = now()
  from public.negotiations n
  where n.id = new.negotiation_id and c.conversation_id = n.conversation_id and c.status in ('new', 'asked', 'pending')
    -- Everything in the cart that can be sold is on it.
    and not exists (select 1 from jsonb_array_elements(public.cart_check(c.id)) x
                    where coalesce(x ->> 'problem', '') not in ('unavailable', 'no_price')
                      and not exists (select 1 from jsonb_array_elements(new.lines) l where l ->> 'product_id' = x ->> 'product_id'))
    and exists (select 1 from jsonb_array_elements(new.lines) l join jsonb_array_elements(c.lines) x on x ->> 'product_id' = l ->> 'product_id');
  return null;
end
$$;
create trigger cart_quoted_by_hand after insert on public.quotations
  for each row execute function public.cart_quoted_by_hand();

drop function public.ingest_inbound_rich(jsonb, text, text, text, text, timestamptz, text, jsonb);
/**
 * A buyer's cart, or a question about one product, wrapped around the normal
 * intake. The body passed on is only what the buyer typed: opt-in and STOP are
 * judged on that, never on product names. A photo or file sent with a product
 * question is kept like any other.
 * p_extra: {"kind": "order", "items": [{"id", "qty"}]} or {"kind": "about_product", "id"}
 */
create function public.ingest_inbound_rich(
  p_extra jsonb, p_phone_number_id text, p_from text, p_provider_message_id text, p_body text,
  p_sent_at timestamptz default now(), p_profile_name text default null, p_referral jsonb default null,
  p_media_path text default null, p_media_type text default null, p_media_mime text default null, p_media_filename text default null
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
    p_body => nullif(btrim(p_body), ''), p_sent_at => p_sent_at, p_profile_name => p_profile_name, p_referral => p_referral,
    p_media_path => p_media_path, p_media_type => p_media_type, p_media_mime => p_media_mime, p_media_filename => p_media_filename);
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
      update public.buyer_carts set status = 'replaced', updated_at = now() where conversation_id = v_conv and status in ('new', 'asked', 'pending');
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

/** Erasing a buyer also clears what they typed in a cart. */
create or replace function public.erase_cart_notes()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  update public.buyer_carts b set note = null from public.conversations c where c.id = b.conversation_id and c.contact_id = new.id;
  return null;
end
$$;
create trigger erase_cart_notes after update of erased_at on public.contacts
  for each row when (new.erased_at is not null and old.erased_at is null) execute function public.erase_cart_notes();

-- ---------------------------------------------------------------- publishing

/*
 * Always writes, so a change committed late still counts: the row lock makes
 * the minute job wait for it or come back the next minute.
 */
create or replace function public.catalogue_touch(p_manufacturer uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  perform public.catalogue_ensure(p_manufacturer);
  update public.catalogue_settings set dirty_at = coalesce(dirty_at, now()) where manufacturer_id = p_manufacturer;
end
$$;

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
    with due as (
      select manufacturer_id from public.catalogue_settings
      where dirty_at is not null and coalesce(queued_at, '-infinity') < now() - interval '3 minutes'
      for update skip locked)
    update public.catalogue_settings s set queued_at = now(), dirty_at = null
    from due where s.manufacturer_id = due.manufacturer_id
    returning s.manufacturer_id
  loop
    perform public.catalogue_queue(v, 'publish');
    n := n + 1;
  end loop;
  return n;
end
$$;

/** The public copy of a photo goes for good; the worker makes a new one under a new name for our own preview. */
create or replace function public.catalogue_drop_photos(p_manufacturer uuid, p_product uuid default null)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_path text;
begin
  for v_path in
    with old as (
      select product_id, photo_path from public.catalogue_items
      where manufacturer_id = p_manufacturer and (p_product is null or product_id = p_product) and photo_path is not null for update)
    update public.catalogue_items i set photo_path = null, photo_source = null, updated_at = now()
    from old where i.product_id = old.product_id
    returning old.photo_path
  loop
    perform public.queue_send('catalogue_jobs', jsonb_build_object('op', 'remove_photo', 'path', v_path));
  end loop;
end
$$;

create or replace function public.catalogue_item_deleted()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  perform public.queue_send('catalogue_jobs', jsonb_build_object('op', 'remove_photo', 'path', old.photo_path));
  return null;
end
$$;
create trigger catalogue_item_deleted after delete on public.catalogue_items
  for each row when (old.photo_path is not null) execute function public.catalogue_item_deleted();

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
  set approved_at = case when p_yes then coalesce(approved_at, now()) end, approved_by = case when p_yes then auth.uid() end,
      -- No card or button from this moment on; the worker hides it on WhatsApp.
      state = case when p_yes or not wanted then state else 'waiting' end,
      state_reason = case when p_yes or not wanted then state_reason else 'Waiting for you to approve the catalogue' end, updated_at = now()
  where manufacturer_id = v_mid;
  if not p_yes then
    perform public.catalogue_drop_photos(v_mid);
  end if;
  perform public.write_audit(v_mid, case when p_yes then 'approve_catalogue' else 'withdraw_catalogue' end, 'manufacturer', v_mid, '{}'::jsonb);
  perform public.catalogue_queue(v_mid, 'publish');
end
$$;

create or replace function public.set_catalogue_item(p_product uuid, p_changes jsonb)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_manager() or not exists (select 1 from public.products where id = p_product and manufacturer_id = public.auth_mid()) then
    perform public.app_error('not_found', 'Product not found', 'product_id');
  end if;
  -- Settings before items, in the worker's order.
  perform public.catalogue_touch(public.auth_mid());
  if p_changes ? 'hidden' then
    update public.catalogue_items set hidden = (p_changes ->> 'hidden')::boolean, updated_at = now() where product_id = p_product;
    if (p_changes ->> 'hidden')::boolean then
      perform public.catalogue_drop_photos(public.auth_mid(), p_product);
    end if;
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
  perform public.catalogue_touch(public.auth_mid());
  update public.catalogue_items i set position = u.n, updated_at = now()
  from unnest(p_products) with ordinality u(id, n) where i.product_id = u.id and i.manufacturer_id = public.auth_mid();
end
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
      -- Sent before, or refused: a refused one has no hash, so it is sent again.
      'pushed', (select coalesce(jsonb_object_agg(i.product_id, jsonb_build_object('hash', i.pushed_hash, 'state', i.meta_state)), '{}'::jsonb)
                 from public.catalogue_items i where i.manufacturer_id = m.id and (i.pushed_hash is not null or i.meta_state <> 'none')),
      -- photos whose public copy is missing or was made from an older photo
      'photos', (select coalesce(jsonb_agg(jsonb_build_object('product_id', p.id, 'source', p.image_paths[1])), '[]'::jsonb)
                 from public.products p join public.catalogue_items i on i.product_id = p.id
                 where p.manufacturer_id = m.id and not i.hidden and p.status = 'active' and p.mrp_paise > 0 and cardinality(p.image_paths) > 0
                   and i.photo_source is distinct from p.image_paths[1]))
    from public.catalogue_settings s join public.manufacturers m on m.id = s.manufacturer_id where m.id = p_manufacturer);
end
$$;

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
  v_state text := p_state;
  v_reason text := p_reason;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  select * into v_s from public.catalogue_settings where manufacturer_id = p_manufacturer for update;
  if not found then
    return;
  end if;
  -- Taken down while the worker was busy: not connected as far as buyers are concerned; the next job hides it.
  if v_s.approved_at is null and v_state = 'connected' then
    v_state := 'waiting';
    v_reason := 'Waiting for you to approve the catalogue';
  end if;
  -- Test mode and the real service know nothing of each other's ids.
  if v_s.sandbox is distinct from p_sandbox then
    update public.catalogue_items set pushed_hash = null, meta_state = 'none', meta_reason = null where manufacturer_id = p_manufacturer;
    v_s.meta_catalogue_id := null;
    v_s.seller_sent_at := null;
  end if;
  for v_bad in
    select x.*, p.name from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb)) x(id uuid, hash text, state text, reason text)
    join public.catalogue_items i on i.product_id = x.id join public.products p on p.id = x.id
    where x.state = 'rejected' and i.meta_state <> 'rejected'
  loop
    perform public.notify_users(p_manufacturer, public.tenant_users(p_manufacturer, '{owner,sales_head}'), 'catalogue_item_rejected',
      'Meta did not accept ' || v_bad.name, coalesce(v_bad.reason, 'Open the catalogue to see what to change.'), '/products/catalogue',
      'catalogue_rejected:' || v_bad.id || ':' || to_char(now(), 'YYYYMMDD'), '{in_app,email}');
  end loop;
  update public.catalogue_items i
  set pushed_hash = x.hash, meta_state = x.state, meta_reason = left(x.reason, 300), updated_at = now()
  from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb)) x(id uuid, hash text, state text, reason text)
  where i.product_id = x.id and i.manufacturer_id = p_manufacturer;
  update public.catalogue_settings
  -- switched off while the worker was busy: stay off
  set state = case when wanted then v_state else 'off' end, state_reason = case when wanted then left(v_reason, 300) end,
      sandbox = p_sandbox, meta_catalogue_id = coalesce(p_catalogue, v_s.meta_catalogue_id),
      seller_sent_at = case when p_seller_sent then coalesce(v_s.seller_sent_at, now()) else v_s.seller_sent_at end,
      synced_at = case when p_state = 'connected' then now() else synced_at end, updated_at = now()
  where manufacturer_id = p_manufacturer;
  if p_state = 'error' and v_s.state <> 'error' and v_s.wanted then
    perform public.notify_users(p_manufacturer, public.tenant_users(p_manufacturer, '{owner}'), 'catalogue_error',
      'The WhatsApp catalogue has a problem', left(p_reason, 300), '/products/catalogue',
      'catalogue_error:' || p_manufacturer || ':' || to_char(now(), 'YYYYMMDD'), '{in_app,email}');
  end if;
end
$$;

-- ---------------------------------------------------------------- photos (image service)

/** A photo the same service already tried and could only frame is not paid for again. */
create or replace function public.retry_framed_photos(p_provider text)
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_n integer := 0;
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  for v_id in
    update public.products
    set enhanced = enhanced || jsonb_build_object('retry', jsonb_build_object('provider', p_provider, 'at', now(), 'asked', true))
    where status <> 'archived' and enhanced ->> 'method' = 'framed'
      and enhanced ->> 'asked_by' is distinct from p_provider
      and (enhanced #>> '{retry,provider}' is distinct from p_provider
           or (enhanced #>> '{retry,asked}' = 'false' and (enhanced #>> '{retry,at}')::timestamptz < now() - interval '20 hours'))
    returning id
  loop
    perform public.queue_send('creatives', jsonb_build_object('op', 'enhance', 'product_id', v_id));
    v_n := v_n + 1;
  end loop;
  return v_n;
end
$$;

revoke all on function
  public.request_cart_approval(uuid, boolean, uuid), public.close_cart(uuid), public.settle_cart_approval(), public.close_cart_approval(),
  public.cart_quoted_by_hand(), public.erase_cart_notes(), public.catalogue_drop_photos(uuid, uuid), public.catalogue_item_deleted(),
  public.ingest_inbound_rich(jsonb, text, text, text, text, timestamptz, text, jsonb, text, text, text, text)
from public, anon, authenticated;
grant execute on function
  public.request_cart_approval(uuid, boolean, uuid), public.close_cart(uuid),
  public.ingest_inbound_rich(jsonb, text, text, text, text, timestamptz, text, jsonb, text, text, text, text)
to service_role;
