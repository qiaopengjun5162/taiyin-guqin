/**
 * 小节切分 —— **薄壳**。
 *
 * 真正的实现在核心：`crates/taiyin-core/src/bars.rs`（2026-11-29 迁入）。
 *
 * ## 为什么迁
 *
 * 「一个小节占多少拍」用的是时值单位，而时值换算刚在同一轮落进核心
 * （`jianpu_parse::duration_to_beats`）。两端各算一遍，一旦换算系漂了
 * （比如把 1 拍当 4 单位而不是 8），小节线会整体错位——**不报错，
 * 只是每小节多一拍或少一拍，只能靠人眼看出**。
 *
 * 现在 `duration_to_beats` 与本节切分共用同一个 `UNITS_PER_BEAT`。
 *
 * ## 这里剩下什么
 *
 * - `Bar` 类型（前端消费的形状：小节里是 `NoteColumn[]`）
 * - 把 `NoteColumn[]` 的时值抽成单位序列，再把核心返回的**边界**切回数组
 * - 纯排版常量与等宽计算（`NOTE_COLUMN_WIDTH` / `equalBarWidth`）——
 *   这些是 px，属于前端版面，迁到核心没有意义
 */

import type { NoteColumn } from "./types";
import { durationToBeats } from "./jianzi";
import { getWasmSync, isWasmReady } from "./taiyin-wasm";

/** 一个小节：组内音符 + 首音在全谱中的下标（保持原序号，不重新编号）。 */
export interface Bar {
  notes: NoteColumn[];
  startIndex: number;
}

/**
 * 一拍 = 8 个 1/32 单位。
 *
 * 与核心 `jianpu_parse::UNITS_PER_BEAT` 同一个数——这里保留一份是因为
 * 把 `NoteColumn` 的时值抽成整数单位发生在前端，必须知道这个刻度。
 * 若哪天核心改了这个值，`duration-beats` 的往返测试会先红。
 */
const UNITS_PER_BEAT = 8;

/**
 * 按拍号切分小节。
 *
 * 实现与边界规则见 `crates/taiyin-core/src/bars.rs`：
 * ① 再加会超过一小节 → 先收口；② 正好够拍数 → 收口于本音之后；
 * ③ 单音比一节还长 → 独占一节。
 *
 * 引擎未就绪时**整谱成一节**（而不是返回空数组）：那只是「还没分好」，
 * 音一个都不能丢——丢音比不分节严重得多。
 */
export function groupIntoBars(notes: NoteColumn[], beatsPerBar: number): Bar[] {
  if (notes.length === 0) return [];

  const units = notes.map((n) =>
    Math.round(durationToBeats(n.duration, n.jianpuDot) * UNITS_PER_BEAT),
  );

  if (!isWasmReady()) {
    return [{ notes, startIndex: 0 }];
  }

  const raw = getWasmSync().group_into_bars(
    JSON.stringify({ units, beatsPerBar }),
  );
  const parsed = JSON.parse(raw) as {
    bars?: { startIndex: number; count: number }[];
    error?: string;
  };
  if (parsed.error || !parsed.bars) {
    // 核心拒绝时同样退回「整谱一节」，不丢音
    return [{ notes, startIndex: 0 }];
  }

  return parsed.bars.map((b) => ({
    notes: notes.slice(b.startIndex, b.startIndex + b.count),
    startIndex: b.startIndex,
  }));
}

/**
 * 单个音符在谱面上的基准宽度（px）。
 *
 * 与 `ScoreView` 里音符列的宽度是同一个数——等宽小节的宽度就是拿它乘出来算的。
 * 抽成常量是为了让「排版算宽度」和「渲染定宽度」不会各写一份然后悄悄漂开
 * （漂了的表现是等宽小节右边缘参差）。
 *
 * 2026-12-02：72 → 52。旧值按「列里还要放序号/简谱/歌词」定，但减字只有 34px，
 * 字左右各空 19px，加 12px 列距后字与字之间空了 1.47em——远看是一排孤立的符号，
 * 不是一行谱。现在列宽 = 1.3em（40px 字 + 12px 呼吸），字间净空 0.3em，
 * 接近刻本的连续感，又不至于挤到笔画相碰。
 */
export const NOTE_COLUMN_WIDTH = 52;

/** 谱面减字字号（px）。与列宽一起决定「字在列里占多大」，改一个必须改另一个。 */
export const SCORE_JIANZI_FONT_PX = 40;

/**
 * 减字方块的行盒高度，单位 em（相对减字字号）。
 *
 * 两条渲染路径（字体 GSUB 连字 / SVG 积木）**必须共用这一个数**。
 * 2026-12-02 之前是各写一份：字体分支 `lineHeight: 1.2`（40px 字 → 48px 行盒），
 * SVG 分支 `1.3em`（52px）。同一行谱里高音（字体）比泛音（SVG）矮 4px，
 * 混排时行高参差，像两套字号并排——量列高才看得出来，肉眼看是"这行有点抖"。
 *
 * 取 1.3 而不是 1.2：SVG 分支的部件是按 1.3em 排布的（泛音带 0.3em +
 * 字身 0.85em + 下沿 0.15em），压到 1.2 会把槽位整体挤扁；字体分支放大到 1.3
 * 只是上下各多 2px 留白，字形大小不变。
 */
export const SCORE_JIANZI_BLOCK_EM = 1.3;

/** 相邻音符列的间距（px），对应 flow / barline 布局里的 `gap-3`。 */
export const NOTE_COLUMN_GAP = 12;

/**
 * 简谱减时线几何（px）。**渲染与辨识度实验共用这一份**（`lib/score-legibility.ts`），
 * 防止「实验里调好的参数」和「页面上真画的参数」各写一份悄悄漂开。
 *
 * 2026-12-25：旧值 `h-[1.5px]` + `gap-[0.5px]`（中心距仅 2px）在竖向散光拖影下
 * 2 条线与 3 条线（八分 vs 十六分，时值差一倍）糊成一团；按 Astigmo 式方向性
 * 拖影 + 阈值连通域「读图者」实测（`lib/score-legibility.ts`）后改为
 * 粗细 2px、净间距 3px（中心距 5px），3 条线总高 12px，仍在列宽 52px 的既有版心内：
 * 1x 屏竖向拖影 1~4px、可见性阈值 0.20~0.35 下辨识率均为 1.00（旧值恒 0.50）。
 * 详见素材 `docs/articles/material/2026-12-25-简谱抗糊排版参数.md`。
 */
export interface RhythmBeamStyle {
  /** 减时线宽度（px），与旧 `w-8`（32px）一致。 */
  widthPx: number;
  /** 单条减时线粗细（px）。 */
  thicknessPx: number;
  /** 相邻减时线净间距（px）。 */
  gapPx: number;
}

export const RHYTHM_BEAM_STYLE: RhythmBeamStyle = {
  widthPx: 32,
  thicknessPx: 2,
  gapPx: 3,
};

/**
 * 简谱增时线（数字右侧的短横 `–`）几何（px）。
 *
 * 2026-12-27 对照《雪落下的声音》双谱谱例：增时线与数字同一高度、写在右侧，
 * 每条代表一拍（二分 `5 –`、全 `5 – – –`）；线粗与减时线保持一致（2px）。
 * 列宽 52px 内：数字中心在 26px，增时线组从 `50% + 12px`（38px）起排，
 * 3 条总宽 `3*8 + 2*3 = 30px`，末端 68px。起点避开附点圆点右沿（约 34px，
 * 留 4px 净空），末端与紧凑档（gap 6px）下一列数字左沿（约 79px）留 11px 净空。
 */
export interface ExtensionDashStyle {
  widthPx: number;
  gapPx: number;
}

export const EXTENSION_DASH_STYLE: ExtensionDashStyle = {
  widthPx: 8,
  gapPx: 3,
};

/**
 * 减时线带（紧贴在 32px 数字框下方）的固定总高与顶部间距（px）。
 *
 * 固定高度是为了让 0 / 1 / 2 条减时的列**下方减字上沿严格对齐成一行**：
 * 32px 数字框 + 3px 间距，2 条线高 `2*2 + 3 = 7px`，底余 2px，合计 12px。
 * 同时低八度点在数字框内 `bottom: 2px`（底沿约 30px），减时线首条从 35px 起，
 * 两者之间留 5px 净空，竖向拖影下不会先和八度点粘成一团。
 */
export const RHYTHM_BEAM_TOP_GAP_PX = 3;
export const RHYTHM_BEAM_BAND_PX = 12;

/**
 * 简谱八度点 / 附点的几何（px）。同样渲染与实验共用。
 *
 * 旧版用文本字符 `·` / `,` 定位在 `-top-1` / `-bottom-1`：点径与到数字的
 * 净距随字体度量漂移，`,` 还带一个向下的尾（竖向拖影下直接和圆点粘成一条）。
 * 现在改成显式圆点 + 固定几何：直径 4px、与数字净距 2px、双点横排净距 3px。
 * 双点间距实测（`lib/score-legibility.ts`）：2px 时横排在横向拖影下会糊、竖排在
 * 竖向拖影下会糊（辨识率跌到 0.61~0.87）；3px 后横/竖排、横/竖拖影轴、阈值
 * 0.20~0.35 下均为 1.00（旧文本点恒 0.60，倍高/倍低总退化成单点）。
 * 保留横排与现有 `··` 排法一致，且在更紧间距下对竖向散光拖影更稳。详见素材。
 */
export interface OctaveDotStyle {
  /** 圆点直径（px）。 */
  sizePx: number;
  /** 圆点与数字框的净间距（px）。 */
  gapPx: number;
  /** 倍高 / 倍低八度双点之间的净间距（px）。 */
  doubleGapPx: number;
}

export const OCTAVE_DOT_STYLE: OctaveDotStyle = {
  sizePx: 4,
  gapPx: 2,
  doubleGapPx: 3,
};

/**
 * 等宽小节的统一宽度：按「全谱最长的小节」定。
 *
 * 取最长而不是固定值，是为了不让音符多的小节挤成一团；取全谱统一而不是
 * 逐节自适应，才是「等宽」——各节宽度一致，右边缘能对齐成一条线。
 *
 * `gap` 要跟当前密度走（紧凑/标准/疏朗的列间距不同），传错了表现是
 * 等宽小节右边缘参差。空谱返回 0，调用方据此退回自适应宽度。
 */
export function equalBarWidth(bars: Bar[], gap: number = NOTE_COLUMN_GAP): number {
  if (bars.length === 0) return 0;
  const maxCount = bars.reduce((max, bar) => Math.max(max, bar.notes.length), 0);
  if (maxCount === 0) return 0;
  return maxCount * NOTE_COLUMN_WIDTH + (maxCount - 1) * Math.max(0, gap);
}

/**
 * 拍号 → 每小节拍数。**实现在核心**（`bars::beats_per_bar_from_label`），
 * 两端用同一套「6/8 记六拍」的语义。
 *
 * 引擎未就绪时本地退化为解析首段——这是纯字符串处理，退化不会产生
 * 与核心不同的结果（核心逻辑就是「取斜杠前那一段」）。
 */
export function beatsPerBarFromLabel(label: string): number {
  if (isWasmReady()) {
    const n = getWasmSync().beats_per_bar_from_label(label);
    if (Number.isFinite(n) && n > 0) return n;
    return 4;
  }
  const [top] = label.split("/");
  const n = Number.parseInt(top, 10);
  return Number.isFinite(n) && n > 0 ? n : 4;
}
