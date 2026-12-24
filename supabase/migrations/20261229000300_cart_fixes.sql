-- What a second independent test found in the carts.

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
  -- An older talk about a product now quoted is over: the buyer's "ok" must not quote it a second time.
  update public.negotiations n set status = 'closed'
  where n.conversation_id = v_c.conversation_id and n.status = 'open' and n.id <> v_neg
    and exists (select 1 from jsonb_array_elements(v_ok) x where (x ->> 'product_id')::uuid = n.product_id);
  return jsonb_build_object('quoted', true, 'quotation_id', v_quote, 'lines', v_lines);
end
$$;

create or replace function public.cart_quoted_by_hand()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  update public.buyer_carts c set status = 'quoted', quotation_id = new.id, updated_at = now()
  from public.negotiations n
  where n.id = new.negotiation_id and c.conversation_id = n.conversation_id and c.status in ('new', 'asked', 'pending')
    -- Everything in the cart that can be sold is on it, and as much of it as was asked.
    and not exists (select 1 from jsonb_array_elements(public.cart_check(c.id)) x
                    where coalesce(x ->> 'problem', '') not in ('unavailable', 'no_price')
                      and not exists (select 1 from jsonb_array_elements(new.lines) l
                                      where l ->> 'product_id' = x ->> 'product_id' and (l ->> 'qty')::numeric >= (x ->> 'trade_qty')::numeric))
    and exists (select 1 from jsonb_array_elements(new.lines) l join jsonb_array_elements(c.lines) x on x ->> 'product_id' = l ->> 'product_id');
  return null;
end
$$;

create or replace function public.close_cart(p_cart uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  update public.buyer_carts set status = 'handled', updated_at = now() where id = p_cart and status in ('new', 'asked', 'pending');
end
$$;

drop trigger close_cart_approval on public.buyer_carts;
create trigger close_cart_approval after update of status on public.buyer_carts
  for each row when (old.status = 'pending' and new.status in ('replaced', 'quoted', 'handled') and new.approval_id is not null)
  execute function public.close_cart_approval();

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
    -- the whole cart, so an approval limit counts here too
    p_requested_paise => (select sum((x ->> 'trade_qty')::bigint * (x ->> 'price_paise')::bigint)::bigint from jsonb_array_elements(v_lines) x
                          where x ->> 'problem' is null or x ->> 'problem' = 'below_moq'),
    p_context => jsonb_build_object('turn_id', p_turn, 'source', 'ai', 'cart_id', p_cart, 'accept_minimums', p_accept_changes));
  update public.buyer_carts set status = 'pending', approval_id = v_id, updated_at = now() where id = p_cart;
  return v_id;
end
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
  set approved_at = case when p_yes then coalesce(approved_at, now()) end, approved_by = case when p_yes then auth.uid() end,
      -- No card or button from this moment on; the worker hides it on WhatsApp.
      state = case when p_yes or not wanted then state else 'waiting' end,
      state_reason = case when p_yes or not wanted then state_reason else 'Waiting for you to approve the catalogue' end, updated_at = now()
  where manufacturer_id = v_mid;
  if not p_yes then
    -- Hidden on WhatsApp first; the photos can wait.
    perform public.catalogue_queue(v_mid, 'sync');
    perform public.catalogue_drop_photos(v_mid);
  end if;
  perform public.write_audit(v_mid, case when p_yes then 'approve_catalogue' else 'withdraw_catalogue' end, 'manufacturer', v_mid, '{}'::jsonb);
  perform public.catalogue_queue(v_mid, 'publish');
end
$$;
