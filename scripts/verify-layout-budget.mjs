#!/usr/bin/env node
/**
 * 视觉回归 —— 把「一屏塞了多少东西」变成会变红的数字。
 *
 * # 为什么需要这个
 *
 * 2026-11-28 实测：1432 条前端用例全绿，但 1440×900 首屏有 **49 个可交互元素**、
 * 正文 737 字、页面高 2262px，而参考站（udywang.com）是 17 / 482 / 900。
 * 布局差到这个程度，测试一条都没红——因为**没有任何一条测试在量"屏幕上挤不挤"**。
 *
 * 昨天刚修完一轮（49 → 40），但下次再加一个面板、再放一块引导卡，
 * 数字会悄悄涨回去，还是没人会发现。这个脚本就是那道闸门。
 *
 * # 它量什么、不量什么
 *
 * 量的是**可被机器判定**的粗粒度指标：
 *   - 首屏可交互元素数（按钮/链接/输入，且真的在视口内）
 *   - 首屏文字块数、正文字数
 *   - 页面总高、横向是否溢出
 *   - 手机上导航区高度（曾经挤成 4 行、吃掉 190px）
 *
 * **不量像素级像素差异**——那种基线噪声大、误报多，维护成本高过收益。
 * 这里量的是"版面结构密度"，涨了就是塞了新东西进来。
 *
 * # 用法
 *
 *   node scripts/verify-layout-budget.mjs                 # 对着本地 dev server 跑
 *   node scripts/verify-layout-budget.mjs --update        # 更新预算基线
 *   node scripts/verify-layout-budget.mjs --url http://... # 指定地址
 *   node scripts/verify-layout-budget.mjs --self-test     # 变异验证闸门自身
 *
 * 退出码 1 = 超预算。
 */

import { chromium } from "playwright";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BUDGET_FILE = resolve(ROOT, "scripts/layout-budget.json");

const VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
};

/**
 * 预算。数字是「当前实测值 + 少量余量」，不是理想值。
 *
 * 定预算的原则：**它应该在你塞进第十三个面板时变红**，而不是为了好看
 * 设一个当前就过不了的目标。所以看到 baseline 接近实测值是对的。
 */
const DEFAULT_BUDGET = {
  _comment:
    "由 scripts/verify-layout-budget.mjs --update 生成。改动布局后若数字上涨，先问「这一屏是不是又多塞了东西」，再决定是改回还是调预算。",
  desktop: {
    aboveFoldInteractive: 44,
    aboveFoldBlocks: 40,
    chars: 700,
    docHeight: 2600,
  },
  mobile: {
    aboveFoldInteractive: 40,
    aboveFoldBlocks: 40,
    chars: 700,
    docHeight: 2900,
    navHeight: 80,
  },
};

/** 在页面里量指标。函数体会被序列化送进浏览器，不能引用外部变量。 */
function collect() {
  const vh = window.innerHeight;
  const vw = window.innerWidth;
  // 与几何闸门同一份判断。⚠️ 改动时必须同步 scripts/lib/visibility.mjs。
  const isTrulyVisible = (el) => {
    // ① 折叠的 <details> 内容：display 仍是 block、getBoundingClientRect() 返回
    //    真实尺寸，但既画不出来也点不到（实测点击坐标命中的是它下面的 h1）。
    let d = el.closest("details");
    while (d) {
      if (!d.open && d.contains(el) && el !== d) return false;
      d = d.parentElement?.closest("details") ?? null;
    }
    // ② 浏览器给出的最终可见性（覆盖 content-visibility 等）
    if (typeof el.checkVisibility === "function") {
      if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    }
    // ③ 常规 CSS 隐藏
    const s = window.getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return false;
    // ④ 零尺寸
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const isInteractive = (el) => {
    const tag = el.tagName;
    if (tag === "BUTTON" || tag === "A" || tag === "SELECT" || tag === "SUMMARY") return true;
    if (tag === "INPUT") return el.type !== "hidden";
    if (el.getAttribute("role") === "button") return true;
    return false;
  };

  // 可见性判断与几何闸门共用一份实现（见 scripts/lib/visibility.mjs）。
  // 两处各写一遍，就必然漏掉一处——2026-11-29 正是这么踩的。
  const isVisible = (el) => isTrulyVisible(el);

  /**
   * 一个「文字块」= 一段连续文字。
   *
   * 判定顺序很关键：
   *   1. 容器级标签（h1-h3 / p / li / label）**永远算一块**，哪怕里面有 span——
   *      `<p><span>左手指法</span> · <span>大指</span></p>` 是**一句话**，
   *      不是三个块。
   *   2. 裸 span 只在「它是这段文字的根」时才算：即它的任何一个祖先
   *      （到 body 为止）都不是块级文字标签，否则它只是某个块的一部分。
   *
   * 2026-11-29 踩过：第一版规则是「没有含文字的子元素才算」，
   * 于是拆字块的 4 行说明被数成 **17 个块**（每个「·」「→」都单独计），
   * 指标一夜之间从 11 涨到 34，看起来像「新加的东西很吵」，
   * 实际是**尺子把一句话数成五个词**。
   */
  const isTextBlock = (el) => {
    const tag = el.tagName;
    const CONTAINER = ["H1", "H2", "H3", "P", "LI", "LABEL"];
    // `.sr-only` 是给读屏的视觉隐藏，不算屏幕上的文字块
    if (el.closest(".sr-only")) return false;
    if (!(el.textContent || "").trim()) return false;

    if (CONTAINER.includes(tag)) return true;

    /*
     * 纯符号/数字的标记不算「文字块」。
     *
     * 拆字块的四角有 `1 2 3 4` 编号（角标一套、列表一套，共 8 个），
     * 它们是**图形标记**不是阅读内容。同理 `·`、`→`、`|` 这类分隔符。
     * 不排除的话，一屏的文字量会被标点撑大，指标失去意义。
     */
    const raw = (el.textContent || "").trim();
    if (/^[0-9·→←|/、，。：；%×+\-—–\s]{1,3}$/.test(raw)) return false;

    // 裸 span：必须不属于任何块级文字容器，且自身没有块级子元素
    if (tag !== "SPAN") return false;
    let p = el.parentElement;
    while (p && p !== document.body) {
      if (CONTAINER.includes(p.tagName)) return false;
      p = p.parentElement;
    }
    return !Array.from(el.children).some((c) => (c.textContent || "").trim());
  };

  let interactive = 0;
  let blocks = 0;
  for (const el of document.querySelectorAll("*")) {
    const r = el.getBoundingClientRect();
    if (r.height === 0 || r.width === 0) continue;
    const inFold = r.top < vh && r.bottom > 0;
    if (!inFold) continue;
    if (!isVisible(el)) continue;
    if (isInteractive(el)) interactive++;
    else if (isTextBlock(el)) blocks++;
  }

  const nav = document.querySelector('nav[aria-label="功能导航"]');
  const navHeight = nav ? Math.round(nav.getBoundingClientRect().height) : 0;

  return {
    aboveFoldInteractive: interactive,
    aboveFoldBlocks: blocks,
    chars: document.body.innerText.split("\n").filter((s) => s.trim()).join("").length,
    docHeight: document.documentElement.scrollHeight,
    horizontalOverflow: document.documentElement.scrollWidth > vw + 1,
    navHeight,
  };
}

async function measure(page) {
  // 等字体与首屏动画稳定：`ty-rise` 有 0.5s 入场动画，中途量尺寸会偏小
  await page.waitForTimeout(900);
  return page.evaluate(collect);
}

/**
 * 量「谱面行宽」三档在真实浏览器里是否真的产生三种宽度。
 *
 * # 这是在守什么（L-013）
 *
 * 2026-11-29：`WIDTH_MAX_REM` 三档是 36/48/68rem，看着没问题；
 * 但外层 `<main>` 写死 `max-w-3xl`（48rem），于是「宽」被截成「中」，
 * 实测 **窄 574 / 中 718 / 宽 718** —— 点「宽」什么都没发生，
 * 界面没有任何提示，而 1447 条测试全绿。
 *
 * 这类「选项数量 ≠ 效果数量」只能靠真浏览器逐档量。
 * 单元测试里读源码正则匹配 maxWidth 是平庸测试：写法一换就假红，
 * 真写死了又可能假绿。
 *
 * 只在有「行宽」选择器的页面跑（工作台），其它页跳过。
 */
async function measureWidthTiers(page) {
  /*
   * 行宽选择器只在**有音符时**渲染（`score.length > 0` 条件），
   * 空谱下页面没有它。所以先载入一首示例再量。
   * 载入入口是空态里的示例按钮；如果已经有谱（比如上次遗留状态），就用现成的。
   */
  const selector = 'select[aria-label="谱面行宽"]';
  if ((await page.locator(selector).count()) === 0) {
    const exampleBtn = page.getByRole("button", { name: "沧海一声笑" });
    if ((await exampleBtn.count()) > 0) {
      await exampleBtn.first().click();
      await page.waitForTimeout(1200);
    }
  }
  const select = page.locator(selector);
  if ((await select.count()) === 0) return null;

  /*
   * 行宽已收进「排版」抽屉（2026-12-03）。<details> 收起时里面的控件是
   * display:none，`selectOption` 要元素可见，所以先只把那个抽屉打开。
   */
  await page.evaluate((sel) => {
    const d = document.querySelector(sel)?.closest("details");
    if (d) d.open = true;
  }, selector);

  const options = await select.locator("option").evaluateAll((os) =>
    os.map((o) => ({ value: o.value, label: o.textContent?.trim() ?? "" })),
  );
  const widths = [];
  for (const opt of options) {
    await select.selectOption(opt.value);
    // 等 React 重渲染 + 布局落定
    await page.waitForTimeout(250);
    const w = await page.evaluate(() => {
      const el = document.querySelector("#score-area");
      return el ? Math.round(el.getBoundingClientRect().width) : 0;
    });
    widths.push({ label: opt.label, w });
  }
  return widths;
}

function compare(kind, actual, budget) {
  const failures = [];
  for (const [key, limit] of Object.entries(budget)) {
    if (key.startsWith("_")) continue;
    const value = actual[key];
    if (value === undefined) continue;
    if (typeof limit !== "number") continue;
    if (value > limit) {
      failures.push(`${kind}.${key}: ${value} > 预算 ${limit}`);
    }
  }
  if (actual.horizontalOverflow) {
    failures.push(`${kind}: 横向溢出（scrollWidth > viewport）`);
  }
  return failures;
}

async function main() {
  const args = process.argv.slice(2);
  const urlArg = args[args.indexOf("--url") + 1];
  const url = args.includes("--url") && urlArg ? urlArg : "http://localhost:3000/";
  const update = args.includes("--update");

  const budget = existsSync(BUDGET_FILE)
    ? JSON.parse(readFileSync(BUDGET_FILE, "utf8"))
    : DEFAULT_BUDGET;

  const browser = await chromium.launch();
  const results = {};
  const failures = [];

  try {
    for (const [kind, viewport] of Object.entries(VIEWPORTS)) {
      const ctx = await browser.newContext({ viewport });
      const page = await ctx.newPage();
      try {
        await page.goto(url, { waitUntil: "networkidle", timeout: 45_000 });
      } catch (err) {
        throw new Error(
          `打不开 ${url}：${err.message}\n先起 dev server（just dev）再跑本脚本。`,
        );
      }
      const actual = await measure(page);
      results[kind] = actual;

      // 手机端导航高度单独看：它曾经撑成四行、吃掉 190px
      if (kind === "mobile" && actual.navHeight > budget.mobile.navHeight) {
        failures.push(
          `mobile.navHeight: ${actual.navHeight}px > 预算 ${budget.mobile.navHeight}px（导航是不是又折行了？）`,
        );
      }
      failures.push(...compare(kind, actual, budget[kind]));

      console.log(`\n${kind}（${viewport.width}×${viewport.height}）`);
      for (const key of Object.keys(budget[kind])) {
        if (key.startsWith("_")) continue;
        const v = actual[key];
        const limit = budget[kind][key];
        const flag = typeof limit === "number" && v > limit ? "✗" : "✓";
        console.log(`  ${flag} ${key}: ${v}（预算 ${limit}）`);
      }
      console.log(`    horizontalOverflow: ${actual.horizontalOverflow}`);

      // 三档行宽必须真的不同（只在桌面跑一次，手机上选择器也在但宽度意义不同）
      if (kind === "desktop") {
        const tiers = await measureWidthTiers(page);
        if (tiers) {
          const values = tiers.map((t) => t.w);
          const distinct = new Set(values).size;
          const ok = distinct === tiers.length;
          console.log(
            `  ${ok ? "✓" : "✗"} 行宽三档：${tiers.map((t) => `${t.label}=${t.w}px`).join(" / ")}`,
          );
          if (!ok) {
            failures.push(
              `desktop.widthTiers: ${tiers.length} 个选项只产生 ${distinct} 种宽度` +
                `（${values.join("/")}）——某个父容器把最宽档截断了`,
            );
          }
        }
      }
      await ctx.close();
    }
  } finally {
    await browser.close();
  }

  if (update) {
    const next = {
      _comment: DEFAULT_BUDGET._comment,
      desktop: { ...budget.desktop, ...pick(results.desktop) },
      mobile: { ...budget.mobile, ...pick(results.mobile) },
    };
    // 留 8% 余量：正常的内容增减不该天天报红，塞进一整块新面板才该红
    for (const kind of ["desktop", "mobile"]) {
      for (const key of Object.keys(next[kind])) {
        if (key.startsWith("_")) continue;
        if (typeof next[kind][key] !== "number") continue;
        next[kind][key] = Math.ceil(next[kind][key] * 1.08);
      }
    }
    writeFileSync(BUDGET_FILE, JSON.stringify(next, null, 2) + "\n");
    console.log(`\n✓ 已更新预算基线 → ${BUDGET_FILE}`);
    return 0;
  }

  if (failures.length > 0) {
    console.log("\n布局超预算：");
    for (const f of failures) console.log(`  ✗ ${f}`);
    console.log(
      "\n两种处理：\n" +
        "  1) 这一屏确实不该更挤 → 改回布局\n" +
        "  2) 新内容确有必要 → node scripts/verify-layout-budget.mjs --update",
    );
    return 1;
  }

  console.log("\n✓ 布局预算：全部通过");
  return 0;
}

function pick(m) {
  const out = {};
  for (const [k, v] of Object.entries(m)) {
    if (typeof v === "number") out[k] = v;
  }
  return out;
}

/** 变异验证：把一个指标人为放大，确认闸门能红。 */
async function selfTest() {
  const fake = {
    aboveFoldInteractive: 999,
    aboveFoldBlocks: 999,
    chars: 99_999,
    docHeight: 99_999,
    horizontalOverflow: false,
    navHeight: 999,
  };
  const failures = compare("desktop", fake, DEFAULT_BUDGET.desktop);
  const navFail = fake.navHeight > DEFAULT_BUDGET.mobile.navHeight;

  let bad = 0;
  const expectCaught = (ok, label) => {
    console.log(`${ok ? "✓" : "✗"} ${label}`);
    if (!ok) bad += 1;
  };

  expectCaught(failures.length >= 4, `指标全超时拦下 ${failures.length} 项（应 ≥4）`);
  expectCaught(navFail, "手机导航撑高被发现");
  expectCaught(
    compare("desktop", { ...fake, aboveFoldInteractive: 0, aboveFoldBlocks: 0, chars: 0, docHeight: 0, horizontalOverflow: false }, DEFAULT_BUDGET.desktop).length === 0,
    "全部达标时保持沉默（不误报）",
  );
  expectCaught(
    compare("desktop", { ...fake, aboveFoldInteractive: 0, aboveFoldBlocks: 0, chars: 0, docHeight: 0, horizontalOverflow: true }, DEFAULT_BUDGET.desktop).length === 1,
    "横向溢出单独能被抓到",
  );

  console.log(`\n--self-test: ${bad === 0 ? "PASS" : `FAIL ${bad}`}`);
  return bad === 0 ? 0 : 1;
}

if (process.argv.includes("--self-test")) {
  process.exit(await selfTest());
}

process.exit(await main());
