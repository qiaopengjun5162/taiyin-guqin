/**
 * 转谱归位：把「外来谱」的绝对音高搬进 1=F 简谱网格。
 *
 * ## 这里为什么只有调用
 *
 * 移调、落地、挑八度全在 `crates/taiyin-core/src/notation.rs`。理由不是行数，
 * 而是这一组函数**没有一个会报错，只会算错**：调号算歪一个半音，整支曲子
 * 每个音都差一点，「看着都在、弹出来不对」。而它有三条入口要共用
 * （MusicXML / MIDI / 图片识别），两端各写一遍必然在某条入口上分叉。
 *
 * ## 降级方向：宁可什么都不给，也不给一份空谱
 *
 * 引擎未就绪时返回 `null`，**不**返回 `{ notes: [], issues: [] }`。
 * 后者与「这份谱本来就没有音」长得一模一样——用户会以为自己导错了文件，
 * 而实际上只是 WASM 还没起来。空谱是结论，`null` 是「还不知道」。
 *
 * ## 长度一致是硬契约
 *
 * `notes` 必须与 `pitches` 等长（表示不了的音是 `null`，不是被剔掉）。
 * 时值、连线、歌词都靠下标与原曲对齐，少一个音后面全部错位一格。
 * 万一核心破坏这条契约，这里整份不显示，而不是显示一份挪了位的谱。
 */

import { getWasmSync } from "./taiyin-wasm";

/** 落地之后的一个简谱音。`octave` 与前端输入同一套：0 = 不带点。 */
export interface PlacedNote {
  number: number;
  octave: number;
}

/** 为什么这个音表示不了。 */
export type PlacementReason = "chromatic" | "out_of_octaves";

export interface PlacementIssue {
  /** 在原曲音高序列里的下标。 */
  index: number;
  /** 原曲的绝对音高（MIDI），未经移调——报给用户的是他谱子上的那个音。 */
  midi: number;
  reason: PlacementReason;
}

export interface Placement {
  /** 总移调量（含八度位移）。 */
  offset: number;
  /** 调号决定的移调量。 */
  keyOffset: number;
  /** 为挑八度加上的位移（12 的倍数）。 */
  octaveOffset: number;
  /** 与输入等长；表示不了的位置是 `null`。 */
  notes: (PlacedNote | null)[];
  /** 表示不了的音，按原曲下标升序。 */
  issues: PlacementIssue[];
}

/** 核心导出的类型化门面：名字写错会直接 `tsc` 红。 */
const CORE = {
  place: (json: string) => getWasmSync().notation_place_pitches(json),
};

/**
 * 一整支曲子归位。引擎未就绪、核心报错、或核心破坏了「等长」契约，
 * 一律返回 `null`——由调用点显示「引擎未就绪」，不要猜。
 */
export function placePitches(pitches: readonly number[], fifths: number): Placement | null {
  let raw: string;
  try {
    raw = CORE.place(JSON.stringify({ pitches, fifths }));
  } catch {
    return null;
  }

  let parsed: (Partial<Placement> & { error?: string }) | null;
  try {
    parsed = JSON.parse(raw) as Partial<Placement> & { error?: string };
  } catch {
    return null;
  }
  if (!parsed || parsed.error) return null;

  const { offset, keyOffset, octaveOffset, notes, issues } = parsed;
  if (
    typeof offset !== "number" ||
    typeof keyOffset !== "number" ||
    typeof octaveOffset !== "number" ||
    !Array.isArray(notes) ||
    !Array.isArray(issues)
  ) {
    return null;
  }
  if (notes.length !== pitches.length) return null;

  return { offset, keyOffset, octaveOffset, notes, issues } as Placement;
}

/** 整支曲子都搬进来了（没有任何表示不了的音）。 */
export function isComplete(placement: Placement): boolean {
  return placement.issues.length === 0;
}
