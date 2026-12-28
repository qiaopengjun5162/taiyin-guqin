#!/usr/bin/env node
/**
 * WASM 产物新鲜度闸门：提交进 git 的 `.wasm` 必须与 Rust 源码同步。
 *
 * ## 为什么需要
 *
 * `apps/web/wasm/` 与 `apps/web/public/wasm/` 是**提交进仓库**的产物
 * （小程序探针与部分 CI 步骤直接复用，见 `.gitignore` 白名单）。
 * 这带来一个安静的失效模式：
 *
 *   改了 `crates/taiyin-core/src/**` → 忘记 `just build-wasm` →
 *   前端测试仍跑**旧** `.wasm` → 全绿。
 *
 * 2026-11-17 的连打解析器迁移就撞到过这个窗口：Rust 逻辑已改，
 * 但没重建产物时，跑真实 WASM 的用例测的是旧行为。CI 因为每次都重建
 * 所以不会绿得可疑，但**本地**会。这个脚本把「本地也能发现」补上。
 *
 * ## 判据
 *
 * 不看 mtime（git clone 后全变、不可靠），看**内容指纹**：
 * 把产物哈希写进 `wasm-manifest.json`，与源码树哈希比对。
 * 源码哈希覆盖 `crates/taiyin-core` 下会进入 wasm 的文件
 * （`.rs` / `Cargo.toml`）**加上仓库根 `Cargo.lock`**（依赖版本也决定 cdylib
 * 的机器码，2026-12-10 实测漏掉它会让「升级依赖后产物变旧」蒙混过关），
 * 排除 `pkg/` 与本文件自身。
 *
 * **`tests/` / `benches/` / `examples/` 不算**（2026-12-01 收窄）：
 * 它们是 cargo 的独立 target，一行都不会进 `cdylib`。
 * 之前把 `tests/` 也扫进去了，后果是「加一个集成测试文件」就判 WASM 过期，
 * 逼人去重建一个字节不会变的产物——闸门一旦开始要求无意义的动作，
 * 人就会养成「红了就 rebuild」的条件反射，真过期时也就没人细看了。
 * 只排除 **crate 根下的**这三个并列目录：`src/tests/` 这种模块目录仍属 lib 代码。
 *
 * **`#[cfg(test)]` 代码不算**（2026-12-28 方案 1）：内联测试模块、测试专用
 * 函数，以及 `#[cfg(test)] mod props;` 这类外部测试文件，一行都不会进
 * cdylib。之前它们全算进指纹，后果与上面 `tests/` 同型：只加属性测试的
 * PR（#56/#57/#58）也判 WASM 过期、连带校验器红，逼人重建字节不变的产物。
 * 指纹计算前先剥掉 cfg(test) 项（见 `stripCfgTest`）；剥离器认不出的形态
 * 一律**保留原文**（宁可误红，不可把生产代码剥掉假绿）。每次实跑先跑
 * 变异自测证明剥离器本身不会假绿（`--selftest` 可单独跑）。
 *
 * ## 用法
 *
 *   node scripts/verify-wasm-fresh.mjs           # 校验，过期则退出码 1
 *   node scripts/verify-wasm-fresh.mjs --write   # 重建后写回清单（just build-wasm 会调）
 *   node scripts/verify-wasm-fresh.mjs --selftest # 只跑剥离变异自测（实跑也会先跑）
 *
 * 本脚本**只读**源码；`--write` 只写 `wasm-manifest.json`。
 */

import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CORE_DIR = join(ROOT, "crates/taiyin-core");
const MANIFEST = join(ROOT, "crates/taiyin-core/wasm-manifest.json");
const ARTIFACTS = [
  "apps/web/wasm/taiyin_core_bg.wasm",
  "apps/web/public/wasm/taiyin_core_bg.wasm",
];

/** 只排除 crate 根下的独立 target 目录（它们不进 cdylib，见文件头）。 */
const NON_LIB_DIRS = new Set(["tests", "benches", "examples"]);

/**
 * 依赖锁文件：**必须**算进指纹，否则依赖升级后产物悄悄变旧而闸门仍绿。
 *
 * 2026-12-10 实测撞到：`cargo update -p serde_json --precise 1.0.157` 之后，
 * core 的 `src/` 与 `Cargo.toml` 一个字节没动，指纹不变、闸门绿；直到改了一行
 * 注释触发重建，产物才从 660,078 → 665,568 字节（+5.5KB）——说明依赖代码
 * 一直在进 cdylib，而指纹看不见它。这正是本脚本文件头要防的那种「绿得可疑」，
 * 只是漏了「依赖也算源码」这一半。
 *
 * 只加 `Cargo.lock`，不加根 `Cargo.toml`：后者的 `[workspace.lints]` 不产码，
 * 纳进来会让「加一条 lint」逼人重建字节不变的产物——文件头说过，闸门一旦开始
 * 要求无意义动作，真过期时也没人细看。
 */
const LOCKFILE = join(ROOT, "Cargo.lock");

/* ── cfg(test) 剥离器 ──────────────────────────────────────────────
 * 只处理本仓库实际出现的形态：`mod tests {…}`、`mod props;`、
 * 测试专用 `pub fn … {…}`、`use …;`。扫描时跳过注释、字符串、
 * 原始字符串与字符字面量，避免被里面的 `#[cfg(test)]` 或花括号骗到。
 * 任一步认不出就返回 null，调用方保留原文（fail-closed）。 */

function skipBlockComment(src, i) {
  let depth = 0;
  while (i < src.length) {
    if (src.startsWith("/*", i)) { depth += 1; i += 2; }
    else if (src.startsWith("*/", i)) { depth -= 1; i += 2; if (depth === 0) return i; }
    else i += 1;
  }
  return src.length;
}

/** 若 i 处是字符串/原始字符串/字符字面量，返回其结束下标（不含），否则 -1。 */
function skipLiteral(src, i) {
  const rest = src.slice(i, i + 8);
  const raw = rest.match(/^b?r(#+)"/);
  if (raw) {
    const close = '"' + raw[1];
    const end = src.indexOf(close, i + raw[0].length);
    return end < 0 ? src.length : end + close.length;
  }
  if (src[i] === '"' || (src[i] === "b" && src[i + 1] === '"')) {
    let j = i + (src[i] === "b" ? 2 : 1);
    while (j < src.length) {
      if (src[j] === "\\") j += 2;
      else if (src[j] === '"') return j + 1;
      else j += 1;
    }
    return src.length;
  }
  // 字符字面量 'x' / '\n' / b'x'；生命周期 'a 后面不是 '，不会误判。
  const ch = src.slice(i).match(/^b?'(?:\\(?:u\{[0-9a-fA-F_]+\}|x[0-9a-fA-F]{2}|.)|[^'\\])'/s);
  if (ch) return i + ch[0].length;
  return -1;
}

/** 从 i 起跳过空白与注释，返回下一个代码字符下标。 */
function skipTrivia(src, i) {
  while (i < src.length) {
    if (/\s/.test(src[i])) i += 1;
    else if (src.startsWith("//", i)) { const nl = src.indexOf("\n", i); i = nl < 0 ? src.length : nl + 1; }
    else if (src.startsWith("/*", i)) i = skipBlockComment(src, i);
    else break;
  }
  return i;
}

/** i 指向开括号时，返回配对闭括号的下一个下标；不配对返回 -1。 */
function scanBalanced(src, i, open, close) {
  let depth = 0;
  while (i < src.length) {
    if (src.startsWith("//", i)) { i = skipTrivia(src, i); continue; }
    if (src.startsWith("/*", i)) { i = skipBlockComment(src, i); continue; }
    const lit = skipLiteral(src, i);
    if (lit > 0) { i = lit; continue; }
    if (src[i] === open) depth += 1;
    else if (src[i] === close) { depth -= 1; if (depth === 0) return i + 1; }
    i += 1;
  }
  return -1;
}

/**
 * cfg(test) 属性之后那一项的结束下标（不含）；认不出返回 -1。
 * 项可以带其它属性；以 `;` 结尾（mod/use/类型别名）或以配平的
 * `{…}` 结尾（mod/fn/impl）；`const X = {…};` 这类带 `=` 的项
 * 在块之后继续吃到 `;`。
 */
function cfgTestItemEnd(src, i) {
  i = skipTrivia(src, i);
  while (src.startsWith("#[", i) || src.startsWith("#![", i)) {
    const end = scanBalanced(src, i + 1, "[", "]");
    if (end < 0) return -1;
    i = skipTrivia(src, end);
  }
  let paren = 0, bracket = 0, sawEquals = false;
  while (i < src.length) {
    if (src.startsWith("//", i) || src.startsWith("/*", i)) { i = skipTrivia(src, i); continue; }
    const lit = skipLiteral(src, i);
    if (lit > 0) { i = lit; continue; }
    const c = src[i];
    if (c === "(") paren += 1;
    else if (c === ")") paren -= 1;
    else if (c === "[") bracket += 1;
    else if (c === "]") bracket -= 1;
    else if (paren === 0 && bracket === 0 && c === "=" && src[i + 1] !== "=" && src[i + 1] !== ">") sawEquals = true;
    else if (paren === 0 && bracket === 0 && c === ";") return i + 1;
    else if (paren === 0 && bracket === 0 && c === "{") {
      const end = scanBalanced(src, i, "{", "}");
      if (end < 0) return -1;
      if (!sawEquals) return end;
      i = end;
      continue;
    } else if (paren === 0 && bracket === 0 && c === "}") return -1;
    i += 1;
  }
  return -1;
}

const CFG_TEST_ATTR = /#\[\s*cfg\s*\(\s*test\s*\)\s*\]/y;

/** 剥掉源码中所有 #[cfg(test)] 项；注释/字符串里的同名文本不动。 */
function stripCfgTest(src) {
  let out = "";
  let i = 0;
  while (i < src.length) {
    if (src.startsWith("//", i)) {
      const nl = src.indexOf("\n", i);
      const end = nl < 0 ? src.length : nl;
      out += src.slice(i, end); i = end; continue;
    }
    if (src.startsWith("/*", i)) {
      const end = skipBlockComment(src, i);
      out += src.slice(i, end); i = end; continue;
    }
    const lit = skipLiteral(src, i);
    if (lit > 0) { out += src.slice(i, lit); i = lit; continue; }
    CFG_TEST_ATTR.lastIndex = i;
    const m = CFG_TEST_ATTR.exec(src);
    if (m) {
      const end = cfgTestItemEnd(src, i + m[0].length);
      if (end > 0) { out += "\n"; i = end; continue; }
    }
    out += src[i];
    i += 1;
  }
  return out;
}

/** 把注释与字面量抹成空格（等长），供正则找外部测试模块声明。 */
function maskNonCode(src) {
  const chars = src.split("");
  let i = 0;
  while (i < src.length) {
    let end = -1;
    if (src.startsWith("//", i)) { const nl = src.indexOf("\n", i); end = nl < 0 ? src.length : nl; }
    else if (src.startsWith("/*", i)) end = skipBlockComment(src, i);
    else end = skipLiteral(src, i);
    if (end > i) {
      for (let j = i; j < end; j += 1) if (chars[j] !== "\n") chars[j] = " ";
      i = end;
    } else i += 1;
  }
  return chars.join("");
}

/** `#[cfg(test)] mod name;` 指向的外部文件（在 fileSet 内才算），否则 null。 */
function resolveExternalTestModule(file, name, fileSet) {
  const dir = dirname(file);
  const base = file.split("/").pop();
  const stem = base.replace(/\.rs$/, "");
  const modDir = ["mod", "lib", "main"].includes(stem) ? dir : join(dir, stem);
  for (const cand of [join(modDir, `${name}.rs`), join(modDir, name, "mod.rs")]) {
    if (fileSet.has(cand)) return cand;
  }
  return null;
}

/** 收集被 #[cfg(test)] mod 声明引用的外部测试文件集合。 */
function externalTestFiles(files) {
  const fileSet = new Set(files);
  const excluded = new Set();
  for (const file of files) {
    if (!file.endsWith(".rs")) continue;
    const masked = maskNonCode(readFileSync(file, "utf8"));
    for (const m of masked.matchAll(/#\[\s*cfg\s*\(\s*test\s*\)\s*\]\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_][A-Za-z0-9_]*)\s*;/g)) {
      const target = resolveExternalTestModule(file, m[1], fileSet);
      if (target) excluded.add(target);
    }
  }
  return excluded;
}

/** 递归收集参与编译的源文件（排除构建产物目录）。 */
function collectSources(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === "pkg" || entry === "target" || entry === "node_modules") continue;
    if (dir === CORE_DIR && NON_LIB_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      collectSources(full, out);
    } else if (/\.(rs|toml)$/.test(entry) && !/wasm-manifest\.json$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

/** 源码树指纹：按路径排序后逐个哈希，保证可重现。含 Cargo.lock（见上）。
 * .rs 先剥 cfg(test)（见文件头），外部测试文件整份排除。 */
function sourceFingerprint() {
  const all = collectSources(CORE_DIR).sort();
  const testFiles = externalTestFiles(all);
  const files = all.filter((f) => !testFiles.has(f));
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(relative(CORE_DIR, file));
    hash.update("\0");
    hash.update(file.endsWith(".rs") ? stripCfgTest(readFileSync(file, "utf8")) : readFileSync(file));
    hash.update("\0");
  }
  hash.update("[workspace:Cargo.lock]");
  hash.update("\0");
  hash.update(readFileSync(LOCKFILE));
  hash.update("\0");
  return { fingerprint: hash.digest("hex"), fileCount: files.length };
}

function sha256File(path) {
  try {
    return createHash("sha256").update(readFileSync(path)).digest("hex");
  } catch {
    return null;
  }
}

function buildManifest() {
  const { fingerprint, fileCount } = sourceFingerprint();
  const artifacts = {};
  for (const rel of ARTIFACTS) {
    artifacts[rel] = sha256File(join(ROOT, rel));
  }
  return { sourceFingerprint: fingerprint, sourceFileCount: fileCount, artifacts };
}

/**
 * 变异自测：证明剥离器「测试改动不算、生产改动必算」且不被
 * 字符串/注释里的假属性骗到。每次实跑（含 --write）先跑，
 * 剥离器坏了就先红，不许带着坏剥离器算指纹。
 */
function selfTest() {
  const base = [
    "pub fn prod() -> u8 { 1 }",
    "#[cfg(test)]",
    "mod tests { #[test] fn t() { assert_eq!(super::prod(), 1); } }",
    "pub fn after() -> u8 { 2 }",
    "",
  ].join("\n");
  const cases = [
    ["改测试模块内部 → 剥离后不变",
      stripCfgTest(base.replace("assert_eq!(super::prod(), 1)", "assert_eq!(super::prod(), 99)")) === stripCfgTest(base)],
    ["改生产代码 → 剥离后必须变",
      stripCfgTest(base.replace("pub fn prod() -> u8 { 1 }", "pub fn prod() -> u8 { 2 }")) !== stripCfgTest(base)],
    ["测试模块之后的生产代码不被吞",
      stripCfgTest(base).includes("pub fn after()") && !stripCfgTest(base).includes("mod tests")],
    ["cfg(test) 专用函数改动 → 剥离后不变",
      (() => { const s = "#[cfg(test)]\npub fn helper() -> u8 { 1 }\npub fn p() {}\n";
        return stripCfgTest(s.replace("{ 1 }", "{ 2 }")) === stripCfgTest(s); })()],
    ["字符串里的假属性不剥、改它必须变",
      (() => { const s = 'pub fn p() -> &\'static str { "#[cfg(test)] mod x { }" }\n';
        return stripCfgTest(s).includes("#[cfg(test)]") &&
          stripCfgTest(s.replace("mod x", "mod y")) !== stripCfgTest(s); })()],
    ["注释里的假属性不剥",
      stripCfgTest("// #[cfg(test)] 说明\npub fn p() {}\n").includes("#[cfg(test)]")],
    ["测试模块内嵌套花括号与原始字符串不提前结束",
      (() => { const s = '#[cfg(test)]\nmod tests { fn t() { let _ = r#"}"#; let _ = "}"; } }\npub fn after() {}\n';
        const out = stripCfgTest(s);
        return out.includes("pub fn after()") && !out.includes("mod tests"); })()],
    ["外部测试模块声明可解析（lib.rs 同级 / mod.rs 同级）",
      resolveExternalTestModule("/c/src/lib.rs", "props", new Set(["/c/src/props.rs"])) === "/c/src/props.rs" &&
      resolveExternalTestModule("/c/src/ime/mod.rs", "tests", new Set(["/c/src/ime/tests.rs"])) === "/c/src/ime/tests.rs" &&
      resolveExternalTestModule("/c/src/lib.rs", "nope", new Set(["/c/src/props.rs"])) === null],
  ];
  let bad = 0;
  for (const [name, ok] of cases) {
    if (!ok) { console.log(`✗ 变异自测失败：${name}`); bad += 1; }
  }
  if (bad === 0) console.log(`✓ cfg(test) 剥离变异自测 ${cases.length}/${cases.length}`);
  return bad === 0;
}

function main() {
  if (process.argv.includes("--selftest")) return selfTest() ? 0 : 1;
  if (!selfTest()) return 1;
  const write = process.argv.includes("--write");

  if (write) {
    const manifest = buildManifest();
    writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + "\n");
    console.log(`✓ 已写入 ${relative(ROOT, MANIFEST)}（源码 ${manifest.sourceFileCount} 个文件）`);
    return 0;
  }

  let recorded;
  try {
    recorded = JSON.parse(readFileSync(MANIFEST, "utf8"));
  } catch {
    console.log(
      "✗ 缺少 crates/taiyin-core/wasm-manifest.json。\n" +
        "  先跑 `just build-wasm`（它会重建产物并写回清单），再提交。",
    );
    return 1;
  }

  const current = buildManifest();
  let failed = 0;

  if (current.sourceFingerprint !== recorded.sourceFingerprint) {
    console.log(
      "✗ Rust 源码或 Cargo.lock 已变更，但提交的 .wasm 还是旧的：\n" +
        `   记录 ${recorded.sourceFingerprint.slice(0, 12)}（源码 ${recorded.sourceFileCount} 个文件 + Cargo.lock）\n` +
        `   当前 ${current.sourceFingerprint.slice(0, 12)}（源码 ${current.sourceFileCount} 个文件 + Cargo.lock）\n` +
        "   请运行 `just build-wasm` 重建并提交产物与清单。\n" +
        "   ⚠ 不重建的话，本地跑真实 WASM 的测试测的是旧逻辑——会「绿得很可疑」。",
    );
    failed += 1;
  }

  for (const rel of ARTIFACTS) {
    if (!current.artifacts[rel]) {
      console.log(`✗ 产物缺失：${rel}（运行 just build-wasm）`);
      failed += 1;
      continue;
    }
    if (current.artifacts[rel] !== recorded.artifacts?.[rel]) {
      console.log(
        `✗ 产物内容与清单不符：${rel}\n` +
          "   产物被重建但没更新清单，或产物本身被手改过。运行 `just build-wasm` 重新同步。",
      );
      failed += 1;
    }
  }

  if (failed === 0) {
    console.log("✓ wasm 产物与 Rust 源码同步");
    return 0;
  }
  // CI 例外（2026-12-28）：build.yml 在本步之后必跑 Build WASM 用当前源码
  // 重建产物，后续测试/构建用的都是重建版，提交版过期不会让 CI 测旧逻辑。
  // 若 CI 也硬红，改 Rust 核心的 PR 会被「提交二进制」卡死——而部分自动化
  // 通道（如 GitHub App 集成）根本推不了 .wasm。本地仍硬红：本地没有自动
  // 重建，过期产物正是本闸门要拦的「绿得很可疑」。CI 只降为警告并明说，
  // 不假装同步；提交版产物仍应由本地 just build-wasm 定期刷新。
  if (process.env.GITHUB_ACTIONS === "true") {
    console.log(
      "⚠ CI：提交的 .wasm 已过期（见上），但 CI 下一步会用当前源码重建，" +
        "后续步骤测的是重建版，故不拦截。本地请跑 just build-wasm 刷新提交版产物。",
    );
    return 0;
  }
  return 1;
}

process.exit(main());
