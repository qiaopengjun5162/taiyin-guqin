#!/usr/bin/env node
/**
 * 跨平台字形度量闸门（AC-6）。
 *
 * 用法：
 *   node scripts/verify-ime-render.mjs                  # 基线报告（M0 不判红）
 *   node scripts/verify-ime-render.mjs --strict         # 溢出/失败即红（M3 起用）
 *   node scripts/verify-ime-render.mjs --json out.json  # 双端输出 JSON 以便比对
 *   node scripts/verify-ime-render.mjs --url http://127.0.0.1:3000/  # 在真实页面上量
 *   node scripts/verify-ime-render.mjs --compare a.json b.json       # 比对两端读数
 *   node scripts/verify-ime-render.mjs --self-test      # 变异验证闸门自身
 *
 * 判据：
 *   - 对黄金集每个合法谱字，先按渲染决策判走字体（Font）还是 SVG 降级（Svg）；
 *   - 真浏览器 + 真字体渲染「字体分支交给字体的文本」，量块宽（em）；
 *   - 走 Font 却 >1.05em 记「溢出」；走 Svg 的样本记 fontOverflow 作为降级依据佐证；
 *   - 两端（macOS / CI Linux）分别输出 JSON，再比对 surface 与 overflow 是否一致。
 *
 * M0 阶段核心层尚无 `ime_render_plan`，决策暂按前端 `JianziBlock` 的 `needsSvg`
 * 规则副本（两类条件）；M1 导出 `ime_render_plan` 后本脚本自动切读核心计划。
 */
import { createRequire } from "node:module";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { arch, platform } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const GOLDEN_PATH = join(HERE, "fixtures/ime-golden.json");
const FONT_PATH = join(ROOT, "apps/web/public/fonts/WangJiJianZiPuKaiTi.ttf");
const WASM_DIR = join(ROOT, "apps/web/wasm");

/** 与 scripts/measure-jianzi-block.mjs 的合格判据一致：≤1.05em 视为整字方块。 */
export const OVERFLOW_EM = 1.05;
const FONT_SIZE = 100;
const RENDER_FONT =
  '"WangJiJianZiPuKaiTi", "KaiTi", "STKaiti", "Ma Shan Zheng", "Noto Serif SC", serif';

/** 前端 `JianziBlock.needsSvg` 的现行两类降级判据（M0 基线副本，M3 后由核心计划替代）。 */
export function decideSurface(state) {
  const ra = state.rightAction ?? "";
  const hui = state.hui ?? "";
  if (hui === "十三" && state.fen !== null && state.fen !== undefined) {
    return { surface: "Svg", reason: "Hui13WithFen" };
  }
  if (Boolean(state.slide) && (ra === "抹" || ra === "木")) {
    return { surface: "Svg", reason: "MoWithSlide" };
  }
  return { surface: "Font", reason: "Default" };
}

/**
 * 纯函数评估器：输入黄金集与决策/度量函数，输出逐条结果、溢出数与失败明细。
 * 度量函数抛错或返回非法数值都算失败（不静默吞掉）。
 */
export function evaluateRender(entries, { decide, measure, overflowEm = OVERFLOW_EM }) {
  const rows = [];
  const failures = [];
  for (const entry of entries) {
    let decision;
    try {
      decision = decide(entry.state);
    } catch (err) {
      failures.push({ id: entry.id, reason: `决策抛错：${err instanceof Error ? err.message : err}` });
      continue;
    }
    const surface = decision?.surface;
    const reason = decision?.reason;
    if (surface !== "Font" && surface !== "Svg") {
      failures.push({ id: entry.id, reason: `决策 surface 非法：${JSON.stringify(surface)}` });
      continue;
    }
    if (typeof reason !== "string" || !reason) {
      failures.push({ id: entry.id, reason: `决策缺少 reason（surface=${surface}）` });
      continue;
    }
    let em;
    try {
      em = measure(entry, decision);
    } catch (err) {
      failures.push({ id: entry.id, reason: `度量抛错：${err instanceof Error ? err.message : err}` });
      continue;
    }
    if (typeof em !== "number" || !Number.isFinite(em) || em <= 0) {
      failures.push({ id: entry.id, reason: `度量返回非法宽度：${JSON.stringify(em)}` });
      continue;
    }
    const rounded = Math.round(em * 1000) / 1000;
    const fontOverflow = rounded > overflowEm;
    rows.push({
      id: entry.id,
      text: entry.text,
      surface,
      reason,
      em: rounded,
      overflow: surface === "Font" && fontOverflow,
      fontOverflow,
    });
  }
  const fontCount = rows.filter((r) => r.surface === "Font").length;
  const svgRows = rows.filter((r) => r.surface === "Svg");
  return {
    rows,
    failures,
    total: entries.length,
    evaluated: rows.length,
    fontCount,
    svgCount: svgRows.length,
    overflowCount: rows.filter((r) => r.overflow).length,
    svgFontOverflowCount: svgRows.filter((r) => r.fontOverflow).length,
    overflowEm,
  };
}

/** 比对两端 JSON：按 id 对齐，surface 与 overflow 必须逐条一致。 */
export function compareRuns(a, b) {
  const mapA = new Map((a?.entries ?? []).map((e) => [e.id, e]));
  const mapB = new Map((b?.entries ?? []).map((e) => [e.id, e]));
  const ids = [...new Set([...mapA.keys(), ...mapB.keys()])].sort();
  const mismatches = [];
  let consistent = 0;
  for (const id of ids) {
    const ea = mapA.get(id);
    const eb = mapB.get(id);
    if (!ea) {
      mismatches.push({ id, reason: "仅 B 端有该样本" });
      continue;
    }
    if (!eb) {
      mismatches.push({ id, reason: "仅 A 端有该样本" });
      continue;
    }
    if (ea.surface !== eb.surface) {
      mismatches.push({ id, reason: `surface 不一致：${ea.surface} vs ${eb.surface}` });
      continue;
    }
    if (Boolean(ea.overflow) !== Boolean(eb.overflow)) {
      mismatches.push({
        id,
        reason: `overflow 不一致：${ea.overflow}(${ea.em}em) vs ${eb.overflow}(${eb.em}em)`,
      });
      continue;
    }
    consistent++;
  }
  const total = ids.length;
  return {
    consistent,
    total,
    rate: total ? consistent / total : 1,
    mismatches,
  };
}

function selfTest() {
  let bad = 0;
  const assert = (name, cond) => {
    if (cond) console.log(`ok   self-test: ${name}`);
    else {
      bad++;
      console.error(`FAIL self-test: ${name}`);
    }
  };

  const fontEntry = {
    id: "S-001",
    state: {
      toneType: "按", leftFinger: "大", hui: "九", fen: "六分",
      slide: null, rightAction: "勹", stringNumber: "四",
    },
  };
  const slideMo = {
    id: "S-002",
    state: {
      toneType: "按", leftFinger: "大", hui: "九", fen: "六分",
      slide: "绰", rightAction: "木", stringNumber: "四",
    },
  };
  const hui13 = {
    id: "S-003",
    state: {
      toneType: "按", leftFinger: "大", hui: "十三", fen: "六分",
      slide: null, rightAction: "勹", stringNumber: "四",
    },
  };

  // 1. 规则真值表：两类 Svg、其余 Font（含旧存档 slide=undefined、十三无分位）
  assert(
    "决策真值表（十三+分位 / 抹+走手 / 其余字体）",
    decideSurface(fontEntry.state).surface === "Font" &&
      decideSurface(slideMo.state).reason === "MoWithSlide" &&
      decideSurface(hui13.state).reason === "Hui13WithFen" &&
      decideSurface({ ...hui13.state, fen: null }).surface === "Font" &&
      decideSurface({ ...slideMo.state, slide: undefined }).surface === "Font" &&
      decideSurface({ ...slideMo.state, rightAction: "勹" }).surface === "Font",
  );

  // 2. 全部合格且无溢出 → 不误报
  const ok = evaluateRender([fontEntry, slideMo, hui13], {
    decide: decideSurface,
    measure: (e) => (e.id === "S-001" ? 1 : 1.5),
  });
  assert(
    "合格样本不误报",
    ok.failures.length === 0 && ok.overflowCount === 0 &&
      ok.fontCount === 1 && ok.svgCount === 2 && ok.svgFontOverflowCount === 2,
  );

  // 3. Font 样本超 1.05em → 必须计入溢出
  const over = evaluateRender([fontEntry], {
    decide: decideSurface,
    measure: () => 1.5,
  });
  assert("字体表面溢宽被计数", over.overflowCount === 1 && over.rows[0].overflow === true);

  // 4. Svg 样本字体再宽也不计 overflow（只记 fontOverflow 佐证）
  const svgOnly = evaluateRender([slideMo], {
    decide: decideSurface,
    measure: () => 2.0,
  });
  assert(
    "Svg 样本不计字体溢出",
    svgOnly.overflowCount === 0 && svgOnly.svgFontOverflowCount === 1,
  );

  // 5. 度量抛错 → 记录失败，不静默通过
  const thrown = evaluateRender([fontEntry], {
    decide: decideSurface,
    measure: () => {
      throw new Error("font not ready");
    },
  });
  assert(
    "度量异常被识别",
    thrown.failures.length === 1 && thrown.failures[0].reason.includes("font not ready"),
  );

  // 6. 决策缺 reason → 必须失败
  const missing = evaluateRender([fontEntry], {
    decide: () => ({ surface: "Font" }),
    measure: () => 1,
  });
  assert("决策缺 reason 被识别", missing.failures.length === 1 && missing.evaluated === 0);

  // 7. 双端比对：相同一致；surface 或 overflow 不同必须报不一致
  const runA = {
    entries: [
      { id: "A", surface: "Font", overflow: false, em: 1 },
      { id: "B", surface: "Svg", overflow: false, em: 1.5 },
    ],
  };
  const same = compareRuns(runA, runA);
  const surfDiff = compareRuns(runA, {
    entries: [
      { id: "A", surface: "Svg", overflow: false, em: 1 },
      { id: "B", surface: "Svg", overflow: false, em: 1.5 },
    ],
  });
  const overDiff = compareRuns(runA, {
    entries: [
      { id: "A", surface: "Font", overflow: true, em: 1.2 },
      { id: "B", surface: "Svg", overflow: false, em: 1.5 },
    ],
  });
  assert(
    "双端比对识别 surface / overflow 漂移",
    same.rate === 1 &&
      surfDiff.rate === 0.5 &&
      overDiff.rate === 0.5 &&
      overDiff.mismatches[0].reason.includes("overflow"),
  );

  if (bad) {
    console.error(`\n✗ self-test ${bad} 项失败——闸门自己不可信`);
    process.exit(1);
  }
  console.log("\n✓ self-test 7 项全过");
}

function parseArgs(argv) {
  const valueOf = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : null);
  const cmpIdx = argv.indexOf("--compare");
  return {
    strict: argv.includes("--strict"),
    selfTest: argv.includes("--self-test"),
    json: valueOf("--json"),
    url: valueOf("--url"),
    compare: cmpIdx >= 0 ? argv.slice(cmpIdx + 1, cmpIdx + 3) : null,
  };
}

const HTML_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}

function blockStyle() {
  return [
    "position:relative",
    "display:inline-flex",
    "justify-content:center",
    "align-items:center",
    `min-width:${FONT_SIZE}px`,
    `height:${Math.round(FONT_SIZE * 1.3)}px`,
    `font-family:${RENDER_FONT}`,
    `font-size:${FONT_SIZE}px`,
    "color:#1c1b1a",
    "font-variant-ligatures:common-ligatures",
    'font-feature-settings:"liga" on, "clig" on',
    "line-height:1",
    "text-decoration:none",
  ].join(";");
}

function offlineHtml(texts) {
  const rows = texts
    .map(
      (t, i) =>
        `<div class="row"><div class="block" data-jianzi-block="">` +
        `<span class="t" id="m${i}">${escapeHtml(t)}</span></div></div>`,
    )
    .join("\n");
  return `<!doctype html><meta charset="utf-8">
<style>
@font-face{font-family:TJ;src:url(data:font/ttf;base64,${FONT_B64}) format("truetype");}
body{font-family:TJ;font-size:${FONT_SIZE}px;margin:0;padding:0;background:#fff;color:#111}
.row{margin:0;white-space:nowrap;width:max-content}
.block{${blockStyle().replace(/font-family:[^;]+;/, "font-family:TJ;")}}
span.t{display:inline-block;white-space:nowrap}
</style>
<body>${rows}</body>`;
}

let FONT_B64 = "";
if (existsSync(FONT_PATH)) {
  FONT_B64 = readFileSync(FONT_PATH).toString("base64");
}

async function measureWithBrowser(entries, fontTexts, { url } = {}) {
  if (!existsSync(FONT_PATH)) {
    throw new Error(`找不到字体：${FONT_PATH}`);
  }
  if (!existsSync(join(WASM_DIR, "taiyin_core.js"))) {
    throw new Error("找不到 apps/web/wasm/taiyin_core.js；先跑 just build-wasm");
  }
  const require = createRequire(import.meta.url);
  let chromium;
  try {
    ({ chromium } = require("playwright"));
  } catch {
    throw new Error("缺少 playwright 依赖；先 pnpm install，并跑 pnpm exec playwright install chromium");
  }
  const browser = await chromium.launch({ args: ["--no-proxy-server"] });
  try {
    const page = await browser.newPage();
    let fontLoaded = false;
    if (url) {
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await page.evaluate(() => document.fonts.ready);
      fontLoaded = await page.evaluate(async () => {
        const face = [...document.fonts].some((f) => f.family.includes("WangJiJianZiPuKaiTi"));
        if (!face) return false;
        try {
          await document.fonts.load(`100px "WangJiJianZiPuKaiTi"`, "大九勾四");
        } catch {
          return false;
        }
        return document.fonts.check(`100px "WangJiJianZiPuKaiTi"`);
      });
      await page.evaluate(({ texts, style }) => {
        const host = document.createElement("div");
        host.id = "__ime-render-host";
        host.style.cssText = "position:fixed;left:-100000px;top:0;width:max-content;";
        texts.forEach((t, i) => {
          const row = document.createElement("div");
          row.style.cssText = "white-space:nowrap;width:max-content;";
          const block = document.createElement("div");
          block.setAttribute("data-jianzi-block", "");
          block.style.cssText = style;
          const span = document.createElement("span");
          span.id = `__ime-m${i}`;
          span.style.cssText = "display:inline-block;white-space:nowrap;";
          span.textContent = t;
          block.appendChild(span);
          row.appendChild(block);
          host.appendChild(row);
        });
        document.body.appendChild(host);
      }, { texts: fontTexts, style: blockStyle() });
    } else {
      await page.setContent(offlineHtml(fontTexts));
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(300);
      fontLoaded = await page.evaluate(() => document.fonts.check("100px TJ"));
    }
    const prefix = url ? "__ime-m" : "m";
    const widths = [];
    for (let i = 0; i < fontTexts.length; i++) {
      const width = await page.evaluate(
        (id) => {
          const el = document.getElementById(id);
          return el ? el.getBoundingClientRect().width : null;
        },
        `${prefix}${i}`,
      );
      widths.push(width === null ? null : width / FONT_SIZE);
    }
    return { fontLoaded, widths };
  } finally {
    await browser.close();
  }
}

function loadWasm() {
  if (!existsSync(join(WASM_DIR, "taiyin_core.js"))) {
    console.error("✗ 找不到 apps/web/wasm/taiyin_core.js；先跑 just build-wasm");
    process.exit(2);
  }
  return (async () => {
    const mod = await import(pathToFileURL(join(WASM_DIR, "taiyin_core.js")).href);
    await mod.default({ module_or_path: readFileSync(join(WASM_DIR, "taiyin_core_bg.wasm")) });
    return mod;
  })();
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.selfTest) {
    selfTest();
    return 0;
  }
  if (args.compare) {
    const [aPath, bPath] = args.compare;
    if (!aPath || !bPath) {
      console.error("用法：node scripts/verify-ime-render.mjs --compare a.json b.json");
      return 2;
    }
    const a = JSON.parse(readFileSync(resolve(process.cwd(), aPath), "utf8"));
    const b = JSON.parse(readFileSync(resolve(process.cwd(), bPath), "utf8"));
    const result = compareRuns(a, b);
    console.log(`比对：${aPath} ↔ ${bPath}`);
    console.log(`两端判定一致率：${(result.rate * 100).toFixed(1)}% (${result.consistent}/${result.total})`);
    if (result.mismatches.length > 0) {
      console.log(`\n不一致明细（前 20 条，共 ${result.mismatches.length} 条）：`);
      for (const m of result.mismatches.slice(0, 20)) {
        console.log(`  ${m.id} ${m.reason}`);
      }
    }
    if (result.mismatches.length === 0) {
      console.log("\n✓ 两端判定一致");
      return 0;
    }
    if (args.strict) {
      console.error("\n✗ 严格模式：两端判定不一致");
      return 1;
    }
    console.log("\n基线比对完成（不判红；M3 起加 --strict 硬判红）");
    return 0;
  }

  if (!existsSync(GOLDEN_PATH)) {
    console.error(`✗ 找不到黄金集：${GOLDEN_PATH}`);
    return 2;
  }
  const golden = JSON.parse(readFileSync(GOLDEN_PATH, "utf8"));
  const mod = await loadWasm();
  const hasPlan = typeof mod.ime_render_plan === "function";
  const decode = (raw) => JSON.parse(raw);
  const fontTexts = golden.valid.map((entry) => {
    const state = entry.state.toneType === "泛" ? { ...entry.state, toneType: null } : entry.state;
    return decode(mod.jianzi_to_text(JSON.stringify({ state })));
  });

  let measured;
  try {
    measured = await measureWithBrowser(golden.valid, fontTexts, { url: args.url });
  } catch (err) {
    console.error(`✗ 浏览器度量失败：${err instanceof Error ? err.message : err}`);
    return 2;
  }

  const decide = hasPlan
    ? (state) => {
        const out = decode(mod.ime_render_plan(JSON.stringify({ state })));
        if (!out.ok) throw new Error(`ime_render_plan 被拒：${out.error?.code} ${out.error?.message}`);
        return out.plan;
      }
    : decideSurface;

  const byId = new Map(golden.valid.map((entry, i) => [entry.id, measured.widths[i]]));
  const result = evaluateRender(golden.valid, {
    decide,
    measure: (entry) => {
      const em = byId.get(entry.id);
      if (em === null || em === undefined) throw new Error("页面未找到对应测量节点");
      return em;
    },
  });

  const modeLabel = hasPlan ? "核心 render_plan" : "基线报告（前端 needsSvg 规则副本，M0 不判红）";
  console.log(`模式：${modeLabel}`);
  console.log(`字体：${FONT_PATH}`);
  console.log(`页面：${args.url ?? "离线真 DOM（与 JianziBlock 同结构同字体）"}`);
  console.log(`字体加载：${measured.fontLoaded ? "成功" : "失败"}`);
  console.log(`黄金集合法样本：${golden.valid.length} 条`);
  console.log(`判定：Font ${result.fontCount} 条 / Svg ${result.svgCount} 条`);
  console.log(`字体表面溢宽（>${result.overflowEm}em）：${result.overflowCount} 条`);
  console.log(`Svg 样本字体宽佐证（>阈值）：${result.svgFontOverflowCount}/${result.svgCount} 条`);
  console.log(`度量失败：${result.failures.length} 条`);

  const wide = result.rows.filter((r) => r.overflow || r.fontOverflow);
  if (wide.length > 0) {
    console.log("\n宽样本明细：");
    for (const r of wide.slice(0, 20)) {
      console.log(`  ${r.id}「${r.text}」 ${r.em}em surface=${r.surface}(${r.reason}) overflow=${r.overflow}`);
    }
  }
  if (result.failures.length > 0) {
    console.log("\n失败明细：");
    for (const f of result.failures.slice(0, 20)) {
      console.log(`  ${f.id} ${f.reason}`);
    }
  }

  if (args.json) {
    const outPath = resolve(process.cwd(), args.json);
    mkdirSync(dirname(outPath), { recursive: true });
    const payload = {
      version: 1,
      generatedAt: new Date().toISOString(),
      platform: platform(),
      arch: arch(),
      decisionSource: hasPlan ? "core-render-plan" : "frontend-needsSvg",
      fontLoaded: measured.fontLoaded,
      overflowEm: result.overflowEm,
      total: result.total,
      evaluated: result.evaluated,
      fontCount: result.fontCount,
      svgCount: result.svgCount,
      overflowCount: result.overflowCount,
      svgFontOverflowCount: result.svgFontOverflowCount,
      failures: result.failures,
      entries: result.rows,
    };
    writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`);
    console.log(`\n已写出：${outPath}`);
  }

  const pass =
    measured.fontLoaded &&
    result.failures.length === 0 &&
    result.evaluated === result.total &&
    result.overflowCount === 0;

  if (pass) {
    console.log("\n✓ 跨平台字形度量通过");
    return 0;
  }
  if (args.strict) {
    console.error("\n✗ 严格模式：字体加载失败、度量失败或存在溢宽");
    return 1;
  }
  console.log("\n基线报告完成（M0 不判红；M3 起加 --strict 硬判红）");
  return 0;
}

process.exit(await main());