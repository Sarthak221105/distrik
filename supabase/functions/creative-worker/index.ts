// creative-worker: makes product images and ad creatives (queue creatives).
//
//   { op: "enhance", product_id }          lifts the pack, proposes a clean product image
//   { op: "still", creative_id }           one ad image
//   { op: "card", creative_id, card }      one carousel card
//
// One image per message, so a run stays inside a function's CPU limit. A still
// whose pack has not been lifted yet does that first and queues itself again.
// Everything is checked before it is stored; see _shared/creative/layout.ts.

import { aiEnabled, aiModel, structuredCall, toBase64 } from "../_shared/ai.ts";
import { liftPack, type Made, makeCard, makeStill, packFrom, type SceneInspector } from "../_shared/creative/factory.ts";
import type { Format, Words } from "../_shared/creative/layout.ts";
import { getImageProvider, ImageProviderError, metered } from "../_shared/creative/provider.ts";
import { initRaster } from "../_shared/creative/raster.ts";
import { createTextEngine, type TextEngine } from "../_shared/creative/text.ts";
import { errorMessage } from "../_shared/log.ts";
import { downloadBytes, rpc } from "../_shared/supabase.ts";
import { type JobContext, PermanentError, serveWorker } from "../_shared/worker.ts";

const MAX_ATTEMPTS = 4;
const asset = (name: string) => Deno.readFile(new URL(`./assets/${name}`, import.meta.url));
let text: Promise<TextEngine> | null = null;
const textEngine = () =>
  text ??= Promise.all([asset("hb.wasm"), asset("Poppins-Bold.ttf"), asset("Poppins-SemiBold.ttf")])
    .then(([hb, bold, semibold]) => createTextEngine({ hb, bold, semibold }));

interface Product {
  id: string;
  manufacturer_id: string;
  name: string;
  photo: string | null;
  enhanced: { source_path: string; cutout_path: string | null; method: string } | null;
}
interface Loaded {
  creative: {
    id: string; manufacturer_id: string; product_id: string; kind: string; scene: string; format: Format; seed: number; status: string;
    words: Words; cards: { product_id: string; title: string; path?: string }[];
  } | null;
  products: Record<string, Product>;
  paid_allowed: boolean;
}
interface Job { op?: string; product_id?: string; creative_id?: string; card?: number }

const inspect: SceneInspector = async (png) => {
  if (!aiEnabled()) return null;
  try {
    const { data } = await structuredCall<{ clean: boolean; found: string }>({
      model: aiModel(),
      maxTokens: 1500,
      effort: "low",
      schema: {
        type: "object", additionalProperties: false, required: ["clean", "found"],
        properties: {
          clean: { type: "boolean", description: "true only if there are no letters, numbers, logos, branded products, people or hands" },
          found: { type: "string", description: "What was found, in a few words; empty when clean" },
        },
      },
      system: "You check an empty background picture for an ad before a product is placed on it.",
      messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: toBase64(png) } }, { type: "text", text: "Is this background clean?" }] }],
    });
    return data;
  } catch {
    return null; // shown to the reviewer as "not checked"
  }
};

type Metered = ReturnType<typeof metered> | null;
/** What was spent since last asked, so each paid call is recorded once. */
const settle = (p: Metered) => {
  const n = p?.spent ?? 0;
  if (p) p.spent = 0;
  return n;
};

async function store(ctx: JobContext, bucket: string, path: string, png: Uint8Array) {
  const { error } = await ctx.svc.storage.from(bucket).upload(path, png, { contentType: "image/png", upsert: true });
  if (error) throw new Error(`Could not store the image: ${error.message}`);
}

/** Lifts the pack out of the product's photo and proposes the clean version. */
async function enhance(p: Product, paid: boolean, ctx: JobContext, provider: Metered) {
  if (!p.photo) return;
  const r = await liftPack(await downloadBytes(ctx.svc, "catalogues", p.photo), provider, paid, ctx.readCt >= MAX_ATTEMPTS);
  const base = `${p.manufacturer_id}/products/enhanced/${crypto.randomUUID()}`;
  await store(ctx, "catalogues", `${base}.png`, r.product);
  if (r.cutout) await store(ctx, "catalogues", `${base}-cut.png`, r.cutout);
  await rpc(ctx.svc, "creative_enhanced", {
    p_product: p.id,
    p_result: { source_path: p.photo, path: `${base}.png`, cutout_path: r.cutout ? `${base}-cut.png` : null, method: r.method, provider: r.provider },
    p_cost_paise: settle(provider),
  });
  ctx.log.info("photo_enhanced", { product_id: p.id, method: r.method, provider: r.provider });
}

/** The lifted pack for a product, or null when it still has to be lifted. */
async function packOf(p: Product | undefined, ctx: JobContext) {
  if (!p?.photo) throw new PermanentError("The product has no photo");
  const e = p.enhanced;
  if (!e || e.source_path !== p.photo) return null;
  return await packFrom(await downloadBytes(ctx.svc, "catalogues", e.cutout_path ?? p.photo), !e.cutout_path);
}

async function handle(job: Job, ctx: JobContext, provider: Metered) {
  const loaded = await rpc<Loaded>(ctx.svc, "creative_load", { p_creative: job.creative_id ?? null, p_product: job.product_id ?? null });
  const { creative: c, products, paid_allowed } = loaded;
  await initRaster(() => asset("resvg.wasm"));

  if (job.op === "enhance") {
    const p = products[job.product_id ?? ""];
    if (p?.photo) await enhance(p, paid_allowed, ctx, provider);
    return;
  }
  if (!c) return; // removed meanwhile
  const card = job.op === "card" ? c.cards[job.card ?? -1] : null;
  if (c.status !== "queued" || card?.path) return;
  const productId = card?.product_id ?? c.product_id;
  const pack = await packOf(products[productId], ctx);
  if (!pack) {
    await enhance(products[productId], paid_allowed, ctx, provider);
    await rpc(ctx.svc, "queue_send", { p_queue: "creatives", p_msg: job });
    return;
  }

  const t = await textEngine();
  let made: Made;
  try {
    made = card
      ? makeCard(t, pack, card.title)
      : await makeStill({ t, pack, words: c.words, scene: c.scene, format: c.format, seed: c.seed, provider, paid: paid_allowed, inspect, last: ctx.readCt >= MAX_ATTEMPTS });
  } catch (e) {
    if (e instanceof ImageProviderError && e.retryable) throw e;
    throw new PermanentError(errorMessage(e));
  }
  const path = `ads/${c.manufacturer_id}/made/${c.id}${card ? `-${job.card}` : ""}.png`;
  await store(ctx, "ad-creatives", path, made.png);
  // The background as the service made it, with its own marks of origin intact.
  if (made.background && made.provider !== "sandbox") await store(ctx, "ad-creatives", path.replace(/\.png$/, "-background.png"), made.background);
  await rpc(ctx.svc, "creative_done", {
    p_creative: c.id, p_card: card ? job.card : null, p_path: path, p_checks: made.checks, p_scene: card ? null : made.scene, p_provider: made.provider,
    p_ai_background: made.aiBackground, p_cost_paise: settle(provider), p_source_photo: products[productId].photo,
  });
  ctx.log.info("creative_made", { creative_id: c.id, scene: made.scene, format: c.format, provider: made.provider });
}

serveWorker<Job>({
  name: "creative-worker",
  queue: "creatives",
  vt: 150,
  batch: 1,
  maxAttempts: MAX_ATTEMPTS,
  budgetMs: 60_000,
  async handle(job, ctx) {
    let provider: Metered = null;
    try {
      const p = getImageProvider();
      provider = p && metered(p);
      // Runs that were cut off (out of CPU or memory) never get to say so themselves.
      if (ctx.readCt > MAX_ATTEMPTS) throw new PermanentError("Making this image took too long");
      await handle(job, ctx, provider);
      // One image per run: start the next now rather than at the next tick.
      await rpc(ctx.svc, "wake_worker", { p_function: "creative-worker", p_queue: "creatives" }).catch(() => undefined);
    } catch (e) {
      const spent = settle(provider);
      if (spent) {
        await rpc(ctx.svc, "creative_spent", {
          p_creative: job.creative_id ?? null, p_product: job.product_id ?? null, p_provider: provider!.name, p_cost_paise: spent, p_error: errorMessage(e),
        }).catch((x) => ctx.log.error("spend_not_recorded", { paise: spent, error: errorMessage(x) }));
      }
      if (e instanceof PermanentError || ctx.readCt >= MAX_ATTEMPTS) {
        await rpc(ctx.svc, "creative_failed", { p_creative: job.creative_id ?? null, p_product: job.product_id ?? null, p_error: errorMessage(e) }).catch(() => undefined);
      }
      throw e;
    }
  },
});
