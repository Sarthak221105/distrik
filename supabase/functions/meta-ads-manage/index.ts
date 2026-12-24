// meta-ads-manage: pushes ad campaigns to Meta (queue ad_ops).
//
// Jobs are { ad_campaign_id } or { op: "health", manufacturer_id }. Each job
// reads the campaign's wanted state from ad_op_load and makes Meta match it:
//   create   - launched by the system admin: upload images, create campaign,
//              ad set, creatives and ads (all paused), record the ids, then
//              switch the campaign on
//   activate - should run: push budget, end date and radius, switch on
//   pause    - should not run (paused, low balance, ended): switch off
// Either way single ads switched on or off since then follow (a losing image,
// or one replaced). { op: "add_ad", action_id } puts one more approved image
// into a running campaign for the autopilot; the old one is only paused once
// Meta has approved the new one (meta-insights-sync).
// A launch with no token, a refused token or missing assets is not a failure:
// the campaign waits (ad_op_waiting) and an admin confirms it once Meta is
// connected. Pausing or changing a campaign already on Meta still alerts,
// because that money is being spent.
// The job is idempotent; ad_op_done requeues it if the campaign changed while
// Meta was being called.

import { type AdExtra, type AdsProvider, getAdsProvider, AdsProviderError, isConnectionError, type AdCampaignSpec, type PurchaseVariant } from "../_shared/ads/provider.ts";
import { locate as locateCity, UnknownCityError } from "../_shared/ads/location.ts";
import { factsFor, fillCopy, questionsFor, type TemplateCopy } from "../_shared/ads/fill.ts";
import { errorMessage } from "../_shared/log.ts";
import { rpc } from "../_shared/supabase.ts";
import { type JobContext, PermanentError, serveWorker } from "../_shared/worker.ts";

const MAX_ATTEMPTS = 6;

/** Chosen in the studio; ad_pick_creatives puts the images first. */
interface Creative { id: string; kind: "still" | "carousel" | "video"; path: string; thumb: string | null; cards: { title: string; path: string }[] }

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
    creative_overrides: { headline?: string; body?: string; prefilled_text?: string; image_path?: string; image_paths?: string[]; creatives?: Creative[] } | null;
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
        catalogue_button: boolean;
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
  ads: { meta_ad_id: string; label: string | null; paused: boolean }[];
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

async function readFile(ctx: JobContext, path: string): Promise<Uint8Array> {
  // Studio uploads, made creatives and template images live in ad-creatives; product photos in catalogues.
  const bucket = /^(ads|templates)\//.test(path) ? "ad-creatives" : "catalogues";
  const { data, error } = await ctx.svc.storage.from(bucket).download(path);
  if (error || !data) throw new Error(`Could not read creative ${path}: ${error?.message ?? "missing"}`);
  return new Uint8Array(await data.arrayBuffer());
}

/**
 * Uploads a video once and waits for Meta to process it. Still processing:
 * the job is tried again later, and on its last tries the video is left out
 * rather than holding up the campaign.
 */
async function readyVideo(ctx: JobContext, provider: AdsProvider, account: string, x: Creative): Promise<{ videoId: string } | { left: string }> {
  const { data, error } = await ctx.svc.from("ad_creatives").select("meta").eq("id", x.id).maybeSingle();
  if (error) throw new Error(error.message);
  const known = data?.meta as { video_id?: string; ad_account_id?: string } | undefined;
  let videoId = known?.ad_account_id === account ? known.video_id : undefined;
  if (!videoId) {
    videoId = await provider.uploadVideo(account, await readFile(ctx, x.path), `${x.id}.mp4`);
    await rpc(ctx.svc, "creative_video_uploaded", { p_creative: x.id, p_meta: { video_id: videoId, ad_account_id: account } });
  }
  for (let i = 0; ; i++) {
    const s = await provider.videoStatus(videoId);
    if (s.state === "ready") return { videoId };
    if (s.state === "failed") return { left: s.detail };
    if (i >= 5) break;
    await new Promise((r) => setTimeout(r, 5000));
  }
  if (ctx.readCt >= MAX_ATTEMPTS - 1) return { left: "Meta took too long to process the video" };
  throw new Error("Meta is still processing the video; trying again shortly");
}

/** The video and carousel beside the images. One Meta refuses is noted, not fatal. */
async function loadExtras(ctx: JobContext, provider: AdsProvider, account: string, chosen: Creative[]) {
  const extras: AdExtra[] = [], used: Creative[] = [], notes: string[] = [];
  for (const x of chosen) {
    try {
      if (x.kind === "video") {
        const v = await readyVideo(ctx, provider, account, x);
        if ("left" in v) {
          notes.push(`The video was left out: ${v.left}`);
          continue;
        }
        extras.push({ kind: "video", videoId: v.videoId, thumbHash: await provider.uploadImage(account, await readFile(ctx, x.thumb!), `${x.id}-thumb.png`) });
      } else {
        const cards = [];
        for (const [i, c] of x.cards.entries()) cards.push({ title: c.title, imageHash: await provider.uploadImage(account, await readFile(ctx, c.path), `${x.id}-${i}.png`) });
        extras.push({ kind: "carousel", cards });
      }
      used.push(x);
    } catch (e) {
      if (!(e instanceof AdsProviderError) || e.retryable || isConnectionError(e)) throw e;
      notes.push(`The ${x.kind} was left out: ${(e as Error).message}`);
    }
  }
  return { extras, used, notes };
}

/** What the buyer can tap in this ad. The same rules for a new campaign and for one more image in it. */
async function greeting(ctx: JobContext, provider: AdsProvider, l: Pick<Loaded, "campaign" | "template">) {
  const t = l.template!;
  const questions = questionsFor(t, l.campaign.language ?? "en");
  // Checked when the template is saved; a buyer must never lose the way to opt in.
  if (questions.length && !questions[0].toLowerCase().includes(t.consent_phrase.toLowerCase())) {
    throw new PermanentError("The template's first question no longer has its opt-in line");
  }
  // The button is an extra: anything missing means an ad without it, never a blocked launch.
  const shop = await rpc<{ ready: boolean; sandbox?: boolean }>(ctx.svc, "catalogue_ready", { p_manufacturer: l.campaign.manufacturer_id }).catch(() => ({ ready: false, sandbox: false }));
  return { questions, catalogueButton: t.catalogue_button && !questions.length && shop.ready && Boolean(shop.sandbox) === (provider.name === "sandbox") };
}

/** Single ads switched on or off. One Meta refuses is noted and reported; it must not hold up the campaign. */
async function syncAds(ctx: JobContext, provider: AdsProvider, ads: Loaded["ads"]): Promise<string[]> {
  const done: { meta_ad_id: string; paused: boolean; error?: string }[] = [];
  try {
    for (const ad of ads) {
      try {
        await provider.setAdActive(ad.meta_ad_id, !ad.paused);
        done.push({ meta_ad_id: ad.meta_ad_id, paused: ad.paused });
      } catch (e) {
        if (!(e instanceof AdsProviderError) || e.retryable || isConnectionError(e)) throw e;
        done.push({ meta_ad_id: ad.meta_ad_id, paused: ad.paused, error: `Could not ${ad.paused ? "pause" : "start"} ${ad.label ?? "an image"}: ${(e as Error).message}` });
      }
    }
  } finally {
    if (done.length) await rpc(ctx.svc, "ad_op_ads_synced", { p_ads: done });
  }
  return done.flatMap((d) => d.error ?? []);
}

/** Puts one more image into a running campaign for the autopilot. */
async function addAdJob(actionId: string, ctx: JobContext) {
  const { svc } = ctx;
  const job = await rpc<{ go: boolean; ad_campaign_id: string; path: string; label: string; copy: TemplateCopy | null }>(svc, "autopilot_ad_load", { p_action: actionId });
  if (!job.go) return; // undone or switched off meanwhile
  try {
    const l = await rpc<Loaded>(svc, "ad_op_load", { p_ad_campaign: job.ad_campaign_id });
    if (!l.template || !l.campaign.meta_adset_id || !l.assets?.ad_account_id || !l.assets.page_id) throw new PermanentError("The campaign is not on Meta");
    const provider = await getAdsProvider(l.assets.token_ref);
    // The words the running images have: only the picture is new.
    const copy = job.copy ?? finalCopy(l);
    const made = await provider.addAd({
      adAccountId: l.assets.ad_account_id, pageId: l.assets.page_id, metaAdsetId: l.campaign.meta_adset_id, name: `${l.campaign.name} · ${job.label}`,
      imageHash: await provider.uploadImage(l.assets.ad_account_id, await readFile(ctx, job.path), job.path.split("/").pop()!),
      headline: copy.headline, body: copy.body, prefilledText: copy.prefilled_text, ...(await greeting(ctx, provider, l)),
    });
    const wanted = await rpc<boolean>(svc, "autopilot_ad_made", { p_action: actionId, p_meta_ad: made.metaAdId, p_label: job.label });
    if (!wanted) await provider.deleteAd(made.metaAdId); // taken back while it was being made; it never ran
    ctx.log.info("autopilot_ad_added", { action_id: actionId, provider: provider.name, wanted });
  } catch (e) {
    const permanent = e instanceof PermanentError || (e instanceof AdsProviderError && !e.retryable);
    if (permanent || ctx.readCt >= MAX_ATTEMPTS) await rpc(svc, "autopilot_ad_failed", { p_action: actionId, p_error: errorMessage(e) });
    if (permanent) throw new PermanentError(errorMessage(e));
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
      const chosen = c.creative_overrides?.creatives ?? [];
      const stills = chosen.filter((x) => x.kind === "still");
      const paths = stills.length
        ? stills.map((x) => x.path)
        : c.creative_overrides?.image_paths?.length
        ? c.creative_overrides.image_paths // a copy of a running ad keeps all of its images
        : c.creative_overrides?.image_path
        ? [c.creative_overrides.image_path]
        : t.image_slot === "product_photo"
          ? (loaded.product?.image_paths ?? []).slice(0, 1)
          : t.image_paths ?? [];
      if (!paths.length) throw new PermanentError("The ad has no image; Meta needs one");
      for (const path of paths) {
        hashes.push(await provider.uploadImage(loaded.assets.ad_account_id, await readFile(ctx, path), path.split("/").pop()!));
      }
      const { extras, used, notes } = await loadExtras(ctx, provider, loaded.assets.ad_account_id, chosen.filter((x) => x.kind !== "still"));
      let purchase: AdCampaignSpec["purchase"];
      if (c.optimize_for === "purchase") {
        const check = loaded.assets.purchase_check;
        // Never quietly launch a chat campaign, or a form a sandbox "accepted", in its place.
        if (!loaded.assets.dataset_id || !check?.ok || !check.variant || (check.sandbox && provider.name !== "sandbox")) {
          throw new PermanentError("Meta has not accepted ads that look for buyers on this account; run the check in Integrations");
        }
        purchase = { datasetId: loaded.assets.dataset_id, variant: check.variant };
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
        ...(await greeting(ctx, provider, loaded)),
        purchase,
        ageMin: loaded.template?.default_targeting?.age_min,
        extras,
      };
      const created = await provider.createCampaign(spec);
      for (const r of created.refused ?? []) notes.push(`The ${used[r.extra].kind} was left out: ${r.reason}`);
      if (created.noButton) notes.push(`The "View catalogue" button was left out: ${created.noButton}`);
      try {
        await rpc(svc, "ad_op_created", {
          p_ad_campaign: c.id,
          p_meta_campaign_id: created.metaCampaignId,
          p_meta_adset_id: created.metaAdsetId,
          // One ad per image, in the same order, so results can be shown per image.
          p_ads: created.ads.map((a, i) => {
            const x = a.extra === undefined ? stills[i] : used[a.extra];
            return { meta_ad_id: a.metaAdId, label: a.label, image_path: x ? x.thumb ?? x.path : paths[i] ?? null, creative_id: x?.id ?? null };
          }),
          p_copy: copy,
          p_notes: notes.length ? notes.join(" ") : null,
        });
      } catch (e) {
        // Not recorded: leave nothing running on Meta that we do not know about.
        log.error("ad_op_record_failed", { meta_campaign_id: created.metaCampaignId, error: errorMessage(e) });
        await provider.setCampaignActive(created.metaCampaignId, false).catch(() => undefined);
        throw e;
      }
      await provider.setCampaignActive(created.metaCampaignId, true);
      const outcome = await rpc<string>(svc, "ad_op_done", { p_ad_campaign: c.id, p_applied: "activate", p_seen_updated_at: c.updated_at, p_budget_paise: c.daily_budget_paise });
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
    const stuck = await syncAds(ctx, provider, loaded.ads);
    const outcome = await rpc<string>(svc, "ad_op_done", { p_ad_campaign: c.id, p_applied: loaded.action, p_seen_updated_at: c.updated_at, p_budget_paise: c.daily_budget_paise });
    if (stuck.length) await rpc(svc, "ad_op_failed", { p_ad_campaign: c.id, p_error: stuck.join(" "), p_final: true });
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

serveWorker<{ ad_campaign_id?: string; op?: string; manufacturer_id?: string; action_id?: string }>({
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
    if (job?.op === "add_ad") {
      if (!job.action_id) throw new PermanentError("add_ad job has no action_id");
      return await addAdJob(job.action_id, ctx);
    }
    if (!job?.ad_campaign_id) throw new PermanentError("job has no ad_campaign_id");
    return await campaignJob(job.ad_campaign_id, ctx);
  },
});
