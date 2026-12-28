/**
 * 旋律法 / 徽分薄壳接线测试 —— 跑真实 WASM 产物，不 mock。
 *
 * 判据本身在 Rust 单测里守（melody.rs / huifen.rs）；这里守的是
 * 「前端真实载荷形状能不能被核心正确读懂」：弦序是汉字、徽分是
 * 「八徽三分」拆成的数字、定弦是 pitch 层 id。载荷形状错位时
 * 核心不会报错，只会回一份全 0 的报告——那正是这类测试存在的理由。
 */
import { describe, it, expect, beforeAll } from "vitest";
import { loadRealWasm } from "./load-wasm";
import {
  analyzeHuifen,
  analyzeHuifenSync,
  analyzeMelody,
  analyzeMelodySync,
  type MelodyNoteInput,
} from "@/lib/client";

beforeAll(loadRealWasm);

function pressedNote(
  stringNumber: string,
  slide: MelodyNoteInput["jianzi"]["slide"] = null,
): MelodyNoteInput {
  return {
    duration: "四分",
    jianpuDot: false,
    jianzi: {
      toneType: "按",
      rhythmMode: null,
      leftFinger: "大",
      hui: "九",
      fen: null,
      slide,
      rightAction: "挑",
      stringNumber,
    },
  };
}

describe("analyzeMelody 薄壳", () => {
  it("汉字弦序计入音区（不是全 0）", () => {
    const notes = Array.from({ length: 8 }, () => pressedNote("七"));
    const report = analyzeMelodySync(notes);
    expect(report.noteCount).toBe(8);
    const high = report.registers.find((r) => r.register === "high");
    expect(high?.percent).toBe(100);
    expect(
      report.warnings.filter((w) => w.kind === "register").length,
    ).toBeGreaterThan(0);
    expect(report.caveat).toContain("不改谱");
  });

  it("腔音密度按按音计，async 与 sync 一致", async () => {
    const notes = Array.from({ length: 10 }, () => pressedNote("三", "吟"));
    const sync = analyzeMelodySync(notes);
    expect(sync.cavityPercent).toBe(100);
    expect(sync.warnings.some((w) => w.kind === "cavity")).toBe(true);
    await expect(analyzeMelody(notes)).resolves.toEqual(sync);
  });

  it("空谱如实回 0、不下结论", () => {
    const report = analyzeMelodySync([]);
    expect(report.noteCount).toBe(0);
    expect(report.warnings).toEqual([]);
  });
});

describe("analyzeHuifen 薄壳", () => {
  it("八徽三分判特殊、永不给校正值、带定弦混淆候选", async () => {
    const report = analyzeHuifenSync({
      stringNumber: 2,
      hui: 8,
      fenFraction: 0.3,
      tuning: "zhengdiao",
      material: "steel",
    });
    expect(report.isSpecial).toBe(true);
    expect(report.suggestedCorrection).toBeNull();
    expect(report.hui).toBe(8);
    expect(report.fenFraction).toBe(0.3);
    expect(report.verdict).toContain("不自动校正");
    expect(report.tensionHint).toContain("钢弦");
    expect(
      report.tuningConfusion.some(
        (c) => c.tuning === "qingshang" || c.tuning === "qiliang",
      ),
    ).toBe(true);
    await expect(
      analyzeHuifen({
        stringNumber: 2,
        hui: 8,
        fenFraction: 0.3,
        tuning: "zhengdiao",
        material: "steel",
      }),
    ).resolves.toEqual(report);
  });

  it("整徽七徽不特殊；未知定弦抛错不回落正调", () => {
    const report = analyzeHuifenSync({
      stringNumber: 2,
      hui: 7,
      fenFraction: null,
    });
    expect(report.isSpecial).toBe(false);
    expect(report.tensionHint).toContain("未知");
    expect(() =>
      analyzeHuifenSync({
        stringNumber: 2,
        hui: 8,
        fenFraction: null,
        tuning: "bogus",
      }),
    ).toThrow("未知定弦");
  });
});
