// indiamart-pull: fetches new IndiaMART enquiries for manufacturers in pull
// mode (queue indiamart_pull, one job per manufacturer). Cron queues a job
// about every 6 minutes per connection; indiamart_pull_load refuses a second
// call within 5 minutes, which IndiaMART would answer with 429. Regular pulls
// also keep the CRM key alive (IndiaMART expires a key after 7 idle days).
// The key is read from Vault per job and never logged.

import { ingestLeads } from "../_shared/indiamart/ingest.ts";
import { pullWindow } from "../_shared/indiamart/parse.ts";
import { getIndiaMartProvider } from "../_shared/indiamart/provider.ts";
import { rpc } from "../_shared/supabase.ts";
import { PermanentError, serveWorker } from "../_shared/worker.ts";

interface Load {
  pull: boolean;
  reason?: string;
  key?: string;
  last_pulled_at?: string | null;
  now?: string;
}

serveWorker<{ manufacturer_id?: string }>({
  name: "indiamart-pull",
  queue: "indiamart_pull",
  vt: 120,
  batch: 5,
  maxAttempts: 3,
  budgetMs: 100_000,
  async handle(job, ctx) {
    const { svc } = ctx;
    if (!job?.manufacturer_id) throw new PermanentError("job has no manufacturer_id");
    const mid = job.manufacturer_id;
    const log = ctx.log.child({ manufacturer_id: mid });

    const load = await rpc<Load>(svc, "indiamart_pull_load", { p_manufacturer: mid });
    if (!load.pull || !load.key) {
      log.info("indiamart_pull_skipped", { reason: load.reason });
      return;
    }
    const provider = getIndiaMartProvider();
    const { start, end } = pullWindow(load.last_pulled_at ? new Date(load.last_pulled_at) : null, new Date(load.now ?? Date.now()));
    const res = await provider.pull(load.key, start, end);

    if (res.kind !== "ok") {
      await rpc(svc, "indiamart_record_pull", {
        p_manufacturer: mid,
        p_outcome: res.kind,
        p_error: res.message,
      });
      log.warn("indiamart_pull_failed", { provider: provider.name, outcome: res.kind, message: res.message });
      return;
    }

    const results = await ingestLeads(svc, mid, res.leads, "pull", log);
    const failed = results.filter((r) => !r.ok && !r.permanent);
    if (failed.length > 0) {
      // Keep the window where it is so the next pull fetches these again.
      await rpc(svc, "indiamart_record_pull", {
        p_manufacturer: mid,
        p_outcome: "error",
        p_error: `${failed.length} enquiries could not be saved: ${failed[0].error ?? ""}`.slice(0, 500),
      });
      return;
    }
    await rpc(svc, "indiamart_record_pull", { p_manufacturer: mid, p_outcome: "ok", p_window_end: end.toISOString() });
    log.info("indiamart_pull_done", {
      provider: provider.name,
      leads: results.length,
      new_prospects: results.filter((r) => r.new_prospect).length,
      duplicates: results.filter((r) => r.duplicate).length,
    });
  },
});
