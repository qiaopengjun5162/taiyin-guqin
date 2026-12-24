#!/usr/bin/env node
/**
 * 核心输入法三路径一致 + 误输闸门（AC-1 / AC-2）。
 *
 * 用法：
 *   node scripts/verify-ime.mjs            # 真实 WASM；M0 基线报告模式，M1 起硬判红
 *   node scripts/verify-ime.mjs --strict   # 基线阶段也按 AC-1/AC-2 硬判红
 *   node scripts/verify-ime.mjs --self-test  # 合成数据变异验证闸门自身
 *
 * 判据（黄金集 `scripts/fixtures/ime-golden.json`）：
 *   - 合法集：点选 / 汉字 / 缩写三条路径都要得到与黄金条目一致的 `JianziState`
 *     与 `jianzi_to_text` 渲染串；一致率 100% 才通过；
 *   - 非法集：每条都要被拒（Block 级问题里含 expectedBlock 约束 id），
 *     且每条问题都带非空 `id` 与 `messageKey`；软约束（Warn）不阻断。
 *
 * # 为什么分两段
 *
 * M0 阶段只有旧 WASM（`parse_jianzi_text` / `parse_rapid_input` / `jianzi_to_text`），
 * 没有统一会话入口，所以先跑基线读数（明确打印「基线」二字，退出码 0 除非 `--strict`）。
 * M1 一旦导出 `ime_new` / `ime_apply` / `ime_validate`，本脚本自动切换为严格闸门：
 * 三条路径真的通过同一会话命令序列执行，不再借用旧解析器拼结果。
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const GOLDEN_PATH = join(HERE, "fixtures/ime-golden.json");
const WASM_DIR = join(ROOT, "apps/web/wasm");

const LEFT_TO_FULL = { 夕: "名", 亻: "食" };
const ACTION_TO_FULL = {
  勹: "勾",
  木: "抹",
  乚: "挑",
  乇: "托",
  丁: "打",
  尸: "劈",
  擘: "劈",
  倽: "摘",
};

/** 归一到可比较的规范形状：偏旁字形与全字写法视为同一个部件。 */
export function canonState(raw) {
  const s = raw ?? {};
  const left = s.leftFinger ?? null;
  const action = s.rightAction ?? null;
  return {
    toneType: s.toneType ?? null,
    rhythmMode: s.rhythmMode ?? null,
    leftFinger: left === null ? null : (LEFT_TO_FULL[left] ?? left),
    hui: s.hui ?? null,
    fen: s.fen ?? null,
    slide: s.slide ?? null,
    structureMark: s.structureMark ?? null,
    rightAction: action === null ? null : (ACTION_TO_FULL[action] ?? action),
    stringNumber: s.stringNumber ?? null,
  };
}

export function sameState(a, b) {
  return JSON.stringify(canonState(a)) === JSON.stringify(canonState(b));
}

function stateKeyRaw(state) {
  return JSON.stringify(canonState(state));
}

/** 连打码不携带结构记号，基线脚本按前缀补上（与 jianzi_rapid 的 STRUCTURE 表一致）。 */
const STRUCTURE_CODE = [
  ["少息", "xx"],
  ["大息", "dx"],
  ["再作", "zz"],
  ["从头再作", "cz"],
  ["入拍", "rp"],
];

/**
 * 纯函数评估器：输入黄金集与三条路径的运行器，输出一致率 / 失败明细。
 * 运行器抛错或返回 `{ error }` 都算该路径失败（不静默吞掉）。
 */
export function evaluatePaths(valid, invalid, { paths, validate, showText = (s) => s }) {
  const failures = [];
  let consistent = 0;

  for (const entry of valid) {
    const pathNames = Object.keys(paths);
    let entryOk = true;
    for (const name of pathNames) {
      let got;
      try {
        got = paths[name](entry);
      } catch (err) {
        got = { error: err instanceof Error ? err.message : String(err) };
      }
      if (!got || got.error) {
        failures.push({
          id: entry.id,
          path: name,
          reason: got?.error ? `运行失败：${got.error}` : "运行器无返回",
        });
        entryOk = false;
        continue;
      }
      if (!sameState(got.state, entry.state)) {
        failures.push({
          id: entry.id,
          path: name,
          reason: `状态不一致：期望 ${JSON.stringify(canonState(entry.state))}，得到 ${JSON.stringify(canonState(got.state))}`,
        });
        entryOk = false;
      }
      const rendered = got.text ?? null;
      if (rendered !== entry.text) {
        failures.push({
          id: entry.id,
          path: name,
          reason: `渲染串不一致：期望「${entry.text}」，得到「${rendered}」`,
        });
        entryOk = false;
      }
    }
    if (entryOk) consistent++;

    if (validate) {
      let issues;
      try {
        issues = validate(entry.state);
      } catch (err) {
        failures.push({
          id: entry.id,
          path: "validate",
          reason: `校验抛错：${err instanceof Error ? err.message : String(err)}`,
        });
        continue;
      }
      for (const issue of issues ?? []) {
        if (!issue || typeof issue.id !== "string" || !issue.id) {
          failures.push({ id: entry.id, path: "validate", reason: "问题缺少 id" });
        }
        if (typeof issue?.messageKey !== "string" || !issue.messageKey) {
          failures.push({
            id: entry.id,
            path: "validate",
            reason: `问题 ${issue?.id ?? "?"} 缺少 messageKey`,
          });
        }
      }
      const blocking = (issues ?? []).filter((i) => i && i.level === "Block");
      if (blocking.length > 0) {
        failures.push({
          id: entry.id,
          path: "validate",
          reason: `合法谱字被 Block：${blocking.map((i) => i.id).join(",")}`,
        });
      }
    }
  }

  let rejected = 0;
  const invalidFailures = [];
  if (validate) {
    for (const entry of invalid) {
      let issues;
      try {
        issues = validate(entry.state);
      } catch (err) {
        invalidFailures.push({
          id: entry.id,
          reason: `校验抛错：${err instanceof Error ? err.message : String(err)}`,
        });
        continue;
      }
      const list = issues ?? [];
      const malformed = list.filter(
        (i) => !i || typeof i.id !== "string" || !i.id || typeof i.messageKey !== "string" || !i.messageKey,
      );
      if (malformed.length > 0) {
        invalidFailures.push({ id: entry.id, reason: "存在问题缺少 id 或 messageKey" });
        continue;
      }
      const blockIds = new Set(list.filter((i) => i.level === "Block").map((i) => i.id));
      const missing = (entry.expectedBlock ?? []).filter((id) => !blockIds.has(id));
      if (missing.length > 0) {
        invalidFailures.push({
          id: entry.id,
          reason: `期望命中 ${entry.expectedBlock.join(",")}，实际 Block=[${[...blockIds].join(",")}]`,
        });
        continue;
      }
      rejected++;
    }
  }

  return {
    consistent,
    total: valid.length,
    rate: valid.length ? consistent / valid.length : 1,
    failures,
    rejected,
    invalidTotal: invalid.length,
    invalidFailures,
    checkedValidation: Boolean(validate),
    showText,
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

  const golden = JSON.parse(readFileSync(GOLDEN_PATH, "utf8"));
  const first = golden.valid[0];
  if (!first) {
    console.error("黄金集为空");
    process.exit(1);
  }
  const sampleValid = [first];
  const sampleInvalid = golden.invalid[0] ? [golden.invalid[0]] : [];

  const goodRunner = (e) => ({ state: e.state, text: e.text });
  const base = { 点选: goodRunner, 汉字: goodRunner, 缩写: goodRunner };

  // 1. 三条路径全一致 + 合法无 Block + 非法命中预期约束 → 不误报
  const ok = evaluatePaths(sampleValid, sampleInvalid, {
    paths: base,
    validate: (state) => {
      const isBad = sameState(state, sampleInvalid[0]?.state);
      if (isBad) {
        return (sampleInvalid[0].expectedBlock ?? []).map((id) => ({
          id,
          level: "Block",
          messageKey: `ime.issue.${id}`,
        }));
      }
      return [];
    },
  });
  assert("一致样本不误报", ok.rate === 1 && ok.failures.length === 0 && ok.rejected === sampleInvalid.length);

  // 2. 汉字路径状态不一致 → 必须报失败
  const wrongState = evaluatePaths(sampleValid, [], {
    paths: {
      ...base,
      汉字: (e) => ({ state: { ...e.state, hui: "一" }, text: e.text }),
    },
  });
  assert("状态不一致被识别", wrongState.rate === 0 && wrongState.failures.some((f) => f.path === "汉字"));

  // 3. 渲染串不一致 → 必须报失败
  const wrongText = evaluatePaths(sampleValid, [], {
    paths: {
      ...base,
      缩写: (e) => ({ state: e.state, text: `${e.text}错` }),
    },
  });
  assert("渲染串不一致被识别", wrongText.rate === 0 && wrongText.failures.some((f) => f.reason.includes("渲染串")));

  // 4. 运行器抛错 → 必须报失败而不是静默通过
  const thrown = evaluatePaths(sampleValid, [], {
    paths: {
      ...base,
      点选: () => {
        throw new Error("boom");
      },
    },
  });
  assert("运行器异常被识别", thrown.rate === 0 && thrown.failures.some((f) => f.reason.includes("boom")));

  // 5. 非法组合未被拒 / 缺约束 id → 必须报失败
  const notRejected = evaluatePaths([], sampleInvalid, {
    paths: {},
    validate: () => [],
  });
  assert("非法组合漏拒被识别", notRejected.rejected === 0 && notRejected.invalidFailures.length === 1);

  // 6. 问题缺 messageKey → 必须报失败
  const noKey = evaluatePaths([], sampleInvalid, {
    paths: {},
    validate: () =>
      (sampleInvalid[0].expectedBlock ?? []).map((id) => ({ id, level: "Block", messageKey: "" })),
  });
  assert("问题缺 messageKey 被识别", noKey.invalidFailures.length === 1);

  // 7. 合法谱字被 Block（软约束误升级） → 必须报失败
  const softBlocks = evaluatePaths(sampleValid, [], {
    paths: base,
    validate: () => [{ id: "C-HUI-13-FEN", level: "Block", messageKey: "ime.issue.hui13" }],
  });
  assert("合法谱字被 Block 被识别", softBlocks.failures.some((f) => f.reason.includes("合法谱字被 Block")));

  if (bad) {
    console.error(`\n✗ self-test ${bad} 项失败——闸门自己不可信`);
    process.exit(1);
  }
  console.log("\n✓ self-test 7 项全过");
}

if (process.argv.includes("--self-test")) {
  selfTest();
  process.exit(0);
}

const strict = process.argv.includes("--strict");
const golden = JSON.parse(readFileSync(GOLDEN_PATH, "utf8"));

if (!existsSync(join(WASM_DIR, "taiyin_core.js"))) {
  console.error("✗ 找不到 apps/web/wasm/taiyin_core.js；先跑 just build-wasm");
  process.exit(2);
}

const mod = await import(pathToFileURL(join(WASM_DIR, "taiyin_core.js")).href);
const wasmBytes = readFileSync(join(WASM_DIR, "taiyin_core_bg.wasm"));
await mod.default({ module_or_path: wasmBytes });

function parseJson(raw, label) {
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`${label} 返回非 JSON`);
  }
}

function jianziToText(state) {
  return parseJson(mod.jianzi_to_text(JSON.stringify({ state })), "jianzi_to_text");
}

const hasIme = ["ime_new", "ime_apply", "ime_validate"].every((n) => typeof mod[n] === "function");

function applyCommand(snapshot, command) {
  const out = parseJson(
    mod.ime_apply(JSON.stringify({ snapshot, command })),
    `ime_apply(${command.type})`,
  );
  if (!out.ok) {
    throw new Error(`${command.type} 被拒：${out.error?.code} ${out.error?.message}`);
  }
  return out;
}

function commitFrom(update) {
  const commit = (update.effects ?? []).find((e) => e && e.type === "Commit");
  if (!commit) return null;
  const draft = commit.noteDraft ?? commit.draft ?? commit;
  return draft.jianzi ?? draft.state ?? null;
}

function startSession(state) {
  const init = parseJson(
    mod.ime_new(JSON.stringify({ toneType: state.toneType })),
    "ime_new",
  );
  if (!init.ok) throw new Error(`ime_new 被拒：${init.error?.code} ${init.error?.message}`);
  return init.snapshot ?? init;
}

function validateState(state) {
  const out = parseJson(mod.ime_validate(JSON.stringify({ state })), "ime_validate");
  if (!out.ok) throw new Error(`ime_validate 被拒：${out.error?.code} ${out.error?.message}`);
  return out.issues ?? [];
}

function codeForState(state) {
  const dictState = {
    toneType: state.toneType,
    leftFinger: state.leftFinger,
    hui: state.hui,
    fen: state.fen,
    slide: state.slide,
    rightAction: state.rightAction,
    stringNumber: state.stringNumber,
  };
  const encoded = parseJson(
    mod.encode_jianzi_batch(JSON.stringify({ notes: [dictState] })),
    "encode_jianzi_batch",
  );
  const code = encoded.codes?.[0];
  if (!code) return null;
  const suffix = STRUCTURE_CODE.find(([mark]) => mark === state.structureMark)?.[1] ?? "";
  return `${code}${suffix}`;
}

let runners;
let modeLabel;

if (hasIme) {
  modeLabel = "严格闸门";
  const slots = ["leftFinger", "hui", "fen", "slide", "rightAction", "stringNumber", "structureMark"];

  runners = {
    paths: {
      点选: (entry) => {
        let snapshot = startSession(entry.state);
        for (const slot of slots) {
          const value = entry.state[slot];
          if (value === null || value === undefined) continue;
          snapshot = applyCommand(snapshot, { type: "SetSlot", slot, value }).snapshot;
        }
        const update = applyCommand(snapshot, { type: "Confirm" });
        const committed = commitFrom(update);
        if (!committed) throw new Error("确认后没有产出 Commit");
        return { state: committed, text: jianziToText(committed) };
      },
      汉字: (entry) => {
        let snapshot = startSession(entry.state);
        let update = applyCommand(snapshot, { type: "InputText", text: entry.text });
        let committed = commitFrom(update);
        if (!committed) {
          snapshot = update.snapshot;
          update = applyCommand(snapshot, { type: "Confirm" });
          committed = commitFrom(update);
        }
        if (!committed) throw new Error("输入汉字后无法提交");
        return { state: committed, text: jianziToText(committed) };
      },
      缩写: (entry) => {
        const code = codeForState(entry.state);
        if (!code) throw new Error("黄金状态编不出缩写码");
        let snapshot = startSession(entry.state);
        let update = applyCommand(snapshot, { type: "InputText", text: code, autoCommit: true });
        let committed = commitFrom(update);
        if (!committed) {
          snapshot = update.snapshot;
          update = applyCommand(snapshot, { type: "Confirm" });
          committed = commitFrom(update);
        }
        if (!committed) throw new Error(`缩写 ${code} 无法提交`);
        return { state: committed, text: jianziToText(committed) };
      },
    },
    validate: validateState,
  };
} else {
  modeLabel = "基线报告";
  runners = {
    paths: {
      点选: (entry) => {
        const text = jianziToText(entry.state);
        return { state: entry.state, text };
      },
      汉字: (entry) => {
        const state = parseJson(mod.parse_jianzi_text(JSON.stringify({ text: entry.text })), "parse_jianzi_text");
        if (!state || state.error) throw new Error(`parse_jianzi_text 返回 ${JSON.stringify(state)}`);
        return { state, text: jianziToText(state) };
      },
      缩写: (entry) => {
        const code = codeForState(entry.state);
        if (!code) throw new Error("黄金状态编不出缩写码");
        const parsed = parseJson(
          mod.parse_rapid_input(JSON.stringify({ input: code, tone: entry.state.toneType, force: true })),
          "parse_rapid_input",
        );
        if (!parsed || parsed.error) throw new Error(`parse_rapid_input 返回 ${JSON.stringify(parsed)}`);
        if (!parsed.complete) throw new Error(`缩写 ${code} 未解析完整`);
        return { state: parsed.state, text: jianziToText(parsed.state) };
      },
    },
    validate: null,
  };
}

const result = evaluatePaths(golden.valid, golden.invalid, runners);

console.log(`模式：${modeLabel}${hasIme ? "" : "（M1 前无 ime_* 导出，按基线记录）"}`);
console.log(`黄金集：${GOLDEN_PATH}`);
console.log(
  `合法集三路径一致率：${(result.rate * 100).toFixed(1)}% (${result.consistent}/${result.total})`,
);
if (result.checkedValidation) {
  console.log(`非法集拒绝率：${(result.rejected / result.invalidTotal * 100).toFixed(1)}% (${result.rejected}/${result.invalidTotal})`);
} else {
  console.log(`非法集拒绝率：基线未测（0/${result.invalidTotal}）——统一校验入口 ime_validate 尚未导出`);
}

const failures = [...result.failures, ...result.invalidFailures.map((f) => ({ ...f, path: "validate" }))];
if (failures.length > 0) {
  console.log(`\n失败明细（前 20 条，共 ${failures.length} 条）：`);
  for (const f of failures.slice(0, 20)) {
    console.log(`  ${f.id} [${f.path}] ${f.reason}`);
  }
}

const pass =
  result.rate === 1 &&
  result.failures.length === 0 &&
  (!result.checkedValidation || (result.rejected === result.invalidTotal && result.invalidFailures.length === 0));

if (pass) {
  console.log("\n✓ 三路径一致 + 误输闸门通过");
  process.exit(0);
}

if (strict) {
  console.error("\n✗ 严格模式：一致率或拒绝率未达标");
  process.exit(1);
}

if (!hasIme) {
  console.log("\n基线报告完成（M0 不判红；M1 导出 ime_* 后自动转为严格闸门）");
  process.exit(0);
}

console.error("\n✗ 严格闸门失败");
process.exit(1);