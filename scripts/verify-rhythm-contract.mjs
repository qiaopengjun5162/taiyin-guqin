#!/usr/bin/env node
/**
 * 节奏线条契约闸门 —— 减时线/增时线映射三处实现必须一致。
 *
 * 为什么：减时线映射曾在 TS（getRhythmLineCount）、Rust（rhythm_line_count）、
 * 简谱解析器（jianpu_parse 的 `_` 语法）三处重复实现并互相漂移（PR #36）：
 * 四分音符被画成八分时值，而三边各自的单测都是绿的。Lean 规格
 * （verification/lean/Rhythm.lean）立为单一事实源后，本闸门把三处实现
 * 逐项对账，任一处漂移立刻红。
 *
 * 守什么：
 *   ① apps/web/src/lib/jianzi.ts        —— getRhythmLineCount / getExtensionDashCount
 *   ② crates/taiyin-core/src/jianzi_text.rs —— rhythm_line_count
 *   ③ verification/lean/Rhythm.lean     —— beamLines / extensionDashes（规格）
 * TS 覆盖 5 个时值（无三十二分），Rust/Lean 覆盖 6 个；重叠部分必须逐项相等，
 * 且各自必须覆盖其应覆盖的全部时值（缺一项也红，防解析锚点失效假绿）。
 *
 * 用法：node scripts/verify-rhythm-contract.mjs [--self-test]
 * 只读；变异只在内存副本上做。
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  jianziTs: "apps/web/src/lib/jianzi.ts",
  jianziTextRs: "crates/taiyin-core/src/jianzi_text.rs",
  rhythmLean: "verification/lean/Rhythm.lean",
};
const LABELS = ["全", "二分", "四分", "八分", "十六分", "三十二分"];
const LEAN_NAMES = { whole: "全", half: "二分", quarter: "四分", eighth: "八分", sixteenth: "十六分", thirtySecond: "三十二分" };

function section(text, startRe, endRe) {
  const start = text.search(startRe);
  if (start < 0) return "";
  const rest = text.slice(start);
  const end = rest.search(endRe);
  return end < 0 ? rest : rest.slice(0, end);
}

/** TS switch：case "X": ... return N;（多个 case 共用 return） */
function parseTsSwitch(src, fnName) {
  const body = section(src, new RegExp(`export function ${fnName}`), /\n\}/);
  const map = {};
  let pending = [];
  for (const line of body.split("\n")) {
    const c = line.match(/case "([^"]+)":/);
    if (c) pending.push(c[1]);
    const r = line.match(/return (\d+);/);
    if (r && pending.length) {
      for (const label of pending) map[label] = Number(r[1]);
      pending = [];
    }
  }
  return map;
}

/** Rust match："全" | "二分" => 0, */
function parseRustMatch(src, fnName) {
  const body = section(src, new RegExp(`pub fn ${fnName}`), /\n\}/);
  const map = {};
  for (const m of body.matchAll(/((?:"[^"]+"\s*(?:\|\s*)?)+)=>\s*(\d+)/g)) {
    for (const q of m[1].matchAll(/"([^"]+)"/g)) map[q[1]] = Number(m[2]);
  }
  return map;
}

/** Lean def：| whole => 0 */
function parseLeanDef(src, defName) {
  const body = section(src, new RegExp(`def ${defName} `), /\n\n/);
  const map = {};
  for (const m of body.matchAll(/\|\s*(\w+)\s*=>\s*(\d+)/g)) {
    if (LEAN_NAMES[m[1]]) map[LEAN_NAMES[m[1]]] = Number(m[2]);
  }
  return map;
}

function parse(files) {
  return {
    tsBeam: parseTsSwitch(files.jianziTs, "getRhythmLineCount"),
    tsDash: parseTsSwitch(files.jianziTs, "getExtensionDashCount"),
    rsBeam: parseRustMatch(files.jianziTextRs, "rhythm_line_count"),
    leanBeam: parseLeanDef(files.rhythmLean, "beamLines"),
    leanDash: parseLeanDef(files.rhythmLean, "extensionDashes"),
  };
}

function check(p) {
  const checks = [];
  const add = (name, ok, detail = "") => checks.push({ name, ok, detail });
  const tsLabels = LABELS.slice(0, 5);
  add("解析健康度：TS/Rust/Lean 五张表非空且覆盖应有时值",
    tsLabels.every((l) => l in p.tsBeam && l in p.tsDash) &&
    LABELS.every((l) => l in p.rsBeam && l in p.leanBeam && l in p.leanDash),
    `TS减${Object.keys(p.tsBeam).length} TS增${Object.keys(p.tsDash).length} Rust减${Object.keys(p.rsBeam).length} Lean减${Object.keys(p.leanBeam).length} Lean增${Object.keys(p.leanDash).length}`);
  add("减时线 TS == Lean 规格（5 时值逐项）",
    tsLabels.every((l) => p.tsBeam[l] === p.leanBeam[l]),
    tsLabels.map((l) => `${l}:${p.tsBeam[l]}/${p.leanBeam[l]}`).join(" "));
  add("减时线 Rust == Lean 规格（6 时值逐项）",
    LABELS.every((l) => p.rsBeam[l] === p.leanBeam[l]),
    LABELS.map((l) => `${l}:${p.rsBeam[l]}/${p.leanBeam[l]}`).join(" "));
  add("增时线 TS == Lean 规格（5 时值逐项）",
    tsLabels.every((l) => p.tsDash[l] === p.leanDash[l]),
    tsLabels.map((l) => `${l}:${p.tsDash[l]}/${p.leanDash[l]}`).join(" "));
  add("减时线与增时线不同时非零（Lean 规格性质在实现上成立）",
    LABELS.every((l) => !(p.leanBeam[l] > 0 && p.leanDash[l] > 0)) &&
    tsLabels.every((l) => !(p.tsBeam[l] > 0 && p.tsDash[l] > 0)));
  return checks;
}

function loadFiles() {
  return Object.fromEntries(Object.entries(FILES).map(([k, v]) => [k, readFileSync(resolve(ROOT, v), "utf8")]));
}

function run(files) {
  const checks = check(parse(files));
  for (const c of checks) console.log(`${c.ok ? "✓" : "✗"} ${c.name}${c.detail ? ` — ${c.detail}` : ""}`);
  return checks.every((c) => c.ok);
}

if (process.argv.includes("--self-test")) {
  const base = loadFiles();
  const mutations = [
    ["TS 四分减时线改回旧错误 1", "jianziTs", (s) => s.replace('case "四分":\n      return 0;', 'case "四分":\n      return 1;')],
    ["Rust 八分减时线改 2", "jianziTextRs", (s) => s.replace('"八分" => 1', '"八分" => 2')],
    ["Lean 十六分减时线改 3", "rhythmLean", (s) => s.replace(/\| sixteenth\s*=> 2/, "| sixteenth    => 3")],
    ["TS 全音符增时线改 2", "jianziTs", (s) => s.replace('case "全":\n      return 3;', 'case "全":\n      return 2;')],
    ["删 TS 八分 case（覆盖缺失）", "jianziTs", (s) => s.replace('case "八分":\n      return 1;', "")],
  ];
  let ok = true;
  for (const [name, key, mutate] of mutations) {
    const files = { ...base, [key]: mutate(base[key]) };
    if (files[key] === base[key]) { console.log(`✗ 变异未生效：${name}`); ok = false; continue; }
    const caught = !check(parse(files)).every((c) => c.ok);
    console.log(`${caught ? "✓" : "✗"} 变异被抓：${name}`);
    if (!caught) ok = false;
  }
  process.exit(ok ? 0 : 1);
} else {
  process.exit(run(loadFiles()) ? 0 : 1);
}
