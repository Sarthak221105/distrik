// meta-insights-sync: brings Meta's spend into the wallet (queue ad_sync).
//
// One job per manufacturer: { manufacturer_id, days }. Hourly jobs pull today
// and yesterday; the nightly job re-pulls 28 days because Meta revises
// insights that long. For each campaign and day it calls record_ad_spend,
// which charges only the difference from what was charged before, pauses
// campaigns when the wallet runs low, and so on. Then it reads Meta's review
// of new campaigns and resets the ad account's lifetime spend cap so Meta
// cannot spend more than the wallet holds. The nightly run also looks again at
// ads Meta had approved, and then wakes the autopilot (ads-autopilot).

import { shouldUpdateSpendCap } from "../_shared/ads/money.ts";
import { lastDaysIst } from "../_shared/ads/location.ts";
import { AdsProviderError, getAdsProvider, SandboxAds } from "../_shared/ads/provider.ts";
import { errorMessage } from "../_shared/log.ts";
import { rpc } from "../_shared/supabase.ts";
import { PermanentError, serveWorker } from "../_shared/worker.ts";

interface Targets {
  ad_account_id: string | null;
  spent_total_paise: number;
  daily_budgets_paise: number;
  campaigns: {
    ad_campaign_id: string;
    meta_campaign_id: string;
    daily_budget_paise: number;
    starts_on: string;
    ends_on: string | null;
    status: string;
    meta_review_status: string | null;
    ad_ids: string[];
  }[];
}

serveWorker<{ manufacturer_id?: string; days?: number }>({
  name: "meta-insights-sync",
  queue: "ad_sync",
  vt: 300,
  batch: 3,
  maxAttempts: 5,
  budgetMs: 110_000,
  async handle(job, ctx) {
    const { svc } = ctx;
    if (!job?.manufacturer_id) throw new PermanentError("job has no manufacturer_id");
    const mid = job.manufacturer_id;
    const log = ctx.log.child({ manufacturer_id: mid });
    const t = await rpc<Targets>(svc, "ad_sync_targets", { p_manufacturer: mid });
    if (!t.ad_account_id || t.campaigns.length === 0) {
      log.info("ad_sync_nothing_to_do");
      return;
    }
    const { data: assets, error } = await svc.from("meta_assets")
      .select("token_ref, spend_cap_synced_at, insights_synced_at").eq("manufacturer_id", mid).maybeSingle();
    if (error) throw new Error(error.message);

    try {
      const provider = await getAdsProvider(assets?.token_ref);

      // 1. Spend per campaign and day -> wallet
      const asked = Math.min(Math.max(Number(job.days) || 2, 1), 28);
      const nightly = asked >= 28;
      // After an outage, and the first time, every missed day is read, or the month's spend would look smaller than it is.
      const missed = assets?.insights_synced_at ? Math.ceil((Date.now() - Date.parse(assets.insights_synced_at)) / 86400_000) + 1 : provider.name === "sandbox" ? 0 : 35;
      const days = lastDaysIst(Math.min(Math.max(asked, missed), 35));
      const byMeta = new Map(t.campaigns.map((c) => [c.meta_campaign_id, c]));
      const rows = await provider.insights(
        t.ad_account_id,
        t.campaigns.map((c) => ({ metaCampaignId: c.meta_campaign_id, dailyBudgetPaise: c.daily_budget_paise, adIds: c.ad_ids })),
        days,
      );
      let recorded = 0;
      for (const r of rows) {
        const c = byMeta.get(r.metaCampaignId);
        if (!c || r.day < c.starts_on || (c.ends_on && r.day > c.ends_on)) continue;
        // The sandbox only "spends" while a campaign runs.
        if (provider.name === "sandbox" && !["active", "approved"].includes(c.status)) continue;
        await rpc(svc, "record_ad_spend", {
          p_ad_campaign: c.ad_campaign_id,
          p_day: r.day,
          p_spend_paise: r.spendPaise,
          p_impressions: r.impressions,
          p_clicks: r.clicks,
          p_conversations: r.conversationsStarted,
          p_per_ad: r.perAd,
        });
        recorded++;
      }

      // 2. Meta's ad review for campaigns not settled yet
      for (const c of t.campaigns) {
        // Meta can change its mind about an approved ad: looked at again every night.
        if (c.meta_review_status === "rejected" || (c.meta_review_status === "approved" && (!nightly || !["active", "approved"].includes(c.status)))) continue;
        const review = await provider.review(c.meta_campaign_id);
        // Ad by ad first: the autopilot must know which one it was.
        if (review.ads.length) await rpc(svc, "ad_ads_reviewed", { p_ad_campaign: c.ad_campaign_id, p_ads: review.ads.map((a) => ({ meta_ad_id: a.metaAdId, status: a.status })) });
        await rpc(svc, "ad_op_review", { p_ad_campaign: c.ad_campaign_id, p_review: review.status, p_reason: review.reason });
      }

      // New images the autopilot put into running campaigns: approved, the old one stops; refused, the new one does.
      const added = await rpc<{ action_id: string; meta_ad_id: string }[]>(svc, "autopilot_ads_in_review", { p_manufacturer: mid });
      for (const a of added) {
        const review = await provider.reviewAd(a.meta_ad_id);
        await rpc(svc, "autopilot_ad_reviewed", { p_action: a.action_id, p_review: review.status, p_reason: review.reason });
      }

      // 3. Spend cap: what was spent plus what the wallet holds above the threshold
      if (provider instanceof SandboxAds) {
        const { data } = await svc.from("ad_spend_daily").select("spend_paise").eq("manufacturer_id", mid);
        provider.setAmountSpent(t.ad_account_id, (data ?? []).reduce((s, x) => s + Number(x.spend_paise), 0));
      }
      const account = await provider.account(t.ad_account_id);
      const target = await rpc<number>(svc, "ad_spend_cap_target", {
        p_manufacturer: mid,
        p_amount_spent_paise: account.amountSpentPaise,
      });
      const decision = shouldUpdateSpendCap({
        currentCapPaise: account.spendCapPaise,
        targetCapPaise: Number(target),
        amountSpentPaise: account.amountSpentPaise,
        dailyBudgetsPaise: Number(t.daily_budgets_paise),
        lastSetAt: assets?.spend_cap_synced_at ? new Date(assets.spend_cap_synced_at) : null,
        now: new Date(),
      });
      if (decision.update) await provider.setSpendCap(t.ad_account_id, Number(target));
      await rpc(svc, "ad_record_account_sync", {
        p_manufacturer: mid,
        p_amount_spent_paise: account.amountSpentPaise,
        p_spend_cap_paise: decision.update ? Number(target) : null,
      });
      if (nightly) await rpc(svc, "enqueue_autopilots", { p_manufacturer: mid });
      log.info("ad_sync_done", { provider: provider.name, days: days.length, rows: recorded, cap: decision.reason });
    } catch (e) {
      // Nothing is connected: skip quietly, there is nothing to alert about.
      if (e instanceof AdsProviderError && e.code === "token_missing") {
        log.info("ad_sync_not_connected");
        return;
      }
      await rpc(svc, "ad_record_account_sync", { p_manufacturer: mid, p_error: errorMessage(e) }).catch(() => undefined);
      if (e instanceof AdsProviderError && !e.retryable) throw new PermanentError(errorMessage(e));
      throw e;
    }
  },
});
