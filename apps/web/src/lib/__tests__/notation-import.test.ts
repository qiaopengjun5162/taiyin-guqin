import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `importMusicXml` 与 `unitsToDuration` 的**直接**单测。
 *
 * 为什么单开一个文件：`musicxml-mode.test.tsx` 替身的是 `importMusicXml` 本身
 * （它测的是组件在给定导入结果下的表现），所以这些降级分支一条都没被执行过——
 * 覆盖率表上 `notation.ts` 的 389-427 行一直是黑的。
 * 薄壳替身钉住外观，钉不住「核心胡说时壳怎么退」（L-043）。
 */

const engine = vi.hoisted((): { reply: () => string; throws: boolean } => ({
  reply: () => "{}",
  throws: false,
}));

vi.mock("@/lib/taiyin-wasm", () => ({
  getWasmSync: () => ({
    notation_import_musicxml: () => {
      if (engine.throws) throw new Error("引擎还没起来");
      return engine.reply();
    },
  }),
  arrangeJianpuSequenceSync: () => {
    throw new Error("本文件不测编排");
  },
}));

import { importMusicXml, unitsToDuration } from "@/lib/notation";

const GOOD = {
  ok: true,
  fifths: -1,
  timeSignature: { beats: 4, beatType: 4 },
  divisions: 480,
  events: [{ pitchMidi: 60, durationUnits: 4, lyrics: [] }],
  pitches: [60],
  pitchesToSource: [0],
  warnings: [],
};

beforeEach(() => {
  engine.reply = () => JSON.stringify(GOOD);
  engine.throws = false;
});

describe("importMusicXml 的降级方向", () => {
  it("引擎抛异常 → null（不是空谱）", () => {
    engine.throws = true;
    expect(importMusicXml("<x/>")).toBeNull();
  });

  it("返回非 JSON → null", () => {
    engine.reply = () => "not json";
    expect(importMusicXml("<x/>")).toBeNull();
  });

  it("缺 ok 字段 → null：形状不对就整份不信", () => {
    engine.reply = () => JSON.stringify({ pitches: [60] });
    expect(importMusicXml("<x/>")).toBeNull();
  });

  it("语义拒绝（ok:false）→ 结构化返回，fatal 与 error 原样带出", () => {
    engine.reply = () =>
      JSON.stringify({
        ok: false,
        fatal: { code: "E_TIE", reason: "tie", message: "不支持连音线", location: "measure 1" },
      });
    const out = importMusicXml("<x/>");
    expect(out?.ok).toBe(false);
    expect(out?.fatal?.reason).toBe("tie");
    // 拒绝时也必须给「等长且为空」的骨架：调用点不该自己补默认值。
    expect(out?.events).toEqual([]);
    expect(out?.pitches).toEqual([]);
    expect(out?.pitchesToSource).toEqual([]);
  });

  it("数组字段缺一个 → null：宁可整份不显示，也不显示挪了位的谱", () => {
    engine.reply = () => JSON.stringify({ ...GOOD, pitchesToSource: undefined });
    expect(importMusicXml("<x/>")).toBeNull();
  });

  it("正常路径逐字段透传，fifths 非数值也判 null", () => {
    const out = importMusicXml("<x/>");
    expect(out?.ok).toBe(true);
    expect(out?.fifths).toBe(-1);
    expect(out?.pitches).toEqual([60]);
    engine.reply = () => JSON.stringify({ ...GOOD, fifths: "-1" });
    expect(importMusicXml("<x/>")).toBeNull();
  });
});

describe("unitsToDuration 的边界档", () => {
  it.each([
    [2, "十六分", false],
    [3, "十六分", true],
    [4, "八分", false],
    [6, "八分", true],
    [8, "四分", false],
    [12, "四分", true],
    [16, "二分", false],
    [24, "二分", true],
    [32, "全", false],
  ])("%d 单位 → %s%s", (units, duration, dotted) => {
    expect(unitsToDuration(units)).toEqual({ duration, dotted: Boolean(dotted) });
  });

  it("表外的时值返回 null，不静默落回四分", () => {
    for (const units of [0, 1, 5, 7, 10, 48]) {
      expect(unitsToDuration(units), `units=${units}`).toBeNull();
    }
  });
});
