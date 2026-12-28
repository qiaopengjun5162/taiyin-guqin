#!/usr/bin/env node
/**
 * 时值码契约闸门 —— 「时值汉字 ↔ 码尾数字 ↔ 拍数」三者必须自洽。
 *
 * 为什么要有这个脚本：
 *   时值码（全=1 / 二分=2 / 四分=4 / 八分=8 / 十六分=16）写错一位，后果不是显示难看，
 *   是「十六分」被读成「全」，差十六倍时值——听起来是两首曲子。
 *   这类表以前在 Rust 与前端各有一份，两边的单测各测各的，改了一头、另一头没跟，
 *   两边都还是绿的。
 *
 * ## 2026-12-01 口径变更：前端那张表没了
 *
 * 文本导出迁进 `score_text.rs` 之后，`score-export.ts` 的 `DURATION_CODE`
 * （汉字 → 数字）被删掉了——码在核心拼，前端只剩拼 wire 与触发下载。
 * 闸门却还要求它存在，于是从那天起**天天报红**：
 *
 *     四处都解析出内容（非空） — Rust 5 / TS 0 / Union 5 / Beats 5
 *     Rust DURATION_TOKENS ↔ TS DURATION_CODE 互为逆映射 — …… TS=缺失
 *     DURATION_CODE 键集合 == Duration 联合 — TS （空）
 *
 * 更糟的是它**红而不响**：CI 里这一步写成 `node X --self-test && node X`，
 * 而 `bash -e` 不管 `A && B` 里 A 的失败（只认整条 AND 列表的「最后一个命令」），
 * 于是基线红的脚本以 0 退出、CI 一直绿。红着的闸门比没有闸门更坏：
 * 它训练人忽略 ✗。两处都已修（闸门口径见 `docs/error-ledger.md` L-036，
 * CI 接线见 L-035）。
 *
 * ## 现在守什么
 *
 * 三处口径：
 *   ① crates/taiyin-core/src/jianzi_code.rs  —— DURATION_TOKENS：码数字 → 汉字（唯一一份码表）
 *   ② apps/web/src/lib/types.ts              —— Duration 联合：界面能表达的时值汉字
 *   ③ crates/taiyin-core/src/jianpu_parse.rs —— units_of 的匹配臂：每个时值都要能算拍数
 *
 * 加一条**算术不变量**：`码数字 × 拍数单位 == 32`（一张全音符 = 32 个 1/8 拍单位）。
 * 它比「两张表逐项相等」更硬——不需要第三份拷贝当裁判，
 * 码表或拍数表任意一边漂了，乘出来立刻不是 32。
 *
 * 另守一条**顺序**约束：`DURATION_TOKENS` 里 "16" 必须排在 "1" 前面，
 * 否则 `find` 会把「十六分」先匹配成「全」。集合相同但顺序错了，别处全都查不出来。
 *
 * 用法：node scripts/verify-duration-code-contract.mjs
 *       node scripts/verify-duration-code-contract.mjs --self-test   # 8 条变异，证明闸门不会假绿
 * 退出码 1 = 契约被破坏，或自测里某条变异没被抓到。
 *
 * 本脚本**只读**：从磁盘读三个文件，变异只在内存副本上做，不写回、不改任何源码。
 * 按项目惯例保持为本地工具，不接 CI（脚本本身不产生外部依赖，也不会因依赖库更新变红）。
 */

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const FILES = {
  jianziCodeRs: "crates/taiyin-core/src/jianzi_code.rs",
  typesTs: "apps/web/src/lib/types.ts",
  jianpuParseRs: "crates/taiyin-core/src/jianpu_parse.rs",
};

/** 一张全音符 = 32 个 1/8 拍单位（`units_of` 的口径）。 */
const WHOLE_NOTE_UNITS = 32;

/** 截出从 startRe 到 endRe 之间的一段，锚点找不到就返回空串（由健康度检查兜底）。 */
function section(text, startRe, endRe) {
  const start = text.search(startRe);
  if (start < 0) return "";
  const rest = text.slice(start);
  const end = rest.search(endRe);
  return end < 0 ? rest : rest.slice(0, end);
}

function quoted(text) {
  return [...text.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

function parse(files) {
  // ① Rust 码表：保留**顺序**，顺序本身是被检查的对象。
  const rustSection = section(files.jianziCodeRs, /const DURATION_TOKENS/, /\n\];/);
  const rustTable = [...rustSection.matchAll(/\(\s*"([^"]+)"\s*,\s*"([^"]+)"\s*\)/g)].map(
    (m) => ({ digit: m[1], label: m[2] }),
  );

  // ② Duration 联合类型：界面合法的时值汉字。
  const unionSection = section(files.typesTs, /export type Duration\s*=/, /;/);
  const durationUnion = quoted(unionSection);

  // ③ 时值 → 拍数：实现在 Rust（`jianpu_parse::units_of`）。
  //    2026-11-29 从 `jianzi.ts` 的 switch 迁来；迁移时必须同步改锚点，
  //    否则闸门会红——但它红得对：「每个时值都要能算拍数」换实现后仍然必须成立。
  const beatsSection = section(files.jianpuParseRs, /pub fn units_of/, /\n\}/);
  const beatsPairs = [...beatsSection.matchAll(/"([^"]+)"\s*=>\s*(\d+)/g)].map((m) => ({
    label: m[1],
    units: Number(m[2]),
  }));
  const beatsCases = beatsPairs.map((p) => p.label);
  const unitsByLabel = Object.fromEntries(beatsPairs.map((p) => [p.label, p.units]));

  return { rustTable, durationUnion, beatsCases, unitsByLabel };
}

function sameSet(a, b) {
  if (a.length !== b.length) return false;
  const sa = new Set(a);
  const sb = new Set(b);
  if (sa.size !== a.length || sb.size !== b.length) return false; // 重复项也算破坏
  return [...sa].every((v) => sb.has(v));
}

function fmt(list) {
  return list.length ? list.join(" / ") : "（空）";
}

/** 返回 {checks:[{name, ok, detail}], failures:[]}。check 名保持稳定，自测按名字断言。 */
function check(p) {
  const checks = [];
  const add = (name, ok, detail = "") => checks.push({ name, ok, detail });
  const rustDigits = p.rustTable.map((r) => r.digit);
  const rustLabels = p.rustTable.map((r) => r.label);

  add(
    "三处都解析出内容（非空）",
    p.rustTable.length > 0 && p.durationUnion.length > 0 && p.beatsCases.length > 0,
    `Rust ${p.rustTable.length} / Union ${p.durationUnion.length} / Beats ${p.beatsCases.length}`,
  );

  add(
    "Rust 数字与汉字均无重复",
    new Set(rustDigits).size === rustDigits.length &&
      new Set(rustLabels).size === rustLabels.length,
    `数字 ${fmt(rustDigits)}；汉字 ${fmt(rustLabels)}`,
  );

  add(
    "Rust 数字都是十进制正整数",
    rustDigits.every((d) => /^[1-9][0-9]*$/.test(d)),
    fmt(rustDigits),
  );

  // 算术不变量：码数字是「几分之一张全音符」的分母，拍数单位是分子。
  // 任意一边漂了，乘出来就不是 32。这条不需要第三份拷贝当裁判。
  const products = p.rustTable.map(({ digit, label }) => {
    const units = p.unitsByLabel[label];
    if (units === undefined) return `${label}：拍数缺失`;
    return `${label}：${digit}×${units}=${Number(digit) * units}`;
  });
  add(
    "码数字 × 拍数单位 == 32（一张全音符）",
    p.rustTable.length > 0 &&
      p.rustTable.every(({ digit, label }) => {
        const units = p.unitsByLabel[label];
        return units !== undefined && Number(digit) * units === WHOLE_NOTE_UNITS;
      }),
    fmt(products),
  );

  add(
    "Rust 时值汉字集合 == Duration 联合",
    sameSet(rustLabels, p.durationUnion),
    `Rust ${fmt(rustLabels)}；Union ${fmt(p.durationUnion)}`,
  );

  add(
    "时值→拍数实现的时值集合 == Duration 联合",
    sameSet(p.beatsCases, p.durationUnion),
    `case ${fmt(p.beatsCases)}；Union ${fmt(p.durationUnion)}`,
  );

  // 顺序陷阱：find() 按表顺序取第一个匹配，"16" 必须比 "1" 靠前。
  const i16 = rustDigits.indexOf("16");
  const i1 = rustDigits.indexOf("1");
  add(
    'Rust 表中 "16" 排在 "1" 之前（否则十六分读成全）',
    i16 >= 0 && i1 >= 0 && i16 < i1,
    `index(16)=${i16} index(1)=${i1}`,
  );

  const failures = checks.filter((c) => !c.ok);
  return { checks, failures };
}

function readAll() {
  const out = {};
  for (const [key, rel] of Object.entries(FILES)) {
    out[key] = readFileSync(resolve(ROOT, rel), "utf8");
  }
  return out;
}

function report(result, label) {
  for (const c of result.checks) {
    console.log(`${c.ok ? "✓" : "✗"} ${c.name}${c.ok ? "" : ` — ${c.detail}`}`);
  }
  const passed = result.checks.length - result.failures.length;
  console.log(`${label}: PASS ${passed} / FAIL ${result.failures.length}`);
  return result.failures.length === 0 ? 0 : 1;
}

/**
 * 变异验证：每条都必须被判红；expect 指定时必须由**那一条**检查抓到，
 * 防止「改哪儿都全红」式的假抓到。变异只改数据/顺序，不改解析锚点。
 */
function selfTest(base) {
  const mutations = [
    {
      name: "Rust 把十六分的码从 16 改成 32",
      key: "jianziCodeRs",
      from: '("16", "十六分")',
      to: '("32", "十六分")',
      expect: "码数字 × 拍数单位 == 32（一张全音符）",
    },
    {
      name: "Rust 把 16 挪到 1 后面（集合不变，只坏顺序）",
      key: "jianziCodeRs",
      from: '    ("16", "十六分"),\n    ("1", "全"),',
      to: '    ("1", "全"),\n    ("16", "十六分"),',
      expect: 'Rust 表中 "16" 排在 "1" 之前（否则十六分读成全）',
    },
    {
      name: "Rust 表插入重复数字",
      key: "jianziCodeRs",
      from: '    ("4", "四分"),',
      to: '    ("4", "四分"),\n    ("4", "十六分"),',
      expect: "Rust 数字与汉字均无重复",
    },
    {
      name: "Rust 数字写成非十进制",
      key: "jianziCodeRs",
      from: '("8", "八分")',
      to: '("eight", "八分")',
      expect: "Rust 数字都是十进制正整数",
    },
    {
      name: "Rust 码表的汉字拼错（四分 → 四分之）",
      key: "jianziCodeRs",
      from: '("4", "四分")',
      to: '("4", "四分之")',
      expect: "Rust 时值汉字集合 == Duration 联合",
    },
    {
      name: "Duration 联合新增三十二分但别处没跟",
      key: "typesTs",
      from: 'export type Duration = "全" | "二分" | "四分" | "八分" | "十六分";',
      to: 'export type Duration = "全" | "二分" | "四分" | "八分" | "十六分" | "三十二分";',
      expect: "Rust 时值汉字集合 == Duration 联合",
    },
    {
      name: "units_of 少了十六分分支",
      key: "jianpuParseRs",
      from: '        "十六分" => 2,\n',
      to: "",
      expect: "时值→拍数实现的时值集合 == Duration 联合",
    },
    {
      name: "units_of 把四分算成 4 单位（拍数表漂了）",
      key: "jianpuParseRs",
      from: '        "四分" => 8,',
      to: '        "四分" => 4,',
      expect: "码数字 × 拍数单位 == 32（一张全音符）",
    },
  ];

  let bad = 0;
  for (const m of mutations) {
    const original = base[m.key];
    const mutated = original.replace(m.from, m.to);
    if (mutated === original) {
      console.log(`✗ 变异「${m.name}」没有改动任何文本（锚点失效）`);
      bad += 1;
      continue;
    }
    const parsed = parse({ ...base, [m.key]: mutated });
    // 防「假抓到」：解析整体失效（锚点被改坏、集合全空）也会全红，那不是闸门有效。
    const healthy =
      parsed.rustTable.length > 0 &&
      parsed.durationUnion.length > 0 &&
      parsed.beatsCases.length > 0;
    if (!healthy) {
      console.log(`✗ 变异「${m.name}」让解析整体失效（假抓到）`);
      bad += 1;
      continue;
    }
    const result = check(parsed);
    const caught = result.failures.some((f) => f.name === m.expect);
    console.log(
      `${caught ? "✓" : "✗"} 变异「${m.name}」被「${m.expect}」拦下` +
        (caught ? "" : ` —— 实际红的是：${result.failures.map((f) => f.name).join("、") || "无"}`),
    );
    if (!caught) bad += 1;
  }
  console.log(`\n--self-test: PASS ${mutations.length - bad} / FAIL ${bad}`);
  return bad === 0 ? 0 : 1;
}

/**
 * 串联节奏线条契约（verify-rhythm-contract.mjs）：减时/增时线映射在
 * TS/Rust/Lean 三处重复实现，PR #36 曾因此漂移。GitHub 集成无 workflows
 * 写权限，无法给 CI 新增独立步骤，故挂在本脚本（CI 已跑）之后串联执行，
 * 自测模式同样串联其 --self-test。任一失败，本脚本退出码非零。
 */
function runChained(script) {
  const { spawnSync } = createRequire(import.meta.url)("node:child_process");
  const args = [resolve(ROOT, `scripts/${script}`)];
  if (process.argv.includes("--self-test")) args.push("--self-test");
  const r = spawnSync(process.execPath, args, { stdio: "inherit" });
  return r.status === 0;
}

function runRhythmContract() {
  // 节奏线条 + 分位/徽位换算两道契约同理串联（均无独立 CI 步骤权限）
  return runChained("verify-rhythm-contract.mjs") && runChained("verify-fen-hui-contract.mjs");
}

function main() {
  const base = readAll();
  // 基线本身必须先绿，否则「变异被抓到」可能只是因为原本就红。
  const baseline = check(parse(base));
  if (baseline.failures.length > 0) {
    return report(baseline, "当前契约");
  }
  console.log("✓ 当前契约基线全绿\n");
  const rhythmOk = runRhythmContract();
  if (process.argv.includes("--self-test")) {
    return selfTest(base) === 0 && rhythmOk ? 0 : 1;
  }
  const code = report(baseline, "时值码契约");
  return code === 0 && rhythmOk ? 0 : 1;
}

process.exit(main());
