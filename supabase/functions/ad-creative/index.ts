// ad-creative (authenticated: the owner, or a sales head allowed to approve ads).
//
// POST { action: "suggest", goal?, requirement?, language?, product_id?, city? }
// 200  { suggestions: [{ draft, template, reason }], method }
//   Three finished drafts from the active template library, filled with the
//   caller's own catalogue. Every draft has passed `check`.
//
// POST { action: "check", draft }
// 200  { ok, errors: [{ field, message }], base }
//   Validates a manufacturer's edited draft: consent line present and unchanged,
//   lengths, prices within the price rules, no banned claims.
//
// The rules ranking needs no AI key. The catalogue comes from
// ad_creative_context(), which checks the caller's permission and returns
// catalogue facts only (no cost prices, no buyer data).

import { requireCaller } from "../_shared/auth.ts";
import { type AdDraft, checkDraft, type CreativeContext, GOALS, type Goal, rankTemplates } from "../_shared/ads/creative.ts";
import { type Lang, LANGUAGES } from "../_shared/ads/fill.ts";
import { AppError, errorResponse, fromPg, isUuid, json, preflight, readJson } from "../_shared/http.ts";
import { logger } from "../_shared/log.ts";
import { userClient } from "../_shared/supabase.ts";

const log = logger({ fn: "ad-creative" });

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
      const input = {
        goal,
        requirement: str(body.requirement, 500),
        language,
        productId: isUuid(body.product_id) ? body.product_id : null,
        city: str(body.city, 80),
      };
      const suggestions = rankTemplates(ctx, input, 3).map(({ draft, template, reason }) => ({ draft, template, reason }));
      log.info("ad_creative_suggest", {
        manufacturer_id: caller.manufacturerId,
        goal,
        language,
        templates: ctx.templates.length,
        returned: suggestions.map((s) => s.template.id),
        method: "rules",
      });
      return json({ suggestions, method: "rules" });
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

    throw new AppError(400, "invalid_action", "action must be suggest or check");
  } catch (e) {
    return errorResponse(e);
  }
});
