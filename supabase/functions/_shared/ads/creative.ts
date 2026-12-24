// Ad creative studio: rule-based shortlist and the checks every manufacturer
// draft must pass. Works with no AI key; the AI shortlist (phase 3) is only
// allowed to choose among drafts that pass checkDraft.

import { extractRupeeAmounts } from "../price_validator.ts";
import { factsFor, fillCopy, type Lang, languagesOf, type TemplateLike } from "./fill.ts";

export const GOALS = ["new_retailers", "distributors", "festive", "launch", "horeca_bulk", "first_order", "reorder"] as const;
export type Goal = (typeof GOALS)[number];

export interface EditableFields {
  headline?: { max_length: number };
  body?: { max_length: number };
  offer?: { max_length: number };
  image?: Record<string, never> | object;
}

export interface AdTemplate extends TemplateLike {
  id: string;
  name: string;
  goal: Goal;
  audience: string[];
  categories: string[];
  season_start: string | null;
  season_end: string | null;
  consent_phrase: string;
  editable_fields: EditableFields;
  image_slot: "product_photo" | "fixed";
  catalogue_button?: boolean;
  image_paths: string[];
  quick_replies: string[];
  default_targeting: { radius_km?: number; age_min?: number } | null;
}

export interface CatalogueProduct {
  id: string;
  name: string;
  sku?: string;
  category: string | null;
  unit: string;
  mrp_paise: number | null;
  distributor_price_paise: number | null;
  moq: number;
  image_paths: string[];
  /** Lowest price the price rules allow (floor of the cheapest tier), else the list price. */
  min_price_paise: number | null;
  max_discount_pct: number | null;
}

export interface CreativeContext {
  today: string; // YYYY-MM-DD, IST
  manufacturer: { name: string; city: string | null; state: string | null; industry?: string | null; buyer_types: string[]; category?: string | null };
  cities: string[];
  products: CatalogueProduct[];
  templates: AdTemplate[];
  /** template_id -> results score (0..1, 0.5 = median) and label; only templates with 3+ campaigns that spent. */
  performance?: Record<string, { score: number; label: string | null }>;
}

export interface AdDraft {
  template_id: string;
  language: Lang;
  product_id: string | null;
  city: string;
  headline: string;
  body: string;
  prefilled_text: string;
  offer: string | null;
  image_path: string | null;
}

export interface Suggestion {
  draft: AdDraft;
  template: Pick<AdTemplate, "id" | "name" | "goal" | "quick_replies" | "image_slot">;
  reason: string;
  score: number;
}

// ---------------------------------------------------------------------------
// Seasons
// ---------------------------------------------------------------------------
function monthDay(date: string): string {
  return date.slice(5, 10);
}

/** True when today falls in a MM-DD window; windows may wrap the new year. */
export function inSeason(start: string | null, end: string | null, today: string): boolean {
  if (!start || !end) return true;
  const d = monthDay(today);
  return start <= end ? d >= start && d <= end : d >= start || d <= end;
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------
const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9ऀ-ॿ]+/g, " ").trim();

export function categoryMatches(templateCategories: string[], productCategory: string | null): boolean {
  const p = norm(productCategory);
  if (!p) return false;
  return templateCategories.some((c) => {
    const t = norm(c);
    return t.length > 0 && (p.includes(t) || t.includes(p));
  });
}

// Buyer types in a manufacturer's taxonomy mapped to template audiences.
const AUDIENCE_OF: Record<string, string[]> = {
  retailer: ["kirana", "general_trade"],
  distributor: ["distributor"],
  super_stockist: ["distributor"],
  wholesaler: ["wholesaler"],
  dealer: ["wholesaler", "general_trade"],
  modern_trade: ["modern_trade"],
  horeca: ["horeca"],
  pharmacy: ["pharmacy"],
};

const GOAL_LABEL: Record<Goal, string> = {
  new_retailers: "new retailers",
  distributors: "new distributors",
  festive: "festive stock-up",
  launch: "a product launch",
  horeca_bulk: "hotels and caterers",
  first_order: "first orders",
  reorder: "reorders",
};

function words(s: string): Set<string> {
  return new Set(norm(s).split(" ").filter((w) => w.length > 3));
}

/** The product to show for a template: category match first, then one with a photo and a price. */
export function bestProduct(t: AdTemplate, products: CatalogueProduct[], preferredId?: string | null): CatalogueProduct | null {
  if (preferredId) {
    const p = products.find((x) => x.id === preferredId);
    if (p) return p;
  }
  const rank = (p: CatalogueProduct) =>
    (categoryMatches(t.categories, p.category) ? 4 : 0) + (p.image_paths.length ? 2 : 0) + (p.distributor_price_paise ? 1 : 0);
  return [...products].sort((a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name))[0] ?? null;
}

export interface RankInput {
  goal?: Goal | null;
  requirement?: string | null;
  language?: Lang | null;
  productId?: string | null;
  city?: string | null;
  /** Only this template (duplicating an ad, or opening one from the library). */
  templateId?: string | null;
  /** template_id -> 0..1 results score (phase 4). */
  performance?: Record<string, { score: number; label?: string | null }>;
}

/**
 * Rule-based shortlist. Templates out of season or whose required facts the
 * catalogue lacks are skipped; the rest are scored on goal, category, buyer
 * types, the user's sentence and past results.
 */
export function rankTemplates(ctx: CreativeContext, input: RankInput, limit = 3): Suggestion[] {
  const city = input.city?.trim() || ctx.manufacturer.city || ctx.cities[0] || "";
  const audiences = new Set(ctx.manufacturer.buyer_types.flatMap((b) => AUDIENCE_OF[b] ?? []));
  const ask = words(input.requirement ?? "");
  const out: Suggestion[] = [];

  for (const t of ctx.templates) {
    if (input.templateId && t.id !== input.templateId) continue;
    if (!input.templateId && !inSeason(t.season_start, t.season_end, ctx.today)) continue;
    const langs = languagesOf(t);
    const lang = input.language && langs.includes(input.language) ? input.language : langs[0];
    const product = bestProduct(t, ctx.products, input.productId);
    const draft = buildDraft(t, lang, product, ctx.manufacturer.name, city, null);
    if (!draft) continue;
    // Only drafts that pass the same checks as a manufacturer's edit are shown.
    // A missing photo is the one gap left to the user: they can upload one.
    if (checkDraft(draft, ctx).errors.some((e) => e.field !== "image")) continue;

    let score = 0;
    const why: string[] = [];
    if (input.goal && t.goal === input.goal) {
      score += 50;
      why.push(`made for ${GOAL_LABEL[t.goal]}`);
    } else if (input.goal) {
      score -= 10;
    }
    if (t.categories.length === 0) {
      score += 8;
    } else if (product && categoryMatches(t.categories, product.category)) {
      score += 25;
      why.push(`suits ${product.category}`);
    } else {
      score -= 15;
    }
    if (t.season_start) {
      score += 15;
      why.push("in season now");
    }
    const aud = t.audience.filter((a) => audiences.has(a)).length;
    score += Math.min(aud, 2) * 5;
    if (ask.size) {
      const hit = [...words(`${t.name} ${t.headline} ${t.body}`)].filter((w) => ask.has(w)).length;
      score += Math.min(hit, 5) * 3;
      if (hit) why.push("close to what you asked for");
    }
    if (t.image_slot === "product_photo" && !draft.image_path) score -= 10;
    // Past results: the median (0.5) is neutral, better lifts, worse lowers.
    const perf = (input.performance ?? ctx.performance)?.[t.id];
    if (perf) {
      score += Math.round((Math.max(0, Math.min(1, perf.score)) - 0.5) * 60);
      if (perf.label) why.push(perf.label);
    }
    if (!why.length) why.push(`a good general ad for ${GOAL_LABEL[t.goal]}`);
    const reason = why.join(", ");
    out.push({
      draft,
      template: { id: t.id, name: t.name, goal: t.goal, quick_replies: t.quick_replies, image_slot: t.image_slot },
      reason: reason[0].toUpperCase() + reason.slice(1),
      score,
    });
  }
  return out.sort((a, b) => b.score - a.score || a.template.name.localeCompare(b.template.name)).slice(0, limit);
}

/** A filled draft, or null when a required fact is missing. */
export function buildDraft(
  t: AdTemplate,
  lang: Lang,
  product: CatalogueProduct | null,
  brand: string,
  city: string,
  offer: string | null,
): AdDraft | null {
  const filled = fillCopy(t, lang, factsFor(product, brand, city, offer));
  if (filled.missing.length) return null;
  const image = t.image_slot === "product_photo" ? product?.image_paths[0] ?? null : t.image_paths[0] ?? null;
  return {
    template_id: t.id,
    language: lang,
    product_id: product?.id ?? null,
    city,
    headline: filled.headline,
    body: filled.body,
    prefilled_text: filled.prefilled_text,
    offer,
    image_path: image,
  };
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------
export interface FieldError {
  field: "headline" | "body" | "offer" | "image" | "prefilled_text" | "product" | "language" | "city" | "template";
  message: string;
}

export const HEADLINE_HARD_MAX = 40;

// Meta advertising standards and Indian advertising rules a FMCG ad trips most.
export const BANNED_CLAIMS: { re: RegExp; message: string }[] = [
  {
    re: /\bguarantee(?:d|s)?\b[^.!?\n]{0,30}\b(income|profit|profits|earning|earnings|returns?|sales|kamai|munafa)\b|\b(income|profit|earnings?|kamai|munafa)\b[^.!?\n]{0,20}\bguarantee(?:d)?\b/i,
    message: "Don't promise guaranteed income, profit or sales.",
  },
  {
    re: /\b(earn|kamao|kamaye|kamaiye)\b[^.!?\n]{0,25}(₹|rs\.?|inr|\d)[^.!?\n]{0,25}\b(per|a|every|har|roz|daily|monthly|mahina|mahine)\b/i,
    message: "Don't state how much a buyer will earn.",
  },
  {
    re: /\b(best|cheapest|lowest[- ]priced?|no\.?\s*1|number\s*one|#\s*1|top)\b[^.!?\n]{0,25}\b(in|of)\s+(india|bharat|the country|the market)\b/i,
    message: "Don't claim to be the best or cheapest in India; it can't be proven in the ad.",
  },
  {
    re: /\b(cures?|heals?|treats?|prevents?|immunity|immune system|weight loss|lose weight|diabetes|diabetic|cancer|blood pressure|cholesterol|doctor[- ]recommended|clinically proven)\b/i,
    message: "Remove health claims; food and FMCG ads can't promise health results.",
  },
  {
    re: /\b(are you|you are|you're|aap)\b[^.!?\n]{0,30}\b(diabetic|overweight|fat|obese|poor|broke|in debt|bankrupt|depressed|sick|unemployed|divorced|single|pregnant|hindu|muslim|christian|sikh|dalit)\b/i,
    message: "Don't refer to the reader's personal circumstances (health, money, religion, caste and similar), as Meta's policy forbids it.",
  },
  {
    re: /\b(100\s*%|hundred percent)\s*(guaranteed|risk[- ]free|safe returns)\b|\brisk[- ]free\b/i,
    message: "Don't call an offer risk free or 100% guaranteed.",
  },
];

// A percentage only counts as a discount next to a discount word, so "100% pure" is not one.
const PCT_UNIT = String.raw`\s*(?:%|percent|pratishat|प्रतिशत)`;
const DISCOUNT_WORD = String.raw`(?<![a-z])(?:off|discount|chhoot|chhut|cashback|save|bachat|kam|less|छूट)(?![a-z])`;
const PCT = new RegExp(
  String.raw`(\d{1,3}(?:\.\d+)?)${PCT_UNIT}\s*(?:ka\s+|ki\s+|tak\s+|extra\s+)?${DISCOUNT_WORD}` +
    String.raw`|${DISCOUNT_WORD}\s*(?:of\s+|up\s*to\s+|upto\s+|flat\s+)?(\d{1,3}(?:\.\d+)?)${PCT_UNIT}`,
  "giu",
);
const LEFTOVER = /[{}[\]]/;

export interface CheckResult {
  ok: boolean;
  errors: FieldError[];
  /** The fixed copy for the chosen product, city and language, for the editor. */
  base: AdDraft | null;
}

/** The deepest discount the price rules allow, in percent of the list price. */
export function maxDiscountPct(p: CatalogueProduct): number {
  if (p.max_discount_pct != null) return Number(p.max_discount_pct);
  if (p.distributor_price_paise && p.min_price_paise != null && p.min_price_paise < p.distributor_price_paise) {
    return Math.floor(((p.distributor_price_paise - p.min_price_paise) / p.distributor_price_paise) * 1000) / 10;
  }
  return 0;
}

export function checkDraft(draft: AdDraft, ctx: CreativeContext, opts: { uploadPrefix?: string | null } = {}): CheckResult {
  const errors: FieldError[] = [];
  const add = (field: FieldError["field"], message: string) => {
    if (!errors.some((e) => e.field === field && e.message === message)) errors.push({ field, message });
  };
  const t = ctx.templates.find((x) => x.id === draft.template_id);
  if (!t) return { ok: false, errors: [{ field: "template", message: "This template is no longer available. Pick another." }], base: null };
  if (!languagesOf(t).includes(draft.language)) add("language", "This template isn't available in that language.");
  if (!draft.city?.trim()) add("city", "Pick a city.");

  const product = draft.product_id ? ctx.products.find((p) => p.id === draft.product_id) ?? null : null;
  if (draft.product_id && !product) add("product", "That product isn't active in your catalogue.");

  const ed = t.editable_fields ?? {};
  const offer = draft.offer?.trim() || null;
  if (offer && !ed.offer) add("offer", "This template doesn't take an offer.");
  const base = buildDraft(t, draft.language, product, ctx.manufacturer.name, draft.city?.trim() ?? "", ed.offer ? offer : null);
  if (!base) {
    add("product", product ? "This product is missing a detail the ad needs (price or minimum order)." : "Pick a product.");
    return { ok: false, errors, base: null };
  }

  // The WhatsApp message carries the opt-in line and is never editable.
  if (draft.prefilled_text !== base.prefilled_text) {
    add("prefilled_text", "The WhatsApp message is fixed: it carries the buyer's opt-in to rates and offers.");
  }
  if (!base.prefilled_text.toLowerCase().includes(t.consent_phrase.toLowerCase())) {
    add("prefilled_text", "The opt-in line is missing from the WhatsApp message.");
  }

  for (const f of ["headline", "body"] as const) {
    const value = (draft[f] ?? "").trim();
    const rule = ed[f];
    if (!rule) {
      if (value !== base[f]) add(f, `The ${f === "headline" ? "headline" : "ad text"} of this template can't be changed.`);
      continue;
    }
    if (!value) add(f, f === "headline" ? "Write a headline." : "Write the ad text.");
    const max = f === "headline" ? Math.min(rule.max_length, HEADLINE_HARD_MAX) : rule.max_length;
    if (value.length > max) add(f, `Keep it to ${max} characters (now ${value.length}).`);
    if (LEFTOVER.test(value)) add(f, "Remove the { } or [ ] left from the template.");
  }
  if (offer && ed.offer && offer.length > ed.offer.max_length) add("offer", `Keep the offer to ${ed.offer.max_length} characters.`);

  // Images: the product's photos, the template's images or the company's uploads.
  if (draft.image_path && draft.image_path !== base.image_path) {
    const allowed = new Set([...ctx.products.flatMap((p) => p.image_paths), ...t.image_paths]);
    const own = opts.uploadPrefix ? draft.image_path.startsWith(opts.uploadPrefix) : false;
    if (!ed.image) add("image", "The image of this template can't be changed.");
    else if (!allowed.has(draft.image_path) && !own) add("image", "Use one of your product photos or upload a JPG or PNG.");
  }
  if (!draft.image_path && !base.image_path) add("image", "Add a product photo; Meta needs an image for the ad.");

  // Prices and discounts must sit within the price rules.
  const text = [draft.headline, draft.body, offer ?? ""].join("\n");
  const amounts = extractRupeeAmounts(text);
  if (amounts.length) {
    if (!product) add("product", "Pick the product the price is for.");
    else if (product.min_price_paise == null) add("body", `${product.name} has no price in your catalogue, so the ad can't show one.`);
    else {
      for (const a of amounts) {
        if (a.paise < product.min_price_paise - 1) {
          add(fieldOf(draft, a.raw), `${a.raw} is below the lowest price your price rules allow for ${product.name}.`);
        }
      }
    }
  }
  for (const m of text.matchAll(PCT)) {
    const pct = Number(m[1] ?? m[2]);
    const limit = product ? maxDiscountPct(product) : 0;
    if (pct > limit) {
      add(fieldOf(draft, m[0]), limit > 0
        ? `${m[0].trim()} is more than the ${limit}% your price rules allow.`
        : `Your price rules allow no discount${product ? ` on ${product.name}` : ""}, so remove ${m[0].trim()}.`);
    }
  }

  for (const f of ["headline", "body", "offer"] as const) {
    const value = f === "offer" ? offer ?? "" : draft[f] ?? "";
    for (const c of BANNED_CLAIMS) if (c.re.test(value)) add(f, c.message);
  }

  return { ok: errors.length === 0, errors, base };
}

function fieldOf(d: AdDraft, raw: string): "headline" | "body" | "offer" {
  if (d.headline?.includes(raw)) return "headline";
  if (d.offer?.includes(raw)) return "offer";
  return "body";
}
