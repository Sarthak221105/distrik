// Ad creative studio, phase 3: the AI shortlist.
//
// The model chooses 3 templates from a candidate list the rules already
// built, says why in one line, and may lightly rewrite the editable headline
// and text in the chosen language. It never sees or writes the WhatsApp
// message (that stays the template's, with its opt-in line), and it may not
// add offers, prices or claims: every draft is filled from the catalogue,
// passes checkDraft, and any rupee amount must be a price the catalogue has
// for that product. A pick that fails is dropped; the model gets one more
// try with the reasons, and the rules fill whatever is still missing. With
// no ANTHROPIC_API_KEY, or on any model error, the rules shortlist is used.

import {
  type AdDraft,
  buildDraft,
  type CatalogueProduct,
  checkDraft,
  type CreativeContext,
  type Goal,
  rankTemplates,
  type RankInput,
  type Suggestion,
} from "./creative.ts";
import { type Lang, languagesOf } from "./fill.ts";
import { extractRupeeAmounts } from "../price_validator.ts";

export interface AiPick {
  template_id: string;
  product_id: string | null;
  language: string;
  reason: string;
  headline: string | null;
  body: string | null;
}

/** One structured model call; injected so tests can fake the model. */
export type PickModel = (prompt: { system: string; user: string }) => Promise<{ picks: AiPick[] }>;

export const PICK_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["picks"],
  properties: {
    picks: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["template_id", "product_id", "language", "reason", "headline", "body"],
        properties: {
          template_id: { type: "string" },
          product_id: { type: ["string", "null"] },
          language: { type: "string", enum: ["en", "hi", "hinglish"] },
          reason: { type: "string", description: "One short line, addressed to the manufacturer, on why this ad suits them" },
          headline: { type: ["string", "null"], description: "Rewritten headline, or null to keep the filled one. 40 characters at most." },
          body: { type: ["string", "null"], description: "Rewritten ad text, or null to keep the filled one." },
        },
      },
    },
  },
} as const;

export const SYSTEM_PROMPT = [
  "You pick Click to WhatsApp ads for an Indian FMCG manufacturer from a library of tested templates.",
  "Choose exactly 3 different candidates that best fit the goal, the user's request, the product categories, the season and the buyer types. Prefer variety when fit is close.",
  "past_results, when present, scores how cheaply a template brought qualified leads for other brands (0.5 is typical, higher is better); favour strong results and mention them in the reason only as given in its label.",
  "For each pick give a one-line reason in plain English (under 90 characters), addressed to the manufacturer.",
  "You may lightly rewrite the headline and ad text only where the candidate marks them editable, in the requested language, keeping the meaning.",
  "Use only facts given in the catalogue: product names, list prices, units and minimum order. Never invent prices, discounts, offers, delivery promises, guarantees, rankings (best, cheapest, number one) or health claims.",
  "Keep headlines to 40 characters. Do not use placeholders like {product}. Return null to keep the filled text unchanged.",
].join(" ");

const MAX_CANDIDATES = 12;

function productFacts(p: CatalogueProduct) {
  return {
    id: p.id,
    name: p.name,
    category: p.category,
    unit: p.unit,
    list_price_rupees: p.distributor_price_paise != null ? p.distributor_price_paise / 100 : null,
    mrp_rupees: p.mrp_paise != null ? p.mrp_paise / 100 : null,
    minimum_order: p.moq,
    has_photo: p.image_paths.length > 0,
  };
}

/** The prompt: catalogue facts and rule-built candidates. No buyer data exists in it. */
export function buildPrompt(ctx: CreativeContext, input: RankInput, candidates: Suggestion[]) {
  const byId = new Map(ctx.templates.map((t) => [t.id, t]));
  return {
    system: SYSTEM_PROMPT,
    user: JSON.stringify({
      today: ctx.today,
      goal: input.goal ?? null,
      request: input.requirement ?? null,
      language: input.language ?? null,
      company: { name: ctx.manufacturer.name, city: ctx.manufacturer.city, industry: ctx.manufacturer.industry ?? null, buyer_types: ctx.manufacturer.buyer_types },
      products: ctx.products.map(productFacts),
      candidates: candidates.map((s) => {
        const t = byId.get(s.template.id)!;
        return {
          template_id: t.id,
          name: t.name,
          goal: t.goal,
          audience: t.audience,
          categories: t.categories,
          season: t.season_start ? `${t.season_start} to ${t.season_end}` : null,
          languages: languagesOf(t),
          editable: { headline: Boolean(t.editable_fields?.headline), body: Boolean(t.editable_fields?.body) },
          body_max_length: t.editable_fields?.body?.max_length ?? null,
          filled_example: { product_id: s.draft.product_id, language: s.draft.language, headline: s.draft.headline, body: s.draft.body },
          rule_score: s.score,
          past_results: ctx.performance?.[t.id] ?? null,
        };
      }),
    }),
  };
}

/** Prices the catalogue has for a product, in paise. */
function catalogueAmounts(p: CatalogueProduct | null): number[] {
  return p ? [p.distributor_price_paise, p.mrp_paise].filter((x): x is number => x != null && x > 0) : [];
}

export interface Rejection {
  template_id: string;
  reasons: string[];
}

/**
 * Turns one model pick into a draft, or says why not. The WhatsApp message,
 * image and offer always come from the template and catalogue.
 */
export function draftFromPick(pick: AiPick, ctx: CreativeContext, input: RankInput, allowed: Set<string>): { draft?: AdDraft; reasons: string[] } {
  if (!allowed.has(pick.template_id)) return { reasons: ["not one of the candidates"] };
  const t = ctx.templates.find((x) => x.id === pick.template_id)!;
  const langs = languagesOf(t);
  const lang = (langs.includes(pick.language as Lang) ? pick.language : input.language && langs.includes(input.language) ? input.language : langs[0]) as Lang;
  const product =
    (input.productId && ctx.products.find((p) => p.id === input.productId)) ||
    (pick.product_id && ctx.products.find((p) => p.id === pick.product_id)) ||
    null;
  if (pick.product_id && !product) return { reasons: ["unknown product"] };
  const city = input.city?.trim() || ctx.manufacturer.city || ctx.cities[0] || "";
  const base = buildDraft(t, lang, product, ctx.manufacturer.name, city, null);
  if (!base) return { reasons: ["the product lacks a detail this template needs"] };

  const ed = t.editable_fields ?? {};
  const draft: AdDraft = {
    ...base,
    headline: ed.headline && pick.headline?.trim() ? pick.headline.trim() : base.headline,
    body: ed.body && pick.body?.trim() ? pick.body.trim() : base.body,
  };
  const reasons: string[] = [];

  // Any price must be one the catalogue states for this product.
  const known = catalogueAmounts(product);
  for (const a of extractRupeeAmounts(`${draft.headline}\n${draft.body}`)) {
    if (!known.some((k) => Math.abs(k - a.paise) <= 1)) reasons.push(`invented price ${a.raw}`);
  }
  // No discounts or percentages the template didn't already have.
  const pct = /\d+(?:\.\d+)?\s*(?:%|percent)/i;
  if (pct.test(`${draft.headline} ${draft.body}`) && !pct.test(`${base.headline} ${base.body}`)) reasons.push("invented discount");

  const checked = checkDraft(draft, ctx);
  for (const e of checked.errors) if (e.field !== "image") reasons.push(e.message);
  return reasons.length ? { reasons } : { draft, reasons };
}

export interface AiShortlist {
  suggestions: Suggestion[];
  method: "claude" | "claude+rules" | "rules";
  rejected: Rejection[];
  calls: number;
}

/**
 * AI shortlist with validation and rule fallback. `model` is null when AI is
 * off; then this is exactly the rules shortlist.
 */
export async function aiShortlist(ctx: CreativeContext, input: RankInput, model: PickModel | null, limit = 3): Promise<AiShortlist> {
  const candidates = rankTemplates(ctx, input, MAX_CANDIDATES);
  const rules = candidates.slice(0, limit);
  if (!model || candidates.length <= 1 || input.templateId) return { suggestions: rules, method: "rules", rejected: [], calls: 0 };

  const allowed = new Set(candidates.map((c) => c.template.id));
  const chosen: Suggestion[] = [];
  const rejected: Rejection[] = [];
  let calls = 0;
  let prompt = buildPrompt(ctx, input, candidates);

  for (let round = 0; round < 2 && chosen.length < limit; round++) {
    let picks: AiPick[];
    try {
      calls++;
      picks = (await model(prompt)).picks ?? [];
    } catch {
      break;
    }
    for (const pick of picks) {
      if (chosen.length >= limit) break;
      if (chosen.some((c) => c.template.id === pick.template_id)) continue;
      const { draft, reasons } = draftFromPick(pick, ctx, input, allowed);
      if (!draft) {
        rejected.push({ template_id: pick.template_id, reasons });
        continue;
      }
      const cand = candidates.find((c) => c.template.id === pick.template_id)!;
      const reason = pick.reason?.trim().replace(/\s+/g, " ").slice(0, 120) || cand.reason;
      chosen.push({ ...cand, draft, reason });
    }
    if (chosen.length >= limit) break;
    // One retry: tell the model what was wrong and what is already chosen.
    const feedback = {
      already_chosen: chosen.map((c) => c.template.id),
      rejected: rejected.map((r) => ({ template_id: r.template_id, problems: r.reasons })),
      need: limit - chosen.length,
    };
    prompt = { system: prompt.system, user: `${prompt.user}\n\nSome picks failed our checks. Pick ${feedback.need} more, different from the chosen ones, and fix the problems: ${JSON.stringify(feedback)}` };
  }

  if (chosen.length === 0) return { suggestions: rules, method: "rules", rejected, calls };
  const fill = candidates.filter((c) => !chosen.some((x) => x.template.id === c.template.id)).slice(0, limit - chosen.length);
  return { suggestions: [...chosen, ...fill], method: fill.length ? "claude+rules" : "claude", rejected, calls };
}

export type { Goal };
