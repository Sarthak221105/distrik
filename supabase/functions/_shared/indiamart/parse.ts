// IndiaMART Lead Manager (CRM API v2) formats.
//
// Pull: GET https://mapi.indiamart.com/wservce/crm/crmListing/v2/
//         ?glusr_crm_key=..&start_time=30-Nov-202609:00:00&end_time=30-Nov-202609:30:00
//       -> { CODE, STATUS, MESSAGE, TOTAL_RECORDS, RESPONSE: [lead, ...] }
//       At most 7 days per call, one call per 5 minutes, times in IST.
// Push: POST <our url> { CODE: 200, STATUS: "SUCCESS", RESPONSE: { ...one lead } }
//
// The lead object is the same in both. Only UNIQUE_QUERY_ID, QUERY_TYPE,
// QUERY_TIME, SENDER_NAME, SENDER_COUNTRY_ISO and one of SENDER_MOBILE /
// SENDER_EMAIL are always present.

export type RawLead = Record<string, unknown>;

/** The normalised enquiry ingest_indiamart_enquiry expects. */
export interface IndiaMartLead {
  query_id: string;
  query_type: string | null;
  query_time: string | null;
  name: string | null;
  mobile: string | null;
  mobile_alt: string | null;
  email: string | null;
  company: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  country_iso: string | null;
  subject: string | null;
  product: string | null;
  message: string | null;
  mcat: string | null;
}

export const QUERY_TYPES: Record<string, string> = {
  W: "Direct enquiry",
  B: "Buy lead",
  P: "Phone call",
  BIZ: "Catalogue view",
  WA: "WhatsApp enquiry",
};

export class InvalidLeadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidLeadError";
  }
}

function str(v: unknown, max: number): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v)
    // QUERY_MESSAGE can arrive with literal escape sequences
    .replace(/\\r\\n|\\n|\\r/g, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .trim();
  return s ? s.slice(0, max) : null;
}

/** "IndiaMART Buyer" is IndiaMART's placeholder when the buyer gave no name. */
function personName(v: unknown): string | null {
  const s = str(v, 120);
  return s && s.toLowerCase() !== "indiamart buyer" ? s : null;
}

export function normalizeLead(raw: RawLead): IndiaMartLead {
  const id = str(raw.UNIQUE_QUERY_ID, 64);
  if (!id) throw new InvalidLeadError("lead has no UNIQUE_QUERY_ID");
  const mobile = str(raw.SENDER_MOBILE, 32) ?? str(raw.SENDER_PHONE, 32);
  const email = str(raw.SENDER_EMAIL, 200) ?? str(raw.SENDER_EMAIL_ALT, 200);
  return {
    query_id: id,
    query_type: str(raw.QUERY_TYPE, 8)?.toUpperCase() ?? null,
    query_time: str(raw.QUERY_TIME, 32),
    name: personName(raw.SENDER_NAME),
    mobile,
    mobile_alt: str(raw.SENDER_MOBILE_ALT, 32) ?? str(raw.SENDER_PHONE_ALT, 32),
    email: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null,
    company: str(raw.SENDER_COMPANY, 200),
    address: str(raw.SENDER_ADDRESS, 500),
    city: str(raw.SENDER_CITY, 80),
    state: str(raw.SENDER_STATE, 80),
    pincode: str(raw.SENDER_PINCODE, 12),
    country_iso: str(raw.SENDER_COUNTRY_ISO, 4)?.toUpperCase() ?? "IN",
    subject: str(raw.SUBJECT, 300),
    product: str(raw.QUERY_PRODUCT_NAME, 200),
    message: str(raw.QUERY_MESSAGE, 4000),
    mcat: str(raw.QUERY_MCAT_NAME, 200),
  };
}

export type PullResult =
  | { kind: "ok"; leads: RawLead[] }
  | { kind: "rate_limited"; message: string }
  | { kind: "expired_key"; message: string }
  | { kind: "error"; message: string; retryable: boolean };

/**
 * Reads a pull response. IndiaMART may put the code in the HTTP status or
 * only in the body's CODE, so both are checked.
 */
export function parsePullResponse(httpStatus: number, body: unknown): PullResult {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const code = Number(b.CODE ?? httpStatus);
  const message = String(b.MESSAGE ?? b.STATUS ?? `HTTP ${httpStatus}`).slice(0, 300);
  if (httpStatus === 429 || code === 429) return { kind: "rate_limited", message };
  if (httpStatus === 401 || httpStatus === 403 || code === 401 || code === 403) return { kind: "expired_key", message };
  if (code === 204 || httpStatus === 204) return { kind: "ok", leads: [] };
  if (code === 200 && httpStatus < 300) {
    const r = b.RESPONSE;
    const leads = Array.isArray(r) ? r : r && typeof r === "object" ? [r] : [];
    return { kind: "ok", leads: leads.filter((x): x is RawLead => !!x && typeof x === "object") };
  }
  if (code === 400) return { kind: "error", message, retryable: false };
  return { kind: "error", message, retryable: httpStatus >= 500 || code >= 500 || httpStatus === 0 };
}

/** A push body: one lead in RESPONSE (an array is accepted too). */
export function parsePushBody(body: unknown): RawLead[] {
  if (!body || typeof body !== "object") return [];
  const b = body as Record<string, unknown>;
  const r = b.RESPONSE ?? (b.UNIQUE_QUERY_ID ? b : null);
  const leads = Array.isArray(r) ? r : r && typeof r === "object" ? [r] : [];
  return leads.filter((x): x is RawLead => !!x && typeof x === "object");
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const IST_MS = 5.5 * 3600_000;

/** IndiaMART's timestamp in IST: 30-Nov-202609:05:00 (no separator). */
export function formatIndiaMartTime(d: Date): string {
  const t = new Date(d.getTime() + IST_MS);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(t.getUTCDate())}-${MONTHS[t.getUTCMonth()]}-${t.getUTCFullYear()}` +
    `${p(t.getUTCHours())}:${p(t.getUTCMinutes())}:${p(t.getUTCSeconds())}`;
}

export const MAX_WINDOW_MS = 7 * 24 * 3600_000;
export const OVERLAP_MS = 5 * 60_000;
export const FIRST_PULL_MS = 24 * 3600_000;

/**
 * The next window to pull. Each window starts 5 minutes before the previous
 * end, as IndiaMART recommends (enquiries can land late); duplicates are
 * dropped by UNIQUE_QUERY_ID. A first pull covers the last 24 hours; a long
 * gap is caught up 7 days at a time (IndiaMART's limit per call).
 */
export function pullWindow(lastPulledAt: Date | null, now: Date): { start: Date; end: Date } {
  const floor = now.getTime() - 365 * 24 * 3600_000 + 3600_000;
  const startMs = lastPulledAt
    ? Math.max(lastPulledAt.getTime() - OVERLAP_MS, floor)
    : now.getTime() - FIRST_PULL_MS;
  const endMs = Math.min(now.getTime(), startMs + MAX_WINDOW_MS - 60_000);
  return { start: new Date(startMs), end: new Date(endMs) };
}
