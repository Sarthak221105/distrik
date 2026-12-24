// catalogue-worker: keeps a manufacturer's catalogue up to date (queue catalogue_jobs).
//
//   { op: "publish", manufacturer_id }  public photo copies, then the PDF, then Meta
//   { op: "sync", manufacturer_id }     Meta only: nightly, after switching on or off, and while items are in review
//   { op: "lead_form", manufacturer_id } the short form for buyers from ads, a WhatsApp Flow
//   { op: "remove_photo", path }        a public copy that is no longer wanted
//
// One photo per message keeps a run inside a function's CPU limit; the rest
// follow at once. A published PDF or photo is replaced, never edited.

import { AdsProviderError, tokenFromRef } from "../_shared/ads/provider.ts";
import { hashOf, type Loaded, productLink } from "../_shared/catalogue/items.ts";
import { buildCataloguePdf } from "../_shared/catalogue/pdf.ts";
import { type CatalogueApi, MetaCatalogue, SandboxCatalogue, syncCatalogue } from "../_shared/catalogue/provider.ts";
import { ensureLeadForm } from "../_shared/channel/lead_form.ts";
import { toJpeg } from "../_shared/catalogue/photo.ts";
import { initRaster } from "../_shared/creative/raster.ts";
import { createTextEngine } from "../_shared/creative/text.ts";
import { config, supabaseUrl } from "../_shared/env.ts";
import { errorMessage } from "../_shared/log.ts";
import { downloadBytes, rpc } from "../_shared/supabase.ts";
import { type JobContext, PermanentError, serveWorker } from "../_shared/worker.ts";

const MAX_ATTEMPTS = 4;
/** Raise when the PDF's design changes, so everyone gets the new one. */
const PDF_DESIGN = 1;
/** Minutes between looks while Meta is still reviewing; after that the nightly run takes over. */
const RECHECK = [5, 15, 60, 180];

interface Job { op?: string; manufacturer_id?: string; path?: string; look?: number }

const asset = (name: string) => Deno.readFile(new URL(`../creative-worker/assets/${name}`, import.meta.url));
const queue = (ctx: JobContext, msg: Job, delay = 0) => rpc(ctx.svc, "queue_send", { p_queue: "catalogue_jobs", p_msg: msg, p_delay: delay });

async function photo(job: { product_id: string; source: string }, ctx: JobContext): Promise<boolean> {
  let path: string | null = null, error: string | null = null;
  try {
    await initRaster(() => asset("resvg.wasm"));
    const bytes = toJpeg(await downloadBytes(ctx.svc, "catalogues", job.source));
    path = `${crypto.randomUUID()}.jpg`;
    const up = await ctx.svc.storage.from("catalogue-public").upload(path, bytes, { contentType: "image/jpeg", cacheControl: "31536000" });
    if (up.error) throw new Error(`Could not store the photo: ${up.error.message}`);
  } catch (e) {
    if (ctx.readCt < MAX_ATTEMPTS && !/Not a JPG/.test(errorMessage(e))) throw e;
    path = null;
    error = errorMessage(e).slice(0, 200);
  }
  const r = await rpc<{ old: string | null; more: boolean }>(ctx.svc, "catalogue_photo_done", { p_product: job.product_id, p_source: job.source, p_path: path, p_error: error });
  if (r.old) await ctx.svc.storage.from("catalogue-public").remove([r.old]);
  return r.more;
}

async function pdf(l: Loaded, ctx: JobContext) {
  const s = l.settings, link = productLink(config.appUrl(), s.slug);
  if (!l.products.length) {
    // An old PDF would go on selling what is gone.
    if (!s.pdf_path) return;
    const old = await rpc<string | null>(ctx.svc, "catalogue_pdf_done", { p_manufacturer: s.manufacturer_id, p_path: null, p_hash: null, p_products: 0, p_error: null });
    if (old) await ctx.svc.storage.from("catalogues").remove([old]);
    return;
  }
  const hash = await hashOf([PDF_DESIGN, l.maker.name, l.maker.city, l.maker.whatsapp, link, l.products]);
  if (hash === s.pdf_hash) return;
  try {
    const [bold, semibold] = await Promise.all([asset("Poppins-Bold.ttf"), asset("Poppins-SemiBold.ttf")]);
    const bytes = await buildCataloguePdf({
      maker: l.maker, products: l.products, link, fonts: { bold, semibold },
      month: new Date().toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "Asia/Kolkata" }),
      photo: (p) => downloadBytes(ctx.svc, "catalogue-public", p.photo),
      hindi: async () => createTextEngine({ hb: await asset("hb.wasm"), bold, semibold }),
    });
    const path = `${s.manufacturer_id}/catalogue/${hash}/${s.slug}-catalogue.pdf`;
    const up = await ctx.svc.storage.from("catalogues").upload(path, bytes, { contentType: "application/pdf", upsert: true });
    if (up.error) throw new Error(`Could not store the PDF: ${up.error.message}`);
    const old = await rpc<string | null>(ctx.svc, "catalogue_pdf_done", { p_manufacturer: s.manufacturer_id, p_path: path, p_hash: hash, p_products: l.products.length, p_error: null });
    if (old && old !== path) await ctx.svc.storage.from("catalogues").remove([old]);
    ctx.log.info("catalogue_pdf_made", { products: l.products.length, bytes: bytes.length });
  } catch (e) {
    if (ctx.readCt < MAX_ATTEMPTS) throw e;
    // The last good PDF stays in use, and WhatsApp still gets its update below.
    await rpc(ctx.svc, "catalogue_pdf_done", { p_manufacturer: s.manufacturer_id, p_path: null, p_hash: null, p_products: 0, p_error: errorMessage(e) });
    ctx.log.error("catalogue_pdf_failed", { error: errorMessage(e) });
  }
}

function api(l: Loaded): CatalogueApi {
  if (config.whatsappProvider() === "sandbox") return new SandboxCatalogue(Object.keys(l.pushed));
  const whatsapp = config.whatsappAccessToken();
  if (!whatsapp) throw new AdsProviderError("token_missing", "The WhatsApp token is not set");
  return new MetaCatalogue(tokenFromRef(l.assets?.token_ref), whatsapp);
}

async function sync(l: Loaded, ctx: JobContext, look: number) {
  const s = l.settings, sandbox = config.whatsappProvider() === "sandbox";
  if (!s.wanted && !s.meta_catalogue_id) return;
  const save = (state: string, reason: string | null, catalogueId: string | null = null, sellerSent = false, items: unknown[] = []) => rpc(ctx.svc, "catalogue_synced", {
    p_manufacturer: s.manufacturer_id, p_state: state, p_reason: reason, p_sandbox: sandbox, p_catalogue: catalogueId, p_seller_sent: sellerSent, p_items: items,
  });
  try {
    const r = await syncCatalogue(l, api(l), { app: config.appUrl(), storage: supabaseUrl() });
    await save(r.state, r.reason, r.catalogueId, r.sellerSent, r.items);
    ctx.log.info("catalogue_synced", { state: r.state, items: r.items.length, sandbox });
    if (r.items.some((i) => i.state === "in_review") && look < RECHECK.length) await queue(ctx, { op: "sync", manufacturer_id: s.manufacturer_id, look: look + 1 }, RECHECK[look] * 60);
  } catch (e) {
    if (e instanceof AdsProviderError && e.code === "token_missing") return void await save("waiting", "Not connected yet: Meta token. Distrik sets this up.");
    if (ctx.readCt >= MAX_ATTEMPTS) await save("error", `Meta could not be reached: ${errorMessage(e)}`, (e as { catalogueId?: string }).catalogueId ?? null);
    throw e;
  }
}

async function leadForm(manufacturer: string, ctx: JobContext) {
  const sandbox = config.whatsappProvider() === "sandbox";
  const done = (flow: string | null, error: string | null) => rpc(ctx.svc, "lead_form_made", { p_manufacturer: manufacturer, p_flow: flow, p_sandbox: sandbox, p_error: error });
  if (sandbox) return void await done("sandbox-flow", null);
  const { data, error } = await ctx.svc.from("meta_assets").select("waba_id").eq("manufacturer_id", manufacturer).maybeSingle();
  if (error) throw new Error(error.message);
  const waba = (data as { waba_id: string | null } | null)?.waba_id, token = config.whatsappAccessToken();
  if (!waba || !token) return void await done(null, "Not connected yet: WhatsApp account. Distrik sets this up.");
  try {
    await done(await ensureLeadForm(waba, token), null);
  } catch (e) {
    if (ctx.readCt >= MAX_ATTEMPTS) await done(null, errorMessage(e));
    throw e;
  }
}

serveWorker<Job>({
  name: "catalogue-worker",
  queue: "catalogue_jobs",
  vt: 120,
  batch: 1,
  maxAttempts: MAX_ATTEMPTS,
  budgetMs: 60_000,
  async handle(job, ctx) {
    if (job?.op === "remove_photo" && job.path) {
      const { error } = await ctx.svc.storage.from("catalogue-public").remove([job.path]);
      if (error) throw new Error(`Could not remove the photo: ${error.message}`);
      return;
    }
    if (!job?.manufacturer_id) throw new PermanentError("job has no manufacturer_id");
    if (job.op === "lead_form") return await leadForm(job.manufacturer_id, ctx);
    const load = () => rpc<Loaded | null>(ctx.svc, "catalogue_load", { p_manufacturer: job.manufacturer_id });
    let l = await load();
    if (!l) return; // removed meanwhile
    if (job.op === "publish") {
      if (l.photos.length) {
        const more = await photo(l.photos[0], ctx);
        if (more) {
          await queue(ctx, { op: "publish", manufacturer_id: job.manufacturer_id });
          await rpc(ctx.svc, "wake_worker", { p_function: "catalogue-worker", p_queue: "catalogue_jobs" }).catch(() => undefined);
          return;
        }
        l = (await load())!;
      }
      await pdf(l, ctx);
    }
    await sync(l, ctx, job.look ?? 0);
  },
});
