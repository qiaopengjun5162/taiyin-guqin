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
 * ## 用法
 *
 *   node scripts/verify-wasm-fresh.mjs           # 校验，过期则退出码 1
 *   node scripts/verify-wasm-fresh.mjs --write   # 重建后写回清单（just build-wasm 会调）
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

/** 源码树指纹：按路径排序后逐个哈希，保证可重现。含 Cargo.lock（见上）。 */
function sourceFingerprint() {
  const files = collectSources(CORE_DIR).sort();
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(relative(CORE_DIR, file));
    hash.update("\0");
    hash.update(readFileSync(file));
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

function main() {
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
