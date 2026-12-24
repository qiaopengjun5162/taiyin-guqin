/**
 * WASM 导出面契约：桥上有哪些函数，必须是**声明过的**。
 *
 * 用法：
 *   node scripts/verify-wasm-exports.mjs            # 对账（不一致即红）
 *   node scripts/verify-wasm-exports.mjs --update   # 重新生成声明
 *   node scripts/verify-wasm-exports.mjs --self-test
 *
 * 前置：just build-wasm（`apps/web/wasm/taiyin_core_bg.wasm` 存在）。
 *
 * # 为什么需要这道闸门（2026-12-03）
 *
 * `verify-wasm.mjs` 验的是**行为**：翻译返回什么、tuning 是否真的改变候选。它不关心
 * **面**——新增一个导出、删掉一个导出、改掉一个签名，它全都照旧全绿。
 * 而 `wasm-manifest.json` 只有整包哈希，review 里看到的是
 * `696df0ca… → 8a71c3…`，看不出「多了哪个函数」。
 *
 * 于是两个运行时消费者（Web 应用、小程序探针）共用这份 ABI，谁都能在没人察觉的情况下
 * 改掉它。探针那边更尴尬：它是在**调用时**才报「wasm 没有导出 X」
 * （`apps/miniprogram-wasm-probe/workers/wasm-api.js`），发现问题的时机已经是用户手上那一刻。
 * ADR-0001 说 JSON 桥的契约「是纯数据」——但纯数据也有**名字清单**，而这份清单此前
 * 只存在于 26 个 Rust 文件的 `pub fn` 里，没有任何一处能指着说「这就是对外承诺的全部」。
 *
 * 结论不是「多加一份文档」，而是让声明**参与执行**：声明入库，本脚本拿它和真实产物
 * 对账；新增导出必须显式 `--update` 一次，于是它会出现在 diff 里，而不是躲在哈希后面。
 *
 * 出处：GreptimeDB 罗傅聪《当用户不再只是人》——「给 Agent 用的数据，字段与类型必须
 * 能被程序直接读取」。见 `docs/architecture/borrowings.md` 的「四之三」。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const wasmPath = join(here, "../apps/web/wasm/taiyin_core_bg.wasm");
const manifestPath = join(here, "../crates/taiyin-core/wasm-exports.json");

/**
 * 从真实产物里取导出函数名。
 *
 * 只留**对外 API**：wasm-bindgen 会额外导出 `__wbindgen_malloc` / `__wbindgen_start`
 * 这类运行时管道，它们随 wasm-bindgen 版本变化，不是我们承诺的东西。
 * 判据用命名约定（`__` 前缀）而不是白名单——白名单本身就得维护，又是一份会漂移的真相。
 */
export function apiExports(wasmBytes) {
  const mod = new WebAssembly.Module(wasmBytes);
  return WebAssembly.Module.exports(mod)
    .filter((e) => e.kind === "function")
    .map((e) => e.name)
    .filter((name) => !name.startsWith("__"))
    .sort();
}

/** 纯函数对账，便于 --self-test 直接喂合成数据。 */
export function diffExports(declared, actual) {
  const d = new Set(declared);
  const a = new Set(actual);
  return {
    added: actual.filter((n) => !d.has(n)), // 产物里有、声明里没有
    removed: declared.filter((n) => !a.has(n)), // 声明里有、产物里没有
    duplicates: declared.filter((n, i) => declared.indexOf(n) !== i),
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

  // 1. 产物多了一个导出 → 必须报出来
  const extra = diffExports(["a", "b"], ["a", "b", "c"]);
  assert(
    "新增导出被识别",
    extra.added.join() === "c" && extra.removed.length === 0,
  );

  // 2. 声明里有一个产物没有 → 必须报出来（这比新增更危险：调用方会 500）
  const gone = diffExports(["a", "b"], ["a"]);
  assert(
    "消失的导出被识别",
    gone.removed.join() === "b" && gone.added.length === 0,
  );

  // 3. 声明里有重复 → 必须报出来（重复行会掩盖「删了一个」）
  const dup = diffExports(["a", "a"], ["a"]);
  assert("重复声明被识别", dup.duplicates.length === 1);

  // 4. 完全一致 → 不能误报
  const same = diffExports(["a", "b"], ["b", "a"]);
  assert(
    "顺序无关、一致时不误报",
    same.added.length === 0 && same.removed.length === 0,
  );

  // 5. 空模块不产生导出（过滤管道函数不得把空集弄成非空，也不得抛）
  const emptyWasm = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
  assert("空模块不产生导出", apiExports(emptyWasm).length === 0);

  if (bad) {
    console.error(`\n✗ self-test ${bad} 项失败——闸门自己不可信`);
    process.exit(1);
  }
  console.log(`\n✓ self-test 5 项全过`);
}

if (process.argv.includes("--self-test")) {
  selfTest();
  process.exit(0);
}

let wasmBytes;
try {
  wasmBytes = readFileSync(wasmPath);
} catch {
  console.error(
    `✗ 找不到 ${wasmPath}\n  先跑 just build-wasm（本闸门验的是真实产物，不是源码）`,
  );
  process.exit(1);
}

const actual = apiExports(wasmBytes);

if (process.argv.includes("--update")) {
  const payload = {
    _comment:
      "WASM 导出面契约（对外 API 的函数名清单）。由 scripts/verify-wasm-exports.mjs --update 生成，" +
      "并由同一脚本对账真实产物。新增/删除导出必须走一次 --update，让它出现在 diff 里，而不是躲在 wasm 哈希后面。" +
      "wasm-bindgen 的管道函数（__ 前缀）不在契约内。",
    generatedBy: "scripts/verify-wasm-exports.mjs",
    count: actual.length,
    exports: actual,
  };
  writeFileSync(manifestPath, JSON.stringify(payload, null, 2) + "\n");
  console.log(
    `✓ 已写入 ${actual.length} 个导出 → crates/taiyin-core/wasm-exports.json`,
  );
  process.exit(0);
}

const declared = JSON.parse(readFileSync(manifestPath, "utf8")).exports;
const { added, removed, duplicates } = diffExports(declared, actual);
let failures = 0;

if (duplicates.length) {
  failures++;
  console.error(`FAIL 声明里有重复项：${[...new Set(duplicates)].join(", ")}`);
}

if (added.length) {
  failures++;
  console.error(
    `FAIL 产物里有、声明里没有：${added.join(", ")}\n` +
      `     这是 ABI 扩张。确认它是对外承诺后跑 --update，让它在 diff 里留下记录。`,
  );
}

if (removed.length) {
  failures++;
  console.error(
    `FAIL 声明里有、产物里没有：${removed.join(", ")}\n` +
      `     这是 ABI 删除——调用方会在运行期拿到 undefined。改名/删除都要走一次 --update 并检查消费者。`,
  );
}

if (failures) {
  console.error(
    `\n✗ 导出面与声明不一致（声明 ${declared.length} 个 / 产物 ${actual.length} 个）`,
  );
  process.exit(1);
}

console.log(
  `ok   WASM 导出面与 crates/taiyin-core/wasm-exports.json 一致（${actual.length} 个函数）`,
);
