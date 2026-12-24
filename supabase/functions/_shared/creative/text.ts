// Exact text: HarfBuzz shapes it (Hindi conjuncts, matras, the rupee sign) and
// returns outlines plus true widths, so lines are fitted by measuring.

import createHb from "npm:harfbuzzjs@0.4.7/hb.js";
import hbjs from "npm:harfbuzzjs@0.4.7/hbjs.js";

export type Weight = "bold" | "semibold";

export interface Line {
  /** SVG path data group, drawn from (0, 0) at the baseline. */
  svg: string;
  width: number;
  /** The same outlines one by one, in font units with y pointing up; multiply by scale. */
  glyphs: { d: string; x: number; y: number }[];
  scale: number;
}

export interface TextEngine {
  line(text: string, size: number, weight: Weight): Line;
  /** The largest size at which the text fits, wrapped on spaces. */
  fit(text: string, box: { width: number; height: number; lines: number }, sizes: { max: number; min: number }, weight: Weight): {
    size: number;
    leading: number;
    lines: Line[];
  } | null;
}

const DEVANAGARI = /[\u0900-\u097f\u200c\u200d]/;
/** Splits into Hindi and other runs; spaces and punctuation stay with the run they follow. */
export function scriptRuns(text: string): string[] {
  const out: string[] = [];
  let hindi: boolean | null = null;
  for (const ch of text) {
    const kind = DEVANAGARI.test(ch) ? true : /[\p{L}\p{N}\p{Sc}]/u.test(ch) ? false : null;
    if (out.length && (kind === null || hindi === null || kind === hindi)) out[out.length - 1] += ch;
    else out.push(ch);
    if (kind !== null) hindi = kind;
  }
  return out;
}

/** Leaves out what a printed line can't carry: emoji and their joiners. */
export function printable(text: string): string {
  return text.replace(/[\p{Extended_Pictographic}\u{1f1e6}-\u{1f1ff}\u{1f3fb}-\u{1f3ff}\ufe0f\u20e3]/gu, "").replace(/\s+/g, " ").trim();
}

// deno-lint-ignore no-explicit-any
type Any = any;

export async function createTextEngine(assets: { hb: Uint8Array; bold: Uint8Array; semibold: Uint8Array }): Promise<TextEngine> {
  const hb: Any = (hbjs as Any)(await (createHb as Any)({ wasmBinary: assets.hb }));
  const load = (bytes: Uint8Array) => {
    const face = hb.createFace(hb.createBlob(bytes), 0);
    return { font: hb.createFont(face), upem: face.upem as number, glyphs: new Map<number, string>() };
  };
  const fonts = { bold: load(assets.bold), semibold: load(assets.semibold) };

  const line = (text: string, size: number, weight: Weight): Line => {
    const f = fonts[weight], scale = size / f.upem;
    let x = 0, svg = "";
    const glyphs: Line["glyphs"] = [];
    for (const run of scriptRuns(text.normalize("NFC").replace(/\s+/g, " ").trim())) {
      const buf = hb.createBuffer();
      buf.addText(run);
      buf.guessSegmentProperties();
      hb.shape(f.font, buf);
      for (const g of buf.json() as { g: number; ax: number; dx: number; dy: number }[]) {
        // A glyph the font lacks would print as an empty box in an ad.
        if (g.g === 0) throw new Error(`The font cannot draw "${run}"`);
        let d = f.glyphs.get(g.g);
        if (d === undefined) f.glyphs.set(g.g, d = f.font.glyphToPath(g.g) as string);
        if (d) {
          svg += `<path transform="translate(${x + g.dx} ${g.dy})" d="${d}"/>`;
          glyphs.push({ d, x: x + g.dx, y: g.dy });
        }
        x += g.ax;
      }
      buf.destroy();
    }
    return { svg: `<g transform="scale(${scale} ${-scale})">${svg}</g>`, width: x * scale, glyphs, scale };
  };

  const wrap = (text: string, size: number, width: number, weight: Weight): string[] | null => {
    const words = text.trim().split(/\s+/), out: string[] = [];
    let cur = "";
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (line(next, size, weight).width <= width) cur = next;
      else {
        if (!cur || line(w, size, weight).width > width) return null;
        out.push(cur);
        cur = w;
      }
    }
    return [...out, cur];
  };

  return {
    line,
    fit(text, box, sizes, weight) {
      let best: { size: number; leading: number; words: string[] } | null = null;
      for (let size = sizes.max; size >= sizes.min; size -= 4) {
        const words = wrap(text, size, box.width, weight), leading = Math.round(size * 1.28);
        if (!words || words.length > box.lines || words.length * leading > box.height) continue;
        best ??= { size, leading, words };
        // One line fewer is worth being a little smaller: no word left alone.
        if (size >= best.size * 0.78 && words.length < best.words.length) best = { size, leading, words };
      }
      if (!best) return null;
      const { size, leading, words } = best;
      return { size, leading, lines: words.map((l) => line(l, size, weight)) };
    },
  };
}
