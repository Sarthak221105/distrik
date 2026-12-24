import { assert, assertEquals, assertRejects, assertStringIncludes } from "jsr:@std/assert@1";
import { type Action, type AdNumbers, type AutopilotInput, binomialAtMost, type CampaignNumbers, clearlyWorse, decide, levelFor, type Trends, trendWeeks } from "../_shared/ads/autopilot.ts";
import { adReviews, MetaMarketingApi, reviewOfAd } from "../_shared/ads/meta.ts";

const ad = (id: string, spend: number, conversations: number, o: Partial<AdNumbers> = {}): AdNumbers => ({
  id, label: `Creative ${id.toUpperCase()}`, spend_paise: spend * 100, conversations, days: 14, qualified: 0, orders: 0, keep: false, busy: false, ...o,
});
const campaign = (id: string, ads: AdNumbers[], o: Partial<CampaignNumbers> = {}): CampaignNumbers => {
  const spend = ads.reduce((s, a) => s + a.spend_paise, 0);
  return {
    id, meta_campaign_id: `m-${id}`, name: `Ad ${id}`, city: "Bhopal", goal: "new_retailers", optimize_for: "conversations", product_id: "p1", product_name: "Oil",
    template_id: "t1", daily_budget_paise: Math.round(spend / 14), budget_changed_on: null, keep_budget: false, spend_paise: spend,
    conversations: ads.reduce((s, a) => s + a.conversations, 0), days: 14, qualified: ads.reduce((s, a) => s + a.qualified, 0), orders: ads.reduce((s, a) => s + a.orders, 0),
    creatives: [], ads, ...o,
  };
};
const input = (campaigns: CampaignNumbers[], o: Partial<AutopilotInput> = {}): AutopilotInput => ({
  day: "2026-12-24", campaigns, advertised: [], products: [], templates: [], suggested: [{ kind: "suggest_city", day: "2026-12-23", after: null }], ...o,
});
const kinds = (a: Action[]) => a.map((x) => x.kind);

Deno.test("statistics: the binomial tail, and what 'clearly worse' takes", () => {
  assert(Math.abs(binomialAtMost(3, 10, 0.5) - 0.171875) < 1e-9);
  assertEquals([binomialAtMost(10, 10, 0.5), binomialAtMost(0, 5, 1)], [1, 0]);
  assert(Number.isFinite(binomialAtMost(2000, 9000, 0.4)), "large counts do not overflow");
  const r = (spend: number, c: number) => ({ spend_paise: spend, conversations: c, qualified: 0, orders: 0 });
  assertEquals(clearlyWorse(r(5000, 40), r(5000, 100), "conversations"), true);
  assertEquals(clearlyWorse(r(5000, 40), r(5000, 55), "conversations"), false, "a small gap is not clear");
  assertEquals(clearlyWorse(r(500, 4), r(500, 8), "conversations"), false, "nor a big one on few chats");
  assertEquals(clearlyWorse(r(5000, 40), r(5000, 0), "conversations"), false);
  assertEquals(levelFor([{ ...r(1, 90), qualified: 12, orders: 9 }]), "qualified");
  assertEquals(levelFor([{ ...r(1, 90), qualified: 12, orders: 10 }]), "orders");
});

Deno.test("images: the one that clearly loses is paused, and only that one", () => {
  const [a] = decide(input([campaign("x", [ad("a", 3000, 90), ad("b", 3000, 30), ad("c", 3000, 40)])]));
  assertEquals([a.kind, a.meta_ad_id], ["pause_creative", "b"]);
  assertStringIncludes(a.summary, "Paused Creative B in Ad x: it cost ₹100 for each chat, the others ₹46 for each chat.");
  assertStringIncludes(a.ask!, "Pause Creative B");
  const none = (c: CampaignNumbers) => assertEquals(kinds(decide(input([c]))), []);
  none(campaign("x", [ad("a", 3000, 90)])); // nothing to compare with
  none(campaign("x", [ad("a", 3000, 90), ad("b", 900, 5)])); // too little spent
  none(campaign("x", [ad("a", 3000, 90), ad("b", 1500, 14)])); // too few chats
  none(campaign("x", [ad("a", 3000, 90), ad("b", 3000, 30, { days: 1 })])); // one day proves nothing
  none(campaign("x", [ad("a", 3000, 90), ad("b", 3000, 30, { keep: true })])); // the owner took this back before
  none(campaign("x", [ad("a", 3000, 90, { busy: true }), ad("b", 3000, 30)])); // a new image is on its way
});

Deno.test("reviews: ad by ad, and a switched-off ad says nothing", () => {
  assertEquals(adReviews([{ id: "1", effective_status: "ACTIVE" }, { id: "2", effective_status: "DISAPPROVED" }, { id: "3", effective_status: "PAUSED" }, { id: "4", effective_status: "PENDING_REVIEW" },
    { id: "5", effective_status: "CAMPAIGN_PAUSED" }]), [{ metaAdId: "1", status: "approved" }, { metaAdId: "2", status: "rejected" }, { metaAdId: "4", status: "in_review" }]);
});

Deno.test("images: orders count for more than chats when there are enough", () => {
  const c = campaign("x", [ad("a", 3000, 30, { orders: 14 }), ad("b", 3000, 90, { orders: 1 })]);
  const [a] = decide(input([c]));
  assertEquals([a.meta_ad_id, a.numbers.judged_on], ["b", "orders"], "many chats that do not buy lose");
  assertStringIncludes(a.summary, "₹3,000 for each shop that ordered");
  assertStringIncludes(decide(input([campaign("x", [ad("a", 3000, 30, { orders: 14 }), ad("b", 3000, 90)])]))[0].summary, "₹3,000 without an order");
});

Deno.test("budget: a fifth at most, from weak to strong, and never for reasons that are not theirs", () => {
  const weak = campaign("w", [ad("a", 7000, 60)]), strong = campaign("s", [ad("b", 7000, 180)]);
  const [a] = decide(input([weak, strong]));
  assertEquals([a.kind, a.ad_campaign_id, a.other_campaign_id, a.after], ["move_budget", "w", "s", { amount_paise: 10_000 }]);
  assertStringIncludes(a.summary, "Moved ₹100 a day from Ad w to Ad s");
  const none = (x: CampaignNumbers, y: CampaignNumbers) => assertEquals(kinds(decide(input([x, y]))), []);
  none({ ...weak, budget_changed_on: "2026-12-21" }, strong);
  none(weak, { ...strong, budget_changed_on: "2026-12-23" });
  assertEquals(kinds(decide(input([{ ...weak, budget_changed_on: "2026-12-20" }, strong]))), ["move_budget"], "three days of rest are over");
  none({ ...weak, keep_budget: true }, strong);
  none({ ...weak, goal: "festival" }, strong);
  none({ ...weak, optimize_for: "purchase" }, strong); // fewer chats on purpose
  none(weak, { ...strong, daily_budget_paise: 100_000 }); // does not spend what it has
  none({ ...weak, daily_budget_paise: 11_000 }, strong); // ₹100 a day stays
  none({ ...weak, days: 4 }, strong);
});

const week = (impressions: number, frequency: number, conversations: number) => ({ impressions, frequency, conversations });
Deno.test("tired image: replaced by one the owner allowed, or a new one is asked for", () => {
  const c = campaign("x", [ad("a", 4000, 90)], { creatives: ["n1", "n2"] });
  const worn: Trends = { a: { last: week(20_000, 3.4, 25), before: week(20_000, 2.1, 60) } };
  const [a] = decide(input([c]), worn);
  assertEquals([a.kind, a.meta_ad_id, a.creative_id], ["replace_creative", "a", "n1"]);
  assertStringIncludes(a.summary, "people now see it 3.4 times a week and it starts 58% fewer chats");
  const two = decide(input([c, campaign("y", [ad("b", 4000, 90)], { creatives: ["n1", "n2"] })]), { ...worn, b: worn.a });
  assertEquals(two.map((x) => x.creative_id), ["n1", "n2"], "one new image is not used twice on a day");
  const ask = decide(input([{ ...c, creatives: [] }]), worn);
  assertEquals(kinds(ask), ["suggest_creative"]);
  assertEquals(decide(input([{ ...c, creatives: [] }], { suggested: [{ kind: "suggest_city", day: "2026-12-23", after: null }, { kind: "suggest_creative", day: "2026-11-20", after: ask[0].after! }] }), worn), []);
  for (const t of [
    { last: week(20_000, 3.4, 50), before: week(20_000, 2.1, 60) }, // still answered
    { last: week(20_000, 2.2, 25), before: week(20_000, 1.5, 60) }, // not seen often
    { last: week(20_000, 3.4, 25), before: week(20_000, 3.3, 60) }, // not rising
    { last: week(20_000, 3.4, 4), before: week(20_000, 2.1, 9) }, // few chats
    { last: week(800, 3.4, 2), before: week(20_000, 2.1, 60) },
  ]) assertEquals(decide(input([c]), { a: t }), []);
  assertEquals(trendWeeks("2026-12-24"), { last: ["2026-12-17", "2026-12-23"], before: ["2026-12-10", "2026-12-16"] });
});

Deno.test("ideas: one a week, taking turns, never the same twice", () => {
  const c = campaign("x", [ad("a", 7000, 180)]);
  const more = { advertised: [{ city: "Bhopal", product_id: "p1", template_id: "t1" }], products: [{ id: "p2", name: "Garam Masala" }], templates: [{ id: "t2", name: "Rate list", goal: null, label: "Best performer" }] };
  const [city] = decide(input([c], { ...more, suggested: [] }));
  assertEquals([city.kind, city.after!.city], ["suggest_city", "Ujjain"], "the nearest city without an ad");
  const s1 = { kind: "suggest_city", day: "2026-12-10", after: city.after! };
  const [product] = decide(input([c], { ...more, suggested: [s1] }));
  assertEquals([product.kind, product.after!.product_id], ["suggest_product", "p2"]);
  const s2 = { kind: "suggest_product", day: "2026-12-16", after: product.after! };
  const [template] = decide(input([c], { ...more, suggested: [s1, s2] }));
  assertEquals([template.kind, template.after!.template_id], ["suggest_template", "t2"]);
  const again = decide(input([c], { ...more, suggested: [s1, s2, { kind: "suggest_template", day: "2026-12-16", after: template.after! }] }))[0];
  assert(again.kind === "suggest_city" && again.after!.city !== "Ujjain");
  assertEquals(decide(input([c], { ...more, suggested: [{ ...s2, day: "2026-12-18" }] })), [], "one a week");
  assertEquals(decide(input([campaign("x", [ad("a", 500, 5)])], { ...more, suggested: [] })), [], "nothing to build on yet");
});

/** Thirty days of made-up ads. Each ad has a true cost per chat; chance is seeded so every run is the same. */
function replay(world: { id: string; daily: number; ads: { id: string; chat: number; wears?: number }[]; spare?: string[] }[], days = 30, seed = 7) {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  const poisson = (l: number) => { let k = 0, p = Math.exp(-l), c = p; const u = rnd(); while (u > c && k < 200) c += (p *= l / ++k); return k; };
  type Day = { spend: number; conv: number; imp: number; freq: number };
  const live = world.map((c) => ({ ...c, spare: [...(c.spare ?? [])], ads: c.ads.map((a) => ({ ...a, from: 0, paused: false, log: [] as Day[] })), changed: null as string | null }));
  const start = Date.parse("2026-11-01T00:00:00Z"), dayOf = (n: number) => new Date(start + n * 86400_000).toISOString().slice(0, 10);
  const approved = world.reduce((t, c) => t + c.daily, 0), log: { day: number; a: Action }[] = [], suggested: AutopilotInput["suggested"] = [];
  let most = 0;
  for (let d = 0; d < days; d++) {
    const nums = live.map((c) => {
      const ads = c.ads.filter((a) => !a.paused).map((a) => {
        const w = a.log.slice(-14);
        return ad(a.id, Math.round(w.reduce((t, x) => t + x.spend, 0)), w.reduce((t, x) => t + x.conv, 0), { days: w.length });
      });
      const all = c.ads.flatMap((a) => a.log.map((x, i) => ({ ...x, d: a.from + i }))).filter((x) => x.d >= d - 14);
      return { ...campaign(c.id, ads), daily_budget_paise: c.daily * 100, budget_changed_on: c.changed, creatives: c.spare, days: Math.min(d, 14),
        spend_paise: Math.round(all.reduce((t, x) => t + x.spend, 0) * 100), conversations: all.reduce((t, x) => t + x.conv, 0) };
    });
    const wk = (l: Day[]) => l.length ? week(l.reduce((t, x) => t + x.imp, 0), l.reduce((t, x) => t + x.freq, 0) / l.length, l.reduce((t, x) => t + x.conv, 0)) : week(0, 0, 0);
    const trends: Trends = Object.fromEntries(live.flatMap((c) => c.ads.map((a) => [a.id, { last: wk(a.log.slice(-7)), before: wk(a.log.slice(-14, -7)) }])));
    for (const a of decide({ ...input(nums), day: dayOf(d), suggested }, trends)) {
      log.push({ day: d, a });
      if (a.kind.startsWith("suggest_")) suggested.push({ kind: a.kind, day: dayOf(d), after: a.after ?? null });
      const c = live.find((x) => x.id === a.ad_campaign_id)!, old = c.ads.find((x) => x.id === a.meta_ad_id);
      if (a.kind === "pause_creative" || a.kind === "replace_creative") old!.paused = true;
      if (a.kind === "replace_creative") {
        c.spare = c.spare.filter((x) => x !== a.creative_id);
        c.ads.push({ id: a.creative_id!, chat: old!.chat, from: d, paused: false, log: [] });
      }
      if (a.kind === "move_budget") {
        const to = live.find((x) => x.id === a.other_campaign_id)!, n = (a.after!.amount_paise as number) / 100;
        assert(n <= c.daily * 0.2 && n <= to.daily * 0.2, "a fifth at most");
        assert(c.changed !== dayOf(d) && to.changed !== dayOf(d), "one change a day");
        c.daily -= n, to.daily += n, c.changed = to.changed = dayOf(d);
      }
    }
    most = Math.max(most, live.reduce((t, c) => t + c.daily, 0));
    for (const c of live) {
      const on = c.ads.filter((a) => !a.paused);
      for (const a of on) {
        const age = a.log.length, worn = a.wears !== undefined && age >= a.wears, spend = c.daily / on.length * (0.85 + 0.3 * rnd());
        a.log.push({ spend, conv: poisson(spend / a.chat * (worn ? 0.4 : 1)), imp: Math.round(spend * 6), freq: worn ? 3.4 : 1.6 });
      }
    }
  }
  return { log, most, approved, live };
}

Deno.test("thirty days: the loser goes, budget follows results, the worn image is replaced, the total never grows", () => {
  const r = replay([
    { id: "good", daily: 1500, ads: [{ id: "g1", chat: 40, wears: 15 }, { id: "g2", chat: 42 }], spare: ["fresh"] },
    { id: "poor", daily: 1500, ads: [{ id: "p1", chat: 110 }] },
    { id: "mixed", daily: 1200, ads: [{ id: "m1", chat: 45 }, { id: "m2", chat: 130 }, { id: "m3", chat: 48 }] },
  ]);
  const of = (k: string) => r.log.filter((x) => x.a.kind === k);
  assertEquals(of("pause_creative").map((x) => x.a.meta_ad_id).filter((x) => x === "m2"), ["m2"]);
  assert(of("pause_creative").every((x) => ["m2", "g1"].includes(x.a.meta_ad_id!)), "no good image is paused");
  assert(of("replace_creative").some((x) => x.a.meta_ad_id === "g1" && x.a.creative_id === "fresh") || of("pause_creative").some((x) => x.a.meta_ad_id === "g1"));
  assert(of("move_budget").length >= 2 && of("move_budget").every((x) => x.a.ad_campaign_id === "poor"));
  assert(r.log.every((x) => x.day >= 3), "nothing in the first days");
  assert(r.most <= r.approved + 1e-6, `${r.most} passes ${r.approved}`);
  assert(r.live.find((c) => c.id === "poor")!.daily >= 100);
});

Deno.test("thirty days: equal ads, and ads with little spend, are left alone", () => {
  for (let seed = 1; seed <= 20; seed++) {
    const thin = replay([{ id: "a", daily: 60, ads: [{ id: "a1", chat: 40 }, { id: "a2", chat: 200 }] }, { id: "b", daily: 60, ads: [{ id: "b1", chat: 45 }] }], 30, seed);
    assertEquals(thin.log.filter((x) => !x.a.kind.startsWith("suggest_")), [], `thin data, seed ${seed}`);
  }
  let wrong = 0;
  for (let seed = 1; seed <= 200; seed++) {
    wrong += replay([{ id: "a", daily: 1200, ads: [{ id: "a1", chat: 45 }, { id: "a2", chat: 45 }] }, { id: "b", daily: 1200, ads: [{ id: "b1", chat: 45 }] }], 30, seed)
      .log.filter((x) => !x.a.kind.startsWith("suggest_")).length;
  }
  assert(wrong <= 4, `${wrong} changes between ads that are equally good, in 200 months`);
});

Deno.test("Meta: a new ad is made paused in the running ad set, single ads are switched, reach is asked for as a range", async () => {
  const calls: { method: string; path: string; q: URLSearchParams; body: Record<string, unknown> }[] = [];
  let refuse = "";
  const api = new MetaMarketingApi("token-1234", ((url: URL, init: RequestInit) => {
    const c = { method: init.method!, path: url.pathname.replace("/v27.0/", ""), q: url.searchParams, body: init.body ? JSON.parse(String(init.body)) : {} };
    calls.push(c);
    if (refuse && JSON.stringify(c.body).includes(refuse)) return Promise.resolve(new Response(JSON.stringify({ error: { code: 10, message: "No" } }), { status: 400 }));
    return Promise.resolve(new Response(JSON.stringify(c.path.endsWith("/insights")
      ? { data: [{ ad_id: "A", impressions: "12000", frequency: "2.75", actions: [{ action_type: "onsite_conversion.messaging_conversation_started_7d", value: "31" }] }] } : { id: "NEW" })));
  }) as unknown as typeof fetch);
  const spec = { adAccountId: "act_1", pageId: "PG", metaAdsetId: "SET", name: "Ad · Creative C", imageHash: "H", headline: "h", body: "b", prefilledText: "Hi, send me rates and offers", catalogueButton: true };
  assertEquals(await api.addAd(spec), { metaAdId: "NEW" });
  assertEquals([calls[1].path, calls[1].body.adset_id, calls[1].body.status], ["act_1/ads", "SET", "PAUSED"]);
  assertStringIncludes(JSON.stringify(calls[0].body), "Hi, send me rates and offers");
  refuse = "automated_greeting";
  assertEquals(await api.addAd(spec), { metaAdId: "NEW", noButton: "Meta permission missing: No" });
  refuse = "";
  await api.setAdActive("A", false);
  assertEquals([calls.at(-1)!.path, calls.at(-1)!.body], ["A", { status: "PAUSED" }]);
  assertEquals(await api.adReach("act_1", ["C1"], "2026-12-17", "2026-12-23"), { A: { impressions: 12000, frequency: 2.75, conversations: 31 } });
  assertEquals([calls.at(-1)!.q.get("time_increment"), calls.at(-1)!.q.get("time_range")], [null, '{"since":"2026-12-17","until":"2026-12-23"}']);
  assertEquals(reviewOfAd({ effective_status: "CAMPAIGN_PAUSED" }).status, "in_review", "not yet looked at is not approved");
  assertEquals(reviewOfAd({ effective_status: "DISAPPROVED", ad_review_feedback: { global: { x: "Bad claim" } } }), { status: "rejected", reason: "Bad claim" });
  assertEquals(["ACTIVE", "PENDING_REVIEW", "WITH_ISSUES"].map((s) => reviewOfAd({ effective_status: s }).status), ["approved", "in_review", "with_issues"]);
  refuse = "h";
  await assertRejects(() => api.addAd(spec));
});
