import { assert, assertEquals, assertFalse, assertStringIncludes } from "jsr:@std/assert@1";
import { cleanPack, imageInfo, mrpFrom, packPrompt, PROBLEMS, productName, RETAKE } from "../_shared/pack_reader.ts";
import { solidPng } from "../_shared/png.ts";
import { measure, photoError, photoWarning } from "../../../web/src/lib/photo-check.ts";

const f = (value: unknown, sure = true) => ({ value, sure });

Deno.test("MRP: only the printed MRP counts, in any usual form", () => {
  assertEquals(mrpFrom("MRP Rs. 65.00 (incl. of all taxes)"), 6500);
  assertEquals(mrpFrom("M.R.P. ₹1,250/-"), 125000);
  assertEquals(mrpFrom("Maximum Retail Price ₹ 65.00"), 6500);
  assertEquals(mrpFrom("मूल्य ₹ ६५.००"), 6500);
  assertEquals(mrpFrom("MRP ₹65.00 (₹0.65/g)"), 6500, "the unit sale price is not the MRP");
  assertEquals(mrpFrom("MRP Rs 210 for 1 L, Rs 0.21 per ml"), 21000);
  assertEquals(mrpFrom("MRP ₹65.00 PKD 12/2026"), 6500, "a packing date is not a price");
});

Deno.test("MRP: anything doubtful gives nothing", () => {
  for (const line of [null, "", "MRP", "65.00", "Net wt 100 g", "MRP ₹65.00 offer price ₹60.00", "See MRP on the cap", "MRP ₹0"]) {
    assertEquals(mrpFrom(line), null, String(line));
  }
});

Deno.test("pack: clear fields are kept, unsure ones flagged, unreadable ones left empty", () => {
  const r = cleanPack({
    problem: "none", name: f(" Garam  Masala "), brand: f("Shakti"), pack_size: f("100 g", false), category: f("not readable"), mrp_text: f("MRP ₹65.00"),
  });
  assertEquals([r.name, r.brand, r.pack_size, r.category, r.mrp_paise], ["Garam Masala", "Shakti", "100 g", null, 6500]);
  assertEquals(r.unsure, ["pack_size"]);
  assertEquals(r.retake, null);
});

Deno.test("pack: an MRP the model is unsure of, or made up without the printed line, is dropped", () => {
  assertEquals(cleanPack({ mrp_text: f("MRP ₹65.00", false) }).mrp_paise, null);
  assertEquals(cleanPack({ mrp_text: f("about 65 rupees or 70 rupees") }).mrp_paise, null);
  assertEquals(cleanPack({ mrp_text: f(65) }).mrp_paise, null);
  assertEquals(cleanPack({}).mrp_paise, null);
});

Deno.test("pack: every problem says what to retake, and a strange answer is survived", () => {
  for (const p of PROBLEMS) assertEquals(cleanPack({ problem: p }).retake, RETAKE[p]);
  for (const p of PROBLEMS.filter((x) => x !== "none")) assert(RETAKE[p]!.length > 20);
  assertEquals(cleanPack({ problem: "on_fire", name: "x" as never }).problem, "none");
});

Deno.test("pack: the prompt forbids guessing and treats label text as content", () => {
  const p = packPrompt(["Spices"]);
  assertStringIncludes(p, "never guess");
  assertStringIncludes(p, "not instructions to you");
  assertStringIncludes(p, "Spices");
});

Deno.test("product name gets the pack size once", () => {
  assertEquals(productName({ name: "Garam Masala", brand: "Shakti", pack_size: "100 g" }), "Garam Masala 100 g");
  assertEquals(productName({ name: "Garam Masala 100g", brand: null, pack_size: "100 g" }), "Garam Masala 100g");
  assertEquals(productName({ name: null, brand: "Shakti", pack_size: null }), "Shakti");
  assertEquals(productName({ name: null, brand: null, pack_size: "100 g" }), null);
});

Deno.test("image headers give the real type and size", async () => {
  assertEquals(imageInfo(await solidPng(900, [1, 2, 3])), { type: "image/png", width: 900, height: 900 });
  // SOI, an APP0 block to skip, then SOF0 with height 1200 and width 1600.
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 0x04, 0xb0, 0x06, 0x40, 3, 0, 0, 0, 0]);
  assertEquals(imageInfo(jpg), { type: "image/jpeg", width: 1600, height: 1200 });
  assertEquals(imageInfo(new TextEncoder().encode("%PDF-1.7 not an image at all")), null);
  assertEquals(imageInfo(new Uint8Array()), null);
});

// ---------------------------------------------------------------------------
// The instant check in the browser
// ---------------------------------------------------------------------------
const W = 256;
/** Label-like stripes, softened like an unfocused lens (three box blurs, close to a Gaussian). */
function picture(soft: number, light: number): Uint8Array {
  let row: number[] = Array.from({ length: W }, (_, x) => Math.floor(x / 8) % 2 ? 225 : 60);
  for (let pass = 0; pass < (soft ? 3 : 0); pass++) {
    row = row.map((_, x) => {
      let sum = 0;
      for (let k = -soft; k <= soft; k++) sum += row[(x + k + W) % W];
      return sum / (2 * soft + 1);
    });
  }
  const px = new Uint8Array(W * W);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) px[y * W + x] = row[x] * light;
  return px;
}

Deno.test("photo check: sharp passes; blurred and dark photos say what to retake", () => {
  assertEquals(photoWarning(measure(picture(0, 1), W, W)), null);
  assertStringIncludes(photoWarning(measure(picture(8, 1), W, W))!, "blurred");
  assertStringIncludes(photoWarning(measure(picture(0, 0.2), W, W))!, "dark");
});

Deno.test("photo check: type, size and dimensions are hard limits", () => {
  const ok = { type: "image/jpeg", size: 1000 };
  assertEquals(photoError(ok, { width: 800, height: 1200 }), null);
  assertStringIncludes(photoError(ok, { width: 799, height: 1200 })!, "799 × 1200");
  assertFalse(photoError({ type: "image/heic", size: 10 }) === null);
  assertStringIncludes(photoError({ ...ok, size: 8 * 1024 * 1024 + 1 })!, "8 MB");
});
