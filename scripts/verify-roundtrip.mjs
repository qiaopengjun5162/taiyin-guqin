#!/usr/bin/env node
/**
 * 结构化中间层「导出 → 读回」往返闸门（任务 9.2，REQ-EXPORT-1/2/4）。
 *
 * 用法：
 *   node scripts/verify-roundtrip.mjs              # 真 WASM 跑夹具，不一致即红
 *   node scripts/verify-roundtrip.mjs --self-test  # 纯函数变异，证明断言不会假绿
 *
 * # 锁什么
 *
 * 导出（`format_score_structured`）→ 读回（`parse_structured_json`）后，
 * 三组信息必须与源曲谱一致：
 *   - 音数：每个音都在，不重不漏；
 *   - 指法：9 个 JianziState 字段逐字段一致；
 *   - 音高节奏：简谱数字 / 八度 / 时值 / 附点逐字段一致；
 * 另加：题跋 meta、分段（段号 / 标题 / 段头 / 音范围）与小节（段内从 1 重计、连续覆盖）。
 *
 * # 有损项：可以丢，但不能无声（对齐 L-034）
 *
 * 读回无法恢复 `id`（按下标重建）与 `lianmei`（编辑期关系）。它们必须：
 *   1. 出现在 `lossy` 清单里，且逐项理由非空；
 *   2. 真的丢了——源里给了 `id` / `lianmei` 时，读回不得原样端回来；
 *   3. 未声明的字段不允许漂移或凭空长出来（parsed 的键集固定）。
 *
 * # 未声明字段：读回必须拒绝，不是忽略
 *
 * 导出的文档往任一层（顶层 / meta / lossy / sections / bars / note / section /
 * pitch / fingering）插一个不存在的键，真实 WASM 读回必须抛错并点名该字段。
 * 这是「声明参与执行」：只有校验通过，`lossy` 里的「读回不允许未声明字段漂移」
 * 才不只是导出一侧的自说自话。
 *
 * 无 WASM 时 fail-closed（缺产物提示重建，EXIT 2），不静默跳过。
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const WASM_DIR = join(ROOT, "apps/web/wasm");

const SCHEMA_VERSION = 1;
const EXPECTED_LOSSY = ["id", "lianmei"];
const PARSED_NOTE_KEYS = [
  "id",
  "jianpuNumber",
  "jianpuOctave",
  "jianpuDot",
  "duration",
  "jianzi",
  "lyric",
  "section",
];
const DOC_NOTE_KEYS = [
  "index",
  "bar",
  "sectionOrdinal",
  "section",
  "pitch",
  "fingering",
  "lyric",
];
const JIANZI_KEYS = [
  "toneType",
  "rhythmMode",
  "leftFinger",
  "hui",
  "fen",
  "slide",
  "rightAction",
  "stringNumber",
  "structureMark",
];
const NUMERALS = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];

/**
 * 未声明字段探针：每层插一个不存在的键，读回必须拒绝并点名。
 * 与 Rust 侧各结构体的 `deny_unknown_fields` 对账；真跑与 --self-test 共用此表。
 */
export const UNKNOWN_FIELD_CASES = [
  { label: "顶层", path: [], key: "mysteryTop" },
  { label: "meta", path: ["meta"], key: "composer" },
  { label: "lossy", path: ["lossy", 0], key: "mysteryLossy" },
  { label: "sections", path: ["sections", 0], key: "mysterySection" },
  { label: "bars", path: ["bars", 0], key: "mysteryBar" },
  { label: "note", path: ["notes", 0], key: "mysteryNote" },
  { label: "note.section", path: ["notes", 1, "section"], key: "mysterySectionOut" },
  { label: "note.pitch", path: ["notes", 0, "pitch"], key: "spelling" },
  { label: "note.fingering", path: ["notes", 0, "fingering"], key: "mysteryFinger" },
];

/**
 * 纯检查：给导出文档逐层插入未声明字段后调用 parse（真实 WASM 读回），
 * 必须抛错且信息同时点名 `unknown field` 与该字段名，否则记失败。
 */
export function checkUnknownFieldRejection(baseDoc, cases, parse) {
  const failures = [];
  for (const { label, path, key } of cases) {
    const mutated = structuredClone(baseDoc);
    let target = mutated;
    for (const step of path) target = target?.[step];
    if (!target || typeof target !== "object") {
      failures.push(`${label}：夹具路径 ${path.join(".") || "<root>"} 不存在`);
      continue;
    }
    target[key] = "未声明字段探针";
    let rejected = false;
    let message = "";
    try {
      parse(JSON.stringify(mutated));
    } catch (err) {
      rejected = true;
      message = String(err?.message ?? err);
    }
    if (!rejected) {
      failures.push(`${label}：带未声明字段 ${key} 仍被接受（静默忽略）`);
    } else if (!message.includes("unknown field") || !message.includes(key)) {
      failures.push(`${label}：报错未点名未声明字段 ${key}（${message}）`);
    }
  }
  return failures;
}

function normalizeFingering(jianzi = {}) {
  const out = {};
  for (const key of JIANZI_KEYS) out[key] = jianzi?.[key] ?? null;
  return out;
}

function normalizePitch(note = {}) {
  const pitch = note.pitch ?? {};
  return {
    number: note.jianpuNumber ?? pitch.number ?? null,
    octave: note.jianpuOctave ?? pitch.octave ?? "",
    duration: note.duration ?? pitch.duration,
    dotted: note.jianpuDot ?? pitch.dotted ?? false,
  };
}

function trimToNull(value) {
  if (typeof value !== "string") return value ?? null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function normalizeMeta(options = {}) {
  return {
    title: trimToNull(options.title),
    alias: trimToNull(options.alias),
    tuning: trimToNull(options.tuning),
    annotation: trimToNull(options.annotation),
    postscript: trimToNull(options.postscript),
    beatsPerBar: typeof options.beatsPerBar === "number" ? options.beatsPerBar : 4,
  };
}

function normalizeSection(section) {
  if (section == null) return null;
  return { title: section.title ?? null };
}

function expectedHeading(ordinal, title) {
  if (ordinal < 1 || ordinal > NUMERALS.length) return null;
  const numeral = NUMERALS[ordinal - 1];
  return title ? `${numeral}、${title}` : numeral;
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = canonical(value[key]);
    return out;
  }
  return value;
}

function same(a, b) {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

function brief(value) {
  return JSON.stringify(canonical(value));
}

/**
 * 纯比较函数：给定源请求、导出的中间层文档、读回结果，返回失败描述数组。
 *
 * 独立于 WASM，`--self-test` 直接对它做变异；真跑时喂的则是真实 WASM 的输出。
 */
export function compareRoundtrip(source, doc, parsed) {
  const failures = [];
  const fail = (msg) => failures.push(msg);
  const srcNotes = Array.isArray(source?.notes) ? source.notes : [];
  const docNotes = Array.isArray(doc?.notes) ? doc.notes : [];
  const parsedNotes = Array.isArray(parsed?.notes) ? parsed.notes : [];

  if (doc?.schemaVersion !== SCHEMA_VERSION) {
    fail(`schemaVersion=${doc?.schemaVersion}，期望 ${SCHEMA_VERSION}`);
  }

  // ── 有损清单：字段集固定、理由非空 ──
  const lossyList = Array.isArray(doc?.lossy) ? doc.lossy : [];
  const lossyFields = lossyList.map((entry) => entry?.field);
  if (JSON.stringify(lossyFields) !== JSON.stringify(EXPECTED_LOSSY)) {
    fail(
      `lossy 清单是 ${JSON.stringify(lossyFields)}，期望 ${JSON.stringify(EXPECTED_LOSSY)}`,
    );
  }
  for (const entry of lossyList) {
    if (typeof entry?.reason !== "string" || entry.reason.trim() === "") {
      fail(`有损项 ${entry?.field} 没有写理由`);
    }
  }

  // ── 题跋 meta ──
  const wantMeta = normalizeMeta(source?.options);
  if (!same(doc?.meta, wantMeta)) {
    fail(`导出 meta 漂移：${brief(doc?.meta)} ≠ ${brief(wantMeta)}`);
  }
  if (!same(parsed?.meta, wantMeta)) {
    fail(`读回 meta 漂移：${brief(parsed?.meta)} ≠ ${brief(wantMeta)}`);
  }

  // ── 音数 ──
  if (docNotes.length !== srcNotes.length) {
    fail(`导出音数 ${docNotes.length} ≠ 源 ${srcNotes.length}`);
  }
  if (parsedNotes.length !== srcNotes.length) {
    fail(`读回音数 ${parsedNotes.length} ≠ 源 ${srcNotes.length}`);
  }

  // ── 逐音三组信息 + 有损项是否真的丢 ──
  const wantOrdinals = [];
  let ordinal = 0;
  for (const note of srcNotes) {
    if (note?.section != null) ordinal += 1;
    wantOrdinals.push(ordinal);
  }

  for (let i = 0; i < srcNotes.length; i++) {
    const src = srcNotes[i];
    const d = docNotes[i];
    const p = parsedNotes[i];

    if (!d) {
      fail(`第 ${i + 1} 个音：导出的 notes 里缺失`);
      continue;
    }
    if (!p) {
      fail(`第 ${i + 1} 个音：读回的 notes 里缺失`);
      continue;
    }

    const extraDoc = Object.keys(d).filter((k) => !DOC_NOTE_KEYS.includes(k));
    if (extraDoc.length) {
      fail(`第 ${i + 1} 个音：导出多出未声明字段 ${extraDoc.join(", ")}`);
    }
    const extraParsed = Object.keys(p).filter((k) => !PARSED_NOTE_KEYS.includes(k));
    if (extraParsed.length) {
      fail(`第 ${i + 1} 个音：读回多出未声明字段 ${extraParsed.join(", ")}`);
    }

    if (d.index !== i) {
      fail(`第 ${i + 1} 个音：index=${d.index}，应为 ${i}`);
    }

    const wantPitch = normalizePitch(src);
    if (!same(d.pitch, wantPitch)) {
      fail(`第 ${i + 1} 个音：导出音高节奏漂移 ${brief(d.pitch)} ≠ ${brief(wantPitch)}`);
    }
    const gotPitch = normalizePitch(p);
    if (!same(gotPitch, wantPitch)) {
      fail(`第 ${i + 1} 个音：读回音高节奏漂移 ${brief(gotPitch)} ≠ ${brief(wantPitch)}`);
    }

    const wantFingering = normalizeFingering(src.jianzi);
    if (!same(d.fingering, wantFingering)) {
      fail(`第 ${i + 1} 个音：导出指法漂移 ${brief(d.fingering)} ≠ ${brief(wantFingering)}`);
    }
    if (!same(p.jianzi, wantFingering)) {
      fail(`第 ${i + 1} 个音：读回指法漂移 ${brief(p.jianzi)} ≠ ${brief(wantFingering)}`);
    }

    if ((d.lyric ?? null) !== (src.lyric ?? null)) {
      fail(`第 ${i + 1} 个音：导出歌词漂移 ${brief(d.lyric)} ≠ ${brief(src.lyric)}`);
    }
    if ((p.lyric ?? null) !== (src.lyric ?? null)) {
      fail(`第 ${i + 1} 个音：读回歌词漂移 ${brief(p.lyric)} ≠ ${brief(src.lyric)}`);
    }

    const wantSection = normalizeSection(src.section);
    if (!same(normalizeSection(d.section), wantSection)) {
      fail(`第 ${i + 1} 个音：导出分段漂移 ${brief(d.section ?? null)} ≠ ${brief(wantSection)}`);
    }
    if (!same(normalizeSection(p.section), wantSection)) {
      fail(`第 ${i + 1} 个音：读回分段漂移 ${brief(p.section ?? null)} ≠ ${brief(wantSection)}`);
    }

    if (d.sectionOrdinal !== wantOrdinals[i]) {
      fail(`第 ${i + 1} 个音：sectionOrdinal=${d.sectionOrdinal}，应为 ${wantOrdinals[i]}`);
    }

    // 有损项 1：id 不应留在中间层，读回按下标重建。
    if ("id" in d) {
      fail(`第 ${i + 1} 个音：导出保留了有损字段 id（应显式丢失）`);
    }
    const rebuiltId = `structured-${i}`;
    if (p.id !== rebuiltId) {
      fail(`第 ${i + 1} 个音：读回 id=${brief(p.id)}，应为 ${brief(rebuiltId)}`);
    }
    if (src.id !== undefined && p.id === src.id) {
      fail(`第 ${i + 1} 个音：声称有损的 id 却原样回来了（${brief(p.id)}）`);
    }

    // 有损项 2：lianmei 不进入中间层，读回不得端回来。
    if ("lianmei" in d) {
      fail(`第 ${i + 1} 个音：导出保留了有损字段 lianmei`);
    }
    if ("lianmei" in src && "lianmei" in p) {
      fail(`第 ${i + 1} 个音：声称有损的 lianmei 却在读回里原样存在`);
    }
  }

  // ── 分段表：起始音、范围、标题、段头 ──
  const starts = [];
  srcNotes.forEach((note, index) => {
    if (note?.section != null) starts.push(index);
  });
  const sections = Array.isArray(doc?.sections) ? doc.sections : [];
  if (sections.length !== starts.length) {
    fail(`分段表有 ${sections.length} 段，源里有 ${starts.length} 处段首`);
  } else {
    sections.forEach((section, k) => {
      const start = starts[k];
      const end = k + 1 < starts.length ? starts[k + 1] - 1 : srcNotes.length - 1;
      if (section.ordinal !== k + 1) {
        fail(`第 ${k + 1} 段：ordinal=${section.ordinal}`);
      }
      if (section.startNote !== start || section.endNote !== end) {
        fail(
          `第 ${k + 1} 段：范围 [${section.startNote}, ${section.endNote}]，应为 [${start}, ${end}]`,
        );
      }
      const title = normalizeSection(srcNotes[start].section).title;
      if ((section.title ?? null) !== title) {
        fail(`第 ${k + 1} 段：标题 ${brief(section.title ?? null)} ≠ ${brief(title)}`);
      }
      if (typeof section.heading !== "string" || section.heading.trim() === "") {
        fail(`第 ${k + 1} 段：段头为空`);
      } else {
        const expected = expectedHeading(k + 1, title);
        if (expected !== null && section.heading !== expected) {
          fail(`第 ${k + 1} 段：段头 ${brief(section.heading)}，应为 ${brief(expected)}`);
        }
      }
    });
  }

  // ── 小节表：连续覆盖、与音符 bar 对账、段内从 1 连续递增 ──
  const bars = Array.isArray(doc?.bars) ? doc.bars : [];
  if (srcNotes.length > 0 && bars.length === 0) {
    fail("有音符却没有小节表");
  }
  const covered = new Array(srcNotes.length).fill(false);
  const lastBarBySection = new Map();
  let cursor = 0;
  for (const bar of bars) {
    const expectedBar = (lastBarBySection.get(bar.sectionOrdinal) ?? 0) + 1;
    if (bar.bar !== expectedBar) {
      fail(
        `段 ${bar.sectionOrdinal} 的小节号跳到 ${bar.bar}，应为 ${expectedBar}（段内从 1 重计）`,
      );
    }
    lastBarBySection.set(bar.sectionOrdinal, bar.bar);

    if (bar.startNote !== cursor) {
      fail(`小节范围不连续：startNote=${bar.startNote}，应为 ${cursor}`);
    }
    if (!(bar.endNote >= bar.startNote)) {
      fail(`小节范围为空：[${bar.startNote}, ${bar.endNote}]`);
      continue;
    }
    for (let i = bar.startNote; i <= bar.endNote && i < srcNotes.length; i++) {
      if (covered[i]) {
        fail(`第 ${i + 1} 个音落进了多个小节`);
      }
      covered[i] = true;
      const d = docNotes[i];
      if (d && d.bar !== bar.bar) {
        fail(`第 ${i + 1} 个音：bar=${d.bar}，小节表写 ${bar.bar}`);
      }
      if (d && d.sectionOrdinal !== bar.sectionOrdinal) {
        fail(
          `第 ${i + 1} 个音：sectionOrdinal=${d.sectionOrdinal}，小节表写 ${bar.sectionOrdinal}`,
        );
      }
    }
    cursor = bar.endNote + 1;
    if (cursor > srcNotes.length) {
      fail(`小节表越界：endNote=${bar.endNote}，音数 ${srcNotes.length}`);
    }
  }
  const uncovered = covered.findIndex((flag) => !flag);
  if (srcNotes.length > 0 && uncovered !== -1) {
    fail(`小节表未覆盖第 ${uncovered + 1} 个音`);
  }

  return failures;
}

/** 自带一份真实曲谱夹具（含段、休止、歌词、题跋、结构记号、多种指法与联袂）。 */
export const FIXTURE_SOURCE = {
  notes: [
    {
      id: "src-0",
      jianpuNumber: "5",
      jianpuOctave: "",
      duration: "四分",
      jianpuDot: false,
      lyric: "宫",
      jianzi: { toneType: "散", rightAction: "乚", stringNumber: "一" },
      lianmei: { kind: "应合", headId: "src-0" },
    },
    {
      id: "src-1",
      jianpuNumber: "6",
      jianpuOctave: "·",
      duration: "八分",
      jianpuDot: true,
      lyric: "",
      jianzi: {
        toneType: "按",
        rhythmMode: null,
        leftFinger: "大",
        hui: "九",
        fen: "六",
        slide: "绰",
        rightAction: "勾",
        stringNumber: "四",
        structureMark: "少息",
      },
      section: { title: "引子" },
    },
    {
      id: "src-2",
      jianpuNumber: "0",
      jianpuOctave: "",
      duration: "四分",
      jianpuDot: false,
      lyric: null,
      jianzi: {},
    },
    {
      id: "src-3",
      jianpuOctave: "··",
      duration: "全",
      jianpuDot: false,
      lyric: "散",
      jianzi: { toneType: "泛", rightAction: "挑", stringNumber: "七" },
      section: {},
    },
    {
      id: "src-4",
      jianpuNumber: "2",
      jianpuOctave: "",
      duration: "二分",
      jianpuDot: true,
      lyric: null,
      jianzi: {
        toneType: "按",
        leftFinger: "名",
        hui: "十",
        fen: "三",
        slide: "吟",
        rightAction: "木",
        stringNumber: "五",
      },
    },
  ],
  options: {
    title: "流水",
    alias: "七十二滚拂",
    tuning: "正调 · 1=F",
    annotation: "据《天闻阁琴谱》。",
    postscript: "句读从张子谦本。",
    beatsPerBar: 4,
  },
};

/** 自测夹具的构造：一份「已知一致」的源 / 导出 / 读回三元组。 */
function selftestFixture() {
  const source = {
    notes: [
      {
        id: "src-0",
        jianpuNumber: "5",
        jianpuOctave: "",
        duration: "四分",
        jianpuDot: false,
        lyric: "宫",
        jianzi: { toneType: "散", rightAction: "乚", stringNumber: "一" },
        lianmei: { kind: "同声", headId: "src-0" },
      },
      {
        id: "src-1",
        jianpuNumber: "6",
        jianpuOctave: "·",
        duration: "八分",
        jianpuDot: true,
        lyric: null,
        jianzi: {
          toneType: "按",
          leftFinger: "大",
          hui: "九",
          fen: "六",
          slide: "绰",
          rightAction: "勾",
          stringNumber: "四",
          structureMark: "少息",
        },
        section: { title: "引子" },
      },
      {
        id: "src-2",
        jianpuNumber: "1",
        jianpuOctave: "··",
        duration: "二分",
        jianpuDot: false,
        lyric: null,
        jianzi: { toneType: "泛", rightAction: "挑", stringNumber: "七" },
        section: {},
      },
    ],
    options: {
      title: "测试曲",
      alias: "别名",
      tuning: "正调 · 1=F",
      annotation: "解题",
      postscript: "后记",
      beatsPerBar: 4,
    },
  };

  const wantOrdinals = [];
  let ordinal = 0;
  for (const note of source.notes) {
    if (note.section != null) ordinal += 1;
    wantOrdinals.push(ordinal);
  }

  const doc = {
    schemaVersion: SCHEMA_VERSION,
    meta: normalizeMeta(source.options),
    lossy: [
      { field: "id", reason: "界面用的稳定身份，读回时按下标重建" },
      { field: "lianmei", reason: "编辑期关系，不进入中间层" },
    ],
    sections: [
      {
        ordinal: 1,
        title: "引子",
        heading: "一、引子",
        startNote: 1,
        endNote: 1,
      },
      { ordinal: 2, heading: "二", startNote: 2, endNote: 2 },
    ],
    bars: [
      { sectionOrdinal: 0, bar: 1, startNote: 0, endNote: 0 },
      { sectionOrdinal: 1, bar: 1, startNote: 1, endNote: 1 },
      { sectionOrdinal: 2, bar: 1, startNote: 2, endNote: 2 },
    ],
    notes: source.notes.map((note, index) => ({
      index,
      bar: 1,
      sectionOrdinal: wantOrdinals[index],
      ...(note.section ? { section: note.section } : {}),
      pitch: {
        number: note.jianpuNumber,
        octave: note.jianpuOctave,
        duration: note.duration,
        dotted: note.jianpuDot,
      },
      fingering: normalizeFingering(note.jianzi),
      ...(note.lyric != null ? { lyric: note.lyric } : {}),
    })),
  };

  const parsed = {
    meta: normalizeMeta(source.options),
    notes: source.notes.map((note, index) => {
      const pitch = normalizePitch(note);
      return {
        id: `structured-${index}`,
        jianpuNumber: pitch.number,
        jianpuOctave: pitch.octave,
        jianpuDot: pitch.dotted,
        duration: pitch.duration,
        jianzi: normalizeFingering(note.jianzi),
        lyric: note.lyric ?? null,
        ...(note.section ? { section: note.section } : {}),
      };
    }),
  };

  return { source, doc, parsed };
}

export function runSelfTest() {
  // 每条：[名称, 变异函数, 必须出现的失败原因片段]。
  // 写原因片段是因为「被别的检查顺带拦住」也是假绿：变异必须被它要测的那条断言拦住。
  const cases = [
    [
      "漏一个音（读回少一音）",
      (t) => {
        t.parsed.notes.pop();
      },
      "读回音数",
    ],
    [
      "指法漂移（读回 hui 改字）",
      (t) => {
        t.parsed.notes[1].jianzi.hui = "八";
      },
      "读回指法漂移",
    ],
    [
      "音频漂移（导出 fingering 改字）",
      (t) => {
        t.doc.notes[0].fingering.rightAction = "勾";
      },
      "导出指法漂移",
    ],
    [
      "音高漂移（读回简谱数字改字）",
      (t) => {
        t.parsed.notes[0].jianpuNumber = "9";
      },
      "读回音高节奏漂移",
    ],
    [
      "时值漂移（读回 duration 改字）",
      (t) => {
        t.parsed.notes[0].duration = "八分";
      },
      "读回音高节奏漂移",
    ],
    [
      "附点漂移（导出 pitch.dotted 改假）",
      (t) => {
        t.doc.notes[1].pitch.dotted = false;
      },
      "导出音高节奏漂移",
    ],
    [
      "meta 漂移（读回标题改字）",
      (t) => {
        t.parsed.meta.title = "别的曲";
      },
      "读回 meta 漂移",
    ],
    [
      "schemaVersion 不受支持",
      (t) => {
        t.doc.schemaVersion = 2;
      },
      "schemaVersion=2",
    ],
    [
      "lossy 少列一项（漏声明 lianmei）",
      (t) => {
        t.doc.lossy = t.doc.lossy.filter((entry) => entry.field !== "lianmei");
      },
      "lossy 清单",
    ],
    [
      "lossy 理由为空白",
      (t) => {
        t.doc.lossy[0].reason = "   ";
      },
      "没有写理由",
    ],
    [
      "声称有损却原样返回 id",
      (t) => {
        t.parsed.notes[0].id = "src-0";
      },
      "声称有损的 id",
    ],
    [
      "声称有损却在读回保留 lianmei",
      (t) => {
        t.parsed.notes[0].lianmei = { kind: "同声", headId: "src-0" };
      },
      "声称有损的 lianmei",
    ],
    [
      "未声明字段漂移（读回凭空多字段）",
      (t) => {
        t.parsed.notes[0].mystery = 1;
      },
      "读回多出未声明字段 mystery",
    ],
    [
      "段首未重置小节号（音符 bar 与段首不符）",
      (t) => {
        t.doc.notes[1].bar = 2;
      },
      "小节表写",
    ],
    [
      "小节表漏一段（覆盖不全）",
      (t) => {
        t.doc.bars.pop();
      },
      "未覆盖",
    ],
    [
      "段头漂移（段号写错）",
      (t) => {
        t.doc.sections[0].heading = "三、引子";
      },
      "段头",
    ],
    [
      "段标题漂移",
      (t) => {
        t.doc.sections[0].title = "别段";
      },
      "标题",
    ],
  ];

  let failures = 0;
  const clean = selftestFixture();
  const cleanFailures = compareRoundtrip(clean.source, clean.doc, clean.parsed);
  if (cleanFailures.length > 0) {
    failures++;
    console.error(
      `FAIL self-test 干净夹具不该报错：${cleanFailures.join("；")}`,
    );
  } else {
    console.log("ok   self-test 干净往返不误报");
  }

  for (const [name, mutate, expected] of cases) {
    const t = selftestFixture();
    mutate(t);
    const found = compareRoundtrip(t.source, t.doc, t.parsed);
    if (found.length === 0) {
      failures++;
      console.error(`FAIL self-test 变异未被识别：${name}`);
    } else if (!found.some((msg) => msg.includes(expected))) {
      failures++;
      console.error(
        `FAIL self-test 变异被别的检查顺带拦住（期望原因含「${expected}」，实际：${found.join("；")}）：${name}`,
      );
    } else {
      console.log(`ok   self-test ${name}`);
    }
  }

  // 未声明字段严格性辅助函数自测：正常拒绝不误报 / 全接受 / 报错不点名 分别被识破。
  const strictBase = selftestFixture().doc;
  const injectedKeys = new Set(UNKNOWN_FIELD_CASES.map((entry) => entry.key));
  const fakeStrictParse = (json) => {
    const walk = (value) => {
      if (value && typeof value === "object") {
        for (const [key, nested] of Object.entries(value)) {
          if (injectedKeys.has(key)) {
            throw new Error(`结构化曲谱解析失败：unknown field \`${key}\``);
          }
          walk(nested);
        }
      }
    };
    walk(JSON.parse(json));
    return "{}";
  };
  const strictClean = checkUnknownFieldRejection(strictBase, UNKNOWN_FIELD_CASES, fakeStrictParse);
  if (strictClean.length > 0) {
    failures++;
    console.error(`FAIL self-test 未声明字段严格性：正常拒绝被误报：${strictClean.join("；")}`);
  } else {
    console.log("ok   self-test 未声明字段严格性：正常拒绝不误报");
  }

  const strictAcceptAll = checkUnknownFieldRejection(strictBase, UNKNOWN_FIELD_CASES, () => "{}");
  if (
    strictAcceptAll.length !== UNKNOWN_FIELD_CASES.length ||
    !strictAcceptAll.every((msg) => msg.includes("仍被接受"))
  ) {
    failures++;
    console.error(
      `FAIL self-test 未声明字段严格性：全接受假闸门未被识破：${strictAcceptAll.join("；")}`,
    );
  } else {
    console.log("ok   self-test 未声明字段严格性：全接受假闸门被识破");
  }

  const strictWrongError = checkUnknownFieldRejection(strictBase, UNKNOWN_FIELD_CASES, () => {
    throw new Error("boom");
  });
  if (
    strictWrongError.length !== UNKNOWN_FIELD_CASES.length ||
    !strictWrongError.every((msg) => msg.includes("报错未点名未声明字段"))
  ) {
    failures++;
    console.error(
      `FAIL self-test 未声明字段严格性：报错不点名未被识破：${strictWrongError.join("；")}`,
    );
  } else {
    console.log("ok   self-test 未声明字段严格性：报错不点名被识破");
  }

  const total = cases.length + 1 + 3;
  if (failures > 0) {
    console.error(`\n✗ self-test 未通过（${failures}/${total} 条失败）`);
    return 1;
  }
  console.log(`\n✓ self-test ${total} 项全过`);
  return 0;
}

async function runReal() {
  if (!existsSync(join(WASM_DIR, "taiyin_core.js"))) {
    console.error("✗ 找不到 apps/web/wasm/taiyin_core.js；先跑 just build-wasm");
    return 2;
  }
  const mod = await import(pathToFileURL(join(WASM_DIR, "taiyin_core.js")).href);
  await mod.default({
    module_or_path: readFileSync(join(WASM_DIR, "taiyin_core_bg.wasm")),
  });

  if (typeof mod.format_score_structured !== "function") {
    console.error("✗ WASM 没有 format_score_structured；先重建并跑 verify-wasm-exports --update");
    return 2;
  }
  if (typeof mod.parse_structured_json !== "function") {
    console.error("✗ WASM 没有 parse_structured_json；先重建并跑 verify-wasm-exports --update");
    return 2;
  }

  const exported = mod.format_score_structured(JSON.stringify(FIXTURE_SOURCE));
  const doc = JSON.parse(exported);
  const parsedRaw = mod.parse_structured_json(exported);
  const parsed = JSON.parse(parsedRaw);
  const failures = compareRoundtrip(FIXTURE_SOURCE, doc, parsed);

  // 夹具本身必须真的含可丢的东西，否则「有损也确实丢了」是空话。
  if (!FIXTURE_SOURCE.notes.some((note) => "lianmei" in note)) {
    failures.push("夹具没有联袂音，测不到 lianmei 的实际丢失");
  }
  if (!FIXTURE_SOURCE.notes.some((note) => note.id && !note.id.startsWith("structured-"))) {
    failures.push("夹具没有可对照的源 id，测不到 id 的重建");
  }

  const unknownFieldFailures = checkUnknownFieldRejection(
    doc,
    UNKNOWN_FIELD_CASES,
    (json) => mod.parse_structured_json(json),
  );
  for (const msg of unknownFieldFailures) {
    failures.push(`未声明字段严格性：${msg}`);
  }

  if (failures.length) {
    for (const msg of failures) console.error(`FAIL ${msg}`);
    console.error("\n✗ 结构化中间层往返不一致");
    return 1;
  }

  console.log(
    `ok   结构化往返一致：${doc.notes.length} 音 / ${doc.sections.length} 段 / ${doc.bars.length} 小节 / ${doc.lossy.length} 项有损显式声明`,
  );
  console.log(
    `ok   未声明字段逐层拒绝：${UNKNOWN_FIELD_CASES.length} 层探针全部报错并点名字段`,
  );
  return 0;
}

const isMain =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const code = process.argv.includes("--self-test")
    ? runSelfTest()
    : await runReal();
  process.exit(code);
}
