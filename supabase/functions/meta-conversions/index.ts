// meta-conversions: sends pipeline events for ad leads to the manufacturer's
// Conversions API dataset (queue meta_conversions, one job per event) so Meta
// optimises the ads toward buyers who qualify and order, not just chat.
//
// Events older than 7 days are rejected by Meta, so they are marked expired
// instead of retried forever. Without a dataset id the event is skipped; the
// system admin sees the count on the Integrations page.

import { AdsProviderError, type ConversionEvent, getAdsProvider } from "../_shared/ads/provider.ts";
import { errorMessage } from "../_shared/log.ts";
import { rpc } from "../_shared/supabase.ts";
import { PermanentError, serveWorker } from "../_shared/worker.ts";

const MAX_AGE_MS = 7 * 24 * 3600_000 - 10 * 60_000;

interface Load {
  send: boolean;
  reason?: string;
  event?: { id: string; event_name: ConversionEvent["eventName"]; event_key: string; ctwa_clid: string; event_time: string; value_paise: number | null };
  dataset_id?: string | null;
  waba_id?: string | null;
  token_ref?: string | null;
}

serveWorker<{ event_id?: string }>({
  name: "meta-conversions",
  queue: "meta_conversions",
  vt: 60,
  batch: 10,
  maxAttempts: 6,
  budgetMs: 100_000,
  async handle(job, ctx) {
    const { svc } = ctx;
    if (!job?.event_id) throw new PermanentError("job has no event_id");
    const load = await rpc<Load>(svc, "conversion_event_load", { p_id: job.event_id });
    if (!load.send || !load.event) {
      ctx.log.info("conversion_not_sent", { event_id: job.event_id, reason: load.reason });
      return;
    }
    const e = load.event;
    const log = ctx.log.child({ event_id: e.id, event_name: e.event_name });
    const result = (status: string, error?: string, response?: unknown) =>
      rpc(svc, "conversion_event_result", { p_id: e.id, p_status: status, p_error: error ?? null, p_response: response ?? null });

    if (!load.dataset_id || !load.waba_id) {
      await result("skipped", !load.dataset_id ? "No Conversions API dataset for this manufacturer" : "No WhatsApp Business Account id");
      log.info("conversion_skipped");
      return;
    }
    const eventTime = new Date(e.event_time);
    if (Date.now() - eventTime.getTime() > MAX_AGE_MS) {
      await result("expired", "Older than 7 days; Meta no longer accepts it");
      return;
    }

    try {
      const provider = await getAdsProvider(load.token_ref);
      const r = await provider.sendConversion(load.dataset_id, load.waba_id, {
        eventName: e.event_name,
        eventId: e.event_key,
        eventTime,
        ctwaClid: e.ctwa_clid,
        valuePaise: e.value_paise,
      });
      await result("sent", undefined, { events_received: r.eventsReceived, fbtrace_id: r.fbtraceId, provider: provider.name });
      log.info("conversion_sent", { provider: provider.name });
    } catch (err) {
      const retryable = err instanceof AdsProviderError ? err.retryable : true;
      await result("failed", errorMessage(err)).catch(() => undefined);
      log.warn("conversion_failed", { error: errorMessage(err), retryable });
      if (!retryable) throw new PermanentError(errorMessage(err));
      throw err;
    }
  },
});
