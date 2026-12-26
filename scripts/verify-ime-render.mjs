#!/usr/bin/env node
/**
 * 跨平台字形度量闸门（AC-6）。
 *
 * 用法：
 *   node scripts/verify-ime-render.mjs                  # 判红闸门（默认硬判，退出码 1）
 *   node scripts/verify-ime-render.mjs --strict         # 同义显式写法（历史口径）
 *   node scripts/verify-ime-render.mjs --json out.json  # 输出本次度量 JSON（平台/判定/健康度）
 *   node scripts/verify-ime-render.mjs --url http://127.0.0.1:3000/  # 在真实页面上量
 *   node scripts/verify-ime-render.mjs --compare a.json b.json       # 比对两端读数
 *   node scripts/verify-ime-render.mjs --self-test      # 变异验证闸门自身
 *
 * 跨平台基线：`scripts/fixtures/ime-render-macos.json` 是 macOS 真浏览器采集的黄金集读数；
 * CI Linux 用同一份黄金集再量一次后 `--compare`，两端判定一致率必须 100%、判红溢宽 0，
 * 不一致或任意一端有判红溢宽即退出码 1。重新采集（在 macOS 上）：
 *   node scripts/verify-ime-render.mjs --json scripts/fixtures/ime-render-macos.json
 *
 * 判据（`renderHealthPass`，全绿才放行）：
 *   - 对黄金集每个合法谱字，先按渲染决策判走字体（Font）还是 SVG 降级（Svg）；
 *   - 真浏览器 + 真字体渲染「字体分支交给字体的文本」，量块宽（em）；
 *   - 逐行判一个互斥状态：healthy / placeholder_hit / overflow / measure_failed；
 *   - 走 Font 且 ≥2.0em 记「替身字形」——字体没这个字时浏览器拿别的字形顶上，
 *     宽度暴涨是最早的信号，此时界面画出来的是「一个字形状的东西」而非谱字；
 *   - 走 Font 且 >1.05em 记「溢出」；走 Svg 的样本只记 fontOverflow 作降级佐证，
 *     且每个 Svg reason 必须在 `SVG_ACCOUNT` 里有账（why + 撤除条件），没账即判红；
 *   - 字体没加载成功 / 有度量失败 / 有溢宽或替身字形 → 判红（退出码 1）；
 *     唯一豁免是字尾吟猱族 ≤1.3em 的接尾宽度（实测有界，见 `TAIL_SLIDE_MAX_EM`），
 *     豁免行照样逐条打印并进 JSON，不静默；
 *   - 环境不可用（无浏览器、无 WASM、无字体）→ 退出码 2，不与「谱有问题」混淆；
 *   - 两端（macOS / CI Linux）分别输出 JSON，再比对 surface / overflow / verdict。
 *
 * 决策来源：只读核心 `ime_render_plan`（WASM），判据单一来源在
 * `crates/taiyin-core/src/ime/render.rs`。WASM 缺这个导出即退出码 2（环境问题，
 * 不是绿），脚本里不保留 `needsSvg` 规则副本。
 */
import { createRequire } from "node:module";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { arch, platform } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const GOLDEN_PATH = join(HERE, "fixtures/ime-golden.json");
const FONT_PATH = join(ROOT, "apps/web/public/fonts/WangJiJianZiPuKaiTi.ttf");
const WASM_DIR = join(ROOT, "apps/web/wasm");

/** 与 scripts/measure-jianzi-block.mjs 的合格判据一致：≤1.05em 视为整字方块。 */
export const OVERFLOW_EM = 1.05;
/**
 * 字体分支却量到 ≥2em：几乎一定不是「这个字宽了一点」，而是**字不在字体里**，
 * 浏览器换了别的字体来补（或画了豆腐块）。两者要退给不同的人改：
 * 前者是排版，后者是字形覆盖表。合成一条报，界面就只会说「超宽」，
 * 而真正该做的事（补字或走 SVG）没人知道。
 */
export const PLACEHOLDER_EM = 2.0;
/**
 * 字尾吟猱的豁免上限（1.05 < em ≤ 1.3 才谈豁免）。
 *
 * 实测（2026-12-24，48 个有效右手 × 18 个吟猱族 = 864 条）：字体没有「主体 + 字尾记号」
 * 的连字，记号一律接在方块右侧，块宽恒定 1.25em，而**方块高度不变**（1em）——
 * 与「大九六绰抹四」那种高度翻倍、断成两截的是两种病。
 * 不降级到 SVG 的理由也是实测的：SVG 分支的「弦序为尾饰让位」目前只对「抹」实现
 * （`hasTail = isFlatAction && isTailSlide`），勾/挑/剔 + 吟 直接走 SVG 会撞成
 * 弦序粘住尾饰——那是另一个未处理的排版缺陷。所以这里 bounded-waive，并在台账
 * 记下渲染专项该补什么。超过 1.3em 说明不是这一类，照旧判红。
 */
export const TAIL_SLIDE_MAX_EM = 1.3;
/**
 * Svg 降级问责台账（借自古谱今译的「先穷尽字形来源，再谈降级」）。
 *
 * 闸门数得出「Svg 2 条」，数不出「这两条为什么非降不可」。逐 reason 记账：
 * `why` 是实测症状（不降级画出来是什么样），`liftWhen` 是什么条件能撤掉这条降级。
 * 新增 `RenderReason` 变体却没写账 → `--self-test` 与 `RenderReason.ts` 对账红；
 * 实跑里出现未登记 reason → `renderHealthPass` 拒收。
 */
export const SVG_ACCOUNT = {
  Hui13WithFen: {
    why: "十三徽 + 分位：字体把分数甩到主字下方（记成别的音位），V-064「大十三六勾四」实测 2em；十一、十二接分数仍是 1em",
    liftWhen: "忘机字体补上十三徽位的 GSUB 组合",
  },
  MoWithSlide: {
    why: "抹（含「木」）+ 走手音：字体没有对应连字，V-050「大九六绰抹四」实测宽 1.5em、高 2em——「大九」被顶出 em 框约 20px、与「抹四」断成两截，还会压到上一行简谱数字；勾/挑/剔/托接绰均 1.00em",
    liftWhen: "忘机字体补上抹 + 走手类连字（或 svg 尾饰让位推广到全类）",
  },
};
const RENDER_REASON_TS = join(ROOT, "apps/web/src/lib/generated/RenderReason.ts");
/** 镜像 `jianzi_text::is_inline_mark`（核心未导出该判定）：绰/注/急走内折槽，其余挂字尾。 */
const INLINE_MARKS = new Set(["绰", "注", "急"]);
const isTailSlideMark = (slide) => Boolean(slide) && !INLINE_MARKS.has(slide);
const FONT_SIZE = 100;
const RENDER_FONT =
  '"WangJiJianZiPuKaiTi", "KaiTi", "STKaiti", "Ma Shan Zheng", "Noto Serif SC", serif';

/** 仅自测夹具：给 evaluateRender 喂受控输入用，不是生产判据（生产只认核心 `ime_render_plan`）。 */
function fixtureDecide(state) {
  const ra = state.rightAction ?? "";
  const hui = state.hui ?? "";
  if (hui === "十三" && state.fen !== null && state.fen !== undefined) {
    return { surface: "Svg", reason: "Hui13WithFen" };
  }
  if (Boolean(state.slide) && (ra === "抹" || ra === "木")) {
    return { surface: "Svg", reason: "MoWithSlide" };
  }
  return { surface: "Font", reason: "Default" };
}

/** 读 ts-rs 生成的 `RenderReason.ts`，返回除 `Default` 外的 reason（即 Svg 降级原因全表）。 */
export function svgReasonsFromTypes(text) {
  const union = text.match(/export type RenderReason\s*=\s*([^;]+);/);
  if (!union) return null;
  return [...union[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).filter((r) => r !== "Default");
}

/** 台账缺口：未登记的 Svg reason，或登记了却缺 why / liftWhen 的条目。 */
export function svgAccountProblems(result) {
  const problems = [];
  for (const [reason, entry] of Object.entries(SVG_ACCOUNT)) {
    if (!entry?.why?.trim() || !entry?.liftWhen?.trim()) {
      problems.push(`台账条目缺 why/liftWhen：${reason}`);
    }
  }
  for (const r of result.rows ?? []) {
    if (r.surface === "Svg" && !Object.hasOwn(SVG_ACCOUNT, r.reason)) {
      problems.push(
        `${r.id}「${r.text ?? ""}」 降级 reason=${r.reason} 没写进 SVG_ACCOUNT（为什么非降不可、何时能撤）`,
      );
    }
  }
  return problems;
}

/** 量不到宽度的行也要占一格：`em: null` 而不是不出现，否则统计会「少一条」而非「错一条」。 */
function measureFailedRow(entry, surface, reason) {
  return {
    id: entry.id,
    text: entry.text,
    slide: entry.state?.slide ?? null,
    surface,
    reason,
    em: null,
    overflow: false,
    fontOverflow: false,
    verdict: "measure_failed",
    placeholderHit: false,
    waived: false,
    waiveReason: null,
  };
}

/**
 * 健康判据只在这一处定义——`main` 与 `--self-test` 共用同一个它。
 *
 * 判据写在 main 里、自测另写一份，就会出现「自测绿着而实跑放行坏谱」：
 * 两份判据各自演化时，测试证明的是那份没在跑的逻辑。
 */
export function renderHealthPass(result, { fontLoaded }) {
  return (
    fontLoaded === true &&
    result.failures.length === 0 &&
    result.measureFailedCount === 0 &&
    result.evaluated === result.total &&
    result.blockingOverflowCount === 0 &&
    result.placeholderCount === 0 &&
    svgAccountProblems(result).length === 0
  );
}

/**
 * 逐行判定，四档互斥：healthy / placeholder_hit / overflow / measure_failed。
 *
 * Svg 分支不参与字体宽度判定——那条路本来就不指望字体画出来，
 * 宽度只作为「为什么降级」的佐证（见 `fontOverflow`）。
 */
function verdictOf(surface, rounded, overflowEm) {
  if (surface !== "Font") return "healthy";
  if (rounded >= PLACEHOLDER_EM) return "placeholder_hit";
  if (rounded > overflowEm) return "overflow";
  return "healthy";
}

/**
 * 纯函数评估器：输入黄金集与决策/度量函数，输出逐条结果、溢出数与失败明细。
 * 度量函数抛错或返回非法数值都算失败（不静默吞掉），并在行上留 `measure_failed`，
 * 免得「没量到」在统计里长得和「量了且合格」一样。
 */
export function evaluateRender(entries, { decide, measure, overflowEm = OVERFLOW_EM }) {
  const rows = [];
  const failures = [];
  for (const entry of entries) {
    let decision;
    try {
      decision = decide(entry.state);
    } catch (err) {
      failures.push({ id: entry.id, reason: `决策抛错：${err instanceof Error ? err.message : err}` });
      continue;
    }
    const surface = decision?.surface;
    const reason = decision?.reason;
    if (surface !== "Font" && surface !== "Svg") {
      failures.push({ id: entry.id, reason: `决策 surface 非法：${JSON.stringify(surface)}` });
      continue;
    }
    if (typeof reason !== "string" || !reason) {
      failures.push({ id: entry.id, reason: `决策缺少 reason（surface=${surface}）` });
      continue;
    }
    let em;
    try {
      em = measure(entry, decision);
    } catch (err) {
      failures.push({ id: entry.id, reason: `度量抛错：${err instanceof Error ? err.message : err}` });
      rows.push(measureFailedRow(entry, surface, reason));
      continue;
    }
    if (typeof em !== "number" || !Number.isFinite(em) || em <= 0) {
      failures.push({ id: entry.id, reason: `度量返回非法宽度：${JSON.stringify(em)}` });
      rows.push(measureFailedRow(entry, surface, reason));
      continue;
    }
    const rounded = Math.round(em * 1000) / 1000;
    const fontOverflow = rounded > overflowEm;
    const verdict = verdictOf(surface, rounded, overflowEm);
    // 豁免只针对「溢宽」这一档：占位字形与量不到宽度是硬伤，不因指法类别放行。
    const waived =
      verdict === "overflow" &&
      isTailSlideMark(entry.state?.slide) &&
      rounded <= TAIL_SLIDE_MAX_EM;
    rows.push({
      id: entry.id,
      text: entry.text,
      slide: entry.state?.slide ?? null,
      surface,
      reason,
      em: rounded,
      overflow: surface === "Font" && fontOverflow,
      fontOverflow,
      verdict,
      placeholderHit: verdict === "placeholder_hit",
      waived,
      waiveReason: waived ? "tail-slide" : null,
    });
  }
  const fontCount = rows.filter((r) => r.surface === "Font").length;
  const svgRows = rows.filter((r) => r.surface === "Svg");
  const measureFailedCount = rows.filter((r) => r.verdict === "measure_failed").length;
  const overflowRows = rows.filter((r) => r.overflow);
  const waivedOverflowCount = overflowRows.filter((r) => r.waived).length;
  return {
    rows,
    failures,
    total: entries.length,
    // 「评上的」只算真量到宽度的行：量不到的那条已经进了 failures。
    evaluated: rows.length - measureFailedCount,
    fontCount,
    svgCount: svgRows.length,
    overflowCount: overflowRows.length,
    // 判红看这个：豁免过的溢宽仍进 `overflowCount`（看得见），但不进这里。
    blockingOverflowCount: overflowRows.length - waivedOverflowCount,
    waivedOverflowCount,
    placeholderCount: rows.filter((r) => r.placeholderHit).length,
    measureFailedCount,
    svgFontOverflowCount: svgRows.filter((r) => r.fontOverflow).length,
    overflowEm,
    placeholderEm: PLACEHOLDER_EM,
  };
}

/** 比对两端 JSON：按 id 对齐，surface 与 overflow 必须逐条一致。 */
export function compareRuns(a, b) {
  const mapA = new Map((a?.entries ?? []).map((e) => [e.id, e]));
  const mapB = new Map((b?.entries ?? []).map((e) => [e.id, e]));
  const ids = [...new Set([...mapA.keys(), ...mapB.keys()])].sort();
  const mismatches = [];
  let consistent = 0;
  for (const id of ids) {
    const ea = mapA.get(id);
    const eb = mapB.get(id);
    if (!ea) {
      mismatches.push({ id, reason: "仅 B 端有该样本" });
      continue;
    }
    if (!eb) {
      mismatches.push({ id, reason: "仅 A 端有该样本" });
      continue;
    }
    if (ea.surface !== eb.surface) {
      mismatches.push({ id, reason: `surface 不一致：${ea.surface} vs ${eb.surface}` });
      continue;
    }
    if (Boolean(ea.overflow) !== Boolean(eb.overflow)) {
      mismatches.push({
        id,
        reason: `overflow 不一致：${ea.overflow}(${ea.em}em) vs ${eb.overflow}(${eb.em}em)`,
      });
      continue;
    }
    if (ea.verdict && eb.verdict && ea.verdict !== eb.verdict) {
      // 两端都「超宽」但一端是替身字形（3.8em）、一端只是略宽（1.2em）——
      // 只看 overflow 会判成一致，而那正是「这台机器的字体缺字」的信号。
      mismatches.push({
        id,
        reason: `verdict 不一致：${ea.verdict}(${ea.em}em) vs ${eb.verdict}(${eb.em}em)`,
      });
      continue;
    }
    if (Boolean(ea.waived) !== Boolean(eb.waived)) {
      // 一端落在豁免上限内、一端超出：同一支谱在一台机器绿、另一台红。
      // 这比单纯的宽度差更要紧，必须单独报出来。
      mismatches.push({
        id,
        reason: `豁免状态不一致：waived=${ea.waived}(${ea.em}em) vs waived=${eb.waived}(${eb.em}em)`,
      });
      continue;
    }
    consistent++;
  }
  const total = ids.length;
  return {
    consistent,
    total,
    rate: total ? consistent / total : 1,
    mismatches,
  };
}

/**
 * 跨平台闸门：两端不仅要逐条判定一致，还各自必须是健康读数——
 * 核心计划来源、字体加载成功、评全、零占位、零度量失败、零判红溢宽。
 * 只比 `compareRuns` 会放过「两端一样坏」和「两端都空」的假绿。
 */
export function compareGate(a, b) {
  const result = compareRuns(a, b);
  const problems = [];
  if (!Array.isArray(a?.entries) || !Array.isArray(b?.entries)) {
    problems.push("比对输入缺少 entries");
  }
  if (result.total === 0) problems.push("比对样本为空（0 条）");
  for (const m of result.mismatches) problems.push(`${m.id} ${m.reason}`);
  for (const [label, run] of [["A", a], ["B", b]]) {
    if (run?.decisionSource !== "core-render-plan") {
      problems.push(`${label} 端判定来源不是 core-render-plan（${run?.decisionSource ?? "缺失"}）`);
    }
    if (run?.fontLoaded !== true) problems.push(`${label} 端字体未加载成功`);
    if (run?.blockingOverflowCount !== 0) {
      problems.push(`${label} 端判红溢宽不是 0（${run?.blockingOverflowCount ?? "缺失"}）`);
    }
    if (run?.measureFailedCount !== 0) {
      problems.push(`${label} 端度量失败不是 0（${run?.measureFailedCount ?? "缺失"}）`);
    }
    if (run?.placeholderCount !== 0) {
      problems.push(`${label} 端占位字形不是 0（${run?.placeholderCount ?? "缺失"}）`);
    }
    if (Array.isArray(run?.failures) && run.failures.length > 0) {
      problems.push(`${label} 端决策/度量失败 ${run.failures.length} 条`);
    }
    if (run?.evaluated !== run?.total) {
      problems.push(`${label} 端未评全：${run?.evaluated ?? "缺失"}/${run?.total ?? "缺失"}`);
    }
  }
  return { result, problems };
}

function selfTest() {
  let bad = 0;
  let ran = 0;
  const assert = (name, cond) => {
    ran++;
    if (cond) console.log(`ok   self-test: ${name}`);
    else {
      bad++;
      console.error(`FAIL self-test: ${name}`);
    }
  };

  const fontEntry = {
    id: "S-001",
    state: {
      toneType: "按", leftFinger: "大", hui: "九", fen: "六分",
      slide: null, rightAction: "勹", stringNumber: "四",
    },
  };
  const slideMo = {
    id: "S-002",
    state: {
      toneType: "按", leftFinger: "大", hui: "九", fen: "六分",
      slide: "绰", rightAction: "木", stringNumber: "四",
    },
  };
  const hui13 = {
    id: "S-003",
    state: {
      toneType: "按", leftFinger: "大", hui: "十三", fen: "六分",
      slide: null, rightAction: "勹", stringNumber: "四",
    },
  };

  // 1. 规则真值表：两类 Svg、其余 Font（含旧存档 slide=undefined、十三无分位）
  assert(
    "评估器真值表（夹具决策：十三+分位 / 抹+走手 / 其余字体）",
    fixtureDecide(fontEntry.state).surface === "Font" &&
      fixtureDecide(slideMo.state).reason === "MoWithSlide" &&
      fixtureDecide(hui13.state).reason === "Hui13WithFen" &&
      fixtureDecide({ ...hui13.state, fen: null }).surface === "Font" &&
      fixtureDecide({ ...slideMo.state, slide: undefined }).surface === "Font" &&
      fixtureDecide({ ...slideMo.state, rightAction: "勹" }).surface === "Font",
  );

  // 2. 全部合格且无溢出 → 不误报
  const ok = evaluateRender([fontEntry, slideMo, hui13], {
    decide: fixtureDecide,
    measure: (e) => (e.id === "S-001" ? 1 : 1.5),
  });
  assert(
    "合格样本不误报",
    ok.failures.length === 0 && ok.overflowCount === 0 &&
      ok.fontCount === 1 && ok.svgCount === 2 && ok.svgFontOverflowCount === 2,
  );

  // 3. Font 样本超 1.05em → 必须计入溢出
  const over = evaluateRender([fontEntry], {
    decide: fixtureDecide,
    measure: () => 1.5,
  });
  assert("字体表面溢宽被计数", over.overflowCount === 1 && over.rows[0].overflow === true);

  // 4. Svg 样本字体再宽也不计 overflow（只记 fontOverflow 佐证）
  const svgOnly = evaluateRender([slideMo], {
    decide: fixtureDecide,
    measure: () => 2.0,
  });
  assert(
    "Svg 样本不计字体溢出",
    svgOnly.overflowCount === 0 && svgOnly.svgFontOverflowCount === 1,
  );

  // 5. 度量抛错 → 记录失败，不静默通过
  const thrown = evaluateRender([fontEntry], {
    decide: fixtureDecide,
    measure: () => {
      throw new Error("font not ready");
    },
  });
  assert(
    "度量异常被识别",
    thrown.failures.length === 1 && thrown.failures[0].reason.includes("font not ready"),
  );

  // 6. 决策缺 reason → 必须失败
  const missing = evaluateRender([fontEntry], {
    decide: () => ({ surface: "Font" }),
    measure: () => 1,
  });
  assert("决策缺 reason 被识别", missing.failures.length === 1 && missing.evaluated === 0);

  // 7. 双端比对：相同一致；surface 或 overflow 不同必须报不一致
  const runA = {
    entries: [
      { id: "A", surface: "Font", overflow: false, em: 1 },
      { id: "B", surface: "Svg", overflow: false, em: 1.5 },
    ],
  };
  const same = compareRuns(runA, runA);
  const surfDiff = compareRuns(runA, {
    entries: [
      { id: "A", surface: "Svg", overflow: false, em: 1 },
      { id: "B", surface: "Svg", overflow: false, em: 1.5 },
    ],
  });
  const overDiff = compareRuns(runA, {
    entries: [
      { id: "A", surface: "Font", overflow: true, em: 1.2 },
      { id: "B", surface: "Svg", overflow: false, em: 1.5 },
    ],
  });
  assert(
    "双端比对识别 surface / overflow 漂移",
    same.rate === 1 &&
      surfDiff.rate === 0.5 &&
      overDiff.rate === 0.5 &&
      overDiff.mismatches[0].reason.includes("overflow"),
  );

  // 8. 字体分支量到 3.8em → 判「占位字形」，不是「溢宽」，且健康判据必须红。
  //    这是 2026-12 之前最缺的一档：替身字形被当成普通超宽，退给了错的人。
  const placeholder = evaluateRender([fontEntry], {
    decide: fixtureDecide,
    measure: () => 3.8,
  });
  assert(
    "≥2em 的字体分支判为占位字形并单独计数",
    placeholder.rows[0].verdict === "placeholder_hit" &&
      placeholder.rows[0].placeholderHit === true &&
      placeholder.placeholderCount === 1 &&
      placeholder.overflowCount === 1,
  );
  assert(
    "占位字形不放行（默认即判红的依据）",
    renderHealthPass(placeholder, { fontLoaded: true }) === false,
  );

  // 9. 1.05 与 2.0 之间仍是「溢宽」，不许被占位档吞掉。
  const inBetween = evaluateRender([fontEntry], {
    decide: fixtureDecide,
    measure: () => 1.4,
  });
  assert(
    "阈值之间的字体分支判为溢宽",
    inBetween.rows[0].verdict === "overflow" && inBetween.placeholderCount === 0,
  );

  // 10. Svg 分支再宽也不判占位：那条路不靠字体，宽度只是降级佐证。
  const svgWide = evaluateRender([slideMo], {
    decide: fixtureDecide,
    measure: () => 3.8,
  });
  assert(
    "Svg 分支不判占位也不判溢出",
    svgWide.rows[0].verdict === "healthy" &&
      svgWide.placeholderCount === 0 &&
      svgWide.overflowCount === 0 &&
      svgWide.svgFontOverflowCount === 1,
  );

  // 11. 度量失败要留一行 measure_failed，并让健康判据红。
  const failed = evaluateRender([fontEntry, slideMo], {
    decide: fixtureDecide,
    measure: (e) => (e.id === "S-001" ? Number.NaN : 1),
  });
  assert(
    "量不到宽度留 measure_failed 行且不充作已评",
    failed.rows[0].verdict === "measure_failed" &&
      failed.measureFailedCount === 1 &&
      failed.evaluated === 1 &&
      failed.total === 2 &&
      renderHealthPass(failed, { fontLoaded: true }) === false,
  );

  // 12. 全合格才放行；字体没加载成功一律不放行。
  const healthy = evaluateRender([fontEntry, slideMo], {
    decide: fixtureDecide,
    measure: (e) => (e.id === "S-001" ? 1 : 3.8),
  });
  assert(
    "健康判据：三档都干净且字体加载成功才过",
    renderHealthPass(healthy, { fontLoaded: true }) === true &&
      renderHealthPass(healthy, { fontLoaded: false }) === false &&
      renderHealthPass(placeholder, { fontLoaded: true }) === false,
  );

  // 13. 双端同判「超宽」但一档是占位字形：只看 overflow 会假绿，必须靠 verdict 抓住。
  const verdictDiff = compareRuns(
    { entries: [{ id: "A", surface: "Font", overflow: true, em: 1.2, verdict: "overflow" }] },
    { entries: [{ id: "A", surface: "Font", overflow: true, em: 3.8, verdict: "placeholder_hit" }] },
  );
  assert(
    "双端比对识别「都超宽但一端是替身字形」",
    verdictDiff.rate === 0 && verdictDiff.mismatches[0].reason.includes("verdict"),
  );

  // 14. 字尾吟猱的 1.25em 是「已知且实测有界」的接尾，豁免；同宽度的内折记号不豁免。
  //     豁免必须看得见（waived 字段 + 计数），否则闸门又回到「静默放行」。
  const tailSlide = {
    id: "S-004",
    state: {
      toneType: "按", leftFinger: "大", hui: "九", fen: null,
      slide: "吟", rightAction: "勹", stringNumber: "四",
    },
  };
  const tailWide = evaluateRender([tailSlide], {
    decide: fixtureDecide,
    measure: () => 1.25,
  });
  const inlineWide = evaluateRender([{ ...tailSlide, state: { ...tailSlide.state, slide: "绰" } }], {
    decide: fixtureDecide,
    measure: () => 1.25,
  });
  assert(
    "字尾吟猱 1.25em 豁免、内折记号同宽度不豁免",
    tailWide.rows[0].verdict === "overflow" &&
      tailWide.rows[0].waived === true &&
      tailWide.waivedOverflowCount === 1 &&
      tailWide.blockingOverflowCount === 0 &&
      renderHealthPass(tailWide, { fontLoaded: true }) === true &&
      inlineWide.rows[0].waived === false &&
      inlineWide.blockingOverflowCount === 1 &&
      renderHealthPass(inlineWide, { fontLoaded: true }) === false,
  );

  // 15. 超出上限（>1.3em）说明不是这一类，豁免必须失效。
  const tailTooWide = evaluateRender([tailSlide], {
    decide: fixtureDecide,
    measure: () => 1.5,
  });
  assert(
    "字尾吟猱超过豁免上限仍判红",
    tailTooWide.rows[0].waived === false &&
      renderHealthPass(tailTooWide, { fontLoaded: true }) === false,
  );

  // 16. 豁免只吃「溢宽」一档：字尾记号量到 3.8em 是替身字形，照旧红。
  const tailPlaceholder = evaluateRender([tailSlide], {
    decide: fixtureDecide,
    measure: () => 3.8,
  });
  assert(
    "豁免不放行占位字形",
    tailPlaceholder.rows[0].verdict === "placeholder_hit" &&
      tailPlaceholder.rows[0].waived === false &&
      renderHealthPass(tailPlaceholder, { fontLoaded: true }) === false,
  );

  // 17. 同一条样本一端豁免一端判红（宽度跨过 1.3em）：verdict 都是 overflow，
  //     只有 waived 抓得住——漏了它，双端比对会绿而 CI 在一台机器上红。
  const waiveDiff = compareRuns(
    { entries: [{ id: "A", surface: "Font", overflow: true, em: 1.25, verdict: "overflow", waived: true }] },
    { entries: [{ id: "A", surface: "Font", overflow: true, em: 1.5, verdict: "overflow", waived: false }] },
  );
  assert(
    "双端比对识别「同 verdict 但豁免状态不同」",
    waiveDiff.rate === 0 && waiveDiff.mismatches[0].reason.includes("豁免"),
  );

  // 18. 问责台账与 ts-rs 生成的 RenderReason 对账：新增 Svg 原因不写账 → 红。
  const reasonTypes = existsSync(RENDER_REASON_TS)
    ? svgReasonsFromTypes(readFileSync(RENDER_REASON_TS, "utf8"))
    : null;
  const accounted = Object.keys(SVG_ACCOUNT).sort().join(",");
  assert(
    "Svg 降级台账与 RenderReason.ts 同源（不缺、不多）",
    reasonTypes !== null && reasonTypes.sort().join(",") === accounted,
  );
  assert(
    "台账每条都有非空 why 与 liftWhen",
    svgAccountProblems({ rows: [] }).length === 0,
  );

  // 19. 未登记的 Svg reason 不放行：decision 给出账上没有的降级原因 → 健康判据必须红。
  const unaccounted = evaluateRender([slideMo], {
    decide: () => ({ surface: "Svg", reason: "MysteryDegrade" }),
    measure: () => 1,
  });
  const acctProblems = svgAccountProblems(unaccounted);
  assert(
    "未登记的 Svg 降级 reason 被拒（不静默放行）",
    acctProblems.length === 1 &&
      acctProblems[0].includes("MysteryDegrade") &&
      renderHealthPass(unaccounted, { fontLoaded: true }) === false,
  );

  // 20-23. 跨平台闸门：只比 compareRuns 会放过「两端一样坏」或「两端都空」。
  const goodRun = {
    decisionSource: "core-render-plan",
    fontLoaded: true,
    total: 1,
    evaluated: 1,
    blockingOverflowCount: 0,
    measureFailedCount: 0,
    placeholderCount: 0,
    failures: [],
    entries: [
      { id: "A", surface: "Font", overflow: false, em: 1, verdict: "healthy", waived: false },
    ],
  };
  const goodGate = compareGate(goodRun, goodRun);
  assert(
    "跨平台闸门：健康双端一致判过",
    goodGate.problems.length === 0 && goodGate.result.rate === 1,
  );
  const overRun = {
    ...goodRun,
    blockingOverflowCount: 1,
    entries: [
      { id: "A", surface: "Font", overflow: true, em: 1.2, verdict: "overflow", waived: false },
    ],
  };
  const overGate = compareGate(overRun, overRun);
  assert(
    "跨平台闸门：两端同有判红溢宽仍被拒（溢出须 0）",
    overGate.problems.some((p) => p.includes("判红溢宽")),
  );
  const emptyRun = { ...goodRun, total: 0, evaluated: 0, entries: [] };
  const emptyGate = compareGate(emptyRun, emptyRun);
  assert(
    "跨平台闸门：空样本不假绿",
    emptyGate.problems.some((p) => p.includes("样本为空")),
  );
  const legacyRun = { ...goodRun, decisionSource: "frontend-needsSvg" };
  const legacyGate = compareGate(legacyRun, legacyRun);
  assert(
    "跨平台闸门：非核心判据来源被拒",
    legacyGate.problems.some((p) => p.includes("判定来源")),
  );

  if (bad) {
    console.error(`\n✗ self-test ${bad} 项失败——闸门自己不可信`);
    process.exit(1);
  }
  console.log(`\n✓ self-test ${ran} 项全过`);
}

function parseArgs(argv) {
  const valueOf = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : null);
  const cmpIdx = argv.indexOf("--compare");
  return {
    strict: argv.includes("--strict"),
    selfTest: argv.includes("--self-test"),
    json: valueOf("--json"),
    url: valueOf("--url"),
    compare: cmpIdx >= 0 ? argv.slice(cmpIdx + 1, cmpIdx + 3) : null,
  };
}

const HTML_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}

function blockStyle() {
  return [
    "position:relative",
    "display:inline-flex",
    "justify-content:center",
    "align-items:center",
    `min-width:${FONT_SIZE}px`,
    `height:${Math.round(FONT_SIZE * 1.3)}px`,
    `font-family:${RENDER_FONT}`,
    `font-size:${FONT_SIZE}px`,
    "color:#1c1b1a",
    "font-variant-ligatures:common-ligatures",
    'font-feature-settings:"liga" on, "clig" on',
    "line-height:1",
    "text-decoration:none",
  ].join(";");
}

function offlineHtml(texts) {
  const rows = texts
    .map(
      (t, i) =>
        `<div class="row"><div class="block" data-jianzi-block="">` +
        `<span class="t" id="m${i}">${escapeHtml(t)}</span></div></div>`,
    )
    .join("\n");
  return `<!doctype html><meta charset="utf-8">
<style>
@font-face{font-family:TJ;src:url(data:font/ttf;base64,${FONT_B64}) format("truetype");}
body{font-family:TJ;font-size:${FONT_SIZE}px;margin:0;padding:0;background:#fff;color:#111}
.row{margin:0;white-space:nowrap;width:max-content}
.block{${blockStyle().replace(/font-family:[^;]+;/, "font-family:TJ;")}}
span.t{display:inline-block;white-space:nowrap}
</style>
<body>${rows}</body>`;
}

let FONT_B64 = "";
if (existsSync(FONT_PATH)) {
  FONT_B64 = readFileSync(FONT_PATH).toString("base64");
}

async function measureWithBrowser(entries, fontTexts, { url } = {}) {
  if (!existsSync(FONT_PATH)) {
    throw new Error(`找不到字体：${FONT_PATH}`);
  }
  if (!existsSync(join(WASM_DIR, "taiyin_core.js"))) {
    throw new Error("找不到 apps/web/wasm/taiyin_core.js；先跑 just build-wasm");
  }
  const require = createRequire(import.meta.url);
  let chromium;
  try {
    ({ chromium } = require("playwright"));
  } catch {
    throw new Error("缺少 playwright 依赖；先 pnpm install，并跑 pnpm exec playwright install chromium");
  }
  const browser = await chromium.launch({ args: ["--no-proxy-server"] });
  try {
    const page = await browser.newPage();
    let fontLoaded = false;
    if (url) {
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await page.evaluate(() => document.fonts.ready);
      fontLoaded = await page.evaluate(async () => {
        const face = [...document.fonts].some((f) => f.family.includes("WangJiJianZiPuKaiTi"));
        if (!face) return false;
        try {
          await document.fonts.load(`100px "WangJiJianZiPuKaiTi"`, "大九勾四");
        } catch {
          return false;
        }
        return document.fonts.check(`100px "WangJiJianZiPuKaiTi"`);
      });
      await page.evaluate(({ texts, style }) => {
        const host = document.createElement("div");
        host.id = "__ime-render-host";
        host.style.cssText = "position:fixed;left:-100000px;top:0;width:max-content;";
        texts.forEach((t, i) => {
          const row = document.createElement("div");
          row.style.cssText = "white-space:nowrap;width:max-content;";
          const block = document.createElement("div");
          block.setAttribute("data-jianzi-block", "");
          block.style.cssText = style;
          const span = document.createElement("span");
          span.id = `__ime-m${i}`;
          span.style.cssText = "display:inline-block;white-space:nowrap;";
          span.textContent = t;
          block.appendChild(span);
          row.appendChild(block);
          host.appendChild(row);
        });
        document.body.appendChild(host);
      }, { texts: fontTexts, style: blockStyle() });
    } else {
      await page.setContent(offlineHtml(fontTexts));
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(300);
      fontLoaded = await page.evaluate(() => document.fonts.check("100px TJ"));
    }
    const prefix = url ? "__ime-m" : "m";
    const widths = [];
    for (let i = 0; i < fontTexts.length; i++) {
      const width = await page.evaluate(
        (id) => {
          const el = document.getElementById(id);
          return el ? el.getBoundingClientRect().width : null;
        },
        `${prefix}${i}`,
      );
      widths.push(width === null ? null : width / FONT_SIZE);
    }
    return { fontLoaded, widths };
  } finally {
    await browser.close();
  }
}

function loadWasm() {
  if (!existsSync(join(WASM_DIR, "taiyin_core.js"))) {
    console.error("✗ 找不到 apps/web/wasm/taiyin_core.js；先跑 just build-wasm");
    process.exit(2);
  }
  return (async () => {
    const mod = await import(pathToFileURL(join(WASM_DIR, "taiyin_core.js")).href);
    await mod.default({ module_or_path: readFileSync(join(WASM_DIR, "taiyin_core_bg.wasm")) });
    return mod;
  })();
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.selfTest) {
    selfTest();
    return 0;
  }
  if (args.compare) {
    const [aPath, bPath] = args.compare;
    if (!aPath || !bPath) {
      console.error("用法：node scripts/verify-ime-render.mjs --compare a.json b.json");
      return 2;
    }
    const a = JSON.parse(readFileSync(resolve(process.cwd(), aPath), "utf8"));
    const b = JSON.parse(readFileSync(resolve(process.cwd(), bPath), "utf8"));
    const { result, problems } = compareGate(a, b);
    console.log(`比对：${aPath} ↔ ${bPath}`);
    console.log(
      `平台：${a.platform ?? "?"}/${a.arch ?? "?"} ↔ ${b.platform ?? "?"}/${b.arch ?? "?"}`,
    );
    console.log(
      `判定来源：${a.decisionSource ?? "缺失"} ↔ ${b.decisionSource ?? "缺失"}`,
    );
    console.log(`两端判定一致率：${(result.rate * 100).toFixed(1)}% (${result.consistent}/${result.total})`);
    console.log(
      `判红溢宽：A ${a.blockingOverflowCount ?? "缺失"} / B ${b.blockingOverflowCount ?? "缺失"}`,
    );
    if (problems.length === 0) {
      console.log("\n✓ 两端判定一致、判红溢宽为 0");
      return 0;
    }
    console.log(`\n闸门问题（共 ${problems.length} 条，前 20 条）：`);
    for (const p of problems.slice(0, 20)) console.log(`  ${p}`);
    // 一致率不判红的话，`compareRuns` 里那条 verdict 比对就是摆设：
    // 两端都报「超宽」但一端其实是替身字形，正是最需要红的一次。
    console.error("\n✗ 跨平台比对不通过（判定不一致，或任一端不是健康的核心计划读数）");
    if (args.strict) console.error("  （--strict 为显式同义写法，默认即硬判红）");
    return 1;
  }

  if (!existsSync(GOLDEN_PATH)) {
    console.error(`✗ 找不到黄金集：${GOLDEN_PATH}`);
    return 2;
  }
  const golden = JSON.parse(readFileSync(GOLDEN_PATH, "utf8"));
  const mod = await loadWasm();
  if (typeof mod.ime_render_plan !== "function") {
    console.error("✗ 核心未导出 ime_render_plan：渲染判据只认核心，先跑 just build-wasm");
    return 2;
  }
  const decode = (raw) => JSON.parse(raw);
  const fontTexts = golden.valid.map((entry) => {
    const state = entry.state.toneType === "泛" ? { ...entry.state, toneType: null } : entry.state;
    return decode(mod.jianzi_to_text(JSON.stringify({ state })));
  });

  let measured;
  try {
    measured = await measureWithBrowser(golden.valid, fontTexts, { url: args.url });
  } catch (err) {
    console.error(`✗ 浏览器度量失败：${err instanceof Error ? err.message : err}`);
    return 2;
  }

  const decide = (state) => {
    const out = decode(mod.ime_render_plan(JSON.stringify({ state })));
    if (!out.ok) throw new Error(`ime_render_plan 被拒：${out.error?.code} ${out.error?.message}`);
    return out.plan;
  };

  const byId = new Map(golden.valid.map((entry, i) => [entry.id, measured.widths[i]]));
  const result = evaluateRender(golden.valid, {
    decide,
    measure: (entry) => {
      const em = byId.get(entry.id);
      if (em === null || em === undefined) throw new Error("页面未找到对应测量节点");
      return em;
    },
  });

  console.log("模式：核心 render_plan");
  console.log(`字体：${FONT_PATH}`);
  console.log(`页面：${args.url ?? "离线真 DOM（与 JianziBlock 同结构同字体）"}`);
  console.log(`字体加载：${measured.fontLoaded ? "成功" : "失败"}`);
  console.log(`黄金集合法样本：${golden.valid.length} 条`);
  console.log(`判定：Font ${result.fontCount} 条 / Svg ${result.svgCount} 条`);
  const overflowOnly = result.rows.filter((r) => r.verdict === "overflow").length;
  const healthyCount = result.rows.filter((r) => r.verdict === "healthy").length;
  console.log(
    `健康度：healthy ${healthyCount} / placeholder_hit ${result.placeholderCount} / ` +
      `overflow ${overflowOnly}（其中豁免 ${result.waivedOverflowCount}） / ` +
      `measure_failed ${result.measureFailedCount}`,
  );
  console.log(
    `字体表面溢宽（>${result.overflowEm}em，含占位 ${result.overflowCount} 条）；判红口径 ${result.blockingOverflowCount} 条`,
  );
  console.log(`Svg 样本字体宽佐证（>${result.placeholderEm ?? PLACEHOLDER_EM}em 视为替身字形）：${result.svgFontOverflowCount}/${result.svgCount} 条`);
  const svgReasons = [...new Set(result.rows.filter((r) => r.surface === "Svg").map((r) => r.reason))];
  if (svgReasons.length > 0) {
    console.log(`\nSvg 降级问责台账（${result.svgCount} 条，绿也要看得见）：`);
    for (const reason of svgReasons) {
      const count = result.rows.filter((r) => r.surface === "Svg" && r.reason === reason).length;
      const acct = SVG_ACCOUNT[reason];
      console.log(`  ${reason} × ${count} — ${acct ? acct.why : "⚠ 未登记（见 SVG_ACCOUNT）"}`);
      if (acct) console.log(`      撤除条件：${acct.liftWhen}`);
    }
  }
  console.log(`度量失败：${result.failures.length} 条`);

  const wide = result.rows.filter((r) => r.overflow || r.fontOverflow);
  if (wide.length > 0) {
    console.log("\n宽样本明细：");
    for (const r of wide.slice(0, 20)) {
      console.log(
        `  ${r.id}「${r.text}」 ${r.em}em surface=${r.surface}(${r.reason}) verdict=${r.verdict}`,
      );
    }
  }
  const waived = result.rows.filter((r) => r.waived);
  if (waived.length > 0) {
    console.log(`\n已豁免（${waived.length} 条，理由 tail-slide ≤${TAIL_SLIDE_MAX_EM}em，绿也要看得见）：`);
    for (const r of waived.slice(0, 10)) {
      console.log(`  ${r.id}「${r.text}」 ${r.em}em slide=${r.slide}`);
    }
  }
  if (result.failures.length > 0) {
    console.log("\n失败明细：");
    for (const f of result.failures.slice(0, 20)) {
      console.log(`  ${f.id} ${f.reason}`);
    }
  }

  if (args.json) {
    const outPath = resolve(process.cwd(), args.json);
    mkdirSync(dirname(outPath), { recursive: true });
    const payload = {
      version: 1,
      generatedAt: new Date().toISOString(),
      platform: platform(),
      arch: arch(),
      decisionSource: "core-render-plan",
      fontLoaded: measured.fontLoaded,
      overflowEm: result.overflowEm,
      placeholderEm: result.placeholderEm ?? PLACEHOLDER_EM,
      tailSlideMaxEm: TAIL_SLIDE_MAX_EM,
      total: result.total,
      evaluated: result.evaluated,
      fontCount: result.fontCount,
      svgCount: result.svgCount,
      overflowCount: result.overflowCount,
      blockingOverflowCount: result.blockingOverflowCount,
      waivedOverflowCount: result.waivedOverflowCount,
      placeholderCount: result.placeholderCount,
      measureFailedCount: result.measureFailedCount,
      svgFontOverflowCount: result.svgFontOverflowCount,
      failures: result.failures,
      entries: result.rows,
    };
    writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`);
    console.log(`\n已写出：${outPath}`);
  }

  const pass = renderHealthPass(result, { fontLoaded: measured.fontLoaded });

  if (pass) {
    const waivedNote =
      result.waivedOverflowCount > 0 ? `（另有 ${result.waivedOverflowCount} 条字尾吟猱溢宽已豁免并列出）` : "";
    console.log(`\n✓ 跨平台字形度量通过：字体加载成功、全部量到宽度、无判红溢宽、无替身字形${waivedNote}`);
    return 0;
  }

  const bad = result.rows.filter((r) => r.verdict !== "healthy" && !r.waived);
  console.error("\n✗ 渲染健康闸门判红：");
  if (!measured.fontLoaded) console.error("  · 字体未加载成功——所有宽度读数都不可信");
  if (result.failures.length > 0) {
    console.error(`  · 决策/度量失败 ${result.failures.length} 条（前 5 条）：`);
    for (const f of result.failures.slice(0, 5)) console.error(`      ${f.id} ${f.reason}`);
  }
  if (bad.length > 0) {
    console.error(`  · 判红非健康行 ${bad.length} 条（前 10 条）：`);
    for (const r of bad.slice(0, 10)) {
      console.error(
        `      ${r.id}「${r.text}」 ${r.em}em surface=${r.surface}(${r.reason}) verdict=${r.verdict}`,
      );
    }
  }
  const acctProblems = svgAccountProblems(result);
  if (acctProblems.length > 0) {
    console.error(`  · Svg 降级问责缺口 ${acctProblems.length} 条：`);
    for (const p of acctProblems.slice(0, 10)) console.error(`      ${p}`);
  }
  if (args.strict) console.error("  （--strict 为显式同义写法，默认即硬判红）");
  return 1;
}

process.exit(await main());