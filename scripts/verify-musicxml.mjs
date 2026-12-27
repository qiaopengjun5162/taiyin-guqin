#!/usr/bin/env node
/**
 * MusicXML 端到端闸门：31 份夹具走真实 WASM 的 import → place → arrange。
 *
 * 三环归因各有一条自己的用例：`g5_tie_reject`（适配器环整份拒绝）、
 * `g4_three_rings`（归位 + 编排同框，含休止撑开两套下标）、`real_*`（真实曲的读数）。
 *
 * 与 `cargo test --test musicxml_golden` 的分工：
 *   - Rust 测试锁「解析 / 对齐 / 归位」的纯函数行为；
 *   - 本脚本锁「导出到 WASM 后，前端真正会拿到什么」——导出手滑、JSON 形状漂移、
 *     arrange 入参与归位结果对不上，都会在这里红。
 *
 * `real_*` 是真实琴曲，来源与「哪些是查证事实、哪些是示意编排」写在同名 `.SOURCE.md`。
 * 期望值不手算：全部由 `apps/web/wasm` 里那份真实 WASM 跑出来后登记，
 * 跑不出来就红——这是金标准，不是愿望清单。
 *
 * 无自测开关：断言本身就是 fail-closed（金标准缺一首、issues 数变了、arrange 空，都直接红）。
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const WASM_DIR = join(ROOT, "apps/web/wasm");
const FIXTURES = join(ROOT, "crates/taiyin-core/tests/fixtures/musicxml");

const CASES = [
  // g* 是构造的最小样本，只锁形状与「报没报」，具体条数由 Rust 测试钉。
  { name: "g1_f_major", file: "g1_f_major.musicxml", expectIssues: 0 },
  { name: "g2_rest_dotted", file: "g2_rest_dotted.musicxml", expectIssues: 0, expectPitchesToSource: [0, 2, 3] },
  { name: "g3_chromatic", file: "g3_chromatic.musicxml", expectIssues: ">0" },
  {
    // 三环同框：一个半音（归位环留白）+ 一个 F1（编排环留白）+ 一个休止（撑开两套下标）。
    // 期望值来自 `cargo test --test attribution`，两边必须同步改。
    name: "g4_three_rings",
    file: "g4_three_rings.musicxml",
    expectFifths: -1,
    expectEvents: 7,
    expectPitches: 6,
    expectPitchesToSource: [0, 1, 3, 4, 5, 6],
    expectIssues: 1,
    expectIssueIndexes: [1],
    expectIssueReasons: ["chromatic"],
    expectDegrees: "5+1 _ 6+1 1+2 5+2 1-1",
    expectUnplaced: 1,
    expectUnplacedReasons: ["target_octave_unreachable"],
    // 三跳：可弹位次 → pitches 下标 → 谱面事件下标。休止在中间，少一跳就指错音。
    expectUnplacedHops: [[4, 5, 6]],
  },
  {
    // 适配器环：整份拒绝，不进 place/arrange。
    name: "g5_tie_reject",
    file: "g5_tie_reject.musicxml",
    expectFatal: "tie",
  },
  {
    // 适配器环：缺 <duration>，不按四分补、也不机械均分。
    name: "g6_missing_duration",
    file: "g6_missing_duration.musicxml",
    expectFatal: "missing_duration",
    expectFatalMessageIncludes: ["<duration>", "不按四分"],
  },
  {
    // 适配器环：1/8 拍（32 分）落不进传统时值表，不吸附、不静默落回四分。
    name: "g7_unsupported_duration",
    file: "g7_unsupported_duration.musicxml",
    expectFatal: "unsupported_duration",
    expectFatalMessageIncludes: ["1 个 1/8 拍", "无法用单一传统时值"],
  },
  {
    // 适配器环：微分音 <alter>0.5</alter>，不按自然音（0）静默还原。
    name: "g8_fractional_alter",
    file: "g8_fractional_alter.musicxml",
    expectFatal: "unsupported_alter",
    expectFatalMessageIncludes: ["0.5", "不按自然音"],
  },
  {
    // 适配器环：坏调号 <fifths>abc</fifths>，不按 C 大调（0）猜调。
    name: "g9_invalid_key",
    file: "g9_invalid_key.musicxml",
    expectFatal: "invalid_key_signature",
    expectFatalMessageIncludes: ["abc", "不按 C 大调"],
  },
  {
    // 适配器环：坏时值 <duration>abc</duration>，显式判 invalid 而非误报缺失。
    name: "g10_invalid_duration",
    file: "g10_invalid_duration.musicxml",
    expectFatal: "invalid_duration",
    expectFatalMessageIncludes: ["abc", "不按缺失处理", "不按四分默认补"],
  },
  {
    // 适配器环：坏八度 <octave>abc</octave>，不按 4 猜。
    name: "g11_invalid_octave",
    file: "g11_invalid_octave.musicxml",
    expectFatal: "invalid_octave",
    expectFatalMessageIncludes: ["abc", "不按 4 猜"],
  },
  {
    // 适配器环：C20 折算 MIDI 252 越界，不截断到边界音。
    name: "g12_pitch_out_of_range",
    file: "g12_pitch_out_of_range.musicxml",
    expectFatal: "pitch_out_of_range",
    expectFatalMessageIncludes: ["MIDI 252", "0–127", "不截断"],
  },
  {
    // 适配器环：多字符 <step>CD</step> 不截成首字母 C。
    name: "g13_invalid_step",
    file: "g13_invalid_step.musicxml",
    expectFatal: "invalid_step",
    expectFatalMessageIncludes: ["CD", "不按首字母猜"],
  },
  {
    // 适配器环：复合拍 <beats>3+2</beats> 不按 4/4 猜、不取最后一个拍号。
    name: "g14_invalid_time_signature",
    file: "g14_invalid_time_signature.musicxml",
    expectFatal: "invalid_time_signature",
    expectFatalMessageIncludes: ["3+2", "不按 4/4"],
  },
  {
    // 适配器环：第二小节 <time> 缺 <beats>，不得继承上一小节的 beats=3。
    name: "g15_missing_time_beats",
    file: "g15_missing_time_beats.musicxml",
    expectFatal: "missing_time_signature",
    expectFatalMessageIncludes: ["<beats>", "不按 4/4"],
  },
  {
    // 适配器环：3/4 → 4/4 中途换拍，不按最后一个拍号静默覆盖。
    name: "g16_time_change",
    file: "g16_time_change.musicxml",
    expectFatal: "time_change",
    expectFatalMessageIncludes: ["拍号中途变化"],
  },
  {
    // 适配器环：声明 <staves>2</staves> 即多谱表，即使音符只写了 staff 1。
    name: "g17_multiple_staves",
    file: "g17_multiple_staves.musicxml",
    expectFatal: "multiple_staves",
    expectFatalMessageIncludes: ["<staves>2</staves>", "单谱表"],
  },
  {
    // 适配器环：元素写法 <coda/> 导航记号不被静默忽略。
    name: "g18_jump_mark",
    file: "g18_jump_mark.musicxml",
    expectFatal: "repeat_or_jump",
    expectFatalMessageIncludes: ["<coda>"],
  },
  {
    // 适配器环：<octave-shift> 八度移位不被静默忽略成未移位音高。
    name: "g19_octave_shift",
    file: "g19_octave_shift.musicxml",
    expectFatal: "octave_shift",
    expectFatalMessageIncludes: ["<octave-shift>", "不按未移位音高"],
  },
  {
    // 适配器环：<cue/> 提示音符不被当作正常发声音符读入。
    name: "g20_cue_note",
    file: "g20_cue_note.musicxml",
    expectFatal: "cue_note",
    expectFatalMessageIncludes: ["<cue>"],
  },
  {
    // 适配器环：<multiple-rest> 多小节休止不被压成一小节。
    name: "g21_multiple_rest",
    file: "g21_multiple_rest.musicxml",
    expectFatal: "multiple_rest",
    expectFatalMessageIncludes: ["<multiple-rest>", "不把多小节休止压成一小节"],
  },
  {
    // 适配器环：<measure-repeat> 小节重复不被按单小节读入。
    name: "g22_measure_repeat",
    file: "g22_measure_repeat.musicxml",
    expectFatal: "measure_repeat",
    expectFatalMessageIncludes: ["<measure-repeat>", "不按单小节读入"],
  },
  {
    // 适配器环：<beat-repeat> 拍重复不被按单拍读入。
    name: "g23_beat_repeat",
    file: "g23_beat_repeat.musicxml",
    expectFatal: "beat_repeat",
    expectFatalMessageIncludes: ["<beat-repeat>", "不按单拍读入"],
  },
  {
    // 适配器环：<slash> 斜线节奏记谱没有具体音高，不猜测读入。
    name: "g24_slash_notation",
    file: "g24_slash_notation.musicxml",
    expectFatal: "slash_notation",
    expectFatalMessageIncludes: ["<slash>", "没有具体音高"],
  },
  {
    // 适配器环：<clef-octave-change>-1</clef-octave-change> 移调谱号表示记谱高八度，
    // 不按未移位音高静默读入。
    name: "g25_clef_octave_change",
    file: "g25_clef_octave_change.musicxml",
    expectFatal: "clef_octave_change",
    expectFatalMessageIncludes: [
      "<clef-octave-change>-1</clef-octave-change>",
      "不按未移位音高",
    ],
  },
  // ── 真实琴曲 ──
  {
    name: "real_xianweng_f",
    file: "real_xianweng_f.musicxml",
    expectFifths: -1,
    expectEvents: 8,
    expectPitches: 8,
    expectIssues: 0,
    expectDegrees: "5+0 3+0 1+0 2+0 3+0 5+0 5+0 5+0",
    expectUnplaced: 0,
  },
  {
    // 非 F 调号：移调量 +5，简谱读数必须与 1=F 版逐音相同。
    name: "real_xianweng_c",
    file: "real_xianweng_c.musicxml",
    expectFifths: 0,
    expectKeyOffset: 5,
    expectEvents: 8,
    expectPitches: 8,
    expectIssues: 0,
    expectDegrees: "5+0 3+0 1+0 2+0 3+0 5+0 5+0 5+0",
    expectUnplaced: 0,
  },
  {
    name: "real_huafeihua",
    file: "real_huafeihua.musicxml",
    expectFifths: -1,
    expectEvents: 23,
    expectPitches: 22,
    expectIssues: 0,
    expectUnplaced: 0,
  },
  {
    // 蕤宾调紧五弦的 ♯3 落进清角：可归位、可编排，不许当成半音越界抹掉。
    name: "real_yangguan",
    file: "real_yangguan.musicxml",
    expectFifths: -1,
    expectEvents: 10,
    expectPitches: 10,
    expectIssues: 0,
    expectDegrees: "5+0 6+0 1+1 2+1 4+0 5+0 6+0 1+1 4+1 5+1",
    expectUnplaced: 0,
  },
  {
    // 清商调紧二五七弦的两个 E♭ 落不进七声：必须留白 + 报 chromatic。
    name: "real_daoyi",
    file: "real_daoyi.musicxml",
    expectFifths: -1,
    expectEvents: 13,
    expectPitches: 13,
    expectIssues: 2,
    expectIssueReasons: ["chromatic", "chromatic"],
    expectIssueIndexes: [0, 4],
    expectUnplaced: 0,
  },
  {
    // 慢商调一弦 C2 = PLACEMENT_WINDOW 下界，边界音必须可用。
    name: "real_guangling",
    file: "real_guangling.musicxml",
    expectFifths: -1,
    expectEvents: 8,
    expectPitches: 8,
    expectIssues: 0,
    expectDegrees: "5-1 5-1 1+0 2+0 3+0 5+0 1+0 5-1",
    expectUnplaced: 0,
  },
];

if (!existsSync(join(WASM_DIR, "taiyin_core.js"))) {
  console.error("✗ 找不到 apps/web/wasm/taiyin_core.js；先跑 just build-wasm");
  process.exit(2);
}

const mod = await import(pathToFileURL(join(WASM_DIR, "taiyin_core.js")).href);
await mod.default({ module_or_path: readFileSync(join(WASM_DIR, "taiyin_core_bg.wasm")) });

function call(name, payload) {
  const raw = mod[name](JSON.stringify(payload));
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`${name} 返回非 JSON：${raw.slice(0, 120)}`);
  }
}

let failures = 0;
for (const testCase of CASES) {
  const fail = (msg) => {
    console.error(`✗ ${testCase.name}: ${msg}`);
    failures++;
  };
  const source = readFileSync(join(FIXTURES, testCase.file), "utf8");
  const imported = call("notation_import_musicxml", { source });
  if (testCase.expectFatal !== undefined) {
    // 适配器环的用例走不到 place/arrange：它要锁的就是「整份不产出」。
    const fatal = imported.fatal ?? {};
    if (imported.ok) {
      fail(`期望被拒（reason=${testCase.expectFatal}），实际读进来了`);
    } else if (fatal.reason !== testCase.expectFatal) {
      fail(`fatal.reason=${fatal.reason}，期望 ${testCase.expectFatal}`);
    } else if (!fatal.message || !fatal.location) {
      fail(`拒绝要给人话与位置，实际 ${JSON.stringify(fatal)}`);
    } else if (
      testCase.expectFatalMessageIncludes?.some((part) => !fatal.message.includes(part))
    ) {
      fail(
        `fatal.message 缺少「${testCase.expectFatalMessageIncludes.join(" / ")}」：${fatal.message}`,
      );
    } else if ((imported.pitches?.length ?? 0) > 0) {
      fail("说整份拒绝，pitches 却有内容——半份谱不是谱");
    } else {
      console.log(`ok ${testCase.name}: 适配器环拒绝 reason=${fatal.reason} @ ${fatal.location}`);
    }
    continue;
  }
  if (!imported.ok) {
    fail(`import 被拒 ${JSON.stringify(imported.fatal ?? imported.error)}`);
    continue;
  }
  if (testCase.expectFifths !== undefined && imported.fifths !== testCase.expectFifths) {
    fail(`fifths=${imported.fifths}，期望 ${testCase.expectFifths}`);
    continue;
  }
  if (testCase.expectEvents !== undefined && imported.events.length !== testCase.expectEvents) {
    fail(`events=${imported.events.length}，期望 ${testCase.expectEvents}`);
    continue;
  }
  if (testCase.expectPitches !== undefined && imported.pitches.length !== testCase.expectPitches) {
    fail(`pitches=${imported.pitches.length}，期望 ${testCase.expectPitches}`);
    continue;
  }
  if (testCase.expectPitchesToSource) {
    const got = JSON.stringify(imported.pitchesToSource);
    const want = JSON.stringify(testCase.expectPitchesToSource);
    if (got !== want) {
      fail(`pitchesToSource=${got}，期望 ${want}`);
      continue;
    }
  }

  const placed = call("notation_place_pitches", {
    pitches: imported.pitches,
    fifths: imported.fifths,
  });
  if (placed.notes.length !== imported.pitches.length) {
    fail("归位结果与 pitches 不等长");
    continue;
  }
  if (testCase.expectKeyOffset !== undefined && placed.keyOffset !== testCase.expectKeyOffset) {
    fail(`keyOffset=${placed.keyOffset}，期望 ${testCase.expectKeyOffset}`);
    continue;
  }
  const wantIssues = testCase.expectIssues === ">0" ? null : testCase.expectIssues;
  if (wantIssues != null && placed.issues.length !== wantIssues) {
    fail(`期望 ${wantIssues} 条 issues，实际 ${placed.issues.length}`);
    continue;
  }
  if (testCase.expectIssues === ">0" && placed.issues.length === 0) {
    fail("半音未报出（issues=0）");
    continue;
  }
  if (testCase.expectIssueIndexes) {
    const got = JSON.stringify(placed.issues.map((i) => i.index));
    if (got !== JSON.stringify(testCase.expectIssueIndexes)) {
      fail(`issues.index=${got}，期望 ${JSON.stringify(testCase.expectIssueIndexes)}`);
      continue;
    }
  }
  if (testCase.expectIssueReasons) {
    const got = JSON.stringify(placed.issues.map((i) => i.reason));
    if (got !== JSON.stringify(testCase.expectIssueReasons)) {
      fail(`issues.reason=${got}，期望 ${JSON.stringify(testCase.expectIssueReasons)}`);
      continue;
    }
  }
  if (testCase.expectDegrees) {
    const got = placed.notes
      .map((n) => (n ? `${n.number}${n.octave >= 0 ? "+" : ""}${n.octave}` : "_"))
      .join(" ");
    if (got !== testCase.expectDegrees) {
      fail(`degrees=${got}，期望 ${testCase.expectDegrees}`);
      continue;
    }
  }
  // 报几条就得空几格：留白与 issues 必须一一对应，否则界面会「留白无解释」。
  const blankCells = placed.notes.filter((n) => n === null).length;
  if (blankCells !== placed.issues.length) {
    fail(`notes 里 ${blankCells} 个 null，issues 却有 ${placed.issues.length} 条`);
    continue;
  }

  // 编排环只看得到这批音，所以 `unplaced[].index` 数的是这里的位次。
  // 把 pitches 下标一起留下，否则闸门无法复核「三跳」这条前端唯一的定位路径。
  const playableRows = placed.notes
    .map((note, pitchIndex) => {
      if (!note) return null;
      const event = imported.events[imported.pitchesToSource[pitchIndex]];
      return {
        wire: {
          number: note.number,
          octave: note.octave,
          duration_units: event?.durationUnits,
        },
        pitchIndex,
      };
    })
    .filter(Boolean);
  const playable = playableRows.map((row) => row.wire);

  const arranged = call("arrange_jianpu_sequence_to_jianzi", {
    notes: playable,
    tuning: "zheng",
  });
  if (arranged.error) {
    fail(`arrange 失败 ${arranged.error}`);
    continue;
  }
  if (
    !Array.isArray(arranged.selections) ||
    arranged.selections.length !== playable.length ||
    !Array.isArray(arranged.candidates_per_note) ||
    arranged.candidates_per_note.length !== playable.length
  ) {
    fail("arrange 与可弹音不等长");
    continue;
  }
  if (!Array.isArray(arranged.unplaced)) {
    fail("arrange 输出缺 unplaced 字段（前端归因表拿不到编排环留白）");
    continue;
  }
  const blanks = arranged.selections.filter((s) => s === null).length;
  if (arranged.unplaced.length !== blanks) {
    fail(`编排留白 ${blanks} 处，unplaced 报了 ${arranged.unplaced.length} 条`);
    continue;
  }
  for (const issue of arranged.unplaced) {
    if (!["no_candidate", "target_octave_unreachable"].includes(issue.reason)) {
      fail(`unplaced.reason=${issue.reason} 不在有限枚举内`);
    }
    if (arranged.selections[issue.index] !== null) {
      fail(`unplaced.index=${issue.index} 指向一个排得出落点的音`);
    }
  }
  if (testCase.expectUnplacedReasons) {
    const got = JSON.stringify(arranged.unplaced.map((i) => i.reason));
    const want = JSON.stringify(testCase.expectUnplacedReasons);
    if (got !== want) {
      fail(`unplaced.reason=${got}，期望 ${want}`);
      continue;
    }
  }
  if (testCase.expectUnplacedHops) {
    // 编排环的下标要经 playable → pitches → events 两跳才指得回谱面。
    // 这三段数据分属三个返回体，任何一环前端接错，界面上就是「跳到别的音」。
    const got = JSON.stringify(
      arranged.unplaced.map((issue) => {
        const pitchIndex = playableRows[issue.index].pitchIndex;
        return [issue.index, pitchIndex, imported.pitchesToSource[pitchIndex]];
      }),
    );
    const want = JSON.stringify(testCase.expectUnplacedHops);
    if (got !== want) {
      fail(`留白三跳映射=${got}，期望 ${want}`);
      continue;
    }
  }
  if (testCase.expectUnplaced != null && arranged.unplaced.length !== testCase.expectUnplaced) {
    fail(`期望 ${testCase.expectUnplaced} 处编排留白，实际 ${arranged.unplaced.length}`);
    continue;
  }

  console.log(
    `ok ${testCase.name}: events=${imported.events.length} pitches=${imported.pitches.length} ` +
      `issues=${placed.issues.length} playable=${playable.length} unplaced=${arranged.unplaced.length}`,
  );
}

if (failures > 0) {
  console.error(`\n✗ MusicXML 端到端闸门：${failures} 项失败`);
  process.exit(1);
}
console.log(`\n✓ MusicXML 端到端闸门通过（${CASES.length} 份夹具 import→place→arrange，含三环归因）`);