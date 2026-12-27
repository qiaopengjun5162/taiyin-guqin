/**
 * 谱面符号辨识度实验（减时线 / 八度点）—— 把排版参数的选择变成可复现的测量。
 *
 * ## 测什么（太音里真实存在的「混淆对」）
 *
 * 1. **减时线组数**：几何条数 0/1/2 条线（对应四分 / 八分 / 十六分；
 *    实验另保留 3 条线类作为参数余量对照，不对应前端 `Duration` 枚举）。
 *    相邻线数的时值差一倍——一旦在竖向散光拖影下糊成同一条黑带，
 *    读谱就是**直接读错时值**。
 *    （注：2026-12-27 前注释曾把 1/2/3 条写成对应四分/八分/十六分，那是
 *    旧 `getRhythmLineCount` 多 1 条线的映射错误；条数映射现已修正并另有契约测试。）
 * 2. **八度点**：无点 / 高八度 / 倍高八度 / 低八度 / 倍低八度。竖向拖影会把
 *    小圆点上下拉长，既容易和上方数字墨迹粘住（高八度看成没点），也会把
 *    双点拉成单点（倍高看成高八度，差一个八度）。
 *
 * ## 与古谱今译「层层回溯、把错音写成一张表」的对应
 *
 * 这里不只报一个总准确率：`evaluateRecognition` 返回完整**混淆矩阵**与
 * 每类召回率，能直接看出「哪一类错成哪一类、在什么拖影强度下断的」。
 * 参数表（粗细、间距、点径、点距、双点排法）逐行对照，选谁不选谁都有数。
 *
 * ## 领域底线
 *
 * 与 Astigmo 从零演化字形不同，减字与简谱的**记谱语义不交给优化器**：
 * 减时线条数（四分 0、八分 1、十六分 2）与八度点数（1/2 个点）由乐理决定，这里只优化
 * 几何（粗细、间距、点径、点距、双点横/竖排），不改符号含义。
 *
 * ## 读图者
 *
 * `readRhythmBeams` / `readOctaveDots` 都建立在 `countVisibleComponents`
 * （对比阈值 + 4 邻接连通域）上：拖影把相邻线之间的谷底填平、低于可见性阈值，
 * 连通块数量就会从 3 掉到 1（误读为一条线/单个点）。阈值与最小面积对所有
 * 候选样式一视同仁，不做逐样式调参。
 */
import {
  VISIBILITY_THRESHOLD,
  countVisibleComponents,
  createBitmap,
  fillCircle,
  fillRect,
  mulberry32,
  smear,
  type Bitmap,
  type PixelRegion,
} from "./legibility";
import type { OctaveDotStyle, RhythmBeamStyle } from "./score-bars";

/** 单个类别的识别结果统计。 */
export interface RecognitionResult {
  /** 混淆矩阵：`matrix[实际][判成]` = 次数。 */
  matrix: Record<string, Record<string, number>>;
  /** 总准确率（对角线之和 / 总试次）。 */
  accuracy: number;
  /** 每类召回率（该类判对次数 / 该类试次）。 */
  recall: Record<string, number>;
}

/** 一次辨识实验的参数。 */
export interface TrialOptions {
  /** 每个类别的试验次数。 */
  trials: number;
  /** 随机种子：固定后矩阵逐字节可复现。 */
  seed: number;
  /** 拖影基准方向角（度）：90 = 竖直拖影，0 = 水平拖影。 */
  axisDeg: number;
  /** 角度抖动幅度（±度）：模拟散光轴位不会正好对齐屏幕网格。 */
  jitterDeg: number;
  /** 拖影总长度（CSS px）；每试次在 [0.6, 1.0]× 内抖动，设备像素 = × scale。 */
  strengthPx: number;
  /** 设备像素倍率（1 = 普通屏，2 = 2x 屏）。 */
  scale: number;
}

/** 读图者：把一张（已退化的）位图判成一个类别标签。 */
export type Reader = (bitmap: Bitmap, scale: number) => string;

/** 2026-12-25 之前的旧减时线几何：只用于对照，不参与渲染。 */
export const LEGACY_RHYTHM_BEAM_STYLE: RhythmBeamStyle = {
  widthPx: 32,
  thicknessPx: 1.5,
  gapPx: 0.5,
};

/** 2026-12-25 之前的旧八度点近似：点径约 2px、几乎贴着数字、双点无间隔。 */
export const LEGACY_OCTAVE_DOT_STYLE: OctaveDotStyle = {
  sizePx: 2,
  gapPx: 0.5,
  doubleGapPx: 0,
};

export const RHYTHM_LABELS = ["0", "1", "2", "3"] as const;
export const OCTAVE_LABELS = ["none", "high", "high2", "low", "low2"] as const;

export type DoubleDotLayout = "horizontal" | "vertical";

/*
 * 几何常量（CSS px）：渲染器与读图者的裁剪区必须共用同一套，否则「读图者
 * 量错了地方」会制造假混淆。数字墨团代表上方 16px 粗体简谱数字的下沿墨量，
 * 不是具体字形——我们要量的是线与线、点与数字之间的糊，不是认数字。
 */
const BEAM_CANVAS_PAD_X = 4;
const BEAM_DIGIT_TOP = 2;
const BEAM_DIGIT_W = 8;
const BEAM_DIGIT_H = 12;
const BEAM_DIGIT_GAP = 4;
const BEAM_BOTTOM_PAD = 4;
const BEAM_DIGIT_BOTTOM = BEAM_DIGIT_TOP + BEAM_DIGIT_H;
const BEAM_TOP = BEAM_DIGIT_BOTTOM + BEAM_DIGIT_GAP;

const OCTAVE_CANVAS_W = 24;
const OCTAVE_CANVAS_H = 44;
const OCTAVE_DIGIT_W = 8;
const OCTAVE_DIGIT_TOP = 16;
const OCTAVE_DIGIT_H = 12;
const OCTAVE_DIGIT_BOTTOM = OCTAVE_DIGIT_TOP + OCTAVE_DIGIT_H;

/**
 * 减时线组的几何渲染（含上方数字墨团，用来模拟竖向拖影从数字往线组渗墨）。
 *
 * 画布尺寸对 0~3 条线**固定相同**（按 3 条线留高度），否则画布大小本身
 * 就会泄漏类别信息，读图者会「作弊」。
 */
export function renderRhythmBeamPattern(
  lines: number,
  style: RhythmBeamStyle,
  scale: number,
): Bitmap {
  if (!Number.isInteger(lines) || lines < 0 || lines > 3) {
    throw new RangeError(`减时线条数必须为 0~3 的整数：${lines}`);
  }
  const stackMax = 3 * style.thicknessPx + 2 * style.gapPx;
  const cssWidth = style.widthPx + BEAM_CANVAS_PAD_X * 2;
  const cssHeight = BEAM_TOP + stackMax + BEAM_BOTTOM_PAD;
  const bitmap = createBitmap(
    Math.round(cssWidth * scale),
    Math.round(cssHeight * scale),
  );

  fillRect(
    bitmap,
    ((cssWidth - BEAM_DIGIT_W) / 2) * scale,
    BEAM_DIGIT_TOP * scale,
    BEAM_DIGIT_W * scale,
    BEAM_DIGIT_H * scale,
  );

  for (let i = 0; i < lines; i++) {
    const y = BEAM_TOP + i * (style.thicknessPx + style.gapPx);
    fillRect(
      bitmap,
      BEAM_CANVAS_PAD_X * scale,
      y * scale,
      style.widthPx * scale,
      style.thicknessPx * scale,
    );
  }
  return bitmap;
}

/**
 * 八度点组合的几何渲染。
 *
 * 数字墨团 8×12 居中于 (12, 22)（y 16~28）。
 * - 高八度点：数字上沿往上 `gap + r` 处；低八度点：数字下沿往下 `gap + r` 处；
 * - 双点横排：同一高度左右各偏 `(size + doubleGap) / 2`；
 * - 双点竖排：沿竖直方向叠放（传统写法，但与竖向散光拖影同向，用来对照）。
 */
export function renderOctaveDotPattern(
  label: (typeof OCTAVE_LABELS)[number],
  style: OctaveDotStyle,
  scale: number,
  doubleLayout: DoubleDotLayout = "horizontal",
): Bitmap {
  const bitmap = createBitmap(
    Math.round(OCTAVE_CANVAS_W * scale),
    Math.round(OCTAVE_CANVAS_H * scale),
  );
  fillRect(
    bitmap,
    ((OCTAVE_CANVAS_W - OCTAVE_DIGIT_W) / 2) * scale,
    OCTAVE_DIGIT_TOP * scale,
    OCTAVE_DIGIT_W * scale,
    OCTAVE_DIGIT_H * scale,
  );

  const r = style.sizePx / 2;
  const centerX = OCTAVE_CANVAS_W / 2;
  const dotAt = (cx: number, cy: number): void => {
    fillCircle(bitmap, cx * scale, cy * scale, r * scale);
  };

  const highY = OCTAVE_DIGIT_TOP - style.gapPx - r;
  const lowY = OCTAVE_DIGIT_BOTTOM + style.gapPx + r;
  const spread = (style.sizePx + style.doubleGapPx) / 2;

  switch (label) {
    case "none":
      break;
    case "high":
      dotAt(centerX, highY);
      break;
    case "low":
      dotAt(centerX, lowY);
      break;
    case "high2":
      if (doubleLayout === "horizontal") {
        dotAt(centerX - spread, highY);
        dotAt(centerX + spread, highY);
      } else {
        dotAt(centerX, highY);
        dotAt(centerX, highY - style.sizePx - style.doubleGapPx);
      }
      break;
    case "low2":
      if (doubleLayout === "horizontal") {
        dotAt(centerX - spread, lowY);
        dotAt(centerX + spread, lowY);
      } else {
        dotAt(centerX, lowY);
        dotAt(centerX, lowY + style.sizePx + style.doubleGapPx);
      }
      break;
  }
  return bitmap;
}

/**
 * 减时线读图者：在「数字下方 2px 起」的带内数可见连通块（上限 3）。
 *
 * 数字块下沿 = 14，从 y=16 起算既排除数字本身，又保留它向下渗出的墨
 * （强拖影时渗墨可能在线组上方形成额外连通块，这在真实视觉里就是
 * 「数字和减时线粘在一起」，会体现为错类）。
 */
export function readRhythmBeams(
  bitmap: Bitmap,
  scale: number,
  threshold: number = VISIBILITY_THRESHOLD,
): string {
  const region: PixelRegion = {
    x0: 0,
    y0: Math.round((BEAM_DIGIT_BOTTOM + 2) * scale),
    x1: bitmap.width,
    y1: bitmap.height,
  };
  const count = countVisibleComponents(bitmap, region, {
    threshold,
    minArea: Math.max(2, 4 * scale),
  });
  return String(Math.min(3, count));
}

/**
 * 八度点读图者：数字上方 1px 外数「高音点」连通块，下方 1px 外数「低音点」。
 *
 * - 高、低连通块数不等时，取多的一侧为音区；
 * - 相等（都没有，或各有一个——正常图案不会出现）判为无点；
 * - 该侧 1 个 → 单点，≥2 个 → 双点（倍八度）。
 */
export function readOctaveDots(
  bitmap: Bitmap,
  scale: number,
  threshold: number = VISIBILITY_THRESHOLD,
): string {
  const minArea = Math.max(2, 2 * scale);
  const high = countVisibleComponents(
    bitmap,
    {
      x0: 0,
      y0: 0,
      x1: bitmap.width,
      y1: Math.round((OCTAVE_DIGIT_TOP - 1) * scale),
    },
    { threshold, minArea },
  );
  const low = countVisibleComponents(
    bitmap,
    {
      x0: 0,
      y0: Math.round((OCTAVE_DIGIT_BOTTOM + 1) * scale),
      x1: bitmap.width,
      y1: bitmap.height,
    },
    { threshold, minArea },
  );
  const side = high > low ? "high" : low > high ? "low" : "none";
  const count = Math.max(high, low);
  if (side === "none" || count === 0) return "none";
  return count >= 2 ? `${side}2` : side;
}

/**
 * 跑一轮辨识实验：清晰几何 → 每类做 N 次随机拖影 → 读图者判类 → 混淆矩阵。
 *
 * 读图者对清晰与退化图使用同一套阈值/连通域规则，不针对某个样式调参；
 * 角度与强度按固定种子抖动（角度基准 ± jitter、强度 0.6~1.0×），结果可复现。
 */
export function evaluateRecognition(
  labels: readonly string[],
  render: (label: string, scale: number) => Bitmap,
  read: Reader,
  options: TrialOptions,
): RecognitionResult {
  if (labels.length === 0) throw new RangeError("labels 不能为空");
  if (!Number.isInteger(options.trials) || options.trials < 1) {
    throw new RangeError(`trials 必须为正整数：${options.trials}`);
  }
  const matrix: Record<string, Record<string, number>> = {};
  for (const actual of labels) {
    matrix[actual] = {};
    for (const predicted of labels) matrix[actual][predicted] = 0;
  }

  const rng = mulberry32(options.seed);
  let correct = 0;
  for (const actual of labels) {
    const clean = render(actual, options.scale);
    for (let t = 0; t < options.trials; t++) {
      const angleDeg = options.axisDeg + (rng() * 2 - 1) * options.jitterDeg;
      // 拖影长度是 CSS px 的光学量，位图按设备像素画，故乘 scale
      const lengthPx =
        options.strengthPx * options.scale * (0.6 + 0.4 * rng());
      const degraded = smear(clean, { angleDeg, lengthPx });
      const raw = read(degraded, options.scale);
      // 自定义读图者可能吐出标签表之外的值；兜底归到首个标签，避免静默丢样
      const predicted = labels.includes(raw) ? raw : labels[0];
      matrix[actual][predicted] += 1;
      if (predicted === actual) correct += 1;
    }
  }

  const recall: Record<string, number> = {};
  for (const label of labels) {
    recall[label] = matrix[label][label] / options.trials;
  }
  return {
    matrix,
    accuracy: correct / (labels.length * options.trials),
    recall,
  };
}

/** 减时线辨识实验：`labels` 直接用 `RHYTHM_LABELS`（0~3 条线）。 */
export function evaluateRhythmBeams(
  style: RhythmBeamStyle,
  options: TrialOptions,
): RecognitionResult {
  return evaluateRecognition(
    RHYTHM_LABELS,
    (label, scale) => renderRhythmBeamPattern(Number(label), style, scale),
    readRhythmBeams,
    options,
  );
}

/** 八度点辨识实验：`doubleLayout` 指定双点横排还是竖排。 */
export function evaluateOctaveDots(
  style: OctaveDotStyle,
  options: TrialOptions,
  doubleLayout: DoubleDotLayout = "horizontal",
): RecognitionResult {
  return evaluateRecognition(
    OCTAVE_LABELS,
    (label, scale) =>
      renderOctaveDotPattern(
        label as (typeof OCTAVE_LABELS)[number],
        style,
        scale,
        doubleLayout,
      ),
    readOctaveDots,
    options,
  );
}
