/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, beforeAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  boardDotAt,
  boardDots,
  huiRatio,
  ratioToHuiLabel,
  sameNoteDots,
} from "../qin-board";

/*
 * 琴面音位的计算**全部在核心**（`crates/taiyin-core/src/board.rs`，
 * 2026-11-29 迁入）。所以这套用例跑**真实 WASM 产物**——
 * 用替身测等于只测了薄壳的 JSON 搬运，而这里要验的正是音高对不对。
 */
beforeAll(async () => {
  const bytes = readFileSync(
    resolve(__dirname, "../../../wasm/taiyin_core_bg.wasm"),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("taiyin_core_bg.wasm")) {
        return new Response(bytes, {
          status: 200,
          headers: { "Content-Type": "application/wasm" },
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );
  const { initWasmSync } = await import("../taiyin-wasm");
  await initWasmSync();
});

/**
 * 按「弦下标 + 徽位 + 音色」取一个落点。
 *
 * 迁移前这些用例直接调 `boardFrequency(s, ratio, hui, kind)`；
 * 那个函数已随实现迁进核心，前端只剩 `boardDots` / `boardDotAt`。
 * 用 `boardDots` 查同一个落点，测的仍是同一件事，而且更接近真实用法
 * （组件拿到的就是 `BoardDot`，不是裸频率）。
 */
function dotAt(stringIndex: number, hui: number, kind: "按" | "泛", tuning = ZD) {
  const d = boardDots(kind, tuning).find(
    (x) => x.stringIndex === stringIndex && x.hui === hui,
  );
  if (!d) throw new Error(`找不到落点：弦${stringIndex} ${hui}徽 ${kind}`);
  return d;
}

/** 正调，A4=440。 */
const ZD = "zhengdiao" as const;

describe("琴面音位 · 音高", () => {
  it("散音就是空弦：一弦 C2、三弦 F2", () => {
    const dots = boardDots("散", ZD);
    expect(dots).toHaveLength(7);
    expect(dots[0].noteName).toBe("C2");
    expect(dots[0].freq).toBeCloseTo(65.41, 1);
    expect(dots[2].noteName).toBe("F2");
    expect(dots[2].freq).toBeCloseTo(87.31, 1);
  });

  it("按音：三弦七徽是一半弦长，正好高八度 F3", () => {
    const d = dotAt(2, 7, "按");
    expect(d.freq).toBeCloseTo(174.61, 1);
    expect(d.noteName).toBe("F3");
  });

  it("按音：三弦九徽 p=2/3，有效弦长 1/3，得三倍频 C4", () => {
    const d = dotAt(2, 9, "按");
    expect(d.freq).toBeCloseTo(261.92, 1);
    expect(d.noteName).toBe("C4");
  });

  it("泛音取谐波次数，不是 open/p —— 九徽是 3 次而非 1.5 次", () => {
    const harmonic = dotAt(2, 9, "泛").freq;
    // 错误算法 open/p 会得到 1.5 次；这里断言它明显高于那个值
    const wrong = dotAt(2, 9, "按").freq / 2;
    expect(harmonic).toBeCloseTo(261.92, 1);
    expect(harmonic).toBeGreaterThan(wrong * 1.9);
  });

  it("一徽泛音是第 8 谐波：三弦 F5", () => {
    const d = dotAt(2, 1, "泛");
    expect(d.freq).toBeCloseTo(698.46, 1);
    expect(d.noteName).toBe("F5");
  });

  it("泛音落不到平均律的点上时，如实给出偏差音分", () => {
    // 五弦 A2 = 110Hz，三徽第 5 谐波 = 550Hz，比 C♯5（554.37）低约 14 音分
    const d = dotAt(4, 3, "泛");
    expect(d.freq).toBeCloseTo(550, 1);
    expect(d.noteName).toBe("C♯5");
    expect(d.cents).toBeLessThanOrEqual(-13);
    expect(d.cents).toBeGreaterThanOrEqual(-15);
  });

  it("换定弦跟着换：慢角三弦 E2，蕤宾五弦 B♭2", () => {
    expect(boardDots("散", "manjiao")[2].noteName).toBe("E2");
    expect(boardDots("散", "ruibin")[4].noteName).toBe("B♭2");
  });

  it("按音 91 个、泛音 91 个、散音 7 个", () => {
    expect(boardDots("按", ZD)).toHaveLength(91);
    expect(boardDots("泛", ZD)).toHaveLength(91);
    expect(boardDots("散", ZD)).toHaveLength(7);
  });
});

describe("琴面音位 · 连续位置（走手音）", () => {
  it("拖动位置不吸附到整徽：0.51 与 0.50 频率不同", () => {
    const a = boardDotAt(2, 0.5, "按", ZD) as NonNullable<ReturnType<typeof boardDotAt>>;
    const b = boardDotAt(2, 0.51, "按", ZD) as NonNullable<ReturnType<typeof boardDotAt>>;
    expect(b.freq).toBeGreaterThan(a.freq);
    expect(b.midi - a.midi).toBeGreaterThan(0);
  });

  it("越靠龙龈频率越高（有效弦长变短）", () => {
    const near = boardDotAt(0, 0.2, "按", ZD) as NonNullable<ReturnType<typeof boardDotAt>>;
    const far = boardDotAt(0, 0.8, "按", ZD) as NonNullable<ReturnType<typeof boardDotAt>>;
    expect(far.freq).toBeGreaterThan(near.freq);
  });

  it("位置越界时夹在可弹范围内，不返回 NaN", () => {
    const low = boardDotAt(0, -5, "按", ZD) as NonNullable<ReturnType<typeof boardDotAt>>;
    const high = boardDotAt(0, 9, "按", ZD) as NonNullable<ReturnType<typeof boardDotAt>>;
    expect(Number.isFinite(low.freq)).toBe(true);
    expect(Number.isFinite(high.freq)).toBe(true);
    expect(high.ratio).toBeLessThanOrEqual(0.95);
  });
});

describe("徽分读法", () => {
  it("整徽不带分", () => {
    expect(ratioToHuiLabel(huiRatio(7))).toBe("七徽");
    expect(ratioToHuiLabel(huiRatio(10))).toBe("十徽");
  });

  it("两徽之间从靠近岳山的那一徽起算", () => {
    // 七徽与八徽之间 60% 处 → 七徽六
    expect(ratioToHuiLabel(huiRatio(7) + 0.6 * (huiRatio(8) - huiRatio(7)))).toBe("七徽六");
    expect(ratioToHuiLabel(huiRatio(4) + 0.6 * (huiRatio(5) - huiRatio(4)))).toBe("四徽六");
  });

  it("一徽以近算「岳山侧」，散音就是「散」", () => {
    expect(ratioToHuiLabel(0.05)).toBe("岳山侧");
    expect(ratioToHuiLabel(0)).toBe("散");
  });
});

describe("同一音名的所有落点", () => {
  it("三弦七徽的 F3 至少能在图上找到它自己", () => {
    const dots = boardDots("按", ZD);
    const f3 = dots.find((d) => d.key === "按-2-7");
    expect(f3?.noteName).toBe("F3");
    const same = sameNoteDots(dots, f3!.midi);
    expect(same.length).toBeGreaterThanOrEqual(1);
    expect(same.map((d) => d.key)).toContain("按-2-7");
  });

  it("散音里没有重复音名：七根空弦各是一音", () => {
    const dots = boardDots("散", ZD);
    const names = new Set(dots.map((d) => d.noteName));
    expect(names.size).toBe(7);
  });
});
