#!/usr/bin/env node
/**
 * 移动端触控走查闸门（absorption-audit 总表 #5）。
 *
 * 背景：2026-12-28 代码级系统走查（390×844 + 360×740、12 路由）量到
 * `pointer: coarse` 的 44px 规则只覆盖 button/select，漏了顶栏/页脚链接
 * 与 summary（36/20px）、文本输入（34–41px）、range 滑杆（6px）、独立
 * 返回链接（21px），且全部文本输入字号 13–15px（iOS 聚焦 <16px 会自动
 * 放大整页）。verify-ime-mobile 只量 #keyboard-area，量不到这些。
 *
 * 本闸门在 390×844 真移动视口（isMobile/hasTouch/coarse）逐路由量：
 *   1. viewport meta 含 viewport-fit=cover（safe-area 的前提）
 *   2. 无横向溢出（scrollWidth ≤ clientWidth，含展开全部内容区 details 后）
 *   3. 可见交互目标最短边 ≥ 44px。豁免只有两类且写死理由：
 *      - 正文行内链接（<p> 里的 <a>，WCAG 目标尺寸 inline 例外，撑高打乱行距）
 *      - checkbox/radio 本体（靠 ::after inset:-16px 扩命中区，有效尺寸 +32px）
 *   4. 文本输入/select/textarea 计算字号 ≥ 16px（防 iOS 聚焦缩放）
 *   5. 每路由量到的目标数 > 0、全站 ≥ 100（防空测假绿）
 *
 * ⚠ 这是代码/模拟视口级验证，不是真机：真机手感、刘海实际遮挡、
 * 软键盘弹出时的版面仍未验（见 docs/absorption-audit.md #5）。
 *
 * 用法：
 *   node scripts/verify-mobile-touch.mjs --self-test  # 判定变异自证
 *   node scripts/verify-mobile-touch.mjs              # 读 apps/web/dist
 *   node scripts/verify-mobile-touch.mjs --url http://127.0.0.1:4173/taiyin-guqin
 *
 * 退出码 1 = 任一判据不达标或测量失败。
 */
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const VIEWPORT = { width: 390, height: 844 };
export const MIN_TOUCH = 44;
export const MIN_INPUT_FONT = 16;
export const BASE_PATH = "/taiyin-guqin";
export const ROUTES = [
  "", "jianzipu", "practice-audio", "practice-log", "qin-board", "recognize",
  "recorder", "settings", "translate", "tuner", "yuelun", "zidian",
];

/** 纯判定：输入逐路由读数，输出逐项检查。自测直接喂变异读数。 */
export function judgeMobileTouch(pages) {
  const checks = [];
  const add = (id, label, ok, detail = "") => checks.push({ id, label, ok, detail });
  const total = pages.reduce((n, p) => n + (p.targets || 0), 0);
  add("pages-present", `量到全部 ${ROUTES.length} 条路由`, pages.length === ROUTES.length, `${pages.length} 条`);
  add("targets-present", "全站量到足够多交互目标（≥100，防空测）", total >= 100, `${total} 个`);
  add("viewport-cover", "每路由 viewport-fit=cover",
    pages.length > 0 && pages.every((p) => p.viewportFitCover),
    pages.filter((p) => !p.viewportFitCover).map((p) => p.route || "/").join(","));
  add("no-overflow", "每路由无横向溢出（展开 details 后）",
    pages.length > 0 && pages.every((p) => p.overflow <= 0),
    pages.filter((p) => p.overflow > 0).map((p) => `${p.route || "/"}:+${p.overflow}px`).join(","));
  const small = pages.flatMap((p) => (p.small || []).map((s) => `${p.route || "/"} ${s}`));
  add("targets-44", `可见交互目标最短边 ≥ ${MIN_TOUCH}px`,
    total > 0 && small.length === 0, small.slice(0, 8).join("；"));
  const fonts = pages.flatMap((p) => (p.smallFonts || []).map((s) => `${p.route || "/"} ${s}`));
  add("input-font-16", `文本输入/select/textarea 字号 ≥ ${MIN_INPUT_FONT}px（防 iOS 聚焦缩放）`,
    fonts.length === 0, fonts.slice(0, 8).join("；"));
  return { checks, failed: checks.filter((c) => !c.ok) };
}

function selfTest() {
  const clean = ROUTES.map((route) => ({
    route, targets: 20, viewportFitCover: true, overflow: 0, small: [], smallFonts: [],
  }));
  const cases = [
    ["干净读数通过", clean, null],
    ["缺路由判红", clean.slice(1), "pages-present"],
    ["空测判红", clean.map((p) => ({ ...p, targets: 0 })), "targets-present"],
    ["无 viewport-fit 判红", clean.map((p, i) => (i ? p : { ...p, viewportFitCover: false })), "viewport-cover"],
    ["横向溢出判红", clean.map((p, i) => (i ? p : { ...p, overflow: 12 })), "no-overflow"],
    ["目标 36px 判红", clean.map((p, i) => (i ? p : { ...p, small: ["summary 56x36「打谱」"] })), "targets-44"],
    ["输入字号 14px 判红", clean.map((p, i) => (i ? p : { ...p, smallFonts: ["select 14px"] })), "input-font-16"],
  ];
  let bad = 0;
  for (const [name, pages, expectFail] of cases) {
    const { failed } = judgeMobileTouch(pages);
    const ok = expectFail === null ? failed.length === 0 : failed.some((c) => c.id === expectFail);
    console.log(`${ok ? "✓" : "✗"} ${name}`);
    if (!ok) bad++;
  }
  if (bad) { console.error(`自测 ${bad} 项失败`); process.exit(1); }
  console.log(`自测 ${cases.length} 项全过`);
}

/** 页面内测量（序列化进浏览器，不引用外部变量）。 */
function measurePage({ minTouch, minFont }) {
  // 展开内容区折叠（顶栏菜单除外：它绝对定位，展开态由几何闸门覆盖）
  for (const d of document.querySelectorAll("details")) {
    if (!d.closest("header")) d.open = true;
  }
  const vis = (el) => {
    const b = el.getBoundingClientRect();
    return b.width > 0 && b.height > 0 &&
      (typeof el.checkVisibility !== "function" ||
        el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }));
  };
  const name = (el) =>
    (el.getAttribute("aria-label") || el.textContent || el.getAttribute("placeholder") || el.tagName)
      .trim().replace(/\s+/g, " ").slice(0, 24);
  const els = [...document.querySelectorAll(
    'button,a[href],input,select,textarea,summary,[role="button"],[role="tab"]',
  )].filter(vis);
  const small = [];
  const smallFonts = [];
  for (const el of els) {
    const b = el.getBoundingClientRect();
    const type = (el.getAttribute("type") || "").toLowerCase();
    const inlineProseLink = el.tagName === "A" && el.closest("p");
    const hitExpanded = el.tagName === "INPUT" && (type === "checkbox" || type === "radio");
    const effW = hitExpanded ? b.width + 32 : b.width;
    const effH = hitExpanded ? b.height + 32 : b.height;
    if (!inlineProseLink && (effW < minTouch - 0.5 || effH < minTouch - 0.5)) {
      small.push(`${el.tagName.toLowerCase()} ${Math.round(b.width)}x${Math.round(b.height)}「${name(el)}」`);
    }
    const textEntry =
      el.tagName === "SELECT" || el.tagName === "TEXTAREA" ||
      (el.tagName === "INPUT" && !["checkbox", "radio", "range", "hidden", "file", "button", "submit"].includes(type));
    if (textEntry) {
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs < minFont - 0.01) smallFonts.push(`${el.tagName.toLowerCase()} ${fs}px「${name(el)}」`);
    }
  }
  return {
    targets: els.length,
    viewportFitCover: (document.querySelector('meta[name="viewport"]')?.content || "")
      .includes("viewport-fit=cover"),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    small, smallFonts,
  };
}

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml",
  ".png": "image/png", ".ttf": "font/ttf", ".ico": "image/x-icon",
  ".txt": "text/plain", ".webmanifest": "application/manifest+json" };

function startStaticServer() {
  const dist = resolve(ROOT, "apps/web/dist");
  if (!existsSync(resolve(dist, "index.html"))) {
    throw new Error("缺少 apps/web/dist/index.html；先 pnpm --filter web build（或传 --url）");
  }
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url ?? "/", "http://127.0.0.1");
    const decoded = decodeURIComponent(pathname);
    if (decoded !== BASE_PATH && !decoded.startsWith(`${BASE_PATH}/`)) {
      res.writeHead(404); return res.end("not found");
    }
    let rel = decoded.slice(BASE_PATH.length).replace(/^\/+/, "") || "index.html";
    let target = resolve(dist, rel);
    if (target !== dist && !target.startsWith(dist + sep)) {
      res.writeHead(403); return res.end("forbidden");
    }
    // 静态导出是 jianzipu.html + jianzipu/（RSC txt）并存，先试 .html
    if (existsSync(`${target}.html`)) target = `${target}.html`;
    else if (existsSync(target) && statSync(target).isDirectory()) target = resolve(target, "index.html");
    if (!existsSync(target) || !statSync(target).isFile()) {
      res.writeHead(404); return res.end("not found");
    }
    res.writeHead(200, { "content-type": MIME[extname(target)] ?? "application/octet-stream" });
    res.end(readFileSync(target));
  });
  return new Promise((res, rej) => {
    server.on("error", rej);
    server.listen(0, "127.0.0.1", () =>
      res({ server, url: `http://127.0.0.1:${server.address().port}${BASE_PATH}` }));
  });
}

async function main() {
  if (process.argv.includes("--self-test")) return selfTest();
  const { chromium } = require("playwright");
  const urlIdx = process.argv.indexOf("--url");
  let base = urlIdx >= 0 ? process.argv[urlIdx + 1].replace(/\/$/, "") : null;
  let server = null;
  if (!base) ({ server, url: base } = await startStaticServer());
  const browser = await chromium.launch();
  const pages = [];
  try {
    for (const route of ROUTES) {
      const ctx = await browser.newContext({
        viewport: VIEWPORT, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: "zh-CN",
      });
      const page = await ctx.newPage();
      await page.goto(`${base}/${route}`, { waitUntil: "networkidle", timeout: 30000 });
      await page.waitForTimeout(500);
      const m = await page.evaluate(measurePage, { minTouch: MIN_TOUCH, minFont: MIN_INPUT_FONT });
      pages.push({ route, ...m });
      console.log(`${(route || "/").padEnd(16)} 目标 ${String(m.targets).padStart(3)} 偏小 ${m.small.length} 小字号 ${m.smallFonts.length} 溢出 ${m.overflow}px`);
      await ctx.close();
    }
  } finally {
    await browser.close();
    server?.close();
  }
  const { checks, failed } = judgeMobileTouch(pages);
  for (const c of checks) console.log(`${c.ok ? "✓" : "✗"} ${c.label}${c.detail ? `（${c.detail}）` : ""}`);
  if (failed.length) { console.error(`移动端触控闸门 ${failed.length} 项不达标`); process.exit(1); }
  console.log("移动端触控闸门全过（模拟视口级，真机手感未验）");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
