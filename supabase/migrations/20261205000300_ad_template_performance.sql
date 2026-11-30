-- Ad creative studio, phase 4: results by template feed back into the shortlist.
--
-- Every campaign records its template, goal, category, city and language.
-- template_performance() reports cost per conversation, qualified lead and
-- order by template, overall or for one product category. It is for the
-- system admin (and trusted callers): aggregates only, and a template with
-- fewer than 3 campaigns that have spent shows no numbers.
--
-- Manufacturers never see other companies' figures. ad_creative_context()
-- gives them, per template, only a 0 to 1 score and a label such as "Worked
-- well for 4 spices brands", built from the same aggregates.

-- ---------------------------------------------------------------------------
-- 1. Goal and category on every campaign
-- ---------------------------------------------------------------------------
create or replace function public.ad_campaigns_fill_tags()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.goal is null then
    select goal into new.goal from public.ad_templates where id = new.template_id;
  end if;
  if new.category is null then
    select p.category into new.category from public.products p
    where p.id = coalesce(new.product_id, (select cp.product_ids[1] from public.campaigns cp where cp.id = new.campaign_id));
  end if;
  return new;
end
$$;
create trigger ad_campaigns_fill_tags before insert on public.ad_campaigns
  for each row execute function public.ad_campaigns_fill_tags();

update public.ad_campaigns c set goal = t.goal from public.ad_templates t where t.id = c.template_id and c.goal is null;
update public.ad_campaigns c set category = p.category
from public.campaigns cp, public.products p
where c.category is null and cp.id = c.campaign_id and p.id = coalesce(c.product_id, cp.product_ids[1]);

-- ---------------------------------------------------------------------------
-- 2. Results by template
-- ---------------------------------------------------------------------------
-- Raw totals per template for campaigns that have spent. Internal: callers go
-- through template_performance() or ad_creative_context().
create or replace function public.ad_template_totals(p_category text default null)
returns table (template_id uuid, campaigns integer, manufacturers integer, spend_paise bigint, conversations bigint,
  qualified bigint, orders bigint)
language sql stable security definer
set search_path = public
as $$
  with spend as (
    select s.ad_campaign_id, sum(s.spend_paise) as spend, sum(s.conversations_started) as conv
    from public.ad_spend_daily s group by s.ad_campaign_id
  ),
  c as (
    select ac.*, sp.spend, sp.conv from public.ad_campaigns ac join spend sp on sp.ad_campaign_id = ac.id
    where sp.spend > 0 and (p_category is null or lower(ac.category) = lower(p_category))
  ),
  leads as (
    select a.campaign_id, a.prospect_id from public.prospect_attributions a
    where a.kind = 'ctwa_ad' and a.campaign_id is not null group by a.campaign_id, a.prospect_id
  )
  select c.template_id, count(*)::integer, count(distinct c.manufacturer_id)::integer,
    sum(c.spend)::bigint, sum(c.conv)::bigint,
    sum((select count(*) from leads l join public.prospects p on p.id = l.prospect_id
         where l.campaign_id = c.campaign_id
           and p.stage in ('qualified', 'negotiating', 'quoted', 'first_order', 'repeat_order')))::bigint,
    sum((select count(distinct o.id) from public.orders o join leads l on l.prospect_id = o.prospect_id
         where l.campaign_id = c.campaign_id and o.created_at >= c.created_at))::bigint
  from c group by c.template_id
$$;

create or replace function public.template_performance(p_category text default null)
returns table (
  template_id uuid, template_name text, status text, goal text, campaigns integer, manufacturers integer,
  enough_data boolean, spend_paise bigint, conversations bigint, qualified bigint, orders bigint,
  cost_per_conversation_paise bigint, cost_per_qualified_paise bigint, cost_per_order_paise bigint
)
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not (public.is_system_admin() or public.is_trusted()) then
    perform public.app_error('forbidden', 'Template results are for the Distrik team', null);
  end if;
  return query
  select t.id, t.name, t.status, t.goal, coalesce(x.campaigns, 0), coalesce(x.manufacturers, 0),
    coalesce(x.campaigns, 0) >= 3,
    case when x.campaigns >= 3 then x.spend_paise end,
    case when x.campaigns >= 3 then x.conversations end,
    case when x.campaigns >= 3 then x.qualified end,
    case when x.campaigns >= 3 then x.orders end,
    case when x.campaigns >= 3 and x.conversations > 0 then (x.spend_paise / x.conversations) end,
    case when x.campaigns >= 3 and x.qualified > 0 then (x.spend_paise / x.qualified) end,
    case when x.campaigns >= 3 and x.orders > 0 then (x.spend_paise / x.orders) end
  from public.ad_templates t
  left join public.ad_template_totals(p_category) x on x.template_id = t.id
  order by t.status = 'archived', coalesce(x.campaigns, 0) >= 3 desc,
    case when x.campaigns >= 3 and x.conversations > 0 then x.spend_paise / x.conversations end nulls last, t.name;
end
$$;

-- Score per template for the shortlist: cost per qualified lead when the
-- template has qualified leads, else cost per conversation, compared with the
-- median of templates that have enough data. 0.5 is the median; 1 costs half
-- as much or less. Uses the category's numbers when it has enough, else all.
create or replace function public.ad_template_scores(p_category text)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  with cat as (
    select x.*, 'category' as scope from public.ad_template_totals(p_category) x
    where p_category is not null and x.campaigns >= 3
  ),
  scored as (
    select * from cat
    union all
    select x.*, 'all' from public.ad_template_totals(null) x
    where x.campaigns >= 3 and not exists (select 1 from cat where cat.template_id = x.template_id)
  ),
  med as (
    select
      (select percentile_cont(0.5) within group (order by spend_paise::numeric / qualified)::numeric from scored where qualified > 0) as q,
      (select percentile_cont(0.5) within group (order by spend_paise::numeric / conversations)::numeric from scored where conversations > 0) as c
  ),
  s as (
    select scored.*,
      round(least(1, greatest(0, case
        when scored.qualified > 0 and med.q is not null then med.q / (scored.spend_paise::numeric / scored.qualified)
        else med.c / (scored.spend_paise::numeric / scored.conversations) end * 0.5)), 2) as score
    from scored, med
    where (scored.qualified > 0 and med.q is not null) or (scored.conversations > 0 and med.c is not null)
  )
  select coalesce(jsonb_object_agg(s.template_id::text, jsonb_build_object('score', s.score, 'label', case
      when s.score < 0.6 then null
      when s.manufacturers >= 2 and s.scope = 'category' then 'Worked well for ' || s.manufacturers || ' ' || lower(p_category) || ' brands'
      when s.manufacturers >= 2 then 'Worked well for ' || s.manufacturers || ' brands'
      else 'Worked well in past campaigns' end)), '{}'::jsonb)
  from s
$$;

-- ---------------------------------------------------------------------------
-- 3. The studio's context gains the scores (no figures from other companies)
-- ---------------------------------------------------------------------------
create or replace function public.ad_creative_context()
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_mid uuid := public.auth_mid();
  v_category text;
begin
  if not public.has_permission('approve_ads') then
    perform public.app_error('forbidden', 'Only the owner or someone allowed to approve ads can create ads', null);
  end if;
  -- The company's main category: the one most of its active products are in.
  select p.category into v_category from public.products p
  where p.manufacturer_id = v_mid and p.status = 'active' and p.category is not null
  group by p.category order by count(*) desc, p.category limit 1;

  return jsonb_build_object(
    'today', (now() at time zone 'Asia/Kolkata')::date,
    'manufacturer', (select jsonb_build_object('name', m.name, 'city', m.city, 'state', m.state,
        'industry', m.settings ->> 'industry', 'buyer_types', coalesce(m.settings -> 'taxonomy', '[]'::jsonb),
        'category', v_category)
      from public.manufacturers m where m.id = v_mid),
    'cities', (select coalesce(jsonb_agg(distinct c), '[]'::jsonb) from (
        select m.city as c from public.manufacturers m where m.id = v_mid and m.city is not null
        union select a.city from public.ad_campaigns a where a.manufacturer_id = v_mid
        union select cp.target_city from public.campaigns cp where cp.manufacturer_id = v_mid and cp.target_city is not null) x),
    'products', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'sku', p.sku, 'category', p.category, 'unit', p.unit,
        'mrp_paise', p.mrp_paise, 'distributor_price_paise', p.distributor_price_paise, 'moq', p.moq,
        'image_paths', p.image_paths,
        'min_price_paise', coalesce((select min(r.floor_price_paise) from public.discount_rules r where r.product_id = p.id),
                                    p.distributor_price_paise),
        'max_discount_pct', (select max(r.max_discount_pct) from public.discount_rules r where r.product_id = p.id))
        order by p.name), '[]'::jsonb)
      from public.products p where p.manufacturer_id = v_mid and p.status = 'active'),
    'templates', (select coalesce(jsonb_agg(to_jsonb(t) - 'created_by' order by t.name), '[]'::jsonb)
      from public.ad_templates t where t.status = 'active'),
    'performance', public.ad_template_scores(v_category));
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Privileges
-- ---------------------------------------------------------------------------
revoke execute on function
  public.ad_campaigns_fill_tags(),
  public.ad_template_totals(text),
  public.ad_template_scores(text),
  public.template_performance(text),
  public.ad_creative_context()
from public, anon, authenticated;

grant execute on function public.template_performance(text) to authenticated, service_role;
grant execute on function public.ad_creative_context() to authenticated, service_role;
