#!/usr/bin/env node
/**
 * 生成核心输入法黄金集（scripts/fixtures/ime-golden.json）。
 *
 * 用法：node scripts/gen-ime-golden.mjs
 *
 * 来源：
 *   1. `apps/web/src/lib/example-scores.ts` 里全部示例曲谱（含页面内置演示曲）；
 *   2. 核心内置字典目录（WASM `get_jianzi_dictionary`）；
 *   3. 按 spec FR-2 的约束表构造的非法组合集（每条标注预期命中的约束 id）；
 *   4. 少量构造的合法组合，覆盖真实数据里没出现、但闸门必须走到的特征轴
 *      （分位 + 抹 + 装饰记号 / 十三徽 + 分位 / 字尾吟猱 / 泛音分位）。
 *
 * 输出可重复：状态按稳定 JSON 键排序去重；渲染串来自真实 WASM 的 jianzi_to_text。
 * 本文件是脚本与 Rust 测试共享的唯一份。
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const OUT = join(HERE, "fixtures/ime-golden.json");

const tsMod = await import(
  pathToFileURL(join(ROOT, "apps/web/node_modules/typescript/lib/typescript.js")).href
);
const ts = tsMod.default ?? tsMod;

function loadExampleScores() {
  const src = readFileSync(join(ROOT, "apps/web/src/lib/example-scores.ts"), "utf8");
  const js = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exportsObj = {};
  const stubCrypto = { randomUUID: () => "00000000-0000-4000-8000-000000000000" };
  const fn = new Function("exports", "crypto", js);
  fn(exportsObj, stubCrypto);
  return exportsObj.EXAMPLE_SCORES ?? [];
}

const LEFT_TO_KEYBOARD = { 名: "夕", 食: "亻" };
const ACTION_TO_KEYBOARD = {
  勾: "勹",
  抹: "木",
  挑: "乚",
  托: "乇",
  打: "丁",
  劈: "尸",
  擘: "尸",
  摘: "倽",
};

/** 统一成键盘上的偏旁字形（`JianziState` 的规范取值），来源不同写法也能去重。 */
function normalizeState(s) {
  const left = s.leftFinger ?? null;
  const action = s.rightAction ?? null;
  return {
    toneType: s.toneType ?? null,
    rhythmMode: null,
    leftFinger: left === null ? null : (LEFT_TO_KEYBOARD[left] ?? left),
    hui: s.hui ?? null,
    fen: s.fen ?? null,
    slide: s.slide ?? null,
    structureMark: null,
    rightAction: action === null ? null : (ACTION_TO_KEYBOARD[action] ?? action),
    stringNumber: s.stringNumber ?? null,
  };
}

const stateKey = (s) => JSON.stringify(normalizeState(s));

const wasmDir = join(ROOT, "apps/web/wasm");
let wasm = null;
if (existsSync(join(wasmDir, "taiyin_core.js"))) {
  const mod = await import(pathToFileURL(join(wasmDir, "taiyin_core.js")).href);
  const bytes = readFileSync(join(wasmDir, "taiyin_core_bg.wasm"));
  await mod.default({ module_or_path: bytes });
  wasm = mod;
}

function textOf(state) {
  if (!wasm) return null;
  try {
    return JSON.parse(wasm.jianzi_to_text(JSON.stringify({ state })));
  } catch {
    return null;
  }
}

function dictionaryStates() {
  if (!wasm || typeof wasm.get_jianzi_dictionary !== "function") return [];
  try {
    const out = JSON.parse(wasm.get_jianzi_dictionary(JSON.stringify({})));
    return (out.entries ?? []).map((e) => ({ id: e.id, state: e.state }));
  } catch {
    return [];
  }
}

const validMap = new Map();
function addValid(rawState, source) {
  const state = normalizeState(rawState);
  const key = stateKey(state);
  if (!validMap.has(key)) {
    validMap.set(key, { state, text: textOf(state), sources: [] });
  }
  const bucket = validMap.get(key);
  if (!bucket.sources.includes(source)) bucket.sources.push(source);
}

for (const score of loadExampleScores()) {
  (score.notes ?? []).forEach((note, i) => {
    addValid(note.jianzi, `${score.id}#${i}`);
  });
}

for (const entry of dictionaryStates()) {
  addValid(entry.state, `dictionary#${entry.id}`);
}

// 特征轴补充：真实曲谱/字典里没有出现的合法组合，闸门必须覆盖到。
const base = (overrides) => ({
  toneType: "按",
  rhythmMode: null,
  leftFinger: "大",
  hui: "九",
  fen: null,
  slide: null,
  structureMark: null,
  rightAction: "勹",
  stringNumber: "四",
  ...overrides,
});

const constructedValid = [
  {
    why: "渲染降级：抹 + 装饰记号",
    state: base({ fen: "六分", slide: "绰", rightAction: "木" }),
  },
  {
    why: "渲染降级：十三徽 + 分位（软约束不阻断）",
    state: base({ hui: "十三", fen: "六分" }),
  },
  {
    why: "字尾吟猱",
    state: base({ slide: "吟" }),
  },
  {
    why: "泛音分位（待核实清单 Q-2：允许输入并正常渲染）",
    state: base({ toneType: "泛", hui: "五", fen: "三分" }),
  },
];

constructedValid.forEach((c, i) => {
  addValid(c.state, `constructed#${i + 1}`);
});

const valid = [...validMap.entries()]
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([, v], i) => ({
    id: `V-${String(i + 1).padStart(3, "0")}`,
    state: v.state,
    text: v.text,
    sources: v.sources,
  }));

const invalidConstructed = [
  { why: "散音不得有左手", state: base({ toneType: "散" }), expectedBlock: ["C-SAN-NO-LEFT"] },
  {
    why: "散音不得有装饰记号",
    state: base({ toneType: "散", leftFinger: null, hui: null, slide: "绰" }),
    expectedBlock: ["C-SLIDE-ONLY-AN"],
  },
  { why: "泛音不得有装饰记号", state: base({ toneType: "泛", slide: "绰" }), expectedBlock: ["C-SLIDE-ONLY-AN"] },
  { why: "分位不能脱离徽位", state: base({ hui: null, fen: "七分" }), expectedBlock: ["C-FEN-FOLLOWS-HUI"] },
  { why: "未知音色", state: base({ toneType: "未知" }), expectedBlock: ["C-TONE-UNKNOWN"] },
  { why: "弦序越界", state: base({ stringNumber: "八" }), expectedBlock: ["C-STRING-RANGE"] },
  { why: "右手取值未知", state: base({ rightAction: "某" }), expectedBlock: ["C-RIGHT-ACTION-KNOWN"] },
  {
    why: "散音缺弦序",
    state: base({ toneType: "散", leftFinger: null, hui: null, stringNumber: null }),
    expectedBlock: ["C-COMPLETE-SAN"],
  },
  { why: "按音缺徽位", state: base({ hui: null }), expectedBlock: ["C-COMPLETE-FAN-AN"] },
];

const invalid = invalidConstructed.map((c, i) => ({
  id: `I-${String(i + 1).padStart(3, "0")}`,
  why: c.why,
  state: normalizeState(c.state),
  expectedBlock: c.expectedBlock,
}));

const golden = {
  _comment:
    "由 scripts/gen-ime-golden.mjs 生成；不要手改。合法集来自 example-scores.ts、内置字典与特征轴补充，非法集按 spec FR-2 约束表构造。",
  version: 1,
  valid,
  invalid,
};

mkdirSync(join(HERE, "fixtures"), { recursive: true });
writeFileSync(OUT, JSON.stringify(golden, null, 2) + "\n");
console.log(`黄金集已生成：${OUT}`);
console.log(`合法谱字 ${valid.length} 条，非法组合 ${invalid.length} 条`);
const fromScores = valid.filter((v) =>
  v.sources.some((s) => !s.startsWith("dictionary") && !s.startsWith("constructed")),
).length;
const fromDict = valid.filter((v) => v.sources.some((s) => s.startsWith("dictionary"))).length;
const constructed = valid.filter((v) => v.sources.some((s) => s.startsWith("constructed"))).length;
console.log(`来源覆盖：示例曲谱 ${fromScores} 条，字典 ${fromDict} 条，构造 ${constructed} 条`);