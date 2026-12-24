// The steps creative-worker runs, free of the database so they can be tested:
// lift the pack out of the photo, then make one image and check it.

import type { TextEngine } from "./text.ts";
import { cutOut, mainColour, plainBackgroundMask } from "./cutout.ts";
import { type CheckItem, composeCard, composeProduct, composeStill, finish, type Format, type Look, type Pack, type Words } from "./layout.ts";
import { decode, encodePng, markAiBackground, type Picture, toDataUrl } from "./raster.ts";
import { briefFor, type ImageProvider, ImageProviderError, type SceneKey } from "./provider.ts";

const WORK_SIZE = 1200;

/** A refusal, or a service still down on the last attempt, is worked around; anything else is tried again later. */
const workAround = (e: unknown, last: boolean): string => {
  if (e instanceof ImageProviderError && (!e.retryable || last)) return e.message;
  throw e;
};

export interface Lifted { cutout: Uint8Array | null; product: Uint8Array; method: "cutout" | "framed"; cost: number; provider: string }

/** null when the file is not a picture this code can read (a web page, WebP, a broken download). */
function readable(file: Uint8Array, longest: number): Picture | null {
  try {
    return decode(file, longest);
  } catch {
    return null;
  }
}

/** A background must be whole: the renderer leaves a file it cannot read out without a word. */
function solid(file: Uint8Array): boolean {
  const p = readable(file, 64);
  if (!p) return false;
  for (let i = 3; i < p.rgba.length; i += 4) if (p.rgba[i] < 250) return false;
  return true;
}

const covered = (mask: Uint8Array) => mask.reduce((n, a) => n + (a > 200 ? 1 : 0), 0);

/** The service's mask, stretched over our copy of the photo. Its colours are thrown away. */
function maskFrom(result: Uint8Array, photo: Picture): Uint8Array | null {
  const m = readable(result, Math.max(photo.width, photo.height));
  if (!m) return null;
  const sx = m.width / photo.width, sy = m.height / photo.height;
  if (Math.abs(sx / sy - 1) > 0.01) return null; // cropped or turned: can't be lined up
  const out = new Uint8Array(photo.width * photo.height);
  let kept = 0;
  for (let y = 0; y < photo.height; y++) {
    for (let x = 0; x < photo.width; x++) {
      const a = m.rgba[(Math.min(Math.floor(y * sy), m.height - 1) * m.width + Math.min(Math.floor(x * sx), m.width - 1)) * 4 + 3];
      out[y * photo.width + x] = a;
      if (a > 200) kept++;
    }
  }
  return kept > out.length * 0.03 && kept < out.length * 0.95 ? out : null;
}

export async function packFrom(bytes: Uint8Array, framed: boolean): Promise<Pack & { colour: { hue: number; sat: number } }> {
  const pic = decode(bytes, WORK_SIZE);
  // Photos are redrawn once here, upright and at working size; a cut-out is already ours.
  return { href: toDataUrl(framed ? await encodePng(pic) : bytes), width: pic.width, height: pic.height, framed, colour: mainColour(pic) };
}

/** From the manufacturer's photo to a cut-out (when it can be trusted) and a clean product image. */
export async function liftPack(photo: Uint8Array, provider: ImageProvider | null, paid: boolean, last = false): Promise<Lifted> {
  const pic = decode(photo, WORK_SIZE);
  const own = plainBackgroundMask(pic);
  let mask: Uint8Array | null = null, cost = 0, by = "none";
  if (provider && (paid || provider.cost.mask === 0)) {
    const r = await provider.mask(await encodePng(pic)).catch((e) => (workAround(e, last), null));
    if (r) cost = provider.cost.mask;
    mask = r && maskFrom(r, pic);
    // Much smaller than what we can see ourselves: part of the pack would be cut away.
    if (mask && own && covered(mask) < covered(own) * 0.8) mask = null;
    if (mask) by = provider.name;
  }
  mask ??= own;
  const cut = mask ? cutOut(pic, mask) : null;
  const cutout = cut ? await encodePng(cut) : null;
  const pack: Pack = cut
    ? { href: toDataUrl(cutout!), width: cut.width, height: cut.height, framed: false }
    : { href: toDataUrl(await encodePng(pic)), width: pic.width, height: pic.height, framed: true };
  const done = finish(composeProduct(pack));
  if (!done.ok) throw new Error(done.checks.find((c) => !c.ok)!.detail);
  return { cutout, product: done.png, method: cut ? "cutout" : "framed", cost, provider: by };
}

export interface Made { png: Uint8Array; checks: CheckItem[]; scene: string; aiBackground: boolean; provider: string; cost: number; background?: Uint8Array }

/** Looks at a background for anything that should not be there. null: nobody could look. */
export type SceneInspector = (png: Uint8Array) => Promise<{ clean: boolean; found: string } | null>;

const PLAIN = ["studio", "colour"];

/**
 * One still. A background that has words or logos in it, or an image that
 * fails its checks, is dropped and tried once more; then a plain layout is
 * made instead.
 */
export async function makeStill(
  o: { t: TextEngine; pack: Pack & { colour: { hue: number; sat: number } }; words: Words; scene: string; format: Format; seed: number; provider: ImageProvider | null; paid: boolean; inspect?: SceneInspector; last?: boolean },
): Promise<Made> {
  let cost = 0, why = "";
  const { hue, sat } = o.pack.colour;
  if (!PLAIN.includes(o.scene)) {
    if (!o.provider) why = "No image service is connected";
    else if (!o.paid && o.provider.cost.scene > 0) why = "Today's image budget is used";
    else {
      for (let attempt = 0; attempt < 2; attempt++) {
        const bg = await o.provider.scene({ scene: o.scene as SceneKey, brief: briefFor(o.scene as SceneKey), format: o.format, seed: o.seed + attempt * 100 })
          .catch((e) => (why = workAround(e, o.last ?? false), null));
        if (!bg) break;
        cost += o.provider.cost.scene;
        if (!solid(bg)) {
          why = "The background could not be read";
          break;
        }
        const seen = o.provider.name === "sandbox" ? { clean: true, found: "" } : await o.inspect?.(bg) ?? null;
        if (seen && !seen.clean) {
          why = `The background showed ${seen.found}`;
          continue;
        }
        const c = composeStill(o.t, o.format, { scene: "image", hue, sat, background: toDataUrl(bg) }, o.pack, o.words);
        const r = c && finish(c);
        if (r?.ok) {
          const looked = { key: "scene_clean", ok: true, detail: seen ? "No words, logos or people in the background" : "Background not checked for words: please look" };
          return { png: markAiBackground(r.png), checks: [...r.checks, looked], scene: o.scene, aiBackground: true, provider: o.provider.name, cost, background: bg };
        }
        why = r?.checks.find((k) => !k.ok)?.detail ?? "The words did not fit";
        if (!c) break;
      }
    }
  }
  const look = (scene: Look["scene"]): Look => ({ scene, hue, sat });
  const wanted = o.scene === "studio" ? "plain" : o.scene === "colour" ? "colour" : "plain";
  const c = composeStill(o.t, o.format, look(wanted), o.pack, o.words);
  if (!c) throw new Error("The headline or product name is too long to fit on an image");
  const r = finish(c);
  if (!r.ok) throw new Error(r.checks.find((k) => !k.ok)!.detail);
  const checks = why ? [...r.checks, { key: "plain_instead", ok: true, detail: `${why}, so a plain layout was made` }] : r.checks;
  return { png: r.png, checks, scene: wanted === "plain" ? "studio" : "colour", aiBackground: false, provider: "none", cost };
}

export function makeCard(t: TextEngine, pack: Pack & { colour: { hue: number; sat: number } }, title: string): Made {
  const c = composeCard(t, pack.colour.hue, pack, title);
  if (!c) throw new Error("The product name is too long to fit on a card");
  const r = finish(c);
  if (!r.ok) throw new Error(r.checks.find((k) => !k.ok)!.detail);
  return { png: r.png, checks: r.checks, scene: "cards", aiBackground: false, provider: "none", cost: 0 };
}
