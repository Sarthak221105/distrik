// indiamart-webhook: IndiaMART Push API. The URL carries the manufacturer's
// secret (/functions/v1/indiamart-webhook/<secret>), because IndiaMART signs
// nothing; only its sha256 is stored. IndiaMART posts one lead per request
// as { CODE, STATUS, RESPONSE: { ...lead } } and retries anything but 200, so
// a transient failure answers 500 (ingestion is idempotent on the enquiry id).

import { ingestLeads, sha256Hex } from "../_shared/indiamart/ingest.ts";
import { parsePushBody } from "../_shared/indiamart/parse.ts";
import { json } from "../_shared/http.ts";
import { errorMessage, logger } from "../_shared/log.ts";
import { rpc, serviceClient } from "../_shared/supabase.ts";

const base = logger({ fn: "indiamart-webhook" });

const WINDOW_MS = 60_000;
const LIMIT = 120;
const hits = new Map<string, { n: number; start: number }>();
function rateLimited(key: string): boolean {
  const now = Date.now();
  const h = hits.get(key);
  if (!h || now - h.start > WINDOW_MS) {
    hits.set(key, { n: 1, start: now });
    if (hits.size > 5000) for (const [k, v] of hits) if (now - v.start > WINDOW_MS) hits.delete(k);
    return false;
  }
  h.n++;
  return h.n > LIMIT;
}

Deno.serve(async (req) => {
  const token = new URL(req.url).pathname.split("/").filter(Boolean).pop() ?? "";
  if (!/^[a-f0-9]{48}$/.test(token)) return json({ CODE: 404, STATUS: "FAILURE", MESSAGE: "Unknown endpoint" }, 404);
  if (req.method !== "POST") return json({ CODE: 405, STATUS: "FAILURE", MESSAGE: "POST only" }, 405);

  const ip = (req.headers.get("x-forwarded-for") ?? "unknown").split(",")[0].trim();
  if (rateLimited(ip)) return json({ CODE: 429, STATUS: "FAILURE", MESSAGE: "Too many requests" }, 429);

  const svc = serviceClient();
  let mid: string | null;
  try {
    mid = await rpc<string | null>(svc, "indiamart_resolve_push", { p_token_hash: await sha256Hex(token) });
  } catch (e) {
    base.error("resolve_failed", { error: errorMessage(e) });
    return json({ CODE: 500, STATUS: "FAILURE", MESSAGE: "Try again" }, 500);
  }
  if (!mid) {
    base.warn("unknown_secret");
    return json({ CODE: 404, STATUS: "FAILURE", MESSAGE: "Unknown endpoint" }, 404);
  }
  const log = base.child({ manufacturer_id: mid });

  let body: unknown;
  try {
    body = JSON.parse(await req.text());
  } catch {
    return json({ CODE: 400, STATUS: "FAILURE", MESSAGE: "Body is not JSON" }, 400);
  }
  const leads = parsePushBody(body);
  if (leads.length === 0) {
    // IndiaMART's test call may carry no lead; acknowledge it.
    log.info("indiamart_push_empty");
    return json({ CODE: 200, STATUS: "SUCCESS" });
  }
  const results = await ingestLeads(svc, mid, leads, "push", log);
  const transient = results.some((r) => !r.ok && !r.permanent);
  log.info("indiamart_push", { leads: results.length, ok: results.filter((r) => r.ok).length, transient });
  return transient
    ? json({ CODE: 500, STATUS: "FAILURE", MESSAGE: "Try again" }, 500)
    : json({ CODE: 200, STATUS: "SUCCESS" });
});
