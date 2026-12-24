// Ads providers, selected by META_ADS_PROVIDER: sandbox (default: no network,
// deterministic numbers) or meta (the Marketing API, ./meta.ts).
//
// Money crosses this interface in integer paise only.

import { config, env } from "../env.ts";

/**
 * How a purchase campaign's ad set asks for buyers. Meta's pages disagree, so
 * both documented forms are tried in validate-only mode and the accepted one
 * is stored (see purchaseGoal in meta.ts).
 */
export const PURCHASE_VARIANTS = ["offsite", "messaging"] as const;
export type PurchaseVariant = (typeof PURCHASE_VARIANTS)[number];

export interface AdCampaignSpec {
  adCampaignId: string;
  adAccountId: string;
  pageId: string;
  whatsappDisplayNumber: string | null;
  name: string;
  city: string;
  latitude: number;
  longitude: number;
  radiusKm: number;
  dailyBudgetPaise: number;
  startsOn: string; // YYYY-MM-DD, Asia/Kolkata
  endsOn: string | null;
  headline: string;
  body: string;
  /** Hashes from uploadImage; one ad is created per image. */
  imageHashes: string[];
  prefilledText: string;
  /** Tappable questions, shown instead of the prefilled message. Empty for a prefilled ad. */
  questions?: string[];
  /** "View catalogue" in the greeting. Only for a prefilled ad whose catalogue is connected and has something to show. */
  catalogueButton?: boolean;
  /** From the template's targeting. */
  ageMin?: number;
  /** Set for a purchase campaign: find people likely to order, not just to chat. */
  purchase?: { datasetId: string; variant: PurchaseVariant };
  /** Run beside the images. Refused by Meta: left out, with the reason in CreatedCampaign.refused. */
  extras?: AdExtra[];
  /** Go-live test: the ad set and ads are created paused too, so nothing can ever deliver. */
  allPaused?: boolean;
}

export type AdExtra =
  | { kind: "video"; videoId: string; thumbHash: string }
  | { kind: "carousel"; cards: { imageHash: string; title: string }[] };

export interface CreatedCampaign {
  metaCampaignId: string;
  metaAdsetId: string;
  /** Images first, in order. `extra` is the index into spec.extras. */
  ads: { metaAdId: string; label: string; extra?: number }[];
  refused?: { extra: number; reason: string }[];
  /** Why Meta refused the "View catalogue" button; the ads were made without it. */
  noButton?: string;
}

export interface CampaignRef {
  metaCampaignId: string;
  dailyBudgetPaise: number;
  /** Lets the sandbox split its made-up spend over the campaign's real ads. */
  adIds?: string[];
}

export interface CampaignDayInsight {
  metaCampaignId: string;
  day: string; // YYYY-MM-DD in the ad account's time zone (Asia/Kolkata)
  spendPaise: number;
  impressions: number;
  clicks: number;
  conversationsStarted: number;
  perAd: Record<string, { spend_paise: number; conversations: number }>;
}

export interface AccountState {
  amountSpentPaise: number;
  spendCapPaise: number | null; // null: no cap
  currency: string;
  timezone: string;
  accountStatus: number; // 1 = active
}

export interface AdsetChanges {
  dailyBudgetPaise: number;
  endsOn: string | null;
  radiusKm: number;
  latitude: number;
  longitude: number;
  ageMin?: number;
}

/** One more ad inside a running ad set. Made paused; setAdActive starts it. */
export interface NewAd {
  adAccountId: string;
  pageId: string;
  metaAdsetId: string;
  name: string;
  imageHash: string;
  headline: string;
  body: string;
  prefilledText: string;
  questions?: string[];
  catalogueButton?: boolean;
}

/** What people saw of one ad over a range of days. */
export interface AdReach { impressions: number; frequency: number; conversations: number }

export interface AdReview { metaAdId: string; status: ReviewStatus }
export type ReviewStatus = "in_review" | "approved" | "rejected" | "with_issues";

/** Who a token belongs to and what it may do. `permissions` is null when Meta would not list them. */
export interface TokenReport {
  id: string;
  name: string | null;
  permissions: string[] | null;
}

export interface HealthReport {
  ok: boolean;
  checks: { key: string; ok: boolean; detail: string }[];
}

/** One Conversions API event for a buyer who came from a Click to WhatsApp ad. */
export interface ConversionEvent {
  eventName: "LeadSubmitted" | "QualifiedLead" | "Purchase";
  /** Unique per event (our event_key); Meta does not deduplicate business messaging events. */
  eventId: string;
  eventTime: Date;
  ctwaClid: string;
  valuePaise: number | null;
}

export interface AdsProvider {
  readonly name: string;
  uploadImage(adAccountId: string, bytes: Uint8Array, filename: string): Promise<string>;
  /** Starts Meta's processing; the video can be used once videoStatus says ready. */
  uploadVideo(adAccountId: string, bytes: Uint8Array, filename: string): Promise<string>;
  videoStatus(videoId: string): Promise<{ state: "ready" | "processing" | "failed"; detail: string }>;
  createCampaign(spec: AdCampaignSpec): Promise<CreatedCampaign>;
  setCampaignActive(metaCampaignId: string, active: boolean): Promise<void>;
  setAdActive(metaAdId: string, active: boolean): Promise<void>;
  addAd(ad: NewAd): Promise<{ metaAdId: string; noButton?: string }>;
  deleteAd(metaAdId: string): Promise<void>;
  /** Meta's review of one ad that is switched on. */
  reviewAd(metaAdId: string): Promise<{ status: ReviewStatus; reason: string | null }>;
  /** Totals per ad for whole days, first to last. Reach can't be added up from single days. */
  adReach(adAccountId: string, metaCampaignIds: string[], since: string, until: string): Promise<Record<string, AdReach>>;
  updateAdset(metaAdsetId: string, changes: AdsetChanges): Promise<void>;
  insights(adAccountId: string, campaigns: CampaignRef[], days: string[]): Promise<CampaignDayInsight[]>;
  /** The campaign's status, and that of each ad Meta said something about. */
  review(metaCampaignId: string): Promise<{ status: ReviewStatus; reason: string | null; ads: AdReview[] }>;
  account(adAccountId: string): Promise<AccountState>;
  setSpendCap(adAccountId: string, spendCapPaise: number): Promise<void>;
  tokenReport(): Promise<TokenReport>;
  /** With whatsappNumber (display form), also checks the Page is linked to that number. */
  health(adAccountId: string, pageId: string | null, whatsappNumber?: string | null): Promise<HealthReport>;
  deleteCampaign(metaCampaignId: string): Promise<void>;
  /** Asks Meta which purchase form it accepts for this ad set. Creates no ad and spends nothing. */
  checkPurchase(spec: Omit<AdCampaignSpec, "purchase">, datasetId: string): Promise<{ variant: PurchaseVariant | null; detail: string }>;
  /** testEventCode is for the go-live test only; real events never carry one. */
  sendConversion(
    datasetId: string,
    wabaId: string,
    event: ConversionEvent,
    testEventCode?: string | null,
  ): Promise<{ eventsReceived: number; fbtraceId: string | null }>;
}

export class AdsProviderError extends Error {
  constructor(readonly code: string, message: string, readonly retryable = false) {
    super(message);
    this.name = "AdsProviderError";
  }
}

/**
 * Errors that mean "the connection is not there yet" rather than "this job is
 * wrong": the work waits and resumes once the connection check passes.
 */
export function isConnectionError(e: unknown): e is AdsProviderError {
  return e instanceof AdsProviderError && ["token_missing", "token_invalid", "permission_denied"].includes(e.code);
}

/** Small deterministic hash so the sandbox returns the same numbers for the same campaign and day. */
function unit(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

/** Local and staging: no network, deterministic spend between 60% and 120% of the daily budget. */
export class SandboxAds implements AdsProvider {
  readonly name = "sandbox";
  readonly calls: { op: string; args: unknown[] }[] = [];
  private spent = new Map<string, number>();
  private caps = new Map<string, number>();

  /** The sandbox has no account; the worker tells it what has been spent so far. */
  setAmountSpent(adAccountId: string, paise: number) {
    this.spent.set(adAccountId, paise);
  }

  uploadImage(adAccountId: string, _bytes: Uint8Array, filename: string): Promise<string> {
    this.calls.push({ op: "uploadImage", args: [adAccountId, filename] });
    return Promise.resolve(`sbx-img-${unit(filename).toString(36).slice(2, 10)}`);
  }
  uploadVideo(adAccountId: string, _bytes: Uint8Array, filename: string): Promise<string> {
    this.calls.push({ op: "uploadVideo", args: [adAccountId, filename] });
    return Promise.resolve(`sbx-vid-${unit(filename).toString(36).slice(2, 10)}`);
  }
  videoStatus(_videoId: string): Promise<{ state: "ready" | "processing" | "failed"; detail: string }> {
    return Promise.resolve({ state: "ready", detail: "Sandbox" });
  }
  createCampaign(spec: AdCampaignSpec): Promise<CreatedCampaign> {
    this.calls.push({ op: "createCampaign", args: [spec.adCampaignId, spec.purchase ?? null, spec.catalogueButton ?? false] });
    const short = spec.adCampaignId.replace(/-/g, "").slice(0, 10);
    // One ad per image, like Meta; two when the template has none (an A/B pair).
    const images = spec.imageHashes.length || 2;
    const labels = Array.from({ length: images + (spec.extras?.length ?? 0) }, (_, i) => `Creative ${String.fromCharCode(65 + i)}`);
    return Promise.resolve({
      metaCampaignId: `sbx-cmp-${short}`,
      metaAdsetId: `sbx-set-${short}`,
      ads: labels.map((label, i) => ({
        metaAdId: `sbx-ad-${short}-${String.fromCharCode(97 + i)}`,
        label,
        ...(i >= images ? { extra: i - images } : {}),
      })),
    });
  }
  setCampaignActive(metaCampaignId: string, active: boolean): Promise<void> {
    this.calls.push({ op: active ? "resume" : "pause", args: [metaCampaignId] });
    return Promise.resolve();
  }
  setAdActive(metaAdId: string, active: boolean): Promise<void> {
    this.calls.push({ op: active ? "resumeAd" : "pauseAd", args: [metaAdId] });
    return Promise.resolve();
  }
  addAd(ad: NewAd): Promise<{ metaAdId: string; noButton?: string }> {
    this.calls.push({ op: "addAd", args: [ad.metaAdsetId, ad.name, ad.catalogueButton ?? false] });
    return Promise.resolve({ metaAdId: `sbx-ad-${crypto.randomUUID().slice(0, 13)}` });
  }
  deleteAd(metaAdId: string): Promise<void> {
    this.calls.push({ op: "deleteAd", args: [metaAdId] });
    return Promise.resolve();
  }
  reviewAd(_metaAdId: string): Promise<{ status: ReviewStatus; reason: string | null }> {
    return Promise.resolve({ status: "approved", reason: null });
  }
  /** Nothing to measure: the sandbox makes up spend and chats, not how often a person saw an ad. */
  adReach(): Promise<Record<string, AdReach>> {
    return Promise.resolve({});
  }
  updateAdset(metaAdsetId: string, changes: AdsetChanges): Promise<void> {
    this.calls.push({ op: "updateAdset", args: [metaAdsetId, changes.dailyBudgetPaise] });
    return Promise.resolve();
  }
  insights(_adAccountId: string, campaigns: CampaignRef[], days: string[]): Promise<CampaignDayInsight[]> {
    return Promise.resolve(campaigns.flatMap((c) => days.map((day) => {
      const id = c.metaCampaignId;
      const r = unit(`${id}:${day}`);
      const spendPaise = Math.round(c.dailyBudgetPaise * (0.6 + 0.6 * r));
      const conversationsStarted = Math.max(0, Math.round(spendPaise / 4500 * (0.7 + 0.6 * unit(`c:${day}`))));
      const short = id.replace(/^sbx-cmp-/, "");
      const ads = c.adIds?.length ? c.adIds : [`sbx-ad-${short}-a`, `sbx-ad-${short}-b`];
      // Uneven shares, the last ad taking what rounding leaves, so they add up exactly.
      const weights = ads.map((ad) => 0.5 + unit(`w:${ad}`));
      const total = weights.reduce((a, b) => a + b, 0);
      const perAd: Record<string, { spend_paise: number; conversations: number }> = {};
      let restSpend = spendPaise, restConv = conversationsStarted;
      ads.forEach((ad, i) => {
        const last = i === ads.length - 1;
        const s = last ? restSpend : Math.min(restSpend, Math.round(spendPaise * weights[i] / total));
        const n = last ? restConv : Math.min(restConv, Math.round(conversationsStarted * weights[i] / total));
        perAd[ad] = { spend_paise: s, conversations: n };
        restSpend -= s;
        restConv -= n;
      });
      return {
        metaCampaignId: id,
        day,
        spendPaise,
        impressions: Math.round(spendPaise / 100 * (55 + 30 * r)),
        clicks: Math.round(conversationsStarted * 1.6),
        conversationsStarted,
        perAd,
      };
    })));
  }
  review(_metaCampaignId: string): Promise<{ status: ReviewStatus; reason: string | null; ads: AdReview[] }> {
    return Promise.resolve({ status: "approved", reason: null, ads: [] });
  }
  account(adAccountId: string): Promise<AccountState> {
    return Promise.resolve({
      amountSpentPaise: this.spent.get(adAccountId) ?? 0,
      spendCapPaise: this.caps.get(adAccountId) ?? null,
      currency: "INR",
      timezone: "Asia/Kolkata",
      accountStatus: 1,
    });
  }
  setSpendCap(adAccountId: string, spendCapPaise: number): Promise<void> {
    this.calls.push({ op: "setSpendCap", args: [adAccountId, spendCapPaise] });
    this.caps.set(adAccountId, spendCapPaise);
    return Promise.resolve();
  }
  sendConversion(
    datasetId: string,
    wabaId: string,
    event: ConversionEvent,
    _testEventCode?: string | null,
  ): Promise<{ eventsReceived: number; fbtraceId: string | null }> {
    this.calls.push({ op: "sendConversion", args: [datasetId, wabaId, event] });
    return Promise.resolve({ eventsReceived: 1, fbtraceId: `sbx-${event.eventId}` });
  }
  tokenReport(): Promise<TokenReport> {
    return Promise.resolve({ id: "sandbox", name: "Sandbox", permissions: null });
  }
  deleteCampaign(metaCampaignId: string): Promise<void> {
    this.calls.push({ op: "deleteCampaign", args: [metaCampaignId] });
    return Promise.resolve();
  }

  checkPurchase(spec: Omit<AdCampaignSpec, "purchase">, datasetId: string): Promise<{ variant: PurchaseVariant | null; detail: string }> {
    this.calls.push({ op: "checkPurchase", args: [spec.adAccountId, datasetId] });
    return Promise.resolve({ variant: "offsite", detail: "Sandbox: Meta was not asked" });
  }

  health(_adAccountId: string, pageId: string | null, _whatsappNumber?: string | null): Promise<HealthReport> {
    const checks = [
      { key: "account", ok: true, detail: "Sandbox ad account" },
      { key: "page", ok: Boolean(pageId), detail: pageId ? "Sandbox page" : "No Page id" },
    ];
    return Promise.resolve({ ok: checks.every((c) => c.ok), checks });
  }
  /** Test helper. */
  spendCapOf(adAccountId: string): number | undefined {
    return this.caps.get(adAccountId);
  }
}

/**
 * meta_assets.token_ref names the secret that holds the token. Only META_*
 * names are accepted, so a stored reference can never point at another
 * secret (the service role key, the worker secret).
 */
export function tokenFromRef(ref: string | null | undefined): string {
  const name = (ref || "META_SYSTEM_USER_TOKEN").trim();
  if (!/^META_[A-Z0-9_]{1,60}$/.test(name)) {
    throw new AdsProviderError("invalid_token_ref", `Token reference ${name} is not allowed; use a META_* secret`);
  }
  const token = env(name);
  if (!token) throw new AdsProviderError("token_missing", `The secret ${name} is not set`);
  return token;
}

export async function getAdsProvider(tokenRef?: string | null): Promise<AdsProvider> {
  const name = config.metaAdsProvider();
  if (name === "sandbox") return new SandboxAds();
  if (name === "meta") {
    const { MetaMarketingApi } = await import("./meta.ts");
    return new MetaMarketingApi(tokenFromRef(tokenRef));
  }
  throw new AdsProviderError("provider_not_available", `Unknown META_ADS_PROVIDER ${name}`);
}
