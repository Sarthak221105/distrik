// The pack, lifted out of its photo. Whoever supplies the mask, the colours
// always come from the photo itself, pixel for pixel.

import type { Picture } from "./raster.ts";

export interface Box { x: number; y: number; width: number; height: number }

/**
 * A mask made without any service, for a photo taken against a plain
 * background: everything reachable from the edges that looks like the
 * background goes. Returns null when it can't be trusted, and the photo is
 * then framed whole instead.
 */
export function plainBackgroundMask(p: Picture): Uint8Array | null {
  const { width: w, height: h, rgba } = p, n = w * h;
  const edge: number[] = [];
  for (let x = 0; x < w; x++) edge.push(x, (h - 1) * w + x);
  for (let y = 1; y < h - 1; y++) edge.push(y * w, y * w + w - 1);
  const mid = [0, 1, 2].map((c) => edge.map((i) => rgba[i * 4 + c]).sort((a, b) => a - b)[edge.length >> 1]);
  const off = (i: number) => Math.max(Math.abs(rgba[i * 4] - mid[0]), Math.abs(rgba[i * 4 + 1] - mid[1]), Math.abs(rgba[i * 4 + 2] - mid[2]));
  if (edge.filter((i) => off(i) <= 26).length < edge.length * 0.92) return null; // a busy background

  const bg = new Uint8Array(n), queue = new Int32Array(n);
  let head = 0, tail = 0;
  const push = (i: number) => {
    bg[i] = 1;
    queue[tail++] = i;
  };
  for (const i of edge) if (!bg[i] && off(i) <= 26) push(i);
  while (head < tail) {
    const i = queue[head++], x = i % w;
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
      if (j < 0 || j >= n || bg[j]) continue;
      const d = off(j);
      // A soft shadow fades in tiny steps; the edge of a pack does not.
      const step = Math.max(Math.abs(rgba[j * 4] - rgba[i * 4]), Math.abs(rgba[j * 4 + 1] - rgba[i * 4 + 1]), Math.abs(rgba[j * 4 + 2] - rgba[i * 4 + 2]));
      if (d <= 18 || (d <= 72 && step <= 5)) push(j);
    }
  }
  const mask = new Uint8Array(n);
  let area = 0;
  for (let i = 0; i < n; i++) if (!bg[i]) (mask[i] = 255, area++);
  const box = bounds(mask, w, h);
  // Nothing found, nearly everything kept, or a ragged remnant: a pack the
  // colour of its background would lose a corner here, so don't risk it.
  if (!box || area < n * 0.04 || area > n * 0.88 || area < box.width * box.height * 0.6) return null;
  return mask;
}

function bounds(mask: Uint8Array, w: number, h: number): Box | null {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x] > 12) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/** The photo's own pixels inside the mask, cropped to the pack, with a one pixel soft edge. */
export function cutOut(p: Picture, mask: Uint8Array): Picture | null {
  if (mask.length !== p.width * p.height) throw new Error("The mask does not match the photo");
  const { width: w, height: h } = p, b = bounds(mask, w, h);
  if (!b) return null;
  const out = new Uint8Array(b.width * b.height * 4);
  for (let y = 0; y < b.height; y++) {
    for (let x = 0; x < b.width; x++) {
      const sx = b.x + x, sy = b.y + y, i = sy * w + sx, o = (y * b.width + x) * 4;
      let a = mask[i];
      if (a === 255) {
        // Thin the hard rim so no halo of the old background shows.
        const near = [sx > 0 ? mask[i - 1] : 255, sx < w - 1 ? mask[i + 1] : 255, sy > 0 ? mask[i - w] : 255, sy < h - 1 ? mask[i + w] : 255];
        const gone = near.filter((m) => m < 128).length;
        if (gone) a = gone > 1 ? 90 : 150;
      }
      out[o] = p.rgba[i * 4];
      out[o + 1] = p.rgba[i * 4 + 1];
      out[o + 2] = p.rgba[i * 4 + 2];
      out[o + 3] = a;
    }
  }
  return { width: b.width, height: b.height, rgba: out };
}

/** The pack's main colour as a hue and saturation, so a layout suits the brand. */
export function mainColour(p: Picture): { hue: number; sat: number } {
  const bins = new Float64Array(24);
  for (let i = 0; i < p.rgba.length; i += 16) {
    if (p.rgba[i + 3] < 250) continue;
    const [r, g, b] = [p.rgba[i], p.rgba[i + 1], p.rgba[i + 2]], max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (d < 40) continue;
    const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    bins[Math.floor(h * 4) % 24] += d;
  }
  const best = bins.indexOf(Math.max(...bins));
  return bins[best] > 0 ? { hue: best * 15 + 7, sat: 62 } : { hue: 28, sat: 45 };
}
