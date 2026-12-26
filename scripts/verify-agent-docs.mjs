#!/usr/bin/env node
/**
 * Agent 文档闸门 —— 保证 `AGENTS.md` 永远是「一行转发」，不是第二份真相。
 *
 * # 背景
 *
 * 多个 AI 工具各读各的文件名（Claude 读 `CLAUDE.md`，Codex 读 `AGENTS.md`）。
 * 两边各放一份完整内容**必然漂移**：改了 A 忘了 B，两个工具拿到不同的规矩，
 * 而且没有任何信号。
 *
 * tyrchen 的 `rust-lib-template` 用 `cmp CLAUDE.md AGENTS.md` 强制字节相同。
 * 那能防漂移，但每次改文档都要同步复制，diff 里永远有两份相同的改动。
 *
 * 本项目选「一份真相 + 一行转发」：`CLAUDE.md` 是唯一真相，`AGENTS.md`
 * 只指向它。成本低，且结构上不可能漂移。
 *
 * # 这个脚本守什么
 *
 * 1. `AGENTS.md` 必须存在，且必须指向 `CLAUDE.md`
 * 2. 它必须保持**小**（≤ 60 行）——超过就是有人在往里抄内容，
 *    抄进来的那一刻它就成了第二份真相，漂移倒计时开始
 * 3. `CLAUDE.md` 必须存在且非空（否则转发指向空气）
 * 4. `AGENTS.md` 里提到的每份文档必须真实存在（死链 = 读了等于没读）
 *
 * # 用法
 *
 *   node scripts/verify-agent-docs.mjs
 *   node scripts/verify-agent-docs.mjs --self-test   # 5 条变异证明闸门不假绿
 *
 * 退出码 1 = 破坏约定。
 */

import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** 转发文件的行数上限。留足说明空间，但远小于一份真文档（CLAUDE.md 现有 400+ 行）。 */
const MAX_FORWARD_LINES = 60;

const FILES = {
  truth: "CLAUDE.md",
  forward: "AGENTS.md",
};

function read(rel) {
  const p = resolve(ROOT, rel);
  if (!existsSync(p)) return null;
  return readFileSync(p, "utf8");
}

/** 从 markdown 里抽出所有指向本地文件的 markdown 链接（忽略 http / 锚点）。 */
function localLinks(md) {
  const out = [];
  for (const m of md.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    const href = m[1].trim();
    if (/^https?:\/\//.test(href) || href.startsWith("#")) continue;
    out.push(href.split("#")[0]);
  }
  return out;
}

export function check(files, sources = null) {
  const checks = [];
  const add = (name, ok, detail = "") => checks.push({ name, ok, detail });

  const truth = files.truth;
  const forward = files.forward;

  add("CLAUDE.md 存在且非空", truth !== null && truth.trim().length > 0);

  add("AGENTS.md 存在", forward !== null);
  if (forward === null) {
    return { checks, failures: checks.filter((c) => !c.ok) };
  }

  const lines = forward.split("\n").length;
  add(
    `AGENTS.md 保持精简（≤ ${MAX_FORWARD_LINES} 行）`,
    lines <= MAX_FORWARD_LINES,
    `实际 ${lines} 行——超过就是在往里抄内容，抄进来就成了第二份真相`,
  );

  // 必须指向真相文件本身（链接形式），而不只是文字提一句
  const linksToTruth = localLinks(forward).some((l) => l === "CLAUDE.md" || l === "./CLAUDE.md");
  add("AGENTS.md 里有指向 CLAUDE.md 的链接", linksToTruth);

  // 转发文件不该重复真相文件的大段内容：拿真相文件的章节标题做反查。
  //
  // 只查**长度 ≥ 6 的标题**：短标题多是功能名（「简谱转减字」「撤销/重做」），
  // 它们出现在功能清单里是合理的，不算抄袭。真正的章节名（「WASM 桥接架构」
  // 「减字渲染架构」）都足够长，能被这条抓住。
  const headings = [...truth.matchAll(/^## (.+)$/gm)]
    .map((m) => m[1].trim())
    .filter((h) => h.length >= 6);
  const repeated = headings.filter((h) => forward.includes(h));
  add(
    "AGENTS.md 没有重复 CLAUDE.md 的章节标题",
    repeated.length === 0,
    repeated.length ? `重复了：${repeated.slice(0, 3).join(" / ")}` : "",
  );

  // 死链：转发文件里提到的文档必须真实存在
  const dead = localLinks(forward).filter((l) => !existsSync(resolve(ROOT, l)));
  add(
    "AGENTS.md 引用的本地文档都存在",
    dead.length === 0,
    dead.length ? `死链：${dead.join(" / ")}` : "",
  );

  // 真相文件的死链同样要查。
  //
  // 2026-11-29 实测踩到：上面只查了转发文件，于是我在 CLAUDE.md 里新加的
  // 「动手前先读 docs/error-ledger.md」即使写成不存在的路径，闸门也全绿——
  // 而那条链接正是让 Agent 找到台账的唯一入口，断了等于台账不存在。
  const deadTruth = localLinks(truth).filter((l) => !existsSync(resolve(ROOT, l)));
  add(
    "CLAUDE.md 引用的本地文档都存在",
    deadTruth.length === 0,
    deadTruth.length ? `死链：${deadTruth.slice(0, 5).join(" / ")}` : "",
  );

  // 台账必须被真相文件引用，否则主 Agent 读 CLAUDE.md 时不知道它存在，
  // 台账就形同废纸。这是「写了规则但没人读」的机器化防线。
  const LEDGER = "docs/error-ledger.md";
  if (existsSync(resolve(ROOT, LEDGER))) {
    add(
      "CLAUDE.md 引用了踩坑台账（否则没人会读到它）",
      localLinks(truth).some((l) => l === LEDGER || l === `./${LEDGER}`),
      `台账存在但 ${FILES.truth} 没有指向它`,
    );
  }

  // 可核验策略锚点（吸收自 assay 的 check-invariants：声明必须有活凭据）。
  // CLAUDE.md 里「SVG 降级条件」这条策略曾 drift 成旧版「泛音或打摘丁倽」，
  // 而真实实现早已收窄到「十三徽+分位 / 抹+走手音」——散文写错没有任何信号。
  // M3 起判据单一来源在核心 render.rs；锚点绑到核心判据分支，声明或实现任一漂移即红。
  addPolicyAnchors(truth, add, sources);

  return { checks, failures: checks.filter((c) => !c.ok) };
}

/**
 * 策略锚点表：每条 = { 文档声明里必须出现的片段, 源文件, 源码里必须出现的 token }。
 * 只放「会漂移且漂移代价高」的少量策略，不追求覆盖 CLAUDE.md 全部散文——
 * 全覆盖会变成新的维护负担，违背这道闸门「小而准」的定位。
 */
const CORE_RENDER = "crates/taiyin-core/src/ime/render.rs";
const POLICY_ANCHORS = [
  {
    name: "SVG 降级条件：十三徽+分位",
    docToken: 'hui == Some("十三") && state.fen.is_some()',
    source: CORE_RENDER,
    sourceToken: 'hui == Some("十三") && state.fen.is_some()',
  },
  {
    name: "SVG 降级条件：抹/木+走手音",
    docToken: 'state.slide.is_some() && matches!(right_action, "抹" | "木")',
    source: CORE_RENDER,
    sourceToken: 'state.slide.is_some() && matches!(right_action, "抹" | "木")',
  },
];

function addPolicyAnchors(truth, add, sources) {
  for (const a of POLICY_ANCHORS) {
    const src = sources ? (sources[a.source] ?? null) : read(a.source);
    add(
      `策略锚点在 CLAUDE.md 中：${a.name}`,
      truth !== null && truth.includes(a.docToken),
      `CLAUDE.md 缺少声明片段「${a.docToken}」——策略可能被改回旧口径`,
    );
    add(
      `策略锚点在源码中仍成立：${a.name}`,
      src !== null && src.includes(a.sourceToken),
      `${a.source} 缺少「${a.sourceToken}」——实现变了但文档没同步（或反之）`,
    );
  }
}

function report(result) {
  for (const c of result.checks) {
    console.log(`${c.ok ? "✓" : "✗"} ${c.name}${c.ok ? "" : ` — ${c.detail}`}`);
  }
  const passed = result.checks.length - result.failures.length;
  console.log(`\nAgent 文档：PASS ${passed} / FAIL ${result.failures.length}`);
  return result.failures.length === 0 ? 0 : 1;
}

/** 变异验证：每条破坏都必须被判红，否则闸门是假的。 */
function selfTest() {
  const base = {
    truth: read(FILES.truth),
    forward: read(FILES.forward),
  };
  const baseSources = Object.fromEntries(POLICY_ANCHORS.map((a) => [a.source, read(a.source)]));
  if (base.truth === null || base.forward === null || Object.values(baseSources).some((s) => s === null)) {
    console.log("✗ 基线文件缺失，无法自测");
    return 1;
  }

  const mutations = [
    {
      name: "AGENTS.md 删掉指向 CLAUDE.md 的链接",
      files: { ...base, forward: base.forward.replace(/\[`CLAUDE\.md`\]\(\.\/CLAUDE\.md\)/g, "`CLAUDE.md`") },
    },
    {
      name: "AGENTS.md 被灌成第二份真相（行数超限）",
      files: { ...base, forward: base.forward + "\n" + "填充\n".repeat(80) },
    },
    {
      name: "AGENTS.md 抄了 CLAUDE.md 的章节标题",
      files: {
        ...base,
        forward: base.forward + "\n## WASM 桥接架构\n抄来的内容\n",
      },
    },
    {
      name: "AGENTS.md 引用了不存在的文档",
      files: { ...base, forward: base.forward + "\n[死链](./docs/does-not-exist.md)\n" },
    },
    {
      name: "CLAUDE.md 被清空",
      files: { ...base, truth: "   \n\n" },
    },
    {
      name: "CLAUDE.md 里的台账链接断掉（主 Agent 再也找不到台账）",
      files: {
        ...base,
        truth: base.truth.replace(/\[`docs\/error-ledger\.md`\]\(\.\/docs\/error-ledger\.md\)/, "`docs/error-ledger.md`"),
      },
    },
    {
      name: "CLAUDE.md 引用了不存在的文档",
      files: { ...base, truth: base.truth + "\n[死链](./docs/no-such-doc.md)\n" },
    },
    {
      name: "SVG 降级策略声明被改回旧口径（泛音/打摘丁倽）",
      files: {
        ...base,
        truth: base.truth.replace(
          '触发条件**只有两类**：① 两字徽位「十三」接分位（`hui == Some("十三") && state.fen.is_some()`）；②「抹 / 木」+ 走手音（`state.slide.is_some() && matches!(right_action, "抹" | "木")`）',
          '触发条件为 `toneType === "泛"` 或 `rightAction in ["打", "摘", "丁", "倽"]`',
        ),
      },
    },
    {
      name: "核心 render.rs 判据分支被改（十三徽条件丢失）",
      files: base,
      sources: {
        ...baseSources,
        [CORE_RENDER]: baseSources[CORE_RENDER].replace(
          'hui == Some("十三") && state.fen.is_some()',
          'false /* 变异：条件被删 */',
        ),
      },
    },
    {
      name: "核心 render.rs 判据分支被改（抹/木+走手条件丢失）",
      files: base,
      sources: {
        ...baseSources,
        [CORE_RENDER]: baseSources[CORE_RENDER].replace(
          'state.slide.is_some() && matches!(right_action, "抹" | "木")',
          'false /* 变异：条件被删 */',
        ),
      },
    },
  ];

  let bad = 0;
  for (const m of mutations) {
    // 防假抓到：先确认变异确实改了东西（文件或注入的源码任一变化即可）
    const filesChanged = JSON.stringify(m.files) !== JSON.stringify(base);
    const sourcesChanged = m.sources && JSON.stringify(m.sources) !== JSON.stringify(baseSources);
    if (!filesChanged && !sourcesChanged) {
      console.log(`✗ 变异「${m.name}」没有改动任何内容（锚点失效）`);
      bad += 1;
      continue;
    }
    const result = check(m.files, m.sources ?? null);
    const caught = result.failures.length > 0;
    const which = result.failures.map((f) => f.name).join("、");
    console.log(`${caught ? "✓" : "✗"} 变异「${m.name}」${caught ? `被拦下（${which}）` : "—— 假绿！"}`);
    if (!caught) bad += 1;
  }
  console.log(`\n--self-test: PASS ${mutations.length - bad} / FAIL ${bad}`);
  return bad === 0 ? 0 : 1;
}

function main() {
  const files = { truth: read(FILES.truth), forward: read(FILES.forward) };
  if (process.argv.includes("--self-test")) return selfTest();
  return report(check(files));
}

process.exit(main());
