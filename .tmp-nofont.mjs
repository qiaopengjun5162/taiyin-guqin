import { chromium } from "playwright";
import { collectBreakage } from "./scripts/verify-layout-geometry.mjs";

const base = "http://localhost:4174/taiyin-guqin";
const browser = await chromium.launch({ args: ["--no-proxy-server"] });

async function run(blockFont, label) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  if (blockFont) {
    await page.route("**/*.ttf", (r) => r.abort());
    await page.route("**/*.woff2", (r) => r.abort());
  }
  await page.goto(base + "/", { waitUntil: "networkidle", timeout: 45000 });
  await page.waitForTimeout(900);
  const b = await page.evaluate(collectBreakage);
  const counts = {
    overflow: b.overflow.length,
    clipped: b.clipped.length,
    covered: b.covered.length,
    textOverflow: b.textOverflow.length,
  };
  console.log(label, JSON.stringify(counts));
  for (const k of Object.keys(b)) if (b[k].length) console.log(" ", k, JSON.stringify(b[k].slice(0, 3)));
  await ctx.close();
}

await run(false, "正常字体");
await run(true, "字体加载失败");
await browser.close();
