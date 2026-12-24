// The creative factory: one photo in, honest ads out. The central promise is
// that the pack's pixels are the photo's own.

import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import { cutOut, plainBackgroundMask } from "../_shared/creative/cutout.ts";
import { liftPack, makeCard, makeStill, packFrom } from "../_shared/creative/factory.ts";
import { checkText, composeStill, finish, type Format, packUnchanged, SIZES } from "../_shared/creative/layout.ts";
import { BriaImages } from "../_shared/creative/bria.ts";
import { festiveSeason, planCreatives } from "../_shared/creative/plan.ts";
import { briefFor, type ImageProvider, ImageProviderError, metered, SandboxImages, type SceneKey } from "../_shared/creative/provider.ts";
import { decode, exifOrientation, initRaster, renderSvg } from "../_shared/creative/raster.ts";
import { createTextEngine, scriptRuns } from "../_shared/creative/text.ts";

const asset = (n: string) => Deno.readFile(new URL(`../creative-worker/assets/${n}`, import.meta.url));
await initRaster(() => asset("resvg.wasm"));
const t = await createTextEngine({ hb: await asset("hb.wasm"), bold: await asset("Poppins-Bold.ttf"), semibold: await asset("Poppins-SemiBold.ttf") });

/** A pack with a busy label, photographed on a pale table with a soft shadow. */
const photo = (bg = "#f1efeb") =>
  renderSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000"><defs><filter id="b"><feGaussianBlur stdDeviation="14"/></filter></defs><rect width="1000" height="1000" fill="${bg}"/>
    <ellipse cx="500" cy="850" rx="240" ry="26" fill="#000" opacity=".25" filter="url(#b)"/>
    <rect x="300" y="150" width="400" height="700" rx="26" fill="#c81e1e"/><rect x="340" y="260" width="320" height="260" fill="#ffd21f"/>
    ${Array.from({ length: 40 }, (_, i) => `<rect x="${345 + (i % 8) * 39}" y="${270 + Math.floor(i / 8) * 48}" width="${12 + (i * 7) % 20}" height="30" fill="hsl(${i * 37} 70% 40%)"/>`).join("")}
    <circle cx="500" cy="660" r="80" fill="#fff"/></svg>`).png();
const PHOTO = photo();
const WORDS = { headline: "थोक भाव पर शुद्ध सरसों तेल", offer: "₹50,000 से ऊपर मुफ़्त डिलीवरी", product: "Shakti Mustard Oil 1 L", brand: "Shakti Foods", language: "hi" };
const lifted = await liftPack(PHOTO, null, false);
const pack = await packFrom(lifted.cutout!, false);
const base = { t, pack, words: WORDS, paid: true, seed: 1 };

Deno.test("a plain photo gives a cut-out whose colours are the photo's own, and a clean product image", () => {
  assertEquals(lifted.method, "cutout");
  const src = decode(PHOTO, 1200), cut = cutOut(src, plainBackgroundMask(src)!)!;
  // The shadow and table are gone: the cut-out is the pack's own size.
  assert(Math.abs(cut.width - 400) < 6 && Math.abs(cut.height - 700) < 6, `${cut.width}x${cut.height}`);
  const x0 = 300, y0 = 150;
  let same = 0;
  for (let y = 20; y < cut.height - 20; y++) {
    for (let x = 20; x < cut.width - 20; x++) {
      const a = (y * cut.width + x) * 4, b = ((y + y0) * src.width + x + x0) * 4;
      for (let c = 0; c < 3; c++) assertEquals(cut.rgba[a + c], src.rgba[b + c]);
      same++;
    }
  }
  assert(same > 200_000);
  const p = decode(lifted.product, 1200);
  assertEquals([p.width, p.height, ...p.rgba.slice(0, 3)], [1200, 1200, 255, 255, 255]);
});

Deno.test("a busy background or a pack the colour of the table is framed whole, not cut badly", async () => {
  const busy = renderSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900">${Array.from({ length: 81 }, (_, i) => `<rect x="${(i % 9) * 100}" y="${Math.floor(i / 9) * 100}" width="100" height="100" fill="hsl(${i * 47} 60% ${30 + (i % 5) * 10}%)"/>`).join("")}</svg>`).png();
  const r = await liftPack(busy, null, false);
  assertEquals([r.method, r.cutout], ["framed", null]);
  assertEquals((await liftPack(photo("#c81e1e"), null, false)).method, "framed");
});

for (const [scene, format] of [["studio", "1:1"], ["colour", "4:5"], ["kirana", "1:1"], ["kitchen", "9:16"]] as [string, Format][]) {
  Deno.test(`a ${scene} ${format} image keeps every pack pixel and passes its checks`, async () => {
    const m = await makeStill({ ...base, scene, format, provider: new SandboxImages() });
    assert(m.checks.every((c) => c.ok), JSON.stringify(m.checks));
    const out = decode(m.png, 4000), ai = scene === "kirana" || scene === "kitchen";
    assertEquals([out.width, out.height], [SIZES[format].width, SIZES[format].height]);
    assertEquals([m.scene, m.aiBackground], [scene, ai]);
    // An AI background says so inside the file.
    assertEquals(new TextDecoder("latin1").decode(m.png.subarray(0, 900)).includes("compositeWithTrainedAlgorithmicMedia"), ai);
  });
}

Deno.test("the pack check notices a change anyone could miss", () => {
  const c = composeStill(t, "1:1", { scene: "plain", hue: 0, sat: 60 }, pack, WORDS)!;
  const good = renderSvg(c.svg).picture, alone = renderSvg(c.packSvg).picture;
  assert(packUnchanged(good, alone).ok);
  const bad = { ...good, rgba: good.rgba.slice() };
  const at = (Math.round(c.pack.y + c.pack.height / 2) * c.width + Math.round(c.pack.x + c.pack.width / 2)) * 4;
  bad.rgba[at] ^= 24;
  assertEquals(packUnchanged(bad, alone).ok, false);
  // A tint over everything, and a label drawn on the pack.
  const tinted = renderSvg(c.svg.replace("</svg>", '<rect width="100%" height="100%" fill="#f80" opacity=".05"/></svg>')).picture;
  assertEquals(packUnchanged(tinted, alone).ok, false);
  assertEquals(checkText({ ...c, texts: [{ x: c.pack.x, y: c.pack.y + 50, width: 200, height: 50 }] })[1].ok, false);
  assertEquals(checkText({ ...c, texts: [{ x: 4, y: 80, width: 200, height: 50 }] })[0].ok, false);
  assertEquals(finish(c).ok, true);
});

class Fake implements ImageProvider {
  readonly name = "fake";
  readonly cost = { mask: 100, scene: 250 };
  scenes = 0;
  constructor(readonly tamper: Uint8Array | null = null) {}
  mask() {
    return Promise.resolve(this.tamper);
  }
  scene(r: { scene: SceneKey; format: Format; seed: number }) {
    this.scenes++;
    return new SandboxImages().scene(r);
  }
}

Deno.test("a service that repaints the pack changes nothing: only its mask is used", async () => {
  // Right outline, wrong label.
  const repainted = renderSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000"><rect x="300" y="150" width="400" height="700" rx="26" fill="#0a0"/></svg>`).png();
  const r = await liftPack(PHOTO, new Fake(repainted), true);
  assertEquals([r.method, r.provider, r.cost], ["cutout", "fake", 100]);
  const cut = decode(r.cutout!, 1200), i = (60 * cut.width + 200) * 4;
  assertEquals([...cut.rgba.slice(i, i + 3)], [0xc8, 0x1e, 0x1e]);
  // A mask of another shape can't be lined up, so our own cut-out is used.
  const cropped = renderSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="700"><rect width="400" height="700" fill="#0a0"/></svg>`).png();
  assertEquals((await liftPack(PHOTO, new Fake(cropped), true)).provider, "none");
});

Deno.test("words in a background: dropped, tried once more, then a plain layout", async () => {
  const p = new Fake();
  const bad = await makeStill({ ...base, scene: "kirana", format: "1:1", provider: p, inspect: () => Promise.resolve({ clean: false, found: "a shop sign" }) });
  assertEquals([p.scenes, bad.scene, bad.aiBackground, bad.cost], [2, "studio", false, 500]);
  assert(bad.checks.some((c) => c.key === "plain_instead" && c.detail.includes("a shop sign")));
  let n = 0;
  const second = await makeStill({ ...base, scene: "kirana", format: "1:1", provider: new Fake(), inspect: () => Promise.resolve({ clean: ++n > 1, found: "letters" }) });
  assertEquals([second.scene, second.aiBackground], ["kirana", true]);
  // Nobody could look: made, and the reviewer is told.
  const unseen = await makeStill({ ...base, scene: "kirana", format: "1:1", provider: new Fake() });
  assert(unseen.checks.some((c) => c.key === "scene_clean" && c.detail.includes("not checked")));
});

Deno.test("over the daily cap, or with no service, nothing is paid for", async () => {
  const p = new Fake();
  const capped = await makeStill({ ...base, scene: "bulk", format: "4:5", provider: p, paid: false });
  assertEquals([p.scenes, capped.cost, capped.scene], [0, 0, "studio"]);
  assertEquals((await liftPack(PHOTO, p, false)).cost, 0);
  assertEquals((await makeStill({ ...base, scene: "bulk", format: "4:5", provider: null })).scene, "studio");
});

Deno.test("text: Hindi is shaped, mixed scripts are split, and unprintable text is refused", () => {
  assertEquals(scriptRuns("थोक भाव Shakti ₹50 से"), ["थोक भाव ", "Shakti ₹50 ", "से"]);
  // "क्ष" is one conjunct, narrower than its letters drawn apart.
  assert(t.line("क्ष", 100, "bold").width < t.line("क", 100, "bold").width + t.line("ष", 100, "bold").width);
  let refused = false;
  try {
    t.line("தமிழ்", 40, "bold");
  } catch {
    refused = true;
  }
  assert(refused, "a script the font lacks must not print boxes");
  assertEquals(t.fit("x".repeat(80), { width: 400, height: 200, lines: 2 }, { max: 60, min: 40 }, "bold"), null);
});

Deno.test("a headline that can't fit is refused, not cut off", async () => {
  await assertRejects(() => makeStill({ ...base, words: { ...WORDS, headline: "Verylongword ".repeat(30) }, scene: "studio", format: "1:1", provider: null }), Error, "too long");
});

Deno.test("a carousel card shows the pack and its name", () => {
  const m = makeCard(t, pack, "Shakti Mustard Oil 1 L");
  assert(m.checks.every((c) => c.ok));
});

Deno.test("the plan: four to six images, one tall, carousel only with three products", () => {
  const products = ["a", "b", "c", "d", "e", "f"].map((id) => ({ id, name: id }));
  for (const scenes of [true, false]) {
    for (const goal of ["new_retailers", "distributors", "festive", "launch", "horeca_bulk", "first_order", "reorder", null] as const) {
      const plan = planCreatives({ goal, today: "2026-12-24", scenes, products });
      const stills = plan.filter((x) => x.kind === "still");
      assert(plan.length >= 4 && plan.length <= 6 && stills.length >= 4, `${goal}`);
      assert(stills.some((x) => x.format === "9:16"));
      assert(!plan.some((x) => x.scene === "festive"), "no diyas in December");
      assertEquals(new Set(stills.map((x) => `${x.scene}${x.format}`)).size, stills.length);
    }
  }
  const plan = planCreatives({ goal: "launch", today: "2026-12-24", scenes: false, products });
  assertEquals(plan.at(-1)!.cards!.length, 5);
  assert(!planCreatives({ goal: "launch", today: "2026-12-24", scenes: false, products: products.slice(0, 2) }).some((x) => x.kind === "carousel"));
  assert(planCreatives({ goal: "reorder", today: "2026-10-20", scenes: true, products }).some((x) => x.scene === "festive"));
  assertEquals([festiveSeason("2026-10-20"), festiveSeason("2026-05-01")], [true, false]);
  const like = planCreatives({ goal: null, today: "2026-12-24", scenes: true, products, like: { scene: "bulk", format: "1:1", seed: 4 } });
  assertEquals(like.map((x) => [x.scene, x.seed]), [["bulk", 5], ["bulk", 6], ["bulk", 7]]);
});

Deno.test("a scene brief asks for an empty stage", () => {
  for (const s of ["kirana", "bulk", "festive", "kitchen"] as const) {
    const b = briefFor(s);
    assert(/no products/i.test(b) && /no text/i.test(b) && /no logos/i.test(b) && /no people/i.test(b));
  }
});

Deno.test("sideways phone photos are read upright", () => {
  const b = new Uint8Array(60), v = new DataView(b.buffer);
  v.setUint16(0, 0xffd8);
  v.setUint16(2, 0xffe1);
  v.setUint16(4, 40);
  v.setUint32(6, 0x45786966);
  v.setUint16(12, 0x4d4d);
  v.setUint32(16, 8);
  v.setUint16(20, 1);
  v.setUint16(22, 0x0112);
  v.setUint16(30, 6);
  assertEquals(exifOrientation(b), 6);
  assertEquals(exifOrientation(PHOTO), 1);
});

// ---------------------------------------------------------------------------
// Bria, answered with the shapes in its docs (read 2026-12-24)
// ---------------------------------------------------------------------------
interface Sent { method: string; url: string; headers: Headers; body: Record<string, unknown> | null }
/** Plays back replies in order; a function decides per call. */
function bria(reply: (s: Sent, n: number) => Response | Promise<Response>, waitMs = 6000) {
  const sent: Sent[] = [];
  const fetchFn = ((url: string, init: RequestInit = {}) => {
    const s = { method: init.method ?? "GET", url, headers: new Headers(init.headers), body: init.body ? JSON.parse(String(init.body)) : null };
    sent.push(s);
    return Promise.resolve(reply(s, sent.length));
  }) as unknown as typeof fetch;
  let clock = 0;
  const sleep = (ms: number) => Promise.resolve(void (clock += ms));
  return { sent, pass: (ms: number) => clock += ms, clock: () => clock, api: new BriaImages("bria-secret-token", { fetchFn, sleep, waitMs, now: () => clock }) };
}
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const FILE = "https://cdn.example.com/out.png";
const working = (file: Uint8Array) => bria((s, n) =>
  s.url === FILE ? new Response(file.slice().buffer as ArrayBuffer)
    : s.method === "POST" ? reply({ request_id: "r1", status_url: "https://x" }, 202)
    : reply(n < 3 ? { status: "IN_PROGRESS" } : { status: "COMPLETED", result: { image_url: FILE } })
);

Deno.test("bria: the requests match its docs, the job is polled, and the key goes to Bria only", async () => {
  const scene = await new SandboxImages().scene({ scene: "kirana", format: "4:5", seed: 7 });
  const b = working(scene);
  const m = await makeStill({ ...base, scene: "kirana", format: "4:5", seed: 7, provider: b.api });
  assertEquals([m.scene, m.aiBackground, m.provider, m.cost], ["kirana", true, "bria", 320]);
  assertEquals(m.background, scene, "the original file is kept");
  const [post, poll] = b.sent;
  assertEquals(post.url, "https://engine.prod.bria-api.com/v2/image/generate");
  assertEquals(post.headers.get("api_token"), "bria-secret-token");
  assertEquals(post.body, { prompt: briefFor("kirana"), aspect_ratio: "4:5", resolution: "1MP", seed: 7, output_type: "png", sync: false, visual_output_content_moderation: true });
  assertEquals(poll.url, "https://engine.prod.bria-api.com/v2/status/r1");
  const file = b.sent.find((s) => s.url === FILE)!;
  assertEquals(file.headers.get("api_token"), null);
  assertEquals(b.sent.filter((s) => s.method === "POST").length, 1);
});

Deno.test("bria: a cut-out sends the bare photo and is used only as a mask", async () => {
  const b = working(renderSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000"><rect x="300" y="150" width="400" height="700" rx="26" fill="#0a0"/></svg>`).png());
  const r = await liftPack(PHOTO, b.api, true);
  assertEquals([r.method, r.provider, r.cost], ["cutout", "bria", 180]);
  assertEquals(b.sent[0].url, "https://engine.prod.bria-api.com/v2/image/edit/remove_background");
  assertEquals(Object.keys(b.sent[0].body!).sort(), ["image", "sync"]);
  assert(String(b.sent[0].body!.image).startsWith("iVBOR"), "no data: prefix");
  const cut = decode(r.cutout!, 1200), i = (60 * cut.width + 200) * 4;
  assertEquals([...cut.rgba.slice(i, i + 3)], [0xc8, 0x1e, 0x1e]);
  // No transparency in the answer: nothing to line up, so our own cut-out is used.
  assertEquals((await liftPack(PHOTO, working(PHOTO).api, true)).provider, "none");
});

Deno.test("bria: a refusal gives a plain layout; an outage is tried later, and only the last try gives up", async () => {
  const still = (api: ImageProvider, last = false) => makeStill({ ...base, scene: "bulk", format: "1:1", provider: api, last });
  for (const [status, said] of [[401, "refused the key"], [403, "plan does not include"], [422, "Bria answered 422"]] as [number, string][]) {
    const b = bria(() => reply({ request_id: "r", error: { code: status, message: "No bria-secret-token here", details: "" } }, status));
    const m = await still(b.api);
    assertEquals([m.scene, m.cost, b.sent.length], ["studio", 0, 1]);
    const why = m.checks.find((c) => c.key === "plain_instead")!.detail;
    assert(why.includes(said) && !why.includes("bria-secret-token"), why);
  }
  for (const status of [429, 500, 503]) {
    const api = bria(() => reply({}, status)).api;
    assert((await assertRejects(() => still(api), ImageProviderError)).retryable);
    assertEquals((await still(api, true)).scene, "studio");
  }
  assertEquals((await liftPack(PHOTO, bria(() => reply({}, 401)).api, true)).provider, "none");
});

Deno.test("bria: one hiccup while waiting is ridden out, and a job is never started twice", async () => {
  const bg = await new SandboxImages().scene({ scene: "bulk", format: "1:1", seed: 1 });
  const b = bria((s, n) => {
    if (s.url === FILE) return new Response(bg.slice().buffer as ArrayBuffer);
    if (s.method === "POST") return reply({ request_id: "r1" }, 202);
    if (n === 2) return Promise.reject(new TypeError("reset"));
    return n === 3 ? reply({}, 503) : reply({ status: "COMPLETED", result: { image_url: FILE } });
  });
  assertEquals((await makeStill({ ...base, scene: "bulk", format: "1:1", provider: b.api })).scene, "bulk");
  assertEquals(b.sent.filter((s) => s.method === "POST").length, 1);
});

Deno.test("bria: what was paid for is counted even when it fails", async () => {
  const slow = metered(bria((s) => s.method === "POST" ? reply({ request_id: "r1" }, 202) : reply({ status: "IN_PROGRESS" })).api);
  const req = { scene: "bulk" as SceneKey, brief: "x", format: "1:1" as Format, seed: 1 };
  assertEquals((await assertRejects(() => slow.scene(req), ImageProviderError)).code, "bria_timeout");
  assertEquals(slow.spent, 320);
  const refused = metered(bria(() => reply({}, 401)).api);
  await assertRejects(() => refused.scene(req), ImageProviderError);
  assertEquals(refused.spent, 0);
  // Slow answers use up the same time as waiting does.
  const crawl = bria((s) => {
    crawl.pass(5000);
    return s.method === "POST" ? reply({ request_id: "r1" }, 202) : reply({ status: "IN_PROGRESS" });
  }, 40_000);
  await assertRejects(() => crawl.api.scene(req), ImageProviderError);
  assert(crawl.clock() <= 45_000, `gave up after ${crawl.clock()} ms`);
  // Starting a job that never answers may still be billed; an unreachable host is not.
  for (const [name, cost] of [["TimeoutError", 320], ["TypeError", 0]] as const) {
    const gone = metered(bria(() => Promise.reject(Object.assign(new Error("x"), { name }))).api);
    await assertRejects(() => gone.scene(req), ImageProviderError);
    assertEquals(gone.spent, cost);
  }
  // A link that is not a normal web address is never opened.
  for (const bad of ["http://cdn.example.com/x.png", "https://127.0.0.1/x", "https://localhost/x", "file:///etc/passwd", "nonsense"]) {
    const b = bria((s) => s.method === "POST" ? reply({ result: { image_url: bad } }) : reply({}));
    assertEquals((await assertRejects(() => b.api.scene(req), ImageProviderError)).code, "bria_bad_reply");
    assertEquals(b.sent.length, 1);
  }
});

Deno.test("bria: a file that is not a whole picture is never used", async () => {
  const good = await new SandboxImages().scene({ scene: "kirana", format: "4:5", seed: 1 });
  const page = new TextEncoder().encode("<html>expired link</html>");
  for (const bad of [page, good.slice(0, 200), new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])]) {
    const b = working(bad);
    const m = await makeStill({ ...base, scene: "kirana", format: "4:5", provider: b.api });
    assertEquals([m.scene, m.aiBackground, m.cost, b.sent.filter((s) => s.method === "POST").length], ["studio", false, 320, 1]);
    const r = await liftPack(PHOTO, working(bad).api, true);
    assertEquals([r.method, r.provider, r.cost], ["cutout", "none", 180]);
  }
  // A mask that keeps only a piece of the pack is not trusted over our own.
  const piece = renderSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000"><rect x="300" y="150" width="400" height="300" fill="#0a0"/></svg>`).png();
  assertEquals((await liftPack(PHOTO, working(piece).api, true)).provider, "none");
});
