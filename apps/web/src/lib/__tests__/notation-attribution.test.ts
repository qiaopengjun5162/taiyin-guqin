import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 三环统一归因表：下标换算与降级判定。
 *
 * 这个文件钉的是全项目最容易错的一位——**三套下标**。
 * `placement.issues[].index` 数原曲的音，`arrangement.unplaced[].index` 数
 * 编排看到的可弹音（既剔掉休止也剔掉归位留白），界面定位要的是谱面事件下标
 * （含休止）。少一跳，「第 8 个音」实际指第 10 个音，用户照着改完还是错的，
 * 而且错得很有把握。
 *
 * 引擎是假的：这里要的不是真音高，而是一个「会照剧本胡说」的核心，
 * 用来测契约被破坏时薄壳是否整份不显示（见 `notation-degrade.test.ts` 同样的分工）。
 */

const engine = vi.hoisted((): { place: () => string; arrange: () => unknown } => ({
  place: () => "{}",
  arrange: () => ({}),
}));

vi.mock("@/lib/taiyin-wasm", () => ({
  getWasmSync: () => ({ notation_place_pitches: () => engine.place() }),
  arrangeJianpuSequenceSync: () => engine.arrange(),
}));

import {
  adapterAttribution,
  arrangeTranscript,
  buildAttributionEntries,
  deriveAttribution,
  type MusicXmlImport,
  type Placement,
} from "@/lib/notation";

/**
 * 一份含休止的导入结果：事件 5 个、音 4 个，音 1 落在事件 2。
 * 休止必须真在事件序列里，否则三套下标会退化成一套，测不出漏跳。
 */
function imported(over: Partial<MusicXmlImport> = {}): MusicXmlImport {
  return {
    ok: true,
    fifths: -1,
    timeSignature: "4/4",
    divisions: 8,
    events: [
      { kind: "Note", midi: 57, durationUnits: 8, sourceIndex: 0, measure: 1, measureIndex: 0, alter: 0 },
      { kind: "Rest", midi: null, durationUnits: 8, sourceIndex: 1, measure: 1, measureIndex: 1, alter: 0 },
      { kind: "Note", midi: 51, durationUnits: 16, sourceIndex: 2, measure: 1, measureIndex: 2, alter: -1 },
      { kind: "Note", midi: 48, durationUnits: 8, sourceIndex: 3, measure: 1, measureIndex: 3, alter: 0 },
      { kind: "Note", midi: 39, durationUnits: 4, sourceIndex: 4, measure: 2, measureIndex: 0, alter: 0 },
    ],
    pitches: [57, 51, 48, 39],
    pitchesToSource: [0, 2, 3, 4],
    warnings: [],
    fatal: null,
    ...over,
  };
}

/** 归位：音 1（那个 E♭）留白，其余三个进网格。 */
function placement(over: Partial<Placement> = {}): Placement {
  return {
    offset: 0,
    keyOffset: 0,
    octaveOffset: 0,
    notes: [{ number: 6, octave: 0 }, null, { number: 1, octave: 0 }, { number: 3, octave: -1 }],
    issues: [{ index: 1, midi: 51, reason: "chromatic" }],
    ...over,
  };
}

describe("deriveAttribution：原因决定环节，不给调用方各传一遍", () => {
  it.each([
    ["unsupported_structure", "adapter", "adapter"],
    ["parse_error", "adapter", "adapter"],
    ["chromatic", "place", "place"],
    ["out_of_octaves", "place", "place"],
    ["no_candidate", "arrange", "arrange"],
    ["target_octave_unreachable", "arrange", "arrange"],
  ] as const)("%s → %s 环，退给 %s 环", (reason, stage, owner) => {
    const derived = deriveAttribution(reason);
    expect(derived.stage).toBe(stage);
    expect(derived.suggestedOwner).toBe(owner);
    // 每条都要有面向用户的一句话——留白没有解释，等于没做归因。
    expect(derived.userMessage.length).toBeGreaterThan(0);
    // 第四列（抄自「古谱今译」错因表）：说清退给谁之后还要说此刻做什么。
    // 只把 userMessage 复制一遍不算——那不是动作，是同一句抱怨。
    expect(derived.nextAction.length).toBeGreaterThan(0);
    expect(derived.nextAction).not.toBe(derived.userMessage);
    // 动作只能写这个页签真做得到事：MusicXML 页签的定弦是写死的正调
    // （`<MusicXmlMode>` 没接 tuning 选择器），让用户「换定弦」是空头支票。
    expect(derived.nextAction).not.toContain("定弦");
  });
});

describe("adapterAttribution：整份拒绝只 1 条，且分清「读不动」与「不支持」", () => {
  it("成功时给空表，不编造失败", () => {
    expect(adapterAttribution(imported())).toEqual([]);
  });

  it("XML 读不动 → parse_error，用核心的原话", () => {
    const [entry] = adapterAttribution(
      imported({
        ok: false,
        error: { code: "E_MUSICXML_PARSE", message: "MusicXML 解析失败：根元素不是 <score-partwise>" },
      }),
    );
    expect(entry.reason).toBe("parse_error");
    expect(entry.stage).toBe("adapter");
    expect(entry.userMessage).toContain("根元素不是");
    expect(entry.nextAction).toContain("重新导出 MusicXML");
  });

  it("读得动但结构不支持 → unsupported_structure，位置拼在句尾", () => {
    const [entry] = adapterAttribution(
      imported({
        ok: false,
        fatal: {
          code: "E_MUSICXML_UNSUPPORTED",
          reason: "tie",
          message: "连音线（<tie>/<tied>）首期整份拒绝，不合并时值",
          location: "measure 3",
        },
      }),
    );
    expect(entry.reason).toBe("unsupported_structure");
    expect(entry.suggestedOwner).toBe("adapter");
    expect(entry.userMessage).toContain("连音线");
    expect(entry.userMessage).toContain("measure 3");
    // 整份拒绝没有「第 N 个音」可指：两套下标都是 -1，界面上写「整份谱」。
    expect(entry.sourceIndex).toBe(-1);
    expect(entry.eventIndex).toBe(-1);
    expect(entry.originalMidi).toBeNull();
  });

  it("核心什么细节都没给时退回枚举默认文案，不给空字符串", () => {
    const [entry] = adapterAttribution(imported({ ok: false }));
    expect(entry.userMessage).toBe("谱子里有本版还不支持的结构，整份没有解析");
  });
});

describe("buildAttributionEntries：三环折进一张表", () => {
  const base = {
    imported: imported(),
    placement: placement(),
    // 可弹音是 pitch 0 / 2 / 3，编排环的下标数在这三个上
    playableToPitch: [0, 2, 3],
  };

  it("归位环：sourceIndex 用原曲音下标，eventIndex 过 pitchesToSource 跳到谱面", () => {
    const [entry] = buildAttributionEntries({ ...base, unplaced: [] });
    expect(entry.stage).toBe("place");
    expect(entry.sourceIndex).toBe(1);
    // 音 1 在事件 2（事件 1 是休止）——少跳这一格就会定位到休止上。
    expect(entry.eventIndex).toBe(2);
    expect(entry.originalMidi).toBe(51);
    // 表里写的动作要真传到条目上：漏了这个字段，面板那一行会显示「下一步：undefined」。
    expect(entry.nextAction).toContain("挪进调内");
  });

  it("编排环：playable → pitch → event 三跳，一步都不能省", () => {
    const [entry] = buildAttributionEntries({
      ...base,
      placement: placement({ issues: [] }),
      unplaced: [{ index: 2, number: 3, octave: -1, reason: "target_octave_unreachable" }],
    });
    expect(entry.stage).toBe("arrange");
    // playable 2 → pitch 3 → event 4
    expect(entry.sourceIndex).toBe(3);
    expect(entry.eventIndex).toBe(4);
    expect(entry.originalMidi).toBe(39);
    expect(entry.nextAction).toContain("手工补一个减字");
  });

  it("两环混合时按原曲下标升序，而不是按环分组", () => {
    const entries = buildAttributionEntries({
      ...base,
      unplaced: [{ index: 2, number: 3, octave: -1, reason: "no_candidate" }],
    });
    expect(entries.map((e) => [e.sourceIndex, e.stage])).toEqual([
      [1, "place"],
      [3, "arrange"],
    ]);
  });

  it("核心报了越界下标时不猜它指哪个音——交给上层条数校验整份不显示", () => {
    const entries = buildAttributionEntries({
      ...base,
      placement: placement({ issues: [] }),
      unplaced: [{ index: 7, number: 3, octave: 0, reason: "no_candidate" }],
    });
    expect(entries).toEqual([]);
  });
});

describe("arrangeTranscript：契约破了就整份不给", () => {
  const arrangement = (selections: (number | null)[], unplaced: unknown[] = []) => ({
    candidates_per_note: selections.map(() => []),
    selections,
    unplaced,
    total_cost: 0,
    stats: { string_changes: 0, finger_shifts: 0, technique_switches: 0, rushed_moves: 0, longest_open_run: 0 },
    greedy_stats: { string_changes: 0, finger_shifts: 0, technique_switches: 0, rushed_moves: 0, longest_open_run: 0 },
    identical_to_greedy: true,
    phrases: [],
  });

  beforeEach(() => {
    engine.place = () => JSON.stringify(placement());
  });

  it("编排留白数 ≠ 编排环归因数时返回 null：留白没有解释比整份不显示更坏", () => {
    engine.arrange = () => arrangement([0, 0, null]); // 有 1 处留白，却没报 unplaced
    expect(arrangeTranscript(imported(), "zheng")).toBeNull();
  });

  it("selections 条数与可弹音数对不上时返回 null", () => {
    engine.arrange = () => arrangement([0, 0]);
    expect(arrangeTranscript(imported(), "zheng")).toBeNull();
  });

  it("契约完好时带回 playableToPitch 与逐条归因", () => {
    // 可弹音 3 个：第 2 个排不出落点（selections[1] 是 null，unplaced 报了同一条）。
    engine.arrange = () =>
      arrangement([0, null, 1], [
        { index: 1, number: 1, octave: 0, reason: "target_octave_unreachable" },
      ]);
    const result = arrangeTranscript(imported(), "zheng");
    expect(result).not.toBeNull();
    expect(result!.playableToPitch).toEqual([0, 2, 3]);
    expect(result!.attribution.map((e) => [e.stage, e.sourceIndex, e.eventIndex])).toEqual([
      ["place", 1, 2],
      ["arrange", 2, 3],
    ]);
    // 空占位保住对齐：4 个音 4 格，第 2 格是 null。
    expect(result!.notes.map((n) => (n ? "x" : "_"))).toEqual(["x", "_", "x", "x"]);
  });

  it("事件时值落不进传统时值表时整份返回 null，不拿四分顶替", () => {
    engine.arrange = () => arrangement([0, 0, 0]);
    const bad = imported();
    bad.events[0] = { ...bad.events[0], durationUnits: 1 };
    expect(arrangeTranscript(bad, "zheng")).toBeNull();
  });

  it("引擎抛错 / 整份谱一个音都排不出时返回 null，不给空谱", () => {
    engine.arrange = () => {
      throw new Error("wasm 未就绪");
    };
    expect(arrangeTranscript(imported(), "zheng")).toBeNull();

    engine.arrange = () => arrangement([0, 0, 0]);
    // 归位全留白 → 可弹音为空：也是整份不给，而不是给一张全空的谱
    engine.place = () =>
      JSON.stringify(placement({ notes: [null, null, null, null], issues: [] }));
    expect(arrangeTranscript(imported(), "zheng")).toBeNull();
  });
});
