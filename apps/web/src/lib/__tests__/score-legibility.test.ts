/**
 * 谱面符号辨识度实验（`lib/score-legibility.ts`）测试。
 *
 * 这些断言把 2026-12-25 的参数决策钉成回归闸门：
 * - 旧减时线 1.5px 线 + 0.5px 间距在竖向拖影下 2 条/3 条糊成 1 条；
 *   新参数 2px + 3px 在拖影 1~4px、可见性阈值 0.20~0.35 下保持 1.00；
 * - 旧八度点（近似 2px、贴数字、双点无间隔）倍高/倍低退化为单点；
 *   新参数（4px、离数字 2px、双点净距 3px）在横/竖排、横/竖拖影轴下保持 1.00；
 * - 双点净距 2px 时竖排在竖向拖影下会被拉成单点（倍高读成高八度）。
 *
 * 只断言方向与阈值（不逐位锁死随机序列的具体数字），避免换种子/微调
 * 阈值就大面积假红；关键回归用 `accuracy <= / ===` 与混淆对方向锁住。
 */
import { describe, it, expect } from "vitest";
import {
  LEGACY_OCTAVE_DOT_STYLE,
  LEGACY_RHYTHM_BEAM_STYLE,
  OCTAVE_LABELS,
  RHYTHM_LABELS,
  evaluateOctaveDots,
  evaluateRecognition,
  evaluateRhythmBeams,
  readOctaveDots,
  readRhythmBeams,
  renderOctaveDotPattern,
  renderRhythmBeamPattern,
  type TrialOptions,
} from "../score-legibility";
import {
  OCTAVE_DOT_STYLE,
  RHYTHM_BEAM_STYLE,
  type OctaveDotStyle,
  type RhythmBeamStyle,
} from "../score-bars";
import { createBitmap } from "../legibility";

const BASE_TRIAL: TrialOptions = {
  trials: 30,
  seed: 20261225,
  axisDeg: 90,
  jitterDeg: 15,
  strengthPx: 2,
  scale: 1,
};

const trial = (over: Partial<TrialOptions> = {}): TrialOptions => ({
  ...BASE_TRIAL,
  ...over,
});

/**
 * 多条件扫描用的轻量试次（12 次/类）：扫描循环要跑 8~12 组配置，每组 4~5 类，
 * 30 次/类会让单测在 CI 并行负载下逼近 5s 超时。旧/新参数的差距（≤0.65 vs 1.00）
 * 在 12 次/类下方向不变，确定性种子保证结果可复现；30 次/类的完整测量见
 * `docs/articles/material/2026-12-25-简谱抗糊排版参数.md`。
 */
const sweepTrial = (over: Partial<TrialOptions> = {}): TrialOptions =>
  trial({ trials: 12, ...over });

describe("几何渲染", () => {
  it("减时线 0~3 条共用同一画布尺寸（不靠画布大小泄漏类别）", () => {
    for (const scale of [1, 2]) {
      const sizes = new Set<string>();
      for (const lines of [0, 1, 2, 3]) {
        const b = renderRhythmBeamPattern(lines, RHYTHM_BEAM_STYLE, scale);
        sizes.add(`${b.width}x${b.height}`);
      }
      expect(sizes.size).toBe(1);
    }
  });

  it("减时线条数越界或非整数直接抛错", () => {
    for (const bad of [-1, 4, 1.5]) {
      expect(() =>
        renderRhythmBeamPattern(bad, RHYTHM_BEAM_STYLE, 1),
      ).toThrow(RangeError);
    }
  });

  it("清晰图案读数：减时线 0~3 与八度点五类都被正确读出", () => {
    for (const scale of [1, 2]) {
      for (const label of RHYTHM_LABELS) {
        const b = renderRhythmBeamPattern(
          Number(label),
          RHYTHM_BEAM_STYLE,
          scale,
        );
        expect(readRhythmBeams(b, scale)).toBe(label);
      }
      for (const label of OCTAVE_LABELS) {
        const b = renderOctaveDotPattern(
          label,
          OCTAVE_DOT_STYLE,
          scale,
          "horizontal",
        );
        expect(readOctaveDots(b, scale)).toBe(label);
      }
    }
  });
});

describe("evaluateRecognition 契约", () => {
  it("空标签表或非法 trials 抛错", () => {
    expect(() =>
      evaluateRecognition([], () => createBitmap(2, 2), () => "a", trial()),
    ).toThrow(RangeError);
    expect(() =>
      evaluateRecognition(
        ["a"],
        () => createBitmap(2, 2),
        () => "a",
        trial({ trials: 0 }),
      ),
    ).toThrow(RangeError);
    expect(() =>
      evaluateRecognition(
        ["a"],
        () => createBitmap(2, 2),
        () => "a",
        trial({ trials: 1.5 }),
      ),
    ).toThrow(RangeError);
  });

  it("读图者返回标签表外的值时兜底归到首个标签，矩阵行和等于 trials", () => {
    const result = evaluateRecognition(
      ["a", "b"],
      () => createBitmap(2, 2),
      () => "??",
      trial({ trials: 4 }),
    );
    expect(result.matrix["a"]["a"]).toBe(4);
    expect(result.matrix["b"]["a"]).toBe(4);
    expect(result.matrix["b"]["b"]).toBe(0);
    expect(result.accuracy).toBe(0.5);
    expect(result.recall).toEqual({ a: 1, b: 0 });
  });

  it("同参数同种子结果逐字节复现；混淆矩阵每行之和等于 trials", () => {
    const a = evaluateRhythmBeams(RHYTHM_BEAM_STYLE, trial());
    const b = evaluateRhythmBeams(RHYTHM_BEAM_STYLE, trial());
    expect(a).toEqual(b);
    for (const label of RHYTHM_LABELS) {
      const rowSum = Object.values(a.matrix[label]).reduce((x, y) => x + y, 0);
      expect(rowSum).toBe(BASE_TRIAL.trials);
    }
    const total = RHYTHM_LABELS.length * BASE_TRIAL.trials;
    expect(a.accuracy).toBeCloseTo(
      RHYTHM_LABELS.reduce((s, l) => s + a.matrix[l][l], 0) / total,
      10,
    );
  });
});

describe("减时线辨识：旧参数 vs 新参数", () => {
  it("旧 1.5px 线 + 0.5px 间距在竖向拖影 1~2px 下把 2/3 条线都读成 1 条", () => {
    for (const strengthPx of [1, 2]) {
      const result = evaluateRhythmBeams(
        LEGACY_RHYTHM_BEAM_STYLE,
        trial({ strengthPx }),
      );
      expect(result.accuracy).toBeLessThanOrEqual(0.65);
      expect(result.matrix["2"]["1"]).toBeGreaterThan(0);
      expect(result.matrix["3"]["1"]).toBeGreaterThan(0);
      expect(result.recall["2"]).toBe(0);
      expect(result.recall["3"]).toBe(0);
    }
  });

  it("DPR 一致性：2x 屏上旧参数同样糊（拖影长度是 CSS px 光学量，按 scale 换成设备像素）", () => {
    const legacy = evaluateRhythmBeams(
      LEGACY_RHYTHM_BEAM_STYLE,
      trial({ strengthPx: 2, scale: 2 }),
    );
    expect(legacy.accuracy).toBeLessThanOrEqual(0.65);
    expect(legacy.matrix["2"]["1"]).toBeGreaterThan(0);
    expect(legacy.matrix["3"]["1"]).toBeGreaterThan(0);
    expect(legacy.recall["2"]).toBe(0);
    expect(legacy.recall["3"]).toBe(0);

    const legacyDots = evaluateOctaveDots(
      LEGACY_OCTAVE_DOT_STYLE,
      trial({ strengthPx: 2, scale: 2 }),
      "horizontal",
    );
    expect(legacyDots.accuracy).toBeLessThanOrEqual(0.7);
    expect(legacyDots.recall["high2"]).toBe(0);
    expect(legacyDots.recall["low2"]).toBe(0);
  });

  it(
    "新参数 2px + 3px 在竖向拖影 1~4px（1x/2x 屏）下全部读对",
    () => {
      for (const scale of [1, 2]) {
        for (const strengthPx of [1, 2, 3, 4]) {
          const result = evaluateRhythmBeams(
            RHYTHM_BEAM_STYLE,
            sweepTrial({ strengthPx, scale }),
          );
          expect(result.accuracy, `scale=${scale} strength=${strengthPx}`).toBe(1);
        }
      }
    },
    20_000,
  );

  it("可见性阈值 0.20~0.35 漂移下结论不变（旧值仍坏，新值仍对）", () => {
    for (const threshold of [0.2, 0.3, 0.35]) {
      const legacy = evaluateRecognition(
        RHYTHM_LABELS,
        (label, scale) =>
          renderRhythmBeamPattern(Number(label), LEGACY_RHYTHM_BEAM_STYLE, scale),
        (bitmap, scale) => readRhythmBeams(bitmap, scale, threshold),
        sweepTrial({ strengthPx: 2 }),
      );
      expect(legacy.accuracy).toBeLessThanOrEqual(0.65);

      const next = evaluateRecognition(
        RHYTHM_LABELS,
        (label, scale) =>
          renderRhythmBeamPattern(Number(label), RHYTHM_BEAM_STYLE, scale),
        (bitmap, scale) => readRhythmBeams(bitmap, scale, threshold),
        sweepTrial({ strengthPx: 3 }),
      );
      expect(next.accuracy).toBe(1);
    }
  });

  it("横向拖影对减时线是控制组：旧参数在 1x 屏仍因 0.5px 缝隙过不了阈值而失败", () => {
    const result = evaluateRhythmBeams(
      LEGACY_RHYTHM_BEAM_STYLE,
      trial({ axisDeg: 0, strengthPx: 2 }),
    );
    expect(result.accuracy).toBeLessThanOrEqual(0.65);
  });
});

describe("八度点辨识：旧参数、双点间距与横/竖排", () => {
  it("旧近似（2px 点、贴数字、双点无间隔）把倍高/倍低读成单点", () => {
    const result = evaluateOctaveDots(
      LEGACY_OCTAVE_DOT_STYLE,
      trial({ strengthPx: 2 }),
      "horizontal",
    );
    expect(result.accuracy).toBeLessThanOrEqual(0.7);
    expect(result.matrix["high2"]["high"]).toBeGreaterThan(0);
    expect(result.matrix["low2"]["low"]).toBeGreaterThan(0);
    expect(result.recall["high2"]).toBe(0);
    expect(result.recall["low2"]).toBe(0);
  });

  it(
    "新参数 4/2/3：横竖拖影轴 × 横竖排法在拖影 2~4px 下都读对",
    () => {
      for (const layout of ["horizontal", "vertical"] as const) {
        for (const axisDeg of [90, 0]) {
          for (const strengthPx of [2, 3, 4]) {
            const result = evaluateOctaveDots(
              OCTAVE_DOT_STYLE,
              sweepTrial({ axisDeg, strengthPx }),
              layout,
            );
            expect(
              result.accuracy,
              `layout=${layout} axis=${axisDeg} strength=${strengthPx}`,
            ).toBe(1);
          }
        }
      }
    },
    20_000,
  );

  it("双点净距只有 2px 时：竖排在竖向拖影 4px 下把倍高读成高八度，横排仍读对", () => {
    const tight: OctaveDotStyle = { ...OCTAVE_DOT_STYLE, doubleGapPx: 2 };
    const opts = sweepTrial({ axisDeg: 90, strengthPx: 4 });
    const vertical = evaluateOctaveDots(tight, opts, "vertical");
    const horizontal = evaluateOctaveDots(tight, opts, "horizontal");
    expect(vertical.accuracy).toBeLessThanOrEqual(0.85);
    expect(vertical.matrix["high2"]["high"]).toBeGreaterThan(0);
    expect(horizontal.accuracy).toBe(1);
  });

  it("双点净距 2px 时横排在横向拖影 4px 下也会糊成单点（对称代价）", () => {
    const tight: OctaveDotStyle = { ...OCTAVE_DOT_STYLE, doubleGapPx: 2 };
    const horizontal = evaluateOctaveDots(
      tight,
      sweepTrial({ axisDeg: 0, strengthPx: 4 }),
      "horizontal",
    );
    expect(horizontal.accuracy).toBeLessThanOrEqual(0.85);
    expect(horizontal.matrix["high2"]["high"]).toBeGreaterThan(0);
  });

  it("阈值 0.20 / 0.35 下新参数仍为 1.00，旧近似仍坏", () => {
    for (const threshold of [0.2, 0.35]) {
      const legacy = evaluateRecognition(
        OCTAVE_LABELS,
        (label, scale) =>
          renderOctaveDotPattern(
            label as (typeof OCTAVE_LABELS)[number],
            LEGACY_OCTAVE_DOT_STYLE,
            scale,
            "horizontal",
          ),
        (bitmap, scale) => readOctaveDots(bitmap, scale, threshold),
        sweepTrial({ strengthPx: 2 }),
      );
      expect(legacy.accuracy).toBeLessThanOrEqual(0.7);

      const next = evaluateRecognition(
        OCTAVE_LABELS,
        (label, scale) =>
          renderOctaveDotPattern(
            label as (typeof OCTAVE_LABELS)[number],
            OCTAVE_DOT_STYLE,
            scale,
            "horizontal",
          ),
        (bitmap, scale) => readOctaveDots(bitmap, scale, threshold),
        sweepTrial({ strengthPx: 4 }),
      );
      expect(next.accuracy).toBe(1);
    }
  });
});

describe("渲染常量不变量", () => {
  it("减时线：粗细 ≥ 2px、间距 ≥ 3px、3 条总高 ≤ 12px（列宽 52px 内）", () => {
    const style: RhythmBeamStyle = RHYTHM_BEAM_STYLE;
    expect(style.thicknessPx).toBeGreaterThanOrEqual(2);
    expect(style.gapPx).toBeGreaterThanOrEqual(3);
    expect(style.widthPx).toBeLessThanOrEqual(52);
    const stack3 = 3 * style.thicknessPx + 2 * style.gapPx;
    expect(stack3).toBeLessThanOrEqual(12);
  });

  it("八度点：点径 ≥ 4px、离数字 ≥ 2px、双点净距 ≥ 3px", () => {
    const style: OctaveDotStyle = OCTAVE_DOT_STYLE;
    expect(style.sizePx).toBeGreaterThanOrEqual(4);
    expect(style.gapPx).toBeGreaterThanOrEqual(2);
    expect(style.doubleGapPx).toBeGreaterThanOrEqual(3);
  });
});
