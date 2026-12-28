#!/usr/bin/env node
/**
 * 分位/徽位换算契约闸门 —— TS 与 Rust 两份实现必须一致。
 *
 * 为什么：分位→比例、中文徽位→数字在两处重复实现且此前无对账：
 *   ① apps/web/src/lib/jianzi-pitch.ts —— fenToFraction / chineseNumToHui
 *      （前端把分位换成比例送进 WASM 算音高，徽位换成数字送核心）
 *   ② crates/taiyin-core/src/explain.rs —— fen_fraction / hui_from_chinese
 *      （核心侧解释位置、算音高时用同一套换算）
 * 两边漂移的后果是静默的：听到的音高与谱面解释的位置对不上，
 * 且各自单测全绿——与 PR #36 减时线三处漂移同构。
 *
 * 守什么：九分+半共 10 个分位比例逐项相等；一～十三徽逐项相等
 * （TS 是「一～十」表 + 十一/十二/十三组合规则，Rust 是显式表 +
 * hui_to_chinese 名字表，三者互对）；覆盖缺失也红（防解析锚点失效假绿）。
 *
 * 用法：node scripts/verify-fen-hui-contract.mjs [--self-test]
 * 只读；变异只在内存副本上做。
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  pitchTs: "apps/web/src/lib/jianzi-pitch.ts",
  explainRs: "crates/taiyin-core/src/explain.rs",
};
const FEN_LABELS = ["一分", "二分", "三分", "四分", "五分", "六分", "七分", "八分", "九分", "半"];
const HUI_LABELS = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二", "十三"];

function section(text, startRe, endRe) {
  const start = text.search(startRe);
  if (start < 0) return "";
  const rest = text.slice(start);
  const end = rest.search(endRe);
  return end < 0 ? rest : rest.slice(0, end);
}

/** TS fenToFraction：map 字面量 + 半的特判 */
function parseTsFen(src) {
  const body = section(src, /export function fenToFraction/, /\n\}/);
  const map = {};
  for (const m of body.matchAll(/"([^"]+)":\s*(0\.\d+)/g)) map[m[1]] = Number(m[2]);
  const half = body.match(/fen === "半"\) return (0\.\d+)/);
  if (half) map["半"] = Number(half[1]);
  return map;
}

/** Rust fen_fraction：match 臂 "三分" => 0.3 */
function parseRustFen(src) {
  const body = section(src, /fn fen_fraction/, /\n\}/);
  const map = {};
  for (const m of body.matchAll(/"([^"]+)"\s*=>\s*(0\.\d+)/g)) map[m[1]] = Number(m[2]);
  return map;
}

/** TS chineseNumToHui：一～十表 + 十X 组合（10 + d） */
function parseTsHui(src) {
  const body = section(src, /export function chineseNumToHui/, /\n\}/);
  const map = {};
  for (const m of body.matchAll(/"([^"]+)":\s*(\d+)/g)) map[m[1]] = Number(m[2]);
  if (/10 \+ d/.test(body) && map["十"] === 10) {
    for (const [label, n] of [["十一", 11], ["十二", 12], ["十三", 13]]) {
      const d = map[label[1]];
      if (d != null) map[label] = 10 + d === n ? n : 10 + d;
    }
  }
  return map;
}

/** Rust hui_from_chinese 显式表 + hui_to_chinese 名字表 */
function parseRustHui(src) {
  const body = section(src, /fn hui_from_chinese/, /\n\}/);
  const map = {};
  for (const m of body.matchAll(/"([^"]+)"\s*=>\s*(\d+)/g)) map[m[1]] = Number(m[2]);
  const namesBody = section(src, /fn hui_to_chinese/, /\n\}/);
  const names = [...namesBody.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
  const reverse = {};
  names.forEach((name, i) => { if (name) reverse[name] = i; });
  return { map, reverse };
}

function parse(files) {
  const rustHui = parseRustHui(files.explainRs);
  return {
    tsFen: parseTsFen(files.pitchTs),
    rsFen: parseRustFen(files.explainRs),
    tsHui: parseTsHui(files.pitchTs),
    rsHui: rustHui.map,
    rsHuiReverse: rustHui.reverse,
  };
}

function check(p) {
  const checks = [];
  const add = (name, ok, detail = "") => checks.push({ name, ok, detail });
  add("解析健康度：四张表覆盖应有分位/徽位",
    FEN_LABELS.every((l) => l in p.tsFen && l in p.rsFen) &&
    HUI_LABELS.every((l) => l in p.tsHui && l in p.rsHui && l in p.rsHuiReverse),
    `TS分${Object.keys(p.tsFen).length} Rust分${Object.keys(p.rsFen).length} TS徽${Object.keys(p.tsHui).length} Rust徽${Object.keys(p.rsHui).length}`);
  add("分位比例 TS == Rust（10 项逐项）",
    FEN_LABELS.every((l) => p.tsFen[l] === p.rsFen[l]),
    FEN_LABELS.map((l) => `${l}:${p.tsFen[l]}/${p.rsFen[l]}`).join(" "));
  add("分位比例与标称一致（N分 = N/10，半 = 0.5）",
    FEN_LABELS.every((l, i) => p.rsFen[l] === (l === "半" ? 0.5 : (i + 1) / 10)));
  add("中文徽位 TS == Rust（13 项逐项）",
    HUI_LABELS.every((l) => p.tsHui[l] === p.rsHui[l]),
    HUI_LABELS.map((l) => `${l}:${p.tsHui[l]}/${p.rsHui[l]}`).join(" "));
  add("Rust 徽位正反表互逆（hui_from_chinese == hui_to_chinese）",
    HUI_LABELS.every((l) => p.rsHui[l] === p.rsHuiReverse[l]));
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
    ["TS 三分改 0.35", "pitchTs", (s) => s.replace('"三分": 0.3', '"三分": 0.35')],
    ["Rust 六分改 0.65", "explainRs", (s) => s.replace('"六分" => 0.6', '"六分" => 0.65')],
    ["TS 半改 0.55", "pitchTs", (s) => s.replace('fen === "半") return 0.5', 'fen === "半") return 0.55')],
    ["Rust 十三徽改 12", "explainRs", (s) => s.replace('"十三" => 13', '"十三" => 12')],
    ["删 TS 九分（覆盖缺失）", "pitchTs", (s) => s.replace('"九分": 0.9,', "")],
    ["双改三分 0.35（两端一起错）", "both", (s) => s],
  ];
  let ok = true;
  for (const [name, key, mutate] of mutations) {
    let files;
    if (key === "both") {
      files = {
        pitchTs: base.pitchTs.replace('"三分": 0.3', '"三分": 0.35'),
        explainRs: base.explainRs.replace('"三分" => 0.3', '"三分" => 0.35'),
      };
      if (files.pitchTs === base.pitchTs || files.explainRs === base.explainRs) {
        console.log(`✗ 变异未生效：${name}`); ok = false; continue;
      }
    } else {
      files = { ...base, [key]: mutate(base[key]) };
      if (files[key] === base[key]) { console.log(`✗ 变异未生效：${name}`); ok = false; continue; }
    }
    const caught = !check(parse(files)).every((c) => c.ok);
    console.log(`${caught ? "✓" : "✗"} 变异被抓：${name}`);
    if (!caught) ok = false;
  }
  process.exit(ok ? 0 : 1);
} else {
  process.exit(run(loadFiles()) ? 0 : 1);
}
