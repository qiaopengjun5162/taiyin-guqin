#!/usr/bin/env node
/**
 * SVG 路径结构自检 —— 减字降级路径里的「碎屑 / 断笔 / 空笔画」必须在构建期判红。
 *
 * # 为什么需要它（吸收自 Astigmo，docs/architecture/borrowings.md 四之六）
 *
 * 没有字体字形时，减字降级成手写 SVG 路径：`apps/web/src/lib/svg-paths.ts`（由
 * `scripts/extract-svg-paths.py` 从字体轮廓抽出，`merge-ancient-paths.py` 再换入
 * 清代刻本字形）与它的上游 `svg-paths.qiji.ts`。
 *
 * 渲染健康闸门（`verify-ime-render.mjs`）量的是 em 宽、高与占位判定 —— 它量得出
 * 「这个字有多宽」，**量不出「高度对、里面是碎的」**。Andrew Healey 给他的散光字体
 * 打分时用了神经网络，但罚项里最朴素的三条（碎屑、断笔、退化线段）不需要模型：
 * 它们是对路径数据本身可判定的，在构建期就能查。
 *
 * 所以这里查的**不是**「好不好看」（那要人看），而是「这个形状还成不成形」。
 *
 * # 判据（逐文件，全部可机核）
 *
 * 1. 可解析  `d:` 出现次数 == 解析出的条数（少解析 = 生成格式变了、正则没跟上，
 *            必须吵，不能静默漏检）；键不重复；每条都有 d 与 bbox。
 * 2. 词法    只用绝对命令 M/H/V/Q/L/Z 与有限十进制数。别的字母都会以命令的形式露头：
 *            `NaN` → N、`Infinity` → I、科学计数法 `1e3` → e，全是「不支持的命令」。
 * 3. 断笔    每条 M 子路径都以 Z 闭合（M 数 == Z 数）。
 * 4. 碎屑    每条子路径最大边 ≥ 1 单位、|鞋带面积| ≥ 1 平方单位（UPEM=1000）。
 *            实测基线：最短边 4.00、最小面积 2.00（两个文件同值）。
 * 5. bbox    非 null、有序（xMax>xMin、yMax>yMin）。
 * 6. bbox 对账  声明 bbox 与控制点外包框逐边差 ≤ 2 单位。
 *            实测最大 1.71（mod_ji：比控制点外包内缩 1.71，因声明框取的是真曲线极值）；
 *            rh_gou / rh_tuo / rh_zhai 三个是 bbox 取整外扩 1.00。两边都留在这条容差内。
 *            这条抓的是「bbox 整个写错」（例如把 xMax 500 写成 550），不是舍入。
 * 7. 量纲    |坐标| ≤ 2×UPEM，且导出的 UPEM 常量 = 1000（防 em 与 font units 混用）。
 *
 * # 用法
 *
 *   node scripts/verify-svg-structure.mjs
 *   node scripts/verify-svg-structure.mjs --self-test   # 10 条变异，逐条必须被抓
 *
 * 退出码 0 = 结构健康；1 = 有判据被破坏，或自测里某条变异没被抓到。
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const FILES = [
  { rel: "apps/web/src/lib/svg-paths.ts", varName: "SVG_PATHS", upemName: "FONT_UPEM" },
  { rel: "apps/web/src/lib/svg-paths.qiji.ts", varName: "ANCIENT_PATHS", upemName: "ANCIENT_UPEM" },
];

const ALLOWED_CMDS = new Set(["M", "H", "V", "Q", "L", "Z"]);
const MIN_SPAN = 1;
const MIN_AREA = 1;
const BBOX_TOL = 2;
const UPEM_EXPECTED = 1000;
const COORD_LIMIT = 2 * UPEM_EXPECTED;

const entryRe = /"([^"]+)"\s*:\s*\{\s*d:\s*"([^"]*)",\s*bbox:\s*(null|\{[^}]*\})\s*\}/g;

/** 从源文件文本里抽出条目、UPEM 与 `d:` 键数（纯函数，自测直接喂变异文本）。 */
function parse(text, { varName, upemName }) {
  const decl = text.search(new RegExp(`export const ${varName}\\b`));
  if (decl < 0) return { entries: [], upem: null, dKeyCount: 0, error: `找不到 export const ${varName}` };
  const open = text.indexOf("{", decl);
  const end = text.indexOf("};", open);
  if (open < 0 || end < 0) return { entries: [], upem: null, dKeyCount: 0, error: `${varName} 对象字面量没闭合` };
  const body = text.slice(open + 1, end);
  const entries = [];
  entryRe.lastIndex = 0;
  let m;
  while ((m = entryRe.exec(body))) {
    entries.push({ key: m[1], d: m[2], bbox: m[3] === "null" ? null : JSON.parse(m[3]) });
  }
  const dKeyCount = (body.match(/\bd:\s*"/g) ?? []).length;
  const upemMatch = text.match(new RegExp(`${upemName}\\s*=\\s*(\\d+)`));
  const upem = upemMatch ? Number(upemMatch[1]) : null;
  return { entries, upem, dKeyCount, error: null };
}

const isCmd = (t) => t.length === 1 && /[A-Za-z]/.test(t);

/** 解析一条 `d`：返回每条子路径的闭合/外包/面积与整条的外包。非法命令直接抛。 */
function analyzePath(d) {
  const tokens = d.match(/[A-Za-z]|-?\d*\.?\d+/g) ?? [];
  let i = 0;
  let cmd = null;
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  const subs = [];
  let cur = null;

  const num = () => {
    const t = tokens[i++];
    const v = Number(t);
    if (!Number.isFinite(v)) throw new Error(`非有限数字 ${t}`);
    return v;
  };
  const touch = (px, py) => {
    for (const box of cur ? [cur, hull] : [hull]) {
      if (px < box.minX) box.minX = px;
      if (px > box.maxX) box.maxX = px;
      if (py < box.minY) box.minY = py;
      if (py > box.maxY) box.maxY = py;
    }
  };
  const hull = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const move = (px, py) => {
    cur.pts.push([px, py]);
    touch(px, py);
    x = px;
    y = py;
  };

  while (i < tokens.length) {
    if (isCmd(tokens[i])) cmd = tokens[i++];
    if (!ALLOWED_CMDS.has(cmd)) throw new Error(`不支持的路径命令 ${cmd}（只认绝对 M/H/V/Q/L/Z）`);
    switch (cmd) {
      case "M": {
        x = num();
        y = num();
        sx = x;
        sy = y;
        cur = { pts: [[x, y]], closed: false, minX: x, maxX: x, minY: y, maxY: y };
        subs.push(cur);
        touch(x, y);
        cmd = "L";
        break;
      }
      case "L": {
        move(num(), num());
        break;
      }
      case "H": {
        move(num(), y);
        break;
      }
      case "V": {
        move(x, num());
        break;
      }
      case "Q": {
        const cx = num();
        const cy = num();
        touch(cx, cy);
        move(num(), num());
        break;
      }
      case "Z": {
        cur.closed = true;
        x = sx;
        y = sy;
        break;
      }
    }
  }

  for (const s of subs) {
    s.span = Math.max(s.maxX - s.minX, s.maxY - s.minY);
    let a = 0;
    for (let j = 0; j < s.pts.length; j++) {
      const [x1, y1] = s.pts[j];
      const [x2, y2] = s.pts[(j + 1) % s.pts.length];
      a += x1 * y2 - x2 * y1;
    }
    s.area = Math.abs(a) / 2;
  }
  return { subs, hull };
}

/** 判据 1~7 逐文件。`files` = { rel: 文本 }，返回 { checks, stats }。 */
export function check(files) {
  const checks = [];
  const stats = {};
  const add = (file, name, ok, detail = "") => checks.push({ file, name, ok, detail });

  for (const spec of FILES) {
    const text = files[spec.rel];
    if (text === undefined) {
      add(spec.rel, "文件存在", false, "缺少源文件");
      continue;
    }
    const { entries, upem, dKeyCount, error } = parse(text, spec);
    const file = spec.rel;

    // 1. 可解析
    const keys = entries.map((e) => e.key);
    const dups = keys.filter((k, idx) => keys.indexOf(k) !== idx);
    add(
      file,
      `可解析（解析 ${entries.length} 条 / d 键 ${dKeyCount} 个）`,
      !error && entries.length > 0 && entries.length === dKeyCount && dups.length === 0,
      [
        error,
        entries.length === 0 ? "没解析出任何条目" : "",
        dKeyCount !== entries.length ? `有 ${dKeyCount - entries.length} 条没解析出来（生成格式变了，正则需跟上）` : "",
        dups.length ? `键重复：${[...new Set(dups)].slice(0, 3).join("/")}` : "",
      ]
        .filter(Boolean)
        .join("；"),
    );

    // 2~4, 7：逐条路径分析
    const lexErrors = [];
    const unclosed = [];
    const degenerate = [];
    let minSpan = Infinity;
    let minSpanKey = "";
    let minArea = Infinity;
    let minAreaKey = "";
    let maxAbs = 0;
    let subCount = 0;
    let bboxProblems = [];
    let maxDelta = 0;
    let maxDeltaKey = "";

    for (const e of entries) {
      let r;
      try {
        r = analyzePath(e.d);
      } catch (err) {
        lexErrors.push(`${e.key}：${err.message}`);
        continue;
      }
      subCount += r.subs.length;
      for (const s of r.subs) {
        if (!s.closed) unclosed.push(e.key);
        if (s.span < minSpan) {
          minSpan = s.span;
          minSpanKey = e.key;
        }
        if (s.area < minArea) {
          minArea = s.area;
          minAreaKey = e.key;
        }
        if (s.span < MIN_SPAN || s.area < MIN_AREA) degenerate.push(`${e.key}（边 ${s.span.toFixed(1)} / 面积 ${s.area.toFixed(1)}）`);
      }
      maxAbs = Math.max(maxAbs, Math.abs(r.hull.minX), Math.abs(r.hull.maxX), Math.abs(r.hull.minY), Math.abs(r.hull.maxY));

      // 5. bbox 非空且有序
      const b = e.bbox;
      if (!b) {
        bboxProblems.push(`${e.key}：bbox 为 null`);
      } else if (!(b.xMax > b.xMin && b.yMax > b.yMin) || ![b.xMin, b.yMin, b.xMax, b.yMax].every(Number.isFinite)) {
        bboxProblems.push(`${e.key}：bbox 无序或非有限`);
      } else {
        // 6. bbox 对账
        const delta = Math.max(
          Math.abs(b.xMin - r.hull.minX),
          Math.abs(b.xMax - r.hull.maxX),
          Math.abs(b.yMin - r.hull.minY),
          Math.abs(b.yMax - r.hull.maxY),
        );
        if (delta > maxDelta) {
          maxDelta = delta;
          maxDeltaKey = e.key;
        }
      }
    }

    stats[file] = { entries: entries.length, subpaths: subCount, minSpan, minArea, maxDelta, maxAbs };

    add(
      file,
      "词法：只用绝对 M/H/V/Q/L/Z 与有限数",
      lexErrors.length === 0,
      lexErrors.slice(0, 3).join("；") + (lexErrors.length > 3 ? ` … 共 ${lexErrors.length} 条` : ""),
    );
    add(
      file,
      `断笔：每条子路径都以 Z 闭合（未闭合 ${unclosed.length} 条）`,
      unclosed.length === 0,
      [...new Set(unclosed)].slice(0, 5).join("/"),
    );
    add(
      file,
      `碎屑：最短边 ${Number.isFinite(minSpan) ? minSpan.toFixed(2) : "—"} ≥ ${MIN_SPAN}、最小面积 ${Number.isFinite(minArea) ? minArea.toFixed(2) : "—"} ≥ ${MIN_AREA}`,
      degenerate.length === 0,
      degenerate.slice(0, 3).join("；"),
    );
    add(
      file,
      `bbox：非空、有序、与非空路径外包一致（最大差 ${maxDelta.toFixed(2)} ≤ ${BBOX_TOL}，${maxDeltaKey}）`,
      bboxProblems.length === 0 && maxDelta <= BBOX_TOL,
      [bboxProblems.slice(0, 3).join("；"), maxDelta > BBOX_TOL ? `${maxDeltaKey} 差 ${maxDelta.toFixed(2)}` : ""]
        .filter(Boolean)
        .join("；"),
    );
    add(
      file,
      `量纲：|坐标| ≤ ${COORD_LIMIT} 且 UPEM = ${UPEM_EXPECTED}（UPEM=${upem}，最大 ${maxAbs}）`,
      upem === UPEM_EXPECTED && maxAbs <= COORD_LIMIT,
      [upem !== UPEM_EXPECTED ? `UPEM 是 ${upem}` : "", maxAbs > COORD_LIMIT ? `坐标最大 ${maxAbs}` : ""]
        .filter(Boolean)
        .join("；"),
    );
  }

  return { checks, stats, failures: checks.filter((c) => !c.ok) };
}

function report({ checks, failures, stats }) {
  for (const c of checks) {
    console.log(`${c.ok ? "✓" : "✗"} ${c.name}${c.ok ? "" : ` — ${c.detail}`}`);
  }
  for (const [file, s] of Object.entries(stats)) {
    console.log(
      `  ${file}：${s.entries} 条 · ${s.subpaths} 子路径 · 最短边 ${s.minSpan.toFixed(2)} · 最小面积 ${s.minArea.toFixed(2)} · bbox 最大差 ${s.maxDelta.toFixed(2)}`,
    );
  }
  console.log(`\n结论：${failures.length === 0 ? "PASS" : `FAIL（${failures.length} 项）`}`);
  return failures.length === 0 ? 0 : 1;
}

/** 变异验证：把判据逐条改坏一次，每条都必须被抓到；基线必须本来是绿的。 */
function selfTest(base) {
  const baseResult = check(base);
  let bad = 0;
  if (baseResult.failures.length > 0) {
    console.log(`✗ 基线本身不绿（${baseResult.failures.length} 项）——自测没有意义`);
    return 1;
  }
  console.log(`✓ 基线绿（${baseResult.checks.length} 项判据）`);

  const main = "apps/web/src/lib/svg-paths.ts";

  // 只替换第一处；替换不到（锚点失效）单列成失败，不算通过。
  const replaceFirst = (text, re, fn) => {
    let done = false;
    const out = text.replace(re, (...a) => {
      done = true;
      return fn(...a);
    });
    return { out, done };
  };

  const mutations = [
    {
      name: "断笔：去掉第一处 Z（子路径不闭合）",
      mut: (f) => replaceFirst(f[main], /Z"/, () => '"'),
      apply: (f, { out, done }) => (done ? { ...f, [main]: out } : f),
    },
    {
      name: "bbox 偏差：第一条 xMax +50",
      mut: (f) => replaceFirst(f[main], /("xMax":\s*)(-?\d+(?:\.\d+)?)/, (_m, a, n) => `${a}${Number(n) + 50}`),
      apply: (f, { out, done }) => (done ? { ...f, [main]: out } : f),
    },
    {
      name: "NaN 坐标",
      mut: (f) => replaceFirst(f[main], /(d:\s*")/, (_m, a) => `${a}NaN `),
      apply: (f, { out, done }) => (done ? { ...f, [main]: out } : f),
    },
    {
      name: "碎屑：追加零长度子路径 M500 500L500 500Z",
      mut: (f) => replaceFirst(f[main], /(d:\s*")([^"]*)(")/, (_m, a, d, c) => `${a}${d}M500 500L500 500Z${c}`),
      apply: (f, { out, done }) => (done ? { ...f, [main]: out } : f),
    },
    {
      name: "空笔画：追加零面积子路径 M10 10L20 10L10 10Z",
      mut: (f) => replaceFirst(f[main], /(d:\s*")([^"]*)(")/, (_m, a, d, c) => `${a}${d}M10 10L20 10L10 10Z${c}`),
      apply: (f, { out, done }) => (done ? { ...f, [main]: out } : f),
    },
    {
      name: "bbox 置 null",
      mut: (f) => replaceFirst(f[main], /,\s*bbox:\s*\{[^}]*\}/, () => ", bbox: null"),
      apply: (f, { out, done }) => (done ? { ...f, [main]: out } : f),
    },
    {
      name: "键重复：把第一条的键名改成第二条的",
      mut: (f) => {
        const keys = [...f[main].matchAll(entryRe)].map((m) => m[1]);
        return replaceFirst(f[main], new RegExp(`"${keys[0]}":`), () => `"${keys[1]}":`);
      },
      apply: (f, { out, done }) => (done ? { ...f, [main]: out } : f),
    },
    {
      name: "量纲：UPEM 常量改成 2048",
      mut: (f) => replaceFirst(f[main], /(FONT_UPEM\s*=\s*)1000/, (_m, a) => `${a}2048`),
      apply: (f, { out, done }) => (done ? { ...f, [main]: out } : f),
    },
    {
      name: "坐标越界：首条 x 改成 9000",
      mut: (f) => replaceFirst(f[main], /(d:\s*"M)(\d+(?:\.\d+)?)/, (_m, a) => `${a}9000`),
      apply: (f, { out, done }) => (done ? { ...f, [main]: out } : f),
    },
    {
      name: "格式漂移：把一条 bbox 改名为 bounds（该条漏解析）",
      mut: (f) => replaceFirst(f[main], /,\s*bbox:/, () => ", bounds:"),
      apply: (f, { out, done }) => (done ? { ...f, [main]: out } : f),
    },
  ];

  for (const m of mutations) {
    const r = m.mut(base);
    if (!r.done) {
      console.log(`✗ 变异「${m.name}」没有改动任何内容（锚点失效）`);
      bad += 1;
      continue;
    }
    const mutated = m.apply(base, r);
    const res = check(mutated);
    const caught = res.failures.length > 0;
    console.log(`${caught ? "✓" : "✗"} 变异「${m.name}」${caught ? `被拦下（${res.failures[0].name}）` : "—— 假绿！"}`);
    if (!caught) bad += 1;
  }
  console.log(`\n--self-test: PASS ${mutations.length - bad} / FAIL ${bad}`);
  return bad === 0 ? 0 : 1;
}

function main() {
  const base = {};
  for (const spec of FILES) {
    base[spec.rel] = readFileSync(resolve(ROOT, spec.rel), "utf8");
  }
  if (process.argv.includes("--self-test")) return selfTest(base);
  const result = check(base);
  return report(result);
}

process.exit(main());
