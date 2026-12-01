/**
 * 琴面音位全览的数据层 —— **薄壳**。
 *
 * 王悠荻写《虚拟古琴》时说，古琴数字化不等于「把七根弦做成七个按钮」，
 * 要先让「音位成为可以计算的坐标」。这张坐标表现在在核心里：
 * `crates/taiyin-core/src/board.rs`（2026-11-29 迁入）。
 *
 * ## 为什么迁（迁移前这里有一份独立实现）
 *
 * 迁移前「音位 → 频率」在本文件里重写了一遍，而「减字 → 频率」在
 * `pitch.rs` 里。两者写的是同一个物理公式（散 = 空弦、泛 = n × 空弦、
 * 按 = 空弦 / (1−p)），但各自演化。**一个点算错不会报错，只会让
 * 图上一点、耳朵听见另一点**——而这张图的全部价值就是「点哪听哪」。
 *
 * 现在共用核心的同一套空弦频率与泛音表。迁移时逐点对拍过 189 个点
 * （散 7 + 按 91 + 泛 91），key / 频率 / 音名 / 音分全部一致。
 *
 * ## 这里剩下什么
 *
 * - `BoardDot` 类型（前端消费的形状）
 * - 纯展示用的换算：`ratioToHuiLabel`（把比例说成「七徽六」）、
 *   `huiRatio`、`huiNumeral`、`sameNoteDots`
 * 这些不涉及物理模型，留在前端反而少一次跨端往返。
 */

import { huiFraction } from "./jianzi-pitch";
import { CONCERT_PITCH_DEFAULT } from "./concert-pitch";
import { getWasmSync, isWasmReady } from "./taiyin-wasm";
import type { TuningId } from "./tuning";
import type { NoteType } from "./types";

/** 七弦。一弦最粗最低。 */
export const BOARD_STRINGS = 7;
/**
 * 十三徽。
 *
 * 13 是「弦长上取音点的个数」，**不是把弦 13 等分**——位置由 `huiFraction`
 * 给出（1/8、1/6 … 7/8），见 `qin-fingering.ts::HUI_TICKS`。
 *
 * 「13 徽 = 12 个月 + 1 个闰月」是后起的象征解读（田青讲「敬天地」时用它），
 * 不能当排布依据：真按 13 等分算，一徽会从 1/8（0.125）变成约 0.077，
 * 按出来的音是错的，而图上看着毫无异样。判定准则见 `docs/culture-sourcing.md`。
 */
export const BOARD_HUI = 13;

const HUI_NUMERALS = [
  "", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二", "十三",
] as const;

/** 琴面上的一个位置。 */
export interface BoardDot {
  /** 稳定标识，用于 React key 与测试定位：`按-3-7`。 */
  key: string;
  kind: NoteType;
  /** 0 = 一弦 … 6 = 七弦。 */
  stringIndex: number;
  /** 「一」…「七」。 */
  stringNumber: string;
  /** 泛/按音为 1–13；散音为 null。 */
  hui: number | null;
  /** 按弦点占全弦长比例（散音为 0）。 */
  ratio: number;
  /** 绝对音高（十二平均律，可能是小数）。 */
  midi: number;
  /** 与最近整数 MIDI 的偏差，单位音分。泛音常不为 0。 */
  cents: number;
  freq: number;
  /** 「F2」「F♯4」这类音名。 */
  noteName: string;
}

/*
 * 计算全部在核心里（`crates/taiyin-core/src/board.rs`）。
 * 这里只做两件事：把参数打包成 JSON、把结果套回前端类型。
 *
 * 为什么整块一次算完（`board_dots`）而不是逐点调用：
 * 一块琴面是 189 个点，逐点跨 WASM 要 189 次 JSON 往返，一次传完只需 1 次。
 */

/** 核心返回的落点形状（字段与 `BoardDot` 一致，只是 `kind` 是中文枚举）。 */
interface WireDot {
  key: string;
  kind: NoteType;
  stringIndex: number;
  stringNumber: string;
  hui: number | null;
  ratio: number;
  midi: number;
  cents: number;
  freq: number;
  noteName: string;
}

function toBoardDot(w: WireDot): BoardDot {
  return {
    key: w.key,
    kind: w.kind,
    stringIndex: w.stringIndex,
    stringNumber: w.stringNumber,
    hui: w.hui,
    ratio: w.ratio,
    midi: w.midi,
    cents: w.cents,
    freq: w.freq,
    noteName: w.noteName,
  };
}

/**
 * 整张琴上某一类音的落点（散音 7 个，按/泛音各 91 个）。
 *
 * 引擎未就绪时返回空数组——**不猜**。一个错的音位比没有音位更糟：
 * 用户会照着图按下去，听到的是别的音。
 */
export function boardDots(
  kind: NoteType,
  tuning: TuningId = "zhengdiao",
  concertPitch = CONCERT_PITCH_DEFAULT,
): BoardDot[] {
  if (!isWasmReady()) return [];
  const raw = getWasmSync().board_dots(
    JSON.stringify({ kind, tuning, concertPitch }),
  );
  const parsed = JSON.parse(raw) as { dots?: WireDot[]; error?: string };
  if (parsed.error || !parsed.dots) return [];
  return parsed.dots.map(toBoardDot);
}

/**
 * 拖动时按连续位置取音：`ratio` 由横坐标给出，不吸附到整徽。
 *
 * 这样「走手音」才是连续变化，而不是在十三个点上跳。
 */
export function boardDotAt(
  stringIndex: number,
  ratio: number,
  kind: NoteType,
  tuning: TuningId = "zhengdiao",
  concertPitch = CONCERT_PITCH_DEFAULT,
): BoardDot | null {
  if (!isWasmReady()) return null;
  const raw = getWasmSync().board_dot_at(
    JSON.stringify({ stringIndex, ratio, kind, tuning, concertPitch }),
  );
  const parsed = JSON.parse(raw) as { dot?: WireDot | null; error?: string };
  if (parsed.error || !parsed.dot) return null;
  return toBoardDot(parsed.dot);
}

const CN_FEN = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九"] as const;

/**
 * 把任意位置说成人话：「七徽六」「十徽半」「一徽三分」。
 *
 * 徽分从**靠近岳山的那一徽**起算、向龙龈方向数（减字谱的老规矩）：
 * 七徽与八徽之间、靠七徽六分，写「七徽六」。拖动时显示徽分比只显示音名有用——
 * 音名只说明「是什么音」，徽分才说明「手该落在哪」。
 */
export function ratioToHuiLabel(ratio: number): string {
  if (ratio <= 0) return "散";
  const first = huiRatio(1);
  if (ratio < first) return "岳山侧";

  let prevHui = 1;
  let prev = first;
  for (let hui = 1; hui <= BOARD_HUI; hui++) {
    const here = huiRatio(hui);
    if (Math.abs(ratio - here) < 0.002) return `${HUI_NUMERALS[hui]}徽`;
    if (hui > 1 && ratio < here) {
      const span = here - prev;
      const within = span > 0 ? (ratio - prev) / span : 0;
      const fen = Math.min(9, Math.round(within * 10));
      return fen <= 0
        ? `${HUI_NUMERALS[prevHui]}徽`
        : `${HUI_NUMERALS[prevHui]}徽${CN_FEN[fen]}`;
    }
    prevHui = hui;
    prev = here;
  }
  return "十三徽外";
}

/** 同音名的所有落点（供「这个音在琴上还有哪些位置」高亮）。 */
export function sameNoteDots(dots: BoardDot[], midi: number): BoardDot[] {
  const target = Math.round(midi);
  return dots.filter((d) => Math.round(d.midi) === target);
}

/** 徽位中文数字（一…十三）。 */
export function huiNumeral(hui: number): string {
  return HUI_NUMERALS[hui] ?? String(hui);
}

/** 徽位 → 距岳山的比例。画图与算音共用这一处，图上一点才对得上耳朵一点。 */
export function huiRatio(hui: number): number {
  return huiFraction(hui, null) ?? 0;
}
