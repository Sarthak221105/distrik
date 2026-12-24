// WhatsApp Cloud API (Meta) webhook format: parsing and X-Hub-Signature-256
// verification. Shared by the meta_cloud provider and the sandbox provider
// (the sandbox speaks the same payload format so simulations exercise the
// exact production parsing code).

import type { InboundExtra, InboundMessage, InboundReferral, MarketingPreference, StatusUpdate } from "./types.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

function tsToIso(ts: unknown): string {
  const n = Number(ts);
  if (Number.isFinite(n) && n > 0) return new Date(n * 1000).toISOString();
  return new Date().toISOString();
}

function str(v: unknown, max = 500): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

/** The `referral` object Meta adds to the first message from a Click to WhatsApp ad or boosted post. */
export function parseReferral(r: Any): InboundReferral | null {
  if (!r || typeof r !== "object") return null;
  const out: InboundReferral = {
    source_id: str(r.source_id, 64),
    source_type: str(r.source_type, 32),
    source_url: str(r.source_url, 1000),
    headline: str(r.headline, 200),
    body: str(r.body, 1000),
    media_type: str(r.media_type, 32),
    ctwa_clid: str(r.ctwa_clid, 500),
  };
  return out.source_id || out.ctwa_clid || out.source_url ? out : null;
}

/** The answers to a WhatsApp Flow come as a JSON string that includes the token we sent (docs read 2026-12-24). */
function parseForm(raw: unknown): InboundExtra | null {
  let a: Any;
  try {
    a = JSON.parse(String(raw));
  } catch {
    return null;
  }
  const token = str(a?.flow_token, 100);
  if (!token) return null;
  const fields = Object.entries(a).filter(([k, v]) => k !== "flow_token" && (typeof v === "string" || typeof v === "number")).slice(0, 20)
    .map(([k, v]) => [k.slice(0, 40), str(v, 300) ?? ""]);
  return { kind: "form", token, fields: Object.fromEntries(fields) };
}

/** A cart, a filled form, or a question asked from a product's page (docs read 2026-12-24). */
function parseExtra(m: Any): InboundExtra | null {
  if (m.type === "interactive" && m.interactive?.nfm_reply) return parseForm(m.interactive.nfm_reply.response_json);
  if (m.type === "order") {
    const items = (Array.isArray(m.order?.product_items) ? m.order.product_items : [])
      .map((x: Any) => ({ id: str(x?.product_retailer_id, 100) ?? "", qty: Math.floor(Number(x?.quantity)) }))
      .filter((x: { id: string; qty: number }) => x.id && Number.isFinite(x.qty) && x.qty > 0).slice(0, 100);
    return items.length ? { kind: "order", items } : null;
  }
  const about = str(m.context?.referred_product?.product_retailer_id, 100);
  return about ? { kind: "about_product", id: about } : null;
}

function* changeValues(payload: Any, field = "messages"): Generator<Any> {
  if (!payload || typeof payload !== "object") return;
  const entries = Array.isArray(payload.entry) ? payload.entry : [];
  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      if ((change?.field ?? "messages") !== field) continue;
      if (change?.value && typeof change.value === "object") yield change.value;
    }
  }
}

export function parseMetaInbound(payload: unknown): InboundMessage[] {
  const out: InboundMessage[] = [];
  for (const value of changeValues(payload)) {
    const phoneNumberId = String(value?.metadata?.phone_number_id ?? "");
    const contacts: Any[] = Array.isArray(value.contacts) ? value.contacts : [];
    const messages: Any[] = Array.isArray(value.messages) ? value.messages : [];
    for (const m of messages) {
      if (!m?.id || !m?.from) continue;
      const contact = contacts.find((c) => c?.wa_id === m.from) ?? contacts[0];
      const type = String(m.type ?? "text");
      let body: string | null = null;
      let media: InboundMessage["media"] = null;
      switch (type) {
        case "text":
          body = m.text?.body ?? null;
          break;
        case "order": // the buyer's own note; never the products, which could be named to look like an opt-in
          body = str(m.order?.text, 1000);
          break;
        case "button":
          body = m.button?.text ?? m.button?.payload ?? null;
          break;
        case "interactive":
          body = m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? null;
          break;
        case "image":
        case "document":
        case "audio":
        case "video":
        case "sticker": {
          const obj = m[type] ?? {};
          body = obj.caption ?? null;
          if (type !== "sticker" && obj.id) {
            media = {
              id: String(obj.id),
              type: type as "image" | "document" | "audio" | "video",
              mime: obj.mime_type ?? null,
              filename: obj.filename ?? null,
            };
          }
          break;
        }
        case "location":
          body = m.location ? `[location ${m.location.latitude},${m.location.longitude}] ${m.location.name ?? ""}`.trim() : null;
          break;
        default:
          body = null;
      }
      out.push({
        phoneNumberId,
        from: String(m.from),
        providerMessageId: String(m.id),
        body,
        sentAt: tsToIso(m.timestamp),
        profileName: contact?.profile?.name ?? null,
        media,
        type,
        referral: parseReferral(m.referral),
        extra: parseExtra(m),
      });
    }
  }
  return out;
}

export function parseMetaStatus(payload: unknown): StatusUpdate[] {
  const out: StatusUpdate[] = [];
  for (const value of changeValues(payload)) {
    const statuses: Any[] = Array.isArray(value.statuses) ? value.statuses : [];
    for (const s of statuses) {
      if (!s?.id || !s?.status) continue;
      const err = Array.isArray(s.errors) && s.errors.length
        ? [s.errors[0].code, s.errors[0].title, s.errors[0].error_data?.details].filter(Boolean).join(": ")
        : null;
      out.push({ providerMessageId: String(s.id), status: String(s.status), at: tsToIso(s.timestamp), error: err, free: s.pricing?.type === "free_entry_point" });
    }
  }
  return out;
}

/** Webhook field `user_preferences` (docs read 2026-12-24). A buyer who hides their number behind a username has no wa_id and can't be matched. */
export function parseMetaPreferences(payload: unknown): MarketingPreference[] {
  const out: MarketingPreference[] = [];
  for (const value of changeValues(payload, "user_preferences")) {
    for (const p of Array.isArray(value.user_preferences) ? value.user_preferences : []) {
      if (!p?.wa_id || p.category !== "marketing_messages" || !["stop", "resume"].includes(p.value)) continue;
      out.push({ phoneNumberId: String(value?.metadata?.phone_number_id ?? ""), from: String(p.wa_id), stop: p.value === "stop", at: tsToIso(p.timestamp) });
    }
  }
  return out;
}

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hmacSha256Hex(secret: string, body: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toHex(await crypto.subtle.sign("HMAC", key, enc.encode(body)));
}

/** Verifies X-Hub-Signature-256: sha256=<hex HMAC of the raw body with the app secret>. */
export async function verifyMetaSignature(secret: string, rawBody: string, headers: Headers): Promise<boolean> {
  if (!secret) return false;
  const header = headers.get("x-hub-signature-256") ?? "";
  const m = header.match(/^sha256=([0-9a-f]{64})$/i);
  if (!m) return false;
  const expected = await hmacSha256Hex(secret, rawBody);
  const got = m[1].toLowerCase();
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

/** Builds a Meta format inbound text/media webhook (used by the sandbox simulator and tests). */
export function buildMetaInboundPayload(opts: {
  phoneNumberId: string;
  displayNumber?: string | null;
  from: string;
  profileName?: string | null;
  providerMessageId: string;
  text?: string | null;
  media?: { type: "document" | "image"; id: string; mime: string; filename?: string | null } | null;
  timestamp?: number;
  referral?: Partial<InboundReferral> | null;
  /** A cart: the prices are filled in as WhatsApp would, so tests prove they are ignored. */
  order?: { catalogueId: string; items: { id: string; qty: number; price?: number }[] } | null;
  aboutProduct?: { catalogueId: string; id: string } | null;
  form?: { token: string; fields: Record<string, string> } | null;
}): Record<string, unknown> {
  const ts = String(opts.timestamp ?? Math.floor(Date.now() / 1000));
  // deno-lint-ignore no-explicit-any
  const message: Record<string, any> = { from: opts.from, id: opts.providerMessageId, timestamp: ts };
  if (opts.media) {
    message.type = opts.media.type;
    message[opts.media.type] = {
      id: opts.media.id,
      mime_type: opts.media.mime,
      ...(opts.media.type === "document" ? { filename: opts.media.filename ?? "document.pdf" } : {}),
      ...(opts.text ? { caption: opts.text } : {}),
    };
  } else if (opts.form) {
    message.type = "interactive";
    message.interactive = {
      type: "nfm_reply",
      nfm_reply: { name: "flow", body: "Sent", response_json: JSON.stringify({ ...opts.form.fields, flow_token: opts.form.token }) },
    };
  } else if (opts.order) {
    message.type = "order";
    message.order = {
      catalog_id: opts.order.catalogueId,
      ...(opts.text ? { text: opts.text } : {}),
      product_items: opts.order.items.map((i) => ({ product_retailer_id: i.id, quantity: i.qty, item_price: i.price ?? 1, currency: "INR" })),
    };
  } else {
    message.type = "text";
    message.text = { body: opts.text ?? "" };
    if (opts.aboutProduct) message.context = { referred_product: { catalog_id: opts.aboutProduct.catalogueId, product_retailer_id: opts.aboutProduct.id } };
  }
  if (opts.referral) message.referral = { ...opts.referral };
  return {
    object: "whatsapp_business_account",
    entry: [{
      id: "sandbox-waba",
      changes: [{
        field: "messages",
        value: {
          messaging_product: "whatsapp",
          metadata: { display_phone_number: opts.displayNumber ?? "", phone_number_id: opts.phoneNumberId },
          contacts: [{ profile: { name: opts.profileName ?? "" }, wa_id: opts.from }],
          messages: [message],
        },
      }],
    }],
  };
}
