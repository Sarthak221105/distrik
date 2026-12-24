// Is each outside service connected? One shared check per service, each
// returning not_connected (something is missing), connected (it answered) or
// error (it is set but refused), with a plain reason. A secret's value never
// appears in a result: missing secrets are named, and Meta's messages are
// redacted in ads/meta.ts.
//
// Pure of the database, with every outside call injected, so each key can be
// tested missing, wrong and valid.

import { type AdCampaignSpec, type AdsProvider, AdsProviderError, type HealthReport, isConnectionError, type PurchaseVariant, type TokenReport } from "./ads/provider.ts";
import { errorMessage } from "./log.ts";
import { solidPng } from "./png.ts";

export type ConnectionState = "not_connected" | "connected" | "error";
export interface Check {
  state: ConnectionState;
  reason: string;
  sandbox?: boolean;
  details?: Record<string, unknown>;
}

/**
 * Checked against Meta's docs on 2026-12-24: Click to WhatsApp ads need the
 * first group, Conversions API for business messaging the second. Meta says a
 * business system user may also need business_management to read Pages.
 */
export const ADS_PERMISSIONS = ["ads_management", "pages_manage_ads", "pages_read_engagement", "pages_show_list"];
export const CONVERSION_PERMISSIONS = ["whatsapp_business_management", "whatsapp_business_manage_events"];

export interface ManufacturerAssets {
  id: string;
  name: string;
  page_id: string | null;
  ad_account_id: string | null;
  waba_id: string | null;
  dataset_id: string | null;
  token_ref: string | null;
  whatsapp_phone_number_id: string | null;
  whatsapp_display_number: string | null;
}

const list = (items: string[]) => items.join(", ");

function failed(e: unknown): Check {
  if (e instanceof AdsProviderError && e.code === "token_missing") {
    return { state: "not_connected", reason: `${e.message}. Add it in Supabase under Edge Functions, Secrets.` };
  }
  return { state: "error", reason: errorMessage(e) };
}

export interface TokenResult {
  check: Check;
  provider: AdsProvider | null;
  report: TokenReport | null;
}

/** The Meta token: is it set, does Meta accept it, and may it run ads? */
export async function checkMetaToken(getProvider: () => Promise<AdsProvider>): Promise<TokenResult> {
  let provider: AdsProvider;
  let report: TokenReport;
  try {
    provider = await getProvider();
    report = await provider.tokenReport();
  } catch (e) {
    return { check: failed(e), provider: null, report: null };
  }
  if (provider.name === "sandbox") {
    return { check: { state: "connected", sandbox: true, reason: "Sandbox: no real Meta account, results are made up" }, provider, report };
  }
  const who = report.name ? `Meta accepts the token (${report.name})` : "Meta accepts the token";
  if (!report.permissions) {
    return { check: { state: "connected", reason: `${who}. Meta would not list its permissions; the go-live test proves them.` }, provider, report };
  }
  const missing = ADS_PERMISSIONS.filter((p) => !report.permissions!.includes(p));
  if (missing.length) {
    return { check: { state: "error", reason: `${who}, but it lacks: ${list(missing)}`, details: { missing } }, provider, report };
  }
  return { check: { state: "connected", reason: `${who} and it can run ads` }, provider, report };
}

/** One manufacturer's Page, ad account and the Page's WhatsApp link. */
export async function checkMetaAssets(m: ManufacturerAssets, token: TokenResult): Promise<Check & { health?: HealthReport }> {
  const missing = [
    !m.page_id && "Facebook Page id",
    !m.ad_account_id && "ad account id",
    !m.whatsapp_phone_number_id && "WhatsApp number",
  ].filter(Boolean) as string[];
  if (missing.length) return { state: "not_connected", reason: `Missing: ${list(missing)}`, details: { missing } };
  if (!token.provider || token.check.state !== "connected") {
    return token.check.state === "error"
      ? { state: "error", reason: `Meta token: ${token.check.reason}` }
      : { state: "not_connected", reason: "Waiting for the Meta token" };
  }
  try {
    const health = await token.provider.health(m.ad_account_id!, m.page_id, m.whatsapp_display_number);
    const bad = health.checks.filter((c) => !c.ok);
    const sandbox = token.provider.name === "sandbox";
    return bad.length
      ? { state: "error", reason: bad.map((c) => c.detail).join("; "), health, sandbox }
      : { state: "connected", reason: sandbox ? "Sandbox assets" : "Ad account, Page and WhatsApp link all answer", health, sandbox };
  } catch (e) {
    return failed(e);
  }
}

/** Conversions API: ids and permission. Only the go-live test proves delivery. */
export function checkConversions(m: ManufacturerAssets, token: TokenResult): Check {
  const missing = [!m.dataset_id && "dataset id", !m.waba_id && "WhatsApp Business Account id"].filter(Boolean) as string[];
  if (missing.length) return { state: "not_connected", reason: `Missing: ${list(missing)}`, details: { missing } };
  if (token.provider?.name === "sandbox") return { state: "connected", sandbox: true, reason: "Sandbox: events go nowhere" };
  // A token that cannot run ads may still send events, so look at the token itself.
  if (!token.report) {
    return token.check.state === "error"
      ? { state: "error", reason: `Meta token: ${token.check.reason}` }
      : { state: "not_connected", reason: "Waiting for the Meta token" };
  }
  const lacking = CONVERSION_PERMISSIONS.filter((p) => token.report!.permissions && !token.report!.permissions.includes(p));
  if (lacking.length) return { state: "error", reason: `The Meta token lacks: ${list(lacking)}`, details: { missing: lacking } };
  return { state: "connected", reason: "Ids and token are set. The go-live test proves an event arrives." };
}

export interface WhatsAppDeps {
  provider: string;
  /** Names of WhatsApp secrets that are not set. */
  missingSecrets: string[];
  numberInfo(phoneNumberId: string): Promise<{ display: string | null; name: string | null }>;
}

export async function checkWhatsApp(phoneNumberId: string | null, deps: WhatsAppDeps): Promise<Check> {
  if (deps.provider === "sandbox") {
    return phoneNumberId
      ? { state: "connected", sandbox: true, reason: "Sandbox: messages are not really sent" }
      : { state: "not_connected", sandbox: true, reason: "No WhatsApp number yet; connect it under Tenants" };
  }
  if (deps.missingSecrets.length) return { state: "not_connected", reason: `Secrets not set: ${list(deps.missingSecrets)}` };
  if (!phoneNumberId) return { state: "not_connected", reason: "No WhatsApp number yet; connect it under Tenants" };
  try {
    const n = await deps.numberInfo(phoneNumberId);
    return { state: "connected", reason: `WhatsApp answers for ${[n.name, n.display].filter(Boolean).join(", ") || phoneNumberId}` };
  } catch (e) {
    return { state: "error", reason: errorMessage(e) };
  }
}

export async function checkAnthropic(keySet: boolean, verify: () => Promise<string>, explain: (e: unknown) => string): Promise<Check> {
  if (!keySet) {
    return { state: "not_connected", reason: "The secret ANTHROPIC_API_KEY is not set. Rules are used instead of Claude until it is." };
  }
  try {
    return { state: "connected", reason: `The key works for ${await verify()}` };
  } catch (e) {
    return { state: "error", reason: explain(e) };
  }
}

/** Ads are made without an image service too; it only adds photographic backgrounds. */
export async function checkCreative(provider: string, keySet: boolean, probe: () => Promise<void>): Promise<Check> {
  if (provider === "sandbox") return { state: "connected", sandbox: true, reason: "Sandbox: backgrounds are simple drawings, not photographs" };
  if (provider === "none") return { state: "not_connected", reason: "Switched off. Product photos and ads are made with plain layouts." };
  if (provider !== "bria") return { state: "error", reason: `CREATIVE_PROVIDER is ${provider}; use bria, sandbox or none` };
  if (!keySet) return { state: "not_connected", reason: "The secret BRIA_API_TOKEN is not set. Product photos and ads are made with plain layouts until it is." };
  try {
    await probe();
    return { state: "connected", reason: "Bria did not refuse the key. The first image proves it can make them." };
  } catch (e) {
    return { state: "error", reason: errorMessage(e) };
  }
}

// ---------------------------------------------------------------------------
// Go-live test
// ---------------------------------------------------------------------------
export interface GoLiveStep {
  key: string;
  label: string;
  status: "pass" | "fail" | "skipped";
  detail: string;
}
export interface GoLiveResult {
  ok: boolean;
  sandbox: boolean;
  steps: GoLiveStep[];
  at: string;
}

function isoIn(days: number, now: Date): string {
  return new Date(now.getTime() + days * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);
}

/** The throwaway ad used by the checks: always paused, with a start a month away. */
function testSpec(m: ManufacturerAssets, now: Date, imageHashes: string[]): AdCampaignSpec {
  return {
    adCampaignId: crypto.randomUUID(),
    adAccountId: m.ad_account_id!,
    pageId: m.page_id!,
    whatsappDisplayNumber: m.whatsapp_display_number,
    name: "Distrik go-live test (safe to delete)",
    city: "Indore",
    latitude: 22.7196,
    longitude: 75.8577,
    radiusKm: 10,
    dailyBudgetPaise: 50_000,
    startsOn: isoIn(30, now),
    endsOn: isoIn(31, now),
    headline: "Connection test",
    body: "This paused ad tests the connection and is deleted straight away.",
    imageHashes,
    prefilledText: "Hi, please send me rates and offers.",
    allPaused: true,
  };
}

export interface PurchaseCheck {
  ok: boolean;
  sandbox: boolean;
  variant: PurchaseVariant | null;
  detail: string;
  at: string;
}

/** Will Meta accept an ad that looks for buyers on this account, and in which form? */
export async function purchaseCheck(m: ManufacturerAssets, token: TokenResult, now = new Date()): Promise<PurchaseCheck> {
  const sandbox = token.provider?.name === "sandbox";
  const result = (variant: PurchaseVariant | null, detail: string): PurchaseCheck => ({ ok: variant !== null, sandbox, variant, detail, at: now.toISOString() });
  const assets = await checkMetaAssets(m, token);
  if (assets.state !== "connected") return result(null, assets.reason);
  const conv = checkConversions(m, token);
  if (conv.state !== "connected") return result(null, conv.reason);
  try {
    const r = await token.provider!.checkPurchase(testSpec(m, now, []), m.dataset_id!);
    return result(r.variant, r.detail);
  } catch (e) {
    return result(null, errorMessage(e));
  }
}

/**
 * Proves the live path end to end without spending: the campaign, ad set and
 * ad are all created paused with a start a month away, then deleted. Every
 * step runs only if the ones it needs passed.
 */
export async function goLiveTest(
  m: ManufacturerAssets,
  token: TokenResult,
  opts: { testEventCode: string | null; now?: Date },
): Promise<GoLiveResult> {
  const now = opts.now ?? new Date();
  const steps: GoLiveStep[] = [];
  const add = (key: string, label: string, status: GoLiveStep["status"], detail: string) => steps.push({ key, label, status, detail });
  const done = (): GoLiveResult => ({
    // Without carousels, ads still run with images.
    ok: steps.every((s) => s.status === "pass" || s.key === "carousel"),
    sandbox: token.provider?.name === "sandbox",
    steps,
    at: now.toISOString(),
  });

  const tokenOk = token.check.state === "connected";
  add("token", "Token and permissions", tokenOk ? "pass" : "fail", token.check.reason);

  const assets = await checkMetaAssets(m, token);
  if (assets.health) {
    const LABEL: Record<string, string> = {
      account: "Ad account", currency: "Account currency", timezone: "Account time zone", page: "Facebook Page", whatsapp_link: "WhatsApp link",
    };
    for (const c of assets.health.checks) add(c.key, LABEL[c.key] ?? c.key, c.ok ? "pass" : "fail", c.detail);
  } else {
    add("assets", "Ad account, Page and WhatsApp", "fail", assets.reason);
  }

  const provider = token.provider;
  if (!provider || assets.state !== "connected") {
    add("create", "Create a paused test ad", "skipped", "Fix the steps above first");
    add("delete", "Delete the test ad", "skipped", "Nothing was created");
  } else {
    let campaignId: string | null = null;
    try {
      const hash = await provider.uploadImage(m.ad_account_id!, await solidPng(1080, [255, 106, 31]), "distrik-go-live-test.png");
      const created = await provider.createCampaign({
        ...testSpec(m, now, [hash]),
        extras: [{ kind: "carousel", cards: ["One", "Two", "Three"].map((title) => ({ imageHash: hash, title })) }],
      });
      campaignId = created.metaCampaignId;
      add("create", "Create a paused test ad", "pass", "Campaign, ad set, creative and ad were created, all paused");
      const no = created.refused?.[0]?.reason;
      add("carousel", "Carousel ads (optional)", no ? "fail" : "pass", no ? `Meta refused the carousel, so ads run with images only. ${no}` : "Meta accepts a carousel");
    } catch (e) {
      add("create", "Create a paused test ad", "fail", errorMessage(e));
    }
    if (campaignId) {
      try {
        await provider.deleteCampaign(campaignId);
        add("delete", "Delete the test ad", "pass", "The test campaign is gone");
      } catch (e) {
        add("delete", "Delete the test ad", "fail",
          `Delete campaign ${campaignId} by hand in Ads Manager. It is paused and cannot spend. ${errorMessage(e)}`);
      }
    } else {
      add("delete", "Delete the test ad", "skipped", "Nothing was created");
    }
  }

  const conv = checkConversions(m, token);
  if (conv.state !== "connected" || !provider) {
    add("conversion", "Send a test conversion", "fail", conv.reason);
  } else if (!opts.testEventCode && provider.name !== "sandbox") {
    add("conversion", "Send a test conversion", "fail", "Enter the test event code from Events Manager, Test events");
  } else {
    try {
      await provider.sendConversion(m.dataset_id!, m.waba_id!, {
        eventName: "LeadSubmitted",
        eventId: `go-live:${crypto.randomUUID()}`,
        eventTime: now,
        ctwaClid: "distrik-go-live-test",
        valuePaise: null,
      }, opts.testEventCode);
      add("conversion", "Send a test conversion", "pass", provider.name === "sandbox"
        ? "Sandbox: nothing was sent to Meta"
        : "Meta received it. Check it appears under Test events in Events Manager.");
    } catch (e) {
      const hint = isConnectionError(e) ? "" : " Meta may refuse the made-up click id this test uses; its docs do not say.";
      add("conversion", "Send a test conversion", "fail", `${errorMessage(e)}${hint}`);
    }
  }
  return done();
}
