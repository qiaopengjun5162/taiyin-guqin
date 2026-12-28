#!/usr/bin/env node
/**
 * 核心输入法手机可用性闸门（AC-5）。
 *
 * 在 390×844 真移动视口（isMobile / hasTouch / DPR 2 / zh-CN）里真点一遍输入区：
 *
 *   1. 打开页面不自动聚焦输入区（activeElement 不是可编辑控件，scrollY 仍为 0）
 *   2. 初始 / 录入后 / 展开点选面板后均无横向溢出（scrollWidth ≤ clientWidth）
 *   3. `#keyboard-area` 内所有可见交互目标最短边 ≥ 44px（音色 / 输入框 /
 *      点选面板槽位 / 确认 / 重置 / 折叠标题；先选「按」再展开面板，按真实路径量）
 *   4. 完整录入（选音色「按」→ 输入「大九勾四」→ 回车）用户主动滚动 ≤ 1 次，
 *      音符真的入谱、输入框清空
 *
 * # 为什么不用 smoke-browser.mjs 代替
 *
 * smoke 用 390×664 粗量「按钮宽高 ≥ 40」「展开面板后能点出散勾四」，是 smoke
 * 的合理下限；AC-5 的验收口径更严也更具体：44px、滚动预算、录入到谱面、以及
 * 「打开页面不自动聚焦」。两处口径不同，不能拿 smoke 绿灯冒充 AC-5 达标。
 *
 * # 滚动怎么算
 *
 * 只统计「用户为了点到目标而主动执行的滚动」：脚本在点击前检查目标是否完整落在
 * 视口内，不在才发一次 scrollIntoView；浏览器在预览出现后自己的 scroll anchoring
 * 不算用户滚动。390×844 首屏输入框只露头（top≈836、高 44），所以真实路径是
 * 1 次用户滚动——与 AC-5「≤ 1」相符，也如实写进读数。
 *
 * # 为什么自带静态服务
 *
 * 静态导出产物按 `basePath=/taiyin-guqin` 生成，必须挂在同名子路径下，资源才不
 * 会 404（否则量到的是没样式的裸 DOM，数字会假绿）。这里用 node:http 直接把
 * `apps/web/dist` 挂到 `/taiyin-guqin/`，不依赖外部 serve，也不踩 python
 * http.server 不支持子路径的坑；也支持 `--url` / `IME_MOBILE_URL` 指向已启动地址。
 *
 * # 用法
 *
 *   node scripts/verify-ime-mobile.mjs --self-test   # 判定函数 13 项变异自证
 *   node scripts/verify-ime-mobile.mjs               # 读 apps/web/dist（先 pnpm --filter web build）
 *   node scripts/verify-ime-mobile.mjs --url http://127.0.0.1:3000/taiyin-guqin/
 *
 * 退出码 1 = 任一 AC-5 判据不达标或测量失败。
 */

import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const VIEWPORT = { width: 390, height: 844 };
export const MIN_TOUCH = 44;
export const MAX_USER_SCROLLS = 1;
/** 展开点选面板后实测约 120 个；兜底防空测假绿，不锁死具体数量。 */
export const MIN_VISIBLE_TARGETS = 20;
export const ENTERED_NOTE = "大九勾四";
export const BASE_PATH = "/taiyin-guqin";

/**
 * 在浏览器里量 `#keyboard-area` 内可见交互目标。
 *
 * 函数体会被序列化送进页面，不能引用外部变量；只依赖传入的 minTouch。
 */
export function measureKeyboardTargets(minTouch) {
  const isTrulyVisible = (el) => {
    // 折叠的 <details> 内部元素 display 仍是 block、rect 也有尺寸，但点不到
    let d = el.closest("details");
    while (d) {
      if (!d.open && d.contains(el) && el !== d) return false;
      d = d.parentElement?.closest("details") ?? null;
    }
    if (typeof el.checkVisibility === "function") {
      if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    }
    const s = window.getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return false;
    if (el.closest(".sr-only")) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const nameOf = (el) => {
    const aria = el.getAttribute("aria-label");
    const text = (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 20);
    return `${el.tagName.toLowerCase()}${aria ? `[${aria.slice(0, 20)}]` : text ? `「${text}」` : ""}`;
  };
  const parts = [
    "button",
    "summary",
    "select",
    "textarea",
    "input:not([type='hidden'])",
    "[role='button']",
  ];
  const selector = parts.map((p) => `#keyboard-area ${p}`).join(",");
  const els = [...document.querySelectorAll(selector)].filter(isTrulyVisible);
  const rows = els.map((el) => {
    const r = el.getBoundingClientRect();
    return { name: nameOf(el), w: r.width, h: r.height };
  });
  const small = rows
    .filter((r) => Math.min(r.w, r.h) < minTouch - 0.01)
    .map((r) => ({
      name: r.name,
      w: Math.round(r.w * 100) / 100,
      h: Math.round(r.h * 100) / 100,
    }));
  return {
    count: rows.length,
    minW: rows.length ? Math.min(...rows.map((r) => r.w)) : 0,
    minH: rows.length ? Math.min(...rows.map((r) => r.h)) : 0,
    small: small.slice(0, 40),
    smallCount: small.length,
  };
}

/** 纯判定：把一次实测读数压成 AC-5 检查项列表。 */
export function judgeMobileMetrics(m) {
  const checks = [];
  const add = (id, label, ok, detail = "") => {
    checks.push({ id, label, ok, detail });
  };
  add("page-ready", "输入区必需控件存在", m.pageReady === true);
  add(
    "no-autofocus",
    "打开页面不自动聚焦输入区",
    m.autoFocus === false && m.inputFocused === false,
    `active=${m.activeTag}`,
  );
  add("initial-scroll", "首屏未被自动滚走", m.initialScrollY <= 1, `scrollY=${m.initialScrollY}`);
  add(
    "overflow-initial",
    "初始首屏无横向溢出",
    m.initialOverflow <= 0,
    `溢出 ${m.initialOverflow}px`,
  );
  add(
    "overflow-flow",
    "录入后无横向溢出",
    m.flowOverflow <= 0,
    `溢出 ${m.flowOverflow}px`,
  );
  add(
    "overflow-expanded",
    "展开点选面板后无横向溢出",
    m.expandedOverflow <= 0,
    `溢出 ${m.expandedOverflow}px`,
  );
  add(
    "targets-present",
    `量到足够多的可见交互目标（≥${MIN_VISIBLE_TARGETS}）`,
    m.visibleTargets >= MIN_VISIBLE_TARGETS,
    `${m.visibleTargets} 个`,
  );
  add(
    "targets-44",
    `可见可点区最短边 ≥ ${MIN_TOUCH}px`,
    m.visibleTargets > 0 && m.smallCount === 0,
    m.smallCount
      ? `${m.smallCount} 个偏小`
      : `最小 ${Number(m.minW).toFixed(1)}×${Number(m.minH).toFixed(1)}px`,
  );
  add(
    "entry-scroll",
    `录入全程用户主动滚动 ≤ ${MAX_USER_SCROLLS} 次`,
    m.userScrolls <= MAX_USER_SCROLLS,
    `滚了 ${m.userScrolls} 次`,
  );
  add(
    "entry-note",
    "完整录入成功入谱且输入框清空",
    m.noteEntered === true && m.inputCleared === true,
    `入谱=${m.noteEntered ? "是" : "否"} 清空=${m.inputCleared ? "是" : "否"}`,
  );
  return { checks, failed: checks.filter((c) => !c.ok) };
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};

function startStaticServer() {
  const dist = resolve(ROOT, "apps/web/dist");
  if (!existsSync(resolve(dist, "index.html"))) {
    throw new Error(
      "缺少静态产物 apps/web/dist/index.html；先运行 pnpm --filter web build（或传 --url / IME_MOBILE_URL）",
    );
  }
  const server = createServer((req, res) => {
    try {
      const { pathname } = new URL(req.url ?? "/", "http://127.0.0.1");
      const decoded = decodeURIComponent(pathname);
      if (decoded !== BASE_PATH && !decoded.startsWith(`${BASE_PATH}/`)) {
        res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
        res.end("not found");
        return;
      }
      let rel = decoded.slice(BASE_PATH.length).replace(/^\/+/, "");
      if (rel === "") rel = "index.html";
      let target = resolve(dist, rel);
      if (target !== dist && !target.startsWith(dist + sep)) {
        res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
        res.end("forbidden");
        return;
      }
      if (existsSync(target) && statSync(target).isDirectory()) {
        target = resolve(target, "index.html");
      }
      if (!existsSync(target) || !statSync(target).isFile()) {
        res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
        res.end("not found");
        return;
      }
      res.writeHead(200, {
        "content-type": MIME[extname(target)] ?? "application/octet-stream",
        "cache-control": "no-store",
      });
      res.end(readFileSync(target));
    } catch (err) {
      res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      res.end(String(err));
    }
  });
  return new Promise((resolvePromise, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolvePromise({
        server,
        url: `http://127.0.0.1:${port}${BASE_PATH}/`,
      });
    });
  });
}

/** 真浏览器走一遍 AC-5 主路径并收回读数。 */
export async function measureMobile(browser, url) {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
    locale: "zh-CN",
  });
  try {
    // 预置引导完成标记：本闸门量录入路径，首次引导层会拦截点击
    // （引导本身由 guided-tour 单测覆盖）。
    await context.addInitScript(() => {
      try { localStorage.setItem("taiyin-tour-done", "1"); } catch {}
    });
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "networkidle", timeout: 60_000 });
    await page.waitForSelector("#keyboard-area input", { timeout: 30_000 });
    // 等 WASM 就绪与入口动画（ty-rise 0.5s）落定，避免量到中间态
    await page.waitForTimeout(1500);

    const controls = await page.evaluate(() => ({
      keyboard: !!document.querySelector("#keyboard-area"),
      input: !!document.querySelector("#keyboard-area input"),
      toneAn: !!document.querySelector('button[aria-label="音色 · 按"]'),
      toneSan: !!document.querySelector('button[aria-label="音色 · 散"]'),
    }));
    if (!(controls.keyboard && controls.input && controls.toneAn && controls.toneSan)) {
      throw new Error(`输入区必需控件不齐：${JSON.stringify(controls)}`);
    }

    const initial = await page.evaluate(() => {
      const ae = document.activeElement;
      const input = document.querySelector("#keyboard-area input");
      const tag = ae && ae.tagName ? ae.tagName.toUpperCase() : "";
      const editable = tag === "INPUT" || tag === "TEXTAREA" || Boolean(ae?.isContentEditable);
      return {
        activeTag: tag,
        inputFocused: ae === input,
        autoFocus: editable || ae === input,
        scrollY: Math.round(window.scrollY),
        overflow:
          document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });

    let userScrolls = 0;
    const ensureFullyVisible = async (locator, label) => {
      const box = await locator.boundingBox();
      if (!box) throw new Error(`无法定位 ${label}`);
      const vp = page.viewportSize();
      const margin = 8;
      if (box.y >= margin && box.y + box.height <= vp.height - margin) return;
      userScrolls += 1;
      await locator.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "auto" }));
      await page.waitForTimeout(300);
    };

    const toneAn = page.getByRole("button", { name: "音色 · 按", exact: true });
    await ensureFullyVisible(toneAn, "音色 · 按");
    await toneAn.click();
    await page.waitForFunction(
      () =>
        document.querySelector('button[aria-label="音色 · 按"]')?.getAttribute("aria-pressed") ===
        "true",
      undefined,
      { timeout: 10_000 },
    );

    const input = page.locator("#keyboard-area input").first();
    await ensureFullyVisible(input, "减字输入框");
    await input.click();
    await input.fill(ENTERED_NOTE);
    await page.waitForTimeout(250);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(700);

    const afterFlow = await page.evaluate((entered) => {
      const notes = [...document.querySelectorAll("[data-note-column]")].map((el) =>
        (el.innerText || "").replace(/\s+/g, " ").trim(),
      );
      const inputEl = document.querySelector("#keyboard-area input");
      return {
        noteEntered: notes.some((t) => t.includes(entered)),
        inputCleared: Boolean(inputEl) && inputEl.value === "",
        overflow:
          document.documentElement.scrollWidth - document.documentElement.clientWidth,
        scrollY: Math.round(window.scrollY),
        notes,
      };
    }, ENTERED_NOTE);

    const summary = page.locator("#keyboard-area summary", { hasText: "按部件点选" }).first();
    if ((await summary.count()) === 0) {
      throw new Error("找不到「按部件点选」面板入口");
    }
    await summary.click();
    await page.waitForFunction(
      () => {
        const s = [...document.querySelectorAll("#keyboard-area summary")].find((el) =>
          (el.textContent || "").includes("按部件点选"),
        );
        return (
          Boolean(s) &&
          s.parentElement?.tagName === "DETAILS" &&
          s.parentElement.open === true
        );
      },
      undefined,
      { timeout: 10_000 },
    );
    // 等面板展开动画落定再量尺寸
    await page.waitForTimeout(800);

    const panel = await page.evaluate(measureKeyboardTargets, MIN_TOUCH);
    const expandedOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );

    return {
      pageReady: true,
      activeTag: initial.activeTag,
      inputFocused: initial.inputFocused,
      autoFocus: initial.autoFocus,
      initialScrollY: initial.scrollY,
      initialOverflow: initial.overflow,
      flowOverflow: afterFlow.overflow,
      expandedOverflow,
      visibleTargets: panel.count,
      minW: panel.minW,
      minH: panel.minH,
      smallTargets: panel.small,
      smallCount: panel.smallCount,
      userScrolls,
      noteEntered: afterFlow.noteEntered,
      inputCleared: afterFlow.inputCleared,
      notes: afterFlow.notes,
    };
  } finally {
    await context.close();
  }
}

const CLEAN_METRICS = {
  pageReady: true,
  activeTag: "BODY",
  inputFocused: false,
  autoFocus: false,
  initialScrollY: 0,
  initialOverflow: 0,
  flowOverflow: 0,
  expandedOverflow: 0,
  visibleTargets: 120,
  minW: 44,
  minH: 44,
  smallTargets: [],
  smallCount: 0,
  userScrolls: 1,
  noteEntered: true,
  inputCleared: true,
  notes: ["1 大九勾四 ×"],
};

/** 判定函数的变异自测，不启动浏览器。 */
function selfTest() {
  let bad = 0;
  let passed = 0;
  const assert = (name, cond) => {
    if (cond) {
      passed += 1;
      console.log(`ok   self-test: ${name}`);
    } else {
      bad += 1;
      console.error(`FAIL self-test: ${name}`);
    }
  };
  const clean = judgeMobileMetrics(CLEAN_METRICS);
  const expectRed = (name, patch, expectedId) => {
    const result = judgeMobileMetrics({ ...CLEAN_METRICS, ...patch });
    assert(
      `${name}（须报 ${expectedId}）`,
      result.failed.some((c) => c.id === expectedId) && !result.checks.find((c) => c.id === expectedId).ok,
    );
  };

  assert(
    "干净读数全过（10 项判据，fail=0）",
    clean.failed.length === 0 && clean.checks.length === 10,
  );
  expectRed("缺必需控件判红", { pageReady: false }, "page-ready");
  expectRed("自动聚焦判红", { autoFocus: true }, "no-autofocus");
  expectRed("输入框被聚焦判红", { inputFocused: true }, "no-autofocus");
  expectRed("首屏被自动滚走判红", { initialScrollY: 650 }, "initial-scroll");
  expectRed("初始横向溢出判红", { initialOverflow: 210 }, "overflow-initial");
  expectRed("录入后横向溢出判红", { flowOverflow: 12 }, "overflow-flow");
  expectRed("展开面板横向溢出判红", { expandedOverflow: 210 }, "overflow-expanded");
  expectRed("量不到目标判红（防空测假绿）", { visibleTargets: 0 }, "targets-present");
  expectRed(
    "可点区小于 44px 判红",
    { smallTargets: [{ name: "button[确认]「确认」", w: 42, h: 44 }], smallCount: 1 },
    "targets-44",
  );
  expectRed("用户主动滚动 2 次判红", { userScrolls: 2 }, "entry-scroll");
  expectRed("未入谱判红", { noteEntered: false }, "entry-note");
  expectRed("输入框未清空判红", { inputCleared: false }, "entry-note");

  if (bad) {
    console.error(`\n✗ self-test ${bad} 项失败——闸门自己不可信`);
    process.exit(1);
  }
  console.log(`\n✓ self-test ${passed} 项全过`);
}

async function main() {
  const args = process.argv.slice(2);
  const urlIdx = args.indexOf("--url");
  const explicitUrl =
    urlIdx >= 0 && args[urlIdx + 1] ? args[urlIdx + 1] : process.env.IME_MOBILE_URL;
  let server = null;
  let url = explicitUrl;
  if (!url) {
    const started = await startStaticServer();
    server = started.server;
    url = started.url;
  }
  const browser = await chromium.launch();
  try {
    const metrics = await measureMobile(browser, url);
    const { checks, failed } = judgeMobileMetrics(metrics);

    console.log("核心输入法手机可用性（390×844，AC-5）\n");
    console.log(`地址：${url}`);
    console.log(
      `横向溢出：初始 ${metrics.initialOverflow}px / 录入后 ${metrics.flowOverflow}px / 展开面板 ${metrics.expandedOverflow}px`,
    );
    console.log(
      `可点区：${metrics.visibleTargets} 个，最小 ${metrics.minW.toFixed(1)}×${metrics.minH.toFixed(1)}px，小于 ${MIN_TOUCH}px ${metrics.smallCount} 个`,
    );
    console.log(
      `初始状态：activeElement=${metrics.activeTag}，scrollY=${metrics.initialScrollY}，输入框聚焦=${metrics.inputFocused ? "是" : "否"}`,
    );
    console.log(
      `录入路径：用户主动滚动 ${metrics.userScrolls} 次，入谱=${metrics.noteEntered ? "是" : "否"}，输入框清空=${metrics.inputCleared ? "是" : "否"}`,
    );
    if (metrics.notes.length > 0) {
      console.log(`谱面音符（前 3 个）：${metrics.notes.slice(0, 3).join(" | ")}`);
    }
    console.log("");
    for (const c of checks) {
      console.log(`${c.ok ? "✓" : "✗"} ${c.label}${c.detail ? `（${c.detail}）` : ""}`);
    }
    if (metrics.smallTargets.length > 0) {
      console.log("\n小于 44px 的可见交互目标（前 8 个）：");
      for (const s of metrics.smallTargets.slice(0, 8)) {
        console.log(`  · ${s.name} ${s.w}×${s.h}px`);
      }
    }
    if (failed.length > 0) {
      console.error(`\n✗ 手机可用性未达标：${failed.map((f) => f.id).join(", ")}`);
      return 1;
    }
    console.log("\n✓ 手机可用性达标（AC-5）");
    return 0;
  } finally {
    await browser.close();
    if (server) {
      await new Promise((resolveClose) => server.close(resolveClose));
    }
  }
}

if (process.argv.includes("--self-test")) {
  selfTest();
  process.exit(0);
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(`✗ 手机可用性测量失败：${err?.message ?? err}`);
    process.exit(1);
  });
