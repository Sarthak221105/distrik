// connections: what is connected, what is missing, and proof that it works.
//
// Signed-in system admin:
//   POST { action: "status" }                       every service and manufacturer
//   POST { action: "test", manufacturer_id? }       the same, checked now
//   POST { action: "ai_test" }                      one small Claude call
//   POST { action: "go_live", manufacturer_id, test_event_code? }
//   POST { action: "purchase_check", manufacturer_id }   validate-only, spends nothing
// pg_cron with the worker secret, only while something waits:
//   POST { action: "sweep" }
//
// A missing key answers at once with no network. A set one is asked at most
// every 10 minutes unless a test is requested. When a check passes, waiting
// conversion events are queued and interrupted ad changes are pushed again;
// waiting ads are only listed for an admin to confirm.

import { getAdsProvider } from "../_shared/ads/provider.ts";
import { aiEnabled, anthropicTestCall, explainAiError, verifyAnthropicKey } from "../_shared/ai.ts";
import { requireCaller, requireRole } from "../_shared/auth.ts";
import { MetaCloudWhatsApp } from "../_shared/channel/providers.ts";
import {
  type Check,
  checkAnthropic,
  checkConversions,
  checkMetaAssets,
  checkMetaToken,
  checkWhatsApp,
  checkCreative,
  goLiveTest,
  type ManufacturerAssets,
  purchaseCheck,
  type TokenResult,
} from "../_shared/connections.ts";
import { BriaImages } from "../_shared/creative/bria.ts";
import { config, env, isHosted } from "../_shared/env.ts";
import { AppError, errorResponse, json, preflight, readJson, requireUuid } from "../_shared/http.ts";
import { logger } from "../_shared/log.ts";
import { rpc, serviceClient } from "../_shared/supabase.ts";
import { checkWorkerSecret } from "../_shared/worker.ts";

const log = logger({ fn: "connections" });
const FRESH_MS = 10 * 60_000;
const DEFAULT_REF = "META_SYSTEM_USER_TOKEN";

type Service = "meta_token" | "meta_assets" | "conversions" | "whatsapp" | "anthropic" | "creative";
interface Stored {
  service: Service;
  manufacturer_id: string | null;
  state: Check["state"];
  reason: string;
  sandbox: boolean;
  checked_at: string;
}
interface Target extends ManufacturerAssets {
  waiting_events: number;
  waiting_ads: number;
  products: number;
  products_with_photo: number;
  go_live: unknown;
  go_live_passed_at: string | null;
}
type Shown = Check & { checked_at: string | null };

function whatsappDeps() {
  const provider = config.whatsappProvider();
  const secrets: [string, string][] = [
    ["WHATSAPP_ACCESS_TOKEN", config.whatsappAccessToken()],
    ["WHATSAPP_APP_SECRET", config.whatsappAppSecret()],
    ["WHATSAPP_VERIFY_TOKEN", config.whatsappVerifyToken()],
  ];
  return {
    provider,
    missingSecrets: secrets.filter(([, v]) => !v).map(([k]) => k),
    numberInfo: (id: string) => new MetaCloudWhatsApp().numberInfo(id),
  };
}

async function runChecks(force: boolean) {
  const svc = serviceClient();
  const t = await rpc<{ checks: Stored[]; manufacturers: Target[] }>(svc, "connection_targets");
  const last = new Map(t.checks.map((c) => [`${c.service}:${c.manufacturer_id ?? ""}`, c]));

  /** Reuses a recent answer from the service; anything missing is always worked out again. */
  const check = async (service: Service, mid: string | null, missing: boolean, run: () => Promise<Check> | Check): Promise<Shown & { before: string }> => {
    const prev = last.get(`${service}:${mid ?? ""}`);
    if (!force && !missing && prev && prev.state !== "not_connected" && Date.now() - Date.parse(prev.checked_at) < FRESH_MS) {
      return { state: prev.state, reason: prev.reason, sandbox: prev.sandbox, checked_at: prev.checked_at, before: prev.state };
    }
    const c = await run();
    const before = await rpc<string>(svc, "record_connection_check", {
      p_service: service, p_manufacturer: mid, p_state: c.state, p_reason: c.reason, p_details: c.details ?? {}, p_sandbox: c.sandbox ?? false,
    });
    return { state: c.state, reason: c.reason, sandbox: c.sandbox, checked_at: new Date().toISOString(), before };
  };

  const tokens = new Map<string, Promise<TokenResult>>();
  const tokenFor = (ref: string | null) => {
    const key = ref || DEFAULT_REF;
    if (!tokens.has(key)) tokens.set(key, checkMetaToken(() => getAdsProvider(key)));
    return tokens.get(key)!;
  };

  const sandboxAds = config.metaAdsProvider() === "sandbox";
  const creativeName = config.creativeProvider();
  const [metaToken, anthropic, creative] = await Promise.all([
    check("meta_token", null, !sandboxAds && !env(DEFAULT_REF), async () => (await tokenFor(null)).check),
    check("anthropic", null, !aiEnabled(), () => checkAnthropic(aiEnabled(), verifyAnthropicKey, explainAiError)),
    check("creative", null, creativeName === "none" || (creativeName === "bria" && !config.briaToken()),
      () => checkCreative(creativeName, config.briaToken() !== "", () => new BriaImages(config.briaToken()).probe())),
  ]);

  // Photos that could only be framed get one more try once a service can cut
  // them out. The database remembers which were tried, so asking again is free.
  let retriedPhotos = 0;
  if (creative.state === "connected" && !creative.sandbox) {
    retriedPhotos = await rpc<number>(svc, "retry_framed_photos", { p_provider: creativeName });
  }

  const wa = whatsappDeps();
  let resumedEvents = 0, resumedOps = 0, newlyReady = false;
  const manufacturers = [];
  for (const m of t.manufacturers) {
    const noToken = !sandboxAds && /^META_[A-Z0-9_]+$/.test(m.token_ref || DEFAULT_REF) && !env(m.token_ref || DEFAULT_REF);
    const [assets, conversions, whatsapp] = await Promise.all([
      check("meta_assets", m.id, noToken || !m.page_id || !m.ad_account_id || !m.whatsapp_phone_number_id,
        async () => await checkMetaAssets(m, await tokenFor(m.token_ref))),
      check("conversions", m.id, noToken || !m.dataset_id || !m.waba_id, async () => checkConversions(m, await tokenFor(m.token_ref))),
      check("whatsapp", m.id, wa.missingSecrets.length > 0 || !m.whatsapp_phone_number_id, () => checkWhatsApp(m.whatsapp_phone_number_id, wa)),
    ]);
    if (conversions.state === "connected" && m.waiting_events > 0) {
      resumedEvents += await rpc<number>(svc, "resume_waiting_conversions", { p_manufacturer: m.id });
    }
    if (assets.state === "connected" && assets.before !== "connected") {
      resumedOps += await rpc<number>(svc, "resume_failed_ad_ops", { p_manufacturer: m.id });
      if (m.waiting_ads > 0) newlyReady = true;
    }
    const show = ({ before: _b, ...c }: Shown & { before: string }) => c;
    manufacturers.push({
      id: m.id, name: m.name, waiting_ads: m.waiting_ads, waiting_events: m.waiting_events,
      products: m.products, products_with_photo: m.products_with_photo,
      go_live: m.go_live, go_live_passed_at: m.go_live_passed_at,
      meta_assets: show(assets), conversions: show(conversions), whatsapp: show(whatsapp),
    });
  }
  if (newlyReady) await rpc(svc, "notify_waiting_ads_ready");

  // WhatsApp has no platform-wide call to make: it is as connected as its numbers.
  const numbers = manufacturers.map((m) => m.whatsapp);
  const whatsapp: Check = wa.provider === "sandbox"
    ? { state: "connected", sandbox: true, reason: "Sandbox: messages are not really sent" }
    : wa.missingSecrets.length
      ? { state: "not_connected", reason: `Secrets not set: ${wa.missingSecrets.join(", ")}` }
      : numbers.find((n) => n.state === "error") ?? numbers.find((n) => n.state === "connected") ??
        { state: "not_connected", reason: "The secrets are set. Connect a manufacturer's number under Tenants to test them." };

  const strip = ({ before: _b, ...c }: Shown & { before: string }) => c;
  return {
    live_project: isHosted(),
    services: {
      meta_token: strip(metaToken),
      whatsapp: { state: whatsapp.state, reason: whatsapp.reason, sandbox: whatsapp.sandbox ?? false },
      anthropic: strip(anthropic),
      creative: strip(creative),
    },
    manufacturers,
    resumed: { events: resumedEvents, ad_changes: resumedOps, photos: retriedPhotos },
  };
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  try {
    if (req.method !== "POST") throw new AppError(405, "method_not_allowed", "POST only");
    if (req.headers.has("x-worker-secret")) {
      checkWorkerSecret(req);
      const r = await runChecks(false);
      log.info("connections_sweep", { meta: r.services.meta_token.state, ...r.resumed });
      return json({ ok: true, resumed: r.resumed });
    }

    requireRole(await requireCaller(req), ["system_admin"]);
    const body = await readJson<Record<string, unknown>>(req);
    switch (body.action) {
      case "status":
        return json(await runChecks(false));
      case "test":
        return json(await runChecks(true));
      case "ai_test": {
        if (!aiEnabled()) return json({ ok: false, reason: "The secret ANTHROPIC_API_KEY is not set" });
        try {
          return json({ ok: true, ...(await anthropicTestCall()) });
        } catch (e) {
          return json({ ok: false, reason: explainAiError(e) });
        }
      }
      case "go_live": {
        const mid = requireUuid(body.manufacturer_id, "manufacturer_id");
        const code = typeof body.test_event_code === "string" ? body.test_event_code.trim() : "";
        if (code && !/^[A-Za-z0-9_-]{3,40}$/.test(code)) {
          throw new AppError(400, "invalid_input", "That is not a test event code", "test_event_code");
        }
        const svc = serviceClient();
        const { manufacturers } = await rpc<{ manufacturers: Target[] }>(svc, "connection_targets");
        const m = manufacturers.find((x) => x.id === mid);
        if (!m) throw new AppError(404, "not_found", "Manufacturer not found");
        const token = await checkMetaToken(() => getAdsProvider(m.token_ref));
        const result = await goLiveTest(m, token, { testEventCode: code || env("META_CAPI_TEST_EVENT_CODE") || null });
        await rpc(svc, "record_go_live", { p_manufacturer: mid, p_result: result });
        log.info("go_live_test", { manufacturer_id: mid, ok: result.ok, sandbox: result.sandbox, failed: result.steps.filter((s) => s.status === "fail").map((s) => s.key) });
        return json(result);
      }
      case "purchase_check": {
        const mid = requireUuid(body.manufacturer_id, "manufacturer_id");
        const svc = serviceClient();
        const { manufacturers } = await rpc<{ manufacturers: Target[] }>(svc, "connection_targets");
        const m = manufacturers.find((x) => x.id === mid);
        if (!m) throw new AppError(404, "not_found", "Manufacturer not found");
        const result = await purchaseCheck(m, await checkMetaToken(() => getAdsProvider(m.token_ref)));
        await rpc(svc, "record_purchase_check", { p_manufacturer: mid, p_result: result });
        log.info("purchase_check", { manufacturer_id: mid, ok: result.ok, sandbox: result.sandbox, variant: result.variant });
        return json(result);
      }
      default:
        throw new AppError(400, "invalid_action", "action must be status, test, ai_test, go_live or purchase_check");
    }
  } catch (e) {
    return errorResponse(e);
  }
});
