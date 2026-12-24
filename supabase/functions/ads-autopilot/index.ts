// ads-autopilot: one company's daily look at its running ads (queue ad_autopilot).
//
// autopilot_load says whether it may run at all (the platform switch, the
// owner's plan, not run yet today, nothing wrong) and gives the numbers;
// decide() proposes; autopilot_record checks every proposal again, does what
// the owner allowed and turns the rest into suggestions. Nothing here talks to
// Meta except to read how often people saw each ad.

import { type AutopilotInput, decide, type Trends, trendWeeks } from "../_shared/ads/autopilot.ts";
import { type AdReach, AdsProviderError, getAdsProvider } from "../_shared/ads/provider.ts";
import { errorMessage } from "../_shared/log.ts";
import { rpc } from "../_shared/supabase.ts";
import { type JobContext, PermanentError, serveWorker } from "../_shared/worker.ts";

const MAX_ATTEMPTS = 4;

interface Loaded extends AutopilotInput { run: boolean; why?: string; ad_account_id: string | null; token_ref: string | null }

/** Without these an image can't be called worn out; everything else still works. */
async function trends(l: Loaded, ctx: JobContext): Promise<{ trends: Trends; note?: string }> {
  if (!l.ad_account_id || !l.campaigns.length) return { trends: {} };
  try {
    const provider = await getAdsProvider(l.token_ref);
    const w = trendWeeks(l.day), ids = l.campaigns.map((c) => c.meta_campaign_id);
    const none: AdReach = { impressions: 0, frequency: 0, conversations: 0 };
    const last = await provider.adReach(l.ad_account_id, ids, ...w.last), before = await provider.adReach(l.ad_account_id, ids, ...w.before);
    return { trends: Object.fromEntries(Object.keys(last).map((id) => [id, { last: last[id], before: before[id] ?? none }])) };
  } catch (e) {
    if (e instanceof AdsProviderError && e.retryable && ctx.readCt < MAX_ATTEMPTS) throw e;
    ctx.log.warn("autopilot_no_reach", { error: errorMessage(e) });
    return { trends: {}, note: "Meta did not say how often people saw each image" };
  }
}

serveWorker<{ manufacturer_id?: string }>({
  name: "ads-autopilot",
  queue: "ad_autopilot",
  vt: 120,
  batch: 5,
  maxAttempts: MAX_ATTEMPTS,
  budgetMs: 60_000,
  async handle(job, ctx) {
    if (!job?.manufacturer_id) throw new PermanentError("job has no manufacturer_id");
    const p_manufacturer = job.manufacturer_id;
    const log = ctx.log.child({ manufacturer_id: p_manufacturer });
    // The month first: what it pauses is not looked at below.
    await rpc(ctx.svc, "autopilot_hold_month", { p_manufacturer });
    const l = await rpc<Loaded>(ctx.svc, "autopilot_load", { p_manufacturer });
    if (!l.run) {
      log.info("autopilot_not_run", { why: l.why });
      return;
    }
    const seen = await trends(l, ctx);
    const actions = decide(l, seen.trends);
    const r = await rpc<Record<string, unknown>>(ctx.svc, "autopilot_record", {
      p_manufacturer, p_day: l.day, p_actions: actions, p_notes: { looked_at: l.campaigns.length, ...(seen.note ? { note: seen.note } : {}) },
    });
    log.info("autopilot_ran", { proposed: actions.length, ...r });
  },
});
