// The image service behind the creative factory. It is asked for two things
// only: a cut-out mask, and an EMPTY background. It never sees the words, and
// what it returns for the pack is used as a mask, so it cannot redraw a label.
//
// The live service is Bria (comparison in docs/image-service.md). Without its
// key hosted projects use plain layouts, which need no service and cost nothing.

import { config } from "../env.ts";
import { BriaImages } from "./bria.ts";
import { ImageProviderError } from "./errors.ts";
import { type Format, SIZES } from "./layout.ts";
import { renderSvg } from "./raster.ts";

export type SceneKey = "kirana" | "bulk" | "festive" | "kitchen";

export interface ImageProvider {
  readonly name: string;
  /** Paise per call, recorded with each job and counted against the daily cap. */
  readonly cost: { mask: number; scene: number };
  /** The photo with its background transparent, same proportions; null when it has nothing better than our own cut-out. */
  mask(photo: Uint8Array): Promise<Uint8Array | null>;
  scene(req: { scene: SceneKey; brief: string; format: Format; seed: number }): Promise<Uint8Array>;
}

export { ImageProviderError };

/** What to ask for. Always an empty stage: no product, words, logos or people. */
export const SCENE_BRIEFS: Record<SceneKey, string> = {
  kirana: "Inside a small Indian kirana shop, wooden shelves softly out of focus behind an empty wooden counter in the foreground, warm daylight",
  bulk: "A tidy wholesale godown with plain unmarked brown cartons stacked softly out of focus behind an empty clean floor in the foreground",
  festive: "Warm Diwali evening, small lit clay diyas and soft golden lights out of focus, an empty dark wooden surface in the foreground",
  kitchen: "A clean Indian home kitchen softly out of focus, an empty stone counter in the foreground, morning light",
};
export const briefFor = (s: SceneKey) => `${SCENE_BRIEFS[s]}. Photographic, realistic. Leave the centre foreground empty. No products, no packaging labels, no text, no letters, no logos, no people, no hands.`;

/** Draws simple stand-in scenes, so everything runs locally with no service. */
export class SandboxImages implements ImageProvider {
  readonly name = "sandbox";
  readonly cost = { mask: 0, scene: 0 };
  readonly calls: string[] = [];
  mask(): Promise<null> {
    return Promise.resolve(null);
  }
  scene(req: { scene: SceneKey; format: Format; seed: number }): Promise<Uint8Array> {
    this.calls.push(`${req.scene}:${req.format}:${req.seed}`);
    const { width: w, height: h } = SIZES[req.format];
    const rnd = (n: number) => (Math.abs(Math.sin(n * 12.9898 + req.seed * 78.233) * 43758.5453) % 1);
    const [wall, floor, items] = {
      kirana: ["#e9cfa8", "#8a5a33", ["#c98b4b", "#a8b87c", "#d9a441", "#b5674a"]],
      bulk: ["#d8d2c6", "#a59a86", ["#b98d5c", "#a97c4d", "#c79c6a"]],
      festive: ["#4a1330", "#2a0d1c", ["#ffb347", "#ffd27a", "#ff8a3d"]],
      kitchen: ["#eef1ee", "#b9b2a6", ["#cfdcd2", "#e2d6c0", "#c4d2d8"]],
    }[req.scene] as [string, string, string[]];
    let s = `<rect width="${w}" height="${h}" fill="${wall}"/>`;
    const floorY = h * 0.72;
    if (req.scene === "festive") {
      for (let i = 0; i < 26; i++) s += `<circle cx="${rnd(i) * w}" cy="${rnd(i + 50) * floorY}" r="${14 + rnd(i + 90) * 46}" fill="${items[i % 3]}" opacity="${0.12 + rnd(i + 9) * 0.3}"/>`;
    } else {
      for (let row = 0; row < 5; row++) {
        const y = h * 0.08 + row * (floorY * 0.19);
        for (let x = 0, i = 0; x < w; i++) {
          const bw = 70 + rnd(row * 31 + i) * 90, bh = floorY * (0.09 + rnd(row * 17 + i + 3) * 0.06);
          s += `<rect x="${x}" y="${y + floorY * 0.16 - bh}" width="${bw - 10}" height="${bh}" rx="8" fill="${items[Math.floor(rnd(row + i * 7) * items.length)]}" opacity=".55"/>`;
          x += bw;
        }
        s += `<rect y="${y + floorY * 0.16}" width="${w}" height="10" fill="${floor}" opacity=".5"/>`;
      }
    }
    s += `<defs><linearGradient id="f" y2="1"><stop stop-color="${floor}"/><stop offset="1" stop-color="#000" stop-opacity=".55"/></linearGradient></defs><rect y="${floorY}" width="${w}" height="${h - floorY}" fill="${floor}"/><rect y="${floorY}" width="${w}" height="${h - floorY}" fill="url(#f)" opacity=".5"/>`;
    return Promise.resolve(renderSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${s}</svg>`).png());
  }
}

/** Adds up what calls cost, also when one is paid for and then fails. */
export function metered(p: ImageProvider): ImageProvider & { spent: number } {
  const run = async <T>(cost: number, call: () => Promise<T>) => {
    try {
      const r = await call();
      m.spent += cost;
      return r;
    } catch (e) {
      if (e instanceof ImageProviderError && e.charged) m.spent += cost;
      throw e;
    }
  };
  const m = {
    name: p.name, cost: p.cost, spent: 0,
    mask: (photo: Uint8Array) => run(p.cost.mask, () => p.mask(photo)),
    scene: (req: Parameters<ImageProvider["scene"]>[0]) => run(p.cost.scene, () => p.scene(req)),
  };
  return m;
}

/** null: no service, use plain layouts. */
export function getImageProvider(): ImageProvider | null {
  const name = config.creativeProvider();
  if (name === "none") return null;
  if (name === "sandbox") return new SandboxImages();
  if (name === "bria") return config.briaToken() ? new BriaImages(config.briaToken()) : null;
  throw new ImageProviderError("provider_not_available", `Unknown CREATIVE_PROVIDER ${name}`);
}
