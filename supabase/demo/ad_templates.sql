-- Starter Click to WhatsApp ad templates for FMCG manufacturers.
--
-- Platform-wide, so the copy names no brand of its own: placeholders bring in
-- the manufacturer's {brand}, {product}, {city}, {price}, {moq} and {offer}.
-- Text in [square brackets] is dropped when its value is missing, e.g. a
-- product with no list price. Headlines stay short enough to fit 40
-- characters once filled; drafts that don't fit are never suggested.
--
-- Each prefilled message carries the opt-in line ("rates and offers"); a buyer
-- who keeps it is opted in to offers, one who deletes it is not. It is the same
-- in every language and manufacturers cannot change it.
--
-- Images come from the manufacturer's product photos (image_slot
-- product_photo), so the templates can be active without uploads.
--
-- Safe to run more than once: a template whose name exists is updated in place
-- and keeps its status; new ones are created active.
--   supabase db query --local -f supabase/demo/ad_templates.sql

do $$
declare
  t jsonb;
  v_id uuid;
  v_status text;
  n_new int := 0;
  n_upd int := 0;
begin
  for t in select * from jsonb_array_elements($json$[
    {
      "name": "Kirana: earn more per shelf",
      "goal": "new_retailers",
      "audience": ["kirana", "general_trade"],
      "categories": [],
      "headline": "Earn more on every shelf",
      "body": "Kirana and general store owners in {city}: buy {product} direct from {brand} at distributor rates.[ Only {price}.] Better margin than your wholesaler and weekly delivery. Tap to get today's rate list on WhatsApp.",
      "prefilled_text": "Hi, I run a shop. Please send me rates and offers.",
      "consent_phrase": "send me rates and offers",
      "quick_replies": ["Send the rate list", "Minimum order?", "Do you deliver to my area?"],
      "languages": ["en", "hi"],
      "variants": {"hi": {
        "headline": "हर शेल्फ पर ज़्यादा कमाई",
        "body": "{city} के किराना और जनरल स्टोर मालिक: {product} सीधे {brand} से डिस्ट्रीब्यूटर रेट पर।[ सिर्फ {price}।] होलसेलर से बेहतर मार्जिन और हर हफ्ते डिलीवरी।",
        "prefilled_text": "नमस्ते, मेरी दुकान है। Please send me rates and offers."}},
      "default_targeting": {"radius_km": 15, "age_min": 21}
    },
    {
      "name": "Distributor wanted",
      "goal": "distributors",
      "audience": ["distributor", "wholesaler"],
      "categories": [],
      "headline": "Become our distributor in {city}",
      "body": "{brand} is appointing distributors for {product} now. Exclusive territory, monthly schemes and a brand retailers already ask for. Message us to check whether your area is still open.",
      "prefilled_text": "Hi, I want to become a distributor. Please send me rates and offers.",
      "consent_phrase": "send me rates and offers",
      "quick_replies": ["Is my city open?", "How much investment?", "Margins and schemes"],
      "languages": ["en", "hinglish"],
      "variants": {"hinglish": {
        "headline": "{city} mein hamare distributor baniye",
        "body": "{brand} ab {product} ke liye distributors appoint kar raha hai. Exclusive area, har mahine scheme aur ek brand jo retailers pehle se maangte hain. Apna area check karne ke liye message kijiye.",
        "prefilled_text": "Namaste, mujhe distributor banna hai. Please send me rates and offers."}},
      "default_targeting": {"radius_km": 40, "age_min": 25}
    },
    {
      "name": "Festive stock-up",
      "goal": "festive",
      "audience": ["kirana", "general_trade", "wholesaler"],
      "categories": [],
      "season_start": "09-01",
      "season_end": "11-15",
      "headline": "Stock up before the festive rush",
      "body": "Festival and wedding season demand is coming. Book {product} early at {brand}'s scheme rates[ ({offer})] and get it on your shelf before the crowd arrives.",
      "prefilled_text": "Hi, please send me festive scheme rates and offers.",
      "consent_phrase": "rates and offers",
      "quick_replies": ["Festive schemes", "Book stock now", "Delivery date?"],
      "languages": ["en", "hi"],
      "variants": {"hi": {
        "headline": "त्योहार से पहले स्टॉक भर लें",
        "body": "त्योहार और शादी के सीज़न की मांग आने वाली है। {product} अभी {brand} के स्कीम रेट पर बुक करें[ ({offer})] और भीड़ से पहले शेल्फ भर लें।",
        "prefilled_text": "नमस्ते, please send me festive scheme rates and offers."}},
      "default_targeting": {"radius_km": 20, "age_min": 21}
    },
    {
      "name": "Wedding season bulk",
      "goal": "festive",
      "audience": ["kirana", "horeca", "wholesaler"],
      "categories": [],
      "season_start": "11-15",
      "season_end": "02-28",
      "headline": "Wedding season orders are here",
      "body": "Caterers and shops in {city} are buying for the wedding season. Keep {product} in stock with {brand}'s direct supply.[ {offer}.] Message us for this week's rates.",
      "prefilled_text": "Hi, I need stock for the wedding season. Please send me rates and offers.",
      "consent_phrase": "send me rates and offers",
      "quick_replies": ["Send the rate list", "Bulk pack sizes", "Delivery date?"],
      "languages": ["en"],
      "variants": {},
      "default_targeting": {"radius_km": 20, "age_min": 23}
    },
    {
      "name": "No minimum first order",
      "goal": "first_order",
      "audience": ["kirana", "general_trade"],
      "categories": [],
      "headline": "First order? No minimum quantity",
      "body": "Try {product} from {brand} without the risk. Order as little as you like the first time, see how fast it sells, then reorder with one WhatsApp message.",
      "prefilled_text": "Hi, I want to try a small first order. Please send me rates and offers.",
      "consent_phrase": "send me rates and offers",
      "quick_replies": ["Send the rate list", "Smallest order?", "How do I reorder?"],
      "languages": ["en"],
      "variants": {},
      "default_targeting": {"radius_km": 15, "age_min": 21}
    },
    {
      "name": "Hinglish: dukaan ka margin",
      "goal": "new_retailers",
      "audience": ["kirana", "general_trade"],
      "categories": [],
      "headline": "Dukaan ka margin badhao",
      "body": "{city} ke kirana aur general store owners: {product} seedha {brand} se company rate par.[ Sirf {price}.] Wholesale se behtar margin aur har hafte delivery. Rate list abhi WhatsApp par paayein.",
      "prefilled_text": "Namaste, mujhe rates and offers bhejiye.",
      "consent_phrase": "rates and offers",
      "quick_replies": ["Rate list bhejiye", "Minimum order kitna?", "Delivery kab tak?"],
      "languages": ["hinglish"],
      "variants": {},
      "default_targeting": {"radius_km": 15, "age_min": 21}
    },
    {
      "name": "Wholesaler price check",
      "goal": "new_retailers",
      "audience": ["kirana", "general_trade"],
      "categories": [],
      "headline": "Paying your wholesaler too much?",
      "body": "Compare what you pay today for {product} with {brand}'s direct distributor rate[ of {price}]. Send one message and get the rate list in minutes. No calls, no pressure.",
      "prefilled_text": "Hi, I want to compare prices. Please send me rates and offers.",
      "consent_phrase": "send me rates and offers",
      "quick_replies": ["Send the rate list", "Compare for my shop", "Payment terms?"],
      "languages": ["en", "hi"],
      "variants": {"hi": {
        "headline": "होलसेलर को ज़्यादा दे रहे हैं?",
        "body": "{product} के लिए आज जो देते हैं, उसकी तुलना {brand} के सीधे डिस्ट्रीब्यूटर रेट[ {price}] से करें। एक मैसेज भेजें और मिनटों में रेट लिस्ट पाएं। न कॉल, न दबाव।",
        "prefilled_text": "नमस्ते, मुझे दाम मिलाने हैं। Please send me rates and offers."}},
      "default_targeting": {"radius_km": 15, "age_min": 21}
    },
    {
      "name": "Weekly delivery to your shop",
      "goal": "reorder",
      "audience": ["kirana", "general_trade"],
      "categories": [],
      "headline": "Weekly delivery, right to your shop",
      "body": "Never run out of {product}. {brand} runs a fixed weekly delivery route in {city}: order on WhatsApp by evening and your stock comes on the next run.[ Minimum order {moq}.]",
      "prefilled_text": "Hi, I want weekly delivery. Please send me rates and offers.",
      "consent_phrase": "send me rates and offers",
      "quick_replies": ["Which day for my area?", "Send the rate list", "How do I order?"],
      "languages": ["en"],
      "variants": {},
      "default_targeting": {"radius_km": 12, "age_min": 21}
    },
    {
      "name": "Easy terms for regular buyers",
      "goal": "reorder",
      "audience": ["kirana", "general_trade", "wholesaler"],
      "categories": [],
      "headline": "Grow your shop with easy terms",
      "body": "Start with a small order of {product} today. Regular {brand} buyers can ask about easy payment terms and monthly schemes, all handled on WhatsApp.",
      "prefilled_text": "Hi, please tell me about payment terms and send me rates and offers.",
      "consent_phrase": "send me rates and offers",
      "quick_replies": ["Payment terms", "Monthly schemes", "Send the rate list"],
      "languages": ["en"],
      "variants": {},
      "default_targeting": {"radius_km": 15, "age_min": 23}
    },
    {
      "name": "Hotels, restaurants and caterers",
      "goal": "horeca_bulk",
      "audience": ["horeca"],
      "categories": [],
      "headline": "Bulk packs for hotels and caterers",
      "body": "Restaurants, hotels and caterers in {city}: {product} in bulk at {brand}'s direct prices[ from {price}], steady supply through the season, and one WhatsApp number for every order.",
      "prefilled_text": "Hi, I need bulk supply. Please send me rates and offers.",
      "consent_phrase": "send me rates and offers",
      "quick_replies": ["Bulk pack sizes", "Send the rate list", "Regular supply?"],
      "languages": ["en"],
      "variants": {},
      "default_targeting": {"radius_km": 20, "age_min": 25}
    },
    {
      "name": "New launch: first on the shelf",
      "goal": "launch",
      "audience": ["kirana", "general_trade", "distributor"],
      "categories": [],
      "headline": "New launch: be first on your shelf",
      "body": "{brand}'s new {product} is arriving in {city}. The first stores get launch schemes[ ({offer})] and display support. Message us to book your launch stock.",
      "prefilled_text": "Hi, I want the new launch. Please send me rates and offers.",
      "consent_phrase": "send me rates and offers",
      "quick_replies": ["Launch scheme", "Book launch stock", "Display support?"],
      "languages": ["en", "hinglish"],
      "variants": {"hinglish": {
        "headline": "Naya launch: sabse pehle aapki shelf par",
        "body": "{brand} ka naya {product} {city} mein aa raha hai. Pehle stores ko launch scheme[ ({offer})] aur display support milega. Launch stock book karne ke liye message kijiye.",
        "prefilled_text": "Namaste, mujhe naya launch chahiye. Please send me rates and offers."}},
      "default_targeting": {"radius_km": 15, "age_min": 21}
    }
  ]$json$::jsonb)
  loop
    select id, status into v_id, v_status from public.ad_templates where name = t ->> 'name';
    perform public.sysadmin_upsert_ad_template(v_id, t || jsonb_build_object(
      'status', coalesce(v_status, 'active'), 'image_slot', 'product_photo'));
    if v_id is null then n_new := n_new + 1; else n_upd := n_upd + 1; end if;
  end loop;
  raise notice 'Ad templates: % added, % updated', n_new, n_upd;
end
$$;
