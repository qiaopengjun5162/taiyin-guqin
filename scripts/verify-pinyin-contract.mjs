#!/usr/bin/env node
/**
 * 拼音表契约闸门 —— 「简谱读法 → 数字」这张 7 条映射，两处必须同源。
 *
 * 为什么要有这个脚本：
 *   2026-11-29 拼音表迁进 `crates/taiyin-core/src/pinyin.rs` 后，前端
 *   `pinyin-dict.ts` 仍然保留了一份 `JIANPU_ENTRIES`（7 条）。
 *
 *   保留是有意的：简谱粘贴时每个 token 查一次，跨 WASM 要 2.7µs，
 *   本地查表 <0.1µs，差 27 倍。但这个保留正是本项目已经踩过三次的坑——
 *   同一张表两处实现，漂开后**没有任何信号**：
 *     - `san` 在核心里映射成 3、在前端映射成 4，简谱读出来就是另一个音
 *     - 没有一处会红，只有用户听出来「这个 3 怎么不对」
 *
 *   所以这份「刻意保留的副本」必须由闸门盯着，而不是靠注释提醒。
 *
 * 两处口径：
 *   ① crates/taiyin-core/src/pinyin.rs —— JIANPU_ENTRIES
 *   ② apps/web/src/lib/pinyin-dict.ts  —— JIANPU_ENTRIES
 *
 * 另守一条语义约束：核心里 `pinyin_to_jianpu` 必须是**精确匹配**（`==`），
 * 不是前缀匹配。写成 `starts_with` 会让 `san4` 也返回 "3"，
 * 而简谱输入要的是确定的一个数字。
 *
 * 用法：node scripts/verify-pinyin-contract.mjs
 *       node scripts/verify-pinyin-contract.mjs --self-test   # 证明闸门不会假绿
 * 退出码 1 = 契约被破坏，或自测里某条变异没被抓到。
 *
 * 本脚本**只读**：变异只在内存副本上做，不写回源码。
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const FILES = {
  rust: "crates/taiyin-core/src/pinyin.rs",
  ts: "apps/web/src/lib/pinyin-dict.ts",
};

function readAll() {
  const out = {};
  for (const [k, rel] of Object.entries(FILES)) {
    out[k] = readFileSync(resolve(ROOT, rel), "utf8");
  }
  return out;
}

/** 从 Rust 的 `JIANPU_ENTRIES` 抽出 (拼音, 数字) 对。 */
function parseRustTable(src) {
  const start = src.indexOf("const JIANPU_ENTRIES");
  if (start < 0) return [];
  const end = src.indexOf("];", start);
  const block = src.slice(start, end);
  const pairs = [];
  for (const m of block.matchAll(/\("([a-z]+)",\s*"(\d)"\)/g)) {
    pairs.push([m[1], m[2]]);
  }
  return pairs;
}

/** 从 TS 的 `JIANPU_ENTRIES` 抽出 (拼音, 数字) 对。 */
function parseTsTable(src) {
  const start = src.indexOf("const JIANPU_ENTRIES");
  if (start < 0) return [];
  const end = src.indexOf("};", start);
  const block = src.slice(start, end);
  const pairs = [];
  for (const m of block.matchAll(/^\s*([a-z]+):\s*"(\d)",?$/gm)) {
    pairs.push([m[1], m[2]]);
  }
  return pairs;
}

function check(files) {
  const failures = [];
  const rust = parseRustTable(files.rust);
  const ts = parseTsTable(files.ts);

  if (rust.length === 0) {
    failures.push({ name: "Rust JIANPU_ENTRIES 解析为空", detail: "锚点可能已失效" });
  }
  if (ts.length === 0) {
    failures.push({ name: "TS JIANPU_ENTRIES 解析为空", detail: "锚点可能已失效" });
  }
  if (failures.length > 0) return { failures, rust, ts };

  const rustMap = new Map(rust);
  const tsMap = new Map(ts);

  // ① 键集相同
  for (const [k, v] of rustMap) {
    if (!tsMap.has(k)) {
      failures.push({ name: `前端缺键「${k}」`, detail: `核心映射到 ${v}` });
    } else if (tsMap.get(k) !== v) {
      failures.push({
        name: `键「${k}」映射不一致`,
        detail: `核心 ${v} / 前端 ${tsMap.get(k)}`,
      });
    }
  }
  for (const k of tsMap.keys()) {
    if (!rustMap.has(k)) {
      failures.push({ name: `前端多出键「${k}」`, detail: `核心没有，简谱会读出核心不认的数字` });
    }
  }

  // ② 两边都不能有重复键（Map 会静默吞掉后者）
  if (rustMap.size !== rust.length) {
    failures.push({ name: "Rust 表有重复键", detail: `${rust.length} 条 → ${rustMap.size} 个键` });
  }
  if (tsMap.size !== ts.length) {
    failures.push({ name: "TS 表有重复键", detail: `${ts.length} 条 → ${tsMap.size} 个键` });
  }

  // ③ 数字必须是 1–7
  for (const [k, v] of rustMap) {
    if (!/^[1-7]$/.test(v)) {
      failures.push({ name: `「${k}」映射到非法数字 ${v}`, detail: "简谱只有 1–7" });
    }
  }

  // ④ 核心必须是精确匹配，不是前缀匹配
  const fnStart = files.rust.indexOf("pub fn pinyin_to_jianpu");
  if (fnStart < 0) {
    failures.push({ name: "找不到 pinyin_to_jianpu", detail: "函数可能被改名或删除" });
  } else {
    const fnBody = files.rust.slice(fnStart, files.rust.indexOf("\n}", fnStart));
    if (/starts_with/.test(fnBody)) {
      failures.push({
        name: "pinyin_to_jianpu 用了前缀匹配",
        detail: "简谱输入要精确数字，starts_with 会让 san4 也返回 3",
      });
    }
    if (!/==\s*p|p\s*==|\*\s*k\s*==/.test(fnBody)) {
      failures.push({
        name: "pinyin_to_jianpu 不是精确匹配",
        detail: "找不到相等比较，可能被改成别的匹配方式",
      });
    }
  }

  return { failures, rust, ts };
}

function report(failures, label) {
  if (failures.length === 0) {
    console.log(`${label}: PASS`);
    return 0;
  }
  for (const f of failures) {
    console.log(`✗ ${f.name}${f.detail ? ` —— ${f.detail}` : ""}`);
  }
  console.log(`${label}: FAIL ${failures.length}`);
  return 1;
}

function selfTest(base) {
  const mutations = [
    {
      name: "前端某一项数字改错",
      key: "ts",
      from: 'san: "3",',
      to: 'san: "4",',
    },
    {
      name: "前端删掉一项",
      key: "ts",
      from: '  qi: "7",\n',
      to: "",
    },
    {
      name: "前端多出一项",
      key: "ts",
      from: '  qi: "7",',
      to: '  qi: "7",\n  ba: "8",',
    },
    {
      name: "核心改数字",
      key: "rust",
      from: '("san", "3")',
      to: '("san", "4")',
    },
    {
      name: "核心把精确匹配改成前缀匹配",
      key: "rust",
      from: "    JIANPU_ENTRIES\n        .iter()\n        .find(|(k, _)| *k == p)",
      to: "    JIANPU_ENTRIES\n        .iter()\n        .find(|(k, _)| k.starts_with(&p))",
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
    const files = { ...base, [m.key]: mutated };
    const result = check(files);
    const caught = result.failures.length > 0;
    // 防假抓到：解析整体失效也会让检查全红，那不是闸门有效
    const healthy = result.rust.length > 0 && result.ts.length > 0;
    if (!healthy) {
      console.log(`✗ 变异「${m.name}」让解析整体失效（假抓到）`);
      bad += 1;
      continue;
    }
    console.log(
      `${caught ? "✓" : "✗"} 变异「${m.name}」被拦下` + (caught ? "" : " —— 假绿！"),
    );
    if (!caught) bad += 1;
  }
  console.log(`\n--self-test: PASS ${mutations.length - bad} / FAIL ${bad}`);
  return bad === 0 ? 0 : 1;
}

function main() {
  const base = readAll();
  const baseline = check(base);
  if (baseline.failures.length > 0) {
    return report(baseline.failures, "当前契约");
  }
  console.log("✓ 当前契约基线全绿\n");
  if (process.argv.includes("--self-test")) {
    return selfTest(base);
  }
  return report(baseline.failures, "拼音表契约");
}

process.exit(main());
