// IndiaMART providers, picked by INDIAMART_PROVIDER:
//   sandbox (default): no network. A key starting SANDBOX-EXPIRED is rejected,
//     SANDBOX-LEADS returns one made up enquiry per window; any other key
//     returns none. Push and the buyer simulator cover the rest locally.
//   live: the real Pull API.

import { env } from "../env.ts";
import { formatIndiaMartTime, parsePullResponse, type PullResult } from "./parse.ts";

export const PULL_URL = "https://mapi.indiamart.com/wservce/crm/crmListing/v2/";

export interface IndiaMartProvider {
  readonly name: "sandbox" | "live";
  pull(key: string, start: Date, end: Date): Promise<PullResult>;
}

export class LiveIndiaMart implements IndiaMartProvider {
  readonly name = "live" as const;
  constructor(private fetchFn: typeof fetch = fetch) {}

  async pull(key: string, start: Date, end: Date): Promise<PullResult> {
    const url = new URL(PULL_URL);
    url.searchParams.set("glusr_crm_key", key);
    url.searchParams.set("start_time", formatIndiaMartTime(start));
    url.searchParams.set("end_time", formatIndiaMartTime(end));
    let res: Response;
    try {
      res = await this.fetchFn(url, { method: "GET", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
    } catch (e) {
      return { kind: "error", message: `network: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300), retryable: true };
    }
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = { MESSAGE: text.slice(0, 300) };
    }
    return parsePullResponse(res.status, body);
  }
}

export class SandboxIndiaMart implements IndiaMartProvider {
  readonly name = "sandbox" as const;

  pull(key: string, _start: Date, end: Date): Promise<PullResult> {
    if (key.startsWith("SANDBOX-EXPIRED")) {
      return Promise.resolve({ kind: "expired_key", message: "Invalid key (sandbox)" });
    }
    if (!key.startsWith("SANDBOX-LEADS")) return Promise.resolve({ kind: "ok", leads: [] });
    const n = Math.floor(end.getTime() / 60_000);
    const mobile = `+91-98${String(n % 100_000_000).padStart(8, "0")}`;
    return Promise.resolve({
      kind: "ok",
      leads: [{
        UNIQUE_QUERY_ID: `SBX-${n}`,
        QUERY_TYPE: "W",
        QUERY_TIME: end.toISOString().slice(0, 19).replace("T", " "),
        SENDER_NAME: "Sandbox Buyer",
        SENDER_MOBILE: mobile,
        SENDER_COMPANY: `Sandbox Traders ${n % 1000}`,
        SENDER_CITY: "Indore",
        SENDER_STATE: "Madhya Pradesh",
        SENDER_COUNTRY_ISO: "IN",
        QUERY_PRODUCT_NAME: "Garam Masala",
        QUERY_MESSAGE: "I want to know the distributor price for 20 cartons.",
      }],
    });
  }
}

export function getIndiaMartProvider(): IndiaMartProvider {
  return env("INDIAMART_PROVIDER", "sandbox") === "live" ? new LiveIndiaMart() : new SandboxIndiaMart();
}
