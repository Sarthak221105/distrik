// ad-creative (authenticated: the owner, or a sales head allowed to approve ads).
//
// POST { action: "suggest", goal?, requirement?, language?, product_id?, city?, template_id?, all? }
// 200  { suggestions: [{ draft, template, reason }], products, cities, brand, method }
//   Finished drafts from the active template library, filled with the
//   caller's own catalogue: three by default, every match with all=true, or
//   one template with template_id. Every draft has passed `check` (a missing
//   photo excepted: the user can upload one). The template copy comes along so
//   the editor can refill it when the product, language or offer changes.
//
// POST { action: "check", draft }
// 200  { ok, errors: [{ field, message }], base }
//   Validates an edited draft: consent line present and unchanged, lengths,
//   prices within the price rules, no banned claims.
//
// POST { action: "submit", draft, goal?, campaign: { city, state?, radius_km, daily_budget_paise, starts_on?, ends_on?, name? } }
// 200  { ad_campaign_id }      422 { code: "check_failed", errors }
//   Checks the draft again and creates the campaign as pending_review for
//   Distrik to review. submit_ad_campaign re-checks the consent line, prices
//   and the wallet's budget guard in the database.
//
// POST { action: "make", draft, goal?, like? }
// 200  { batch_id }           422 { code: "check_failed", errors }
//   Checks the words, then queues four to six creatives for the product (or
//   three more like one creative). creative-worker makes them; the studio
//   reads ad_creatives. Submitting with draft.creative_ids runs those.
//
// Suggestions: with ANTHROPIC_API_KEY set, Claude picks 3 of the rule-built
// candidates and may lightly rewrite editable copy (creative_ai.ts); every
// draft is still filled from the catalogue and checked, and anything that
// fails is dropped and replaced. Without a key, or on any model error, the
// rules shortlist is returned. The rules need no AI key. Catalogue facts come from ad_creative_context(),
// which checks the caller's permission; no cost prices, no buyer data.

import { requireCaller } from "../_shared/auth.ts";
import {
  type AdDraft,
  type AdTemplate,
  checkDraft,
  type CreativeContext,
  GOALS,
  type Goal,
  rankTemplates,
} from "../_shared/ads/creative.ts";
import { planCreatives, type Scene } from "../_shared/creative/plan.ts";
import type { Format } from "../_shared/creative/layout.ts";
import { printable } from "../_shared/creative/text.ts";
import { config } from "../_shared/env.ts";
import { type Lang, LANGUAGES } from "../_shared/ads/fill.ts";
import { aiShortlist, type AiPick, PICK_SCHEMA, type PickModel } from "../_shared/ads/creative_ai.ts";
import { aiEnabled, aiModel, structuredCall } from "../_shared/ai.ts";
import { AppError, errorResponse, fromPg, isUuid, json, preflight, readJson } from "../_shared/http.ts";
import { logger } from "../_shared/log.ts";
import { serviceClient, userClient } from "../_shared/supabase.ts";

const log = logger({ fn: "ad-creative" });

// The prompt holds catalogue facts and template copy only, never buyer data,
// so prompts and outputs are logged in full (trimmed) for review.
const claudePicks: PickModel = async ({ system, user }) => {
  const { data } = await structuredCall<{ picks: AiPick[] }>({
    model: aiModel(),
    maxTokens: 2500,
    effort: "low",
    schema: PICK_SCHEMA as unknown as Record<string, unknown>,
    system,
    messages: [{ role: "user", content: user }],
  });
  log.info("ad_creative_ai_call", { prompt: user.slice(0, 4000), output: JSON.stringify(data).slice(0, 4000) });
  return data;
};

function str(v: unknown, max: number): string | null {
  return typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
}

function asDraft(v: unknown): AdDraft {
  if (!v || typeof v !== "object") throw new AppError(400, "invalid_input", "draft is required");
  const d = v as Record<string, unknown>;
  if (!isUuid(d.template_id)) throw new AppError(400, "invalid_input", "draft.template_id is required");
  const lang = (LANGUAGES as readonly string[]).includes(String(d.language)) ? (d.language as Lang) : "en";
  return {
    template_id: d.template_id,
    language: lang,
    product_id: isUuid(d.product_id) ? d.product_id : null,
    city: str(d.city, 80) ?? "",
    headline: typeof d.headline === "string" ? d.headline.slice(0, 200) : "",
    body: typeof d.body === "string" ? d.body.slice(0, 2000) : "",
    prefilled_text: typeof d.prefilled_text === "string" ? d.prefilled_text.slice(0, 1000) : "",
    offer: str(d.offer, 200),
    image_path: str(d.image_path, 500),
  };
}

/** What the editor needs to refill and limit a template. */
function templateForEditor(t: AdTemplate) {
  return {
    id: t.id,
    name: t.name,
    goal: t.goal,
    headline: t.headline,
    body: t.body,
    prefilled_text: t.prefilled_text,
    consent_phrase: t.consent_phrase,
    languages: t.languages,
    variants: t.variants ?? {},
    editable_fields: t.editable_fields ?? {},
    image_slot: t.image_slot,
    image_paths: t.image_paths,
    quick_replies: t.quick_replies,
    greeting: t.greeting ?? "prefilled",
    catalogue_button: t.catalogue_button ?? true,
    default_targeting: t.default_targeting,
  };
}

function isoDate(v: unknown, field: string): string | null {
  if (v == null || v === "") return null;
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new AppError(400, "invalid_input", `${field} must be YYYY-MM-DD`, field);
  return v;
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  try {
    if (req.method !== "POST") throw new AppError(405, "method_not_allowed", "POST only");
    const caller = await requireCaller(req);
    if (!caller.manufacturerId) throw new AppError(403, "forbidden", "Only a company account can create ads");
    const body = await readJson<Record<string, unknown>>(req);

    // Permission and tenant are enforced in SQL.
    const { data, error } = await userClient(caller.token).rpc("ad_creative_context");
    if (error) throw fromPg(error, 403);
    const ctx = data as CreativeContext;
    const uploadPrefix = `ads/${caller.manufacturerId}/`;

    if (body.action === "suggest") {
      const goal = (GOALS as readonly string[]).includes(String(body.goal)) ? (body.goal as Goal) : null;
      const language = (LANGUAGES as readonly string[]).includes(String(body.language)) ? (body.language as Lang) : null;
      const templateId = isUuid(body.template_id) ? body.template_id : null;
      const input = {
        goal,
        requirement: str(body.requirement, 500),
        language,
        productId: isUuid(body.product_id) ? body.product_id : null,
        city: str(body.city, 80),
        templateId,
      };
      // "See all" and duplicating list the library in rule order; the shortlist of 3 uses AI when it is on.
      const listing = body.all === true || Boolean(templateId);
      const short = listing ? null : await aiShortlist(ctx, input, aiEnabled() ? claudePicks : null, 3);
      const ranked = short ? short.suggestions : rankTemplates(ctx, input, 50);
      const method = short?.method ?? "rules";
      const byId = new Map(ctx.templates.map((t) => [t.id, t]));
      const suggestions = ranked.map(({ draft, reason }) => ({
        draft,
        reason,
        template: templateForEditor(byId.get(draft.template_id)!),
      }));
      log.info("ad_creative_suggest", {
        manufacturer_id: caller.manufacturerId,
        goal,
        language,
        templates: ctx.templates.length,
        returned: suggestions.map((s) => s.template.id),
        method,
        ai_calls: short?.calls ?? 0,
        rejected: short?.rejected ?? [],
      });
      return json({
        suggestions,
        brand: ctx.manufacturer.name,
        cities: ctx.cities,
        products: ctx.products.map((p) => ({
          id: p.id, name: p.name, category: p.category, unit: p.unit, moq: p.moq,
          mrp_paise: p.mrp_paise, distributor_price_paise: p.distributor_price_paise, image_paths: p.image_paths,
        })),
        method,
      });
    }

    if (body.action === "check") {
      const draft = asDraft(body.draft);
      const result = checkDraft(draft, ctx, { uploadPrefix });
      log.info("ad_creative_check", {
        manufacturer_id: caller.manufacturerId,
        template_id: draft.template_id,
        ok: result.ok,
        fields: result.errors.map((e) => e.field),
      });
      return json(result);
    }

    if (body.action === "make") {
      const draft = asDraft(body.draft);
      const product = ctx.products.find((p) => p.id === draft.product_id);
      if (!product) throw new AppError(422, "products_required", "Pick a product first", "product_id");
      // The words go on the images, so they must pass first. The image itself is what is being made.
      const errors = checkDraft(draft, ctx, { uploadPrefix }).errors.filter((e) => e.field !== "image" && e.field !== "city");
      if (errors.length) return json({ code: "check_failed", message: errors[0].message, field: errors[0].field, errors }, 422);
      const db = userClient(caller.token);
      let like: { scene: Scene; format: Format; seed: number } | null = null;
      if (isUuid(body.like)) {
        // Row level security keeps this to the caller's own company.
        const { data: row, error: e } = await db.from("ad_creatives").select("scene, format, seed, kind, product_id").eq("id", body.like).maybeSingle();
        if (e) throw fromPg(e);
        if (!row || row.kind !== "still" || row.product_id !== product.id) throw new AppError(404, "not_found", "That image is no longer there");
        like = { scene: row.scene as Scene, format: row.format as Format, seed: row.seed };
      }
      const others = ctx.products.filter((p) => p.id !== product.id && p.image_paths.length)
        .sort((a, b) => Number(b.category === product.category) - Number(a.category === product.category));
      const goal = (GOALS as readonly string[]).includes(String(body.goal)) ? (body.goal as Goal) : ctx.templates.find((t) => t.id === draft.template_id)?.goal ?? null;
      const plan = planCreatives({
        goal: goal as Goal | null,
        today: ctx.today,
        scenes: config.creativeReady(),
        products: [product, ...others].map((p) => ({ id: p.id, name: printable(p.name) })),
        like,
      });
      const { data: batch, error: err } = await serviceClient().rpc("request_creatives", {
        p_user: caller.userId,
        p_manufacturer: caller.manufacturerId,
        p_product: product.id,
        p_template: draft.template_id,
        p_words: {
          headline: printable(draft.headline), offer: draft.offer && printable(draft.offer), product: printable(product.name),
          brand: printable(ctx.manufacturer.name), language: draft.language,
        },
        p_plan: plan,
      });
      if (err) throw fromPg(err);
      log.info("ad_creative_make", { manufacturer_id: caller.manufacturerId, product_id: product.id, count: plan.length, like: Boolean(like) });
      return json({ batch_id: batch });
    }

    if (body.action === "submit") {
      const draft = asDraft(body.draft);
      const picked = (body.draft as Record<string, unknown>).creative_ids;
      const creativeIds = Array.isArray(picked) ? picked.filter(isUuid).slice(0, 5) : [];
      const c = (body.campaign ?? {}) as Record<string, unknown>;
      const result = checkDraft(draft, ctx, { uploadPrefix });
      if (!result.ok) {
        return json({ code: "check_failed", message: result.errors[0].message, field: result.errors[0].field, errors: result.errors }, 422);
      }
      if (creativeIds.length && !ctx.templates.find((t) => t.id === draft.template_id)?.editable_fields?.image) {
        return json({ code: "check_failed", message: "The image of this template can't be changed.", field: "image", errors: [{ field: "image", message: "The image of this template can't be changed." }] }, 422);
      }
      const goal = (GOALS as readonly string[]).includes(String(body.goal)) ? body.goal : null;
      // Identity is passed from the verified token; the function re-checks the role.
      const { data: id, error: err } = await serviceClient().rpc("submit_ad_campaign", {
        p_user: caller.userId,
        p_manufacturer: caller.manufacturerId,
        p_creative: { ...draft, creative_ids: creativeIds },
        p_check: { ok: true, errors: [], checked_at: new Date().toISOString(), method: "rules" },
        p_city: str(c.city, 80) ?? draft.city,
        p_daily_budget_paise: Math.round(Number(c.daily_budget_paise) || 0),
        p_radius_km: Math.round(Number(c.radius_km) || 15),
        p_starts_on: isoDate(c.starts_on, "starts_on"),
        p_ends_on: isoDate(c.ends_on, "ends_on"),
        p_goal: goal,
        p_name: str(c.name, 120),
        p_state: str(c.state, 80),
      });
      if (err) throw fromPg(err);
      log.info("ad_creative_submit", { manufacturer_id: caller.manufacturerId, template_id: draft.template_id, ad_campaign_id: id });
      return json({ ad_campaign_id: id });
    }

    throw new AppError(400, "invalid_action", "action must be suggest, check, make or submit");
  } catch (e) {
    return errorResponse(e);
  }
});
