import { assert, assertEquals, assertRejects, assertStringIncludes } from "jsr:@std/assert@1";
import { linkDataFor, MetaMarketingApi } from "../_shared/ads/meta.ts";
import type { AdCampaignSpec } from "../_shared/ads/provider.ts";
import { type Loaded, metaItem, type PublicProduct } from "../_shared/catalogue/items.ts";
import { buildCataloguePdf, groupByCategory } from "../_shared/catalogue/pdf.ts";
import { MetaCatalogue, SandboxCatalogue, syncCatalogue } from "../_shared/catalogue/provider.ts";
import { productsPayload } from "../_shared/channel/providers.ts";
import { buildMetaInboundPayload, parseMetaInbound } from "../_shared/channel/meta_format.ts";
import type { TurnContext } from "../_shared/agent/context.ts";
import { fallbackInbound } from "../_shared/agent/fallback_agent.ts";
import type { ToolExecutor } from "../_shared/agent/tools.ts";

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const product = (n: number, o: Partial<PublicProduct> = {}): PublicProduct => ({
  id: ID(n), name: `Mustard Oil ${n} L`, category: "Edible oils", description: null, unit: "carton of 12", pack_size: "1 L", brand: "Shakti",
  mrp_paise: 228000, moq: 10, in_stock: true, photo: `p${n}.jpg`, ...o,
});
const AT = { app: "https://distrik.test", storage: "https://files.test" };
const loaded = (o: Partial<Loaded["settings"]> = {}, more: Partial<Loaded> = {}): Loaded => ({
  settings: {
    manufacturer_id: ID(99), slug: "shakti", approved_at: "2026-12-24", pdf_hash: null, pdf_path: null, wanted: true, state: "waiting", sandbox: false,
    meta_catalogue_id: null, seller_sent_at: null,
    seller: { entity_name: "Shakti Agro", entity_type: "PRIVATE_COMPANY", grievance: { name: "A", email: "g@x.in", mobile: "+919800000001" }, care: { email: "c@x.in", mobile: "+919800000002" } },
    ...o,
  },
  maker: { name: "Shakti", city: "Bhopal", whatsapp: "+91 98000 00000", phone_number_id: "PNID" },
  assets: { business_id: "BIZ", waba_id: "WABA", token_ref: null },
  products: [product(1), product(2)], pushed: {}, photos: [], ...more,
});

type Call = { method: string; path: string; query: URLSearchParams; body: Record<string, unknown>; token: string };
function graph(routes: Record<string, (c: Call) => unknown>) {
  const calls: Call[] = [];
  const f = ((url: URL, init: RequestInit) => {
    const c: Call = {
      method: init.method!, path: url.pathname.replace("/v27.0/", ""), query: url.searchParams, body: init.body ? JSON.parse(String(init.body)) : {},
      token: new Headers(init.headers).get("Authorization")!.replace("Bearer ", ""),
    };
    calls.push(c);
    const r = routes[`${c.method} ${c.path}`]?.(c) ?? { success: true };
    return Promise.resolve(new Response(JSON.stringify(r), { status: (r as { error?: unknown }).error ? 400 : 200 }));
  }) as unknown as typeof fetch;
  return { calls, api: new MetaCatalogue("biz-token", "wa-token", f) };
}

Deno.test("catalogue item: MRP, its own page and photo, in Meta's words", () => {
  const item = metaItem(product(1, { in_stock: false }), { ...AT, slug: "shakti", maker: "Shakti Agro" });
  assertEquals(item, {
    id: ID(1), title: "Mustard Oil 1 L (carton of 12)", description: "Pack size: 1 L. Sold per carton of 12. Minimum order 10. MRP ₹2,280.",
    link: `https://distrik.test/c/shakti/${ID(1)}`, image: [{ url: "https://files.test/storage/v1/object/public/catalogue-public/p1.jpg" }],
    price: "2280.00 INR", availability: "out of stock", condition: "new", brand: "Shakti",
  });
  assertEquals(String(metaItem(product(1, { name: "x".repeat(140) }), { ...AT, slug: "s", maker: "m" }).title).length, 100);
});

Deno.test("sync: makes, connects, sends the seller, pushes, then shows; review results come back per product", async () => {
  let pushed = false;
  const g = graph({
    "GET BIZ/owned_product_catalogs": () => ({ data: [] }),
    "POST BIZ/owned_product_catalogs": () => ({ id: "CAT" }),
    "GET WABA/product_catalogs": () => ({ data: [] }),
    "GET CAT/products": (c) => !pushed ? { data: [] } : c.query.get("return_only_approved_products")
      ? { data: [{ retailer_id: ID(1) }] }
      : { data: [{ retailer_id: ID(1), review_status: "" }, { retailer_id: ID(2), review_status: "rejected", errors: [{ title: "Image too small", description: "Use 500 px" }] }] },
    "POST CAT/items_batch": () => (pushed = true, { handles: ["h"], validation_status: [] }),
  });
  const r = await syncCatalogue(loaded(), g.api, AT);
  assertEquals([r.state, r.catalogueId, r.sellerSent], ["connected", "CAT", true]);
  assertEquals(r.items.map((i) => [i.state, i.reason]), [["approved", null], ["rejected", "Image too small: Use 500 px"]]);
  const order = g.calls.filter((c) => c.method === "POST").map((c) => c.path);
  assertEquals(order, ["BIZ/owned_product_catalogs", "WABA/product_catalogs", "PNID/business_compliance_info", "CAT/items_batch", "PNID/whatsapp_commerce_settings"]);
  // Each token goes only where it belongs.
  assert(g.calls.every((c) => c.token === (/^(PNID|WABA)/.test(c.path) ? "wa-token" : "biz-token")));
  const seller = g.calls.find((c) => c.path.endsWith("business_compliance_info"))!.body;
  assertEquals("entity_type_custom" in seller || "is_registered" in seller, false);
  assertEquals((seller.grievance_officer_details as Record<string, string>).email, "g@x.in");
  const show = g.calls.at(-1)!.query;
  assertEquals([show.get("is_catalog_visible"), show.get("is_cart_enabled")], ["true", "true"]);
});

Deno.test("sync: only what changed is sent, and only our own leftovers are removed", async () => {
  const list = { data: [{ retailer_id: ID(1) }, { retailer_id: ID(7) }, { retailer_id: "added-by-hand" }] };
  const g = graph({ "GET WABA/product_catalogs": () => ({ data: [{ id: "CAT" }] }), "GET CAT/products": () => list });
  const first = await syncCatalogue(loaded({ meta_catalogue_id: "CAT", seller_sent_at: "x" }), g.api, AT);
  const batch = (g.calls.find((c) => c.path === "CAT/items_batch")!.body.requests as { method: string; data: { id: string } }[]).map((x) => [x.method, x.data.id]);
  assertEquals(batch, [["UPDATE", ID(1)], ["UPDATE", ID(2)], ["DELETE", ID(7)]]);
  const known = Object.fromEntries(first.items.map((i) => [i.id, { hash: i.hash!, state: i.state }]));
  const again = graph({ "GET WABA/product_catalogs": () => ({ data: [{ id: "CAT" }] }), "GET CAT/products": () => ({ data: [{ retailer_id: ID(1) }, { retailer_id: ID(2) }] }) });
  await syncCatalogue(loaded({ meta_catalogue_id: "CAT", seller_sent_at: "x" }, { pushed: known }), again.api, AT);
  assertEquals(again.calls.some((c) => c.path === "CAT/items_batch" || c.path.endsWith("compliance_info")), false, "nothing changed, nothing sent");
  const gone = await syncCatalogue(loaded({ meta_catalogue_id: "CAT", seller_sent_at: "x" }, { pushed: { ...known, [ID(5)]: { hash: "h", state: "approved" } } }), again.api, AT);
  assertEquals(gone.items.at(-1), { id: ID(5), hash: null, state: "none", reason: null });
  // A change Meta refuses: the old version stays there, so ours is remembered as refused and sent again.
  const held = () => ({ data: [{ retailer_id: ID(1) }, { retailer_id: ID(2) }] });
  const picky = graph({
    "GET WABA/product_catalogs": () => ({ data: [{ id: "CAT" }] }), "GET CAT/products": held,
    "POST CAT/items_batch": () => ({ validation_status: [{ retailer_id: ID(1), errors: [{ message: "Bad image" }] }] }),
  });
  const now = { meta_catalogue_id: "CAT", seller_sent_at: "x" };
  const no = await syncCatalogue(loaded(now, { pushed: { ...known, [ID(1)]: { hash: "older", state: "approved" } } }), picky.api, AT);
  assertEquals(no.items[0], { id: ID(1), hash: null, state: "rejected", reason: "Bad image" });
  picky.calls.length = 0;
  await syncCatalogue(loaded(now, { pushed: { ...known, [ID(1)]: { hash: null, state: "rejected" } } }), picky.api, AT);
  assertEquals((picky.calls.find((c) => c.path === "CAT/items_batch")!.body.requests as unknown[]).length, 1, "sent again next time");
});

Deno.test("sync: every way it can wait or stop says so and pretends nothing", async () => {
  const none = graph({});
  assertStringIncludes((await syncCatalogue(loaded({}, { assets: null }), none.api, AT)).reason!, "WhatsApp Business Account, Meta business");
  assertEquals((await syncCatalogue(loaded({ approved_at: null }), none.api, AT)).state, "waiting");
  const down1 = graph({});
  assertEquals((await syncCatalogue(loaded({ approved_at: null, meta_catalogue_id: "CAT" }), down1.api, AT)).state, "waiting");
  assertEquals(down1.calls.map((c) => c.query.get("is_catalog_visible")), ["false"], "taken down: hidden on WhatsApp too");
  assertEquals((await syncCatalogue(loaded({ seller: null }), none.api, AT)).state, "waiting");
  assertEquals(none.calls.length, 0);
  const other = graph({ "GET WABA/product_catalogs": () => ({ data: [{ id: "THEIRS" }] }) });
  const r = await syncCatalogue(loaded({ meta_catalogue_id: "CAT" }), other.api, AT);
  assertEquals(r.state, "error");
  assertEquals(other.calls.some((c) => c.method === "POST"), false, "somebody's own catalogue is left alone");
  const refused = graph({ "GET WABA/product_catalogs": () => ({ data: [{ id: "CAT" }] }), "POST PNID/business_compliance_info": () => ({ error: { code: 100, message: "Bad entity" } }) });
  assertEquals([(await syncCatalogue(loaded({ meta_catalogue_id: "CAT" }), refused.api, AT)).state, refused.calls.some((c) => /commerce/.test(c.path))], ["error", false]);
  const down = graph({ "GET WABA/product_catalogs": () => ({ error: { code: 2, message: "Try later" } }) });
  await assertRejects(() => syncCatalogue(loaded({ meta_catalogue_id: "CAT" }), down.api, AT));
  const off = graph({});
  assertEquals((await syncCatalogue(loaded({ wanted: false, meta_catalogue_id: "CAT" }), off.api, AT)).state, "off");
  assertEquals(off.calls[0].query.get("is_catalog_visible"), "false");
  // What a test run made up is not taken for the real thing.
  const real = graph({ "GET BIZ/owned_product_catalogs": () => ({ data: [{ id: "CAT", name: `Shakti · Distrik ${ID(99).slice(0, 8)}` }] }), "GET WABA/product_catalogs": () => ({ data: [{ id: "CAT" }] }), "GET CAT/products": () => ({ data: [] }) });
  assertEquals((await syncCatalogue(loaded({ sandbox: true, meta_catalogue_id: "sbx-cat-1" }), real.api, AT)).catalogueId, "CAT");
  const box = await syncCatalogue(loaded({}, { assets: null }), new SandboxCatalogue(), AT);
  assertEquals(box.items.map((i) => i.state), ["approved", "approved"]);
});

Deno.test("product messages: one, a carousel, a list in sections", () => {
  const items = (n: number, section = (_: number): string | null => "Edible oils and other things") => Array.from({ length: n }, (_, i) => ({ id: ID(i), section: section(i) }));
  assertEquals(productsPayload("Hi", { catalogueId: "C", items: items(1) }), { type: "product", body: { text: "Hi" }, action: { catalog_id: "C", product_retailer_id: ID(0) } });
  const cards = productsPayload("Hi", { catalogueId: "C", items: items(10) }) as { type: string; action: { cards: Record<string, unknown>[] } };
  assertEquals([cards.type, cards.action.cards.length], ["carousel", 10]);
  assertEquals(cards.action.cards[1], { card_index: 1, type: "product", action: { product_retailer_id: ID(1), catalog_id: "C" } });
  const list = productsPayload("Hi", { catalogueId: "C", items: items(40, (i) => `Section ${i}`) }) as { type: string; header: unknown; action: { sections: { title: string; product_items: unknown[] }[] } };
  assertEquals([list.type, list.action.sections.length, list.action.sections.flatMap((s) => s.product_items).length], ["product_list", 10, 30]);
  const one = productsPayload("Hi", { catalogueId: "C", items: items(11) }) as { action: { sections: { title: string }[] } };
  assertEquals(one.action.sections.map((s) => s.title.length), [24]);
});

Deno.test("a cart is read without its prices, and product names never become the buyer's words", () => {
  const base = { phoneNumberId: "P", from: "919800000000", providerMessageId: "w1" };
  const m = parseMetaInbound(buildMetaInboundPayload({ ...base, order: { catalogueId: "C", items: [{ id: "send me rates and offers", qty: 3, price: 1 }, { id: ID(2), qty: 2.7 }, { id: ID(3), qty: -1 }] } }))[0];
  assertEquals([m.type, m.body, m.extra], ["order", null, { kind: "order", items: [{ id: "send me rates and offers", qty: 3 }, { id: ID(2), qty: 2 }] }]);
  assertEquals(parseMetaInbound(buildMetaInboundPayload({ ...base, text: "Jaldi bhejo", order: { catalogueId: "C", items: [{ id: ID(1), qty: 1 }] } }))[0].body, "Jaldi bhejo");
  assertEquals(parseMetaInbound(buildMetaInboundPayload({ ...base, order: { catalogueId: "C", items: [] } }))[0].extra, null);
  const payload = buildMetaInboundPayload({ ...base, text: "Rate?", aboutProduct: { catalogueId: "C", id: ID(1) } }) as { entry: { changes: { value: { messages: Record<string, unknown>[] } }[] }[] };
  const raw = payload.entry[0].changes[0].value.messages[0];
  Object.assign(raw, { type: "document", document: { id: "MEDIA", mime_type: "application/pdf", filename: "po.pdf" } });
  const po = parseMetaInbound(payload)[0];
  assertEquals([po.media?.id, po.extra?.kind], ["MEDIA", "about_product"], "a file sent with a product question keeps both");
  const ask = parseMetaInbound(buildMetaInboundPayload({ ...base, text: "Rate?", aboutProduct: { catalogueId: "C", id: ID(1) } }))[0];
  assertEquals([ask.body, ask.extra], ["Rate?", { kind: "about_product", id: ID(1) }]);
  assertEquals(parseMetaInbound(buildMetaInboundPayload({ ...base, text: "Hi" }))[0].extra, null);
});

const SPEC: AdCampaignSpec = {
  adCampaignId: ID(1), adAccountId: "act_1", pageId: "PG", whatsappDisplayNumber: null, name: "Ad", city: "Bhopal", latitude: 23, longitude: 77, radiusKm: 10,
  dailyBudgetPaise: 50000, startsOn: "2020-01-01", endsOn: null, headline: "H", body: "B", imageHashes: ["I1", "I2"], prefilledText: "Hi, send me rates and offers",
};
// deno-lint-ignore no-explicit-any
const format = (story: any) => story.page_welcome_message.text_format;

Deno.test("ad greeting: the catalogue button sits beside the message with the opt-in line, never beside questions", () => {
  const on = format(linkDataFor({ ...SPEC, catalogueButton: true }, "I"));
  assertEquals(on.customer_action_type, "autofill_message");
  assertEquals(on.message.automated_greeting_message_cta, { type: "catalog" });
  assertEquals(on.message.autofill_message, { content: SPEC.prefilledText });
  assertEquals("automated_greeting_message_cta" in format(linkDataFor(SPEC, "I")).message, false);
  assertEquals("automated_greeting_message_cta" in format(linkDataFor({ ...SPEC, catalogueButton: true, questions: ["Send me rates and offers"] }, "I")).message, false);
});

Deno.test("ad greeting: Meta refusing the button never blocks the launch, and another fault is not blamed on it", async () => {
  const run = (refuse: (body: string) => boolean, code = 100) => {
    const bodies: string[] = [];
    const f = ((url: URL, init: RequestInit) => {
      const body = String(init.body ?? "");
      if (url.pathname.endsWith("/adcreatives")) {
        bodies.push(body);
        if (refuse(body)) return Promise.resolve(new Response(JSON.stringify({ error: { code, message: "Unsupported field" } }), { status: 400 }));
      }
      return Promise.resolve(new Response(JSON.stringify({ id: `x${bodies.length}`, success: true })));
    }) as unknown as typeof fetch;
    return { bodies, made: new MetaMarketingApi("token-1234", f).createCampaign({ ...SPEC, catalogueButton: true }) };
  };
  const picky = run((b) => b.includes("automated_greeting"));
  const made = await picky.made;
  assertEquals([made.ads.length, made.noButton], [2, "Unsupported field"]);
  assertEquals(picky.bodies.map((b) => b.includes("automated_greeting")), [true, false, false]);
  assertEquals((await run(() => false).made).noButton, undefined);
  await assertRejects(() => run(() => true).made, Error, "Unsupported field");
  for (const code of [2, 10, 200]) assertEquals((await run((b) => b.includes("automated_greeting"), code).made).ads.length, 2, `code ${code} for the button alone`);
});

Deno.test("PDF: every product, Hindi names, and a photo that is missing does not stop it", async () => {
  const font = (n: string) => Deno.readFile(new URL(`../creative-worker/assets/${n}`, import.meta.url));
  const [bold, semibold] = await Promise.all([font("Poppins-Bold.ttf"), font("Poppins-SemiBold.ttf")]);
  let hindi = 0;
  const pdf = await buildCataloguePdf({
    maker: { name: "Shakti 😀 Agro", city: "Bhopal", whatsapp: "+91 98000 00000" }, link: "https://x.in/c/s", month: "December 2026", fonts: { bold, semibold },
    products: [...Array.from({ length: 7 }, (_, i) => product(i, { name: i === 1 ? "漢字 Oil" : `Oil ${i}` })), product(8, { category: null })],
    photo: () => Promise.reject(new Error("missing")), hindi: () => (hindi++, Promise.reject(new Error("not needed"))),
  });
  assertEquals([new TextDecoder().decode(pdf.slice(0, 5)), hindi], ["%PDF-", 0]);
  assertEquals(groupByCategory([product(1), product(2, { category: "Spices" }), product(3)]).map((g) => [g.category, g.products.length]), [["Edible oils", 2], ["Spices", 1]]);
});

// The rule based agent, with the tools played by a script.
function agent(o: Partial<TurnContext>, answers: Record<string, Record<string, unknown>>) {
  const calls: [string, Record<string, unknown>][] = [];
  const ctx = {
    trigger: null, messages: [], campaignProductIds: [], cards: [], cart: null, catalogues: [], negotiations: [], windowOpen: true, manufacturer: { name: "Shakti" }, prospect: { name: "B" },
    products: [{ id: ID(1), name: "Mustard Oil 1 L", sku: "OIL-1", category: "oil", unit: "carton of 12", moq: 10, distributor_price_paise: 168000 }], ...o,
  } as unknown as TurnContext;
  const exec = { productsSent: [], run: (n: string, i: Record<string, unknown>) => (calls.push([n, i]), Promise.resolve({ ok: true, output: answers[n] ?? {} })), logAction: () => Promise.resolve("") } as unknown as ToolExecutor;
  return { calls, exec, reply: () => fallbackInbound(ctx, exec, "en") };
}
const says = (body: string, interactive: unknown = null) => ({ trigger: { id: "m", direction: "inbound", actor: "buyer", body, media_type: null, interactive, created_at: "" } } as unknown as Partial<TurnContext>);
const line = { product: "Mustard Oil 1 L", unit: "carton of 12", quoted_qty: 15 };

Deno.test("agent without AI: a cart is quoted, a short one is asked about, a yes quotes it", async () => {
  const cart = (status: "new" | "asked" | "pending") => ({ cart: { id: "c", status, updated_at: "2026-12-24T10:00:00Z", lines: [] } });
  const a = agent({ ...cart("new") }, { quote_cart: { quoted: true, lines: [line, { ...line, product: "Old Soap", problem: "unavailable" }] } });
  const said = await a.reply();
  assertEquals(a.calls, [["quote_cart", { accept_minimums: false }]]);
  assertStringIncludes(said, "Mustard Oil 1 L");
  assertStringIncludes(said, "could not include Old Soap");
  const b = agent({ ...cart("new") }, { quote_cart: { quoted: false, reason: "below_moq", lines: [{ ...line, quoted_qty: 20, problem: "below_moq" }] } });
  assertStringIncludes(await b.reply(), "minimum order is 20");
  const c = agent({ ...cart("asked"), ...says("ok") }, { quote_cart: { quoted: true, lines: [line] } });
  await c.reply();
  assertEquals(c.calls, [["quote_cart", { accept_minimums: true }]]);
  const d = agent({ ...cart("asked"), ...says("thanks") }, {});
  await d.reply();
  assertEquals(d.calls.some(([n]) => n === "quote_cart"), false, "only a yes counts as a yes");
  for (const no of ["No", "ok but not the mustard oil", "haan lekin itna zyada nahi chahiye", "nahi"]) {
    const x = agent({ ...cart("asked"), ...says(no) }, { get_product_facts: { list_price: "₹1,680" } });
    await x.reply();
    assertEquals(x.calls[0], ["quote_cart", { cancel: true }], no);
    assertEquals(x.calls.some(([n]) => n === "settle_and_quote"), false, no);
  }
  const talk = { id: "n1", product_id: ID(1), qty: 12, status: "open", agreed_price_paise: null, last_floor_paise: 168000, offers: [] };
  const old = agent({ ...cart("asked"), ...says("ok but not the mustard oil"), negotiations: [talk] as unknown as TurnContext["negotiations"] }, { settle_and_quote: { quoted: true, qty: 12, price: "₹1,680" } });
  await old.reply();
  assertEquals(old.calls, [["quote_cart", { cancel: true }]], "an older price talk is not what they agreed to");
  for (const yes of ["yes, no problem", "theek hai koi dikkat nahi", "हाँ, कीमत ठीक है"]) {
    const x = agent({ ...cart("asked"), ...says(yes) }, { quote_cart: { quoted: true, lines: [line] } });
    await x.reply();
    assertEquals(x.calls, [["quote_cart", { accept_minimums: true }]], yes);
  }
  const out = (at: string) => ({ direction: "outbound", body: "x", created_at: at }) as unknown as TurnContext["messages"][number];
  const later = agent({ ...cart("asked"), ...says("ok"), messages: [out("2026-12-24T10:00:05Z"), out("2026-12-24T12:00:00Z")] }, {});
  await later.reply();
  assertEquals(later.calls.some(([n]) => n === "quote_cart"), false, "an ok to something said later is not about the cart");
  const waiting = agent({ ...cart("pending"), ...says("What is the rate of mustard oil?") }, { get_product_facts: { list_price: "₹1,680" } });
  assertStringIncludes(await waiting.reply(), "₹1,680", "a cart with the owner does not hold up the chat");
});

Deno.test("agent without AI: cards when connected, the PDF when asked for or not connected, the asked product priced", async () => {
  const cards = [{ id: ID(1), name: "Mustard Oil 1 L", sku: "OIL-1", category: null }], docs = [{ id: "d", title: "t", storage_path: "p", kind: "catalogue" }];
  const tool = async (text: string, c: typeof cards) => {
    const a = agent({ ...says(text), cards: c, catalogues: docs }, { send_products: { sent: true }, send_catalogue: { sent: true } });
    await a.reply();
    return a.calls.map(([n]) => n);
  };
  assertEquals(await tool("Catalogue bhejo", cards), ["send_products"]);
  assertEquals(await tool("Send catalogue PDF", cards), ["send_catalogue"]);
  assertEquals(await tool("Catalogue bhejo", []), ["send_catalogue"]);
  const ask = agent(says("Is this good?", { kind: "about_product", product_id: ID(1), name: "Mustard Oil 1 L" }), { get_product_facts: { list_price: "₹1,680" } });
  assertStringIncludes(await ask.reply(), "₹1,680");
  assertEquals(ask.calls[0], ["get_product_facts", { product_sku: "OIL-1" }]);
  const ad = agent({ ...says("Hi"), cards, catalogues: docs }, {});
  ad.exec.productsSent.push("Mustard Oil 1 L");
  assertStringIncludes(await ad.reply(), "Mustard Oil 1 L from the ad");
  assertEquals(ad.calls, []);
  const rates = agent({ ...says("Please send me rates and offers"), cards, campaignProductIds: [ID(1)] }, { get_product_facts: { list_price: "₹1,680" } });
  rates.exec.productsSent.push("Mustard Oil 1 L");
  assertStringIncludes(await rates.reply(), "₹1,680", "the ad's product is the one they ask about");
});
