// Composes one image and proves it is honest. The pack is drawn last but for
// nothing on top of it, so comparing with the pack drawn alone shows whether
// a single pixel changed.

import type { Box } from "./cutout.ts";
import { type Picture, renderSvg } from "./raster.ts";
import type { Line, TextEngine } from "./text.ts";

export type Format = "1:1" | "4:5" | "9:16";
export const SIZES: Record<Format, { width: number; height: number }> = {
  "1:1": { width: 1080, height: 1080 },
  "4:5": { width: 1080, height: 1350 },
  "9:16": { width: 1080, height: 1920 },
};
/**
 * Kept clear of text. Meta's developer pages (checked 2026-12-24) give no
 * numbers for where stories cover the edges, so these are our own margins.
 */
export function safeArea(f: Format): Box {
  const { width, height } = SIZES[f];
  const top = f === "9:16" ? 270 : 64, bottom = f === "9:16" ? 380 : 64;
  return { x: 64, y: top, width: width - 128, height: height - top - bottom };
}

export interface Words { headline: string; offer?: string | null; product: string; brand: string }
export interface Pack {
  /** Data URL of the cut-out, or of the whole photo when it is framed. */
  href: string;
  width: number;
  height: number;
  framed: boolean;
}
export interface Composed {
  svg: string;
  /** The pack alone, in the same place. */
  packSvg: string;
  width: number;
  height: number;
  pack: Box;
  texts: Box[];
  safe: Box;
}

const root = (w: number, h: number, inner: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${inner}</svg>`;

function place(p: Pack, area: Box, align: "center" | "bottom"): Box {
  // A small photo is not blown up into mush.
  const s = Math.min(area.width / p.width, area.height / p.height, 1.7);
  const width = Math.round(p.width * s), height = Math.round(p.height * s);
  return { width, height, x: Math.round(area.x + (area.width - width) / 2), y: Math.round(align === "bottom" ? area.y + area.height - height : area.y + (area.height - height) / 2) };
}

function drawPack(p: Pack, b: Box): string {
  const image = `<image href="${p.href}" x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" preserveAspectRatio="none"/>`;
  return p.framed ? `<clipPath id="frame"><rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" rx="28"/></clipPath><g clip-path="url(#frame)">${image}</g>` : image;
}

function shadow(b: Box): string {
  const cx = b.x + b.width / 2, y = b.y + b.height;
  return `<defs><radialGradient id="sh"><stop offset="0" stop-color="#000" stop-opacity=".42"/><stop offset=".6" stop-color="#000" stop-opacity=".16"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient></defs>` +
    `<ellipse cx="${cx}" cy="${y - 4}" rx="${b.width * 0.62}" ry="${Math.max(18, b.width * 0.075)}" fill="url(#sh)"/>`;
}

const at = (l: Line, x: number, y: number, fill: string) => `<g transform="translate(${x} ${y})" fill="${fill}">${l.svg}</g>`;

export interface Look { scene: "plain" | "colour" | "image"; hue: number; sat: number; background?: string }

/** Brand, headline, offer, pack, product name. Returns null when the words can't fit. */
export function composeStill(t: TextEngine, format: Format, look: Look, pack: Pack, w: Words): Composed | null {
  const { width, height } = SIZES[format], safe = safeArea(format), { hue, sat } = look;
  const dark = look.scene === "colour";
  const ink = dark ? "#fff" : "#14161c", accent = `hsl(${hue} ${Math.max(55, sat)}% ${dark ? 22 : 34}%)`;
  const texts: Box[] = [];
  let y = safe.y, words = "";

  const brand = t.fit(w.brand, { width: safe.width, height: 60, lines: 1 }, { max: 36, min: 24 }, "semibold");
  const headline = t.fit(w.headline, { width: safe.width, height: height * 0.27, lines: 3 }, { max: format === "9:16" ? 104 : 92, min: 48 }, "bold");
  const product = t.fit(w.product, { width: safe.width - 40, height: 60, lines: 1 }, { max: 40, min: 24 }, "semibold");
  if (!brand || !headline || !product) return null;

  const put = (l: Line, x: number, base: number, size: number, fill: string) => {
    texts.push({ x, y: base - size, width: l.width, height: size * 1.3 });
    words += at(l, x, base, fill);
  };
  const onImage = look.scene === "image", inset = onImage ? 36 : 0;
  if (onImage) y += inset;
  put(brand.lines[0], safe.x + inset, y + brand.size, brand.size, dark ? "#ffffffcc" : accent);
  y += brand.size + 22;
  // On a scene the words sit on a panel, narrower than the safe area.
  const head = inset ? t.fit(w.headline, { width: safe.width - inset * 2, height: height * 0.27, lines: 3 }, { max: 84, min: 44 }, "bold") : headline;
  if (!head) return null;
  for (const l of head.lines) {
    y += head.leading;
    put(l, safe.x + inset, y - Math.round(head.size * 0.18), head.size, ink);
  }
  let pill = "";
  if (w.offer) {
    const o = t.fit(w.offer, { width: safe.width - inset * 2 - 56, height: 60, lines: 1 }, { max: 40, min: 26 }, "semibold");
    if (!o) return null;
    y += 30;
    const ph = Math.round(o.size * 1.9);
    pill = `<rect x="${safe.x + inset}" y="${y}" width="${o.lines[0].width + 56}" height="${ph}" rx="${ph / 2}" fill="${dark ? "#fff" : accent}"/>`;
    put(o.lines[0], safe.x + inset + 28, y + Math.round(ph * 0.66), o.size, dark ? accent : "#fff");
    y += ph;
  }
  const panelEnd = y + (onImage ? 34 : 0);
  const labelH = product.size * 1.9, labelY = safe.y + safe.height - labelH;
  const area = { x: safe.x + 30, y: panelEnd + 44, width: safe.width - 60, height: labelY - panelEnd - 44 - 40 };
  if (area.height < height * 0.24) return null;
  const box = place(pack, area, pack.framed ? "center" : "bottom");
  const lw = product.lines[0].width, lx = Math.round((width - lw) / 2);
  const label = `<rect x="${lx - 28}" y="${labelY}" width="${lw + 56}" height="${labelH}" rx="${labelH / 2}" fill="${dark ? "#00000040" : "#ffffffe6"}"/>`;
  put(product.lines[0], lx, labelY + product.size * 1.28, product.size, dark ? "#fff" : "#14161c");

  const bg = look.scene === "image"
    ? `<image href="${look.background}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice"/>` +
      `<rect x="${safe.x}" y="${safe.y}" width="${safe.width}" height="${panelEnd - safe.y}" rx="32" fill="#fffffff0"/>`
    : look.scene === "colour"
    ? `<defs><linearGradient id="bg" x2=".4" y2="1"><stop stop-color="hsl(${hue} ${sat}% 38%)"/><stop offset="1" stop-color="hsl(${(hue + 350) % 360} ${sat}% 20%)"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#bg)"/>` +
      `<circle cx="${width * 0.86}" cy="${height * 0.72}" r="${width * 0.52}" fill="#ffffff12"/>`
    : `<defs><linearGradient id="bg" y2="1"><stop stop-color="#fff"/><stop offset="1" stop-color="hsl(${hue} 38% 91%)"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#bg)"/>`;
  return {
    svg: root(width, height, bg + pill + label + words + shadow(box) + drawPack(pack, box)),
    packSvg: root(width, height, drawPack(pack, box)),
    width, height, pack: box, texts, safe,
  };
}

/** A carousel card: the pack and its name. No price: Meta may show it to anyone. */
export function composeCard(t: TextEngine, hue: number, pack: Pack, title: string): Composed | null {
  const { width, height } = SIZES["1:1"], safe = safeArea("1:1");
  const name = t.fit(title, { width: safe.width, height: 150, lines: 2 }, { max: 52, min: 30 }, "bold");
  if (!name) return null;
  const top = safe.y + safe.height - name.lines.length * name.leading, texts: Box[] = [];
  let words = "";
  name.lines.forEach((l, i) => {
    const x = (width - l.width) / 2, y = top + (i + 1) * name.leading - name.size * 0.32;
    texts.push({ x, y: y - name.size, width: l.width, height: name.size * 1.3 });
    words += at(l, x, y, "#14161c");
  });
  const box = place(pack, { x: safe.x + 40, y: safe.y, width: safe.width - 80, height: top - safe.y - 44 }, pack.framed ? "center" : "bottom");
  const bg = `<defs><linearGradient id="bg" y2="1"><stop stop-color="#fff"/><stop offset="1" stop-color="hsl(${hue} 38% 91%)"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#bg)"/>`;
  return { svg: root(width, height, bg + words + shadow(box) + drawPack(pack, box)), packSvg: root(width, height, drawPack(pack, box)), width, height, pack: box, texts, safe };
}

/** The enhanced product photo: the same pack, cropped, centred, on clean white. */
export function composeProduct(pack: Pack): Composed {
  const size = 1200, m = pack.framed ? 60 : 110;
  const box = place(pack, { x: m, y: m, width: size - m * 2, height: size - m * 2 }, "center");
  const bg = `<rect width="100%" height="100%" fill="#fff"/>`;
  return {
    svg: root(size, size, bg + (pack.framed ? "" : shadow(box)) + drawPack(pack, box)),
    packSvg: root(size, size, drawPack(pack, box)), width: size, height: size, pack: box, texts: [], safe: { x: 0, y: 0, width: size, height: size },
  };
}

// ---------------------------------------------------------------------------
export interface CheckItem { key: string; ok: boolean; detail: string }

/** Compares every solid pack pixel in the finished image with the pack drawn alone. */
export function packUnchanged(final: Picture, alone: Picture): CheckItem {
  let n = 0, worst = 0;
  for (let i = 0; i < alone.rgba.length; i += 4) {
    if (alone.rgba[i + 3] !== 255) continue;
    n++;
    for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(final.rgba[i + c] - alone.rgba[i + c]));
  }
  const ok = n > 2000 && worst <= 1;
  return { key: "pack_unchanged", ok, detail: ok ? `All ${n.toLocaleString("en-IN")} pack pixels are the photo's own` : n > 2000 ? `The pack changed (by up to ${worst} of 255)` : "No pack to compare" };
}

const inside = (b: Box, o: Box) => b.x >= o.x - 1 && b.y >= o.y - 1 && b.x + b.width <= o.x + o.width + 1 && b.y + b.height <= o.y + o.height + 1;
const meets = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

export function checkText(c: Composed): CheckItem[] {
  const over = c.texts.some((t) => !inside(t, c.safe)), covers = c.texts.some((t) => meets(t, c.pack)), clash = c.texts.some((a, i) => c.texts.slice(i + 1).some((b) => a.y !== b.y && meets({ ...a, height: a.height * 0.7 }, { ...b, height: b.height * 0.7 })));
  return [
    { key: "text_margins", ok: !over, detail: over ? "Text runs past the safe margins" : "Text is inside the safe margins" },
    { key: "text_clear", ok: !covers && !clash, detail: covers ? "Text covers the pack" : clash ? "Lines of text overlap" : "Text is clear of the pack" },
  ];
}

/** Draws it, checks it, and returns the file only with its checks. */
export function finish(c: Composed): { png: Uint8Array; checks: CheckItem[]; ok: boolean } {
  const full = renderSvg(c.svg), alone = renderSvg(c.packSvg);
  const size = { key: "size", ok: full.picture.width === c.width && full.picture.height === c.height, detail: `${full.picture.width} × ${full.picture.height}` };
  const checks = [packUnchanged(full.picture, alone.picture), ...checkText(c), size];
  return { png: full.png(), checks, ok: checks.every((k) => k.ok) };
}
