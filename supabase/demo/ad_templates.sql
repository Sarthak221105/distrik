-- Ten starter Click to WhatsApp ad templates for FMCG manufacturers.
--
-- Platform-wide, so the copy names no brand: the campaign adds the product,
-- city and images. Each prefilled message carries the opt-in line ("rates and
-- offers"); a buyer who keeps it is opted in to offers, one who deletes it is
-- not. Headlines stay under 40 characters so Meta does not cut them off.
--
-- They are created as drafts: add at least one image in System -> Ads ->
-- Templates, then make each one active.
--
-- Safe to run more than once: a template whose name already exists is skipped.
--   supabase db query --local -f supabase/demo/ad_templates.sql

do $$
declare
  t jsonb;
  n int := 0;
begin
  for t in select * from jsonb_array_elements($json$[
    {
      "name": "Kirana: earn more per shelf",
      "headline": "Earn more on every shelf",
      "body": "Kirana and general store owners: buy direct from the brand at distributor rates. Better margin than your wholesaler, weekly delivery, and no minimum on your first order. Tap to get today's rate list on WhatsApp.",
      "prefilled_text": "Hi, I run a shop. Please send me rates and offers.",
      "consent_phrase": "send me rates and offers",
      "quick_replies": ["Send the rate list", "Minimum order?", "Do you deliver to my area?"],
      "languages": ["en", "hi"],
      "default_targeting": {"radius_km": 15, "age_min": 21}
    },
    {
      "name": "Distributor wanted",
      "headline": "Become our distributor in your city",
      "body": "We are appointing distributors now. Exclusive territory, monthly schemes and a brand retailers already ask for. Message us to check whether your area is still open.",
      "prefilled_text": "Hi, I want to become a distributor. Please send me rates and offers.",
      "consent_phrase": "send me rates and offers",
      "quick_replies": ["Is my city open?", "How much investment?", "Margins and schemes"],
      "languages": ["en", "hi"],
      "default_targeting": {"radius_km": 40, "age_min": 25}
    },
    {
      "name": "Festive stock-up",
      "headline": "Stock up before the festive rush",
      "body": "Festival and wedding season demand is coming. Book your stock early at scheme rates and get it on your shelf before the crowd arrives.",
      "prefilled_text": "Hi, please send me festive scheme rates and offers.",
      "consent_phrase": "rates and offers",
      "quick_replies": ["Festive schemes", "Book stock now", "Delivery date?"],
      "languages": ["en", "hi"],
      "default_targeting": {"radius_km": 20, "age_min": 21}
    },
    {
      "name": "No minimum first order",
      "headline": "First order? No minimum quantity",
      "body": "Try us without the risk. Order as little as you like the first time, see how fast it sells, then reorder with one WhatsApp message.",
      "prefilled_text": "Hi, I want to try a small first order. Please send me rates and offers.",
      "consent_phrase": "send me rates and offers",
      "quick_replies": ["Send the rate list", "Smallest order?", "How do I reorder?"],
      "languages": ["en"],
      "default_targeting": {"radius_km": 15, "age_min": 21}
    },
    {
      "name": "Hinglish: dukaan ka margin",
      "headline": "Dukaan ka margin badhao",
      "body": "Kirana aur general store owners: company ka direct rate, wholesale se behtar margin aur har hafte delivery. Pehla order bina minimum. Rate list abhi WhatsApp par paayein.",
      "prefilled_text": "Namaste, mujhe rates and offers bhejiye.",
      "consent_phrase": "rates and offers",
      "quick_replies": ["Rate list bhejiye", "Minimum order kitna?", "Delivery kab tak?"],
      "languages": ["hi"],
      "default_targeting": {"radius_km": 15, "age_min": 21}
    },
    {
      "name": "Wholesaler price check",
      "headline": "Paying your wholesaler too much?",
      "body": "Compare what you pay today with our direct distributor rate. Send one message and get the rate list in minutes. No calls, no pressure.",
      "prefilled_text": "Hi, I want to compare prices. Please send me rates and offers.",
      "consent_phrase": "send me rates and offers",
      "quick_replies": ["Send the rate list", "Compare for my shop", "Payment terms?"],
      "languages": ["en", "hi"],
      "default_targeting": {"radius_km": 15, "age_min": 21}
    },
    {
      "name": "Weekly delivery to your shop",
      "headline": "Weekly delivery, right to your shop",
      "body": "Never run out of your fast movers. A fixed weekly delivery route: order on WhatsApp by evening and your stock comes on the next run.",
      "prefilled_text": "Hi, I want weekly delivery. Please send me rates and offers.",
      "consent_phrase": "send me rates and offers",
      "quick_replies": ["Which day for my area?", "Send the rate list", "How do I order?"],
      "languages": ["en", "hi"],
      "default_targeting": {"radius_km": 12, "age_min": 21}
    },
    {
      "name": "Easy terms for regular buyers",
      "headline": "Grow your shop with easy terms",
      "body": "Start with a small order today. Regular buyers can ask about easy payment terms and monthly schemes, all handled on WhatsApp.",
      "prefilled_text": "Hi, please tell me about payment terms and send me rates and offers.",
      "consent_phrase": "send me rates and offers",
      "quick_replies": ["Payment terms", "Monthly schemes", "Send the rate list"],
      "languages": ["en", "hi"],
      "default_targeting": {"radius_km": 15, "age_min": 23}
    },
    {
      "name": "Hotels, restaurants and caterers",
      "headline": "Bulk packs for hotels and caterers",
      "body": "Restaurants, hotels and caterers: bulk packs at direct prices, steady supply through the season, and one WhatsApp number for every order.",
      "prefilled_text": "Hi, I need bulk supply. Please send me rates and offers.",
      "consent_phrase": "send me rates and offers",
      "quick_replies": ["Bulk pack sizes", "Send the rate list", "Regular supply?"],
      "languages": ["en"],
      "default_targeting": {"radius_km": 20, "age_min": 25}
    },
    {
      "name": "New launch: first on the shelf",
      "headline": "New launch: be first on your shelf",
      "body": "Our new product is arriving in your area. The first stores get launch schemes and display support. Message us to book your launch stock.",
      "prefilled_text": "Hi, I want the new launch. Please send me rates and offers.",
      "consent_phrase": "send me rates and offers",
      "quick_replies": ["Launch scheme", "Book launch stock", "Display support?"],
      "languages": ["en", "hi"],
      "default_targeting": {"radius_km": 15, "age_min": 21}
    }
  ]$json$::jsonb)
  loop
    if exists (select 1 from public.ad_templates where name = t ->> 'name') then
      continue;
    end if;
    perform public.sysadmin_upsert_ad_template(null, t || '{"status": "draft"}'::jsonb);
    n := n + 1;
  end loop;
  raise notice 'Added % ad templates', n;
end
$$;
