#!/usr/bin/env node
/**
 * Vercel 生产构建闸门：生产构建必须现编 WASM，前端调用必须在契约内。
 *
 * # 为什么需要（2026-12-29 实测）
 *
 * 两个 Vercel 项目 rootDirectory 都是 apps/web，构建命令 pnpm build，
 * 用仓库里提交的预编译 WASM。PR #62 起 Rust 新增导出、前端按新导出
 * 强类型调用，但提交态 .wasm 没跟上（d.ts 79 个导出，缺
 * analyze_melody 等），next build 类型检查必挂——生产部署自
 * 2026-12-28 起连环失败，线上停在 PR #61 时代。CI 的 web job 会
 * 先重建 WASM，测不出这个差异；这正是「CI 绿（或红得习以为常）、
 * 生产挂」的结构性盲区。详见 docs/sdd/vercel-production-gate/spec.md。
 *
 * # 判据（静态、秒级、不联网）
 *
 * A. 根 vercel.json 的 buildCommand 必须走
 *    scripts/build-static.sh（现编 WASM）。生产项目 Root
 *    Directory 必须是仓库根——子目录构建够不到 crates/
 *    （Vercel 官方限制，cd ../.. 实测失败），apps/web 的
 *    vercel.json 不得再作生产根，设置清单见规格第 6 节。
 * B. apps/web/src 里强类型调用的 WASM 导出
 *    （getWasmSync().xxx / wasm.xxx）必须都在
 *    crates/taiyin-core/wasm-exports.json 契约内；
 *    调用了契约外导出 = Rust 侧没导，生产必挂。
 * C. 契约导出数与 wasm-exports.json 的 count 字段一致。
 * D. scripts/build-static.sh 必须含
 *    `rustup target add wasm32-unknown-unknown`。2026-12-29
 *    Root Directory 改仓库根后首次 Redeploy 实测：Vercel
 *    构建机有 cargo、没 wasm32 target，wasm-pack 报
 *    "target not found in sysroot" 挂掉。只在 cargo 缺失时
 *    装工具链不够，target 必须无条件确保。
 * E. 测试文件里 vi.spyOn 的目标不得是 Record<string, unknown>
 *    强转。next build 类型检查覆盖 __tests__（tsconfig include 覆盖全部 ts/tsx），spyOn 要求目标属性是函数类型，unknown 值
 *    直接 TS2345。2026-12-29 实测：wasm32 与 wasm-pack 都过了，
 *    死在两处 lianmei 测试的 spyOn 类型。修法是给强转写明
 *    被 spy 的导出签名，不是关类型检查、不是 any。
 *
 * # 用法
 *   node scripts/verify-vercel-production.mjs
 *   node scripts/verify-vercel-production.mjs --self-test
 * 退出码 0 = 通过；1 = 有违规；2 = 环境问题（文件缺失）。
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function checkVercelConfig(name, jsonText) {
  const problems = [];
  let cfg;
  try {
    cfg = JSON.parse(jsonText);
  } catch {
    return [`${name}: 不是合法 JSON`];
  }
  const cmd = cfg.buildCommand ?? "";
  if (!cmd.includes("scripts/build-static.sh")) {
    problems.push(
      `${name}: buildCommand「${cmd}」未走 scripts/build-static.sh，` +
        "生产会用提交态旧 WASM（2026-12-29 事故形态）",
    );
  }
  return problems;
}

export function checkBuildScript(name, scriptText) {
  const problems = [];
  if (!/rustup\s+target\s+add\s+wasm32-unknown-unknown/.test(scriptText)) {
    problems.push(
      `${name}: 缺 rustup target add wasm32-unknown-unknown，` +
        "构建机有 cargo 没 target 时 wasm-pack 必挂（2026-12-29 实测）",
    );
  }
  return problems;
}

export function checkSpyOnTyping(name, sourceText) {
  const problems = [];
  if (
    /as unknown as Record<string, unknown>/.test(sourceText) &&
    /\.spyOn\(/.test(sourceText)
  ) {
    problems.push(
      `${name}: spyOn 目标是 Record<string, unknown> 强转，` +
        "next build 类型检查必 TS2345（2026-12-29 实测）；" +
        "请给强转写明被 spy 导出的函数签名",
    );
  }
  return problems;
}

function collectTestFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectTestFiles(p));
    else if (/\.test\.tsx?$/.test(entry.name)) out.push(p);
  }
  return out;
}

export function extractWasmCalls(sourceText) {
  const calls = new Set();
  for (const m of sourceText.matchAll(
    /(?:getWasmSync\(\)|wasm)\.([a-z_][a-z0-9_]*)\s*\(/g,
  )) {
    calls.add(m[1]);
  }
  return calls;
}

export function checkCallsAgainstContract(calls, contractExports) {
  const contract = new Set(contractExports);
  return [...calls]
    .filter((c) => !contract.has(c))
    .map((c) => `前端调用 WASM 导出 ${c} 不在 wasm-exports.json 契约内`);
}

function collectSourceFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "__tests__") out.push(...collectSourceFiles(p));
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(p);
    }
  }
  return out;
}

function runReal() {
  const problems = [];
  for (const rel of ["vercel.json"]) {
    const p = join(ROOT, rel);
    if (!existsSync(p)) {
      console.error(`环境问题：缺 ${rel}`);
      process.exit(2);
    }
    problems.push(...checkVercelConfig(rel, readFileSync(p, "utf8")));
  }
  const buildScript = "scripts/build-static.sh";
  const buildScriptPath = join(ROOT, buildScript);
  if (!existsSync(buildScriptPath)) {
    console.error(`环境问题：缺 ${buildScript}`);
    process.exit(2);
  }
  problems.push(
    ...checkBuildScript(buildScript, readFileSync(buildScriptPath, "utf8")),
  );
  const contractPath = join(ROOT, "crates/taiyin-core/wasm-exports.json");
  const contract = JSON.parse(readFileSync(contractPath, "utf8"));
  if (contract.count !== contract.exports.length) {
    problems.push(
      `wasm-exports.json count=${contract.count} 与 exports 长度 ${contract.exports.length} 不一致`,
    );
  }
  const calls = new Set();
  for (const f of collectSourceFiles(join(ROOT, "apps/web/src"))) {
    for (const c of extractWasmCalls(readFileSync(f, "utf8"))) calls.add(c);
  }
  problems.push(...checkCallsAgainstContract(calls, contract.exports));
  for (const f of collectTestFiles(join(ROOT, "apps/web/src"))) {
    problems.push(
      ...checkSpyOnTyping(f.slice(ROOT.length + 1), readFileSync(f, "utf8")),
    );
  }
  if (problems.length) {
    console.error("Vercel 生产构建闸门红：");
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(
    `Vercel 生产构建闸门绿：根 vercel.json 现编 WASM，` +
      `前端 ${calls.size} 个强类型 WASM 调用全在契约（${contract.exports.length} 个导出）内。`,
  );
}

function selfTest() {
  const cases = [
    [
      "裸 pnpm build 必须红",
      checkVercelConfig("x", JSON.stringify({ buildCommand: "pnpm build" }))
        .length > 0,
    ],
    [
      "现编 WASM 必须绿",
      checkVercelConfig(
        "x",
        JSON.stringify({ buildCommand: "bash scripts/build-static.sh" }),
      ).length === 0,
    ],
    [
      "apps/web 回到仓库根现编必须绿",
      checkVercelConfig(
        "x",
        JSON.stringify({
          buildCommand: "cd ../.. && bash scripts/build-static.sh",
        }),
      ).length === 0,
    ],
    [
      "构建脚本缺 wasm32 target 安装必须红",
      checkBuildScript("x", "wasm-pack build --target web").length > 0,
    ],
    [
      "构建脚本含 wasm32 target 安装必须绿",
      checkBuildScript(
        "x",
        "rustup target add wasm32-unknown-unknown\nwasm-pack build",
      ).length === 0,
    ],
    [
      "spyOn Record 强转必须红",
      checkSpyOnTyping(
        "x",
        "const w = m as unknown as Record<string, unknown>; vi.spyOn(w, 'f');",
      ).length > 0,
    ],
    [
      "spyOn 写明签名必须绿",
      checkSpyOnTyping(
        "x",
        "const w = m as unknown as { f: (s: string) => string }; vi.spyOn(w, 'f');",
      ).length === 0,
    ],
    [
      "非法 JSON 必须红",
      checkVercelConfig("x", "{oops").length > 0,
    ],
    [
      "契约外调用必须红",
      checkCallsAgainstContract(new Set(["analyze_melody"]), ["ime_new"])
        .length > 0,
    ],
    [
      "契约内调用必须绿",
      checkCallsAgainstContract(new Set(["ime_new"]), ["ime_new"]).length ===
        0,
    ],
    [
      "调用提取认 getWasmSync 与 wasm 两种形态",
      (() => {
        const c = extractWasmCalls(
          "getWasmSync().ime_new(x); wasm.analyze_melody(y); other.foo(z)",
        );
        return c.has("ime_new") && c.has("analyze_melody") && !c.has("foo");
      })(),
    ],
  ];
  let failed = 0;
  for (const [name, ok] of cases) {
    if (!ok) {
      console.error(`self-test 红：${name}`);
      failed++;
    }
  }
  if (failed) process.exit(1);
  console.log(`self-test 绿：${cases.length} 条变异/样本全对。`);
}

if (process.argv.includes("--self-test")) selfTest();
else runReal();
