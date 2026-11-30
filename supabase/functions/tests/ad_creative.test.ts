import { assert, assertEquals, assertFalse } from "jsr:@std/assert@1";
import {
  type AdTemplate,
  type CatalogueProduct,
  checkDraft,
  type CreativeContext,
  inSeason,
  maxDiscountPct,
  rankTemplates,
} from "../_shared/ads/creative.ts";
import { factsFor, fillCopy, renderText, requiredPlaceholders, rupees, unknownPlaceholders } from "../_shared/ads/fill.ts";

const OIL: CatalogueProduct = {
  id: "p-oil", name: "Shakti Mustard Oil 1L", category: "Edible oil", unit: "jar", mrp_paise: 21000,
  distributor_price_paise: 18000, moq: 12, image_paths: ["m1/oil.jpg"], min_price_paise: 16200, max_discount_pct: null,
};
const MASALA: CatalogueProduct = {
  id: "p-masala", name: "Shakti Garam Masala 100g", category: "Spices", unit: "pack", mrp_paise: 6000,
  distributor_price_paise: 4500, moq: 1, image_paths: [], min_price_paise: 4500, max_discount_pct: null,
};

function template(over: Partial<AdTemplate>): AdTemplate {
  return {
    id: "t", name: "T", goal: "new_retailers", audience: ["kirana"], categories: [], season_start: null, season_end: null,
    headline: "{product} rates", body: "Order from {brand}.[ Only {price}.][ Minimum {moq}.]",
    prefilled_text: "Hi, please send me rates and offers.", consent_phrase: "send me rates and offers",
    languages: ["en"], variants: {}, editable_fields: { headline: { max_length: 40 }, body: { max_length: 200 }, offer: { max_length: 40 }, image: {} },
    image_slot: "product_photo", image_paths: [], quick_replies: [], default_targeting: null, ...over,
  };
}

const CTX = (templates: AdTemplate[], today = "2026-12-01"): CreativeContext => ({
  today,
  manufacturer: { name: "Shakti Foods", city: "Bhopal", state: "Madhya Pradesh", buyer_types: ["retailer", "distributor"] },
  cities: ["Bhopal"],
  products: [OIL, MASALA],
  templates,
});

// ---------------------------------------------------------------------------
// Filling
// ---------------------------------------------------------------------------
Deno.test("fill: required, optional and unknown placeholders", () => {
  assertEquals(unknownPlaceholders("{product} and {produt}"), ["produt"]);
  assertEquals(requiredPlaceholders("{product}[ only {price}]"), ["product"]);
  const f = factsFor(OIL, "Shakti Foods", "Bhopal");
  assertEquals(f.price, "₹180 per jar");
  assertEquals(f.moq, "12 jars");
  assertEquals(renderText("Buy {product}.[ Only {price}.]", f).text, "Buy Shakti Mustard Oil 1L. Only ₹180 per jar.");
  // MOQ of 1 has no value, so the optional sentence goes.
  assertEquals(renderText("Buy {product}.[ Minimum {moq}.]", factsFor(MASALA, "S", "B")).text, "Buy Shakti Garam Masala 100g.");
  // A required value that is missing is reported, not invented.
  assertEquals(renderText("Get {offer} today", f).missing, ["offer"]);
  assertEquals(renderText("{brand}'s rate", { brand: "Shakti Foods" }).text, "Shakti Foods' rate");
  assertEquals(renderText("{brand}'s rate", { brand: "Kaveri" }).text, "Kaveri's rate");
});

Deno.test("fill: language variants and Indian rupee format", () => {
  const t = template({ languages: ["en", "hi"], variants: { hi: { headline: "{product} ka rate", body: "{brand} se seedha.", prefilled_text: "Namaste, mujhe rates and offers bhejiye." } } });
  const hi = fillCopy(t, "hi", factsFor(OIL, "Shakti Foods", "Bhopal"));
  assertEquals(hi.headline, "Shakti Mustard Oil 1L ka rate");
  assertEquals(rupees(1250000), "₹12,500");
  assertEquals(rupees(1_25_00_000_00), "₹1,25,00,000");
  assertEquals(rupees(1250), "₹12.50");
});

Deno.test("web copy of fill.ts is identical", async () => {
  const a = await Deno.readTextFile(new URL("../_shared/ads/fill.ts", import.meta.url));
  const b = await Deno.readTextFile(new URL("../../../web/src/lib/ad-fill.ts", import.meta.url));
  assertEquals(b, a, "web/src/lib/ad-fill.ts must be a copy of supabase/functions/_shared/ads/fill.ts");
});

// ---------------------------------------------------------------------------
// Ranking (no AI)
// ---------------------------------------------------------------------------
Deno.test("rank: goal, category and season decide the shortlist", () => {
  const ts = [
    template({ id: "a", name: "Kirana oil", goal: "new_retailers", categories: ["edible oil"] }),
    template({ id: "b", name: "Distributor wanted", goal: "distributors", headline: "Become our distributor in {city}" }),
    template({ id: "c", name: "Diwali", goal: "festive", season_start: "10-01", season_end: "11-15" }),
    template({ id: "d", name: "Needs offer", headline: "{offer} on {product}" }),
    template({ id: "e", name: "Winter", goal: "festive", season_start: "11-15", season_end: "01-31" }),
  ];
  const r = rankTemplates(CTX(ts), { goal: "new_retailers" });
  assertEquals(r[0].template.id, "a");
  assert(r[0].reason.includes("Edible oil"));
  assertEquals(r[0].draft.product_id, "p-oil");
  assertEquals(r[0].draft.image_path, "m1/oil.jpg");
  // Out of season (Diwali in December) and a required offer nobody gave are skipped.
  const ids = rankTemplates(CTX(ts), {}, 10).map((s) => s.template.id);
  assertFalse(ids.includes("c"));
  assertFalse(ids.includes("d"));
  assert(ids.includes("e"), "a season that wraps the new year is in season in December");
  assertEquals(rankTemplates(CTX(ts), { goal: "distributors" })[0].template.id, "b");
  assertEquals(rankTemplates(CTX(ts), { goal: "distributors" })[0].draft.headline, "Become our distributor in Bhopal");
});

Deno.test("rank: a draft that would fail the checks is never suggested", () => {
  // "Shakti Mustard Oil 1L at distributor rates" is 42 characters.
  const long = template({ id: "long", headline: "{product} at distributor rates", categories: ["edible oil"] });
  assertEquals(rankTemplates({ ...CTX([long]), products: [OIL] }, {}), []);
});

Deno.test("rank: weak past results lower a template", () => {
  const ts = [template({ id: "a", name: "A" }), template({ id: "b", name: "B" })];
  const r = rankTemplates({ ...CTX(ts), performance: { a: { score: 0.1, label: null } } }, {});
  assertEquals(r[0].template.id, "b");
});

Deno.test("rank: past results lift a template", () => {
  const ts = [template({ id: "a", name: "A" }), template({ id: "b", name: "B" })];
  const r = rankTemplates(CTX(ts), { performance: { b: { score: 1, label: "Worked well for 4 spice brands" } } });
  assertEquals(r[0].template.id, "b");
  assert(r[0].reason.includes("Worked well for 4 spice brands"));
});

Deno.test("season windows", () => {
  assert(inSeason("10-01", "11-15", "2026-10-20"));
  assertFalse(inSeason("10-01", "11-15", "2026-12-01"));
  assert(inSeason("12-15", "01-15", "2027-01-03"));
  assert(inSeason(null, null, "2026-06-01"));
});

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------
function suggested(t: AdTemplate) {
  return rankTemplates(CTX([t]), {})[0].draft;
}

Deno.test("check: a suggested draft passes", () => {
  const t = template({});
  const r = checkDraft(suggested(t), CTX([t]));
  assertEquals(r.errors, []);
});

Deno.test("check: the WhatsApp message and consent line are locked", () => {
  const t = template({});
  const d = { ...suggested(t), prefilled_text: "Hi, please send me rates." };
  const r = checkDraft(d, CTX([t]));
  assertFalse(r.ok);
  assertEquals(r.errors[0].field, "prefilled_text");
});

Deno.test("check: lengths, non-editable fields and leftovers", () => {
  const t = template({ editable_fields: { body: { max_length: 80 } } });
  const d = suggested(t);
  const r = checkDraft({ ...d, headline: "A different headline", body: "x".repeat(90) + " {price}" }, CTX([t]));
  const fields = r.errors.map((e) => e.field + ":" + e.message);
  assert(fields.some((f) => f.startsWith("headline:") && f.includes("can't be changed")));
  assert(fields.some((f) => f.startsWith("body:") && f.includes("80 characters")));
  assert(fields.some((f) => f.startsWith("body:") && f.includes("{ }")));
});

Deno.test("check: prices below the price rules are refused", () => {
  const t = template({});
  const d = suggested(t);
  assert(checkDraft({ ...d, body: "Only ₹170 per jar, minimum 12 jars." }, CTX([t])).ok, "₹170 is above the ₹162 floor");
  const low = checkDraft({ ...d, body: "Only ₹150 per jar!" }, CTX([t]));
  assertFalse(low.ok);
  assert(low.errors[0].message.includes("below the lowest price"));
  // 10% off ₹180 is allowed (floor ₹162); 15% is not.
  assertEquals(maxDiscountPct(OIL), 10);
  assert(checkDraft({ ...d, offer: "10% off on your first order" }, CTX([t])).ok);
  assertFalse(checkDraft({ ...d, offer: "Flat 15% off" }, CTX([t])).ok);
  // "100% pure" is not a discount.
  assert(checkDraft({ ...d, body: "100% pure mustard oil." }, CTX([t])).ok);
});

Deno.test("check: an invented price (AI or user) is caught", () => {
  const t = template({});
  const d = suggested(t);
  const r = checkDraft({ ...d, headline: "Mustard oil at Rs 99 only" }, CTX([t]));
  assertFalse(r.ok);
  assertEquals(r.errors[0].field, "headline");
});

Deno.test("check: banned claims", () => {
  const t = template({});
  const d = suggested(t);
  const bad = [
    "Guaranteed profit every month",
    "Earn ₹5000 per day from your shop",
    "Cheapest in India",
    "Boosts immunity and cures colds",
    "Are you in debt? Start a shop",
    "Risk-free business",
  ];
  for (const body of bad) assertFalse(checkDraft({ ...d, body }, CTX([t])).ok, body);
  assert(checkDraft({ ...d, body: "Better margin than your wholesaler." }, CTX([t])).ok);
});

Deno.test("check: images come from the catalogue, the template or the company's uploads", () => {
  const t = template({});
  const d = suggested(t);
  assertFalse(checkDraft({ ...d, image_path: "other/x.jpg" }, CTX([t])).ok);
  assert(checkDraft({ ...d, image_path: "ads/m1/up.png" }, CTX([t]), { uploadPrefix: "ads/m1/" }).ok);
  const noPhoto = template({ id: "n" });
  const masala = rankTemplates({ ...CTX([noPhoto]), products: [MASALA] }, {})[0].draft;
  assertEquals(checkDraft(masala, { ...CTX([noPhoto]), products: [MASALA] }).errors[0].field, "image");
});
