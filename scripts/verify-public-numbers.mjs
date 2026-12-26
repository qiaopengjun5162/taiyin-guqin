#!/usr/bin/env node
/**
 * 对外数字闸门 —— 文档里引用的「可实测数字」必须与真实实现一致。
 *
 * # 为什么需要它（2026-11-29 实测踩到）
 *
 * `docs/pitch.md` 与 `project-ppt.html` 都写着「敲一个简谱 1，
 * 琴上有 **134 个位置**」。而实测界面显示 **34 个**：
 *
 *   正调、简谱 1（不加八度）→ `translate_jianpu` 返回 34 个候选
 *
 * 134 是更早的口径（7 弦 × 13 徽 = 91，再叠加指法与音色的组合），
 * 那之后候选生成加了音高筛选：**只有真能弹出该音高的弦×徽位才留下**。
 * 于是 134 里的 100 个位置弹不出这个音——对外引用它是虚假宣传。
 *
 * 这个错误活了很久，因为**没有任何机制核对文档里的数字**。
 * 而数字类宣传语是最容易被引用、也最容易被当成把柄的。
 *
 * # 它查什么
 *
 * 每个数字要么标 `可实测`（必须跑出同样的值），要么标 `快照`（不校验，
 * 但要写明日期）。没有标注的数字视为待补，不判红——避免一刀切制造噪音。
 *
 * 目前只校验「查音位数量」这一条：它是唯一被反复引用的数字。
 *
 * # 用法
 *
 *   node scripts/verify-public-numbers.mjs
 *   node scripts/verify-public-numbers.mjs --self-test
 *
 * 退出码 1 = 文档数字与实现不符。
 */

import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** 文档里引用这个数字的位置。 */
const DOCS = [
  "docs/pitch.md",
  "docs/competitive-analysis.md",
  "docs/preview/project-ppt.html",
  "apps/web/src/app/page.tsx",
  "apps/web/src/features/workbench/score-workbench.tsx",
];

/**
 * 哪些文件**允许**出现这个数字。
 *
 * 首屏文案 2026-12-26 起在 `features/workbench/score-workbench.tsx`（page.tsx 只剩装配），
 * 所以两处都扫；其余文档也有正当引用。这里列出来是为了在有人写错新数字时能指出
 * 「你写的是 134，实现是 34」。
 */
const KNOWN_STALE = 134;

/**
 * 用真实 WASM 算「正调下简谱 1 有多少个候选」。
 *
 * 不硬编码 34：候选生成逻辑改一次，这个数字就该跟着变，
 * 而闸门应该**跟着实现走**，不是跟着我上次看到的值走。
 */
async function measureCandidateCount() {
  const wasmPath = resolve(ROOT, "apps/web/wasm/taiyin_core.js");
  const binPath = resolve(ROOT, "apps/web/wasm/taiyin_core_bg.wasm");
  if (!existsSync(wasmPath) || !existsSync(binPath)) {
    throw new Error("缺少 WASM 产物，先跑 just build-wasm");
  }
  const mod = await import(wasmPath);
  await mod.default(readFileSync(binPath));
  const raw = mod.translate_jianpu_to_jianzi(
    JSON.stringify({ number: 1, octave: 0, tuning: "zheng" }),
  );
  const parsed = JSON.parse(raw);
  if (parsed.error) throw new Error(`WASM 返回错误：${parsed.error}`);
  return parsed.candidates.length;
}

/**
 * 抽出文档里出现的「N 个位置 / N 处落点 / N 处能弹出它」类表述。
 *
 * ⚠️ 这个正则必须覆盖**实际用过的所有说法**。
 * 第一版只写了「处落点」，而首屏文案写的是「34 处能弹出它」，
 * 于是它被判成「无数字引用」——**最关键的那处反而没被守**。
 * 这是 L-017「测的不是真东西」的同一个形状：正则写得像在测，
 * 实际漏掉了要测的对象。
 */
function extractNumberClaims(text) {
  const out = [];
  for (const m of text.matchAll(/(\d+)\s*(?:个位置|处落点|处能弹出|个候选|处可弹)/g)) {
    out.push(Number(m[1]));
  }
  return out;
}

export function check(files, actual) {
  const checks = [];
  const add = (name, ok, detail = "") => checks.push({ name, ok, detail });

  add(`实测候选数可算出（=${actual}）`, Number.isInteger(actual) && actual > 0);

  for (const [rel, text] of Object.entries(files)) {
    const claims = extractNumberClaims(text);
    if (claims.length === 0) {
      add(`${rel}：无数字引用`, true);
      continue;
    }
    const stale = claims.filter((n) => n === KNOWN_STALE);
    const wrong = claims.filter((n) => n !== actual && n !== KNOWN_STALE);
    add(
      `${rel}：引用的数字与实现一致`,
      stale.length === 0 && wrong.length === 0,
      [
        stale.length ? `仍写旧的 ${KNOWN_STALE}（实现是 ${actual}）` : "",
        wrong.length ? `未知数字 ${wrong.join("/")}（实现是 ${actual}）` : "",
      ]
        .filter(Boolean)
        .join("；"),
    );
  }

  return { checks, failures: checks.filter((c) => !c.ok) };
}

function report(result) {
  for (const c of result.checks) {
    console.log(`${c.ok ? "✓" : "✗"} ${c.name}${c.ok ? "" : ` — ${c.detail}`}`);
  }
  const passed = result.checks.length - result.failures.length;
  console.log(`\n对外数字：PASS ${passed} / FAIL ${result.failures.length}`);
  return result.failures.length === 0 ? 0 : 1;
}

/** 变异验证：把文档里正确的数字改回旧的，闸门必须红。 */
async function selfTest() {
  const actual = await measureCandidateCount();
  const base = {};
  for (const rel of DOCS) base[rel] = readFileSync(resolve(ROOT, rel), "utf8");

  const mutations = [
    {
      name: `把数字改回旧的 ${KNOWN_STALE}`,
      files: { ...base, "docs/pitch.md": base["docs/pitch.md"].replace(String(actual), String(KNOWN_STALE)) },
    },
    {
      /*
       * ⚠️ 必须替换**文案里的那一个**，不能用 `replace(String(actual), ...)`。
       *
       * PPT 的 `<style>` 里有 `rgba(...,.34,...)` —— `String(34)` 第一次匹配到的
       * 是那个颜色值，改完文案原封不动，于是这条变异假绿。
       * 这是「变异造错了」而不是「闸门瞎了」（L-009 的同款）。
       */
      name: "写一个既不等于实现也不等于旧值的数",
      files: {
        ...base,
        "docs/preview/project-ppt.html": base["docs/preview/project-ppt.html"].replace(
          `${actual} 处落点`,
          "999 处落点",
        ),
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
    const result = check(m.files, actual);
    const caught = result.failures.length > 0;
    console.log(`${caught ? "✓" : "✗"} 变异「${m.name}」${caught ? "被拦下" : "—— 假绿！"}`);
    if (!caught) bad += 1;
  }
  console.log(`\n--self-test: PASS ${mutations.length - bad} / FAIL ${bad}`);
  return bad === 0 ? 0 : 1;
}

async function main() {
  const actual = await measureCandidateCount();
  const files = {};
  for (const rel of DOCS) {
    const p = resolve(ROOT, rel);
    if (existsSync(p)) files[rel] = readFileSync(p, "utf8");
  }
  if (process.argv.includes("--self-test")) return selfTest();
  return report(check(files, actual));
}

process.exit(await main());
