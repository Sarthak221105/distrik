// The public copy of a product photo: a JPEG on white, at most 1000 px, which
// Meta, the web page and the PDF all use. The original stays private.

import jpeg from "npm:jpeg-js@0.4.4";
import { decode } from "../creative/raster.ts";

export function toJpeg(photo: Uint8Array, longest = 1000): Uint8Array {
  const p = decode(photo, longest), d = p.rgba;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (a === 255) continue;
    // resvg's pixels are premultiplied, so white only has to fill what is left.
    for (let c = 0; c < 3; c++) d[i + c] = Math.min(255, d[i + c] + 255 - a);
    d[i + 3] = 255;
  }
  return new Uint8Array(jpeg.encode({ data: d as unknown as Uint8Array<ArrayBuffer>, width: p.width, height: p.height }, 84).data);
}
