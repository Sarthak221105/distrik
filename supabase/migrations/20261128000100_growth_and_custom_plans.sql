-- Pricing as published on the landing page (and the Distrik brand site).
--
-- One self-serve plan, Growth: Rs 9,999 a month, or Rs 7,999 a month billed
-- yearly (Rs 95,988, 20% off twelve months). Manufacturers across many cities
-- or categories take a Custom plan priced with the team, so Custom is not a
-- row here.
--
-- Basic and Scale are no longer offered. Their rows stay, because applications
-- and subscriptions point at them and keep the price they signed up at, but
-- they become inactive: the signup page stops listing them and new
-- applications cannot choose them. Pending applications on them can still be
-- activated (activation looks the plan up by code, active or not).

update public.plans
set tagline = null,
    monthly_price_paise = 999900,
    yearly_price_paise = 9598800,
    features = array[
      'One city, one category',
      'Verified, scored dealer graph',
      'AI WhatsApp agents',
      'Hindi, Hinglish and English',
      'GST-correct quotes',
      'Price-floor guardrails',
      'Approval queue and dashboard',
      'Weekly reports, founder support'
    ],
    -- The published plan lists no seat, campaign or prospect limits.
    limits = '{}'::jsonb,
    is_featured = true,
    sort_order = 1,
    active = true
where code = 'growth';

update public.plans
set active = false,
    is_featured = false
where code in ('basic', 'scale');

-- A workspace can always read the plan it subscribes to, even one no longer
-- offered, so its billing settings keep showing that plan's name and details.
drop policy member_read on public.plans;
create policy member_read on public.plans for select to authenticated
  using (
    active
    or public.is_system_admin()
    or exists (
      select 1 from public.subscriptions s
      where s.plan_code = plans.code and s.manufacturer_id = public.auth_mid()
    )
  );
