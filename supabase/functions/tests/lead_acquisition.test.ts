import { assert, assertEquals, assertRejects, assertThrows } from "jsr:@std/assert@1";
import { buildMetaInboundPayload, parseMetaInbound, parseReferral } from "../_shared/channel/meta_format.ts";
import { budgetShortfall, chargesFor, revisionDelta, spendCapFor } from "../_shared/ads/money.ts";
import { AdsProviderError, getAdsProvider, SandboxAds, tokenFromRef } from "../_shared/ads/provider.ts";

const dir = new URL("./fixtures/", import.meta.url);
const read = (f: string) => Deno.readTextFileSync(new URL(f, dir)).replace(/\r\n/g, "\n");

// ---------------------------------------------------------------------------
// Click to WhatsApp referral parsing
// ---------------------------------------------------------------------------
Deno.test("parses the referral on a message from a Click to WhatsApp ad", () => {
  const [ad] = parseMetaInbound(JSON.parse(read("meta_inbound_ctwa.json")));
  assertEquals(ad.body, "Hi, please send me distributor rates and offers");
  assertEquals(ad.referral?.source_id, "120211234567890123");
  assertEquals(ad.referral?.source_type, "ad");
  assertEquals(ad.referral?.headline, "Distributor rates on Shakti masala");
  assert(ad.referral?.ctwa_clid?.startsWith("ARAkLkA8"));
});

Deno.test("parses a boosted post referral and drops empty fields", () => {
  const [, post] = parseMetaInbound(JSON.parse(read("meta_inbound_ctwa.json")));
  assertEquals(post.referral?.source_type, "post");
  assertEquals(post.referral?.headline, null);
  assertEquals(post.referral?.ctwa_clid, null);
});

Deno.test("a message without a referral has none", () => {
  const [m] = parseMetaInbound(JSON.parse(read("meta_inbound_text.json")));
  assertEquals(m.referral, null);
  assertEquals(parseReferral({}), null);
  assertEquals(parseReferral("nonsense"), null);
});

Deno.test("long referral fields are trimmed", () => {
  const r = parseReferral({ source_id: "1", headline: "x".repeat(500), body: "y".repeat(5000) });
  assertEquals(r?.headline?.length, 200);
  assertEquals(r?.body?.length, 1000);
});

Deno.test("the simulator builds a payload with a referral that parses back", () => {
  const payload = buildMetaInboundPayload({
    phoneNumberId: "sandbox-shakti-001",
    from: "919800000123",
    providerMessageId: "wamid.SIM-1",
    text: "Hi, please send me rates and offers",
    referral: { source_id: "AD-1", source_type: "ad", headline: "Rates", ctwa_clid: "CLID" },
  });
  const [m] = parseMetaInbound(payload);
  assertEquals(m.referral?.source_id, "AD-1");
  assertEquals(m.referral?.ctwa_clid, "CLID");
});

// ---------------------------------------------------------------------------
// Wallet arithmetic (must match 20261201000300_ad_wallet.sql)
// ---------------------------------------------------------------------------
Deno.test("charges: spend plus 12% fee plus 18% GST on the fee", () => {
  assertEquals(chargesFor(50000), { spend: 50000, fee: 6000, gst: 1080, total: 57080 });
  assertEquals(chargesFor(0).total, 0);
  // rounding half up in paise
  assertEquals(chargesFor(4).fee, 0);
  assertEquals(chargesFor(5).fee, 1);
});

Deno.test("revisions charge only the difference, up or down", () => {
  assertEquals(revisionDelta(50000, 80000).total, 91328 - 57080);
  assertEquals(revisionDelta(80000, 30000).total, 34248 - 91328);
  // A chain of revisions always sums to the charges for the latest figure.
  const figures = [0, 50000, 80000, 30000, 30001, 99999];
  let total = 0;
  for (let i = 1; i < figures.length; i++) total += revisionDelta(figures[i - 1], figures[i]).total;
  assertEquals(total, chargesFor(99999).total);
});

Deno.test("spend cap is lifetime spent plus what the wallet holds above the threshold", () => {
  assertEquals(spendCapFor(5_000_000, 1_000_000, 100_000), 5_900_000);
  // Below the threshold the cap equals what is already spent: the account stops.
  assertEquals(spendCapFor(5_000_000, 50_000, 100_000), 5_000_000);
});

Deno.test("budget guard needs 1.75 days of budgets above the threshold", () => {
  assertEquals(budgetShortfall(0, 100_000, 1_000_000, 100_000), 0);
  assertEquals(budgetShortfall(100_000, 600_000, 1_000_000, 100_000), 1_225_000 - 900_000);
  assertEquals(budgetShortfall(0, 100_000, 100_000, 100_000), 175_000);
});

// ---------------------------------------------------------------------------
// Sandbox ads provider
// ---------------------------------------------------------------------------
const SPEC = {
  adCampaignId: "6f1c2a8e-0000-4000-8000-000000000001", adAccountId: "act_1", pageId: "P", whatsappDisplayNumber: null,
  name: "Bhopal", city: "Bhopal", latitude: 23.2599, longitude: 77.4126, radiusKm: 15, dailyBudgetPaise: 100_000,
  startsOn: "2026-12-01", endsOn: null, headline: "h", body: "b", imageHashes: [], prefilledText: "Hi, send me rates and offers",
};

Deno.test("sandbox insights are deterministic and within 60-120% of budget", async () => {
  const ads = new SandboxAds();
  const days = ["2026-11-20", "2026-11-21", "2026-11-22"];
  const refs = [{ metaCampaignId: "sbx-cmp-1", dailyBudgetPaise: 100_000 }];
  const a = await ads.insights("act_1", refs, days);
  const b = await ads.insights("act_1", refs, days);
  assertEquals(a, b);
  assertEquals(a.length, 3);
  for (const d of a) {
    assert(d.spendPaise >= 60_000 && d.spendPaise <= 120_000, `spend ${d.spendPaise}`);
    const perAd = Object.values(d.perAd);
    assertEquals(perAd.reduce((s, x) => s + x.spend_paise, 0), d.spendPaise);
    assertEquals(perAd.reduce((s, x) => s + x.conversations, 0), d.conversationsStarted);
  }
});

Deno.test("sandbox creates a campaign whose ad ids match its insights", async () => {
  const ads = new SandboxAds();
  const created = await ads.createCampaign(SPEC);
  assertEquals(created.ads.length, 2);
  const [day] = await ads.insights("act_1", [{ metaCampaignId: created.metaCampaignId, dailyBudgetPaise: 100_000 }], ["2026-12-02"]);
  assertEquals(Object.keys(day.perAd).sort(), created.ads.map((x) => x.metaAdId).sort());
  await ads.setSpendCap("act_1", 900_000);
  assertEquals(ads.spendCapOf("act_1"), 900_000);
  assertEquals((await ads.account("act_1")).spendCapPaise, 900_000);
  assertEquals(ads.calls.map((c) => c.op), ["createCampaign", "setSpendCap"]);
});

Deno.test("the provider follows META_ADS_PROVIDER and only reads META_* token secrets", async () => {
  const prev = Deno.env.get("META_ADS_PROVIDER");
  const prevToken = Deno.env.get("META_SYSTEM_USER_TOKEN");
  try {
    Deno.env.set("META_ADS_PROVIDER", "sandbox");
    assertEquals((await getAdsProvider()).name, "sandbox");
    Deno.env.set("META_ADS_PROVIDER", "meta");
    Deno.env.delete("META_SYSTEM_USER_TOKEN");
    await assertRejects(() => getAdsProvider(), AdsProviderError, "not set");
    Deno.env.set("META_SYSTEM_USER_TOKEN", "test-token");
    assertEquals((await getAdsProvider()).name, "meta");
    assertThrows(() => tokenFromRef("SUPABASE_SERVICE_ROLE_KEY"), AdsProviderError, "not allowed");
    assertThrows(() => tokenFromRef("WORKER_SECRET"), AdsProviderError, "not allowed");
  } finally {
    if (prev === undefined) Deno.env.delete("META_ADS_PROVIDER");
    else Deno.env.set("META_ADS_PROVIDER", prev);
    if (prevToken === undefined) Deno.env.delete("META_SYSTEM_USER_TOKEN");
    else Deno.env.set("META_SYSTEM_USER_TOKEN", prevToken);
  }
});
