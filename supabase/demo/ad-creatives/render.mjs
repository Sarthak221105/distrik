// Renders each <section class="ad"> in designs.html to <id>.png (1080x1080).
// Run from the repo root: node supabase/demo/ad-creatives/render.mjs
import { chromium } from "../../../web/node_modules/playwright/index.mjs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const dir = path.dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 1200 }, deviceScaleFactor: 1 });
await page.goto(pathToFileURL(path.join(dir, "designs.html")).href);
await page.evaluate(() => document.fonts.ready);
const ids = await page.$$eval("section.ad", (els) => els.map((e) => e.id));
for (const id of ids) {
  await page.locator(`#${id}`).screenshot({ path: path.join(dir, `${id}.png`) });
  console.log(`rendered ${id}.png`);
}
await browser.close();
