import { assert, assertEquals, assertThrows } from "jsr:@std/assert@1";
import { sha256Hex } from "../_shared/indiamart/ingest.ts";
import {
  formatIndiaMartTime,
  InvalidLeadError,
  MAX_WINDOW_MS,
  normalizeLead,
  parsePullResponse,
  parsePushBody,
  pullWindow,
} from "../_shared/indiamart/parse.ts";
import { LiveIndiaMart, PULL_URL, SandboxIndiaMart } from "../_shared/indiamart/provider.ts";

const LEAD = {
  UNIQUE_QUERY_ID: "2759112345",
  QUERY_TYPE: "w",
  QUERY_TIME: "2026-11-30 10:15:00",
  SENDER_NAME: "Rakesh Gupta",
  SENDER_MOBILE: "+91-9876543210",
  SENDER_EMAIL: "not-an-email",
  SENDER_EMAIL_ALT: "",
  SENDER_COMPANY: "Gupta Traders ",
  SENDER_CITY: "Bhopal",
  SENDER_STATE: "Madhya Pradesh",
  SENDER_COUNTRY_ISO: "in",
  QUERY_PRODUCT_NAME: "Garam Masala 100g",
  QUERY_MESSAGE: "Need rates\\r\\nfor 50 cartons<br>monthly",
  QUERY_MCAT_NAME: "Garam Masala",
};

Deno.test("an IndiaMART lead is normalised for ingest_indiamart_enquiry", () => {
  const l = normalizeLead(LEAD);
  assertEquals(l.query_id, "2759112345");
  assertEquals(l.query_type, "W");
  assertEquals(l.mobile, "+91-9876543210");
  assertEquals(l.email, null, "an invalid email is dropped");
  assertEquals(l.company, "Gupta Traders");
  assertEquals(l.country_iso, "IN");
  assertEquals(l.message, "Need rates\nfor 50 cartons\nmonthly", "escape sequences and <br> become new lines");
});

Deno.test("IndiaMART's placeholder name and a missing id", () => {
  assertEquals(normalizeLead({ ...LEAD, SENDER_NAME: "IndiaMART Buyer" }).name, null);
  assertEquals(normalizeLead({ ...LEAD, SENDER_MOBILE: "", SENDER_PHONE: "+91-9000000001" }).mobile, "+91-9000000001");
  assertThrows(() => normalizeLead({ ...LEAD, UNIQUE_QUERY_ID: " " }), InvalidLeadError);
});

Deno.test("pull responses: leads, no data, rate limit, bad key, bad window", () => {
  const ok = parsePullResponse(200, { CODE: 200, STATUS: "SUCCESS", TOTAL_RECORDS: 1, RESPONSE: [LEAD] });
  assertEquals(ok.kind, "ok");
  assertEquals(ok.kind === "ok" && ok.leads.length, 1);
  assertEquals(parsePullResponse(200, { CODE: 204, STATUS: "SUCCESS", MESSAGE: "There are no leads" }), { kind: "ok", leads: [] });
  assertEquals(parsePullResponse(200, { CODE: 429, MESSAGE: "It is advised to hit this API once in every 5 minutes" }).kind, "rate_limited");
  assertEquals(parsePullResponse(429, null).kind, "rate_limited");
  assertEquals(parsePullResponse(200, { CODE: 401, MESSAGE: "Invalid key" }).kind, "expired_key", "the code may be only in the body");
  const bad = parsePullResponse(200, { CODE: 400, MESSAGE: "Difference between start_time and end_time cannot exceed 7 days" });
  assertEquals(bad.kind === "error" && bad.retryable, false);
  const down = parsePullResponse(502, null);
  assertEquals(down.kind === "error" && down.retryable, true);
});

Deno.test("push bodies carry one lead in RESPONSE", () => {
  assertEquals(parsePushBody({ CODE: 200, STATUS: "SUCCESS", RESPONSE: LEAD }).length, 1);
  assertEquals(parsePushBody({ CODE: 200, RESPONSE: [LEAD, LEAD] }).length, 2);
  assertEquals(parsePushBody(LEAD).length, 1, "a bare lead is accepted");
  assertEquals(parsePushBody({ CODE: 200, STATUS: "SUCCESS" }).length, 0, "a test call has no lead");
  assertEquals(parsePushBody("nope").length, 0);
});

Deno.test("timestamps are IST in IndiaMART's format", () => {
  assertEquals(formatIndiaMartTime(new Date("2026-11-30T03:35:05Z")), "30-Nov-202609:05:05");
  assertEquals(formatIndiaMartTime(new Date("2026-12-31T20:00:00Z")), "01-Jan-202701:30:00", "crosses the year in IST");
});

Deno.test("pull windows overlap by 5 minutes and never exceed 7 days", () => {
  const now = new Date("2026-11-30T10:00:00Z");
  const first = pullWindow(null, now);
  assertEquals(now.getTime() - first.start.getTime(), 24 * 3600_000, "a first pull covers 24 hours");
  assertEquals(first.end, now);
  const next = pullWindow(new Date("2026-11-30T09:54:00Z"), now);
  assertEquals(next.start.toISOString(), "2026-11-30T09:49:00.000Z");
  const gap = pullWindow(new Date("2026-11-01T00:00:00Z"), now);
  assert(gap.end.getTime() - gap.start.getTime() < MAX_WINDOW_MS, "a long gap is caught up in steps");
  assert(gap.end < now);
});

Deno.test("the live provider calls the v2 pull URL with the key and IST window", async () => {
  let called = "";
  const api = new LiveIndiaMart(((url: URL) => {
    called = url.toString();
    return Promise.resolve(new Response(JSON.stringify({ CODE: 200, STATUS: "SUCCESS", RESPONSE: [LEAD] }), { status: 200 }));
  }) as unknown as typeof fetch);
  const r = await api.pull("KEY123", new Date("2026-11-30T03:30:00Z"), new Date("2026-11-30T03:36:00Z"));
  assertEquals(r.kind, "ok");
  assert(called.startsWith(PULL_URL));
  const u = new URL(called);
  assertEquals(u.searchParams.get("glusr_crm_key"), "KEY123");
  assertEquals(u.searchParams.get("start_time"), "30-Nov-202609:00:00");
  assertEquals(u.searchParams.get("end_time"), "30-Nov-202609:06:00");
});

Deno.test("the live provider turns network failures and HTML into retryable errors", async () => {
  const down = new LiveIndiaMart((() => Promise.reject(new TypeError("connection reset"))) as unknown as typeof fetch);
  const r = await down.pull("K", new Date(), new Date());
  assertEquals(r.kind === "error" && r.retryable, true);
  const html = new LiveIndiaMart((() => Promise.resolve(new Response("<html>busy</html>", { status: 503 }))) as unknown as typeof fetch);
  const h = await html.pull("K", new Date(), new Date());
  assertEquals(h.kind === "error" && h.retryable, true);
});

Deno.test("the sandbox: expired keys, deterministic leads, and quiet keys", async () => {
  const s = new SandboxIndiaMart();
  const end = new Date("2026-11-30T10:00:00Z");
  assertEquals((await s.pull("SANDBOX-EXPIRED-1", end, end)).kind, "expired_key");
  const a = await s.pull("SANDBOX-LEADS-1", end, end);
  const b = await s.pull("SANDBOX-LEADS-1", end, end);
  assertEquals(a, b, "the same window gives the same enquiry (so it dedupes)");
  assertEquals(a.kind === "ok" && normalizeLead(a.leads[0]).mobile?.startsWith("+91-98"), true);
  assertEquals(await s.pull("ANY-OTHER-KEY-123456", end, end), { kind: "ok", leads: [] });
});

Deno.test("the webhook secret hash matches Postgres sha256", async () => {
  assertEquals(await sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});
