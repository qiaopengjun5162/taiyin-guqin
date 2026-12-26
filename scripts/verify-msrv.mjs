#!/usr/bin/env node
/**
 * MSRV 唯一来源闸门 —— 编译器版本只准写在一处，其余地方必须继承或对账。
 *
 * ## 为什么需要这道闸门（healthcheck D-1 收口）
 *
 * 2026-11-14 的团队体检记下 D-1：`rust-version = "1.88"` 分别写在
 * `crates/taiyin-core/Cargo.toml`、`crates/taiyin-server/Cargo.toml` 和
 * `.github/workflows/build.yml` 的 msrv job 里，靠注释提醒「记得同步」。
 * 注释不是防线：调高一个 crate 忘了另一个、或改了 Cargo.toml 忘了改 CI，
 * 两边都自洽、无人报错——直到某天一个用新语法的 crate 在 1.88 上炸掉，
 * 或 CI 用 1.88 跑着一个声称 1.90 的 workspace。
 *
 * 2026-12-26 起改成**一份真相 + 继承**：
 *   - 根 `Cargo.toml` 的 `[workspace.package] rust-version` 是唯一字面量；
 *   - 每个 crate 只写 `rust-version.workspace = true`，不再自带版本号；
 *   - CI 的 `msrv` job 仍要有一个具体工具链（GitHub Actions 不会读 TOML），
 *     所以这里的脚本把它与 workspace 声明对账。
 *
 * 安全公告 ID 的同源不在本脚本职责内：早已由
 * `scripts/verify-audit-exemptions.mjs` 守住 `.cargo/audit.toml ↔ build.yml`。
 *
 * ## 判据
 *
 * 1. 根 Cargo.toml 有 `[workspace.package] rust-version = "X"`（恰好一个）；
 * 2. `crates/*\/Cargo.toml` 每个都只写 `rust-version.workspace = true`
 *    —— 缺继承、写死字面量、`= false` 都会红；
 * 3. CI `msrv:` job 的 `toolchain:` 与 job 名称里的版本都等于 X。
 *
 * 用法：
 *   node scripts/verify-msrv.mjs
 *   node scripts/verify-msrv.mjs --self-test   # 8 条变异，证明闸门不会假绿
 * 退出码 1 = 不同源或有 crate 未继承。
 *
 * 本脚本只读；自测变异只在内存副本上做，不写回、不改任何源码。
 */

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT_CARGO = "Cargo.toml";
const CI = ".github/workflows/build.yml";

/** 取 `[section]` 段内的非注释行；找不到段返回 null。 */
function sectionLines(text, header) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === header);
  if (start < 0) return null;
  const out = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (/^\[.+\]$/.test(trimmed)) break;
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    out.push(trimmed);
  }
  return out;
}

/** 根 Cargo.toml → `[workspace.package] rust-version`，恰好一条。 */
export function parseWorkspaceMsrv(text) {
  const lines = sectionLines(text, "[workspace.package]");
  if (lines === null) return { error: "根 Cargo.toml 找不到 [workspace.package] 段" };
  const hits = lines
    .map((l) => l.match(/^rust-version\s*=\s*"([^"]+)"\s*(?:#.*)?$/))
    .filter(Boolean);
  if (hits.length === 0) {
    return { error: "根 Cargo.toml 的 [workspace.package] 缺少 rust-version = \"X\"" };
  }
  if (hits.length > 1) {
    return { error: `根 Cargo.toml 的 [workspace.package] 里 rust-version 出现 ${hits.length} 次（重复键）` };
  }
  return { version: hits[0][1] };
}

/** 单个 crate Cargo.toml → 是否只以 workspace 继承声明 MSRV。 */
export function parseCrateMsrv(text) {
  const lines = sectionLines(text, "[package]");
  if (lines === null) return { error: "找不到 [package] 段" };
  let inherited = 0;
  for (const line of lines) {
    if (/^rust-version\.workspace\s*=\s*false\b/.test(line)) {
      return { error: "写了 rust-version.workspace = false（显式关闭继承）" };
    }
    if (/^rust-version\.workspace\s*=\s*true\b/.test(line)) {
      inherited += 1;
      continue;
    }
    if (/^rust-version\s*=/.test(line)) {
      return { error: "声明了独立字面量 rust-version（第二份真相，必须改用 rust-version.workspace = true）" };
    }
  }
  if (inherited === 0) {
    return { error: "缺少 rust-version.workspace = true（新 crate 忘了继承）" };
  }
  if (inherited > 1) {
    return { error: `rust-version.workspace = true 出现 ${inherited} 次（重复键）` };
  }
  return { ok: true };
}

/** build.yml 的 `msrv:` job → 名称里的版本 + toolchain 版本。 */
export function parseMsrvJob(yamlText) {
  const lines = yamlText.split(/\r?\n/);
  const start = lines.findIndex((l) => /^  msrv:\s*(?:#.*)?$/.test(l));
  if (start < 0) return { error: "build.yml 里找不到 msrv job（MSRV 门禁被删了？）" };
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^  [A-Za-z0-9_-]+:\s*(?:#.*)?$/.test(lines[i])) {
      end = i;
      break;
    }
  }
  const block = lines.slice(start + 1, end).filter((l) => {
    const t = l.trim();
    return t !== "" && !t.startsWith("#");
  });

  const names = block
    .map((l) => l.match(/^\s*name:\s*MSRV\s*\(rust-version\s+([^)]+)\)\s*$/))
    .filter(Boolean);
  const toolchains = block
    .map((l) => l.match(/^\s*toolchain:\s*["']?([0-9]+\.[0-9]+(?:\.[0-9]+)?)["']?\s*$/))
    .filter(Boolean);

  if (names.length !== 1) {
    return { error: `msrv job 应当恰好有 1 行 name: MSRV (rust-version X)，实际 ${names.length} 行` };
  }
  if (toolchains.length !== 1) {
    return { error: `msrv job 应当恰好有 1 行 toolchain: "X"，实际 ${toolchains.length} 行` };
  }
  return { nameVersion: names[0][1].trim(), toolchain: toolchains[0][1] };
}

/** 纯函数检查：传入三份输入，返回检查项与失败原因。 */
export function check({ rootCargo, crates, ciYaml }) {
  const checks = [];
  const failures = [];
  const addCheck = (ok, message, detail = "") => {
    checks.push({ ok, message, detail });
    if (!ok) failures.push(detail || message);
  };

  const ws = parseWorkspaceMsrv(rootCargo);
  if (ws.error) {
    addCheck(false, "根 Cargo.toml 有唯一的 workspace MSRV", ws.error);
    return { checks, failures };
  }
  addCheck(
    true,
    `workspace MSRV = ${ws.version}（Cargo.toml [workspace.package]）`,
  );

  const crateProblems = [];
  for (const { path, text } of crates) {
    const res = parseCrateMsrv(text);
    if (res.error) crateProblems.push(`${path}: ${res.error}`);
  }
  addCheck(
    crateProblems.length === 0,
    `${crates.length} 个 crate 只继承 workspace MSRV`,
    crateProblems.join("；"),
  );

  const job = parseMsrvJob(ciYaml);
  if (job.error) {
    addCheck(false, "CI msrv job 可解析", job.error);
    return { checks, failures };
  }
  addCheck(
    job.toolchain === ws.version,
    `CI msrv toolchain = ${ws.version}`,
    `CI msrv toolchain ${job.toolchain} ≠ workspace rust-version ${ws.version}`,
  );
  addCheck(
    job.nameVersion === ws.version,
    `CI msrv job 名称 = MSRV (rust-version ${ws.version})`,
    `CI msrv job 名称写 ${job.nameVersion} ≠ workspace rust-version ${ws.version}`,
  );

  return { checks, failures };
}

function baseInputs() {
  const rootCargo = readFileSync(resolve(ROOT, ROOT_CARGO), "utf8");
  const cratesDir = resolve(ROOT, "crates");
  const crates = readdirSync(cratesDir)
    .map((name) => join("crates", name, "Cargo.toml"))
    .filter((rel) => existsSync(resolve(ROOT, rel)))
    .sort()
    .map((path) => ({ path, text: readFileSync(resolve(ROOT, path), "utf8") }));
  const ciYaml = readFileSync(resolve(ROOT, CI), "utf8");
  return { rootCargo, crates, ciYaml };
}

function report(result) {
  for (const c of result.checks) {
    console.log(`${c.ok ? "✓" : "✗"} ${c.message}${c.ok ? "" : ` — ${c.detail}`}`);
  }
  const passed = result.checks.length - result.failures.length;
  console.log(`\nMSRV 同源：PASS ${passed} / FAIL ${result.failures.length}`);
  return result.failures.length === 0 ? 0 : 1;
}

function selfTest() {
  const base = baseInputs();
  const mustReplace = (text, from, to) => {
    if (!text.includes(from)) throw new Error(`自测基线找不到要替换的片段：${from}`);
    return text.replace(from, to);
  };

  /** 替换指定 crate 的 manifest 文本。 */
  const mutateCrate = (name, from, to) => ({
    ...base,
    crates: base.crates.map((c) =>
      c.path === `crates/${name}/Cargo.toml` ? { ...c, text: mustReplace(c.text, from, to) } : c,
    ),
  });

  const mutations = [
    {
      name: "workspace 版本改了、CI 没跟",
      input: { ...base, rootCargo: mustReplace(base.rootCargo, 'rust-version = "1.88"', 'rust-version = "1.87"') },
      expect: "CI msrv toolchain 1.88 ≠ workspace rust-version 1.87",
    },
    {
      name: "crate 回写独立字面量",
      input: mutateCrate("taiyin-core", "rust-version.workspace = true", 'rust-version = "1.88"'),
      expect: "声明了独立字面量 rust-version",
    },
    {
      name: "新 crate 忘了继承",
      input: mutateCrate("taiyin-server", "rust-version.workspace = true\n", ""),
      expect: "缺少 rust-version.workspace = true",
    },
    {
      name: "显式关闭继承",
      input: mutateCrate("taiyin-core", "rust-version.workspace = true", "rust-version.workspace = false"),
      expect: "rust-version.workspace = false",
    },
    {
      name: "CI toolchain 漂移",
      input: { ...base, ciYaml: mustReplace(base.ciYaml, 'toolchain: "1.88"', 'toolchain: "1.89"') },
      expect: "CI msrv toolchain 1.89 ≠ workspace rust-version 1.88",
    },
    {
      name: "CI job 名称漂移",
      input: { ...base, ciYaml: mustReplace(base.ciYaml, "MSRV (rust-version 1.88)", "MSRV (rust-version 1.87)") },
      expect: "CI msrv job 名称写 1.87",
    },
    {
      name: "缺少 [workspace.package] 段",
      input: {
        ...base,
        rootCargo: mustReplace(base.rootCargo, "\n[workspace.package]\n", "\n[workspace.packages]\n"),
      },
      expect: "找不到 [workspace.package] 段",
    },
    {
      name: "workspace 重复声明 rust-version",
      input: {
        ...base,
        rootCargo: mustReplace(
          base.rootCargo,
          'rust-version = "1.88"',
          'rust-version = "1.88"\nrust-version = "1.88"',
        ),
      },
      expect: "rust-version 出现 2 次（重复键）",
    },
  ];

  let bad = 0;
  for (const m of mutations) {
    const result = check(m.input);
    const caught = result.failures.some((f) => f.includes(m.expect));
    if (!caught) bad += 1;
    const shown = result.failures.length ? `（${result.failures[0]}）` : "—— 假绿！";
    const actual = caught ? shown : `（实际失败：${result.failures.join("；") || "无"}）`;
    console.log(`${caught ? "✓" : "✗"} 变异「${m.name}」${caught ? "被拦下" : "漏过"}${actual}`);
  }
  console.log(`\n--self-test: PASS ${mutations.length - bad} / FAIL ${bad}`);
  return bad === 0 ? 0 : 1;
}

function main() {
  if (process.argv.includes("--self-test")) return selfTest();
  return report(check(baseInputs()));
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  process.exit(main());
}
