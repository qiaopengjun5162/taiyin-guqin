/**
 * WASM 体积预算：产物可以变大，但不能**悄悄**变大一个数量级。
 *
 * 用法：
 *   node scripts/verify-wasm-budget.mjs            # 对账（超预算即红）
 *   node scripts/verify-wasm-budget.mjs --update   # 重新测量并写基线
 *   node scripts/verify-wasm-budget.mjs --self-test
 *
 * # 为什么需要这道闸门（2026-12-03）
 *
 * 现有闸门全是「通过 / 失败」：测试过没过、契约一不一致。**没有一条管性能。**
 * 于是「某次重构把 wasm 从 637KB 拖到 3MB」这件事，CI 会一路绿灯放行。
 *
 * 而这份 wasm 是首屏最大的一个下载项，也是唯一一个用户必须等它下完才能弹琴的东西。
 * 实测（2026-12-03，`apps/web/wasm/taiyin_core_bg.wasm`）：
 *
 *   raw      651,892 B
 *   gzip -9  253,578 B
 *   brotli  196,544 B
 *   过 wasm-opt 后实际发布 614,279 B
 *
 * 2026-12-24 复测（同一份产物）：raw 813,300 B / gzip -9 309,172 B / brotli 236,854 B。
 * 三周 +24.8%，两段涨幅都能落到 commit 上：651,892 → 768,861 是输入法（`44bcb1c`
 * 当时 --update 记下的就是 768,861），768,861 → 813,300 是 MusicXML 适配层与三环归因
 * （`8f87ccd`，+5.8% 落在余量里所以没触发闸门）。
 *
 * 也就是说手机用户要下 ~231–302KB 才开始用（12-03 是 ~192–248KB）。翻三倍就是雪崩，
 * 而 diff 里只会看到一个二进制文件的哈希变了——和 `wasm-manifest.json` 当初的问题一模一样。
 *
 * 这里量的是**磁盘字节**，不是压缩后字节：不引入 gzip/brotli 版本差异，
 * 结果可重现。压缩比在 wasm 上足够稳定，盯住 raw 就等于盯住了传输量。
 *
 * 出处：vLLM 赵梓淇《把 Rust 带进 vLLM》第五节——性能要「同核数对比 + 真实负载
 * 看尾延迟」，而不是只报一个「跑完了」。我们这里的等价物不是计时（CI 上必然抖），
 * 而是**可重现的体积基线**。见 `docs/architecture/borrowings.md` 的「四之四」。
 *
 * # 为什么是「基线 + 余量」而不是「精确数字」
 *
 * rustc / wasm-opt / wasm-bindgen 版本微升都会让体积浮动几个百分点。
 * 所以基线记实测值，闸门比的是 `bytes × 1.1`。它挡的是**数量级**回归，
 * 不是「多了 2KB」。要收紧就把 headroomPct 调小，再跑一次 --update。
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BUDGET_PATH = join(ROOT, "scripts/wasm-budget.json");

/** 提交进 git 的 wasm 产物。`crates/taiyin-core/pkg/` 被 gitignore，不在预算内。 */
export const ARTIFACTS = [
  "apps/web/wasm/taiyin_core_bg.wasm",
  "apps/web/public/wasm/taiyin_core_bg.wasm",
  "apps/miniprogram-wasm-probe/wasm/taiyin_core_bg.wasm",
];

/** 基线之上允许多少余量（百分比）。 */
export const HEADROOM_PCT = 10;

/** 上限 = 基线 × (1 + 余量)。向上取整，避免浮点尾巴。 */
export function ceilingFor(bytes, headroomPct = HEADROOM_PCT) {
  return Math.ceil((bytes * (100 + headroomPct)) / 100);
}

/**
 * 纯函数对账：拿「预算声明」和「当前实际字节」比，返回该红的地方。
 *
 * 三种失败分开报，因为修法完全不同：
 *   oversize   —— 产物长大了：要么优化，要么确认接受后 --update
 *   missing    —— 预算里写了、磁盘上没有：产物被删了或没构建
 *   unbudgeted —— 磁盘上有、预算里没有：新增了一份拷贝没人管
 *   desync     —— 拷贝之间体积对不上：同一个 build 只会有一份真相，少重建了一处
 *
 * `desync` 是 2026-12-24 CI 补上的。三份 wasm 是逐字节相同的拷贝，基线却各记各的：
 * `44bcb1c` 那次 `--update` 写下 768,861 / 768,861 / **665,568**——三个数字不齐就摆在
 * diff 里躺了四天，没有一条闸门去读它。等 `just rebuild-probe-wasm` 把探针追平到
 * 813,300，它才撞出自己的旧上限（+22.2%）。
 * 所以这里不只比上限——**先比同源**：漂移的签名是数字不齐，不是数字变大。
 *
 * 2026-12-25 再补：只按尺寸分组拦不住「尺寸不变的替换」（改常量表、删一条加一条）。
 * 传入 `hashes`（各产物 sha256）时按内容分组并区分两类：
 *   kind: "size"    —— 尺寸就不同（L-058 的形状：少重建了一处）；
 *   kind: "content" —— 尺寸相同但 sha256 不同（另一份是被换过内容的假同源）。
 * 不传 `hashes` 时退回按尺寸分组（自测与旧调用方不必改签名）。
 */
export function evaluate(budget, sizes, hashes = null) {
  const oversize = [];
  const missing = [];
  const unbudgeted = [];
  const desync = [];

  for (const [path, entry] of Object.entries(budget.artifacts ?? {})) {
    const bytes = sizes[path];
    if (bytes === undefined) {
      missing.push(path);
      continue;
    }
    if (bytes > entry.ceiling) {
      oversize.push({
        path,
        bytes,
        ceiling: entry.ceiling,
        baseline: entry.bytes,
      });
    }
  }

  for (const path of Object.keys(sizes)) {
    if (!(path in (budget.artifacts ?? {}))) unbudgeted.push(path);
  }

  // 同源拷贝必须同尺寸：三份是同一个 build 复制出来的（cmp 逐字节相同）。
  // 「尺寸不齐」= 少重建了一处。它比「超过自己的上限」出现得早得多：
  // 探针的旧基线对自己永远绿灯，只有和 web 摆在一起才露馅。
  const groups = new Map();
  for (const [path, bytes] of Object.entries(sizes)) {
    const sha = hashes?.[path];
    const key = sha ? `sha256:${sha}` : `bytes:${bytes}`;
    if (!groups.has(key)) groups.set(key, { bytes, sha256: sha ?? null, paths: [] });
    groups.get(key).paths.push(path);
  }
  if (groups.size > 1) {
    const groupList = [...groups.values()];
    const sizeDiffers = new Set(groupList.map((g) => g.bytes)).size > 1;
    for (const g of groupList) {
      desync.push({
        kind: sizeDiffers ? "size" : "content",
        bytes: g.bytes,
        sha256: g.sha256,
        paths: g.paths,
      });
    }
  }

  return { oversize, missing, unbudgeted, desync };
}

function selfTest() {
  let bad = 0;
  const assert = (name, cond, extra = "") => {
    if (cond) console.log(`ok   self-test: ${name}`);
    else {
      bad++;
      console.error(`FAIL self-test: ${name}${extra ? ` — ${extra}` : ""}`);
    }
  };

  const budget = {
    artifacts: { "a.wasm": { bytes: 1000, ceiling: 1100 } },
  };

  // 1. 未超预算 → 不能误报
  const okCase = evaluate(budget, { "a.wasm": 1000 });
  assert("未超预算不误报", okCase.oversize.length === 0);

  // 2. 超预算 → 必须报
  const over = evaluate(budget, { "a.wasm": 1101 });
  assert("超预算被识别", over.oversize.length === 1);

  // 3. 正好等于上限 → 不算超（边界不能抖）
  const edge = evaluate(budget, { "a.wasm": 1100 });
  assert("等于上限不算超", edge.oversize.length === 0);

  // 4. 产物缺失 → 必须报（删掉一份拷贝不能被当成「省了体积」）
  const gone = evaluate(budget, {});
  assert("产物缺失被识别", gone.missing.length === 1);

  // 5. 新增未登记产物 → 必须报（多一份拷贝没人管）
  const extra = evaluate(budget, { "a.wasm": 1000, "b.wasm": 10 });
  assert("未登记产物被识别", extra.unbudgeted.join() === "b.wasm");

  // 6. 上限计算：1000 × 1.1 = 1100
  assert("上限按百分比计算", ceilingFor(1000) === 1100);
  // 7. 上限向上取整：651892 × 1.1 = 717081.2 → 717082
  assert("上限向上取整", ceilingFor(651892) === 717082);

  // 8. 同源拷贝尺寸不齐 → 必须报（这就是 2026-12-24 探针漂移的签名）
  const twoBudgets = {
    artifacts: {
      "a.wasm": { bytes: 1000, ceiling: 1100 },
      "b.wasm": { bytes: 1000, ceiling: 1100 },
    },
  };
  const skew = evaluate(twoBudgets, { "a.wasm": 1000, "b.wasm": 900 });
  assert(
    "同源拷贝尺寸不齐被识别",
    skew.desync.length === 2 &&
      skew.desync.every((g) => g.paths.length === 1) &&
      // 各自都还在自己上限内——只比上限的话这道红根本不会亮
      skew.oversize.length === 0,
    JSON.stringify(skew),
  );

  // 9. 尺寸一致 → 同源这项不能误报
  const synced = evaluate(twoBudgets, { "a.wasm": 1000, "b.wasm": 1000 });
  assert("同源尺寸一致不误报", synced.desync.length === 0);

  // 10. 产物缺失时不叠加同源误报（一份在、一份没构建 ≠ 两份不同源）
  const half = evaluate(twoBudgets, { "a.wasm": 1000 });
  assert(
    "缺失产物不参与同源比较",
    half.missing.length === 1 && half.desync.length === 0,
    JSON.stringify(half),
  );

  // 11. 尺寸相同、sha256 不同 → 必须报（「尺寸不变的替换」躲不过内容同源）
  const contentSwap = evaluate(
    twoBudgets,
    { "a.wasm": 1000, "b.wasm": 1000 },
    { "a.wasm": "a".repeat(64), "b.wasm": "b".repeat(64) },
  );
  assert(
    "同尺寸不同内容被识别（sha256 同源）",
    contentSwap.desync.length === 2 &&
      contentSwap.desync.every((g) => g.kind === "content") &&
      contentSwap.oversize.length === 0,
    JSON.stringify(contentSwap),
  );

  // 12. 内容一致 → 同源这项不能误报
  const sameContent = evaluate(
    twoBudgets,
    { "a.wasm": 1000, "b.wasm": 1000 },
    { "a.wasm": "c".repeat(64), "b.wasm": "c".repeat(64) },
  );
  assert(
    "sha256 一致不误报",
    sameContent.desync.length === 0,
    JSON.stringify(sameContent),
  );

  if (bad) {
    console.error(`\n✗ self-test ${bad} 项失败——闸门自己不可信`);
    process.exit(1);
  }
  console.log("\n✓ self-test 12 项全过");
}

function measure() {
  const sizes = {};
  const hashes = {};
  for (const path of ARTIFACTS) {
    const full = join(ROOT, path);
    if (existsSync(full)) {
      const buf = readFileSync(full);
      sizes[path] = buf.length;
      hashes[path] = createHash("sha256").update(buf).digest("hex");
    }
  }
  return { sizes, hashes };
}

if (process.argv.includes("--self-test")) {
  selfTest();
  process.exit(0);
}

const { sizes, hashes } = measure();

if (process.argv.includes("--update")) {
  const artifacts = {};
  for (const path of ARTIFACTS) {
    if (sizes[path] === undefined) {
      console.error(
        `⚠ 跳过（不存在）：${path}  先跑 just build-wasm / rebuild-probe-wasm`,
      );
      continue;
    }
    artifacts[path] = {
      bytes: sizes[path],
      ceiling: ceilingFor(sizes[path]),
    };
  }
  const payload = {
    _comment:
      "WASM 体积基线。由 scripts/verify-wasm-budget.mjs --update 生成；" +
      `闸门比的是 bytes × ${1 + HEADROOM_PCT / 100}，挡的是数量级回归，不是几百字节浮动。` +
      "实测 raw 813,300B ≈ gzip 302KB / brotli 231KB——这是首屏必须等它下完的东西。" +
      "要让体积上涨，先问「这一屏是不是又多背了一门数据」，再决定优化还是调基线。",
    generatedBy: "scripts/verify-wasm-budget.mjs",
    headroomPct: HEADROOM_PCT,
    artifacts,
  };
  writeFileSync(BUDGET_PATH, JSON.stringify(payload, null, 2) + "\n");
  console.log(
    `✓ 已写入基线 → scripts/wasm-budget.json（${Object.keys(artifacts).length} 个产物）`,
  );
  process.exit(0);
}

let budget;
try {
  budget = JSON.parse(readFileSync(BUDGET_PATH, "utf8"));
} catch {
  console.error(
    `✗ 找不到 ${BUDGET_PATH}\n  先跑 node scripts/verify-wasm-budget.mjs --update 建立基线`,
  );
  process.exit(1);
}

const { oversize, missing, unbudgeted, desync } = evaluate(budget, sizes, hashes);
let failures = 0;

for (const m of missing) {
  failures++;
  console.error(`FAIL 预算里有、磁盘上没有：${m}`);
}

for (const u of unbudgeted) {
  failures++;
  console.error(
    `FAIL 磁盘上有、预算里没有：${u}\n     新增一份 wasm 拷贝就要进基线，否则它会静默长大。`,
  );
}

for (const o of oversize) {
  failures++;
  const pct = ((o.bytes / o.baseline - 1) * 100).toFixed(1);
  console.error(
    `FAIL 超出体积预算：${o.path}\n` +
      `     基线 ${o.baseline} B → 现在 ${o.bytes} B（+${pct}%，上限 ${o.ceiling} B）`,
  );
}

for (const g of desync) {
  failures++;
  if (g.kind === "content") {
    console.error(
      `FAIL 同源拷贝内容不一致：${g.paths.join(", ")}（sha256 ${g.sha256.slice(0, 12)}…，${g.bytes} B）\n` +
        `     三份是同一个 build 的拷贝，字节必须相同——尺寸一样也可能是被换过内容。`,
    );
  } else {
    console.error(
      `FAIL 同源拷贝尺寸不齐：${g.paths.join(", ")} = ${g.bytes} B\n` +
        `     三份是同一个 build 的拷贝，尺寸不该不同——少重建了一处。`,
    );
  }
}

if (desync.length) {
  console.error(
    "     一次重建全部三份：`just rebuild-probe-wasm`（只跑 build-wasm 不管探针）。",
  );
}

if (failures) {
  console.error(
    "\n✗ WASM 体积预算未通过。先查为什么变大的（多带了一门数据？依赖没裁？wasm-opt 没跑？），" +
      "确实该变大再 --update，让新基线出现在 diff 里。",
  );
  process.exit(1);
}

const total = Object.values(budget.artifacts).reduce((s, e) => s + e.bytes, 0);
console.log(
  `ok   WASM 体积在预算内（${Object.keys(budget.artifacts).length} 个产物，基线合计 ${total} B）`,
);
