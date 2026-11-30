#!/usr/bin/env node
/**
 * 派生数据闸门：一份真相、多处副本，内容必须逐字节相同。
 *
 * ## 为什么需要（2026-11-30）
 *
 * `template_index.json`（1.4MB）在仓库里存在两份：
 *   - `crates/taiyin-server/data/`  —— 服务端 `include_str!` 编进二进制
 *   - `apps/web/public/data/`       —— 浏览器 `fetch` 懒加载
 *
 * 以前是「跑 `export-rust`，再手工 `cp` 到 public」。这正是《制品即代码》
 * 那篇文章说的**配置双写**：忘了复制时，前端跑旧索引、后端跑新索引，
 * 同一个减字在两端识别成不同的名字——**而两边的测试都绿**。
 *
 * 复制这件事本身不该由人记住。现在 `template_match.py export-rust`
 * 用同一次求值写两处（`--out` 与 `--web-out`），源头只有一个。
 *
 * 这个脚本守下半场：万一有人绕过生成器手改了其中一份，或者改了
 * `--web-out` 路径却漏掉一处，这里会红。
 *
 * ## 判据
 *
 * 不比 mtime（git clone 后全变），比**内容哈希**：
 * 同组文件必须 SHA-256 相同。这与 `verify-wasm-fresh.mjs` 同一套思路。
 *
 * ## 用法
 *
 *   node scripts/verify-derived-data.mjs
 *
 * 退出码 1 = 有副本与真相不一致（打印哪一份不同、差多少字节）。
 *
 * 本脚本**只读**：不写任何文件。
 */

import { readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * 派生数据组：第一项是真相，其余是必须与它逐字节相同的副本。
 *
 * 加新组时只写这一处——不要在脚本里散落 if 分支。
 */
const GROUPS = [
  {
    name: "模板索引",
    // 真相是生成器直接写的那一份（tools/eval-jianzi/template_match.py 的 --out）
    truth: "crates/taiyin-server/data/template_index.json",
    copies: ["apps/web/public/data/template_index.json"],
    generatedBy: "python3 tools/eval-jianzi/template_match.py export-rust",
  },
];

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function main() {
  const failures = [];

  for (const group of GROUPS) {
    const truthPath = resolve(ROOT, group.truth);
    let truthBuf;
    try {
      truthBuf = readFileSync(truthPath);
    } catch {
      failures.push({
        group: group.name,
        message: `真相文件不存在：${group.truth}`,
        hint: `跑一次：${group.generatedBy}`,
      });
      continue;
    }
    const truthHash = createHash("sha256").update(truthBuf).digest("hex");

    for (const copy of group.copies) {
      const copyPath = resolve(ROOT, copy);
      let copyBuf;
      try {
        copyBuf = readFileSync(copyPath);
      } catch {
        failures.push({
          group: group.name,
          message: `副本缺失：${copy}`,
          hint: `跑一次：${group.generatedBy}`,
        });
        continue;
      }
      const copyHash = createHash("sha256").update(copyBuf).digest("hex");
      if (copyHash !== truthHash) {
        const truthSize = statSync(truthPath).size;
        const copySize = statSync(copyPath).size;
        failures.push({
          group: group.name,
          message:
            `副本与真相不一致：${copy}\n` +
            `        真相 ${group.truth}  ${truthSize} 字节  ${truthHash.slice(0, 12)}\n` +
            `        副本 ${copy}  ${copySize} 字节  ${copyHash.slice(0, 12)}`,
          hint: `跑一次：${group.generatedBy}（会同时写两处）`,
        });
      }
    }
  }

  if (failures.length === 0) {
    const total = GROUPS.reduce((n, g) => n + g.copies.length + 1, 0);
    console.log(`✓ 派生数据：${GROUPS.length} 组 / ${total} 个文件全部同步`);
    return 0;
  }

  for (const f of failures) {
    console.log(`✗ [${f.group}] ${f.message}`);
    if (f.hint) console.log(`  → ${f.hint}`);
  }
  console.log(`\n派生数据：FAIL ${failures.length}`);
  return 1;
}

process.exit(main());
