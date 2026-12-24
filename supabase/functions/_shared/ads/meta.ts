// Meta Marketing API (Graph API), for Click to WhatsApp campaigns on each
// manufacturer's own ad account, Page and WhatsApp number.
//
// Facts this relies on (Meta developer docs, checked 2026-11-30):
// - Budgets (daily_budget) are integers in the account currency's minor unit:
//   paise for INR. Insights spend and account amount_spent are decimal rupee
//   strings or minor units; spend_cap is written in rupees. setSpendCap reads
//   the cap back and fails loudly if the units disagree.
// - Campaigns: objective OUTCOME_ENGAGEMENT; is_adset_budget_sharing_enabled
//   is required (v24+) when the budget sits on the ad set.
// - Ad sets: destination_type WHATSAPP, optimization_goal CONVERSATIONS,
//   billing_event IMPRESSIONS, promoted_object.page_id (the WhatsApp number
//   must be linked to the Page). Radius targeting 1-80 km.
// - Creative: link_data with call_to_action WHATSAPP_MESSAGE and a
//   page_welcome_message that fills in the buyer's first message, or offers
//   questions to tap (checked 2026-12-24, v27.0). customer_action_type is one
//   of autofill_message and ice_breakers; Meta's docs never combine them.
//   They give no limit on the number or length of questions (we allow three)
//   and don't say that a tap sends the question's text, so consent is judged
//   only on the message that arrives.
// - "View catalogue" in the greeting (checked 2026-12-24, v27.0) is
//   automated_greeting_message_cta {type: "catalog"} beside autofill_message.
//   Meta's docs never show it with ice_breakers, so an ad with questions goes
//   without it. If Meta refuses it, the same ad is made without it.
// - age_min defaults to 18 and may be 13 to 65 (checked 2026-12-24).
// - Insights revise for up to 28 days; conversations started are the
//   onsite_conversion.messaging_conversation_started_7d action.
// - Tokens (checked 2026-12-24, v27.0): GET /{user-id}/permissions lists
//   {permission, status}. Meta documents it for users; it does not say whether
//   system users may read it, so a refusal is reported as "could not confirm".
//   Codes 190 and 102 mean a bad or expired token; 10 and 200-299 a missing
//   permission.
// - Page fields (checked 2026-12-24): has_whatsapp_business_number and
//   whatsapp_number show the WhatsApp number linked to the Page.
// - test_event_code sits beside data in the Conversions API body. Meta
//   documents it for the API in general, not for business messaging.
// - Purchase campaigns (checked 2026-12-24, v27.0). The Click to WhatsApp
//   guide allows OUTCOME_SALES with OFFSITE_CONVERSIONS, but the
//   destination_type page leaves WHATSAPP off OUTCOME_SALES, and no page shows
//   the promoted_object: pixel_id with custom_event_type is shown for
//   Messenger only. MESSAGING_PURCHASE_CONVERSION is in the ad set enum with
//   no description. So the form is NOT CONFIRMED by the docs: checkPurchase
//   asks Meta with execution_options validate_only, documented for ad sets.
// - Video and carousel (checked 2026-12-24, v27.0). The Click to WhatsApp guide
//   says its ads support an image, a video or a carousel but shows only the
//   image. POST act_x/advideos takes the file as `source`. link_data takes 2
//   to 10 child_attachments, each with its own link, images at least 458 px
//   square. NOT CONFIRMED: page_welcome_message inside video_data, how a
//   carousel combines with it, and the status field of a video (read
//   tolerantly in videoStatus). So a refusal leaves that one ad out and the
//   images still run.
// - AI labels (checked 2026-12-24): Meta says it finds third-party AI images
//   through industry signals and adds "AI info" itself. No field to declare it
//   on an ad was found, so images with an AI background carry the standard
//   IPTC tag (markAiBackground).
// - Limits: 4 budget changes per ad set per hour, 10 spend cap changes per
//   account per day.
//
// Everything is created PAUSED and switched on as the last step, and a
// partial create is deleted, so a retry never leaves a second campaign.

import { paiseToRupeeString, rupeeStringToPaise } from "./money.ts";
import {
  type AccountState,
  type AdCampaignSpec,
  type AdExtra,
  type AdReach,
  type AdsetChanges,
  type AdsProvider,
  AdsProviderError,
  type CampaignDayInsight,
  type CampaignRef,
  type ConversionEvent,
  type CreatedCampaign,
  type HealthReport,
  isConnectionError,
  type NewAd,
  PURCHASE_VARIANTS,
  type PurchaseVariant,
  type AdReview,
  type ReviewStatus,
  type TokenReport,
} from "./provider.ts";

export const GRAPH_VERSION = "v27.0";
const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;
const CONVERSATION_ACTION = "onsite_conversion.messaging_conversation_started_7d";
// Throttling and transient errors (code, or code:subcode).
const RETRYABLE = new Set([1, 2, 4, 17, 32, 341, 613, 80000, 80004]);

type Fetch = typeof fetch;
type Json = Record<string, unknown>;

interface GraphError {
  message?: string;
  type?: string;
  code?: number;
  error_subcode?: number;
  error_user_msg?: string;
  fbtrace_id?: string;
}

/** Meta can quote a malformed token back in its error message; it must not reach logs or the console. */
export function redactToken(text: string, token = ""): string {
  const out = token.length >= 8 ? text.replaceAll(token, "[token]") : text;
  return out.replace(/\bEAA[A-Za-z0-9]{12,}/g, "[token]");
}

export function graphError(status: number, body: unknown): AdsProviderError {
  const e = ((body as { error?: GraphError } | null)?.error ?? {}) as GraphError;
  const code = e.code ?? 0;
  const detail = e.error_user_msg || e.message || `HTTP ${status}`;
  const tag = `meta_${code}${e.error_subcode ? `_${e.error_subcode}` : ""}`;
  if (code === 190 || code === 102) return new AdsProviderError("token_invalid", `Meta token rejected: ${detail}`, false);
  if (code === 10 || (code >= 200 && code < 300)) return new AdsProviderError("permission_denied", `Meta permission missing: ${detail}`, false);
  return new AdsProviderError(tag, `${detail}${e.fbtrace_id ? ` (trace ${e.fbtrace_id})` : ""}`, status >= 500 || RETRYABLE.has(code));
}

function istTime(day: string, endOfDay = false): string {
  return `${day}T${endOfDay ? "23:59:59" : "00:00:00"}+0530`;
}

function todayIst(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/**
 * Objective, optimisation goal and promoted object. A purchase campaign points
 * at the dataset that receives our Purchase events.
 */
export function goalFor(spec: Pick<AdCampaignSpec, "pageId" | "purchase">): { objective: string; optimization_goal: string; promoted_object: Json } {
  if (!spec.purchase) {
    return { objective: "OUTCOME_ENGAGEMENT", optimization_goal: "CONVERSATIONS", promoted_object: { page_id: spec.pageId } };
  }
  return spec.purchase.variant === "offsite"
    ? {
      objective: "OUTCOME_SALES",
      optimization_goal: "OFFSITE_CONVERSIONS",
      promoted_object: { page_id: spec.pageId, pixel_id: spec.purchase.datasetId, custom_event_type: "PURCHASE" },
    }
    : { objective: "OUTCOME_SALES", optimization_goal: "MESSAGING_PURCHASE_CONVERSION", promoted_object: { page_id: spec.pageId } };
}

/** Trade buyers are adults: never below 18, whatever a template says. */
function ageMin(v: number | undefined): number {
  return Number.isFinite(v) ? Math.min(65, Math.max(18, Math.round(v!))) : DEFAULT_AGE_MIN;
}

/** Ad set targeting: a radius around the city centre, adults, in India. */
export const DEFAULT_AGE_MIN = 21;

export function targetingFor(c: { latitude: number; longitude: number; radiusKm: number; ageMin?: number }): Json {
  return {
    geo_locations: {
      custom_locations: [{
        latitude: Number(c.latitude.toFixed(6)),
        longitude: Number(c.longitude.toFixed(6)),
        radius: Math.min(80, Math.max(1, Math.round(c.radiusKm))),
        distance_unit: "kilometer",
      }],
      location_types: ["home", "recent"],
    },
    age_min: ageMin(c.ageMin),
  };
}

/** The ad's link_data: the WhatsApp button and either the message it fills in or the questions to tap. */
export type Words = Pick<AdCampaignSpec, "headline" | "body" | "prefilledText" | "questions" | "catalogueButton">;
const WA_LINK = "https://api.whatsapp.com/send";

export function linkDataFor(spec: Words, imageHash: string): Json {
  return { message: spec.body, name: spec.headline, image_hash: imageHash, link: WA_LINK, ...welcomeFor(spec) };
}

/** object_story_spec content for a video or a carousel. Both keep the same welcome message, so consent works the same. */
export function extraStoryFor(spec: Words, x: AdExtra): Json {
  if (x.kind === "video") {
    return { video_data: { video_id: x.videoId, image_hash: x.thumbHash, title: spec.headline, message: spec.body, ...welcomeFor(spec, WA_LINK) } };
  }
  const button = welcomeFor(spec).call_to_action;
  return {
    link_data: {
      message: spec.body,
      link: WA_LINK,
      // Meta otherwise adds a last card with the Page's picture.
      multi_share_end_card: false,
      child_attachments: x.cards.slice(0, 5).map((c) => ({ link: WA_LINK, name: c.title, image_hash: c.imageHash, call_to_action: button })),
      ...welcomeFor(spec),
    },
  };
}

function welcomeFor(spec: Words, link?: string): { call_to_action: Json; page_welcome_message: Json } {
  const questions = (spec.questions ?? []).slice(0, 3);
  return {
    call_to_action: { type: "WHATSAPP_MESSAGE", value: { app_destination: "WHATSAPP", ...(link ? { link } : {}) } },
    page_welcome_message: {
      type: "VISUAL_EDITOR",
      version: 2,
      landing_screen_type: "welcome_message",
      media_type: "text",
      text_format: questions.length
        ? {
          customer_action_type: "ice_breakers",
          message: { text: "Hi! Tap a question and we'll reply on WhatsApp.", ice_breakers: questions.map((title) => ({ title })) },
        }
        : {
          customer_action_type: "autofill_message",
          message: {
            text: "Hi! Tap send and we'll reply on WhatsApp.",
            ...(spec.catalogueButton ? { automated_greeting_message_cta: { type: "catalog" } } : {}),
            autofill_message: { content: spec.prefilledText },
          },
        },
    },
  };
}

function conversationsIn(row: Json): number {
  const actions = Array.isArray(row.actions) ? (row.actions as { action_type?: string; value?: string }[]) : [];
  return Math.round(Number(actions.find((a) => a.action_type === CONVERSATION_ACTION)?.value ?? 0));
}

/** Sums ad level insight rows into one row per campaign and day. */
export function aggregateInsights(rows: Json[]): CampaignDayInsight[] {
  const out = new Map<string, CampaignDayInsight>();
  for (const r of rows) {
    const campaign = String(r.campaign_id ?? "");
    const day = String(r.date_start ?? "");
    if (!campaign || !day) continue;
    const key = `${campaign}:${day}`;
    const row = out.get(key) ?? {
      metaCampaignId: campaign, day, spendPaise: 0, impressions: 0, clicks: 0, conversationsStarted: 0, perAd: {},
    };
    const spend = rupeeStringToPaise(r.spend as string);
    const conversations = conversationsIn(r);
    row.spendPaise += spend;
    row.impressions += Number(r.impressions ?? 0);
    row.clicks += Number(r.clicks ?? 0);
    row.conversationsStarted += conversations;
    if (r.ad_id) {
      const ad = (row.perAd[String(r.ad_id)] ??= { spend_paise: 0, conversations: 0 });
      ad.spend_paise += spend;
      ad.conversations += conversations;
    }
    out.set(key, row);
  }
  return [...out.values()].sort((a, b) => (a.metaCampaignId + a.day).localeCompare(b.metaCampaignId + b.day));
}

/**
 * Meta's review of one ad that should be running. Paused above it (campaign or
 * ad set) or still pending says nothing yet, so it stays in review.
 */
export function reviewOfAd(ad: { effective_status?: string; ad_review_feedback?: { global?: Record<string, string> } }): { status: ReviewStatus; reason: string | null } {
  const reason = [...new Set(Object.values(ad.ad_review_feedback?.global ?? {}))].join(" ").slice(0, 500) || null;
  const s = ad.effective_status ?? "";
  return s === "DISAPPROVED" ? { status: "rejected", reason }
    : s === "WITH_ISSUES" ? { status: "with_issues", reason }
    : s === "ACTIVE" || s === "PREAPPROVED" ? { status: "approved", reason: null } : { status: "in_review", reason };
}

/** Each ad's own review. One that is switched off, or paused above, says nothing about it and is left out. */
export function adReviews(ads: { id?: string; effective_status?: string }[]): AdReview[] {
  return ads.flatMap((a) => {
    const { status } = reviewOfAd(a);
    if (!a.id || (status === "in_review" && !["PENDING_REVIEW", "IN_PROCESS"].includes(a.effective_status ?? ""))) return [];
    return [{ metaAdId: a.id, status }];
  });
}

/** Meta's review of a campaign's ads, reduced to one status. */
export function reviewOf(ads: { effective_status?: string; ad_review_feedback?: { global?: Record<string, string> } }[]): {
  status: ReviewStatus;
  reason: string | null;
} {
  if (ads.length === 0) return { status: "in_review", reason: null };
  const statuses = ads.map((a) => a.effective_status ?? "");
  const reasons = [...new Set(ads.flatMap((a) => Object.values(a.ad_review_feedback?.global ?? {})))];
  const reason = reasons.length ? reasons.join(" ").slice(0, 500) : null;
  if (statuses.every((s) => s === "DISAPPROVED")) return { status: "rejected", reason };
  if (statuses.some((s) => ["ACTIVE", "PAUSED", "CAMPAIGN_PAUSED", "ADSET_PAUSED", "PREAPPROVED"].includes(s))) {
    return { status: statuses.some((s) => s === "DISAPPROVED" || s === "WITH_ISSUES") ? "with_issues" : "approved", reason };
  }
  if (statuses.some((s) => s === "WITH_ISSUES")) return { status: "with_issues", reason };
  return { status: "in_review", reason };
}

/**
 * The Conversions API body for a business messaging (WhatsApp) event. The
 * ctwa_clid identifies the ad click; it is sent as is, not hashed. Value is
 * in rupees, as Meta expects.
 */
export function conversionPayload(wabaId: string, e: ConversionEvent, testEventCode?: string | null): Json {
  const event: Json = {
    event_name: e.eventName,
    event_time: Math.floor(e.eventTime.getTime() / 1000),
    event_id: e.eventId,
    action_source: "business_messaging",
    messaging_channel: "whatsapp",
    user_data: { whatsapp_business_account_id: wabaId, ctwa_clid: e.ctwaClid },
  };
  if (e.valuePaise !== null && e.valuePaise !== undefined) {
    event.custom_data = { currency: "INR", value: Number(paiseToRupeeString(e.valuePaise)) };
  }
  const body: Json = { data: [event] };
  if (testEventCode) body.test_event_code = testEventCode;
  return body;
}

/** One Graph API request. Every failure becomes an AdsProviderError without the token in it. */
export async function graphCall(fetchFn: Fetch, token: string, method: "GET" | "POST" | "DELETE", path: string, params: Json | FormData = {}): Promise<Json> {
  const url = new URL(path.startsWith("http") ? path : `${GRAPH}/${path.replace(/^\//, "")}`);
  const init: RequestInit = { method, headers: { Authorization: `Bearer ${token}` } };
  if (method === "GET" || method === "DELETE") {
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, typeof v === "string" ? v : JSON.stringify(v));
  } else if (params instanceof FormData) {
    init.body = params;
  } else {
    init.headers = { ...init.headers, "Content-Type": "application/json" };
    init.body = JSON.stringify(params);
  }
  let res: Response;
  try {
    res = await fetchFn(url, init);
  } catch (e) {
    throw new AdsProviderError("network", `Meta unreachable: ${redactToken(e instanceof Error ? e.message : String(e), token)}`, true);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok || (body as { error?: unknown } | null)?.error) {
    const err = graphError(res.status, body);
    throw new AdsProviderError(err.code, redactToken(err.message, token), err.retryable);
  }
  return (body ?? {}) as Json;
}

export class MetaMarketingApi implements AdsProvider {
  readonly name = "meta";

  constructor(private readonly token: string, private readonly fetchFn: Fetch = fetch) {}

  private call(method: "GET" | "POST" | "DELETE", path: string, params: Json | FormData = {}): Promise<Json> {
    return graphCall(this.fetchFn, this.token, method, path, params);
  }

  private act(adAccountId: string): string {
    const id = adAccountId.startsWith("act_") ? adAccountId : `act_${adAccountId}`;
    if (!/^act_\d+$/.test(id)) throw new AdsProviderError("invalid_ad_account", `Bad ad account id ${adAccountId}`);
    return id;
  }

  async uploadImage(adAccountId: string, bytes: Uint8Array, filename: string): Promise<string> {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const res = await this.call("POST", `${this.act(adAccountId)}/adimages`, { bytes: btoa(binary), name: filename });
    const images = (res.images ?? {}) as Record<string, { hash?: string }>;
    const hash = Object.values(images)[0]?.hash;
    if (!hash) throw new AdsProviderError("image_upload_failed", "Meta returned no image hash");
    return hash;
  }

  async uploadVideo(adAccountId: string, bytes: Uint8Array, filename: string): Promise<string> {
    const form = new FormData();
    form.set("name", filename);
    form.set("source", new Blob([bytes as BlobPart], { type: "video/mp4" }), filename);
    const res = await this.call("POST", `${this.act(adAccountId)}/advideos`, form);
    const id = res.id ?? res.video_id;
    if (!id) throw new AdsProviderError("video_upload_failed", "Meta returned no video id");
    return String(id);
  }

  async videoStatus(videoId: string): Promise<{ state: "ready" | "processing" | "failed"; detail: string }> {
    const res = await this.call("GET", videoId, { fields: "status" });
    const status = (res.status ?? {}) as Json;
    const word = String(status.video_status ?? "unknown").toLowerCase();
    if (word === "ready") return { state: "ready", detail: word };
    if (/error|fail|expired/.test(word)) return { state: "failed", detail: `Meta could not process the video (${word})` };
    return { state: "processing", detail: word };
  }

  private campaignParams(spec: AdCampaignSpec): Json {
    return {
      name: `${spec.name} [${spec.adCampaignId.slice(0, 8)}]`,
      objective: goalFor(spec).objective,
      special_ad_categories: [],
      buying_type: "AUCTION",
      is_adset_budget_sharing_enabled: false,
      status: "PAUSED",
    };
  }

  /** One builder for launching and for checkPurchase, so what was checked is what is launched. */
  private adsetParams(spec: AdCampaignSpec, campaignId: string): Json {
    const goal = goalFor(spec);
    return {
      name: `${spec.city} ${spec.radiusKm} km`,
      campaign_id: campaignId,
      daily_budget: spec.dailyBudgetPaise,
      billing_event: "IMPRESSIONS",
      optimization_goal: goal.optimization_goal,
      bid_strategy: "LOWEST_COST_WITHOUT_CAP",
      destination_type: "WHATSAPP",
      promoted_object: goal.promoted_object,
      targeting: targetingFor(spec),
      ...(spec.startsOn > todayIst() ? { start_time: istTime(spec.startsOn) } : {}),
      ...(spec.endsOn ? { end_time: istTime(spec.endsOn, true) } : {}),
      status: spec.allPaused ? "PAUSED" : "ACTIVE", // delivery is held by the paused campaign
    };
  }

  /**
   * An ad set can only be validated inside a campaign, so an empty paused one
   * is made for the check and always deleted. The ad sets are never created.
   */
  async checkPurchase(spec: Omit<AdCampaignSpec, "purchase">, datasetId: string): Promise<{ variant: PurchaseVariant | null; detail: string }> {
    const act = this.act(spec.adAccountId);
    const base: AdCampaignSpec = { ...spec, allPaused: true, purchase: { datasetId, variant: "offsite" } };
    const campaign = await this.call("POST", `${act}/campaigns`, this.campaignParams(base));
    const refused: string[] = [];
    let accepted: PurchaseVariant | null = null;
    try {
      for (const variant of PURCHASE_VARIANTS) {
        try {
          await this.call("POST", `${act}/adsets`, {
            ...this.adsetParams({ ...base, purchase: { datasetId, variant } }, String(campaign.id)),
            execution_options: ["validate_only"],
          });
          accepted = variant;
          break;
        } catch (e) {
          // Only a refusal of the form itself says anything about the form.
          if (!(e instanceof AdsProviderError) || e.retryable || isConnectionError(e)) throw e;
          refused.push(`${variant}: ${(e as Error).message}`);
        }
      }
    } finally {
      await this.call("DELETE", String(campaign.id));
    }
    return accepted
      ? { variant: accepted, detail: "Meta accepts ads that look for buyers on this account" }
      : { variant: null, detail: `Meta refused both forms. ${refused.join(" | ")}`.slice(0, 600) };
  }

  /**
   * Makes a creative; a "View catalogue" button Meta refuses is left out. The
   * code does not matter: Meta also answers "no permission" or "try later" for
   * a feature an account does not have.
   */
  private async creative<W extends Words>(account: string, page: string, name: string, words: W, story: (w: W) => Json): Promise<{ id: string; noButton?: string }> {
    const make = async (w: W) => String((await this.call("POST", `${account}/adcreatives`, { name, object_story_spec: { page_id: page, ...story(w) } })).id);
    try {
      return { id: await make(words) };
    } catch (e) {
      if (!words.catalogueButton || !(e instanceof AdsProviderError) || ["token_missing", "token_invalid"].includes(e.code)) throw e;
      // If this fails too, the button was not the reason, and that is what is reported.
      return { id: await make({ ...words, catalogueButton: false }), noButton: e.message };
    }
  }

  async createCampaign(spec: AdCampaignSpec): Promise<CreatedCampaign> {
    if (spec.imageHashes.length === 0) {
      throw new AdsProviderError("image_required", "The ad template has no image; add one in the template library");
    }
    const act = this.act(spec.adAccountId);
    const created: string[] = [];
    try {
      const campaign = await this.call("POST", `${act}/campaigns`, {
        ...this.campaignParams(spec),
      });
      const campaignId = String(campaign.id);
      created.push(campaignId);

      const adset = await this.call("POST", `${act}/adsets`, this.adsetParams(spec, campaignId));
      const adsetId = String(adset.id);

      const ads: CreatedCampaign["ads"] = [];
      // One refusal is enough: the rest of the campaign goes without the button.
      let words: AdCampaignSpec = spec, noButton: string | undefined;
      const creativeOf = async (label: string, story: (w: AdCampaignSpec) => Json): Promise<string> => {
        const made = await this.creative(act, spec.pageId, `${spec.name} · ${label}`, words, story);
        if (made.noButton) {
          words = { ...words, catalogueButton: false };
          noButton = made.noButton;
        }
        return made.id;
      };
      for (const [i, hash] of spec.imageHashes.slice(0, 4).entries()) {
        const label = `Creative ${String.fromCharCode(65 + i)}`;
        const creative = await creativeOf(label, (w) => ({ link_data: linkDataFor(w, hash) }));
        const ad = await this.call("POST", `${act}/ads`, {
          name: `${spec.name} · ${label}`,
          adset_id: adsetId,
          creative: { creative_id: creative },
          status: spec.allPaused ? "PAUSED" : "ACTIVE",
        });
        ads.push({ metaAdId: String(ad.id), label });
      }
      const refused: NonNullable<CreatedCampaign["refused"]> = [];
      for (const [i, x] of (spec.extras ?? []).entries()) {
        const label = `Creative ${String.fromCharCode(65 + ads.length)}`;
        try {
          const creative = await creativeOf(label, (w) => extraStoryFor(w, x));
          const ad = await this.call("POST", `${act}/ads`, {
            name: `${spec.name} · ${label}`,
            adset_id: adsetId,
            creative: { creative_id: creative },
            status: spec.allPaused ? "PAUSED" : "ACTIVE",
          });
          ads.push({ metaAdId: String(ad.id), label, extra: i });
        } catch (e) {
          // Only a refusal of this one ad. A lost connection fails the launch and is tried again.
          if (!(e instanceof AdsProviderError) || e.retryable || isConnectionError(e)) throw e;
          refused.push({ extra: i, reason: (e as Error).message });
        }
      }
      return { metaCampaignId: campaignId, metaAdsetId: adsetId, ads, ...(refused.length ? { refused } : {}), ...(noButton ? { noButton } : {}) };
    } catch (e) {
      // Deleting the campaign removes its ad sets and ads.
      for (const id of created) await this.call("DELETE", id).catch(() => undefined);
      throw e;
    }
  }

  async setCampaignActive(metaCampaignId: string, active: boolean): Promise<void> {
    await this.call("POST", metaCampaignId, { status: active ? "ACTIVE" : "PAUSED" });
  }

  async setAdActive(metaAdId: string, active: boolean): Promise<void> {
    await this.call("POST", metaAdId, { status: active ? "ACTIVE" : "PAUSED" });
  }

  async addAd(x: NewAd): Promise<{ metaAdId: string; noButton?: string }> {
    const act = this.act(x.adAccountId);
    const c = await this.creative(act, x.pageId, x.name, x as Words, (w) => ({ link_data: linkDataFor(w, x.imageHash) }));
    const ad = await this.call("POST", `${act}/ads`, { name: x.name, adset_id: x.metaAdsetId, creative: { creative_id: c.id }, status: "PAUSED" });
    return { metaAdId: String(ad.id), ...(c.noButton ? { noButton: c.noButton } : {}) };
  }

  async deleteAd(metaAdId: string): Promise<void> {
    await this.call("DELETE", metaAdId);
  }

  async reviewAd(metaAdId: string): Promise<{ status: ReviewStatus; reason: string | null }> {
    return reviewOfAd(await this.call("GET", metaAdId, { fields: "effective_status,ad_review_feedback" }));
  }

  async adReach(adAccountId: string, metaCampaignIds: string[], since: string, until: string): Promise<Record<string, AdReach>> {
    const out: Record<string, AdReach> = {};
    if (!metaCampaignIds.length) return out;
    // Without time_increment Meta gives one row per ad for the whole range, with people counted once.
    let res = await this.call("GET", `${this.act(adAccountId)}/insights`, {
      level: "ad",
      time_range: { since, until },
      fields: "ad_id,impressions,frequency,actions",
      filtering: [{ field: "campaign.id", operator: "IN", value: metaCampaignIds }],
      limit: "500",
    });
    for (let page = 0; ; page++) {
      for (const r of (res.data ?? []) as Json[]) {
        out[String(r.ad_id)] = { impressions: Number(r.impressions ?? 0), frequency: Number(r.frequency ?? 0), conversations: conversationsIn(r) };
      }
      const next = (res.paging as Json | undefined)?.next as string | undefined;
      if (!next || page >= 20) return out;
      res = await this.call("GET", next);
    }
  }

  /** Removes the campaign with its ad sets and ads. */
  async deleteCampaign(metaCampaignId: string): Promise<void> {
    await this.call("DELETE", metaCampaignId);
  }

  async tokenReport(): Promise<TokenReport> {
    const me = await this.call("GET", "me", { fields: "id,name" });
    const id = String(me.id ?? "");
    let permissions: string[] | null = null;
    try {
      const res = await this.call("GET", `${id}/permissions`);
      permissions = ((res.data ?? []) as { permission?: string; status?: string }[])
        .filter((p) => p.status === "granted" && p.permission).map((p) => p.permission!);
    } catch (e) {
      if (e instanceof AdsProviderError && (e.retryable || e.code === "token_invalid")) throw e;
    }
    return { id, name: typeof me.name === "string" ? me.name : null, permissions };
  }

  async updateAdset(metaAdsetId: string, changes: AdsetChanges): Promise<void> {
    const current = await this.call("GET", metaAdsetId, { fields: "daily_budget,end_time,targeting" });
    const params: Json = {};
    if (Number(current.daily_budget) !== changes.dailyBudgetPaise) params.daily_budget = changes.dailyBudgetPaise;
    const wantEnd = changes.endsOn ? istTime(changes.endsOn, true) : null;
    // Meta returns "2026-12-31T23:59:59+0530"; Date wants "+05:30".
    const haveEnd = current.end_time
      ? todayIst(new Date(String(current.end_time).replace(/([+-]\d{2})(\d{2})$/, "$1:$2")))
      : null;
    if ((changes.endsOn ?? null) !== haveEnd) params.end_time = wantEnd ?? 0;
    const loc = ((current.targeting as Json | undefined)?.geo_locations as Json | undefined)?.custom_locations as
      | { radius?: number }[]
      | undefined;
    const age = Number((current.targeting as Json | undefined)?.age_min);
    if (!loc?.[0] || Number(loc[0].radius) !== Math.round(changes.radiusKm) || (Number.isFinite(age) && age !== ageMin(changes.ageMin))) params.targeting = targetingFor(changes);
    if (Object.keys(params).length) await this.call("POST", metaAdsetId, params);
  }

  async insights(adAccountId: string, campaigns: CampaignRef[], days: string[]): Promise<CampaignDayInsight[]> {
    if (campaigns.length === 0 || days.length === 0) return [];
    const sorted = [...days].sort();
    const rows: Json[] = [];
    let next: string | null = null;
    let page = 0;
    do {
      const res: Json = next
        ? await this.call("GET", next)
        : await this.call("GET", `${this.act(adAccountId)}/insights`, {
          level: "ad",
          time_increment: "1",
          time_range: { since: sorted[0], until: sorted[sorted.length - 1] },
          fields: "campaign_id,ad_id,spend,impressions,clicks,actions,date_start",
          filtering: [{ field: "campaign.id", operator: "IN", value: campaigns.map((c) => c.metaCampaignId) }],
          limit: "500",
        });
      rows.push(...((res.data ?? []) as Json[]));
      next = ((res.paging as Json | undefined)?.next as string | undefined) ?? null;
    } while (next && ++page < 50);
    // Days with no delivery come back as no rows; report them as zero so a
    // revision down to nothing is still charged back.
    const found = aggregateInsights(rows);
    const have = new Set(found.map((r) => `${r.metaCampaignId}:${r.day}`));
    for (const c of campaigns) {
      for (const day of sorted) {
        if (!have.has(`${c.metaCampaignId}:${day}`)) {
          found.push({ metaCampaignId: c.metaCampaignId, day, spendPaise: 0, impressions: 0, clicks: 0, conversationsStarted: 0, perAd: {} });
        }
      }
    }
    return found;
  }

  async review(metaCampaignId: string): Promise<{ status: ReviewStatus; reason: string | null; ads: AdReview[] }> {
    const res = await this.call("GET", `${metaCampaignId}/ads`, { fields: "effective_status,ad_review_feedback", limit: "50" });
    const ads = (res.data ?? []) as { id?: string; effective_status?: string; ad_review_feedback?: { global?: Record<string, string> } }[];
    return { ...reviewOf(ads), ads: adReviews(ads) };
  }

  async account(adAccountId: string): Promise<AccountState> {
    const a = await this.call("GET", this.act(adAccountId), {
      fields: "amount_spent,spend_cap,currency,timezone_name,account_status",
    });
    // The read fields are documented in the minor unit (paise).
    const cap = Number(a.spend_cap ?? 0);
    return {
      amountSpentPaise: Math.round(Number(a.amount_spent ?? 0)),
      spendCapPaise: cap > 0 ? Math.round(cap) : null,
      currency: String(a.currency ?? ""),
      timezone: String(a.timezone_name ?? ""),
      accountStatus: Number(a.account_status ?? 0),
    };
  }

  async setSpendCap(adAccountId: string, spendCapPaise: number): Promise<void> {
    // spend_cap 0 means "no cap", so a cap of nothing is written as one rupee.
    const paise = Math.max(100, spendCapPaise);
    await this.call("POST", this.act(adAccountId), { spend_cap: paiseToRupeeString(paise) });
    const back = await this.account(adAccountId);
    if (back.spendCapPaise === null || Math.abs(back.spendCapPaise - paise) > 100) {
      throw new AdsProviderError("spend_cap_mismatch",
        `Wrote a spend cap of ₹${paiseToRupeeString(paise)} but Meta reports ${back.spendCapPaise ?? "none"}; check the units`);
    }
  }

  async sendConversion(
    datasetId: string,
    wabaId: string,
    event: ConversionEvent,
    testEventCode: string | null = null,
  ): Promise<{ eventsReceived: number; fbtraceId: string | null }> {
    if (!/^\d+$/.test(datasetId)) throw new AdsProviderError("invalid_dataset", `Bad dataset id ${datasetId}`);
    if (!/^\d+$/.test(wabaId)) throw new AdsProviderError("invalid_waba", `Bad WhatsApp Business Account id ${wabaId}`);
    const res = await this.call("POST", `${datasetId}/events`, conversionPayload(wabaId, event, testEventCode));
    const received = Number(res.events_received ?? 0);
    if (received < 1) throw new AdsProviderError("event_not_received", `Meta received no event: ${JSON.stringify(res).slice(0, 300)}`);
    return { eventsReceived: received, fbtraceId: typeof res.fbtrace_id === "string" ? res.fbtrace_id : null };
  }

  async health(adAccountId: string, pageId: string | null, whatsappNumber?: string | null): Promise<HealthReport> {
    const checks: HealthReport["checks"] = [];
    try {
      const a = await this.call("GET", this.act(adAccountId), { fields: "name,account_status,currency,timezone_name,disable_reason" });
      checks.push({ key: "account", ok: Number(a.account_status) === 1, detail: `${a.name ?? adAccountId}: status ${a.account_status}` });
      checks.push({ key: "currency", ok: a.currency === "INR", detail: `Currency ${a.currency}` });
      checks.push({ key: "timezone", ok: a.timezone_name === "Asia/Kolkata", detail: `Time zone ${a.timezone_name}` });
    } catch (e) {
      checks.push({ key: "account", ok: false, detail: e instanceof Error ? e.message : String(e) });
    }
    if (pageId) {
      try {
        const p = await this.call("GET", pageId, { fields: "name,has_whatsapp_business_number,whatsapp_number" });
        checks.push({ key: "page", ok: true, detail: String(p.name ?? pageId) });
        if (whatsappNumber) {
          // Compare the last 10 digits: Meta and the console format numbers differently.
          const last10 = (v: unknown) => String(v ?? "").replace(/\D/g, "").slice(-10);
          const linked = last10(p.whatsapp_number);
          const ok = linked.length === 10 && linked === last10(whatsappNumber);
          checks.push({
            key: "whatsapp_link",
            ok,
            detail: ok
              ? "The Page is linked to this WhatsApp number"
              : linked || p.has_whatsapp_business_number
                ? "The Page is linked to a different WhatsApp number"
                : "The Page has no WhatsApp number linked; link it in the Page's settings",
          });
        }
      } catch (e) {
        checks.push({ key: "page", ok: false, detail: e instanceof Error ? e.message : String(e) });
      }
    } else {
      checks.push({ key: "page", ok: false, detail: "No Page id" });
    }
    return { ok: checks.every((c) => c.ok), checks };
  }
}
