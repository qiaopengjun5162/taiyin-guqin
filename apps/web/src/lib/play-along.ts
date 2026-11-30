/**
 * 跟弹判定：用户自己弹，我们听。
 *
 * ## 为什么不能放参考音
 *
 * 最自然的做法是「应用放一遍，你跟着弹」，但那样麦克风会同时收到参考音，
 * 判定结果必然是满分——**自己给自己打分**。所以这条链路里播放器必须静音，
 * 只留谱面高亮和预备拍。代价是用户得先听过旋律才会弹，收益是分数是真的。
 *
 * ## 为什么按「拨弦能量突增」切音，而不是按静音切
 *
 * 古琴散音能响三五秒，下一个音起来时上一个还在衰减，中间**没有静音**。
 * 拿「静音」当分界会把整句认成一个长音。每次拨弦都是一次新的激励，
 * 音量曲线上一定有个台阶——按台阶切才切得开。这也顺带解决了走手音：
 * 绰/注期间音量是平的，不会被误切成两个音。
 *
 * ## 为什么先做全局对齐再配对
 *
 * 跟弹时人几乎不会踩在预备拍的最后一下上，普遍晚 0.1–0.3 秒。
 * 不校正的话，第二三个音就会跳到「下一个音」的配对窗口里，越往后越错，
 * 最后报出一串莫名其妙的偏差——看起来像用户弹错了，其实是判定器错位了。
 * 校正量只取中位数并限幅，且**不参与通过判据**：晚一点不扣分，但会说给你听。
 */

import type { ScheduledNote } from "./player";
import { getWasmSync, isWasmReady } from "./taiyin-wasm";

/** 麦克风采样的一帧。`t` 是相对起手的秒数。 */
export interface PitchSample {
  t: number;
  freq: number | null;
  clarity: number;
  rms: number;
}

/** 从采样里切出来的一个音。 */
export interface DetectedNote {
  /** 起音时刻（秒）。 */
  start: number;
  /** 代表音高（该音有效帧的中位数）。 */
  freq: number;
  /** 持续时长（秒）。 */
  duration: number;
}

/** 谱上要求弹的一个音。 */
export interface ExpectedNote {
  /** 在原始音符数组里的下标，用来回指谱面。 */
  index: number;
  /** 预期起音时刻（秒，相对句首）。 */
  start: number;
  duration: number;
  freq: number;
  /** 该音带绰/注：音高本来就在滑，不能按固定音分卡它。 */
  slide: boolean;
}

export type Verdict = "ok" | "sharp" | "flat" | "wrong" | "missed";

export interface JudgedNote {
  expected: ExpectedNote;
  detected: DetectedNote | null;
  /** 偏差音分，正=偏高，负=偏低；没检出为 null。 */
  cents: number | null;
  /** 起音时刻偏差（秒），正=晚了；没检出为 null。 */
  onsetOffset: number | null;
  verdict: Verdict;
}

export interface JudgeResult {
  notes: JudgedNote[];
  /** 配对上的音数。 */
  matched: number;
  /** 谱上有、没听见的。 */
  missed: number;
  /** 听见了但谱上没要求（重复拨弦、试音）。 */
  extra: number;
  /** 弹准的比例，分母是**全部期望音**——漏掉的算没弹对。 */
  pitchOkRatio: number;
  /** 整段相对拍子的中位偏移（秒），正=整体偏晚。 */
  offset: number;
  passed: boolean;
  /** 一句可以直接显示给人看的话。 */
  summary: string;
}

export const SEGMENT_DEFAULTS = {
  /** 相关系数下限，低于此值当噪声。 */
  minClarity: 0.55,
  /** 低于此 RMS 当静音。 */
  minRms: 0.004,
  /** 相对前一有效帧涨这么多倍，算一次新的拨弦。 */
  onsetRatio: 1.6,
  /** 绝对增量下限：极弱的地方 1.6 倍可能只是抖动。 */
  onsetDelta: 0.004,
  /** 断续超过这么久，这个音就结束了。 */
  gapSeconds: 0.12,
  /** 太短的段当杂音丢掉（指甲刮弦、椅子响）。 */
  minDurationSeconds: 0.05,
  /** 两个音的起点至少隔这么久，防止音量抖动被切成一串碎音。 */
  minNoteSeconds: 0.07,
} as const;

export const JUDGE_DEFAULTS = {
  /** 音准容差（音分）。古琴按音本来就常带微分，卡 50 已接近「调音器级」。 */
  toleranceCents: 50,
  /** 带绰/注的音放宽到这么多：它本来就在滑，卡死等于判它错。 */
  slideToleranceCents: 250,
  /** 偏差超过这个就当按错徽位/错弦，而不是「没调准」。 */
  wrongCents: 900,
  /** 通过线：弹准的比例。 */
  passRatio: 0.8,
  /** 允许漏几个音。整句十来个音，漏一两个是手滑，不是不会。 */
  maxMissed: 2,
  /** 全局对齐的最大校正量（秒）。超过说明不是「晚了一点」，是真的弹错了。 */
  maxOffsetSeconds: 0.5,
} as const;

/**
 * 从播放排程里取出某一段音，转成判定用的期望序列。
 *
 * 静默音（`freq === null`，休止或没标简谱）不参与判定：它们本来就不该有声音，
 * 把它们算成「漏弹」，用户会莫名其妙地不及格。
 */
export function expectedFromSchedule(
  schedule: readonly ScheduledNote[],
  from: number,
  to: number,
): ExpectedNote[] {
  const base = schedule[from]?.start ?? 0;
  const out: ExpectedNote[] = [];
  for (let i = from; i <= to && i < schedule.length; i++) {
    const note = schedule[i];
    if (note.freq === null) continue;
    out.push({
      index: i,
      start: note.start - base,
      duration: note.duration,
      freq: note.freq,
      slide: note.slide !== null && note.slide !== undefined,
    });
  }
  return out;
}

/*
 * 切分算法已迁进核心（`crates/taiyin-core/src/play_along.rs`，2026-11-30）。
 *
 * 它只用音量台阶与静音断续两种信号，**不看音高跳变**——同弦上相邻两徽
 * 只差一百音分，按音高切会把一个音判成两个；而每次拨弦的音量台阶一定存在。
 */

/**
 * 把采样流切成一个个音 —— **薄壳**，实现在核心 `play_along::segment_notes`。
 *
 * 引擎未就绪时返回空数组：切不出音就没法判分，给半套结果只会让人困惑。
 */
export function segmentNotes(
  samples: readonly PitchSample[],
  options: Partial<typeof SEGMENT_DEFAULTS> = {},
): DetectedNote[] {
  if (!isWasmReady()) return [];
  const raw = getWasmSync().segment_notes(
    JSON.stringify({ samples, segment: options }),
  );
  const parsed = JSON.parse(raw) as { notes?: DetectedNote[]; error?: string };
  if (parsed.error || !parsed.notes) return [];
  return parsed.notes;
}

/**
 * 两个频率之间的音分差。
 *
 * **这一条有意留在前端**：它是纯算术（`1200 * log2(f/r)`），
 * 没有任何领域规则可迁。为它跨一次 WASM 只为省一行公式，
 * 是拿「两份实现」的风险换一行代码。
 *
 * 核心 `play_along::cents_between` 是同一个公式，由判分逻辑内部使用；
 * 两边一致性由 `judge_take` 的对拍覆盖（cents 是判定结果的一部分）。
 */
export function centsBetween(freq: number, reference: number): number {
  if (!(freq > 0) || !(reference > 0)) return 0;
  return 1200 * Math.log2(freq / reference);
}

/**
 * 判定一次跟弹 —— **薄壳**，实现在核心 `play_along::judge_take`。
 *
 * ## 为什么整块迁，而不是逐条规则留在前端
 *
 * 这个模块里的每个常数都是**评分标准**，不是实现细节：
 * - 50 音分容差：古琴按音常带微分，再紧就是「调音器级」
 * - 250 音分（滑音）：带绰/注的音本来就在滑，卡死等于判它错
 * - 900 音分：超过当「按错徽位/错弦」，而不是「没调准」
 * - 0.8 通过线 / 漏 2 个：整句十来个音，漏一两个是手滑
 *
 * 这些数散在前端时，改一个数不会有人知道它同时是「产品对用户的标准」。
 *
 * ## 引擎未就绪
 *
 * 返回「全部漏弹」而不是空结果：空结果会让界面显示「0/0 个音准」，
 * 而「没听到」至少说的是实话。
 */
export function judgeTake(
  expected: readonly ExpectedNote[],
  detected: readonly DetectedNote[],
  options: Partial<typeof JUDGE_DEFAULTS> = {},
): JudgeResult {
  if (!isWasmReady()) {
    return {
      notes: expected.map((e) => ({
        expected: e,
        detected: null,
        cents: null,
        onsetOffset: null,
        verdict: "missed" as const,
      })),
      matched: 0,
      missed: expected.length,
      extra: detected.length,
      pitchOkRatio: 0,
      offset: 0,
      passed: false,
      summary: "音频引擎未就绪，无法判定。",
    };
  }
  const raw = getWasmSync().judge_take(
    JSON.stringify({ expected, detected, options }),
  );
  const parsed = JSON.parse(raw) as JudgeResult & { error?: string };
  if (parsed.error) {
    return {
      notes: [],
      matched: 0,
      missed: expected.length,
      extra: detected.length,
      pitchOkRatio: 0,
      offset: 0,
      passed: false,
      summary: `判定失败：${parsed.error}`,
    };
  }
  return parsed;
}
