#!/usr/bin/env node
/**
 * 领域常量契约闸门（二）：徽位音高表 + 减字记号表。
 *
 * 与 `verify-duration-code-contract.mjs` 是同一层的工具：跨语言**静态**比对，
 * 补的是现有 vitest 行为测试守不到的缝隙 —— 那些测试只验单侧性质：
 *   `jianzi.test.ts` 验 SLIDE_MARKS「21 个、无重复、复合在前」，
 *   `qin-fingering.test.ts` 只抽查 1/7/13 三个徽位，
 *   `jianzi-explain.test.ts` 验 5 个结构记号都有释义。
 * 它们都不知道 Rust 那一侧长什么样，所以「改了 Rust 忘了前端」两边依旧全绿。
 *
 * ── A 组：徽位音高（物理事实，不该有两份） ──────────────
 *   ① crates/taiyin-core/src/jianpu.rs   —— HUI_RATIOS / HUI_HARMONIC / DEGREE_SEMITONES
 *   ② apps/web/src/lib/jianzi-pitch.ts  —— HUI_FRACTION / HUI_HARMONIC
 *   ③ apps/web/src/lib/qin-fingering.ts —— HUI_TICKS（必须是**派生**，不许再抄一份）
 *   ④ apps/web/src/lib/jianzi-pitch.ts  —— JIANPU_DEGREES（简谱唱名 + 半音偏移，
 *      全项目唯一来源；Rust DEGREE_SEMITONES 与它逐项比）
 *   ⑤ crates/taiyin-core/src/playback.rs —— SEMITONES（必须引用 ① 的 DEGREE_SEMITONES，
*      不许再抄一份数）；apps/web/src/lib/player.ts 不得再定义 SEMITONES（表已进核心）
 *   ⑥ apps/web/src/lib/__tests__/example-scores.test.ts（必须从 ④ 导入）
 *
 *   半音表曾有三份各自为政（player / jianzi-pitch / 测试）。除逐项比对外，
 *   本闸门还静态检查 ⑤⑥ 是「派生/导入」而非硬编码，防止有人图省事再抄一份。
 *
 *   物理一致性：徽位比例写成最简分数后，其**分母**就是该处泛音的谐波次数
 *   （一徽 1/8→8 次，六徽 2/5→5 次，九徽 2/3→3 次）。
 *   这条能抓住「两端一起改、集合仍然对齐，但物理上已经错了」的情况。
 *
 * ── B 组：减字记号（编码字母 ↔ 汉字，且顺序即正确性） ────
 *   ① crates/taiyin-core/src/jianzi_code.rs —— TONE/SLIDE/HUI/FEN/STRING_TOKENS（**唯一来源**）
 *   ② apps/web/src/lib/jianzi.ts            —— SLIDE_MARKS / STRUCTURE_MARKS（渲染用）
 *   ③ apps/web/src/lib/types.ts             —— StructureMark 联合
 *   ④ crates/taiyin-core/src/lib.rs         —— StructureMark 枚举的 serde 标签
 *
 *   ⚠️ ④ 是「结构记号」这一路；音色 / 节奏两个枚举的跨语言对齐见 C 组。
 *
 *   **码表已收归 Rust 一份**：连打文法从 `jianzi-rapid.ts` 迁进
 *   `crates/taiyin-core/src/jianzi_rapid.rs`，前端只剩薄壳。原先这里逐项比对
 *   「Rust ↔ 连打」两份表，就是为防它们漂移；现在没有第二份，比对照样删掉。
 *   **码表内容**（哪个字母对应哪个指法）改由 Rust 单测 + 跑真实 WASM 的
 *   `jianzi-rapid.test.ts` 验证；本脚本只保留「单一来源内部的自洽性」：
 *   ① `match_longest` 取第一个前缀命中 → 长码必须排在前；
 *   ② 渲染用的 SLIDE_MARKS / STRUCTURE_MARKS 必须与 Rust 记号集合一致。
 *
 *   仍**故意不比** ACTION_TOKENS / LEFT_TOKENS ↔ 前端字形表：
 *   Rust 侧存全字（挑/抹/食/名），前端存省写字形（乚/木/亻/夕），
 *   两者是「归一化映射」关系而非同一张表。把它们塞进来只会制造误报。
 *   SlideMark 联合也不在这里比：多一个不在联合里的值 tsc 会直接红。
 *
 * ── C 组：UI 枚举 ↔ ts-rs 生成类型 ↔ 默认键盘 ────────────
 *   ① apps/web/src/lib/types.ts                  —— NoteType / RhythmMode / StructureMark 联合
 *   ② apps/web/src/lib/generated/{NoteType,RhythmMode,StructureMark}.ts —— ts-rs 产物
 *   ③ apps/web/src/lib/types.ts                  —— DEFAULT_KEYBOARD 的 toneTypes / rhythmModes
 *
 *   这三个枚举有**三份**皮：Rust 枚举（真相源）→ ts-rs 生成 → 手写的 UI 联合。
 *   前两步是机械的，坏在第三步：Rust 加了「徽」音色、跑一遍 ts-rs，
 *   `generated/NoteType.ts` 变了，`types.ts` 那份手抄的联合却纹丝不动 ——
 *   tsc 只在**用到新值**的地方报错，用不到就一路全绿，直到线上有人录不进这个音色。
 *   故本组把「手抄 == 生成」钉死；③ 再补一刀「枚举里有、键盘上没有」：
 *   录不进去的音色等于不存在，这种漏比写错更安静。
 *
 *   `generated/` 与 Rust 是否同步已由 CI 管住（`cargo run -p taiyin-core --bin gen_types`
 *   后 `git diff --exit-code`，见 `.github/workflows/build.yml`），本脚本不重复做那一步；
 *   这里只补它管不到的一环 —— **生成文件对了，手抄的那份仍可以是错的**。
 *
 * 用法：node scripts/verify-domain-contracts.mjs
 *       node scripts/verify-domain-contracts.mjs --self-test   # 变异验证，含双文件同步改
 * 退出码 1 = 契约被破坏，或自测里某条变异没被指定检查抓到。
 *
 * 本脚本**只读**：变异只在内存副本上做，不写回任何源码。
 * CI 里由 `.github/workflows/build.yml` 的 web job 带 `--self-test` 跑（基线 + 变异都验）。
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const FILES = {
  jianpuRs: "crates/taiyin-core/src/jianpu.rs",
  jianziCodeRs: "crates/taiyin-core/src/jianzi_code.rs",
  libRs: "crates/taiyin-core/src/lib.rs",
  jianziPitchTs: "apps/web/src/lib/jianzi-pitch.ts",
  playerTs: "apps/web/src/lib/player.ts",
  playbackRs: "crates/taiyin-core/src/playback.rs",
  qinFingeringTs: "apps/web/src/lib/qin-fingering.ts",
  exampleScoresTestTs: "apps/web/src/lib/__tests__/example-scores.test.ts",
  jianziTs: "apps/web/src/lib/jianzi.ts",
  typesTs: "apps/web/src/lib/types.ts",
  genNoteType: "apps/web/src/lib/generated/NoteType.ts",
  genRhythmMode: "apps/web/src/lib/generated/RhythmMode.ts",
  genStructureMark: "apps/web/src/lib/generated/StructureMark.ts",
};

// ── 解析小工具（都只锚定声明，不执行任何源码） ──────────────

function section(text, startRe, endRe) {
  const start = text.search(startRe);
  if (start < 0) return "";
  const rest = text.slice(start);
  const end = rest.search(endRe);
  return end < 0 ? rest : rest.slice(0, end);
}

function quoted(text) {
  return [...text.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

function ints(text) {
  return [...text.matchAll(/-?\d+/g)].map((m) => Number(m[0]));
}

/** Rust `const X: [T; N] = [ ... ];`，返回数组内容（不含外层方括号）。 */
function rustArray(text, name) {
  const re = new RegExp("const\\s+" + name + "[^=]*?=\\s*\\[([\\s\\S]*?)\\]");
  const m = re.exec(text);
  return m ? m[1] : "";
}

/** Rust `const X_TOKENS: &[(&str,&str)] = &[ ... ];`，返回 [字母, 汉字] 数组，保留顺序。 */
function rustTokens(text, name) {
  const re = new RegExp("const\\s+" + name + "[^=]*?=\\s*&\\[([\\s\\S]*?)\\n\\];");
  const m = re.exec(text);
  return m ? pairs(m[1]) : [];
}

/** TS `const X = { ... };`，返回对象体。 */
function tsObject(text, name) {
  const re = new RegExp("const " + name + "[^=]*?=\\s*\\{([\\s\\S]*?)\\n\\};");
  const m = re.exec(text);
  return m ? m[1] : "";
}

/** TS `const X = [ ... ];`，返回数组体。 */
function tsArray(text, name) {
  const re = new RegExp("(?:export )?const " + name + "[^=]*?=\\s*\\[([\\s\\S]*?)\\];");
  const m = re.exec(text);
  return m ? m[1] : "";
}

/**
 * 提取 [a, b]，保留顺序。Rust 写 `("san", "散")`，TS 写 `["san", "散"]`，
 * 两种括号都要认 —— 字符类用 `[\[(]` / `[\])]`，别写成「可选 [ 后跟必需的 (」。
 */
function pairs(text) {
  return [...text.matchAll(/[\[(]\s*"([^"]+)"\s*,\s*"([^"]+)"\s*[\])]/g)].map(
    (m) => [m[1], m[2]],
  );
}

function gcd(a, b) {
  while (b) [a, b] = [b, a % b];
  return a;
}

/** 分数约分后的分母 —— 就是该徽位的泛音谐波次数。 */
function simplifiedDen(num, den) {
  return den / gcd(num, den);
}

function parse(files) {
  // ── A 组 ──
  const rsRatios = rustArray(files.jianpuRs, "HUI_RATIOS");
  const rustRatios = [...rsRatios.matchAll(/([\d.]+)\s*\/\s*([\d.]+)/g)].map((m) => ({
    num: Number(m[1]),
    den: Number(m[2]),
    value: Number(m[1]) / Number(m[2]),
  }));
  const rustHarmonic = ints(rustArray(files.jianpuRs, "HUI_HARMONIC"));
  const rustDegrees = ints(rustArray(files.jianpuRs, "DEGREE_SEMITONES"));
  const rustHarmonicHui = ints(rustArray(files.jianpuRs, "ZHENG_DIAO_HARMONIC_HUI"));

  const tsFractionBody = tsObject(files.jianziPitchTs, "HUI_FRACTION");
  const tsFractions = [...tsFractionBody.matchAll(/^\s*(\d+):\s*([\d.]+)\s*\/\s*([\d.]+)/gm)].map(
    (m) => ({ hui: Number(m[1]), num: Number(m[2]), den: Number(m[3]), value: Number(m[2]) / Number(m[3]) }),
  );
  const tsHarmBody = tsObject(files.jianziPitchTs, "HUI_HARMONIC");
  const tsHarmonic = [...tsHarmBody.matchAll(/^\s*(\d+):\s*(\d+)/gm)].map((m) => ({
    hui: Number(m[1]),
    value: Number(m[2]),
  }));

  // JIANPU_DEGREES 是 [["1", 0], …]，只取每对的半音数（第二列）。
  const tsDegrees = [
    ...tsArray(files.jianziPitchTs, "JIANPU_DEGREES").matchAll(/\["\d+",\s*(-?\d+)\]/g),
  ].map((m) => Number(m[1]));
  // 防「图省事再抄一份」：半音表已随 jianpuToMidi 进核心，
  // 核心内部必须引用 DEGREE_SEMITONES，前端不得再留第二份。
  const playerHasSemitones = /const\s+SEMITONES/.test(files.playerTs);
  // 注意：类型 `[i32; 7]` 里也有分号，不能用「到分号为止」的 section() 截取。
  const playbackSection = files.playbackRs.match(/const\s+SEMITONES[^\n]*/)?.[0] ?? "";
  const playbackDerived =
    /DEGREE_SEMITONES/.test(playbackSection) &&
    !/\[\s*0\s*,\s*2\s*,\s*4\s*,/.test(playbackSection);
  const testNoHardcode =
    /JIANPU_DEGREES/.test(files.exampleScoresTestTs) &&
    !/\[0,\s*2,\s*4,\s*5,\s*7,\s*9,\s*11\]/.test(files.exampleScoresTestTs);
  const huiTicksSection = section(files.qinFingeringTs, /export const HUI_TICKS/, /\n\);/);
  const huiTicksDerived = /huiFraction\(/.test(huiTicksSection);

  // ── B 组 ──
  const rustTone = rustTokens(files.jianziCodeRs, "TONE_TOKENS");
  const rustSlide = rustTokens(files.jianziCodeRs, "SLIDE_TOKENS");
  const rustHui = rustTokens(files.jianziCodeRs, "HUI_TOKENS");
  const rustFen = rustTokens(files.jianziCodeRs, "FEN_TOKENS");
  const rustString = rustTokens(files.jianziCodeRs, "STRING_TOKENS");

  const slideMarks = quoted(tsArray(files.jianziTs, "SLIDE_MARKS"));
  const structureMarks = quoted(tsArray(files.jianziTs, "STRUCTURE_MARKS"));
  const tsStructure = quoted(section(files.typesTs, /export type StructureMark\s*=/, /;/));

  // ── C 组 ──
  // 手写的 UI 联合。注意 `KeyboardConfig` 接口里也有 `toneTypes: NoteType[];`，
  // 但紧跟着的是类型名而不是 `[`，故下面的正则只会命中 DEFAULT_KEYBOARD 里的字面量。
  const uiNoteType = quoted(section(files.typesTs, /export type NoteType\s*=/, /;/));
  const uiRhythmMode = quoted(section(files.typesTs, /export type RhythmMode\s*=/, /;/));
  const uiStructure = tsStructure;
  const keyboardTones = quoted(section(files.typesTs, /toneTypes:\s*\[/, /\]/));
  const keyboardRhythms = quoted(section(files.typesTs, /rhythmModes:\s*\[/, /\]/));

  const rustStructure = [
    ...section(files.libRs, /pub enum StructureMark/, /\n\}/).matchAll(
      /#\[serde\(rename\s*=\s*"([^"]+)"\)\]/g,
    ),
  ].map((m) => m[1]);

  return {
    rustRatios, rustHarmonic, rustDegrees, rustHarmonicHui,
    tsFractions, tsHarmonic, tsDegrees, huiTicksDerived, playbackDerived, playerHasSemitones, testNoHardcode,
    rustTone, rustSlide, rustHui, rustFen, rustString,
    slideMarks, structureMarks, tsStructure, rustStructure,
    uiNoteType, uiRhythmMode, uiStructure,
    genNoteType: quoted(section(files.genNoteType, /export type NoteType\s*=/, /;/)),
    genRhythmMode: quoted(section(files.genRhythmMode, /export type RhythmMode\s*=/, /;/)),
    genStructureMark: quoted(section(files.genStructureMark, /export type StructureMark\s*=/, /;/)),
    keyboardTones, keyboardRhythms,
  };
}

// ── 比对小工具 ──────────────────────────────────

function sameSeq(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function sameSet(a, b) {
  if (a.length !== b.length) return false;
  const sa = new Set(a);
  const sb = new Set(b);
  return sa.size === a.length && sb.size === b.length && [...sa].every((v) => sb.has(v));
}

function fmt(list) {
  return list.length ? list.slice(0, 8).join(" / ") + (list.length > 8 ? " …" : "") : "（空）";
}

/** 返回 {checks:[{name, ok, detail}], failures:[]}；名字稳定，自测按名字断言。 */
function check(p) {
  const checks = [];
  const add = (name, ok, detail = "") => checks.push({ name, ok, detail });

  // ── A 组：徽位音高 ──
  add(
    "徽位/各表都解析出内容（非空）",
    p.rustRatios.length > 0 && p.tsFractions.length > 0 &&
      p.rustHarmonic.length > 0 && p.tsHarmonic.length > 0 &&
      p.rustDegrees.length > 0 && p.tsDegrees.length > 0,
    `Rust ratios ${p.rustRatios.length} / TS fractions ${p.tsFractions.length} / degrees ${p.rustDegrees.length}:${p.tsDegrees.length}`,
  );

  const ratioMismatch = [];
  if (p.rustRatios.length === 13 && p.tsFractions.length === 13) {
    for (let i = 0; i < 13; i++) {
      if (Math.abs(p.rustRatios[i].value - p.tsFractions[i].value) > 1e-12 || p.tsFractions[i].hui !== i + 1) {
        ratioMismatch.push(`第${i + 1}徽`);
      }
    }
  } else {
    ratioMismatch.push(`长度 ${p.rustRatios.length} vs ${p.tsFractions.length}，应为 13`);
  }
  add("徽位/HUI_RATIOS ↔ HUI_FRACTION 十三徽逐项相等", ratioMismatch.length === 0, fmt(ratioMismatch));

  const harmMismatch = [];
  if (p.rustHarmonic.length === 13 && p.tsHarmonic.length === 13) {
    for (let i = 0; i < 13; i++) {
      if (p.rustHarmonic[i] !== p.tsHarmonic[i].value || p.tsHarmonic[i].hui !== i + 1) {
        harmMismatch.push(`第${i + 1}徽 ${p.rustHarmonic[i]}≠${p.tsHarmonic[i].value}`);
      }
    }
  } else {
    harmMismatch.push(`长度 ${p.rustHarmonic.length} vs ${p.tsHarmonic.length}，应为 13`);
  }
  add("徽位/HUI_HARMONIC 两侧十三徽逐项相等", harmMismatch.length === 0, fmt(harmMismatch));

  const rustPhysics = [];
  const tsPhysics = [];
  for (let i = 0; i < 13; i++) {
    const r = p.rustRatios[i];
    const t = p.tsFractions[i];
    if (r && p.rustHarmonic[i] !== undefined && simplifiedDen(r.num, r.den) !== p.rustHarmonic[i]) {
      rustPhysics.push(`第${i + 1}徽 分母${simplifiedDen(r.num, r.den)}≠${p.rustHarmonic[i]}`);
    }
    if (t && p.tsHarmonic[i] && simplifiedDen(t.num, t.den) !== p.tsHarmonic[i].value) {
      tsPhysics.push(`第${i + 1}徽 分母${simplifiedDen(t.num, t.den)}≠${p.tsHarmonic[i].value}`);
    }
  }
  add("徽位/Rust 比例的最简分母 == 泛音谐波次数", rustPhysics.length === 0, fmt(rustPhysics));
  add("徽位/TS 比例的最简分母 == 泛音谐波次数", tsPhysics.length === 0, fmt(tsPhysics));

  add(
    "徽位/Rust DEGREE_SEMITONES ↔ JIANPU_DEGREES 逐项相等",
    sameSeq(p.rustDegrees, p.tsDegrees) && p.rustDegrees.length === 7,
    `Rust ${fmt(p.rustDegrees.map(String))}；前端 ${fmt(p.tsDegrees.map(String))}`,
  );

  add(
    "徽位/半音表只有一份：核心 playback 引用 DEGREE_SEMITONES，player.ts 不再定义",
    !p.playerHasSemitones && p.playbackDerived,
    p.playerHasSemitones
      ? "player.ts 又定义了 SEMITONES（表应只在核心）"
      : p.playbackDerived
        ? ""
        : "核心 playback.rs 的 SEMITONES 没引用 DEGREE_SEMITONES，或又抄了一份硬编码数组",
  );

  add(
    "徽位/示例谱测试从 JIANPU_DEGREES 导入（不许再抄第三份）",
    p.testNoHardcode,
    p.testNoHardcode ? "" : "测试里没导入 JIANPU_DEGREES，或又出现硬编码半音数组",
  );

  add(
    "徽位/HUI_TICKS 由 huiFraction 派生（不许抄第二份表）",
    p.huiTicksDerived,
    p.huiTicksDerived ? "" : "HUI_TICKS 没调用 huiFraction",
  );

  add(
    "徽位/正调泛音徽位均在 1..13 且无重复",
    p.rustHarmonicHui.length > 0 && p.rustHarmonicHui.every((h) => h >= 1 && h <= 13) &&
      new Set(p.rustHarmonicHui).size === p.rustHarmonicHui.length,
    fmt(p.rustHarmonicHui.map(String)),
  );

  // ── B 组：减字记号 ──
  add(
    "减字/各表都解析出内容（非空）",
    p.rustTone.length > 0 && p.rustSlide.length > 0 && p.rustHui.length > 0 &&
      p.rustFen.length > 0 && p.rustString.length > 0 &&
      p.slideMarks.length > 0 && p.structureMarks.length > 0 && p.rustStructure.length > 0,
    `slide ${p.rustSlide.length}/${p.slideMarks.length}；structure ${p.rustStructure.length}/${p.structureMarks.length}`,
  );

  // 码表只有 Rust 一份，故不再做跨语言逐项比对——改为守住单一来源的**内部**契约。
  // `match_longest` 取「第一个前缀命中」，所以同一槽位里长码必须排在短码之前；
  // 一旦有人把 ("c","绰") 挪到 ("cy","绰吟") 前面，ad9cyg4 会被截成绰 + yg4 而整条报错。
  // 判据：**靠前的码不能是后面某个码的前缀**（是则说明短的抢先命中）。
  const sortedLongestFirst = (list) => {
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const [earlier] = list[i];
        const [later] = list[j];
        if (earlier !== later && later.startsWith(earlier)) return false;
      }
    }
    return true;
  };
  add("减字/SLIDE_TOKENS 长码排在短码之前（否则 cy 被 c 截断）",
    sortedLongestFirst(p.rustSlide), fmt(p.rustSlide.map(([k]) => k)));
  add("减字/HUI_TOKENS 长码排在短码之前（否则 13 被 1 截断）",
    sortedLongestFirst(p.rustHui), fmt(p.rustHui.map(([k]) => k)));
  add("减字/FEN_TOKENS 长码排在短码之前",
    sortedLongestFirst(p.rustFen), fmt(p.rustFen.map(([k]) => k)));
  add("减字/TONE_TOKENS 长码排在短码之前（否则 san 被 s 吃成散+an）",
    sortedLongestFirst(p.rustTone), fmt(p.rustTone.map(([k]) => k)));

  add("减字/SLIDE_MARKS 序列 == Rust SLIDE_TOKENS 的汉字序列",
    sameSeq(p.slideMarks, p.rustSlide.map(([, v]) => v)), `${fmt(p.slideMarks)}`);
  add("减字/STRUCTURE_MARKS == TS StructureMark 联合",
    sameSet(p.structureMarks, p.tsStructure), `${fmt(p.structureMarks)} / ${fmt(p.tsStructure)}`);
  add("减字/STRUCTURE_MARKS == Rust StructureMark 枚举标签",
    sameSet(p.structureMarks, p.rustStructure), `${fmt(p.structureMarks)} / ${fmt(p.rustStructure)}`);

  // ── C 组：UI 枚举 ↔ ts-rs 生成类型 ↔ 默认键盘 ──
  // 三条「手抄 == 生成」+ 两条「枚举里有、键盘上就得能按」。
  add("UI/NoteType 联合 == ts-rs generated/NoteType.ts",
    sameSet(p.uiNoteType, p.genNoteType), `手写 ${fmt(p.uiNoteType)} / 生成 ${fmt(p.genNoteType)}`);
  add("UI/RhythmMode 联合 == ts-rs generated/RhythmMode.ts",
    sameSet(p.uiRhythmMode, p.genRhythmMode), `手写 ${fmt(p.uiRhythmMode)} / 生成 ${fmt(p.genRhythmMode)}`);
  add("UI/StructureMark 联合 == ts-rs generated/StructureMark.ts",
    sameSet(p.uiStructure, p.genStructureMark), `手写 ${fmt(p.uiStructure)} / 生成 ${fmt(p.genStructureMark)}`);
  add("UI/DEFAULT_KEYBOARD.toneTypes 序列 == NoteType 联合（枚举里有就必须能录）",
    sameSeq(p.uiNoteType, p.keyboardTones), `联合 ${fmt(p.uiNoteType)} / 键盘 ${fmt(p.keyboardTones)}`);
  add("UI/DEFAULT_KEYBOARD.rhythmModes 序列 == RhythmMode 联合（枚举里有就必须能录）",
    sameSeq(p.uiRhythmMode, p.keyboardRhythms), `联合 ${fmt(p.uiRhythmMode)} / 键盘 ${fmt(p.keyboardRhythms)}`);

  const failures = checks.filter((c) => !c.ok);
  return { checks, failures };
}

function readAll() {
  const out = {};
  for (const [key, rel] of Object.entries(FILES)) {
    out[key] = readFileSync(resolve(ROOT, rel), "utf8");
  }
  return out;
}

function report(result, label) {
  for (const c of result.checks) {
    console.log(`${c.ok ? "✓" : "✗"} ${c.name}${c.ok ? "" : ` — ${c.detail}`}`);
  }
  const passed = result.checks.length - result.failures.length;
  console.log(`${label}: PASS ${passed} / FAIL ${result.failures.length}`);
  return result.failures.length === 0 ? 0 : 1;
}

function healthy(p) {
  return p.rustRatios.length > 0 && p.tsFractions.length > 0 &&
    p.rustHarmonic.length > 0 && p.tsHarmonic.length > 0 &&
    p.rustDegrees.length > 0 && p.tsDegrees.length > 0 &&
    p.rustSlide.length > 0 && p.slideMarks.length > 0 &&
    p.structureMarks.length > 0 && p.rustStructure.length > 0 &&
    p.uiNoteType.length > 0 && p.genNoteType.length > 0 &&
    p.uiRhythmMode.length > 0 && p.genRhythmMode.length > 0 &&
    p.genStructureMark.length > 0 &&
    p.keyboardTones.length > 0 && p.keyboardRhythms.length > 0;
}

/**
 * 变异验证：每条都必须被 expect 指定的那一项检查抓到（防「改哪儿都全红」的假抓到）。
 * edits 支持多文件，用来验证「两端一起改也逃不掉物理一致性」。
 */
function selfTest(base) {
  const mutations = [
    // ── A 组 ──
    { name: "Rust 九徽比例 2/3 改成 2/5", edits: [{ key: "jianpuRs", from: "2.0 / 3.0", to: "2.0 / 5.0" }],
      expect: "徽位/HUI_RATIOS ↔ HUI_FRACTION 十三徽逐项相等" },
    { name: "TS 七徽比例 1/2 改成 1/3", edits: [{ key: "jianziPitchTs", from: "7: 1 / 2,", to: "7: 1 / 3," }],
      expect: "徽位/HUI_RATIOS ↔ HUI_FRACTION 十三徽逐项相等" },
    { name: "Rust 七徽谐波 2 改成 3", edits: [{ key: "jianpuRs", from: "5, 2, 5, 3, 4", to: "5, 3, 5, 3, 4" }],
      expect: "徽位/HUI_HARMONIC 两侧十三徽逐项相等" },
    { name: "TS 一徽谐波 8 改成 7", edits: [{ key: "jianziPitchTs", from: "1: 8,", to: "1: 7," }],
      expect: "徽位/HUI_HARMONIC 两侧十三徽逐项相等" },
    { name: "六徽比例两端同步改成 1/3（集合仍对齐，物理已错）",
      edits: [
        { key: "jianpuRs", from: "2.0 / 5.0", to: "1.0 / 3.0" },
        { key: "jianziPitchTs", from: "6: 2 / 5,", to: "6: 1 / 3," },
      ],
      expect: "徽位/Rust 比例的最简分母 == 泛音谐波次数" },
    { name: "Rust 半音表末项 11 改成 10", edits: [{ key: "jianpuRs", from: "[0, 2, 4, 5, 7, 9, 11]", to: "[0, 2, 4, 5, 7, 9, 10]" }],
      expect: "徽位/Rust DEGREE_SEMITONES ↔ JIANPU_DEGREES 逐项相等" },
    { name: "JIANPU_DEGREES 末项 11 改成 12",
      edits: [{ key: "jianziPitchTs", from: '["7", 11],', to: '["7", 12],' }],
      expect: "徽位/Rust DEGREE_SEMITONES ↔ JIANPU_DEGREES 逐项相等" },
    { name: "核心 playback 又抄一份硬编码半音表",
      edits: [{ key: "playbackRs", from: "const SEMITONES: [i32; 7] = crate::jianpu::DEGREE_SEMITONES;", to: "const SEMITONES: [i32; 7] = [0, 2, 4, 5, 7, 9, 11];" }],
      expect: "徽位/半音表只有一份：核心 playback 引用 DEGREE_SEMITONES，player.ts 不再定义" },
    { name: "player.ts 又抄回一份半音表",
      edits: [{ key: "playerTs", from: 'import { getWasmSync, isWasmReady } from "./taiyin-wasm";', to: 'import { getWasmSync, isWasmReady } from "./taiyin-wasm";\nconst SEMITONES: Record<string, number> = { "1": 0 };' }],
      expect: "徽位/半音表只有一份：核心 playback 引用 DEGREE_SEMITONES，player.ts 不再定义" },
    { name: "示例谱测试又抄一份硬编码半音表",
      edits: [{ key: "exampleScoresTestTs", from: "JIANPU_DEGREES[Number(note.jianpuNumber) - 1][1]", to: "[0, 2, 4, 5, 7, 9, 11][Number(note.jianpuNumber) - 1]" }],
      expect: "徽位/示例谱测试从 JIANPU_DEGREES 导入（不许再抄第三份）" },
    { name: "HUI_TICKS 改成硬编码，不再派生",
      edits: [{ key: "qinFingeringTs", from: "ratio: huiFraction(i + 1, null) ?? 0", to: "ratio: 0.5" }],
      expect: "徽位/HUI_TICKS 由 huiFraction 派生（不许抄第二份表）" },
    // ── B 组 ──
    // 码表只剩 Rust 一份后，变异改为验证「单一来源内部的自洽性」能被抓住：
    // 顺序契约（长码必须靠前）与渲染用记号表的一致性。
    { name: "把「绰」挪到「绰吟」之前（集合不变，顺序破了）",
      edits: [{ key: "jianziCodeRs", from: '    ("cy", "绰吟"),', to: '    ("c", "绰"),\n    ("cy", "绰吟"),' }],
      expect: "减字/SLIDE_TOKENS 长码排在短码之前（否则 cy 被 c 截断）" },
    { name: "把「1」挪到「13」之前（十三会被读成一）",
      edits: [{ key: "jianziCodeRs", from: '    ("13", "十三"),', to: '    ("1", "一"),\n    ("13", "十三"),' }],
      expect: "减字/HUI_TOKENS 长码排在短码之前（否则 13 被 1 截断）" },
    { name: "Rust 绰吟汉字拼错（渲染表与码表分家）",
      edits: [{ key: "jianziCodeRs", from: '("cy", "绰吟")', to: '("cy", "绰吟X")' }],
      expect: "减字/SLIDE_MARKS 序列 == Rust SLIDE_TOKENS 的汉字序列" },
    { name: "SLIDE_MARKS 把单字绰注换个顺序（集合不变）",
      edits: [{ key: "jianziTs", from: '"绰", "注", "急", "吟", "猱",', to: '"注", "绰", "急", "吟", "猱",' }],
      expect: "减字/SLIDE_MARKS 序列 == Rust SLIDE_TOKENS 的汉字序列" },
    { name: "STRUCTURE_MARKS 多一个小息",
      edits: [{ key: "jianziTs", from: '"少息", "大息", "再作", "从头再作", "入拍",', to: '"少息", "大息", "再作", "从头再作", "入拍", "小息",' }],
      expect: "减字/STRUCTURE_MARKS == TS StructureMark 联合" },
    { name: "Rust StructureMark 少息改名",
      edits: [{ key: "libRs", from: '#[serde(rename = "少息")]', to: '#[serde(rename = "少息X")]' }],
      expect: "减字/STRUCTURE_MARKS == Rust StructureMark 枚举标签" },
    // ── C 组 ──
    // 这一组的典型事故是「Rust 改了、ts-rs 也重生了、手抄那份没人动」，
    // 所以四条变异里三条打在**生成文件**或**键盘配置**上，而不是手写联合本身。
    { name: "ts-rs 重生出「泛音」音色，手写联合没跟",
      edits: [{ key: "genNoteType", from: '"散" | "泛" | "按"', to: '"散" | "泛" | "按" | "泛音"' }],
      expect: "UI/NoteType 联合 == ts-rs generated/NoteType.ts" },
    { name: "手写 RhythmMode 漏了「宕」",
      edits: [{ key: "typesTs", from: 'export type RhythmMode = "板" | "散" | "宕";', to: 'export type RhythmMode = "板" | "散";' }],
      expect: "UI/RhythmMode 联合 == ts-rs generated/RhythmMode.ts" },
    { name: "手写 StructureMark 漏了「入拍」",
      edits: [{ key: "typesTs", from: 'export type StructureMark = "少息" | "大息" | "再作" | "从头再作" | "入拍";', to: 'export type StructureMark = "少息" | "大息" | "再作" | "从头再作";' }],
      expect: "UI/StructureMark 联合 == ts-rs generated/StructureMark.ts" },
    { name: "枚举里有「按」音色，键盘上按不出来",
      edits: [{ key: "typesTs", from: '  toneTypes: ["散", "泛", "按"],', to: '  toneTypes: ["散", "泛"],' }],
      expect: "UI/DEFAULT_KEYBOARD.toneTypes 序列 == NoteType 联合（枚举里有就必须能录）" },
    { name: "枚举里有「宕」节奏，键盘上按不出来",
      edits: [{ key: "typesTs", from: '  rhythmModes: ["板", "散", "宕"],', to: '  rhythmModes: ["板", "散"],' }],
      expect: "UI/DEFAULT_KEYBOARD.rhythmModes 序列 == RhythmMode 联合（枚举里有就必须能录）" },
  ];

  let bad = 0;
  for (const m of mutations) {
    const files = { ...base };
    let anchorFailed = false;
    for (const e of m.edits) {
      const original = files[e.key];
      const mutated = original.replace(e.from, e.to);
      if (mutated === original) {
        console.log(`✗ 变异「${m.name}」没有改动任何文本（锚点失效：${e.key}）`);
        anchorFailed = true;
        break;
      }
      files[e.key] = mutated;
    }
    if (anchorFailed) { bad += 1; continue; }

    const parsed = parse(files);
    if (!healthy(parsed)) {
      console.log(`✗ 变异「${m.name}」让解析整体失效（假抓到）`);
      bad += 1;
      continue;
    }
    const result = check(parsed);
    const caught = result.failures.some((f) => f.name === m.expect);
    console.log(
      `${caught ? "✓" : "✗"} 变异「${m.name}」被「${m.expect}」拦下` +
        (caught ? "" : ` —— 实际红的是：${result.failures.map((f) => f.name).join("、") || "无"}`),
    );
    if (!caught) bad += 1;
  }
  console.log(`\n--self-test: PASS ${mutations.length - bad} / FAIL ${bad}`);
  return bad === 0 ? 0 : 1;
}

function main() {
  const base = readAll();
  const baseline = check(parse(base));
  if (baseline.failures.length > 0) return report(baseline, "当前契约");
  console.log("✓ 当前契约基线全绿\n");
  if (process.argv.includes("--self-test")) return selfTest(base);
  return report(baseline, "领域常量契约");
}

process.exit(main());
