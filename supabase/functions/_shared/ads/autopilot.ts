// The autopilot's daily decisions. No network and no database: numbers in,
// proposed changes out. Whatever comes out is checked again by the database
// (autopilot_execute), which alone decides what may happen.
//
// The thresholds are ours, not Meta's. Meta's own limits (read 2026-12-24,
// Marketing API v27.0): an ad set's budget may change 4 times an hour; we
// change it at most once in three days. The docs do not say how a budget
// change affects learning, so each step is small.

import { CITIES } from "../india_cities.ts";
import { distanceKm } from "./location.ts";

export const RULES = {
  /** Full days looked at, before today. */
  days: 14,
  adMinSpendPaise: 100_000,
  adMinConversations: 15,
  adMinDays: 3,
  campaignMinSpendPaise: 200_000,
  campaignMinConversations: 20,
  campaignMinDays: 5,
  /** Judge on orders, or on qualified buyers, only when there are this many to compare. */
  minResults: 10,
  /** A loser pays at least this much more per result, and chance alone would do that about three times in a thousand. Strict, because it is asked again every day. */
  loserRatio: 1.5,
  chance: 0.003,
  /** Days a budget rests after a change. */
  budgetRestDays: 3,
  budgetStep: 0.2,
  minDailyPaise: 10_000,
  minMovePaise: 2_000,
  /** More money only helps a campaign that spends what it has. */
  strongMinUse: 0.7,
  tiredFrequency: 2.5,
  tiredFrequencyRise: 1.2,
  tiredResponse: 0.7,
  tiredMinImpressions: 1_000,
  tiredChance: 0.05,
  suggestEveryDays: 7,
} as const;

export interface AdNumbers {
  id: string;
  label: string;
  spend_paise: number;
  conversations: number;
  days: number;
  qualified: number;
  /** Shops that ordered, not how often. */
  orders: number;
  keep: boolean;
  busy: boolean;
}
export interface CampaignNumbers {
  id: string;
  meta_campaign_id: string;
  name: string;
  city: string;
  goal: string | null;
  optimize_for: string;
  product_id: string | null;
  product_name: string | null;
  template_id: string | null;
  daily_budget_paise: number;
  budget_changed_on: string | null;
  keep_budget: boolean;
  spend_paise: number;
  conversations: number;
  days: number;
  qualified: number;
  orders: number;
  /** Images from the plan that may run here and do not yet, in the owner's order. */
  creatives: string[];
  ads: AdNumbers[];
}
export interface AutopilotInput {
  day: string;
  campaigns: CampaignNumbers[];
  advertised: { city: string; product_id: string | null; template_id: string | null }[];
  products: { id: string; name: string }[];
  templates: { id: string; name: string; goal: string | null; label: string }[];
  suggested: { kind: string; day: string; after: Record<string, unknown> | null }[];
}
/** One ad over seven days. */
export interface Week { impressions: number; frequency: number; conversations: number }
export type Trends = Record<string, { last: Week; before: Week }>;

export type Kind = "pause_creative" | "move_budget" | "replace_creative" | "suggest_city" | "suggest_product" | "suggest_template" | "suggest_creative";
export interface Action {
  kind: Kind;
  ad_campaign_id: string;
  other_campaign_id?: string;
  meta_ad_id?: string;
  creative_id?: string;
  /** Once it is done. */
  summary: string;
  /** While it waits for the owner's yes. */
  ask?: string;
  numbers: Record<string, unknown>;
  after?: Record<string, unknown>;
}

type Level = "orders" | "qualified" | "conversations";
interface Results { spend_paise: number; conversations: number; qualified: number; orders: number }

export const rupees = (paise: number) => `₹${Math.round(paise / 100).toLocaleString("en-IN")}`;
const ONE: Record<Level, string> = { orders: "shop that ordered", qualified: "qualified buyer", conversations: "chat" };
const NONE: Record<Level, string> = { orders: "an order", qualified: "a qualified buyer", conversations: "a chat" };
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const sum = <T>(xs: T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);

/** Orders where there are enough, then qualified buyers, otherwise chats. */
export function levelFor(xs: Results[]): Level {
  return sum(xs, (x) => x.orders) >= RULES.minResults ? "orders" : sum(xs, (x) => x.qualified) >= RULES.minResults ? "qualified" : "conversations";
}

/** P(X <= k) for X ~ Binomial(n, p). */
export function binomialAtMost(k: number, n: number, p: number): number {
  if (k >= n || p <= 0) return 1;
  if (p >= 1) return 0;
  let log = n * Math.log1p(-p), total = Math.exp(log);
  for (let i = 1; i <= k; i++) {
    log += Math.log((n - i + 1) / i) + Math.log(p) - Math.log1p(-p);
    total += Math.exp(log);
  }
  return Math.min(1, total);
}

/**
 * Does `a` clearly get less for its money than `b`? Had both been equally
 * good, a's share of the results would follow its share of the spend.
 */
export function clearlyWorse(a: Results, b: Results, level: Level): boolean {
  const ra = a[level], rb = b[level];
  if (rb === 0 || a.spend_paise <= 0 || b.spend_paise <= 0) return false;
  if (ra * b.spend_paise * RULES.loserRatio > rb * a.spend_paise) return false; // costs less than 1.5 times as much
  return binomialAtMost(ra, ra + rb, a.spend_paise / (a.spend_paise + b.spend_paise)) < RULES.chance;
}

const costText = (x: Results, level: Level) =>
  x[level] ? `${rupees(x.spend_paise / x[level])} for each ${ONE[level]}` : `${rupees(x.spend_paise)} without ${NONE[level]}`;
const numbersOf = (x: Results) => ({ spend_paise: x.spend_paise, conversations: x.conversations, qualified: x.qualified, orders: x.orders });
const total = (xs: Results[]): Results => ({
  spend_paise: sum(xs, (x) => x.spend_paise), conversations: sum(xs, (x) => x.conversations), qualified: sum(xs, (x) => x.qualified), orders: sum(xs, (x) => x.orders),
});

/** The image that clearly loses to the others in its campaign, if any. */
function loser(c: CampaignNumbers): Action | null {
  const fair = c.ads.filter((a) => a.spend_paise >= RULES.adMinSpendPaise && a.conversations >= RULES.adMinConversations && a.days >= RULES.adMinDays);
  if (fair.length < 2) return null;
  const level = levelFor(fair);
  const cost = (a: AdNumbers) => (a[level] ? a.spend_paise / a[level] : Infinity);
  for (const a of [...fair].sort((x, y) => cost(y) - cost(x) || y.spend_paise - x.spend_paise)) {
    if (a.keep || a.busy) continue;
    const rest = total(fair.filter((x) => x !== a));
    if (!clearlyWorse(a, rest, level)) continue;
    const what = `${a.label} in ${c.name}: it cost ${costText(a, level)}, the other${fair.length > 2 ? "s" : " one"} ${costText(rest, level)}.`;
    return {
      kind: "pause_creative", ad_campaign_id: c.id, meta_ad_id: a.id, summary: `Paused ${what}`, ask: `Pause ${what}`,
      numbers: { judged_on: level, days: RULES.days, this: numbersOf(a), others: numbersOf(rest) },
    };
  }
  return null;
}

/** An image people have seen too often: shown more to the same people, answered less. */
function tired(c: CampaignNumbers, trends: Trends): { ad: AdNumbers; last: Week; before: Week } | null {
  let worst: { ad: AdNumbers; last: Week; before: Week } | null = null;
  for (const ad of c.ads) {
    const t = trends[ad.id];
    if (!t || ad.keep || ad.busy || ad.spend_paise < RULES.adMinSpendPaise || ad.days < RULES.adMinDays) continue;
    const { last, before } = t;
    if (before.conversations < RULES.adMinConversations || Math.min(last.impressions, before.impressions) < RULES.tiredMinImpressions) continue;
    if (last.frequency < RULES.tiredFrequency || last.frequency < before.frequency * RULES.tiredFrequencyRise) continue;
    if (last.conversations * before.impressions > before.conversations * last.impressions * RULES.tiredResponse) continue;
    const share = last.impressions / (last.impressions + before.impressions);
    if (binomialAtMost(last.conversations, last.conversations + before.conversations, share) >= RULES.tiredChance) continue;
    if (!worst || last.frequency > worst.last.frequency) worst = { ad, last, before };
  }
  return worst;
}

function moveBudget(day: string, all: CampaignNumbers[], touched: Set<string>): Action | null {
  const rested = (c: CampaignNumbers) => !c.budget_changed_on || c.budget_changed_on < addDays(day, -RULES.budgetRestDays);
  const fair = all.filter((c) =>
    !touched.has(c.id) && !c.keep_budget && rested(c) && c.days >= RULES.campaignMinDays && c.spend_paise >= RULES.campaignMinSpendPaise &&
    c.conversations >= RULES.campaignMinConversations
  );
  let best: { weak: CampaignNumbers; strong: CampaignNumbers; level: Level; gain: number; amount: number } | null = null;
  for (const weak of fair) {
    for (const strong of fair) {
      if (weak === strong || weak.goal !== strong.goal) continue;
      const level = levelFor([weak, strong]);
      // A campaign that looks for buyers starts fewer chats on purpose.
      if (level === "conversations" && weak.optimize_for !== strong.optimize_for) continue;
      if (!clearlyWorse(weak, strong, level)) continue;
      if (strong.spend_paise < strong.days * strong.daily_budget_paise * RULES.strongMinUse) continue;
      const amount = Math.floor(Math.min(weak.daily_budget_paise * RULES.budgetStep, strong.daily_budget_paise * RULES.budgetStep,
        weak.daily_budget_paise - RULES.minDailyPaise) / 1000) * 1000;
      if (amount < RULES.minMovePaise) continue;
      const gain = strong[level] / strong.spend_paise - weak[level] / weak.spend_paise;
      if (!best || gain > best.gain) best = { weak, strong, level, gain, amount };
    }
  }
  if (!best) return null;
  const { weak, strong, level, amount } = best;
  const what = `${rupees(amount)} a day from ${weak.name} to ${strong.name}: ${costText(weak, level)} against ${costText(strong, level)}.`;
  return {
    kind: "move_budget", ad_campaign_id: weak.id, other_campaign_id: strong.id, summary: `Moved ${what}`, ask: `Move ${what}`,
    numbers: { judged_on: level, days: RULES.days, from: numbersOf(weak), to: numbersOf(strong) },
    after: { amount_paise: amount },
  };
}

/** One new idea a week at most, from what already works. Never made without the owner. */
function suggest(input: AutopilotInput): Action | null {
  const recent = input.suggested.filter((s) => s.kind !== "suggest_creative");
  if (recent.some((s) => s.day > addDays(input.day, -RULES.suggestEveryDays))) return null;
  const good = input.campaigns.filter((c) => c.days >= RULES.campaignMinDays && c.conversations >= RULES.campaignMinConversations && c.spend_paise >= RULES.campaignMinSpendPaise);
  if (!good.length) return null;
  const level = levelFor(good);
  const c = good.reduce((a, b) => (b[level] * a.spend_paise > a[level] * b.spend_paise ? b : a));
  if (!c[level]) return null;
  const known = (kind: string, key: string, value: unknown) => input.suggested.some((s) => s.kind === kind && s.after?.[key] === value);
  const base = { ad_campaign_id: c.id, numbers: { judged_on: level, days: RULES.days, from: numbersOf(c) } };
  const why = `${c.name} costs ${costText(c, level)}`;
  const ideas: (() => Action | null)[] = [
    () => {
      const norm = (s: string) => s.trim().toLowerCase();
      const here = CITIES.find((x) => norm(x.name) === norm(c.city) || (x.aliases ?? []).includes(norm(c.city)));
      if (!here) return null;
      const taken = new Set(input.advertised.map((a) => norm(a.city)));
      const next = CITIES.filter((x) => x !== here && !taken.has(norm(x.name)) && !(x.aliases ?? []).some((a) => taken.has(a)) && !known("suggest_city", "city", x.name))
        .map((x) => ({ x, km: distanceKm(here.lat, here.lng, x.lat, x.lng) })).sort((a, b) => a.km - b.km)[0];
      if (!next || next.km > 400) return null;
      return { ...base, kind: "suggest_city", summary: `Try the same ad in ${next.x.name}, ${Math.round(next.km)} km from ${here.name}: ${why}.`, after: { city: next.x.name, product_id: c.product_id } };
    },
    () => {
      const p = input.products.find((x) => !known("suggest_product", "product_id", x.id));
      return p ? { ...base, kind: "suggest_product", summary: `Advertise ${p.name} in ${c.city} too: it has no ad yet, and ${why}.`, after: { product_id: p.id, city: c.city } } : null;
    },
    () => {
      const t = input.templates.find((x) => !known("suggest_template", "template_id", x.id));
      return t ? { ...base, kind: "suggest_template", summary: `Try the ad "${t.name}" for ${c.product_name ?? "this product"} in ${c.city}. Its label is "${t.label}".`, after: { template_id: t.id, product_id: c.product_id, city: c.city } } : null;
    },
  ];
  const kinds = ["suggest_city", "suggest_product", "suggest_template"];
  const lastDay = (k: string) => input.suggested.filter((s) => s.kind === k).map((s) => s.day).sort().at(-1) ?? "";
  // Take turns: the kind suggested longest ago first.
  for (const i of [0, 1, 2].sort((a, b) => lastDay(kinds[a]).localeCompare(lastDay(kinds[b])) || a - b)) {
    const idea = ideas[i]();
    if (idea) return idea;
  }
  return null;
}

export function decide(input: AutopilotInput, trends: Trends = {}): Action[] {
  const out: Action[] = [];
  const touched = new Set<string>(), used = new Set<string>();
  for (const c of input.campaigns) {
    // One change to a campaign's images at a time, and its budget rests that day, so the effect can be read.
    if (c.ads.some((a) => a.busy)) {
      touched.add(c.id);
      continue;
    }
    const lost = loser(c);
    if (lost) {
      out.push(lost);
      touched.add(c.id);
      continue;
    }
    const t = tired(c, trends);
    if (!t) continue;
    const seen = `people now see it ${t.last.frequency.toFixed(1)} times a week and it starts ${Math.round((1 - (t.last.conversations / t.last.impressions) / (t.before.conversations / t.before.impressions)) * 100)}% fewer chats`;
    const base = { ad_campaign_id: c.id, meta_ad_id: t.ad.id, numbers: { last_7_days: t.last, before: t.before } };
    const next = c.creatives.find((id) => !used.has(id));
    if (next) {
      used.add(next);
      touched.add(c.id);
      const what = `${t.ad.label} in ${c.name} with a new image you allowed: ${seen}.`;
      out.push({ ...base, kind: "replace_creative", creative_id: next, summary: `Replaced ${what}`, ask: `Replace ${what}` });
    } else if (!input.suggested.some((s) => s.kind === "suggest_creative" && s.after?.meta_ad_id === t.ad.id)) {
      out.push({ ...base, kind: "suggest_creative", summary: `${t.ad.label} in ${c.name} is wearing out: ${seen}. Make a new image and allow it in the plan.`, after: { meta_ad_id: t.ad.id, product_id: c.product_id } });
    }
  }
  const move = moveBudget(input.day, input.campaigns, touched);
  if (move) out.push(move);
  const idea = suggest(input);
  if (idea) out.push(idea);
  return out;
}

/** The two weeks `tired` compares, both before today. */
export function trendWeeks(day: string): { last: [string, string]; before: [string, string] } {
  return { last: [addDays(day, -7), addDays(day, -1)], before: [addDays(day, -14), addDays(day, -8)] };
}
