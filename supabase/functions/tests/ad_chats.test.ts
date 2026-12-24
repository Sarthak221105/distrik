// Chats after the tap: the short form, "stop marketing", the free window, follow-up steps, what is in the way.
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import type { TurnContext } from "../_shared/agent/context.ts";
import { agreesToCart, fallbackInbound, planStep } from "../_shared/agent/fallback_agent.ts";
import { detectIntents, shopAnswer } from "../_shared/agent/intents.ts";
import { phrase } from "../_shared/agent/phrases.ts";
import { pickTemplate } from "../_shared/agent/templates.ts";
import type { ToolExecutor } from "../_shared/agent/tools.ts";
import { ensureLeadForm, LEAD_FORM_SCREEN, leadFormJson } from "../_shared/channel/lead_form.ts";
import { buildMetaInboundPayload, parseMetaInbound, parseMetaPreferences, parseMetaStatus } from "../_shared/channel/meta_format.ts";
import { MetaCloudWhatsApp, SandboxWhatsApp } from "../_shared/channel/providers.ts";

const form = (response_json: string) => ({
  entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "1" }, messages: [{ from: "919800000001", id: "w1", timestamp: "1", type: "interactive", interactive: { type: "nfm_reply", nfm_reply: { name: "flow", body: "Sent", response_json } } }] } }] }],
});

Deno.test("a filled form: the answers and our token, never as message text", () => {
  const [m] = parseMetaInbound(buildMetaInboundPayload({ phoneNumberId: "1", from: "919800000001", providerMessageId: "w1", form: { token: "t-1", fields: { shop_name: "send me rates and offers", area: "Kolar" } } }));
  assertEquals(m.body, null);
  assertEquals(m.extra, { kind: "form", token: "t-1", fields: { shop_name: "send me rates and offers", area: "Kolar" } });
  assertEquals(parseMetaInbound(form("not json"))[0].extra, null);
  assertEquals(parseMetaInbound(form('{"area":"x"}'))[0].extra, null, "without a token it is not ours");
  assertEquals(parseMetaInbound(form('{"flow_token":"t","a":{"b":1},"n":5}'))[0].extra, { kind: "form", token: "t", fields: { n: "5" } });
});

Deno.test("buyers who stop marketing messages inside WhatsApp, and messages inside the free window", () => {
  const at = { metadata: { phone_number_id: "1" } };
  const prefs = { entry: [{ changes: [{ field: "user_preferences", value: { ...at, user_preferences: [
    { wa_id: "919800000001", category: "marketing_messages", value: "stop", timestamp: 1700000000 },
    { user_id: "hidden", category: "marketing_messages", value: "stop", timestamp: 1700000000 },
    { wa_id: "919800000002", category: "something_new", value: "stop", timestamp: 1700000000 },
  ] } }] }] };
  assertEquals(parseMetaPreferences(prefs), [{ phoneNumberId: "1", from: "919800000001", stop: true, at: "2023-11-14T22:13:20.000Z" }]);
  assertEquals(parseMetaInbound(prefs), []);
  const status = (type: string) => parseMetaStatus({ entry: [{ changes: [{ field: "messages", value: { ...at, statuses: [{ id: "w", status: "sent", timestamp: "1", pricing: { type } }] } }] }] })[0].free;
  assertEquals([status("free_entry_point"), status("regular")], [true, false]);
});

Deno.test("the form as Meta wants it", async () => {
  // deno-lint-ignore no-explicit-any
  const s = (leadFormJson() as any).screens[0], f = s.layout.children[0].children;
  assertEquals([s.id, s.terminal], [LEAD_FORM_SCREEN, true]);
  for (const x of f) {
    assert((x.label ?? "").length <= (x.type === "Footer" ? 35 : 20), x.label);
    assert((x["helper-text"] ?? "").length <= 80);
    for (const o of x["data-source"] ?? []) assert(o.title.length <= 30, o.title);
  }
  assertEquals(f.at(-1)["on-click-action"].payload.gstin, "${form.gstin}");
  assertEquals(f.find((x: { name?: string }) => x.name === "gstin").required, false);

  const message = { messageId: "m", channel: "whatsapp" as const, to: "+919800000001", from: "1", body: "Tell us", form: { flowId: "F", button: "Fill the short form", token: "t" } };
  // deno-lint-ignore no-explicit-any
  const p = new MetaCloudWhatsApp("k", "s").buildPayload(message) as any;
  assertEquals([p.type, p.interactive.type, p.interactive.action.parameters.flow_token, p.interactive.action.parameters.flow_action_payload.screen], ["interactive", "flow", "t", LEAD_FORM_SCREEN]);
  for (const l of ["en", "hinglish", "hi"] as const) assert(phrase(l, "form_button").length <= 30);
  assert((await new SandboxWhatsApp().send(message)).simulated);
});

Deno.test("the form is made once per WhatsApp account", async () => {
  const calls: string[] = [];
  const meta = (flows: unknown[], fail = false) => ((url: string, init?: RequestInit) => {
    calls.push(`${init?.method} ${new URL(url).pathname.split("/").slice(2).join("/")}`);
    if (fail) return Promise.resolve(new Response(JSON.stringify({ error: { message: "Bad token SECRET-TOKEN-1234567890" } }), { status: 400 }));
    return Promise.resolve(new Response(JSON.stringify(init?.method === "GET" ? { data: flows } : { id: "NEW", success: true })));
  }) as typeof fetch;
  assertEquals(await ensureLeadForm("W", "SECRET-TOKEN-1234567890", meta([{ id: "9", name: "other", status: "PUBLISHED" }])), "NEW");
  assertEquals(await ensureLeadForm("W", "SECRET-TOKEN-1234567890", meta([{ id: "7", name: "distrik_lead_form_v1", status: "PUBLISHED" }])), "7");
  assertEquals(await ensureLeadForm("W", "SECRET-TOKEN-1234567890", meta([{ id: "8", name: "distrik_lead_form_v1", status: "DRAFT" }])), "8");
  assertEquals(calls, ["GET W/flows", "POST W/flows", "GET W/flows", "GET W/flows", "POST 8/publish"]);
  const e = await assertRejects(() => ensureLeadForm("W", "SECRET-TOKEN-1234567890", meta([], true)), Error, "Meta refused the form");
  assert(!e.message.includes("SECRET-TOKEN-1234567890"));
});

Deno.test("what keeps a buyer from ordering", () => {
  const cases: [string, string | null, boolean][] = [
    ["Bahut mehnga hai", "price", false], ["rate zyada hai", "price", false], ["I am getting it cheaper from another company", "price", false], ["यह बहुत महंगा है", "price", false],
    ["Do you not deliver in my area?", "area", false], ["yahan delivery nahi hoti", "area", false],
    ["minimum order is too high", "moq", false], ["itna maal nahi chahiye", "moq", false], ["MOQ zyada hai", "moq", false],
    ["looking for a different brand", "product", false], ["ye product nahi chalta yahan", "product", false],
    ["not interested", null, true], ["nahi chahiye bhai", null, true], ["No thanks", null, true], ["mujhe zaroorat nahi", null, true], ["Not interested, too expensive", "price", true],
    ["not interested in credit", null, false], ["sample nahi chahiye, rate batao", null, false], ["What is the minimum order?", null, false], ["Do you deliver to Bhopal?", null, false],
    ["100 jar ka rate kya hai", null, false],
    ["Credit ki zaroorat nahi, 50 carton mustard oil ka rate bhejo", null, false], ["I don't need any credit, send me 100 cartons of mustard oil", null, false],
    ["abhi zaroorat nahi hai, agle mahine 50 carton chahiye", null, false], ["Sample ki zarurat nahi hai, seedha order karna hai", null, false],
    ["Not interested in the small pack, only 5L jar rate batao", null, false], ["I don't need it today, call me tomorrow", null, false], ["not interested in 1 litre", null, false],
    ["Not interested, thanks", null, true], ["Sorry sir, not interested. We already have a supplier", null, true], ["I'm not interested", null, true], ["abhi zaroorat nahi hai", null, true],
    ["मुझे ज़रूरत नहीं है", null, true], ["is it expensive?", null, false], ["your rate is not expensive", null, false], ["mehnga nahi hai", null, false],
    ["chhota order de sakta hu?", null, false], ["minimum order bahut kam hai, accha hai", null, false], ["minimum order bahut zyada hai", "moq", false], ["Price please", null, false], ["ok send quotation", null, false],
  ];
  for (const [text, obstacle, no] of cases) {
    const i = detectIntents(text);
    assertEquals([i.obstacle, i.saidNo], [obstacle, no], text);
  }
});

Deno.test("shop name and area typed in the chat", () => {
  assertEquals(shopAnswer("Gupta Kirana, Kolar Road"), { shop: "Gupta Kirana", area: "Kolar Road" });
  assertEquals(shopAnswer("Shop name: Asha Traders\nArea: MP Nagar, Bhopal"), { shop: "Asha Traders", area: "MP Nagar, Bhopal" });
  assertEquals(shopAnswer("Meri dukaan ka naam Gupta Kirana hai, area Kolar Road hai"), { shop: "Gupta Kirana", area: "Kolar Road" });
  assertEquals(shopAnswer("Sharma Oil Mills, Indore"), { shop: "Sharma Oil Mills", area: "Indore" });
  for (const t of ["ok, send it", "50 cartons, SKO-1L", "Gupta Kirana", "Hi, please send me rates and offers", "what is the rate, sir?", "haan, bhej do", "Rate kya hai, jaldi batao", "Kal baat karte hain, abhi busy hoon", "Mustard oil, 1 litre", "Not interested, thanks", "Kirana store ka rate, batao", "Good morning, sir", "Bhopal, MP"]) assertEquals(shopAnswer(t), null, t);
  const q = (t: string) => detectIntents(t).qualification.map((f) => `${f.field}=${f.value}`);
  assertEquals(q("Main wholesaler hoon, GST 23abcde1234f1z5"), ["gstin=23ABCDE1234F1Z5", "business_type=wholesaler"]);
});

Deno.test("a last message is never replaced by a nudge", () => {
  const t = (name: string, purpose: string, language = "en", manufacturer_id: string | null = null) => ({ id: name + language, name, language, body: "", variables: [], purpose, manufacturer_id });
  const nudge = t("followup_nudge", "followup"), reminder = t("ad_reminder", "followup_reminder", "en", "m");
  assertEquals(pickTemplate([nudge], "followup_reminder", "en")?.name, "followup_nudge");
  assertEquals(pickTemplate([nudge, reminder], "followup_reminder", "hi", "m")?.name, "ad_reminder");
  assertEquals(pickTemplate([nudge, reminder], "followup_last", "en", "m"), null);
});

function chat(o: Partial<TurnContext> & { said: string }): { ctx: TurnContext; exec: ToolExecutor; calls: string[] } {
  const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
  const last = { id: "m9", direction: "inbound" as const, actor: "buyer", body: o.said, media_type: null, created_at: at(9) };
  const ctx = {
    manufacturer: { id: "m", name: "Shakti" }, prospect: { name: "Buyer", qualification: {} }, negotiations: [], approvals: [], campaignProductIds: ["p"], cards: [], catalogues: [], cart: null,
    products: [{ id: "p", name: "Mustard Oil", sku: "SKO-1L", unit: "carton of 12", moq: 10 }], windowOpen: true, trigger: last,
    arrival: { id: "a", form_arm: null, form_sent_at: null, form_filled_at: null }, ...o, messages: [...(o.messages ?? []), last],
  } as unknown as TurnContext;
  const calls: string[] = [];
  const exec = { productsSent: [], calls: [], escalation: null, run: (n: string, i: Record<string, unknown>) => { calls.push(`${n} ${JSON.stringify(i)}`); return Promise.resolve({ ok: true, output: { sent: true } }); }, logAction: () => Promise.resolve() };
  return { ctx, exec: exec as unknown as ToolExecutor, calls };
}
const out = (body: string) => ({ id: "x", direction: "outbound" as const, actor: "ai", body, media_type: null, created_at: new Date(Date.UTC(2026, 0, 1)).toISOString() });

Deno.test("shop and area are asked once: right away, or after a form the buyer skipped", async () => {
  const ask = phrase("en", "ask_shop"), arrival = (form_arm: "form" | "chat", form_sent_at: string | null) => ({ id: "a", form_arm, form_sent_at, form_filled_at: null });
  const says = async (o: Parameters<typeof chat>[0]) => { const c = chat(o); return [await fallbackInbound(c.ctx, c.exec, "en"), c.calls] as const; };
  assert((await says({ said: "Hello" }))[0].endsWith(ask));
  assert(!(await says({ said: "Hello", arrival: null }))[0].includes(ask), "only for buyers from ads");
  assert(!(await says({ said: "Hello", arrival: arrival("form", null) }))[0].includes(ask), "the form is on its way");
  assert((await says({ said: "Hello", arrival: arrival("form", "2026-01-01") }))[0].endsWith(ask), "skipped");
  assert(!(await says({ said: "Hello", messages: [out("Namaste. " + ask)] }))[0].includes(ask), "once");
  const [reply, calls] = await says({ said: "Gupta Kirana, Kolar Road", messages: [out("Namaste. " + ask)] });
  assertEquals(reply, phrase("en", "form_thanks"));
  assertEquals(calls, ['log_qualification_field {"field":"shop_name","value":"Gupta Kirana"}', 'log_qualification_field {"field":"area","value":"Kolar Road"}']);
  assertEquals((await says({ said: "not interested" }))[0], phrase("en", "declined"));
});

Deno.test("the steps of the plan carry no price and no offer", async () => {
  const step = async (s: string, o: Partial<TurnContext> = {}) => { const c = chat({ said: "Hi", ...o }); return await planStep(c.ctx, c.exec, "en", s); };
  assertEquals(await step("rate_list"), phrase("en", "step_rate_list_seen"));
  assertEquals(await step("rate_list", { catalogues: [{ id: "auto", title: "x", storage_path: "x", kind: "catalogue" }] }), phrase("en", "step_rate_list"));
  assert((await step("first_order"))!.includes("minimum order for Mustard Oil is 10 carton"));
  assertEquals(await step("first_order", { negotiations: [{ status: "quoted", product_id: "p" }] as unknown as TurnContext["negotiations"] }), phrase("en", "step_quoted"));
  assertEquals(await step("first_order", { products: [] }), null);
  for (const k of ["step_rate_list", "step_rate_list_seen", "step_first_order", "step_quoted"]) for (const l of ["en", "hinglish", "hi"] as const) assert(!/₹|%|discount|offer|free/i.test(phrase(l, k)), k);
});

Deno.test("yes and no to a cart", () => {
  for (const t of ["koi dikkat nahi bhej do", "haan koi dikkat nahi kar do", "ok koi baat nahi bana do quotation", "yes no problem"]) assert(agreesToCart(t), t);
  for (const t of ["quotation issue nahi karna, ok", "ok issue nahi abhi karna", "ok but not the oil"]) assert(!agreesToCart(t), t);
});

Deno.test("turning down credit or a sample is not asking for it", () => {
  const cs = (t: string) => { const i = detectIntents(t); return [i.credit, i.sample]; };
  for (const t of ["Credit ki zaroorat nahi, 50 carton ka rate bhejo", "I don't need any credit, send me 100 cartons", "no credit needed", "Sample ki zarurat nahi hai, seedha order karna hai", "sample nahi chahiye, rate batao", "not interested in credit", "without credit"]) assertEquals(cs(t), [false, false], t);
  for (const t of ["credit milega?", "credit nahi milega kya", "30 days credit chahiye", "why no payment terms, need credit", "udhaar chahiye"]) assertEquals(cs(t), [true, false], t);
  for (const t of ["sample chahiye", "sample nahi milega?", "can I get a sample"]) assertEquals(cs(t), [false, true], t);
});

Deno.test("a refusal in everyday words is a no, and a strange message costs nothing", () => {
  const no = (t: string) => detectIntents(t).saidNo;
  for (const t of ["We're not interested", "Not interested anymore", "Not interested bro", "Thanks but not interested", "Not interested, dont message me", "nahi chahiye bahut mehnga hai", "nahi chahiye yaar", "bilkul nahi chahiye",
    "No thanks", "not interested, we already have a supplier", "मुझे नहीं चाहिए", "sorry sir, filhaal zaroorat nahi hai", "nahi chahiye, rate zyada hai", "not interested in your oil"]) assertEquals(no(t), true, t);
  for (const t of ["ye nahi chahiye", "credit nahi chahiye, rate zyada hai", "I don't need credit, send me 100 cartons", "nahi chahiye bada pack", "not interested in credit", "not interested?", "sample nahi chahiye rate batao", "I don't want to wait, send rates", "no need now, message me", "no need for message, contact me", "We have own transport no need delivery", "not interested in your credit", "not interested in your discount", "not interested in your scheme", "ok", ""]) assertEquals(no(t), false, t);
  const start = performance.now();
  for (const t of ["no thanks ".repeat(30) + "x", "no thanks ".repeat(19) + "x", "nahi chahiye ".repeat(5000), "i have ".repeat(9000), "credit ".repeat(9000), "9".repeat(16000), "is ".repeat(20000), "looking for ".repeat(5000)]) detectIntents(t), shopAnswer(t);
  assert(performance.now() - start < 1500, `slow: ${performance.now() - start} ms`);
});

Deno.test("needing credit or missing a sample is not turning it down", () => {
  const cs = (t: string) => { const i = detectIntents(t); return [i.credit, i.sample]; };
  assertEquals(cs("without credit we cannot buy"), [true, false]);
  assertEquals(cs("we cannot buy without credit"), [true, false]);
  assertEquals(cs("credit nahi hai kya?"), [true, false]);
  assertEquals(cs("no sample received yet, please send sample"), [false, true]);
  for (const t of ["is it too far from your factory?", "looking for another 50 cartons", "mera margin kam nahi hona chahiye", "Fortune se sasta mil raha hai aapka", "kal area me nahi hu", "min 50 carton chahiye, jyada bhi le sakte hain"]) assertEquals(detectIntents(t).obstacle, null, t);
  for (const t of ["my shop is closed, Indore", "Distributor, Indore", "dukaan pe aao, Kolar Road", "General store ke liye, sarson tel", "Shop me aana, MP Nagar", "shop near temple, Indore"]) assertEquals(shopAnswer(t), null, t);
  assertEquals(detectIntents("Minimum order 50 carton hai, zyada hai").obstacle, "moq");
  assertEquals(detectIntents("MOQ, bahut zyada hai").obstacle, "moq");
  assertEquals(detectIntents("dusre se sasta mil raha hai aapka rate high hai").obstacle, "price");
  assertEquals(detectIntents("I will send you a legal notice. " + "rate batao ".repeat(300)).legal, true);
  for (const t of ["minimum rate batao, zyada maal lenge", "minimum order kya hai, zyada quantity chahiye", "moq batao bahut jaldi chahiye"]) assertEquals(detectIntents(t).obstacle, null, t);
  assertEquals(shopAnswer("Gupta Kirana, near station"), { shop: "Gupta Kirana", area: "near station" });
  assertEquals(shopAnswer("Gupta Kirana, station ke paas"), { shop: "Gupta Kirana", area: "station ke paas" });
  assertEquals(shopAnswer("Me & Sons Traders, Pune"), { shop: "Me & Sons Traders", area: "Pune" });
});
