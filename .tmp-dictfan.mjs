import { chromium } from "playwright";
const base = "http://localhost:3100/taiyin-guqin";
const browser = await chromium.launch({ args: ["--no-proxy-server"] });
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: 2 });
await page.goto(base + "/zidian", { waitUntil: "networkidle" });
await page.evaluate(() => document.fonts.ready);
await page.getByRole("button", { name: "泛音", exact: true }).click();
await page.waitForTimeout(900);
await page.evaluate(() => document.fonts.ready);
const info = await page.evaluate(() => {
  const cards = [...document.querySelectorAll("li,article,div")].filter((el) =>
    el.textContent?.includes("泛音") && el.querySelector("svg,div") && el.textContent.length < 200,
  );
  return { blocks: document.querySelectorAll("[data-jianzi-block]").length, svg: document.querySelectorAll("svg").length };
});
console.log(JSON.stringify(info));
await page.screenshot({ path: "/tmp/dict-fan.png", clip: { x: 120, y: 500, width: 1160, height: 460 } });
await browser.close();
