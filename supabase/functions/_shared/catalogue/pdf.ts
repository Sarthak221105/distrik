// The PDF catalogue: a cover, then products by category, designed here from
// the same public list as everything else. Latin text uses the embedded font,
// so it can be searched and copied; Hindi is drawn as outlines shaped by
// HarfBuzz, because PDF text cannot place matras on its own.

import { concatTransformationMatrix, PDFDocument, type PDFFont, type PDFImage, type PDFPage, popGraphicsState, pushGraphicsState, rgb } from "npm:pdf-lib@1.17.1";
import fontkit from "npm:@pdf-lib/fontkit@1.1.1";
import { printable, type TextEngine, type Weight } from "../creative/text.ts";
import { mrp, type PublicProduct } from "./items.ts";

export interface PdfInput {
  maker: { name: string; city: string | null; whatsapp: string | null };
  products: PublicProduct[];
  /** The page buyers can open, printed on every sheet. */
  link: string;
  /** e.g. "December 2026" */
  month: string;
  photo: (p: PublicProduct) => Promise<Uint8Array | null>;
  fonts: { bold: Uint8Array; semibold: Uint8Array };
  /** Loaded only when a name or description is in Hindi. */
  hindi: () => Promise<TextEngine>;
}

/** More than this makes a file too heavy to open on a phone; the page has the rest. */
export const MAX_IN_PDF = 150;

const W = 595.28, H = 841.89, M = 40;
const INK = rgb(0.11, 0.1, 0.09), MUTED = rgb(0.42, 0.4, 0.37), CREAM = rgb(0.984, 0.965, 0.925), ACCENT = rgb(0.918, 0.345, 0.047), LINE = rgb(0.89, 0.86, 0.8), WHITE = rgb(1, 1, 1);
type Colour = ReturnType<typeof rgb>;

const HINDI = /[\u0900-\u097f]/;

export function groupByCategory(products: PublicProduct[]): { category: string; products: PublicProduct[] }[] {
  const out = new Map<string, PublicProduct[]>();
  for (const p of products) {
    const k = p.category ?? "Products";
    out.set(k, [...(out.get(k) ?? []), p]);
  }
  return [...out].map(([category, list]) => ({ category, products: list }));
}

export async function buildCataloguePdf(o: PdfInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  // deno-lint-ignore no-explicit-any
  doc.registerFontkit(fontkit as any);
  const fonts: Record<Weight, PDFFont> = { bold: await doc.embedFont(o.fonts.bold, { subset: false }), semibold: await doc.embedFont(o.fonts.semibold, { subset: false }) };
  const known = new Set(fonts.bold.getCharacterSet());
  const products = o.products.slice(0, MAX_IN_PDF);
  const everything = [o.maker.name, o.maker.city, ...products.flatMap((p) => [p.name, p.category, p.description, p.unit, p.pack_size])].join(" ");
  const engine = HINDI.test(everything) ? await o.hindi() : null;

  /** Only what the font can draw; anything else would stop the whole catalogue. */
  const clean = (t: string) => [...printable(t.normalize("NFC"))].filter((c) => known.has(c.codePointAt(0)!) || /[\u200c\u200d]/.test(c)).join("");
  const width = (t: string, size: number, w: Weight) => HINDI.test(t) ? engine!.line(t, size, w).width : fonts[w].widthOfTextAtSize(t, size);
  const draw = (page: PDFPage, t: string, x: number, y: number, size: number, w: Weight, color: Colour) => {
    if (!t) return;
    if (!HINDI.test(t)) return page.drawText(t, { x, y, size, font: fonts[w], color });
    const l = engine!.line(t, size, w);
    // drawSvgPath points y down; the outlines point up.
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(1, 0, 0, -1, 0, 2 * y));
    for (const g of l.glyphs) page.drawSvgPath(g.d, { x: x + g.x * l.scale, y: y - g.y * l.scale, scale: l.scale, color });
    page.pushOperators(popGraphicsState());
  };
  const wrap = (text: string, size: number, w: Weight, max: number, lines: number): string[] => {
    const out: string[] = [];
    let cur = "", left = false;
    for (const word of clean(text).split(" ")) {
      const next = cur ? `${cur} ${word}` : word;
      if (!cur || width(next, size, w) <= max) cur = next;
      else if (out.length === lines - 1) {
        left = true;
        break;
      } else {
        out.push(cur);
        cur = word;
      }
    }
    if (cur) out.push(cur);
    return out.map((l, i) => {
      let t = l;
      const more = left && i === out.length - 1;
      while (t.length > 1 && width(more ? `${t}...` : t, size, w) > max) t = t.slice(0, -1);
      return more ? `${t.trimEnd()}...` : t;
    });
  };

  const images = new Map<string, PDFImage>();
  for (const p of products) {
    const bytes = await o.photo(p).catch(() => null);
    if (bytes) images.set(p.id, await doc.embedJpg(bytes));
  }
  const place = (page: PDFPage, p: PublicProduct, x: number, y: number, w: number, h: number) => {
    page.drawRectangle({ x, y, width: w, height: h, color: WHITE });
    const img = images.get(p.id);
    if (!img) return;
    const s = Math.min((w - 12) / img.width, (h - 12) / img.height);
    page.drawImage(img, { x: x + (w - img.width * s) / 2, y: y + (h - img.height * s) / 2, width: img.width * s, height: img.height * s });
  };
  const contact = o.maker.whatsapp ? `WhatsApp ${clean(o.maker.whatsapp)}` : "";

  // Cover
  const cover = doc.addPage([W, H]);
  cover.drawRectangle({ x: 0, y: 0, width: W, height: H, color: CREAM });
  cover.drawRectangle({ x: 0, y: H - 10, width: W, height: 10, color: ACCENT });
  let y = H - 120;
  draw(cover, "PRODUCT CATALOGUE", M, y, 12, "semibold", ACCENT);
  y -= 20;
  const nameSize = clean(o.maker.name).length > 22 ? 34 : 44;
  for (const l of wrap(o.maker.name, nameSize, "bold", W - 2 * M, 3)) draw(cover, l, M, y -= nameSize * 1.15, nameSize, "bold", INK);
  y -= 28;
  draw(cover, clean([o.maker.city, o.month].filter(Boolean).join("  ·  ")), M, y, 13, "semibold", MUTED);
  const faces = products.filter((p) => images.has(p.id)).slice(0, 4);
  const cell = (W - 2 * M - 16) / 2, tall = Math.min(cell, (y - 170 - 16) / Math.ceil(faces.length / 2 || 1));
  faces.forEach((p, i) => place(cover, p, M + (i % 2) * (cell + 16), y - 40 - tall - Math.floor(i / 2) * (tall + 16), faces.length === 1 ? W - 2 * M : cell, tall));
  if (contact) draw(cover, contact, M, 78, 16, "bold", INK);
  draw(cover, clean(o.link.replace(/^https?:\/\//, "")), M, 56, 10, "semibold", MUTED);

  // Products, two across and three down
  const cols = 2, rows = 3, gap = 16, cw = (W - 2 * M - gap) / cols, top = H - 104, ch = (top - 58 - gap * (rows - 1)) / rows;
  let no = 1;
  const sheet = (title: string) => {
    const page = doc.addPage([W, H]);
    page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: CREAM });
    draw(page, wrap(title, 22, "bold", W - 2 * M, 1)[0] ?? "", M, H - 66, 22, "bold", INK);
    page.drawRectangle({ x: M, y: H - 82, width: 48, height: 3, color: ACCENT });
    draw(page, clean([o.maker.name, contact].filter(Boolean).join("  ·  ")), M, 30, 9, "semibold", MUTED);
    const n = String(++no);
    draw(page, n, W - M - width(n, 9, "semibold"), 30, 9, "semibold", MUTED);
    return page;
  };
  for (const g of groupByCategory(products)) {
    let page: PDFPage | null = null;
    g.products.forEach((p, i) => {
      const at = i % (cols * rows);
      if (at === 0) page = sheet(g.category);
      const x = M + (at % cols) * (cw + gap), base = top - Math.floor(at / cols) * (ch + gap) - ch;
      page!.drawRectangle({ x, y: base, width: cw, height: ch, color: WHITE, borderColor: LINE, borderWidth: 0.8 });
      const photo = ch - 92;
      place(page!, p, x + 1, base + ch - photo - 1, cw - 2, photo);
      let ty = base + 88;
      const names = wrap(p.name, 11.5, "bold", cw - 24, 2);
      for (const l of names) draw(page!, l, x + 12, ty -= 14, 11.5, "bold", INK);
      const pack = [p.pack_size, p.unit].filter(Boolean).join(" · ");
      draw(page!, wrap(pack, 9, "semibold", cw - 24, 1)[0] ?? "", x + 12, ty -= 14, 9, "semibold", MUTED);
      draw(page!, `MRP ${mrp(p.mrp_paise)}`, x + 12, base + 14, 13, "bold", ACCENT);
      const per = `per ${p.unit}`, pw = width(clean(per), 8.5, "semibold");
      if (pw < cw - 110) draw(page!, clean(p.in_stock ? per : "Out of stock"), x + cw - 12 - (p.in_stock ? pw : width("Out of stock", 8.5, "semibold")), base + 15, 8.5, "semibold", MUTED);
    });
  }
  const last = doc.getPage(doc.getPageCount() - 1);
  const note = o.products.length > products.length ? `${o.products.length - products.length} more products at ${o.link.replace(/^https?:\/\//, "")}` : "Prices are MRP. Ask us on WhatsApp for trade rates.";
  draw(last, clean(note), M, 44, 9, "semibold", MUTED);

  doc.setTitle(`${o.maker.name} catalogue`);
  doc.setProducer("Distrik");
  doc.setCreator("Distrik");
  return await doc.save();
}
