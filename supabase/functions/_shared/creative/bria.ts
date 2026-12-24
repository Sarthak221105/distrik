// Bria, the live image service. NOT YET TESTED WITH A REAL ACCOUNT: the tests
// answer with the shapes in Bria's docs.
//
// Checked against docs.bria.ai on 2026-12-24:
//   POST /v2/image/edit/remove_background  { image: base64 without a data: prefix, sync }
//   POST /v2/image/generate                { prompt, aspect_ratio, resolution, seed, output_type, sync }
//   202 { request_id, status_url }; GET /v2/status/{request_id} answers 200 with
//   status IN_PROGRESS | COMPLETED | ERROR | UNKNOWN; result.image_url lives 3 days.
//   Header api_token. 60 calls a minute per endpoint on pay as you go.
// Not stated there: output pixel size, the cut-out's file format, input limits.
// So sizes are never assumed (layout.ts crops to fit) and a cut-out without
// transparency, or of other proportions, is refused in factory.ts.
//
// Only a product photo without its details, and a fixed scene brief, are sent.

import { toBase64 } from "../ai.ts";
import { redactToken } from "../ads/meta.ts";
import { ImageProviderError } from "./errors.ts";
import type { ImageProvider } from "./provider.ts";

const BASE = "https://engine.prod.bria-api.com";
const MAX_BYTES = 25_000_000;

interface Reply {
  request_id?: string;
  status?: string;
  result?: { image_url?: string };
  error?: { code?: number | string; message?: string; details?: unknown };
}

export interface BriaOptions {
  fetchFn?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** How long one image may take from start to finish, before its download. Two tries fit in one run. */
  waitMs?: number;
  now?: () => number;
}

export class BriaImages implements ImageProvider {
  readonly name = "bria";
  /**
   * Bria's list price on 2026-12-24 is $0.018 a cut-out and $0.032 an image.
   * Counted at 100 rupees a dollar, a little high on purpose, so the daily cap
   * stops early rather than late.
   */
  readonly cost = { mask: 180, scene: 320 };
  private fetchFn: typeof fetch;
  private sleep: (ms: number) => Promise<void>;
  private waitMs: number;
  private now: () => number;

  constructor(private token: string, o: BriaOptions = {}) {
    this.fetchFn = o.fetchFn ?? fetch;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.waitMs = o.waitMs ?? 40_000;
    this.now = o.now ?? Date.now;
  }

  mask(photo: Uint8Array): Promise<Uint8Array> {
    return this.run("/v2/image/edit/remove_background", { image: toBase64(photo), sync: false });
  }

  scene(req: { brief: string; format: string; seed: number }): Promise<Uint8Array> {
    return this.run("/v2/image/generate", {
      prompt: req.brief, aspect_ratio: req.format, resolution: "1MP", seed: req.seed, output_type: "png", sync: false,
      visual_output_content_moderation: true,
    });
  }

  /**
   * Does Bria know this key? Its docs give no way to ask, so this looks up a
   * job that does not exist: 401 or 403 means the key was refused. Free.
   */
  async probe(): Promise<void> {
    const { status, body } = await this.call("GET", `/v2/status/${crypto.randomUUID().replaceAll("-", "")}`);
    if (status === 404 || status === 200) return;
    throw this.failure(status, body, false);
  }

  /** Starting a job is not idempotent, so it is sent once; only asking for its result repeats. */
  private async run(path: string, input: Record<string, unknown>): Promise<Uint8Array> {
    const until = this.now() + this.waitMs;
    const started = await this.call("POST", path, input);
    if (started.status !== 200 && started.status !== 202) throw this.failure(started.status, started.body, false);
    let url = started.body?.result?.image_url;
    const id = started.body?.request_id;
    if (!url && !id) throw new ImageProviderError("bria_bad_reply", "Bria gave no job number", true, true);
    while (!url) {
      const left = until - this.now() - 1500;
      if (left <= 0) throw new ImageProviderError("bria_timeout", "Bria took too long to make the image", true, true);
      await this.sleep(1500);
      const s = await this.call("GET", `/v2/status/${encodeURIComponent(id!)}`, undefined, Math.min(8000, left)).catch(() => null);
      if (!s || s.status === 429 || s.status >= 500) continue; // the job goes on without us
      if (s.status !== 200) throw this.failure(s.status, s.body, true);
      const state = s.body?.status;
      if (state === "COMPLETED") {
        url = s.body?.result?.image_url;
        if (!url) throw new ImageProviderError("bria_bad_reply", "Bria finished without an image", true, true);
      } else if (state === "ERROR") {
        throw this.failure(Number(s.body?.error?.code) || 422, s.body, true);
      } else if (state === "UNKNOWN") {
        throw new ImageProviderError("bria_unknown", "Bria lost the job", true, true);
      }
    }
    return await this.download(url);
  }

  private async download(url: string): Promise<Uint8Array> {
    // The key is never sent here: the file lies on another host.
    let host = "";
    try {
      const u = new URL(url);
      if (u.protocol === "https:") host = u.hostname;
    } catch { /* not a link */ }
    if (!host || /^(\[|localhost$|\d+\.\d+\.\d+\.\d+$)/.test(host)) throw new ImageProviderError("bria_bad_reply", "Bria gave an unusable link", false, true);
    try {
      const res = await this.fetchFn(url, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) throw new Error("the file is too large");
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (!bytes.length || bytes.length > MAX_BYTES) throw new Error("the file is empty or too large");
      return bytes;
    } catch (e) {
      throw new ImageProviderError("bria_download", `The image from Bria could not be downloaded: ${e instanceof Error ? e.message : e}`, true, true);
    }
  }

  private async call(method: "GET" | "POST", path: string, body?: Record<string, unknown>, ms = 15_000): Promise<{ status: number; body: Reply | null }> {
    let res: Response;
    try {
      res = await this.fetchFn(BASE + path, {
        method,
        headers: { api_token: this.token, ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(ms),
        redirect: "error", // the key must not follow a redirect to another host
      });
    } catch (e) {
      // A job that timed out while starting may have started, and be billed.
      const late = method === "POST" && (e as Error)?.name === "TimeoutError";
      throw new ImageProviderError("bria_unreachable", late ? "Bria did not answer in time" : "Bria could not be reached", true, late);
    }
    return { status: res.status, body: await res.json().catch(() => null) as Reply | null };
  }

  private failure(status: number, body: Reply | null, charged: boolean): ImageProviderError {
    const said = redactToken([body?.error?.message, typeof body?.error?.details === "string" ? body.error.details : ""].filter(Boolean).join(": "), this.token).slice(0, 200);
    if (status === 401) return new ImageProviderError("bria_auth", "Bria refused the key. Check BRIA_API_TOKEN was copied whole and is still active.", false, charged);
    if (status === 403) return new ImageProviderError("bria_plan", "The Bria plan does not include this", false, charged);
    return new ImageProviderError(`bria_${status}`, `Bria answered ${status}${said ? `: ${said}` : ""}`, status === 429 || status >= 500, charged);
  }
}
