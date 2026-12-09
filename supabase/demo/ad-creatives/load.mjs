// Loads the six visual starter templates (fixed images) into a Supabase project.
// Idempotent by template name: re-running updates copy and replaces images.
//
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node supabase/demo/ad-creatives/load.mjs
//
// Production needs explicit approval. Never put the service role key in a file in the repo.
import { createClient } from "../../../web/node_modules/@supabase/supabase-js/dist/index.mjs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
const db = createClient(url, key, { auth: { persistSession: false } });

const PHRASE = "send me rates and offers";
const EDITABLE = { headline: { max_length: 40 }, body: { max_length: 300 }, offer: { max_length: 40 } };

const TEMPLATES = [
  {
    file: "distributors-wanted.png",
    name: "Visual: Distributors wanted",
    goal: "distributors",
    audience: ["distributor", "wholesaler"],
    headline: "Distributors wanted in {city}",
    body: "{brand} is appointing distributors for {product}. Exclusive territory, monthly schemes and steady demand from retailers. Message us to check if your area is open.",
    prefilled_text: "Hi, I want to become a distributor. Please send me rates and offers.",
    quick_replies: ["Is my area open?", "Margins and schemes", "Investment needed"],
    languages: ["en", "hinglish"],
    variants: {
      hinglish: {
        headline: "{city} mein distributor chahiye",
        body: "{brand} {product} ke liye distributors appoint kar raha hai. Exclusive area aur har mahine scheme. Apna area check karne ke liye message kijiye.",
        prefilled_text: "Namaste, mujhe distributor banna hai. Please send me rates and offers.",
      },
    },
  },
  {
    file: "festive-stock-up.png",
    name: "Visual: Festive stock-up",
    goal: "festive",
    audience: ["kirana", "general_trade"],
    season_start: "09-01",
    season_end: "11-15",
    headline: "Stock up before the festive rush",
    body: "Festive demand is coming. Order {product} from {brand} early and get it delivered on time in {city}.[ {offer}]",
    prefilled_text: "Hi, I want festive stock. Please send me rates and offers.",
    quick_replies: ["Festive rates", "Delivery date", "Minimum order"],
    languages: ["en"],
    variants: {},
  },
  {
    file: "kirana-margin.png",
    name: "Visual: More margin on every shelf",
    goal: "new_retailers",
    audience: ["kirana", "general_trade"],
    headline: "More margin on {product}",
    body: "Shop owners in {city}: buy {product} directly from {brand} and earn more on every shelf. No middleman, regular schemes.",
    prefilled_text: "Hi, I run a shop. Please send me rates and offers.",
    quick_replies: ["Shop rates", "Schemes", "Delivery"],
    languages: ["en", "hinglish"],
    variants: {
      hinglish: {
        headline: "{product} par zyada margin",
        body: "{city} ke dukaandaron ke liye: {product} seedha {brand} se lijiye aur har shelf par zyada kamaiye.",
        prefilled_text: "Namaste, meri dukaan hai. Please send me rates and offers.",
      },
    },
  },
  {
    file: "no-minimum-first-order.png",
    name: "Visual: No minimum first order",
    goal: "first_order",
    audience: ["kirana", "general_trade", "horeca"],
    headline: "Try {product} with no minimum",
    body: "Not sure yet? Place a small first order of {product} from {brand}, as little as you want, and see how it sells in your shop.",
    prefilled_text: "Hi, I want to try a small first order. Please send me rates and offers.",
    quick_replies: ["Smallest order", "Rates", "Delivery"],
    languages: ["en"],
    variants: {},
  },
  {
    file: "hindi-thok-rate.png",
    name: "Visual: थोक रेट (Hindi)",
    goal: "new_retailers",
    audience: ["kirana", "general_trade"],
    headline: "थोक रेट, सीधे कंपनी से",
    body: "{city} के दुकानदारों के लिए {brand} की ओर से {product} पर थोक रेट और ख़ास ऑफ़र। बेहतर मार्जिन, समय पर डिलीवरी।",
    prefilled_text: "नमस्ते, मेरी दुकान है। Please send me rates and offers.",
    quick_replies: ["थोक रेट", "ऑफ़र", "डिलीवरी"],
    languages: ["hi", "en"],
    variants: {
      en: {
        headline: "Wholesale rates on {product}",
        body: "For shop owners in {city}: wholesale rates and special offers on {product}, direct from {brand}. Better margins, on-time delivery.",
        prefilled_text: "Hi, I run a shop. Please send me rates and offers.",
      },
    },
  },
  {
    file: "weekly-delivery.png",
    name: "Visual: Weekly delivery",
    goal: "reorder",
    audience: ["kirana", "general_trade", "horeca"],
    headline: "{product} delivered weekly",
    body: "Never run out of {product}. {brand} delivers to shops in {city} on a fixed day every week. Pick your day on WhatsApp.",
    prefilled_text: "Hi, I want weekly delivery. Please send me rates and offers.",
    quick_replies: ["Delivery days", "Rates", "Minimum order"],
    languages: ["en"],
    variants: {},
  },
];

const { data: existing, error: listErr } = await db.from("ad_templates").select("id, name, image_paths");
if (listErr) throw listErr;

for (const t of TEMPLATES) {
  const { file, ...copy } = t;
  const base = { ...copy, consent_phrase: PHRASE, editable_fields: { ...EDITABLE }, image_slot: "fixed" };
  const prev = existing.find((e) => e.name === t.name);

  // 1. Create or update as a draft so we have an id for the image path.
  const { data: id, error: e1 } = await db.rpc("sysadmin_upsert_ad_template", {
    p_id: prev?.id ?? null,
    p_template: { ...base, status: "draft", image_paths: prev?.image_paths ?? [] },
  });
  if (e1) throw new Error(`${t.name}: ${e1.message}`);

  // 2. Upload the image (replacing any earlier one).
  const objectPath = `templates/${id}/${file}`;
  const { error: e2 } = await db.storage.from("ad-creatives")
    .upload(objectPath, await readFile(path.join(dir, file)), { contentType: "image/png", upsert: true });
  if (e2) throw new Error(`${t.name} upload: ${e2.message}`);

  // 3. Attach it and make the template active.
  const { error: e3 } = await db.rpc("sysadmin_upsert_ad_template", {
    p_id: id,
    p_template: { ...base, status: "active", image_paths: [objectPath] },
  });
  if (e3) throw new Error(`${t.name} activate: ${e3.message}`);
  console.log(`${prev ? "updated" : "created"} ${t.name}`);
}
