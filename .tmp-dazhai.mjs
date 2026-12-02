import { chromium } from "playwright";
const base = "http://localhost:3100/taiyin-guqin";
const browser = await chromium.launch({ args: ["--no-proxy-server"] });
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
await page.goto(base, { waitUntil: "networkidle" });
await page.evaluate(() => document.fonts.ready);
const r = await page.evaluate(() => {
  const FONT = '"WangJiJianZiPuKaiTi", serif';
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;left:-9999px";
  document.body.appendChild(box);
  const tests = [];
  for (const ra of ["丁", "倽"]) {
    for (const s of ["一", "三", "六"]) {
      tests.push(`${ra}${s}`);
      tests.push(`散${ra}${s}`);
      tests.push(`大七${ra}${s}`);
    }
  }
  const out = [];
  for (const t of tests) {
    const el = document.createElement("span");
    el.textContent = t;
    el.style.cssText = `font-family:${FONT};font-size:40px;line-height:1;white-space:nowrap;font-variant-ligatures:common-ligatures;font-feature-settings:"liga" on,"clig" on`;
    box.appendChild(el);
    out.push({ t, w: +el.getBoundingClientRect().width.toFixed(0) });
  }
  box.remove();
  return out;
});
console.log(JSON.stringify(r));
await browser.close();
