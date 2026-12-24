// Phase 0: keys may be missing, wrong or valid, in any combination. Meta's
// answers are fakes shaped like its docs (2026-12-24): these tests prove our
// side, not that Meta accepts it. Only the go-live test with a real account does.
import { assert, assertEquals, assertFalse, assertStringIncludes } from "jsr:@std/assert@1";
import { goalFor, MetaMarketingApi, redactToken } from "../_shared/ads/meta.ts";
import { type AdsProvider, AdsProviderError, isConnectionError, SandboxAds, tokenFromRef } from "../_shared/ads/provider.ts";
import { Anthropic, explainAiError } from "../_shared/ai.ts";
import { MetaCloudWhatsApp } from "../_shared/channel/providers.ts";
import {
  ADS_PERMISSIONS, checkAnthropic, checkConversions, checkCreative, checkMetaAssets, checkMetaToken, checkWhatsApp, CONVERSION_PERMISSIONS, goLiveTest,
  type ManufacturerAssets, purchaseCheck,
} from "../_shared/connections.ts";
import { BriaImages } from "../_shared/creative/bria.ts";
import { config, env, isHosted } from "../_shared/env.ts";
import { solidPng } from "../_shared/png.ts";

const TOKEN = "EAAGm0PX4ZCpsBAKfakefakefake";
type Json = Record<string, unknown>;
type Route = (body: Json | null) => { status?: number; json: unknown };

function graph(over: Record<string, Route> = {}) {
  const calls: { method: string; path: string; body: Json | null }[] = [];
  let n = 0;
  const id = () => ({ json: { id: `10${++n}` } });
  const routes: Record<string, Route> = {
    "GET me": () => ({ json: { id: "900", name: "Distrik System User" } }),
    "GET 900/permissions": () => ({ json: { data: [...ADS_PERMISSIONS, ...CONVERSION_PERMISSIONS].map((permission) => ({ permission, status: "granted" })) } }),
    "GET act_123": () => ({ json: { name: "Shakti", account_status: 1, currency: "INR", timezone_name: "Asia/Kolkata" } }),
    "GET 555": () => ({ json: { name: "Shakti Foods", has_whatsapp_business_number: true, whatsapp_number: "+91 98000 00001" } }),
    "POST act_123/adimages": () => ({ json: { images: { x: { hash: "HASH" } } } }),
    "POST act_123/campaigns": id, "POST act_123/adsets": id, "POST act_123/adcreatives": id, "POST act_123/ads": id,
    "DELETE 101": () => ({ json: { success: true } }),
    "POST 777/events": () => ({ json: { events_received: 1, fbtrace_id: "T" } }),
    ...over,
  };
  const fetchFn = ((input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/v\d+\.\d+\//, "");
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method: init?.method ?? "GET", path, body });
    const out = routes[`${init?.method ?? "GET"} ${path}`]?.(body) ?? { status: 404, json: { error: { message: `no route ${path}`, code: 100 } } };
    return Promise.resolve(new Response(JSON.stringify(out.json), { status: out.status ?? 200 }));
  }) as typeof fetch;
  return { calls, fetchFn };
}

const M: ManufacturerAssets = {
  id: "m1", name: "Shakti Foods", page_id: "555", ad_account_id: "act_123", waba_id: "888", dataset_id: "777", token_ref: null,
  whatsapp_phone_number_id: "444", whatsapp_display_number: "+919800000001",
};
const missingKey = () => Promise.reject(new AdsProviderError("token_missing", "The secret META_SYSTEM_USER_TOKEN is not set"));
const wrongKey = { "GET me": () => ({ status: 400, json: { error: { message: `Malformed access token ${TOKEN}`, type: "OAuthException", code: 190 } } }) };
const api = (g: { fetchFn: typeof fetch }): Promise<AdsProvider> => Promise.resolve(new MetaMarketingApi(TOKEN, g.fetchFn));

// ---------------------------------------------------------------------------
// Meta token
// ---------------------------------------------------------------------------
Deno.test("meta token: missing, wrong and valid", async () => {
  const missing = await checkMetaToken(missingKey);
  assertEquals(missing.check.state, "not_connected");
  assertStringIncludes(missing.check.reason, "META_SYSTEM_USER_TOKEN");

  const wrong = await checkMetaToken(() => api(graph(wrongKey)));
  assertEquals(wrong.check.state, "error");
  assertStringIncludes(wrong.check.reason, "Meta token rejected");
  assertFalse(JSON.stringify(wrong.check).includes(TOKEN), "a token quoted back by Meta is never shown");

  const valid = await checkMetaToken(() => api(graph()));
  assertEquals(valid.check.state, "connected");
  assertFalse(JSON.stringify(valid.check).includes(TOKEN));
});

Deno.test("meta token: lacking a permission is an error; an unreadable list is said, not assumed", async () => {
  const few = await checkMetaToken(() => api(graph({
    "GET 900/permissions": () => ({ json: { data: [{ permission: "ads_management", status: "granted" }, { permission: "pages_manage_ads", status: "declined" }] } }),
  })));
  assertEquals(few.check.state, "error");
  assertStringIncludes(few.check.reason, "pages_manage_ads");
  const hidden = await checkMetaToken(() => api(graph({ "GET 900/permissions": () => ({ status: 400, json: { error: { message: "Unsupported", code: 100 } } }) })));
  assertEquals(hidden.check.state, "connected");
  assertStringIncludes(hidden.check.reason, "would not list its permissions");
});

Deno.test("only connection problems make work wait", () => {
  assert(isConnectionError(new AdsProviderError("token_missing", "x")));
  assert(isConnectionError(new AdsProviderError("token_invalid", "x")));
  assert(isConnectionError(new AdsProviderError("permission_denied", "x")));
  assertFalse(isConnectionError(new AdsProviderError("image_required", "x")));
  assertFalse(isConnectionError(new Error("x")));
});

// ---------------------------------------------------------------------------
// Assets and conversions, with every state of the token
// ---------------------------------------------------------------------------
Deno.test("assets: every mix of missing ids and token states", async () => {
  const good = await checkMetaToken(() => api(graph()));
  const none = await checkMetaToken(missingKey);
  const bad = await checkMetaToken(() => api(graph(wrongKey)));
  assertEquals((await checkMetaAssets(M, good)).state, "connected");
  assertEquals((await checkMetaAssets(M, none)).state, "not_connected");
  assertEquals((await checkMetaAssets(M, bad)).state, "error");
  for (const [field, word] of [["page_id", "Page"], ["ad_account_id", "ad account"], ["whatsapp_phone_number_id", "WhatsApp"]] as const) {
    for (const t of [good, none, bad]) {
      const c = await checkMetaAssets({ ...M, [field]: null }, t);
      assertEquals(c.state, "not_connected", `${field} missing`);
      assertStringIncludes(c.reason, word);
    }
  }
});

Deno.test("assets: a Page linked to another WhatsApp number, or none, is an error", async () => {
  const other = await checkMetaToken(() => api(graph({ "GET 555": () => ({ json: { name: "P", whatsapp_number: "+919811111111", has_whatsapp_business_number: true } }) })));
  assertStringIncludes((await checkMetaAssets(M, other)).reason, "different WhatsApp number");
  const none = await checkMetaToken(() => api(graph({ "GET 555": () => ({ json: { name: "P" } }) })));
  assertStringIncludes((await checkMetaAssets(M, none)).reason, "no WhatsApp number linked");
});

Deno.test("conversions: ids, token and their own permissions", async () => {
  const good = await checkMetaToken(() => api(graph()));
  assertEquals(checkConversions(M, good).state, "connected");
  assertEquals(checkConversions({ ...M, dataset_id: null }, good).state, "not_connected");
  assertEquals(checkConversions({ ...M, waba_id: null }, good).state, "not_connected");
  assertEquals(checkConversions(M, await checkMetaToken(missingKey)).state, "not_connected");
  assertEquals(checkConversions(M, await checkMetaToken(() => api(graph(wrongKey)))).state, "error");
  const adsOnly = await checkMetaToken(() => api(graph({
    "GET 900/permissions": () => ({ json: { data: ADS_PERMISSIONS.map((permission) => ({ permission, status: "granted" })) } }),
  })));
  assertStringIncludes(checkConversions(M, adsOnly).reason, "whatsapp_business_manage_events");
});

// ---------------------------------------------------------------------------
// WhatsApp and Anthropic
// ---------------------------------------------------------------------------
Deno.test("whatsapp: missing, wrong and valid", async () => {
  const wa = (fetchFn: typeof fetch) => (id: string) => new MetaCloudWhatsApp(TOKEN, "s", fetchFn).numberInfo(id);
  const reply = (status: number, body: unknown) => (() => Promise.resolve(new Response(JSON.stringify(body), { status }))) as typeof fetch;
  const ok = wa(reply(200, { display_phone_number: "+91 98000 00001", verified_name: "Shakti Foods" }));
  const no = wa(reply(401, { error: { code: 190, message: `Bad token ${TOKEN}` } }));
  const missing = await checkWhatsApp("444", { provider: "meta_cloud", missingSecrets: ["WHATSAPP_ACCESS_TOKEN"], numberInfo: ok });
  assertEquals(missing.state, "not_connected");
  assertEquals((await checkWhatsApp(null, { provider: "meta_cloud", missingSecrets: [], numberInfo: ok })).state, "not_connected");
  const wrong = await checkWhatsApp("444", { provider: "meta_cloud", missingSecrets: [], numberInfo: no });
  assertEquals(wrong.state, "error");
  assertFalse(wrong.reason.includes(TOKEN));
  assertEquals((await checkWhatsApp("444", { provider: "meta_cloud", missingSecrets: [], numberInfo: ok })).state, "connected");
  assertEquals((await checkWhatsApp("444", { provider: "sandbox", missingSecrets: [], numberInfo: ok })).sandbox, true);
});

Deno.test("anthropic: missing, wrong and valid", async () => {
  const missing = await checkAnthropic(false, () => Promise.reject(new Error("never called")), explainAiError);
  assertEquals(missing.state, "not_connected");
  const auth = new Anthropic.AuthenticationError(401, { type: "error" }, "invalid x-api-key", new Headers());
  const wrong = await checkAnthropic(true, () => Promise.reject(auth), explainAiError);
  assertEquals(wrong.state, "error");
  assertStringIncludes(wrong.reason, "refused the key");
  const valid = await checkAnthropic(true, () => Promise.resolve("claude-sonnet-5-5"), explainAiError);
  assertEquals(valid, { state: "connected", reason: "The key works for claude-sonnet-5-5" });
});

Deno.test("image service: missing, wrong and valid", async () => {
  const never = () => Promise.reject(new Error("never called"));
  assertEquals((await checkCreative("sandbox", false, never)).sandbox, true);
  assertEquals((await checkCreative("none", true, never)).state, "not_connected");
  assertEquals((await checkCreative("other", true, never)).state, "error");
  const missing = await checkCreative("bria", false, never);
  assertEquals(missing.state, "not_connected");
  assertStringIncludes(missing.reason, "BRIA_API_TOKEN");
  const answer = (status: number) => {
    const f = () => Promise.resolve(new Response(JSON.stringify({ status: "NOT_FOUND" }), { status }));
    return checkCreative("bria", true, () => new BriaImages("tok", { fetchFn: f as unknown as typeof fetch }).probe());
  };
  assertEquals((await answer(404)).state, "connected");
  const wrong = await answer(401);
  assertEquals(wrong.state, "error");
  assertStringIncludes(wrong.reason, "refused the key");
  assertEquals((await answer(503)).state, "error");
});

// ---------------------------------------------------------------------------
// Go-live test
// ---------------------------------------------------------------------------
const step = (r: { steps: { key: string; status: string; detail: string }[] }, key: string) => r.steps.find((s) => s.key === key)!;

Deno.test("go-live: everything is created paused, deleted, and nothing is ever switched on", async () => {
  const g = graph();
  const r = await goLiveTest(M, await checkMetaToken(() => api(g)), { testEventCode: "TEST123", now: new Date("2026-12-24T06:00:00Z") });
  assertEquals(r.steps.filter((s) => s.status !== "pass"), []);
  assert(r.ok && !r.sandbox);
  for (const kind of ["campaigns", "adsets", "ads"]) {
    const made = g.calls.filter((c) => c.path === `act_123/${kind}`);
    // Two ads: the image, and a carousel to see whether Meta takes one.
    assertEquals(made.map((c) => c.body?.status), Array(kind === "ads" ? 2 : 1).fill("PAUSED"), `${kind} is created paused`);
  }
  assertFalse(g.calls.some((c) => c.body?.status === "ACTIVE"), "nothing is ever active");
  assertStringIncludes(String(g.calls.find((c) => c.path === "act_123/adsets")?.body?.start_time), "2027-01-23");
  assert(g.calls.some((c) => c.method === "DELETE" && c.path === "101"));
  assertEquals(g.calls.find((c) => c.path === "777/events")?.body?.test_event_code, "TEST123");
});

Deno.test("go-live: a failed create leaves nothing, a failed delete says what to remove", async () => {
  const g = graph({ "POST act_123/ads": () => ({ status: 400, json: { error: { message: "Creative rejected", code: 100 } } }) });
  const r = await goLiveTest(M, await checkMetaToken(() => api(g)), { testEventCode: "TEST123" });
  assertEquals([step(r, "create").status, step(r, "delete").status, r.ok], ["fail", "skipped", false]);
  assert(g.calls.some((c) => c.method === "DELETE" && c.path === "101"), "the partial campaign is removed");
  const r2 = await goLiveTest(M, await checkMetaToken(() => api(graph({ "DELETE 101": () => ({ status: 500, json: { error: { message: "Down", code: 2 } } }) }))), { testEventCode: "TEST123" });
  assertEquals(step(r2, "delete").status, "fail");
  assertStringIncludes(step(r2, "delete").detail, "101");
});

Deno.test("go-live: a refused carousel is reported but does not hold up image ads", async () => {
  let n = 0;
  const g = graph({ "POST act_123/ads": () => ++n === 1 ? { json: { id: "900" } } : { status: 400, json: { error: { message: "Carousel not supported", code: 100 } } } });
  const r = await goLiveTest(M, await checkMetaToken(() => api(g)), { testEventCode: "TEST123" });
  assertEquals([step(r, "create").status, step(r, "carousel").status, r.ok], ["pass", "fail", true]);
  assertStringIncludes(step(r, "carousel").detail, "images only");
});

Deno.test("go-live: no key, no test code, or sandbox never counts as a pass", async () => {
  const none = await goLiveTest(M, await checkMetaToken(missingKey), { testEventCode: "TEST123" });
  assertFalse(none.ok);
  assertEquals(step(none, "create").status, "skipped");
  const g = graph();
  const noCode = await goLiveTest(M, await checkMetaToken(() => api(g)), { testEventCode: null });
  assertEquals(step(noCode, "conversion").status, "fail");
  assertFalse(g.calls.some((c) => c.path === "777/events"), "without a code no event is sent, or it would count as real");
  const sbx = await goLiveTest(M, await checkMetaToken(() => Promise.resolve(new SandboxAds())), { testEventCode: null });
  assert(sbx.ok && sbx.sandbox, "sandbox results are labelled");
  assertFalse(sbx.steps.some((s) => s.detail.includes("Meta received")), "and never claim Meta answered");
});

Deno.test("real conversions never carry a test event code", async () => {
  Deno.env.set("META_CAPI_TEST_EVENT_CODE", "TEST999");
  try {
    const g = graph();
    await new MetaMarketingApi(TOKEN, g.fetchFn).sendConversion("777", "888", {
      eventName: "LeadSubmitted", eventId: "e", eventTime: new Date(), ctwaClid: "c", valuePaise: null,
    });
    assertEquals(g.calls[0].body?.test_event_code, undefined);
  } finally {
    Deno.env.delete("META_CAPI_TEST_EVENT_CODE");
  }
});

// ---------------------------------------------------------------------------
// Never fake success, never leak
// ---------------------------------------------------------------------------
Deno.test("an unset provider is the sandbox on localhost only", () => {
  const keep = ["SUPABASE_URL", "META_ADS_PROVIDER", "WHATSAPP_PROVIDER"].map((k) => [k, Deno.env.get(k)] as const);
  try {
    Deno.env.delete("META_ADS_PROVIDER");
    Deno.env.delete("WHATSAPP_PROVIDER");
    for (const local of ["http://127.0.0.1:55421", "http://kong:8000"]) {
      Deno.env.set("SUPABASE_URL", local);
      assertFalse(isHosted());
      assertEquals([config.metaAdsProvider(), config.whatsappProvider()], ["sandbox", "sandbox"]);
    }
    Deno.env.set("SUPABASE_URL", "https://abcdefghijklmnop.supabase.co");
    assert(isHosted());
    assertEquals([config.metaAdsProvider(), config.whatsappProvider()], ["meta", "meta_cloud"]);
    Deno.env.set("META_ADS_PROVIDER", "sandbox");
    assertEquals(config.metaAdsProvider(), "sandbox", "an explicit choice still stands");
  } finally {
    for (const [k, v] of keep) v === undefined ? Deno.env.delete(k) : Deno.env.set(k, v);
  }
});

Deno.test("a placeholder left in a secret counts as not set", () => {
  try {
    for (const v of ["env(META_TEST_X)", "PASTE_HERE", "  ", " PASTE_HERE "]) {
      Deno.env.set("META_TEST_X", v);
      assertEquals(env("META_TEST_X"), "", v);
    }
    Deno.env.set("META_TEST_X", " real-value ");
    assertEquals(env("META_TEST_X"), "real-value");
  } finally {
    Deno.env.delete("META_TEST_X");
  }
});

Deno.test("tokens are redacted, and only META_ secrets can be referenced", () => {
  assertEquals(redactToken(`bad ${TOKEN}!`), "bad [token]!");
  assertEquals(redactToken("bad my-custom-token", "my-custom-token"), "bad [token]");
  for (const ref of ["SUPABASE_SERVICE_ROLE_KEY", "WORKER_SECRET"]) {
    let code = "";
    try {
      tokenFromRef(ref);
    } catch (e) {
      code = (e as AdsProviderError).code;
    }
    assertEquals(code, "invalid_token_ref");
  }
});

Deno.test("the test image is a real PNG of the right size", async () => {
  const png = await solidPng(1080, [255, 106, 31]);
  assertEquals([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const v = new DataView(png.buffer);
  assertEquals([v.getUint32(16), v.getUint32(20)], [1080, 1080]);
  // Inflate IDAT: one filter byte and 1080 RGB pixels per row.
  const len = v.getUint32(33);
  const raw = new Uint8Array(await new Response(new Blob([png.slice(41, 41 + len)]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
  assertEquals(raw.length, 1080 * (1 + 1080 * 3));
  assertEquals([...raw.subarray(0, 4)], [0, 255, 106, 31]);
});

// ---------------------------------------------------------------------------
// Purchase campaigns: Meta's pages disagree on the form, so Meta is asked
// ---------------------------------------------------------------------------
const refuse = (goal: string): Route => (body) =>
  body?.optimization_goal === goal ? { status: 400, json: { error: { message: `Invalid ${goal}`, code: 100 } } } : { json: { success: true } };

Deno.test("purchase goal: the payload names the sales objective, the dataset and the Purchase event", () => {
  assertEquals(goalFor({ pageId: "P" }), { objective: "OUTCOME_ENGAGEMENT", optimization_goal: "CONVERSATIONS", promoted_object: { page_id: "P" } });
  assertEquals(goalFor({ pageId: "P", purchase: { datasetId: "777", variant: "offsite" } }), {
    objective: "OUTCOME_SALES", optimization_goal: "OFFSITE_CONVERSIONS", promoted_object: { page_id: "P", pixel_id: "777", custom_event_type: "PURCHASE" },
  });
  assertEquals(goalFor({ pageId: "P", purchase: { datasetId: "777", variant: "messaging" } }), {
    objective: "OUTCOME_SALES", optimization_goal: "MESSAGING_PURCHASE_CONVERSION", promoted_object: { page_id: "P" },
  });
});

Deno.test("purchase check: validate-only, both forms tried, the empty campaign removed", async () => {
  for (const [bad, variant] of [["none", "offsite"], ["OFFSITE_CONVERSIONS", "messaging"]] as const) {
    const g = graph({ "POST act_123/adsets": refuse(bad) });
    const r = await purchaseCheck(M, await checkMetaToken(() => api(g)));
    assertEquals([r.ok, r.variant, r.sandbox], [true, variant, false]);
    const sets = g.calls.filter((c) => c.path === "act_123/adsets");
    assert(sets.every((c) => JSON.stringify(c.body?.execution_options) === '["validate_only"]' && c.body?.status === "PAUSED"), "ad sets are only validated");
    assertEquals(sets[0].body?.destination_type, "WHATSAPP");
    assertFalse(g.calls.some((c) => c.path === "act_123/ads" || c.body?.status === "ACTIVE"), "no ad is made");
    assertEquals(g.calls.at(-1)?.method, "DELETE");
  }
});

Deno.test("purchase check: refused forms, outages and missing keys are told apart", async () => {
  const no = graph({ "POST act_123/adsets": () => ({ status: 400, json: { error: { message: "Not eligible", code: 100 } } }) });
  const refused = await purchaseCheck(M, await checkMetaToken(() => api(no)));
  assertFalse(refused.ok);
  assertStringIncludes(refused.detail, "refused both forms");
  assert(no.calls.some((c) => c.method === "DELETE"), "still cleaned up");
  const down = graph({ "POST act_123/adsets": () => ({ status: 500, json: { error: { message: "Try later", code: 2 } } }) });
  const outage = await purchaseCheck(M, await checkMetaToken(() => api(down)));
  assertFalse(outage.ok);
  assertFalse(outage.detail.includes("refused both"), "an outage is not a refusal");
  assert(down.calls.some((c) => c.method === "DELETE"));
  assertFalse((await purchaseCheck(M, await checkMetaToken(missingKey))).ok);
  assertStringIncludes((await purchaseCheck({ ...M, dataset_id: null }, await checkMetaToken(() => api(graph())))).detail, "dataset");
});

Deno.test("purchase launch uses exactly the form that was checked", async () => {
  const strip = (b: Json | null) => {
    const { execution_options: _e, campaign_id: _c, name: _n, ...rest } = b!;
    return rest;
  };
  const checked = graph();
  await purchaseCheck(M, await checkMetaToken(() => api(checked)), new Date("2026-12-24T06:00:00Z"));
  const launched = graph();
  await (await api(launched)).createCampaign({
    adCampaignId: crypto.randomUUID(), adAccountId: "act_123", pageId: "555", whatsappDisplayNumber: null, name: "n", city: "Indore", latitude: 22.7196,
    longitude: 75.8577, radiusKm: 10, dailyBudgetPaise: 50_000, startsOn: "2027-01-23", endsOn: "2027-01-24", headline: "h", body: "b", imageHashes: ["H"],
    prefilledText: "p", allPaused: true, purchase: { datasetId: "777", variant: "offsite" },
  });
  const set = (g: ReturnType<typeof graph>) => strip(g.calls.find((c) => c.path === "act_123/adsets")!.body);
  assertEquals(set(launched), set(checked));
  assertEquals(launched.calls.find((c) => c.path === "act_123/campaigns")?.body?.objective, "OUTCOME_SALES");
});
