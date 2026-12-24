-- Meta ads automation: the image service (Bria) is connected.
--
--   * Every paid call is recorded, also one that was paid for and then failed,
--     so the daily cost cap holds.
--   * Photos that could only be framed get another try once a service can cut
--     them out. A second try that finds nothing better changes nothing.

create or replace function public.creative_spent(p_creative uuid, p_product uuid, p_provider text, p_cost_paise integer, p_error text)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  insert into public.creative_jobs (manufacturer_id, product_id, creative_id, kind, provider, cost_paise, status, error)
  select p.manufacturer_id, p.id, (select id from public.ad_creatives where id = p_creative),
    case when p_creative is null then 'enhance' else 'still' end, p_provider, p_cost_paise, 'failed', left(p_error, 300)
  from public.products p where p.id = coalesce(p_product, (select product_id from public.ad_creatives where id = p_creative));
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
  if not found then
    return; -- deleted meanwhile
  end if;
  insert into public.creative_jobs (manufacturer_id, product_id, kind, provider, cost_paise, status)
  values (v_p.manufacturer_id, p_product, 'enhance', coalesce(p_result ->> 'provider', 'none'), p_cost_paise, 'done');
  -- Taken from a photo that is no longer the main one: a newer job is coming.
  if public.product_source_photo(v_p) is distinct from p_result ->> 'source_path' then
    return;
  end if;
  -- Still only framed: keep what the manufacturer decided about the same thing.
  if p_result ->> 'method' = 'framed' and v_p.enhanced ->> 'source_path' = p_result ->> 'source_path' then
    return;
  end if;
  -- A better version of a photo already accepted still has to be accepted.
  update public.products
  set enhanced = p_result || '{"state": "proposed"}',
      image_paths = array(select x from unnest(v_p.image_paths) with ordinality u(x, i) where not public.is_enhanced_photo(x) order by i)
  where id = p_product;
end
$$;

create or replace function public.retry_framed_photos()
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
  for v_id in select id from public.products where status <> 'archived' and enhanced ->> 'method' = 'framed' loop
    perform public.queue_send('creatives', jsonb_build_object('op', 'enhance', 'product_id', v_id));
    v_n := v_n + 1;
  end loop;
  return v_n;
end
$$;

revoke all on function
  public.creative_spent(uuid, uuid, text, integer, text),
  public.retry_framed_photos()
from public, anon, authenticated;
grant execute on function
  public.creative_spent(uuid, uuid, text, integer, text),
  public.retry_framed_photos()
to service_role;
