#!/usr/bin/env node
/**
 * 版面几何闸门 —— 检测「错位 / 断裂 / 被裁剪」，与「密度」闸门互补。
 *
 * # 为什么需要它（与另外两个闸门的分工）
 *
 * | 闸门 | 抓什么 | 抓不到什么 |
 * |---|---|---|
 * | `verify-layout-budget.mjs` | 首屏塞了多少东西（元素数 / 字号 / 页面高） | 元素**位置对不对** |
 * | `audit-readability.mjs` | 字看不看得清（对比度 / 字号下限） | 元素**位置对不对** |
 * | **本脚本** | 元素跑到屏幕外、被父容器裁掉、互相压住 | 好不好看 |
 *
 * 2026-11-29 实测：上面两个闸门全绿，但「纸 → 深色卡 → 纸」的材质断裂、
 * 工具栏浮在卡片外、谱面内框多出一块浅白矩形，这些**一个都没被抓到**。
 * 它们不违反任何密度或对比度规则，只是「放错了位置」。
 *
 * # 为什么不做像素 diff
 *
 * 像素基线听起来更彻底，实际是维护地狱：
 *   - 字体渲染跨平台有细微差异（Linux CI vs macOS 本地）→ 每次 CI 都红
 *   - `ty-rise` 有 0.5s 入场动画 → 截早截晚差几像素
 *   - 任何文案改动都变红，而文案改动**不该**算布局回归
 * 噪声大的闸门会被习惯性忽略，等于没有。
 *
 * 所以这里量**几何关系**（不变量），不是像素：
 *   1. 任何可见元素不得横向溢出视口
 *   2. 任何可见元素不得被父容器的 `overflow:hidden` 裁掉
 *   3. 可点的交互元素不得被别的元素遮住（点击目标重叠 = 点不准）
 *   4. 文字不得溢出自己的容器右边界（典型症状：按钮文字被挤断）
 *
 * 这些是「对不对」而非「像不像」，跨平台稳定、零误报。
 *
 * # 用法
 *
 *   node scripts/verify-layout-geometry.mjs                       # 对着 dev server
 *   node scripts/verify-layout-geometry.mjs --url http://...     # 指定地址
 *   node scripts/verify-layout-geometry.mjs --self-test          # 6 条变异，证明闸门不假绿
 *
 * 退出码 1 = 发现几何断裂。
 */

import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

/**
 * 检查的页面。`/` 是工作台，其余是功能页与内容页。
 *
 * 2026-11-30：补进 `jianzipu` / `yuelun`。这两页与 `zidian` 一样是长文内容页
 * （桌面双栏对照、手机单列），此前没在全站顶栏里，也就没人量过它们接上
 * sticky 顶栏后会不会横向溢出。既然一并接了导航，就一并纳入闸门。
 */
const PAGES = [
  { name: "home", path: "/" },
  { name: "translate", path: "/translate" },
  { name: "recognize", path: "/recognize" },
  { name: "qin-board", path: "/qin-board" },
  { name: "tuner", path: "/tuner" },
  { name: "practice-log", path: "/practice-log" },
  { name: "zidian", path: "/zidian" },
  { name: "jianzipu", path: "/jianzipu" },
  { name: "yuelun", path: "/yuelun" },
  { name: "settings", path: "/settings" },
];

const VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
};

/**
 * 在浏览器里跑：找出几何断裂。
 *
 * 函数体会被序列化送进页面，**不能引用外部变量**。
 * 返回 `{ overflow, clipped, covered, textOverflow }`，每项是问题数组。
 */
export function collectBreakage() {
  const vw = window.innerWidth;
  const problems = { overflow: [], clipped: [], covered: [], textOverflow: [] };

  /**
   * 元素是否真的可见。
   *
   * ⚠️ 折叠的 `<details>` 是个坑：它内部的元素 `display` 仍是 `block`、
   * `getBoundingClientRect()` 也返回真实尺寸，**只是不渲染**。第一版闸门
   * 因此把顶栏三个下拉菜单里的 20 多条链接判成「互相重叠」，一次报 206 处
   * 误报——全是噪音，真正的断裂会被埋掉。
   *
   * 浏览器的 hiding 机制是 `content-visibility: hidden`（Chromium）或
   * details 未 open 时内容不参与绘制。这里用两条判据：
   *   ① 祖先里有未 open 的 `<details>`  → 不可见
   *   ② `checkVisibility()`（现代浏览器）兜住其余情况（如 `content-visibility`）
   */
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

  /** 简短可读的元素标识，报错时能定位。 */
  const label = (el) => {
    const t = (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 24);
    const aria = el.getAttribute("aria-label");
    const id = el.id ? `#${el.id}` : "";
    return `${el.tagName.toLowerCase()}${id}${aria ? `[${aria.slice(0, 16)}]` : ""}${t ? `「${t}」` : ""}`;
  };

  /** 交互元素：点击目标重叠会让用户点不准。 */
  const interactive = (el) => {
    const tag = el.tagName;
    if (tag === "BUTTON" || tag === "A" || tag === "SELECT" || tag === "SUMMARY") return true;
    if (tag === "INPUT" && el.type !== "hidden") return true;
    return el.getAttribute("role") === "button";
  };

  const nodes = [...document.querySelectorAll("body *")].filter(isTrulyVisible);

  for (const el of nodes) {
    const r = el.getBoundingClientRect();
    // 装饰性 SVG / 滤镜层允许溢出（它们本来就不参与排版）
    if (el.closest("svg") && el.tagName !== "svg") continue;
    // SVG 元素的 tagName 是小写 "svg"（不像 HTML 元素大写）——写 "SVG" 永不命中，
    // 装饰性 aria-hidden 琴身放大裁切时会被误报 overflow/clipped（2026-12-28 实测）。
    if (el.tagName === "svg" && el.getAttribute("aria-hidden") === "true") continue;

    /*
     * ① 横向溢出视口 —— **但要区分「可滚动」与真溢出**。
     *
     * 2026-11-29 实测踩到的判定错误：390px 手机上「疏朗 + 小节约」时，
     * 每行第 4 个音符右边缘到 399px（视口 390px）。第一版直接判 bug，
     * 但查下去发现祖先 `[data-score-layout]` 有 `overflow-x: auto`
     * 且 `scrollWidth 420 > clientWidth 324` —— **横向滚动 96px 就能看到**。
     *
     * 那是刻意的设计：小节是原子单位，宁可横向滚动也不拆散
     * （见 `BarGroup` 的 `shrink-0` 注释）。数据没丢，只是要滑一下。
     *
     * 所以判定改成：溢出视口、**且**没有任何可横向滚动的祖先 → 才是 bug。
     * 从"越界"到"真丢东西"中间隔着一层滚动容器，不区分就会产生假红。
     */
    const inScrollableX = (node) => {
      let q = node.parentElement;
      while (q && q !== document.body) {
        const st = window.getComputedStyle(q);
        if ((st.overflowX === "auto" || st.overflowX === "scroll") && q.scrollWidth > q.clientWidth + 1) {
          return true;
        }
        q = q.parentElement;
      }
      return false;
    };

    if (r.right > vw + 1 && !inScrollableX(el)) {
      problems.overflow.push({ el: label(el), over: Math.round(r.right - vw), vw });
    }

    /*
     * ② 被祖先裁掉 —— 必须区分 `hidden`（真裁）与 `auto/scroll`（可滚）。
     *
     * 2026-11-29 第二次踩同一个判定错误：上面 ① 已经改成「可横向滚动不算溢出」，
     * 但这里仍把 `overflow-x: auto` 的祖先当成裁剪者，于是手机端
     * 「小节换行 + 疏朗」被报 13 处 clipped ——**全是假红**，
     * 因为那个容器本来就能滚到它们。
     *
     * 判据：只有 `hidden` / `clip` 才真的丢内容；
     * `auto` / `scroll` 是"可视区域小于内容"，用户可以滚过去。
     */
    let p = el.parentElement;
    while (p && p !== document.body) {
      const st = window.getComputedStyle(p);

      // 可滚动容器：内容超出可视区是正常状态，不算断裂
      const scrollableX = st.overflowX === "auto" || st.overflowX === "scroll";
      const scrollableY = st.overflowY === "auto" || st.overflowY === "scroll";
      if (scrollableX || scrollableY) break;

      const hiddenX = st.overflowX === "hidden" || st.overflow === "hidden";
      const hiddenY = st.overflowY === "hidden" || st.overflow === "hidden";
      if (hiddenX || hiddenY) {
        const pb = p.getBoundingClientRect();
        // 容差 2px：圆角与亚像素舍入会让边缘差一两个像素
        const overX = hiddenX ? r.right - pb.right : 0;
        const overY = hiddenY ? r.bottom - pb.bottom : 0;
        const over = Math.round(Math.max(overX, overY));
        if (over > 2) {
          problems.clipped.push({ el: label(el), by: label(p), over });
        }
        break;
      }
      p = p.parentElement;
    }

    // ③ 文字溢出容器右边界（按钮文字被挤断、标签压住数值）
    //
    // `.sr-only` 是**故意**的视觉隐藏（只给读屏用）：`position:absolute; width:1px;
    // overflow:hidden` 藏起一大段文字。实测「曲谱」「录入减字」两个 h2 因此被判
    // 溢出 63px，而它们在屏幕上根本不可见——误报，跳过。
    const srOnly =
      el.closest(".sr-only") !== null ||
      window.getComputedStyle(el).clipPath.includes("inset(50%)");
    if (!srOnly && el.children.length === 0 && (el.textContent || "").trim().length > 0) {
      const s = window.getComputedStyle(el);
      // 只有不换行 / 单行截断的元素才有这个风险
      if (s.overflowX === "hidden" || s.whiteSpace === "nowrap" || s.textOverflow === "ellipsis") {
        if (el.scrollWidth > el.clientWidth + 2) {
          problems.textOverflow.push({
            el: label(el),
            over: el.scrollWidth - el.clientWidth,
          });
        }
      }
    }
  }

  // ④ 交互目标重叠：取所有可点元素两两比较（数量有限，O(n²) 可接受）
  const clickable = nodes.filter(interactive).map((el) => ({ el, r: el.getBoundingClientRect() }));
  for (let i = 0; i < clickable.length; i++) {
    for (let j = i + 1; j < clickable.length; j++) {
      const a = clickable[i];
      const b = clickable[j];
      // 一个包含另一个是正常布局（按钮里的图标、链接里的 span），跳过嵌套关系
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const xOverlap = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const yOverlap = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      // 需要一个"真的压住"的阈值：1px 边缘接触不算
      if (xOverlap > 4 && yOverlap > 4) {
        problems.covered.push({
          a: label(a.el),
          b: label(b.el),
          area: Math.round(xOverlap * yOverlap),
        });
      }
    }
  }

  // 同样的元素可能重复出现（一个元素被多个祖先裁），去重
  for (const k of Object.keys(problems)) {
    const seen = new Set();
    problems[k] = problems[k].filter((p) => {
      const key = JSON.stringify(p);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  return problems;
}

/**
 * 扫「展开后」的横向溢出：把所有 `<details>` 打开，再看视口有没有被顶宽。
 *
 * # 为什么单独一条
 *
 * 主检查刻意**跳过折叠的 `<details>` 内容**（折叠态不该被量，否则每个折叠
 * 面板都会被报"看不见"）。代价是折叠里的东西**从来没被量过**——顶栏的三个
 * 分组下拉就在这个盲区里。
 *
 * 2026-11-30 实测抓到的第一个：390px 手机上「查与学」的面板从 x=167 起、
 * 宽 224px，右边缘 391，比视口多 1px，页面凭空多出一条横向滚动。折叠态量
 * 不到，`<details open>` 量得到。
 *
 * # 为什么只量溢出，不量重叠
 *
 * 下拉面板本来就该盖在内容上。在这个状态下跑完整 `collectBreakage` 会把
 * 「面板压在卡片上」全报成 `covered`——那是设计，不是断裂。所以这里只取
 * 一条硬指标：`scrollWidth` 不得超出 `clientWidth`。
 */
export function collectExpandedOverflow() {
  const vw = document.documentElement.clientWidth;
  const opened = [];
  for (const d of document.querySelectorAll("details")) {
    if (!d.open) opened.push(d);
    d.open = true;
  }
  // 读 scrollWidth 会强制回流，不必等下一帧
  const sw = document.documentElement.scrollWidth;
  /*
   * 容差 0，不用 `vw + 1`。
   *
   * 2026-11-30 实测踩到：顶栏最后一组下拉在 390px 下右边缘落到 391——
   * 恰好超 1px。写成 `sw > vw + 1` 那条判据就**永远抓不到它自己**，
   * 这条检查等于白写（当时确实先写了 +1，闸门对注入的变异保持全绿）。
   * `scrollWidth` / `clientWidth` 都是布局出来的整数，1px 就是真溢出，
   * 横向滚动条也真的会出现。
   */
  const wide =
    sw <= vw
      ? []
      : [...document.querySelectorAll("body *")]
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.right > vw;
          })
          .slice(0, 3)
          .map((el) => {
            const cls = (el.className ?? "").toString().split(/\s+/).filter(Boolean).slice(0, 2).join(".");
            return `${el.tagName.toLowerCase()}${cls ? "." + cls : ""} → right=${Math.round(el.getBoundingClientRect().right)}`;
          });
  for (const d of opened) d.open = false;
  return { vw, sw, openedCount: opened.length, wide };
}

/**
 * 扫「谱面排版」的全组合：3 布局 × 3 疏密 × 3 行宽 = 27。
 *
 * # 为什么全扫
 *
 * 2026-11-29 实测：现有闸门**每页只量默认状态**。而谱面有 27 种排版组合，
 * 出问题的恰好是非默认的那几个（手机 + 疏朗 + 小节约/等宽）。
 * 只测默认档 = 只测了 1/27。
 *
 * # 为什么按「真丢东西」判定
 *
 * 溢出视口**不等于** bug：`[data-score-layout]` 是 `overflow-x: auto`，
 * 小节组又 `shrink-0`（小节是原子单位，不拆散）。所以窄屏上溢出 96px
 * 是可滚动的，数据没丢。
 *
 * 真 bug 是**溢出且不可滚动**——那时内容就真的没了。
 * `collectBreakage` 里的 `inScrollableX` 是同一条判据，两处必须一致。
 */
async function scanLayoutMatrix(page) {
  const reads = {
    layout: 'select[aria-label="谱面布局"], button[title*="自然流式"]',
  };
  // 布局是按钮组（不是 select），用 title 定位
  const layoutButtons = {
    flow: "自然流式",
    barline: "小节换行",
    equal: "等宽小节",
  };

  const hasSelectors = await page.evaluate(() => ({
    density: !!document.querySelector('select[aria-label="谱面疏密"]'),
    width: !!document.querySelector('select[aria-label="谱面行宽"]'),
  }));
  if (!hasSelectors.density || !hasSelectors.width) return null;

  /*
   * 疏密 / 行宽已收进「排版」抽屉（2026-12-03）：不展开时 <details> 内的控件是
   * display:none，而 `selectOption` 要求元素可见，不打开就会一直等下去。
   * 只开包着这两个 select 的那个 details，不用「全部展开」糊过去——
   * 全开会改变版面，量到的就不是用户实际看到的几何了。
   */
  await page.evaluate(() => {
    for (const sel of ['select[aria-label="谱面疏密"]', 'select[aria-label="谱面行宽"]']) {
      const d = document.querySelector(sel)?.closest("details");
      if (d) d.open = true;
    }
  });

  const bad = [];
  let scanned = 0;

  for (const [layoutId, layoutLabel] of Object.entries(layoutButtons)) {
    const btn = page.locator("button[title]").filter({ hasText: layoutLabel }).first();
    if ((await btn.count()) === 0) continue;
    await btn.click();
    await page.waitForTimeout(120);

    for (const density of ["compact", "normal", "loose"]) {
      await page.selectOption('select[aria-label="谱面疏密"]', density);
      for (const width of ["narrow", "normal", "wide"]) {
        await page.selectOption('select[aria-label="谱面行宽"]', width);
        await page.waitForTimeout(200);
        scanned += 1;

        const problems = await page.evaluate(collectBreakage);
        const n = countProblems(problems);
        if (n > 0) {
          bad.push({ layout: layoutId, density, width, n, sample: problems });
        }
      }
    }
  }
  return { scanned, bad };
}

/** 把一次检查结果压成「问题总数」，供自测断言。 */
export function countProblems(problems) {
  return Object.values(problems).reduce((n, arr) => n + arr.length, 0);
}

function report(problems, label) {
  const total = countProblems(problems);
  if (total === 0) {
    console.log(`  ✓ ${label}：无几何断裂`);
    return 0;
  }
  console.log(`  ✗ ${label}：${total} 处`);
  for (const [k, arr] of Object.entries(problems)) {
    for (const p of arr.slice(0, 4)) {
      const detail = Object.entries(p)
        .filter(([kk]) => kk !== "el" && kk !== "a" && kk !== "b" && kk !== "by")
        .map(([kk, vv]) => `${kk}=${vv}`)
        .join(" ");
      const who =
        k === "covered" ? `${p.a} ⨯ ${p.b}` : k === "clipped" ? `${p.el} ← ${p.by}` : p.el;
      console.log(`    · [${k}] ${who}  ${detail}`);
    }
    if (arr.length > 4) console.log(`    … 另有 ${arr.length - 4} 处同类`);
  }
  return total;
}

async function main() {
  const args = process.argv.slice(2);
  const urlIdx = args.indexOf("--url");
  const base = urlIdx >= 0 && args[urlIdx + 1] ? args[urlIdx + 1] : "http://localhost:3000";
  const root = base.replace(/\/$/, "");

  const browser = await chromium.launch();
  let total = 0;
  try {
    for (const [kind, viewport] of Object.entries(VIEWPORTS)) {
      console.log(`\n${kind}（${viewport.width}×${viewport.height}）`);
      const ctx = await browser.newContext({ viewport });
      const page = await ctx.newPage();
      for (const pageDef of PAGES) {
        const url = `${root}${pageDef.path}`;
        try {
          await page.goto(url, { waitUntil: "networkidle", timeout: 45_000 });
        } catch (err) {
          console.log(`  ⚠ ${pageDef.name}：打不开（${err.message.split("\n")[0]}）`);
          continue;
        }
        // 等 `ty-rise` 入场动画（0.5s）结束再量，避免量到动画中间态
        await page.waitForTimeout(700);
        const problems = await page.evaluate(collectBreakage);
        total += report(problems, `${kind}/${pageDef.name}`);

        // 折叠内容展开后再量一次：折叠态是主检查的盲区（见 collectExpandedOverflow）
        const expanded = await page.evaluate(collectExpandedOverflow);
        if (expanded.sw > expanded.vw) {
          console.log(
            `  ✗ ${kind}/${pageDef.name} 展开 details：视口 ${expanded.vw}px 被顶到 ${expanded.sw}px（展开 ${expanded.openedCount} 处）`,
          );
          for (const w of expanded.wide) console.log(`    · ${w}`);
          total += 1;
        } else {
          console.log(
            `  ✓ ${kind}/${pageDef.name} 展开 details：${expanded.openedCount} 处，视口未被顶宽`,
          );
        }

        /*
         * 工作台额外扫「谱面排版」全组合（27 种）。
         *
         * 只在有谱面时才做——空谱下选择器不渲染，`scanLayoutMatrix` 会返回 null。
         * 先载入一首示例把选择器带出来。
         */
        if (pageDef.name === "home") {
          const hasScore = await page.evaluate(
            () => document.querySelectorAll("[data-note-column]").length > 0,
          );
          if (!hasScore) {
            const example = page.getByRole("button", { name: "沧海一声笑" });
            if ((await example.count()) > 0) {
              await example.first().click();
              await page.waitForTimeout(1200);
            }
          }
          const matrix = await scanLayoutMatrix(page);
          if (matrix) {
            const { scanned, bad } = matrix;
            if (bad.length === 0) {
              console.log(`  ✓ ${kind}/home 排版全组合：${scanned} 种全过`);
            } else {
              console.log(`  ✗ ${kind}/home 排版全组合：${scanned} 种里 ${bad.length} 种出问题`);
              for (const x of bad.slice(0, 5)) {
                const first = Object.entries(x.sample).find(([, arr]) => arr.length > 0);
                console.log(
                  `    · ${x.layout}/${x.density}/${x.width} → ${first?.[0]} ${first?.[1].length} 处`,
                );
              }
              total += bad.length;
            }
          }
        }
      }
      await ctx.close();
    }
  } finally {
    await browser.close();
  }

  if (total > 0) {
    console.log(`\n✗ 共 ${total} 处几何断裂。`);
    console.log(
      "这类问题不会让任何单元测试变红（它们不违反密度或对比度规则），" +
        "但用户看到的就是「错位」和「被裁掉」。修完再跑一遍。",
    );
    return 1;
  }
  console.log("\n✓ 版面几何：全部通过");
  return 0;
}

/**
 * 变异验证：往页面里注入已知缺陷，确认检测器能抓到。
 *
 * 不做这一步的闸门是假的——它在「当前页面恰好没问题」和「检测逻辑失效」
 * 两种情况下输出完全一样。
 */
async function selfTest() {
  const browser = await chromium.launch();
  let bad = 0;
  const expect = (ok, label) => {
    console.log(`${ok ? "✓" : "✗"} ${label}`);
    if (!ok) bad += 1;
  };
  try {
    const ctx = await browser.newContext({ viewport: VIEWPORTS.desktop });
    const page = await ctx.newPage();
    const root = process.argv.includes("--url")
      ? process.argv[process.argv.indexOf("--url") + 1].replace(/\/$/, "")
      : "http://localhost:3000";
    await page.goto(root + "/", { waitUntil: "networkidle", timeout: 45_000 });
    await page.waitForTimeout(800);

    // 基线必须先干净，否则「抓到」可能只是原本就红
    const baseline = await page.evaluate(collectBreakage);
    // 基线不干净时打印明细：只报「1 处」无法定位，CI 上又复现不了（字体/平台差异）。
    if (countProblems(baseline) > 0) {
      console.log("基线明细:", JSON.stringify(baseline, null, 1));
    }
    expect(countProblems(baseline) === 0, `基线干净（当前 ${countProblems(baseline)} 处）`);

    // ① 横向溢出
    const overflow = await page.evaluate(() => {
      const d = document.createElement("div");
      d.id = "__mut_overflow";
      d.style.cssText = "width:3000px;height:30px";
      d.textContent = "超宽";
      document.querySelector("main").appendChild(d);
      return document.querySelectorAll("#__mut_overflow").length;
    });
    expect(overflow === 1, "变异 ① 已注入超宽元素");
    const afterOverflow = await page.evaluate(collectBreakage);
    expect(
      afterOverflow.overflow.length > 0,
      `变异 ① 超宽被检出（${afterOverflow.overflow.length} 处）`,
    );

    // ② 被父容器裁剪
    await page.evaluate(() => {
      document.getElementById("__mut_overflow")?.remove();
      const box = document.createElement("div");
      box.id = "__mut_box";
      box.style.cssText = "overflow:hidden;width:80px;height:24px";
      const inner = document.createElement("span");
      inner.id = "__mut_inner";
      inner.style.cssText = "width:300px;display:inline-block";
      inner.textContent = "被裁掉的文字";
      box.appendChild(inner);
      document.querySelector("main").appendChild(box);
    });
    const afterClip = await page.evaluate(collectBreakage);
    expect(afterClip.clipped.length > 0, `变异 ② 裁剪被检出（${afterClip.clipped.length} 处）`);

    /*
     * ②b 可滚动容器**不该**被判裁剪（反向验证）。
     *
     * 2026-11-29 实测踩到：把 `overflow-x: auto` 的祖先也当成裁剪者，
     * 手机端「小节换行 + 疏朗」被报 13 处假红——那个容器本来能滚过去。
     * 这条变异守的是另一半：同样的内容放在 `auto` 容器里必须是**绿**的。
     */
    await page.evaluate(() => {
      document.getElementById("__mut_box")?.remove();
      const box = document.createElement("div");
      box.id = "__mut_scroll";
      box.style.cssText = "overflow-x:auto;width:80px;height:24px";
      const inner = document.createElement("span");
      inner.id = "__mut_scroll_inner";
      inner.style.cssText = "width:300px;display:inline-block;white-space:nowrap";
      inner.textContent = "可横向滚动的长内容";
      box.appendChild(inner);
      document.querySelector("main").appendChild(box);
    });
    const afterScroll = await page.evaluate(collectBreakage);
    expect(
      afterScroll.clipped.length === 0 && afterScroll.overflow.length === 0,
      `变异 ②b 可滚动容器不算断裂（clipped=${afterScroll.clipped.length} overflow=${afterScroll.overflow.length}）`,
    );
    await page.evaluate(() => document.getElementById("__mut_scroll")?.remove());

    // ③ 交互目标重叠
    await page.evaluate(() => {
      document.getElementById("__mut_box")?.remove();
      const mk = (id, top) => {
        const b = document.createElement("button");
        b.id = id;
        b.textContent = "重叠按钮";
        b.style.cssText = `position:absolute;left:80px;top:${top}px;z-index:60`;
        document.body.appendChild(b);
      };
      mk("__mut_a", 300);
      mk("__mut_b", 310);
    });
    const afterCover = await page.evaluate(collectBreakage);
    expect(afterCover.covered.length > 0, `变异 ③ 重叠被检出（${afterCover.covered.length} 处）`);

    // ④ 文字溢出容器
    await page.evaluate(() => {
      document.getElementById("__mut_a")?.remove();
      document.getElementById("__mut_b")?.remove();
      const s = document.createElement("span");
      s.id = "__mut_text";
      s.style.cssText = "display:block;overflow:hidden;white-space:nowrap;width:40px";
      s.textContent = "这里是一段一定会溢出的长文字";
      document.querySelector("main").appendChild(s);
    });
    const afterText = await page.evaluate(collectBreakage);
    expect(afterText.textOverflow.length > 0, `变异 ④ 文字溢出被检出（${afterText.textOverflow.length} 处）`);

    // ⑤ 清理后应恢复干净（证明不是一注入就永久红）
    await page.evaluate(() => {
      for (const id of ["__mut_overflow", "__mut_box", "__mut_inner", "__mut_a", "__mut_b", "__mut_text"]) {
        document.getElementById(id)?.remove();
      }
    });
    const afterClean = await page.evaluate(collectBreakage);
    expect(countProblems(afterClean) === 0, `清理后恢复干净（${countProblems(afterClean)} 处）`);

    // ⑥ 阈值：边缘接触不算重叠（防误报）
    //
    // 第一版这条变异把第二个按钮的 top 设成 +1px，结果两个 24px 高的按钮
    // 实际重叠 23px——**检测器报重叠是对的，是我的变异造错了**。
    // 真正的"边缘接触"要让 bottom 精确等于下一个的 top。
    const touch = await page.evaluate(() => {
      const first = document.createElement("button");
      first.id = "__mut_c";
      first.textContent = "上";
      first.style.cssText = "position:absolute;left:80px;top:500px;height:30px";
      document.body.appendChild(first);
      const r1 = first.getBoundingClientRect();

      const second = document.createElement("button");
      second.id = "__mut_d";
      second.textContent = "下";
      // 紧贴上一个的底边，间隙 0（接触但不重叠）
      second.style.cssText = `position:absolute;left:80px;top:${r1.bottom}px;height:30px`;
      document.body.appendChild(second);
      const r2 = second.getBoundingClientRect();
      return { gap: Math.round(r2.top - r1.bottom) };
    });
    const afterTouch = await page.evaluate(collectBreakage);
    expect(
      countProblems(afterTouch) === 0,
      `边缘接触（间隙 ${touch.gap}px）不算重叠（${countProblems(afterTouch)} 处）`,
    );

    /*
     * ⑦ 展开 details 后才顶宽，要被抓到；收起时必须是绿的。
     *
     * 这条守的是「折叠内容」这个盲区：主检查跳过折叠的 `<details>`，如果
     * 展开后的溢出检测没生效，下面第一句会 FAIL；如果它连**收起**状态都
     * 报，第二句 FAIL——两个方向都钉住，避免又造出一个恒红的假闸门。
     */
    await page.evaluate(() => {
      document.getElementById("__mut_c")?.remove();
      document.getElementById("__mut_d")?.remove();
      const d = document.createElement("details");
      d.id = "__mut_details";
      const sum = document.createElement("summary");
      sum.textContent = "变异：折叠里的超宽";
      const inner = document.createElement("div");
      inner.style.cssText = "width:3000px;height:20px";
      inner.textContent = "宽";
      d.append(sum, inner);
      document.querySelector("main").appendChild(d);
    });
    const closed = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      vw: document.documentElement.clientWidth,
    }));
    expect(closed.sw <= closed.vw, `变异 ⑦ 折叠态不顶宽（${closed.sw}/${closed.vw}）`);
    const opened = await page.evaluate(collectExpandedOverflow);
    expect(
      opened.sw > opened.vw && opened.wide.length > 0,
      `变异 ⑦ 展开后才顶宽被检出（${opened.sw}/${opened.vw}，命中 ${opened.wide.length} 个）`,
    );
    await page.evaluate(() => document.getElementById("__mut_details")?.remove());
    const restored = await page.evaluate(collectExpandedOverflow);
    expect(restored.sw <= restored.vw, `变异 ⑦ 清理后恢复（${restored.sw}/${restored.vw}）`);

    await ctx.close();
  } finally {
    await browser.close();
  }
  console.log(`\n--self-test: ${bad === 0 ? "PASS" : `FAIL ${bad}`}`);
  return bad === 0 ? 0 : 1;
}

if (process.argv.includes("--self-test")) {
  process.exit(await selfTest());
}

process.exit(await main());
