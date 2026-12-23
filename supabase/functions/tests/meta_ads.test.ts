import { assert, assertEquals, assertRejects, assertThrows } from "jsr:@std/assert@1";
import { aggregateInsights, conversionPayload, graphError, extraStoryFor, linkDataFor, MetaMarketingApi, reviewOf, targetingFor } from "../_shared/ads/meta.ts";
import { paiseToRupeeString, rupeeStringToPaise, shouldUpdateSpendCap, SPEND_CAP_MIN_INTERVAL_MS } from "../_shared/ads/money.ts";
import { lastDaysIst, locate, UnknownCityError } from "../_shared/ads/location.ts";
import { AdsProviderError, SandboxAds } from "../_shared/ads/provider.ts";
import { questionsFor } from "../_shared/ads/fill.ts";

// A fake Graph API: answers by "METHOD path" and records every call.
type Route = (body: Record<string, unknown> | null, url: URL) => { status?: number; json: unknown };
function fakeGraph(routes: Record<string, Route>) {
  const calls: { method: string; path: string; body: Record<string, unknown> | null; url: URL }[] = [];
  const fetchFn = (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const path = url.pathname.replace(/^\/v\d+\.\d+\//, "");
    const body = init?.body instanceof FormData ? Object.fromEntries(init.body.entries()) : init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method, path, body, url });
    const route = routes[`${method} ${path}`];
    const out = route ? route(body, url) : { status: 404, json: { error: { message: `no route ${method} ${path}`, code: 100 } } };
    return Promise.resolve(new Response(JSON.stringify(out.json), { status: out.status ?? 200 }));
  };
  return { calls, fetchFn: fetchFn as typeof fetch };
}

const SPEC = {
  adCampaignId: "6f1c2a8e-0000-4000-8000-000000000001", adAccountId: "act_123", pageId: "PAGE1", whatsappDisplayNumber: null,
  name: "Ads · Bhopal", city: "Bhopal", latitude: 23.2599, longitude: 77.4126, radiusKm: 20, dailyBudgetPaise: 150_000,
  startsOn: "2020-01-01", endsOn: "2099-12-31", headline: "Distributor rates", body: "Better margins",
  imageHashes: ["HASH_A", "HASH_B"], prefilledText: "Hi, please send me rates and offers",
};

// ---------------------------------------------------------------------------
// Money
// ---------------------------------------------------------------------------
Deno.test("Meta's rupee strings become paise without float error", () => {
  assertEquals(rupeeStringToPaise("123.45"), 12345);
  assertEquals(rupeeStringToPaise("0.1"), 10);
  assertEquals(rupeeStringToPaise("1408.66"), 140866);
  assertEquals(rupeeStringToPaise("10"), 1000);
  assertEquals(rupeeStringToPaise("2.005"), 201);
  assertEquals(rupeeStringToPaise(null), 0);
  assertThrows(() => rupeeStringToPaise("1,000"));
  assertEquals(paiseToRupeeString(123456), "1234.56");
  assertEquals(paiseToRupeeString(5), "0.05");
});

Deno.test("spend cap: stopping always goes through, other changes respect Meta's daily limit", () => {
  const now = new Date("2026-12-01T10:00:00Z");
  const base = { amountSpentPaise: 500_000, dailyBudgetsPaise: 200_000, now };
  assertEquals(shouldUpdateSpendCap({ ...base, currentCapPaise: null, targetCapPaise: 900_000, lastSetAt: null }).reason, "no_cap");
  // Wallet used up: stop even right after a change.
  assertEquals(shouldUpdateSpendCap({ ...base, currentCapPaise: 900_000, targetCapPaise: 500_000, lastSetAt: now }).reason, "stop");
  // Small drift is ignored.
  assertEquals(shouldUpdateSpendCap({ ...base, currentCapPaise: 900_000, targetCapPaise: 880_000, lastSetAt: null }).update, false);
  // A top-up raises the cap, but not twice within the interval.
  const recent = new Date(now.getTime() - SPEND_CAP_MIN_INTERVAL_MS / 2);
  assertEquals(shouldUpdateSpendCap({ ...base, currentCapPaise: 900_000, targetCapPaise: 3_000_000, lastSetAt: recent }).reason, "rate_limited");
  const old = new Date(now.getTime() - SPEND_CAP_MIN_INTERVAL_MS - 1);
  assertEquals(shouldUpdateSpendCap({ ...base, currentCapPaise: 900_000, targetCapPaise: 3_000_000, lastSetAt: old }).reason, "raise");
  // Hourly syncs over a day stay under 10 changes.
  let changes = 0, last: Date | null = null, cap = 900_000;
  for (let h = 0; h < 24; h++) {
    const t = new Date(now.getTime() + h * 3_600_000);
    const target = h % 2 ? 3_000_000 : 1_000_000;
    const d = shouldUpdateSpendCap({ ...base, now: t, currentCapPaise: cap, targetCapPaise: target, lastSetAt: last });
    if (d.update) {
      changes++;
      cap = target;
      last = t;
    }
  }
  assert(changes <= 10, `${changes} changes in a day`);
});

// ---------------------------------------------------------------------------
// Payload shapes
// ---------------------------------------------------------------------------
Deno.test("targeting is a kilometre radius around the city centre, clamped to Meta's 1-80 km", () => {
  const t = targetingFor({ latitude: 23.2599, longitude: 77.4126, radiusKm: 200 }) as {
    geo_locations: { custom_locations: { radius: number; distance_unit: string }[] };
  };
  assertEquals(t.geo_locations.custom_locations[0].radius, 80);
  assertEquals(t.geo_locations.custom_locations[0].distance_unit, "kilometer");
});

Deno.test("the creative's WhatsApp button fills in the template's message, consent line included", () => {
  const d = linkDataFor(SPEC, "HASH_A") as {
    call_to_action: { type: string };
    page_welcome_message: { text_format: { message: { autofill_message: { content: string } } } };
  };
  assertEquals(d.call_to_action.type, "WHATSAPP_MESSAGE");
  assertEquals(d.page_welcome_message.text_format.message.autofill_message.content, SPEC.prefilledText);
});

Deno.test("ad level insights add up per campaign and day, with conversations from the messaging action", () => {
  const rows = aggregateInsights([
    { campaign_id: "C1", ad_id: "A1", date_start: "2026-11-29", spend: "800.50", impressions: "1000", clicks: "20",
      actions: [{ action_type: "onsite_conversion.messaging_conversation_started_7d", value: "4" }, { action_type: "link_click", value: "20" }] },
    { campaign_id: "C1", ad_id: "A2", date_start: "2026-11-29", spend: "608.16", impressions: "700", clicks: "9",
      actions: [{ action_type: "onsite_conversion.messaging_conversation_started_7d", value: "3" }] },
    { campaign_id: "C1", ad_id: "A1", date_start: "2026-11-30", spend: "10", impressions: "5", clicks: "0" },
  ]);
  assertEquals(rows.length, 2);
  assertEquals(rows[0].spendPaise, 140866);
  assertEquals(rows[0].conversationsStarted, 7);
  assertEquals(rows[0].perAd.A2, { spend_paise: 60816, conversations: 3 });
  assertEquals(rows[1].spendPaise, 1000);
});

Deno.test("review: all ads rejected rejects the campaign, with Meta's reasons", () => {
  assertEquals(reviewOf([]).status, "in_review");
  assertEquals(reviewOf([{ effective_status: "PENDING_REVIEW" }]).status, "in_review");
  assertEquals(reviewOf([{ effective_status: "ACTIVE" }, { effective_status: "PENDING_REVIEW" }]).status, "approved");
  assertEquals(reviewOf([{ effective_status: "ACTIVE" }, { effective_status: "DISAPPROVED" }]).status, "with_issues");
  const r = reviewOf([{ effective_status: "DISAPPROVED", ad_review_feedback: { global: { TEXT: "Too much text in the image" } } }]);
  assertEquals(r, { status: "rejected", reason: "Too much text in the image" });
});

Deno.test("Graph errors: throttling retries, a bad token does not", () => {
  assert(graphError(400, { error: { code: 613, error_subcode: 1487742, message: "Too many calls" } }).retryable);
  assert(graphError(400, { error: { code: 80004, message: "BUC" } }).retryable);
  assert(graphError(503, {}).retryable);
  const token = graphError(400, { error: { code: 190, error_subcode: 463, message: "expired" } });
  assertEquals(token.code, "token_invalid");
  assert(!token.retryable);
  assert(!graphError(400, { error: { code: 100, message: "Invalid parameter" } }).retryable);
});

// ---------------------------------------------------------------------------
// The client against a fake Graph API
// ---------------------------------------------------------------------------
Deno.test("create: paused campaign, WhatsApp ad set in paise, one ad per image", async () => {
  let n = 0;
  const g = fakeGraph({
    "POST act_123/campaigns": () => ({ json: { id: "CMP" } }),
    "POST act_123/adsets": () => ({ json: { id: "SET" } }),
    "POST act_123/adcreatives": () => ({ json: { id: `CR${++n}` } }),
    "POST act_123/ads": (b) => ({ json: { id: `AD-${(b!.creative as { creative_id: string }).creative_id}` } }),
  });
  const api = new MetaMarketingApi("tok", g.fetchFn);
  const out = await api.createCampaign(SPEC);
  assertEquals(out, {
    metaCampaignId: "CMP",
    metaAdsetId: "SET",
    ads: [{ metaAdId: "AD-CR1", label: "Creative A" }, { metaAdId: "AD-CR2", label: "Creative B" }],
  });
  const campaign = g.calls[0].body!;
  assertEquals(campaign.objective, "OUTCOME_ENGAGEMENT");
  assertEquals(campaign.status, "PAUSED");
  assertEquals(campaign.is_adset_budget_sharing_enabled, false);
  const adset = g.calls[1].body!;
  assertEquals(adset.daily_budget, 150_000);
  assertEquals(adset.destination_type, "WHATSAPP");
  assertEquals(adset.optimization_goal, "CONVERSATIONS");
  assertEquals(adset.promoted_object, { page_id: "PAGE1" });
  assertEquals(adset.end_time, "2099-12-31T23:59:59+0530");
  assertEquals(adset.start_time, undefined, "a start date already past is not sent");
  assert(g.calls.every((c) => c.url.searchParams.get("access_token") === null), "the token never goes in the URL");
});

// Video and carousel run beside the images and can never sink them.
const EXTRAS = [
  { kind: "video" as const, videoId: "VID", thumbHash: "TH" },
  { kind: "carousel" as const, cards: ["Oil", "Atta", "Rice"].map((title, i) => ({ title, imageHash: `C${i}` })) },
];

Deno.test("video and carousel carry the same button and the same consent message as an image", () => {
  const image = linkDataFor(SPEC, "H");
  const video = extraStoryFor(SPEC, EXTRAS[0]).video_data as Record<string, unknown>;
  const cards = extraStoryFor(SPEC, EXTRAS[1]).link_data as Record<string, unknown> & { child_attachments: Record<string, unknown>[] };
  assertEquals([video.video_id, video.image_hash, video.title], ["VID", "TH", SPEC.headline]);
  assertEquals(video.page_welcome_message, image.page_welcome_message);
  assertEquals(cards.page_welcome_message, image.page_welcome_message);
  assertEquals(cards.child_attachments.map((c) => [c.name, c.image_hash, c.call_to_action]), ["Oil", "Atta", "Rice"].map((t, i) => [t, `C${i}`, image.call_to_action]));
  assert(cards.child_attachments.every((c) => c.link));
});

Deno.test("Meta refuses the carousel: the images and video still launch and the reason is kept", async () => {
  let n = 0;
  const routes = (code: number) => ({
    "POST act_123/campaigns": () => ({ json: { id: "CMP" } }),
    "POST act_123/adsets": () => ({ json: { id: "SET" } }),
    "POST act_123/adcreatives": (b: Record<string, unknown> | null) => JSON.stringify(b).includes("child_attachments")
      ? { status: 400, json: { error: { code, message: "Carousel is not available" } } }
      : { json: { id: `CR${++n}` } },
    "POST act_123/ads": () => ({ json: { id: `AD${n}` } }),
    "DELETE CMP": () => ({ json: { success: true } }),
  });
  const out = await new MetaMarketingApi("tok", fakeGraph(routes(100)).fetchFn).createCampaign({ ...SPEC, extras: EXTRAS });
  assertEquals(out.ads.map((a) => [a.label, a.extra]), [["Creative A", undefined], ["Creative B", undefined], ["Creative C", 0]]);
  assertEquals(out.refused?.map((r) => r.extra), [1]);
  // A lost token or a busy Meta is not a refusal: the launch fails, cleans up and is tried again.
  for (const code of [190, 2]) {
    const g = fakeGraph(routes(code));
    await assertRejects(() => new MetaMarketingApi("tok", g.fetchFn).createCampaign({ ...SPEC, extras: EXTRAS }), AdsProviderError);
    assertEquals(g.calls.at(-1)!.method, "DELETE");
  }
});

Deno.test("a video is uploaded as a file and used only once Meta has processed it", async () => {
  let status: unknown = { video_status: "processing" };
  const g = fakeGraph({ "POST act_123/advideos": () => ({ json: { id: "V1" } }), "GET V1": () => ({ json: { status } }) });
  const api = new MetaMarketingApi("tok", g.fetchFn);
  assertEquals(await api.uploadVideo("act_123", new Uint8Array([1, 2, 3]), "a.mp4"), "V1");
  assert(g.calls[0].body!.source instanceof File);
  const states = [];
  for (status of [{ video_status: "processing" }, { video_status: "ready" }, { video_status: "error" }, undefined]) states.push((await api.videoStatus("V1")).state);
  assertEquals(states, ["processing", "ready", "failed", "processing"]);
});

Deno.test("create: a failure half way deletes what was made, so a retry starts clean", async () => {
  const g = fakeGraph({
    "POST act_123/campaigns": () => ({ json: { id: "CMP" } }),
    "POST act_123/adsets": () => ({ status: 400, json: { error: { code: 100, message: "Invalid targeting" } } }),
    "DELETE CMP": () => ({ json: { success: true } }),
  });
  const api = new MetaMarketingApi("tok", g.fetchFn);
  await assertRejects(() => api.createCampaign(SPEC), AdsProviderError, "Invalid targeting");
  assertEquals(g.calls.map((c) => `${c.method} ${c.path}`), ["POST act_123/campaigns", "POST act_123/adsets", "DELETE CMP"]);
});

Deno.test("create: a template without images is refused before anything is made", async () => {
  const g = fakeGraph({});
  await assertRejects(() => new MetaMarketingApi("tok", g.fetchFn).createCampaign({ ...SPEC, imageHashes: [] }), AdsProviderError, "no image");
  assertEquals(g.calls.length, 0);
});

Deno.test("updateAdset sends only what changed", async () => {
  const g = fakeGraph({
    "GET SET": () => ({
      json: {
        daily_budget: "150000",
        end_time: "2099-12-31T23:59:59+0530",
        targeting: { geo_locations: { custom_locations: [{ radius: 20 }] } },
      },
    }),
    "POST SET": () => ({ json: { success: true } }),
  });
  const api = new MetaMarketingApi("tok", g.fetchFn);
  await api.updateAdset("SET", { dailyBudgetPaise: 150_000, endsOn: "2099-12-31", radiusKm: 20, latitude: 23.2, longitude: 77.4 });
  assertEquals(g.calls.length, 1, "nothing changed, nothing sent");
  await api.updateAdset("SET", { dailyBudgetPaise: 200_000, endsOn: "2099-12-31", radiusKm: 20, latitude: 23.2, longitude: 77.4 });
  assertEquals(g.calls[2].body, { daily_budget: 200_000 });
});

Deno.test("insights: pages through results and reports days without delivery as zero", async () => {
  const g = fakeGraph({
    "GET act_123/insights": () => ({
      json: {
        data: [{ campaign_id: "C1", ad_id: "A1", date_start: "2026-11-29", spend: "100", impressions: "1", clicks: "0" }],
        paging: { next: "https://graph.facebook.com/v27.0/act_123/insights_page2" },
      },
    }),
    "GET act_123/insights_page2": () => ({
      json: { data: [{ campaign_id: "C1", ad_id: "A2", date_start: "2026-11-29", spend: "50", impressions: "1", clicks: "0" }] },
    }),
  });
  const rows = await new MetaMarketingApi("tok", g.fetchFn)
    .insights("act_123", [{ metaCampaignId: "C1", dailyBudgetPaise: 0 }], ["2026-11-29", "2026-11-30"]);
  assertEquals(rows.find((r) => r.day === "2026-11-29")?.spendPaise, 15000);
  assertEquals(rows.find((r) => r.day === "2026-11-30")?.spendPaise, 0);
  const q = g.calls[0].url.searchParams;
  assertEquals(q.get("level"), "ad");
  assertEquals(q.get("time_increment"), "1");
  assertEquals(JSON.parse(q.get("time_range")!), { since: "2026-11-29", until: "2026-11-30" });
});

Deno.test("spend cap: written in rupees, read back, and a unit mismatch is an error, not a guess", async () => {
  let cap = "0";
  const g = fakeGraph({
    "POST act_123": (b) => {
      cap = String(Math.round(Number(b!.spend_cap) * 100));
      return { json: { success: true } };
    },
    "GET act_123": () => ({ json: { amount_spent: "500000", spend_cap: cap, currency: "INR", timezone_name: "Asia/Kolkata", account_status: 1 } }),
  });
  const api = new MetaMarketingApi("tok", g.fetchFn);
  await api.setSpendCap("act_123", 1_400_000);
  assertEquals(g.calls[0].body, { spend_cap: "14000.00" });

  const wrongUnits = fakeGraph({
    "POST act_123": () => ({ json: { success: true } }),
    "GET act_123": () => ({ json: { amount_spent: "5000", spend_cap: "14000", currency: "INR", account_status: 1 } }),
  });
  await assertRejects(() => new MetaMarketingApi("tok", wrongUnits.fetchFn).setSpendCap("act_123", 1_400_000), AdsProviderError, "units");
});

Deno.test("health flags an account that is not INR or not on Indian time", async () => {
  const g = fakeGraph({
    "GET act_123": () => ({ json: { name: "Shakti", account_status: 1, currency: "USD", timezone_name: "America/Los_Angeles" } }),
    "GET PAGE1": () => ({ json: { name: "Shakti Foods" } }),
  });
  const h = await new MetaMarketingApi("tok", g.fetchFn).health("act_123", "PAGE1");
  assertEquals(h.ok, false);
  assertEquals(h.checks.filter((c) => !c.ok).map((c) => c.key), ["currency", "timezone"]);
});

// ---------------------------------------------------------------------------
// Location and days
// ---------------------------------------------------------------------------
Deno.test("location: the campaign's own point, else the city's centre, else a clear error", () => {
  assertEquals(locate({ city: "X", latitude: "22.1", longitude: "75.2" }), { latitude: 22.1, longitude: 75.2 });
  const mumbai = locate({ city: "bombay", latitude: null, longitude: null });
  assert(Math.abs(mumbai.latitude - 19.076) < 0.01);
  assertThrows(() => locate({ city: "Atlantis", latitude: null, longitude: null }), UnknownCityError);
});

Deno.test("the sync's days are Indian dates, oldest first", () => {
  // 20:00 UTC is already the next day in India.
  assertEquals(lastDaysIst(3, new Date("2026-11-29T20:00:00Z")), ["2026-11-28", "2026-11-29", "2026-11-30"]);
});

// ---------------------------------------------------------------------------
// Conversions API for business messaging
// ---------------------------------------------------------------------------
const PURCHASE = {
  eventName: "Purchase" as const,
  eventId: "order:7d1f",
  eventTime: new Date("2026-11-30T06:30:00Z"),
  ctwaClid: "ARAkLkA8rmlFeiCktEJQ-QTwRiyYHAFDLMNDBH0CD3qpjd0HR4irJ6LEkR7JwFF4XvnO2E4Nx0-eM-GABDLOPaOdRMv-_zfUQ2a",
  valuePaise: 1_234_550,
};

Deno.test("a WhatsApp conversion carries the click id, the WABA and the value in rupees", () => {
  const body = conversionPayload("1029384756", PURCHASE) as { data: Record<string, unknown>[]; test_event_code?: string };
  assertEquals(body.data.length, 1);
  const e = body.data[0];
  assertEquals(e.event_name, "Purchase");
  assertEquals(e.event_time, 1796020200);
  assertEquals(e.event_id, "order:7d1f");
  assertEquals(e.action_source, "business_messaging");
  assertEquals(e.messaging_channel, "whatsapp");
  assertEquals(e.user_data, { whatsapp_business_account_id: "1029384756", ctwa_clid: PURCHASE.ctwaClid }, "the click id is not hashed");
  assertEquals(e.custom_data, { currency: "INR", value: 12345.5 });
  assertEquals(body.test_event_code, undefined);
  const lead = conversionPayload("1029384756", { ...PURCHASE, eventName: "LeadSubmitted", valuePaise: null }, "TEST123") as {
    data: Record<string, unknown>[];
    test_event_code?: string;
  };
  assertEquals(lead.data[0].custom_data, undefined, "no value on a lead event");
  assertEquals(lead.test_event_code, "TEST123");
});

Deno.test("sendConversion posts to the dataset and fails loudly when Meta receives nothing", async () => {
  const g = fakeGraph({
    "POST 987654/events": () => ({ json: { events_received: 1, messages: [], fbtrace_id: "AbC" } }),
    "POST 111111/events": () => ({ json: { events_received: 0, messages: ["?"] } }),
    "POST 222222/events": () => ({
      status: 400,
      json: { error: { message: "Invalid event type for messaging event", type: "OAuthException", code: 100, error_subcode: 2804066 } },
    }),
  });
  const api = new MetaMarketingApi("TOKEN", g.fetchFn);
  assertEquals(await api.sendConversion("987654", "1029384756", PURCHASE), { eventsReceived: 1, fbtraceId: "AbC" });
  assertEquals(g.calls[0].body?.data && (g.calls[0].body.data as Record<string, unknown>[])[0].event_id, "order:7d1f");
  await assertRejects(() => api.sendConversion("111111", "1029384756", PURCHASE), AdsProviderError, "Meta received no event");
  const err = await assertRejects(() => api.sendConversion("222222", "1029384756", PURCHASE), AdsProviderError);
  assertEquals(err.retryable, false, "a rejected event is not retried");
  await assertRejects(() => api.sendConversion("act_1", "1029384756", PURCHASE), AdsProviderError, "Bad dataset id");
});

Deno.test("the sandbox accepts conversions without a network", async () => {
  const s = new SandboxAds();
  assertEquals((await s.sendConversion("1", "2", PURCHASE)).eventsReceived, 1);
  assertEquals(s.calls.at(-1)?.op, "sendConversion");
});

// ---------------------------------------------------------------------------
// Greeting and age (Meta docs checked 2026-12-24, v27.0)
// ---------------------------------------------------------------------------
type Greeting = { page_welcome_message: { text_format: { customer_action_type: string; message: Record<string, unknown> } } };

Deno.test("greeting: a prefilled message or tappable questions, never both", () => {
  const filled = (linkDataFor(SPEC, "H") as unknown as Greeting).page_welcome_message.text_format;
  assertEquals(filled.customer_action_type, "autofill_message");
  assertEquals("ice_breakers" in filled.message, false);
  const asked = (linkDataFor({ ...SPEC, questions: ["Send me rates and offers", "Minimum order?", "Delivery?", "A fourth"] }, "H") as unknown as Greeting)
    .page_welcome_message.text_format;
  assertEquals(asked.customer_action_type, "ice_breakers");
  assertEquals(asked.message.ice_breakers, [{ title: "Send me rates and offers" }, { title: "Minimum order?" }, { title: "Delivery?" }]);
  assertEquals("autofill_message" in asked.message, false);
});

Deno.test("greeting: questions follow the ad's language and only when the template uses them", () => {
  const t = {
    headline: "h", body: "b", prefilled_text: "p", languages: ["en"], greeting: "questions", quick_replies: ["Send me rates and offers"],
    variants: { hi: { headline: "h", body: "b", prefilled_text: "p", quick_replies: ["Rates: send me rates and offers"] }, hinglish: { headline: "h", body: "b", prefilled_text: "p" } },
  };
  assertEquals(questionsFor(t, "hi"), ["Rates: send me rates and offers"]);
  assertEquals(questionsFor(t, "hinglish"), ["Send me rates and offers"]);
  assertEquals(questionsFor({ ...t, greeting: "prefilled" }, "en"), []);
  assertEquals(questionsFor({ ...t, greeting: undefined }, "en"), []);
});

Deno.test("targeting uses the template's age, never below 18", () => {
  const at = { latitude: 23.2, longitude: 77.4, radiusKm: 10 };
  assertEquals(targetingFor({ ...at, ageMin: 25 }).age_min, 25);
  assertEquals(targetingFor(at).age_min, 21);
  assertEquals(targetingFor({ ...at, ageMin: 13 }).age_min, 18);
  assertEquals(targetingFor({ ...at, ageMin: 90 }).age_min, 65);
});

Deno.test("an ad set gets a changed age even when its radius is the same", async () => {
  const adset = (age: number) => fakeGraph({
    "GET SET1": () => ({ json: { daily_budget: "50000", targeting: { age_min: age, geo_locations: { custom_locations: [{ radius: 10 }] } } } }),
    "POST SET1": () => ({ json: { success: true } }),
  });
  const change = { dailyBudgetPaise: 50000, endsOn: null, radiusKm: 10, latitude: 23.2, longitude: 77.4, ageMin: 25 };
  const old = adset(21);
  await new MetaMarketingApi("tok", old.fetchFn).updateAdset("SET1", change);
  assertEquals((old.calls.at(-1)?.body?.targeting as Record<string, unknown>).age_min, 25);
  const same = adset(25);
  await new MetaMarketingApi("tok", same.fetchFn).updateAdset("SET1", change);
  assertEquals(same.calls.filter((c) => c.method === "POST").length, 0, "nothing to change, nothing sent");
});

Deno.test("sandbox spend is split over the campaign's real ads and adds up", async () => {
  const [d] = await new SandboxAds().insights("act_1", [{ metaCampaignId: "c", dailyBudgetPaise: 100_000, adIds: ["x", "y", "z"] }], ["2026-12-20"]);
  assertEquals(Object.keys(d.perAd), ["x", "y", "z"]);
  assertEquals(Object.values(d.perAd).reduce((s, a) => s + a.spend_paise, 0), d.spendPaise);
  assertEquals(Object.values(d.perAd).reduce((s, a) => s + a.conversations, 0), d.conversationsStarted);
});
