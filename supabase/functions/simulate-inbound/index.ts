// simulate-inbound (authenticated owner or sales head, sandbox provider only):
// the manufacturer's WhatsApp test sandbox. Builds a Meta format webhook payload
// for the caller's own business number and runs it through the same processing
// code as whatsapp-webhook.
//
// POST { manufacturer_id, from_phone, profile_name?, text?, media?: { type: "document"|"image", filename, mime, base64 },
//        cart?: { product_id, qty }[], about_product_id?, (what a buyer does in the WhatsApp catalogue)
//        form?: { shop_name?, business_type?, area?, gstin?, monthly_volume? } (fills in the form this buyer was sent)
//        referral?: { source_id, source_type?: "ad"|"post", headline?, body?, ctwa_clid? } }
//      referral simulates a buyer arriving from a Click to WhatsApp ad or boosted post.
// POST { manufacturer_id, indiamart: { mobile, name?, company?, city?, product?, message?, query_id? } }
//      simulates an IndiaMART enquiry (INDIAMART_PROVIDER=sandbox only) through the push code path.
// 200  { ok, provider_message_id, results: [{ provider_message_id, ok, correlation_id, result: { duplicate, message_id,
//        conversation_id, prospect_id, turn_id, consent, po_id, new_prospect }, error? }] }

import { requireCaller, requireRole } from "../_shared/auth.ts";
import { buildMetaInboundPayload } from "../_shared/channel/meta_format.ts";
import { getAdapter } from "../_shared/channel/providers.ts";
import { config, env } from "../_shared/env.ts";
import { AppError, errorResponse, json, preflight, readJson, requireString, requireUuid } from "../_shared/http.ts";
import { extensionFor, mediaKey, type PreuploadedMedia, processWebhookPayload } from "../_shared/inbound.ts";
import { ingestLeads } from "../_shared/indiamart/ingest.ts";
import { logger } from "../_shared/log.ts";
import { serviceClient } from "../_shared/supabase.ts";

const log = logger({ fn: "simulate-inbound" });
const MAX_MEDIA_BYTES = 10 * 1024 * 1024;

function fromBase64(b64: string): Uint8Array {
  const clean = b64.replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "");
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  try {
    if (req.method !== "POST") throw new AppError(405, "method_not_allowed", "POST only");
    const peek = await req.clone().json().catch(() => null) as Record<string, unknown> | null;
    if (peek && typeof peek.indiamart === "object" && peek.indiamart) return await simulateIndiaMart(req);
    if (config.whatsappProvider() !== "sandbox") {
      throw new AppError(403, "sandbox_only", "The buyer simulator only runs with WHATSAPP_PROVIDER=sandbox");
    }
    const caller = await requireCaller(req);
    requireRole(caller, ["owner", "sales_head"]);
    const body = await readJson<Record<string, unknown>>(req);
    const mid = requireUuid(body.manufacturer_id, "manufacturer_id");
    if (mid !== caller.manufacturerId) {
      throw new AppError(403, "forbidden", "You can only test your own business number", "manufacturer_id");
    }
    const phoneRaw = requireString(body.from_phone, "from_phone", { max: 20 });
    const digits = phoneRaw.replace(/[^0-9]/g, "");
    const from = digits.length === 10 ? "91" + digits : digits;
    if (!/^[1-9]\d{9,14}$/.test(from)) throw new AppError(400, "invalid_from_phone", "Enter a valid phone number", "from_phone");
    const text = typeof body.text === "string" ? body.text.slice(0, 4096) : null;
    const media = body.media as { type?: string; filename?: string; mime?: string; base64?: string } | undefined;
    const cart = (Array.isArray(body.cart) ? body.cart as Record<string, unknown>[] : []).slice(0, 30)
      .map((x) => ({ id: requireUuid(x.product_id, "cart"), qty: Math.max(1, Math.min(100_000, Math.floor(Number(x.qty) || 1))) }));
    const about = body.about_product_id ? requireUuid(body.about_product_id, "about_product_id") : null;
    const form = body.form && typeof body.form === "object"
      ? Object.fromEntries(Object.entries(body.form as Record<string, unknown>).slice(0, 10).map(([k, v]) => [k, String(v ?? "").slice(0, 300)]))
      : null;
    if (!text && !media && !cart.length && !form) throw new AppError(400, "invalid_text", "Send text or media", "text");

    const svc = serviceClient();
    const { data: mfr } = await svc.from("manufacturers").select("id, whatsapp_phone_number_id, whatsapp_display_number").eq("id", mid).maybeSingle();
    if (!mfr) throw new AppError(404, "not_found", "Manufacturer not found", "manufacturer_id");
    if (!mfr.whatsapp_phone_number_id) throw new AppError(400, "no_business_number", "This manufacturer has no WhatsApp phone_number_id", "manufacturer_id");

    const providerMessageId = `wamid.SIM-${crypto.randomUUID()}`;
    const preuploaded: Record<string, PreuploadedMedia> = {};
    let mediaRef: { type: "document" | "image"; id: string; mime: string; filename: string | null } | null = null;
    if (media) {
      const type = media.type === "image" ? "image" : media.type === "document" ? "document" : null;
      if (!type) throw new AppError(400, "invalid_media_type", "media.type must be document or image", "media.type");
      if (!media.base64) throw new AppError(400, "invalid_media", "media.base64 is required", "media.base64");
      const bytes = fromBase64(media.base64);
      if (bytes.length > MAX_MEDIA_BYTES) throw new AppError(413, "media_too_large", "Media must be under 10 MB", "media.base64");
      const mime = media.mime || (type === "image" ? "image/jpeg" : "application/pdf");
      const filename = media.filename ? String(media.filename).slice(0, 120) : null;
      const key = mediaKey(mid, providerMessageId, extensionFor(mime, filename));
      const up = await svc.storage.from("whatsapp-media").upload(key, bytes, { contentType: mime, upsert: true });
      if (up.error) throw new AppError(500, "media_upload_failed", up.error.message);
      const mediaId = `sim-media-${crypto.randomUUID()}`;
      preuploaded[mediaId] = { path: `whatsapp-media/${key}`, mime, filename };
      mediaRef = { type, id: mediaId, mime, filename };
    }

    const rawReferral = body.referral as Record<string, unknown> | undefined;
    let referral: Record<string, string> | null = null;
    if (rawReferral && typeof rawReferral === "object") {
      const pick = (k: string, max: number) =>
        typeof rawReferral[k] === "string" && rawReferral[k] ? String(rawReferral[k]).slice(0, max) : undefined;
      const sourceType = pick("source_type", 16) ?? "ad";
      if (sourceType !== "ad" && sourceType !== "post") {
        throw new AppError(400, "invalid_referral", "referral.source_type must be ad or post", "referral.source_type");
      }
      referral = Object.fromEntries(Object.entries({
        source_id: pick("source_id", 64) ?? `sim-ad-${crypto.randomUUID().slice(0, 8)}`,
        source_type: sourceType,
        source_url: pick("source_url", 500) ?? "https://fb.me/sandbox-ad",
        headline: pick("headline", 200),
        body: pick("body", 1000),
        media_type: "image",
        ctwa_clid: pick("ctwa_clid", 200) ?? `sim-clid-${crypto.randomUUID()}`,
      }).filter(([, v]) => v !== undefined)) as Record<string, string>;
    }

    let token: string | null = null;
    if (form) {
      const { data } = await svc.from("ad_arrivals").select("id, conversations!inner(contacts!inner(phone_e164))").eq("manufacturer_id", mid)
        .eq("conversations.contacts.phone_e164", `+${from}`).not("form_sent_at", "is", null).order("form_sent_at", { ascending: false }).limit(1).maybeSingle();
      token = (data as { id: string } | null)?.id ?? null;
      if (!token) throw new AppError(400, "no_form", "This buyer has not been sent the form", "form");
    }

    const payload = buildMetaInboundPayload({
      phoneNumberId: mfr.whatsapp_phone_number_id,
      displayNumber: mfr.whatsapp_display_number,
      from,
      profileName: typeof body.profile_name === "string" ? body.profile_name.slice(0, 120) : null,
      providerMessageId,
      text,
      media: mediaRef,
      referral,
      order: cart.length ? { catalogueId: "sandbox", items: cart } : null,
      aboutProduct: about ? { catalogueId: "sandbox", id: about } : null,
      form: form && token ? { token, fields: form } : null,
    });
    const result = await processWebhookPayload(svc, getAdapter("whatsapp"), payload, log.child({ simulated: true, by: caller.userId }), preuploaded);
    return json({ ok: result.messages.every((m) => m.ok), provider_message_id: providerMessageId, results: result.messages });
  } catch (e) {
    return errorResponse(e);
  }
});

// An IndiaMART enquiry for the caller's own company, as IndiaMART would push it.
async function simulateIndiaMart(req: Request): Promise<Response> {
  if (env("INDIAMART_PROVIDER", "sandbox") === "live") {
    throw new AppError(403, "sandbox_only", "The IndiaMART simulator only runs with INDIAMART_PROVIDER=sandbox");
  }
  const caller = await requireCaller(req);
  requireRole(caller, ["owner", "sales_head"]);
  const body = await readJson<Record<string, unknown>>(req);
  const mid = requireUuid(body.manufacturer_id, "manufacturer_id");
  if (mid !== caller.manufacturerId) {
    throw new AppError(403, "forbidden", "You can only test your own company", "manufacturer_id");
  }
  const im = (body.indiamart ?? {}) as Record<string, unknown>;
  const s = (k: string, max: number) => (typeof im[k] === "string" && im[k] ? String(im[k]).slice(0, max) : undefined);
  const digits = (s("mobile", 20) ?? "").replace(/[^0-9]/g, "");
  if (!/^(91)?[6-9]\d{9}$/.test(digits)) throw new AppError(400, "invalid_mobile", "Enter a 10 digit Indian mobile", "indiamart.mobile");
  const raw = {
    UNIQUE_QUERY_ID: s("query_id", 40) ?? `SIM-${Date.now()}`,
    QUERY_TYPE: "W",
    QUERY_TIME: new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 19).replace("T", " "),
    SENDER_NAME: s("name", 120) ?? "IndiaMART Buyer",
    SENDER_MOBILE: `+91-${digits.slice(-10)}`,
    SENDER_COMPANY: s("company", 200) ?? "",
    SENDER_CITY: s("city", 80) ?? "",
    SENDER_COUNTRY_ISO: "IN",
    QUERY_PRODUCT_NAME: s("product", 200) ?? "",
    QUERY_MESSAGE: s("message", 2000) ?? "",
  };
  const svc = serviceClient();
  const results = await ingestLeads(svc, mid, [raw], "simulated", log.child({ simulated: true, by: caller.userId }));
  const r = results[0];
  if (!r.ok) throw new AppError(400, "simulation_failed", r.error ?? "The enquiry was not saved");
  return json({ ok: true, query_id: r.query_id, duplicate: r.duplicate ?? false, prospect_id: r.prospect_id ?? null });
}
