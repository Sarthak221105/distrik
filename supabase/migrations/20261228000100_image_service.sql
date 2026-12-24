-- Meta ads automation: the image service (Bria) is connected.
--
--   * Every paid call is recorded, also one that was paid for and then failed,
--     so the daily cost cap holds.
--     It is written before the picture is saved, against the manufacturer, so
--     a deleted product or a failed save cannot hide it.
--   * Photos that could only be framed get one more try once a service can cut
--     them out. A second try that finds nothing better changes nothing.

create or replace function public.creative_spent(p_manufacturer uuid, p_creative uuid, p_product uuid, p_provider text, p_cost_paise integer, p_error text)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_trusted() then
    perform public.app_error('forbidden', 'Workers only', null);
  end if;
  insert into public.creative_jobs (manufacturer_id, product_id, creative_id, kind, provider, cost_paise, status, error)
  select m.id, (select id from public.products where id = coalesce(p_product, (select product_id from public.ad_creatives where id = p_creative))),
    (select id from public.ad_creatives where id = p_creative),
    case when p_creative is null then 'enhance' else 'still' end, p_provider, p_cost_paise, case when p_error is null then 'done' else 'failed' end, left(p_error, 300)
  from public.manufacturers m where m.id = p_manufacturer;
  update public.ad_creatives set cost_paise = cost_paise + p_cost_paise where id = p_creative;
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
    -- Over the day's budget nobody was asked: it is tried again another day.
    if v_p.enhanced ? 'retry' then
      update public.products set enhanced = jsonb_set(enhanced, '{retry,asked}', coalesce(p_result -> 'asked', 'false')) where id = p_product;
    end if;
    return;
  end if;
  -- A better version of a photo already accepted still has to be accepted.
  update public.products
  set enhanced = p_result || '{"state": "proposed"}',
      image_paths = array(select x from unnest(v_p.image_paths) with ordinality u(x, i) where not public.is_enhanced_photo(x) order by i)
  where id = p_product;
end
$$;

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

-- An ad removed while its picture was being made: nothing left to update.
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
  if not found then
    return;
  end if;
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

revoke all on function
  public.creative_spent(uuid, uuid, uuid, text, integer, text),
  public.retry_framed_photos(text)
from public, anon, authenticated;
grant execute on function
  public.creative_spent(uuid, uuid, uuid, text, integer, text),
  public.retry_framed_photos(text)
to service_role;
