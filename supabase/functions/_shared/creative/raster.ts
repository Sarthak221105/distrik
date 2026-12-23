// Pixels in, pixels out. Pictures are composed as SVG and drawn by resvg
// (WebAssembly, no network). Text never goes through the SVG text engine: it
// draws Devanagari with overlapping letters, so text.ts shapes it with
// HarfBuzz and hands over outlines.

import { initWasm, Resvg } from "npm:@resvg/resvg-wasm@2.6.2";
import { imageInfo } from "../pack_reader.ts";
import { pngChunk } from "../png.ts";

export interface Picture {
  width: number;
  height: number;
  /** RGBA, one byte each, not premultiplied for opaque pixels. */
  rgba: Uint8Array;
}

let ready: Promise<void> | null = null;
/** Loads the renderer once per isolate. */
export function initRaster(wasm: () => Promise<Uint8Array>): Promise<void> {
  return ready ??= wasm().then((b) => initWasm(b));
}

export function renderSvg(svg: string): { picture: Picture; png: () => Uint8Array } {
  const r = new Resvg(svg, { font: { loadSystemFonts: false } }).render();
  return { picture: { width: r.width, height: r.height, rgba: new Uint8Array(r.pixels) }, png: () => r.asPng() };
}

export function toDataUrl(bytes: Uint8Array): string {
  const type = bytes[0] === 0xff ? "image/jpeg" : "image/png";
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${type};base64,${btoa(s)}`;
}

/** EXIF orientation 1 to 8: phones save a sideways photo and a flag to turn it. */
export function exifOrientation(b: Uint8Array): number {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 4 || v.getUint16(0) !== 0xffd8) return 1;
  for (let i = 2; i + 4 < b.length && b[i] === 0xff && b[i + 1] !== 0xda;) {
    const len = v.getUint16(i + 2);
    if (b[i + 1] === 0xe1 && len > 14 && i + 2 + len <= b.length && v.getUint32(i + 4) === 0x45786966) {
      const t = i + 10, le = v.getUint16(t) === 0x4949, end = i + 2 + len;
      const dir = t + v.getUint32(t + 4, le);
      if (dir + 2 > end) return 1;
      for (let k = 0, n = v.getUint16(dir, le); k < n && dir + 14 + k * 12 <= end; k++) {
        const e = dir + 2 + k * 12;
        if (v.getUint16(e, le) === 0x0112) {
          const o = v.getUint16(e + 8, le);
          return o >= 1 && o <= 8 ? o : 1;
        }
      }
      return 1;
    }
    i += 2 + len;
  }
  return 1;
}

/** Opens a JPG or PNG the right way up, scaled so its longest side is at most `longest`. */
export function decode(bytes: Uint8Array, longest: number): Picture {
  const info = imageInfo(bytes);
  if (!info) throw new Error("Not a JPG or PNG");
  const { width: w, height: h } = info, o = exifOrientation(bytes);
  const [ow, oh] = o >= 5 ? [h, w] : [w, h];
  const m = ["1 0 0 1 0 0", `-1 0 0 1 ${w} 0`, `-1 0 0 -1 ${w} ${h}`, `1 0 0 -1 0 ${h}`, "0 1 1 0 0 0", `0 1 -1 0 ${h} 0`, `0 -1 -1 0 ${h} ${w}`, `0 -1 1 0 0 ${w}`][o - 1];
  const s = Math.min(1, longest / Math.max(ow, oh));
  return renderSvg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(ow * s)}" height="${Math.round(oh * s)}" viewBox="0 0 ${ow} ${oh}" preserveAspectRatio="none">` +
      `<image transform="matrix(${m})" width="${w}" height="${h}" preserveAspectRatio="none" href="${toDataUrl(bytes)}"/></svg>`,
  ).picture;
}

/** Lossless PNG with transparency. */
export async function encodePng(p: Picture): Promise<Uint8Array> {
  const stride = p.width * 4, raw = new Uint8Array((stride + 1) * p.height);
  for (let y = 0; y < p.height; y++) {
    const at = y * (stride + 1), from = y * stride;
    raw[at] = 1; // "sub" filter: each byte minus the one a pixel before
    for (let x = 0; x < stride; x++) raw[at + 1 + x] = p.rgba[from + x] - (x >= 4 ? p.rgba[from + x - 4] : 0);
  }
  const idat = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
  const ihdr = new Uint8Array(13), v = new DataView(ihdr.buffer);
  v.setUint32(0, p.width);
  v.setUint32(4, p.height);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return concat([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", new Uint8Array())]);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/**
 * Says inside the file that its background is AI made, with the standard IPTC
 * tag. Drawing the picture ourselves drops whatever mark the image service
 * put on its background, and hiding that would be dishonest.
 */
export function markAiBackground(png: Uint8Array): Uint8Array {
  const xmp = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" ` +
    `xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia"/>` +
    `</rdf:RDF></x:xmpmeta>`;
  const data = new TextEncoder().encode(`XML:com.adobe.xmp\0\0\0\0\0${xmp}`);
  return concat([png.subarray(0, 33), pngChunk("iTXt", data), png.subarray(33)]); // right after IHDR
}
