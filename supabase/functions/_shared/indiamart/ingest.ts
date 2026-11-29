// Shared by indiamart-pull, indiamart-webhook and simulate-inbound.

import type { SupabaseClient } from "../deps.ts";
import { errorMessage, type Logger } from "../log.ts";
import { rpc } from "../supabase.ts";
import { InvalidLeadError, normalizeLead, type RawLead } from "./parse.ts";

export interface LeadResult {
  query_id: string | null;
  ok: boolean;
  duplicate?: boolean;
  prospect_id?: string;
  new_prospect?: boolean;
  /** true when retrying cannot help (a malformed lead). */
  permanent?: boolean;
  error?: string;
}

export async function ingestLeads(
  svc: SupabaseClient,
  manufacturerId: string,
  raws: RawLead[],
  via: "push" | "pull" | "simulated",
  log: Logger,
): Promise<LeadResult[]> {
  const out: LeadResult[] = [];
  for (const raw of raws) {
    let lead;
    try {
      lead = normalizeLead(raw);
    } catch (e) {
      if (e instanceof InvalidLeadError) {
        log.warn("indiamart_lead_invalid", { error: e.message });
        out.push({ query_id: null, ok: false, permanent: true, error: e.message });
        continue;
      }
      throw e;
    }
    try {
      const r = await rpc<{ duplicate: boolean; prospect_id?: string; new_prospect?: boolean }>(svc, "ingest_indiamart_enquiry", {
        p_manufacturer: manufacturerId,
        p_lead: lead,
        p_raw: raw,
        p_via: via,
      });
      out.push({ query_id: lead.query_id, ok: true, duplicate: r.duplicate, prospect_id: r.prospect_id, new_prospect: r.new_prospect });
    } catch (e) {
      log.error("indiamart_ingest_failed", { query_id: lead.query_id, error: errorMessage(e) });
      out.push({ query_id: lead.query_id, ok: false, error: errorMessage(e) });
    }
  }
  return out;
}

/** The webhook secret is stored as this hash (indiamart_connect_push). */
export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}
