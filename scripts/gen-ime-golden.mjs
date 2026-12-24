#!/usr/bin/env node
/**
 * 生成核心输入法黄金集（scripts/fixtures/ime-golden.json）。
 *
 * 用法：
 *   node scripts/gen-ime-golden.mjs            # 重生成夹具（需先 just build-wasm）
 *   node scripts/gen-ime-golden.mjs --check    # 只比对：夹具与源逐字节一致才绿（CI 用）
 *
 * 来源：
 *   1. `apps/web/src/lib/example-scores.ts` 里全部示例曲谱（含页面内置演示曲）；
 *   2. 核心内置字典目录（WASM `get_jianzi_dictionary`）；
 *   3. 按 spec FR-2 的约束表构造的非法组合集（每条标注预期命中的约束 id）；
 *   4. 少量构造的合法组合，覆盖真实数据里没出现、但闸门必须走到的特征轴
 *      （分位 + 抹 + 装饰记号 / 十三徽 + 分位 / 字尾吟猱 / 泛音分位）；
 *   5. `crates/taiyin-core/tests/fixtures/musicxml/*.musicxml` 走真实 WASM 的
 *      import → place → arrange 后，每个音编排首位候选的减字状态（REQ-RENDER-2）。
 *
 * 输出可重复：状态按稳定 JSON 键排序去重；渲染串来自真实 WASM 的 jianzi_to_text。
 * 本文件是脚本与 Rust 测试共享的唯一份。
 *
 * 「示例曲 ∪ 真实曲」出现过的每个减字状态**必须**落进 golden.valid，否则本脚本红着退出——
 * 闸门测的样本必须真包含产品会产出的字，否则「全绿」只说明测得少。
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const OUT = join(HERE, "fixtures/ime-golden.json");
const CHECK = process.argv.includes("--check");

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

/**
 * 运行期加载一个 TS 模块（够用即可：CommonJS 转译 + 手写解析 `@/` 别名）。
 *
 * 为什么不把 `candidate.ts` 里那三张映射表抄进本脚本：抄一份就等于制造
 * 「UI 显示 A、闸门测 B」的可能——本项目已经为同类漂移专门写了
 * `verify-visual-gates-sync.mjs` 判红，没必要再造一处。
 */
function loadTsModule(entry) {
  const cache = new Map();
  // `@/lib/jianzi` 会拽住 taiyin-wasm（浏览器侧初始化），脚本用不上。
  // 这里的替身只喂 createEmptyState：normalizeState 会重写全部 9 个键，替身形状不外溢。
  const stubs = {
    "@/lib/jianzi": {
      createEmptyState: () => ({
        toneType: null,
        rhythmMode: null,
        leftFinger: null,
        hui: null,
        fen: null,
        slide: null,
        rightAction: null,
        stringNumber: null,
      }),
    },
  };
  function resolveSpec(spec, fromFile) {
    if (stubs[spec]) return spec;
    const base = spec.startsWith("@/")
      ? join(ROOT, "apps/web/src", spec.slice(2))
      : spec.startsWith("/")
        ? spec // 入口给的是绝对路径，不能再拼（join 会把绝对路径当相对段吃掉前缀）
        : join(dirname(fromFile), spec); // 相对引用从**引用方**目录算，join 已规范化 ../
    for (const cand of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")]) {
      if (existsSync(cand) && !cand.endsWith("/")) {
        if (cand.endsWith(".ts") || cand.endsWith(".tsx")) return cand;
        if (existsSync(join(cand, "index.ts"))) return join(cand, "index.ts");
      }
    }
    throw new Error(`无法解析模块 ${spec}（from ${fromFile}）`);
  }
  function req(spec, fromFile) {
    const target = resolveSpec(spec, fromFile);
    if (stubs[target]) return stubs[target];
    if (cache.has(target)) return cache.get(target);
    const js = ts.transpileModule(readFileSync(target, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText;
    const exportsObj = {};
    cache.set(target, exportsObj); // 先登记，允许循环引用
    new Function("exports", "require", js)(exportsObj, (s) => req(s, target));
    return exportsObj;
  }
  return req(entry, join(HERE, "_anchor.ts"));
}

const { buildJianziState } = loadTsModule(
  join(ROOT, "apps/web/src/components/jianpu-translator/candidate.ts"),
);

const FIXTURE_DIR = join(ROOT, "crates/taiyin-core/tests/fixtures/musicxml");

function callWasm(name, payload) {
  const raw = wasm[name](JSON.stringify(payload));
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`${name} 返回非 JSON：${String(raw).slice(0, 120)}`);
  }
}

/**
 * MusicXML 夹具 → import → place → arrange → 每音首位候选的减字状态。
 *
 * 取「首位」而不是全部候选：渲染闸门要测的是产品**默认**会给用户看的那个字。
 * 被适配器整份拒绝的夹具（如 `g5_tie_reject`）走不到这一步，如实计入 skipped。
 */
function collectRealScoreStates() {
  if (!wasm) {
    console.error("✗ 缺 apps/web/wasm/taiyin_core.js：真实曲样本跑不出来。先跑 just build-wasm");
    process.exit(2);
  }
  if (!existsSync(FIXTURE_DIR)) {
    console.error(`✗ 找不到夹具目录 ${FIXTURE_DIR}`);
    process.exit(2);
  }
  const states = [];
  const notes = [];
  for (const file of readdirSync(FIXTURE_DIR).filter((f) => f.endsWith(".musicxml")).sort()) {
    const name = file.replace(/\.musicxml$/, "");
    const imported = callWasm("notation_import_musicxml", {
      source: readFileSync(join(FIXTURE_DIR, file), "utf8"),
    });
    if (!imported.ok) {
      notes.push(`${name}: 适配器环拒绝 reason=${imported.fatal?.reason ?? "?"}`);
      continue;
    }
    const placed = callWasm("notation_place_pitches", {
      pitches: imported.pitches,
      fifths: imported.fifths,
    });
    const playable = placed.notes
      .map((note, pitchIndex) => {
        if (!note) return null;
        const event = imported.events[imported.pitchesToSource[pitchIndex]];
        return {
          wire: { number: note.number, octave: note.octave, duration_units: event?.durationUnits },
          pitchIndex,
        };
      })
      .filter(Boolean);
    const arranged = callWasm("arrange_jianpu_sequence_to_jianzi", {
      notes: playable.map((row) => row.wire),
      tuning: "zheng",
    });
    if (arranged.error) {
      notes.push(`${name}: arrange 失败 ${arranged.error}`);
      continue;
    }
    let taken = 0;
    playable.forEach((row, i) => {
      const candidate = arranged.candidates_per_note[i]?.[0];
      if (!candidate) return; // 编排留白：没有落点，也就没有减字可测
      states.push({
        state: buildJianziState(candidate),
        source: `real#${name}#${row.pitchIndex}`,
      });
      taken++;
    });
    notes.push(`${name}: 取 ${taken}/${playable.length} 个落点（留白 ${arranged.unplaced?.length ?? 0}）`);
  }
  return { states, notes };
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

// 「必须被覆盖」的需求集：来自真数据（示例曲 + 真实琴曲），与字典/构造样本无关。
// 生成集与需求集分两条路记录——把 addValid 那一行删掉，下面的断言就该红。
const required = [];

for (const score of loadExampleScores()) {
  (score.notes ?? []).forEach((note, i) => {
    addValid(note.jianzi, `${score.id}#${i}`);
    required.push({ state: normalizeState(note.jianzi), source: `${score.id}#${i}` });
  });
}

const real = collectRealScoreStates();
for (const r of real.states) {
  addValid(r.state, r.source);
  required.push({ state: normalizeState(r.state), source: r.source });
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

// 覆盖率断言：需求集里每一个状态都必须在生成集里出现（同一 normalizeState 口径）。
const missing = required.filter((r) => !validMap.has(stateKey(r.state)));
if (missing.length > 0) {
  console.error(`✗ 减字状态覆盖不全：${missing.length}/${required.length} 条未进 golden.valid`);
  for (const m of missing.slice(0, 10)) {
    console.error(`  ${m.source} -> ${stateKey(m.state)}`);
  }
  process.exit(1);
}

const golden = {
  _comment:
    "由 scripts/gen-ime-golden.mjs 生成；不要手改。合法集来自 example-scores.ts、MusicXML 夹具经真实 WASM 转谱、内置字典与特征轴补充，非法集按 spec FR-2 约束表构造。",
  version: 1,
  valid,
  invalid,
};

mkdirSync(join(HERE, "fixtures"), { recursive: true });
const serialized = JSON.stringify(golden, null, 2) + "\n";

if (CHECK) {
  // 判据是逐字节相等（不做「语义等价」的宽松比对）：一旦允许格式漂移，
  // 手改夹具就又没人拦得住了。差异摘要按 text 对齐给，行号在插入后会整体错位。
  if (!existsSync(OUT)) {
    console.error(`✗ 缺 ${OUT}：跑 node scripts/gen-ime-golden.mjs 生成`);
    process.exit(1);
  }
  if (readFileSync(OUT, "utf8") === serialized) {
    console.log(`✓ 黄金集与源逐字节一致（合法 ${valid.length} 条 / 非法 ${invalid.length} 条）`);
  } else {
    console.error(
      "✗ scripts/fixtures/ime-golden.json 与生成结果不一致 —— 夹具被手改，或源变了没重生成。" +
        "跑 node scripts/gen-ime-golden.mjs",
    );
    const onDisk = new Map(
      JSON.parse(readFileSync(OUT, "utf8")).valid.map((v) => [v.text ?? stateKey(v.state), v]),
    );
    const now = new Map(valid.map((v) => [v.text ?? stateKey(v.state), v]));
    const onlyDisk = [...onDisk.keys()].filter((k) => !now.has(k));
    const onlyNew = [...now.keys()].filter((k) => !onDisk.has(k));
    console.error(
      `  条数 ${onDisk.size} → ${now.size}；仅在夹具 ${onlyDisk.length} 条，仅在生成集 ${onlyNew.length} 条`,
    );
    for (const k of onlyDisk.slice(0, 6)) console.error(`  - 夹具独有 ${onDisk.get(k).id}「${k}」`);
    for (const k of onlyNew.slice(0, 6)) console.error(`  + 生成独有 ${now.get(k).id}「${k}」`);
    process.exit(1);
  }
} else {
  writeFileSync(OUT, serialized);
  console.log(`黄金集已生成：${OUT}`);
}
console.log(`合法谱字 ${valid.length} 条，非法组合 ${invalid.length} 条`);
const countFrom = (pred) => valid.filter((v) => v.sources.some(pred)).length;
const isTagged = (s) => /^(real|dictionary|constructed)#/.test(s);
console.log(
  `来源覆盖：示例曲谱 ${countFrom((s) => !isTagged(s))} 条，` +
    `真实琴曲 ${countFrom((s) => s.startsWith("real#"))} 条，` +
    `字典 ${countFrom((s) => s.startsWith("dictionary#"))} 条，` +
    `构造 ${countFrom((s) => s.startsWith("constructed#"))} 条`,
);
console.log(
  `覆盖断言：需求集 ${required.length} 个状态（去重后 ${new Set(required.map((r) => stateKey(r.state))).size} 条）全部 ∈ golden.valid`,
);
for (const line of real.notes) console.log(`  夹具 ${line}`);