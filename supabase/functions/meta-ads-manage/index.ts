// meta-ads-manage: pushes ad campaigns to Meta (queue ad_ops).
//
// Jobs are { ad_campaign_id } or { op: "health", manufacturer_id }. Each job
// reads the campaign's wanted state from ad_op_load and makes Meta match it:
//   create   - launched by the system admin: upload images, create campaign,
//              ad set, creatives and ads (all paused), record the ids, then
//              switch the campaign on
//   activate - should run: push budget, end date and radius, switch on
//   pause    - should not run (paused, low balance, ended): switch off
// A launch with no token, a refused token or missing assets is not a failure:
// the campaign waits (ad_op_waiting) and an admin confirms it once Meta is
// connected. Pausing or changing a campaign already on Meta still alerts,
// because that money is being spent.
// The job is idempotent; ad_op_done requeues it if the campaign changed while
// Meta was being called.

import { getAdsProvider, AdsProviderError, isConnectionError, type AdCampaignSpec, type PurchaseVariant } from "../_shared/ads/provider.ts";
import { locate as locateCity, UnknownCityError } from "../_shared/ads/location.ts";
import { factsFor, fillCopy, questionsFor, type TemplateCopy } from "../_shared/ads/fill.ts";
import { errorMessage } from "../_shared/log.ts";
import { rpc } from "../_shared/supabase.ts";
import { type JobContext, PermanentError, serveWorker } from "../_shared/worker.ts";

const MAX_ATTEMPTS = 6;

interface Loaded {
  action: "create" | "activate" | "pause" | "none";
  campaign: {
    id: string;
    manufacturer_id: string;
    name: string;
    city: string;
    radius_km: number;
    daily_budget_paise: number;
    starts_on: string;
    ends_on: string | null;
    meta_campaign_id: string | null;
    meta_adset_id: string | null;
    optimize_for: string;
    latitude: number | null;
    longitude: number | null;
    language: string | null;
    creative_overrides: { headline?: string; body?: string; prefilled_text?: string; image_path?: string; image_paths?: string[] } | null;
    updated_at: string;
  };
  template:
    | {
        headline: string;
        body: string;
        prefilled_text: string;
        image_paths: string[];
        image_slot: "product_photo" | "fixed";
        languages: string[];
        variants: Record<string, TemplateCopy> | null;
        greeting: string;
        quick_replies: string[];
        consent_phrase: string;
        default_targeting: { age_min?: number } | null;
      }
    | null;
  assets: {
    ad_account_id: string | null;
    page_id: string | null;
    token_ref: string | null;
    dataset_id: string | null;
    purchase_check: { ok?: boolean; sandbox?: boolean; variant?: PurchaseVariant } | null;
  } | null;
  whatsapp_display_number: string | null;
  manufacturer_name: string | null;
  product: { name: string; unit: string; distributor_price_paise: number | null; moq: number; image_paths: string[] } | null;
}

/**
 * The copy that goes to Meta. A manufacturer's filled creative wins; otherwise
 * the template is filled with the company and city. Anything still holding a
 * placeholder or bracket would run as "{product}" on Meta, so it stops here.
 */
function finalCopy(l: Pick<Loaded, "campaign" | "template" | "manufacturer_name" | "product">): TemplateCopy {
  const t = l.template!;
  const o = l.campaign.creative_overrides ?? {};
  const filled = fillCopy(t, l.campaign.language ?? "en", factsFor(l.product, l.manufacturer_name, l.campaign.city));
  const copy = {
    headline: o.headline ?? filled.headline,
    body: o.body ?? filled.body,
    prefilled_text: o.prefilled_text ?? filled.prefilled_text,
  };
  if (Object.values(copy).some((v) => /[{}[\]]/.test(v))) {
    throw new PermanentError("The ad copy still has template placeholders; fill them in before launching");
  }
  return copy;
}

/** Centre of the radius; an unknown city cannot be retried into existence. */
function locate(c: Pick<Loaded["campaign"], "city" | "latitude" | "longitude">) {
  try {
    return locateCity(c);
  } catch (e) {
    if (e instanceof UnknownCityError) throw new PermanentError(e.message);
    throw e;
  }
}

async function campaignJob(adCampaignId: string, ctx: JobContext) {
  const { svc } = ctx;
  const log = ctx.log.child({ ad_campaign_id: adCampaignId });
  const loaded = await rpc<Loaded>(svc, "ad_op_load", { p_ad_campaign: adCampaignId });
  if (loaded.action === "none") {
    log.info("ad_op_nothing_to_do");
    return;
  }
  const c = loaded.campaign;
  const waiting = async (reason: string) => {
    await rpc(svc, "ad_op_waiting", { p_ad_campaign: c.id, p_reason: reason });
    log.info("ad_launch_waiting");
  };
  if (!loaded.assets?.ad_account_id || !loaded.assets.page_id) {
    if (loaded.action === "create") return await waiting("Not connected yet: ad account or Facebook Page");
    throw new PermanentError("The manufacturer's ad account or Page is missing");
  }

  try {
    const provider = await getAdsProvider(loaded.assets.token_ref);
    if (loaded.action === "create") {
      const t = loaded.template;
      if (!t) throw new PermanentError("The campaign's template is missing");
      const copy = finalCopy(loaded);
      const hashes: string[] = [];
      // The manufacturer's chosen image (an upload or a product photo) wins.
      const paths = c.creative_overrides?.image_paths?.length
        ? c.creative_overrides.image_paths // a copy of a running ad keeps all of its images
        : c.creative_overrides?.image_path
        ? [c.creative_overrides.image_path]
        : t.image_slot === "product_photo"
          ? (loaded.product?.image_paths ?? []).slice(0, 1)
          : t.image_paths ?? [];
      if (!paths.length) throw new PermanentError("The ad has no image; Meta needs one");
      for (const path of paths) {
        // Studio uploads and template images live in ad-creatives; product photos in catalogues.
        const bucket = /^(ads|templates)\//.test(path) ? "ad-creatives" : "catalogues";
        const { data, error } = await svc.storage.from(bucket).download(path);
        if (error || !data) throw new Error(`Could not read creative ${path}: ${error?.message ?? "missing"}`);
        hashes.push(await provider.uploadImage(loaded.assets.ad_account_id, new Uint8Array(await data.arrayBuffer()), path.split("/").pop()!));
      }
      let purchase: AdCampaignSpec["purchase"];
      if (c.optimize_for === "purchase") {
        const check = loaded.assets.purchase_check;
        // Never quietly launch a chat campaign, or a form a sandbox "accepted", in its place.
        if (!loaded.assets.dataset_id || !check?.ok || !check.variant || (check.sandbox && provider.name !== "sandbox")) {
          throw new PermanentError("Meta has not accepted ads that look for buyers on this account; run the check in Integrations");
        }
        purchase = { datasetId: loaded.assets.dataset_id, variant: check.variant };
      }
      const questions = questionsFor(t, c.language ?? "en");
      // Checked when the template is saved; a buyer must never lose the way to opt in.
      if (questions.length && !questions[0].toLowerCase().includes(t.consent_phrase.toLowerCase())) {
        throw new PermanentError("The template's first question no longer has its opt-in line");
      }
      const spec: AdCampaignSpec = {
        adCampaignId: c.id,
        adAccountId: loaded.assets.ad_account_id,
        pageId: loaded.assets.page_id,
        whatsappDisplayNumber: loaded.whatsapp_display_number,
        name: c.name,
        city: c.city,
        ...locate(c),
        radiusKm: c.radius_km,
        dailyBudgetPaise: c.daily_budget_paise,
        startsOn: c.starts_on,
        endsOn: c.ends_on,
        headline: copy.headline,
        body: copy.body,
        imageHashes: hashes,
        prefilledText: copy.prefilled_text,
        questions,
        purchase,
        ageMin: loaded.template?.default_targeting?.age_min,
      };
      const created = await provider.createCampaign(spec);
      try {
        await rpc(svc, "ad_op_created", {
          p_ad_campaign: c.id,
          p_meta_campaign_id: created.metaCampaignId,
          p_meta_adset_id: created.metaAdsetId,
          // One ad per image, in the same order, so results can be shown per image.
          p_ads: created.ads.map((a, i) => ({ meta_ad_id: a.metaAdId, label: a.label, image_path: paths[i] ?? null })),
          p_copy: copy,
        });
      } catch (e) {
        // Not recorded: leave nothing running on Meta that we do not know about.
        log.error("ad_op_record_failed", { meta_campaign_id: created.metaCampaignId, error: errorMessage(e) });
        await provider.setCampaignActive(created.metaCampaignId, false).catch(() => undefined);
        throw e;
      }
      await provider.setCampaignActive(created.metaCampaignId, true);
      const outcome = await rpc<string>(svc, "ad_op_done", { p_ad_campaign: c.id, p_applied: "activate", p_seen_updated_at: c.updated_at });
      log.info("ad_campaign_created", { provider: provider.name, ads: created.ads.length, outcome });
      return;
    }

    if (!c.meta_campaign_id) throw new PermanentError("The campaign is not on Meta");
    if (loaded.action === "activate") {
      if (c.meta_adset_id) {
        await provider.updateAdset(c.meta_adset_id, {
          dailyBudgetPaise: c.daily_budget_paise,
          endsOn: c.ends_on,
          radiusKm: c.radius_km,
          ageMin: loaded.template?.default_targeting?.age_min,
          ...locate(c),
        });
      }
      await provider.setCampaignActive(c.meta_campaign_id, true);
    } else {
      await provider.setCampaignActive(c.meta_campaign_id, false);
    }
    const outcome = await rpc<string>(svc, "ad_op_done", { p_ad_campaign: c.id, p_applied: loaded.action, p_seen_updated_at: c.updated_at });
    log.info("ad_campaign_synced", { provider: provider.name, action: loaded.action, outcome });
  } catch (e) {
    if (loaded.action === "create" && isConnectionError(e)) {
      return await waiting(e.code === "token_missing" ? "Not connected yet: Meta token" : errorMessage(e));
    }
    const permanent = e instanceof PermanentError || (e instanceof AdsProviderError && !e.retryable);
    const final = permanent || ctx.readCt >= MAX_ATTEMPTS;
    await rpc(svc, "ad_op_failed", { p_ad_campaign: c.id, p_error: errorMessage(e), p_final: final }).catch(() => undefined);
    if (permanent && !(e instanceof PermanentError)) throw new PermanentError(errorMessage(e));
    throw e;
  }
}

async function healthJob(manufacturerId: string, ctx: JobContext) {
  const { svc } = ctx;
  const { data: assets, error } = await svc.from("meta_assets")
    .select("ad_account_id, page_id, token_ref").eq("manufacturer_id", manufacturerId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!assets?.ad_account_id) throw new PermanentError("No ad account to check");
  let report;
  try {
    const provider = await getAdsProvider(assets.token_ref);
    report = { ...(await provider.health(assets.ad_account_id, assets.page_id)), provider: provider.name };
  } catch (e) {
    const missing = e instanceof AdsProviderError && e.code === "token_missing";
    report = {
      ok: false,
      ...(missing ? { state: "not_connected" } : {}),
      checks: [{ key: "token", ok: false, detail: missing ? "Meta is not connected yet" : errorMessage(e) }],
    };
  }
  await rpc(svc, "ad_record_account_sync", {
    p_manufacturer: manufacturerId,
    p_health: { ...report, checked_at: new Date().toISOString() },
  });
  ctx.log.info("meta_health_checked", { manufacturer_id: manufacturerId, ok: report.ok });
}

serveWorker<{ ad_campaign_id?: string; op?: string; manufacturer_id?: string }>({
  name: "meta-ads-manage",
  queue: "ad_ops",
  vt: 180,
  batch: 5,
  maxAttempts: MAX_ATTEMPTS,
  budgetMs: 100_000,
  async handle(job, ctx) {
    if (job?.op === "health") {
      if (!job.manufacturer_id) throw new PermanentError("health job has no manufacturer_id");
      return await healthJob(job.manufacturer_id, ctx);
    }
    if (!job?.ad_campaign_id) throw new PermanentError("job has no ad_campaign_id");
    return await campaignJob(job.ad_campaign_id, ctx);
  },
});
