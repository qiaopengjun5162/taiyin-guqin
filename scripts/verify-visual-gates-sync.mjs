#!/usr/bin/env node
/**
 * 视觉闸门同步闸门 —— 两个闸门里内联的「可见性判断」必须逐字相同。
 *
 * # 为什么需要它
 *
 * `page.evaluate()` 序列化的是函数体，函数体引用模块作用域的任何名字在浏览器里
 * 都解析不到。所以 `verify-layout-budget.mjs` 与 `verify-layout-geometry.mjs`
 * **各自内联了一份**「元素是否真的可见」的判断——这是 `page.evaluate` 的硬约束，
 * 不是懒。
 *
 * 代价是：改一处忘另一处，两个闸门就用不同的尺子量同一个页面。
 * 2026-11-29 实测踩到：几何闸门修了「折叠 `<details>` 有布局盒」的坑，
 * 密度闸门没同步，于是它一直在数 13 个点不到的菜单链接，
 * 首屏「可交互元素」虚高一倍（报 32，真实 18），修几轮布局都降不下去。
 *
 * 文本上必须有两份，但**可以强制它们相同**。这就是本脚本。
 *
 * # 用法
 *
 *   node scripts/verify-visual-gates-sync.mjs
 *   node scripts/verify-visual-gates-sync.mjs --self-test   # 3 条变异
 *
 * 退出码 1 = 两份实现漂移了。
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const GATES = {
  budget: "scripts/verify-layout-budget.mjs",
  geometry: "scripts/verify-layout-geometry.mjs",
};

/**
 * 抽出「可见性判断」的规范化源码：去空行、统一缩进、去行尾空白。
 *
 * 定位方式是**锚点**而不是行号——两个文件里这段的位置不同，但都以
 * `const isTrulyVisible = (el) => {` 开头、以该函数体结束。
 */
function extractVisibilityFn(source, label) {
  const anchor = "const isTrulyVisible = (el) => {";
  const start = source.indexOf(anchor);
  if (start < 0) throw new Error(`${label}：找不到锚点「${anchor}」`);

  // 从锚点起做花括号配对，找到函数体结束
  let depth = 0;
  let end = -1;
  for (let i = source.indexOf("{", start); i < source.length; i++) {
    const ch = source[i];
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  if (end < 0) throw new Error(`${label}：函数体没有闭合`);

  return source
    .slice(start, end)
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .join("\n");
}

export function check(files) {
  const checks = [];
  const add = (name, ok, detail = "") => checks.push({ name, ok, detail });

  let a;
  let b;
  try {
    a = extractVisibilityFn(files.budget, "budget");
    b = extractVisibilityFn(files.geometry, "geometry");
  } catch (err) {
    add("两份闸门都能定位到可见性判断", false, err.message);
    return { checks, failures: checks.filter((c) => !c.ok) };
  }

  add("两份闸门都能定位到可见性判断", true);
  add(
    "两处可见性判断逐字相同",
    a === b,
    a === b ? "" : "两份实现已漂移——先改 scripts/lib/visibility.mjs，再同步两处",
  );

  /*
   * 都排除折叠 details（那个坑的核心），单独盯一条防有人「简化」掉。
   *
   * ⚠️ 必须检查**代码行**而不是 `includes("closest(\"details\")")`：
   * 注释里也写着 `closest("details")`，第一版因此两侧同时删掉实现、只留注释时
   * 仍然全绿（自测当场抓到）。判据换成「存在以 `let d = el.closest("details")`
   * 开头的实际语句行」。
   */
  const hasDetailsGuard = (src) =>
    src.split("\n").some((l) => {
      const t = l.trim();
      if (t.startsWith("//") || t.startsWith("*")) return false;
      return /^let d = el\.closest\("details"\);/.test(t);
    });
  add(
    "两处都排除折叠的 <details> 内容（按实际语句判，不看注释）",
    hasDetailsGuard(a) && hasDetailsGuard(b),
  );

  return { checks, failures: checks.filter((c) => !c.ok) };
}

function report(result) {
  for (const c of result.checks) {
    console.log(`${c.ok ? "✓" : "✗"} ${c.name}${c.ok ? "" : ` — ${c.detail}`}`);
  }
  const passed = result.checks.length - result.failures.length;
  console.log(`\n视觉闸门同步：PASS ${passed} / FAIL ${result.failures.length}`);
  return result.failures.length === 0 ? 0 : 1;
}

/** 变异验证：破坏任一侧，闸门必须红。 */
function selfTest() {
  const base = {
    budget: readFileSync(resolve(ROOT, GATES.budget), "utf8"),
    geometry: readFileSync(resolve(ROOT, GATES.geometry), "utf8"),
  };

  const mutations = [
    {
      name: "密度闸门删掉折叠 details 判断",
      files: {
        ...base,
        budget: base.budget.replace(
          /let d = el\.closest\("details"\);\n(\s*)while \(d\) \{\n\s*if \(!d\.open && d\.contains\(el\) && el !== d\) return false;\n\s*d = d\.parentElement\?\.closest\("details"\) \?\? null;\n\s*\}/,
          "// removed",
        ),
      },
    },
    {
      name: "几何闸门改成只判断零尺寸",
      files: {
        ...base,
        geometry: base.geometry.replace(
          /if \(s\.display === "none" \|\| s\.visibility === "hidden" \|\| s\.opacity === "0"\) return false;/,
          "// removed",
        ),
      },
    },
    {
      name: "两侧同时把 details 判断删掉（仍应被「排除折叠」那条抓住）",
      files: {
        ...base,
        budget: base.budget.replace("let d = el.closest(\"details\");", "let d = null;"),
        geometry: base.geometry.replace("let d = el.closest(\"details\");", "let d = null;"),
      },
    },
  ];

  let bad = 0;
  for (const m of mutations) {
    const changed = JSON.stringify(m.files) !== JSON.stringify(base);
    if (!changed) {
      console.log(`✗ 变异「${m.name}」没有改动任何内容（锚点失效）`);
      bad += 1;
      continue;
    }
    const result = check(m.files);
    const caught = result.failures.length > 0;
    const which = result.failures.map((f) => f.name).join("、");
    console.log(`${caught ? "✓" : "✗"} 变异「${m.name}」${caught ? `被拦下（${which}）` : "—— 假绿！"}`);
    if (!caught) bad += 1;
  }
  console.log(`\n--self-test: PASS ${mutations.length - bad} / FAIL ${bad}`);
  return bad === 0 ? 0 : 1;
}

function main() {
  if (process.argv.includes("--self-test")) return selfTest();
  const files = {
    budget: readFileSync(resolve(ROOT, GATES.budget), "utf8"),
    geometry: readFileSync(resolve(ROOT, GATES.geometry), "utf8"),
  };
  return report(check(files));
}

process.exit(main());
