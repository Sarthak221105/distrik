import { assert, assertEquals, assertFalse } from "jsr:@std/assert@1";
import type { AdTemplate, CatalogueProduct, CreativeContext } from "../_shared/ads/creative.ts";
import { type AiPick, aiShortlist, buildPrompt, type PickModel } from "../_shared/ads/creative_ai.ts";
import { rankTemplates } from "../_shared/ads/creative.ts";

const OIL: CatalogueProduct = {
  id: "p-oil", name: "Shakti Mustard Oil 1L", category: "Edible oil", unit: "jar", mrp_paise: 21000,
  distributor_price_paise: 18000, moq: 12, image_paths: ["m1/oil.jpg"], min_price_paise: 16200, max_discount_pct: null,
};

function template(id: string, over: Partial<AdTemplate> = {}): AdTemplate {
  return {
    id, name: `T ${id}`, goal: "new_retailers", audience: ["kirana"], categories: [], season_start: null, season_end: null,
    headline: "{product} rates", body: "Order from {brand}.[ Only {price}.]",
    prefilled_text: "Hi, please send me rates and offers.", consent_phrase: "send me rates and offers",
    languages: ["en"], variants: {}, editable_fields: { headline: { max_length: 40 }, body: { max_length: 200 }, image: {} },
    image_slot: "product_photo", image_paths: [], quick_replies: [], default_targeting: null, ...over,
  };
}

const CTX: CreativeContext = {
  today: "2026-12-01",
  manufacturer: { name: "Shakti Foods", city: "Bhopal", state: "MP", buyer_types: ["retailer"] },
  cities: ["Bhopal"],
  products: [OIL],
  templates: ["a", "b", "c", "d", "e"].map((id) => template(id)),
};

function fake(...rounds: AiPick[][]): PickModel & { calls: { system: string; user: string }[] } {
  const calls: { system: string; user: string }[] = [];
  const fn = (p: { system: string; user: string }) => {
    calls.push(p);
    const picks = rounds[calls.length - 1];
    if (!picks) return Promise.reject(new Error("no more"));
    return Promise.resolve({ picks });
  };
  return Object.assign(fn, { calls });
}

const pick = (template_id: string, over: Partial<AiPick> = {}): AiPick => ({
  template_id, product_id: "p-oil", language: "en", reason: `Fits ${template_id}`, headline: null, body: null, ...over,
});

Deno.test("ai: without a model the rules shortlist is returned", async () => {
  const r = await aiShortlist(CTX, {}, null);
  assertEquals(r.method, "rules");
  assertEquals(r.suggestions.map((s) => s.template.id), rankTemplates(CTX, {}, 3).map((s) => s.template.id));
});

Deno.test("ai: valid picks are used, with the model's reasons and light rewrites", async () => {
  const m = fake([pick("c", { headline: "Mustard oil for your shop", body: "Buy Shakti Mustard Oil 1L direct from Shakti Foods at ₹180 per jar." }), pick("a"), pick("e")]);
  const r = await aiShortlist(CTX, { goal: "new_retailers" }, m);
  assertEquals(r.method, "claude");
  assertEquals(r.suggestions.map((s) => s.template.id), ["c", "a", "e"]);
  assertEquals(r.suggestions[0].draft.headline, "Mustard oil for your shop");
  assertEquals(r.suggestions[0].reason, "Fits c");
  // The WhatsApp message is always the template's, with the opt-in line.
  assertEquals(r.suggestions[0].draft.prefilled_text, "Hi, please send me rates and offers.");
});

Deno.test("ai: an invented price is rejected, even above the price floor", async () => {
  const m = fake([
    pick("a", { body: "Shakti Mustard Oil 1L at just ₹170 per jar!" }), // above the ₹162 floor, but not a catalogue price
    pick("b", { body: "Only ₹99 a jar." }),
    pick("c"),
  ], [pick("d"), pick("e")]);
  const r = await aiShortlist(CTX, {}, m);
  const rej = Object.fromEntries(r.rejected.map((x) => [x.template_id, x.reasons.join("; ")]));
  assert(rej.a.includes("invented price"), rej.a);
  assert(rej.b.includes("invented price"), rej.b);
  assertEquals(r.suggestions.map((s) => s.template.id), ["c", "d", "e"]);
  assertEquals(m.calls.length, 2, "one retry with feedback");
  assert(m.calls[1].user.includes("invented price"), "the retry tells the model what was wrong");
});

Deno.test("ai: invented discounts, claims, unknown templates and long headlines are dropped", async () => {
  const m = fake([
    pick("a", { body: "Flat 10% off for new shops." }),
    pick("b", { body: "The cheapest mustard oil in India." }),
    pick("zzz"),
    pick("c", { headline: "Shakti Mustard Oil 1L straight from the factory" }),
  ]);
  const r = await aiShortlist(CTX, {}, m);
  const ids = r.rejected.map((x) => x.template_id);
  assertEquals(ids, ["a", "b", "zzz", "c"]);
  assertEquals(r.method, "rules", "nothing passed, so the rules shortlist stands");
  assertEquals(r.suggestions.length, 3);
});

Deno.test("ai: rules fill the gap when the model returns too few", async () => {
  const m = fake([pick("e")]);
  const r = await aiShortlist(CTX, {}, m);
  assertEquals(r.method, "claude+rules");
  assertEquals(r.suggestions[0].template.id, "e");
  assertEquals(r.suggestions.length, 3);
  assertEquals(new Set(r.suggestions.map((s) => s.template.id)).size, 3, "no duplicates");
});

Deno.test("ai: a model error falls back to the rules", async () => {
  const failing: PickModel = () => Promise.reject(new Error("rate limited"));
  const r = await aiShortlist(CTX, {}, failing);
  assertEquals(r.method, "rules");
  assertEquals(r.suggestions.length, 3);
});

Deno.test("ai: non-editable copy is never rewritten", async () => {
  const locked = { ...CTX, templates: [template("a", { editable_fields: {} }), template("b"), template("c")] };
  const m = fake([pick("a", { headline: "Something new" }), pick("b"), pick("c")]);
  const r = await aiShortlist(locked, {}, m);
  assertEquals(r.suggestions[0].draft.headline, "Shakti Mustard Oil 1L rates");
});

Deno.test("ai: the prompt holds catalogue facts only", () => {
  const p = buildPrompt(CTX, { goal: "new_retailers", requirement: "kirana in Bhopal" }, rankTemplates(CTX, {}, 12));
  const u = JSON.parse(p.user);
  assertEquals(Object.keys(u).sort(), ["candidates", "company", "goal", "language", "products", "request", "today"]);
  assertFalse(p.user.includes("min_price"), "the price floor is not shown to the model");
  assertFalse(p.user.includes("prefilled"), "the WhatsApp message is not offered for rewriting");
  assertEquals(u.products[0].list_price_rupees, 180);
});
