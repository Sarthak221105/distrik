// product-photo (authenticated, owner or sales head): reads a new product's
// pack from its photo and fills in the draft.
//
// POST { product_id, image: base64 JPEG }
//   image is a small copy for reading; the original stays in storage untouched.
// 200  { state: "read" | "empty" | "failed", read, method }
//   empty: no Anthropic key. The same form opens with nothing filled in.
//
// Only a draft that nobody has confirmed is ever changed, and it stays a draft.

import { aiEnabled, aiModel, structuredCall, toBase64 } from "../_shared/ai.ts";
import { requireCaller, requireRole } from "../_shared/auth.ts";
import { AppError, errorResponse, json, preflight, readJson, requireUuid } from "../_shared/http.ts";
import { errorMessage, logger } from "../_shared/log.ts";
import { cleanPack, imageInfo, MAX_BYTES, MIN_SIDE, PACK_SCHEMA, packPrompt, type PackRead, productName, type RawPack } from "../_shared/pack_reader.ts";
import { downloadBytes, serviceClient, userClient } from "../_shared/supabase.ts";

const log = logger({ fn: "product-photo" });

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  try {
    if (req.method !== "POST") throw new AppError(405, "method_not_allowed", "POST only");
    const caller = await requireCaller(req);
    requireRole(caller, ["owner", "sales_head"]);
    const body = await readJson<{ product_id?: unknown; image?: unknown }>(req);
    const productId = requireUuid(body.product_id, "product_id");

    // RLS limits this to the caller's company.
    const { data: product, error } = await userClient(caller.token).from("products")
      .select("id, manufacturer_id, status, image_paths, specs, photo_read").eq("id", productId).maybeSingle();
    if (error) throw new AppError(500, "database_error", error.message);
    if (!product || product.manufacturer_id !== caller.manufacturerId) throw new AppError(404, "not_found", "Product not found", "product_id");
    const path = product.image_paths?.[0];
    if (product.status !== "draft" || !product.photo_read || product.photo_read.state === "confirmed" || !path) {
      throw new AppError(409, "not_a_photo_draft", "This product was already confirmed");
    }
    if (!path.startsWith(`${caller.manufacturerId}/products/`)) throw new AppError(400, "invalid_photo", "That photo is not one of yours");

    const svc = serviceClient();
    const l = log.child({ product_id: product.id, manufacturer_id: product.manufacturer_id });
    const original = await downloadBytes(svc, "catalogues", path);
    const info = imageInfo(original);
    if (!info || original.length > MAX_BYTES) throw new AppError(400, "invalid_photo", "Use a JPG or PNG of up to 8 MB", "image");
    if (Math.min(info.width, info.height) < MIN_SIDE) {
      throw new AppError(400, "photo_too_small", `The photo is ${info.width} × ${info.height}. It needs at least ${MIN_SIDE} × ${MIN_SIDE}.`, "image");
    }

    // Saves only while the draft is still unconfirmed, so a slow answer never
    // overwrites what the manufacturer typed and confirmed meanwhile.
    const save = async (state: string, patch: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
      const { error: e } = await svc.from("products").update({ ...patch, photo_read: { state, ...extra } })
        .eq("id", product.id).eq("status", "draft").neq("photo_read->>state", "confirmed");
      if (e) throw new AppError(500, "database_error", e.message);
    };

    if (!aiEnabled()) {
      await save("empty", {}, { method: "none" });
      return json({ state: "empty", read: null, method: "none" });
    }

    // The small copy when it is a real JPEG, else the original.
    let bytes = original, type: string = info.type;
    if (typeof body.image === "string" && body.image.length < 4_000_000) {
      try {
        const small = Uint8Array.from(atob(body.image), (c) => c.charCodeAt(0));
        const s = imageInfo(small);
        if (s) [bytes, type] = [small, s.type];
      } catch { /* not base64: read the original */ }
    }

    let read: PackRead;
    try {
      const { data: cats } = await svc.from("products").select("category").eq("manufacturer_id", product.manufacturer_id).not("category", "is", null).limit(200);
      const { data } = await structuredCall<RawPack>({
        model: aiModel(),
        maxTokens: 4000,
        effort: "low",
        schema: PACK_SCHEMA,
        system: packPrompt([...new Set((cats ?? []).map((c) => c.category as string))]),
        messages: [{
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: type as "image/jpeg" | "image/png", data: toBase64(bytes) } },
            { type: "text", text: "Read this pack." },
          ],
        }],
      });
      read = cleanPack(data);
    } catch (e) {
      l.warn("pack_read_failed", { error: errorMessage(e) });
      await save("failed", {}, { method: "claude" });
      return json({ state: "failed", read: null, method: "claude" });
    }

    const name = productName(read);
    const specs = { ...(product.specs ?? {}), ...(read.brand ? { brand: read.brand } : {}), ...(read.pack_size ? { pack_size: read.pack_size } : {}) };
    await save("read", {
      ...(name ? { name } : {}),
      ...(read.category ? { category: read.category } : {}),
      ...(read.mrp_paise ? { mrp_paise: read.mrp_paise } : {}),
      specs,
    }, { method: "claude", unsure: read.unsure, problem: read.problem, retake: read.retake, pack_mrp_paise: read.mrp_paise });
    l.info("pack_read", { problem: read.problem, unsure: read.unsure, mrp: read.mrp_paise !== null });
    return json({ state: "read", read, method: "claude" });
  } catch (e) {
    return errorResponse(e);
  }
});
