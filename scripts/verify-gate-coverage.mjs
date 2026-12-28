#!/usr/bin/env node
/**
 * 闸门覆盖登记 —— CI 里每道闸门都必须登记「靠什么证明它会红」。
 *
 * # 为什么需要它（吸收自数验 assay 的 gate-negative.sh --coverage）
 *
 * 太音的每道闸门都写得很认真：大部分自带 `--self-test`，CI 里也逐行跑。
 * 但**没有任何机制保证这套约定不退化**。具体会这样坏掉：
 *
 *   1. 新挂一道闸门，忘了写 `--self-test`，也忘了在登记表说明它靠什么自证
 *      —— 于是它成了一道没人证明会红的闸门（假绿的温床，见台账 L-035）。
 *   2. 闸门从 CI 摘掉了，登记表还留着名字 —— 账实不符，评审看表以为还在。
 *   3. 脚本声称支持自测，CI 却没跑自测行 —— 自测能力形同虚设。
 *   4. CI 写了 `--self-test`，但脚本源码根本不认这个参数 —— 自测空跑，照样绿。
 *
 * 这四种退化**单靠人记性防不住**：2026-12-01 的 L-035 就是 `A && B` 把自测
 * 短路成空壳、红了一整轮没人知道。assay 的解法是把「门禁 ↔ 覆盖方式」做成
 * 一张与 CI 依赖一一对应的登记表，少了/多了都红。本脚本是那个思路的精简版。
 *
 * # 判据（全部可机核）
 *
 * A. CI 里出现的每个 `scripts/*.mjs` 闸门都在登记表里（新闸门没登记 → 红）。
 * B. 登记表里每个闸门都真实出现在 CI（登记了已删/已摘的闸门 → 红）。
 * C. 登记为 `selftest` 的，CI 必须真的跑了它的 `--self-test` 行。
 * D. 登记为 `failclosed` 的，CI 不得跑它的 `--self-test`（否则应改登记），
 *    且脚本源码里不应有 `--self-test` 分支（有了就该登记为 selftest）。
 * E. CI 里跑了 `--self-test` 的脚本，源码必须真的认 `--self-test`（防自测空跑）。
 * F. `docs/commitments.md` 里每条承诺引用的闸门名必须真实存在（承诺不是口号）。
 *
 * 覆盖方式只有两种，必须写理由：
 *   - `selftest`  — 脚本自带 `--self-test`，CI 先自证再实跑。
 *   - `failclosed` — 无自测开关，靠产物/断言本身 fail-closed（写明依据）。
 *
 * 只读，不联网，不碰构建产物。CI 里与本地跑同一份登记表。
 *
 * # 用法
 *
 *   node scripts/verify-gate-coverage.mjs
 *   node scripts/verify-gate-coverage.mjs --self-test   # 6 条变异证明本闸门不假绿
 *
 * 退出码 0 = 账实相符；1 = 有退化；2 = 环境问题（文件缺失）。
 */

import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CI = ".github/workflows/build.yml";

/**
 * 登记表：CI 里每道 `scripts/*.mjs` 闸门 → 覆盖方式与理由。
 * 键用文件名（含 .mjs），与 CI 里 `node scripts/<name>` 一一对应。
 */
const GATE_COVERAGE = {
  // —— 自带 --self-test，CI 先自证再实跑（16）——
  "verify-frozen-features.mjs": { mode: "selftest", note: "7 条变异（新增页面/生产路由/顶栏入口/冻结路径缺失/冻结目录越界/扩展层非法依赖）" },
  "verify-layers.mjs": { mode: "selftest", note: "16 条自测（R-1~R-9 每规则至少一例吃红 + 合法样本不误报 + 白名单只降不升）" },
  "verify-ime.mjs": { mode: "selftest", note: "7 条变异（三路径一致/状态不一致/渲染串不一致/运行异常/漏拒/缺 messageKey/软约束误升级）" },
  "verify-ime-cost.mjs": { mode: "selftest", note: "14 项自测（点击/串输入/回车口径、混合相加、基线 6+1、预算内/超预算/无预算、未知动作、真实按音 5/散音 3/最小路径 ≤2 与硬判红阶段）" },
  "verify-mobile-touch.mjs": { mode: "selftest", note: "7 项判定自测（干净通过 + 缺路由/空测/无 viewport-fit/横溢/目标 36px/输入字号 14px）；真浏览器 390×844 逐 12 路由量触控目标" },
  "verify-ime-mobile.mjs": { mode: "selftest", note: "13 项判定自测（干净通过 + 缺控件/自动聚焦/输入框聚焦/首屏滚动/三种横溢/空测/小于 44px/滚动 2 次/未入谱/未清空）；真浏览器 390×844 录入路径" },
  "verify-svg-structure.mjs": { mode: "selftest", note: "10 条变异（断笔/bbox 偏差/NaN/零长度子路径/零面积子路径/bbox 置 null/键重复/UPEM 量纲/坐标越界/格式漂移漏解析）；基线 12 项判据" },
  "verify-ime-render.mjs": {
    mode: "selftest",
    note: "25 项自证（评估器真值表、合格不误报、溢宽计数、Svg 不计溢出、度量异常、缺 reason、双端漂移、占位字形判档与不放行、measure_failed 留行、健康判据三态、verdict/豁免状态双端漂移、字尾吟猱豁免边界与不吞占位、Svg 台账与 RenderReason.ts 同源、未登记 reason 拒收；跨平台闸门：健康双端一致/两端同有判红溢宽仍拒/空样本不假绿/非核心判据来源被拒）；默认即硬判红",
  },
  "verify-agent-docs.mjs": { mode: "selftest", note: "10 条变异：删链接/灌内容/抄标题/死链/清空真相 + 3 条策略漂移（文档改回旧口径 / 核心 render.rs 十三徽条件被删 / 抹木走手条件被删）" },
  "verify-domain-contracts.mjs": { mode: "selftest", note: "20 条变异逐项对账" },
  "verify-duration-code-contract.mjs": { mode: "selftest", note: "8 条变异（时值码四处同源）" },
  "verify-layout-budget.mjs": { mode: "selftest", note: "注入首屏元素/导航高度超标证明检测器有效" },
  "verify-layout-geometry.mjs": { mode: "selftest", note: "4 类缺陷（溢出/裁切/重叠/文字溢出）" },
  "verify-public-numbers.mjs": { mode: "selftest", note: "把数字改回旧值/错值必须红" },
  "verify-text-identity.mjs": { mode: "selftest", note: "康熙部首/码点混淆变异" },
  "verify-tuning-contract.mjs": { mode: "selftest", note: "7 条变异（定弦名字四份同源）" },
  "verify-visual-gates-sync.mjs": { mode: "selftest", note: "3 条变异（两份可见性判断漂移）" },
  "verify-wasm-budget.mjs": { mode: "selftest", note: "12 项自检：超 1 字节判红、同源拷贝尺寸不齐判红、同尺寸不同 sha256 判红、缺失/未登记分开报、缺失不参与同源比较" },
  "verify-wasm-exports.mjs": { mode: "selftest", note: "5 条变异（ABI 导出面漂移）" },
  "verify-publish.mjs": { mode: "selftest", note: "32 条自检（含 22 条变异），离线可跑；CI 另跑 --copy-only 物料口径" },
  // —— fail-closed：无自测开关，靠产物/断言本身拒绝（7）——
  "audit-readability.mjs": { mode: "failclosed", note: "最小样本量检查 + 真实浏览器对比度断言，空页判红" },
  "smoke-browser.mjs": { mode: "failclosed", note: "真浏览器交互断言，缺一条即红；条数由脚本自己打印（2026-12-24 实测 51 条），不写进文档免漂移" },
  "gen-ime-golden.mjs": { mode: "failclosed", note: "--check 逐字节比对黄金集与其源（示例曲/真实曲夹具/字典/构造），手改或漏重生成即红；覆盖断言要求「示例曲 ∪ 真实曲」每个减字状态 ∈ golden.valid" },
  "verify-audit-exemptions.mjs": { mode: "failclosed", note: "toml↔yml 豁免集合必须完全相等" },
  "verify-msrv.mjs": { mode: "selftest", note: "8 条变异（workspace 版本漂移 / crate 回写字面量 / 缺继承 / 关闭继承 / CI 工具链漂移 / CI job 名称漂移 / 缺 [workspace.package] / 重复键）" },
  "verify-derived-data.mjs": { mode: "failclosed", note: "派生数据与源逐字节对账，漂移即红" },
  "verify-wasm-fresh.mjs": { mode: "failclosed", note: "源码指纹（剥 cfg(test) 后）与 wasm-manifest.json 比对，过期即红；每次实跑先跑 8 条剥离变异自测，剥离器坏先红" },
  "verify-wasm.mjs": { mode: "failclosed", note: "真实 WASM 导出/行为断言" },
  "verify-musicxml.mjs": { mode: "failclosed", note: "31 份夹具（25 构造 + 6 真实琴曲，含双调号对照、三环归因、缺/表外时值、坏 alter·调号·duration·step·octave 与越界 MIDI、拍号·中途换拍·多谱表·导航记号·八度移位·提示音符·压缩记谱·移调谱号八度移位拒绝）经真实 WASM import→place→arrange，缺一/issue 或 unplaced 漂移/arrange 空即红" },
  "verify-roundtrip.mjs": {
    mode: "selftest",
    note: "21 项自检：干净往返不误报 + 17 条变异（漏音/指法/音高/时值/附点/meta/版本/lossy 漏列与空理由/有损未丢/未声明字段/小节/段头）+ 3 条未声明字段严格性自测（正常拒绝/全接受/报错不点名），逐条核对失败原因片段；实跑另做 9 层真实 WASM 探针必须拒绝",
  },
  // —— 自身：本闸门也要登记，且它自己就是 selftest ——
  "verify-gate-coverage.mjs": { mode: "selftest", note: "6 条变异（账实/自测/承诺四类退化）" },
};

/** 从 build.yml 解析：所有闸门脚本、跑了 --self-test 的脚本。 */
export function parseCI(yamlText) {
  const all = new Set();
  const selfTest = new Set();
  for (const raw of yamlText.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("#") || line === "") continue; // 注释里也有 node scripts/... 示例，不能算
    const m = line.match(/node\s+scripts\/([a-z0-9-]+\.mjs)/g) || [];
    for (const hit of m) {
      const name = hit.match(/scripts\/([a-z0-9-]+\.mjs)/)[1];
      all.add(name);
      if (line.includes("--self-test")) selfTest.add(name);
    }
  }
  return { all, selfTest };
}

/** 从 commitments.md 提取被引用的闸门名（反引号里的 xxx.mjs 或已知非脚本令牌）。 */
export function parseCommitmentGates(mdText) {
  const names = new Set();
  if (!mdText) return names;
  for (const m of mdText.matchAll(/`([a-z0-9-]+\.mjs)`/g)) names.add(m[1]);
  return names;
}

/** 脚本源码是否真的认 --self-test。 */
function sourceHasSelfTest(text) {
  return /["']--self-test["']/.test(text);
}

export function check({ ciYaml, commitmentsMd, sources }) {
  const checks = [];
  const add = (name, ok, detail = "") => checks.push({ name, ok, detail });
  const { all, selfTest } = parseCI(ciYaml);
  const reg = GATE_COVERAGE;
  const regNames = Object.keys(reg);

  // A. CI 里的闸门都在登记表
  const unregistered = [...all].filter((n) => !(n in reg));
  add("A. CI 每道闸门都已登记覆盖方式", unregistered.length === 0,
    unregistered.length ? `未登记：${unregistered.join(", ")}` : `${all.size} 道`);

  // B. 登记表里的闸门都在 CI
  const stale = regNames.filter((n) => !all.has(n));
  add("B. 登记表无已删/已摘的闸门", stale.length === 0,
    stale.length ? `账实不符：${stale.join(", ")}` : `${regNames.length} 条`);

  // C. selftest 登记的，CI 真的跑了 --self-test
  const selftestDeclared = regNames.filter((n) => reg[n].mode === "selftest");
  const missingSelfRun = selftestDeclared.filter((n) => !selfTest.has(n));
  add("C. 声明自测的闸门在 CI 有自测行", missingSelfRun.length === 0,
    missingSelfRun.length ? `缺自测行：${missingSelfRun.join(", ")}` : `${selftestDeclared.length} 道`);

  // D. failclosed 登记的，CI 不得跑自测且源码不应有自测分支
  const failclosed = regNames.filter((n) => reg[n].mode === "failclosed");
  const wronglySelf = failclosed.filter((n) => selfTest.has(n) || (sources[n] && sourceHasSelfTest(sources[n])));
  add("D. failclosed 闸门未错登为自测", wronglySelf.length === 0,
    wronglySelf.length ? `应改登记为 selftest：${wronglySelf.join(", ")}` : `${failclosed.length} 道`);

  // E. CI 跑自测的脚本，源码认 --self-test（防自测空跑）
  const dummy = [...selfTest].filter((n) => sources[n] === undefined);
  const blankSelf = [...selfTest].filter((n) => sources[n] !== undefined && !sourceHasSelfTest(sources[n]));
  add("E. 自测行对应的脚本真认 --self-test", blankSelf.length === 0 && dummy.length === 0,
    [...blankSelf, ...dummy].join(", ") || `${selfTest.size} 道`);

  // F. 承诺清单引用的闸门名真实存在
  const cited = parseCommitmentGates(commitmentsMd);
  const bogus = [...cited].filter((n) => !(n in reg));
  add("F. 承诺清单引用的闸门真实存在", bogus.length === 0,
    bogus.length ? `引用了不存在的闸门：${bogus.join(", ")}` : `${cited.size} 处引用`);

  return { checks, failures: checks.filter((c) => !c.ok), ci: { all, selfTest } };
}

function report(result) {
  for (const c of result.checks) {
    console.log(`${c.ok ? "✓" : "✗"} ${c.name}${c.ok ? "" : ` — ${c.detail}`}`);
  }
  const passed = result.checks.length - result.failures.length;
  console.log(`\n闸门覆盖：PASS ${passed} / FAIL ${result.failures.length}`);
  return result.failures.length === 0 ? 0 : 1;
}

/** 构造基线输入（全部来自真实文件）。 */
function baseInputs() {
  const ciYaml = readFileSync(resolve(ROOT, CI), "utf8");
  const cp = resolve(ROOT, "docs/commitments.md");
  const commitmentsMd = existsSync(cp) ? readFileSync(cp, "utf8") : "";
  const sources = {};
  for (const name of Object.keys(GATE_COVERAGE)) {
    const p = resolve(ROOT, "scripts", name);
    sources[name] = existsSync(p) ? readFileSync(p, "utf8") : undefined;
  }
  return { ciYaml, commitmentsMd, sources };
}

/** 变异自测：把每一种退化都造一遍，闸门必须红。 */
function selfTest() {
  const base = baseInputs();
  const mutations = [
    {
      name: "A 退化：CI 新挂一道未登记的闸门",
      input: { ...base, ciYaml: base.ciYaml.replace("node scripts/verify-wasm.mjs", "node scripts/verify-brand-new.mjs") },
    },
    {
      name: "B 退化：登记表留一个 CI 里已删的闸门",
      input: {
        ...base,
        ciYaml: base.ciYaml.replace(/node scripts\/verify-wasm\.mjs/g, ""),
      },
    },
    {
      name: "C 退化：声明自测但 CI 删掉自测行",
      input: {
        ...base,
        ciYaml: base.ciYaml.replace(/^.*verify-agent-docs\.mjs --self-test.*$/m, ""),
      },
    },
    {
      name: "D 退化：failclosed 闸门被 CI 跑了 --self-test",
      input: {
        ...base,
        ciYaml: base.ciYaml.replace("node scripts/audit-readability.mjs", "node scripts/audit-readability.mjs --self-test"),
      },
    },
    {
      name: "E 退化：脚本源码不认 --self-test（自测空跑）",
      input: {
        ...base,
        sources: { ...base.sources, "verify-agent-docs.mjs": base.sources["verify-agent-docs.mjs"].replace(/--self-test/g, "--selftest") },
      },
    },
    {
      name: "F 退化：承诺清单引用不存在的闸门",
      input: { ...base, commitmentsMd: (base.commitmentsMd || "") + "\n| 99 | 假承诺 | `verify-not-real.mjs` | — |\n" },
    },
  ];

  let bad = 0;
  for (const m of mutations) {
    const result = check(m.input);
    const caught = result.failures.length > 0;
    console.log(`${caught ? "✓" : "✗"} 变异「${m.name}」${caught ? "被拦下" : "—— 假绿！"}`);
    if (!caught) bad += 1;
  }
  console.log(`\n--self-test: PASS ${mutations.length - bad} / FAIL ${bad}`);
  return bad === 0 ? 0 : 1;
}

function main() {
  if (!existsSync(resolve(ROOT, CI))) {
    console.error(`缺少 CI 文件：${CI}`);
    return 2;
  }
  if (process.argv.includes("--self-test")) return selfTest();
  return report(check(baseInputs()));
}

process.exit(main());
