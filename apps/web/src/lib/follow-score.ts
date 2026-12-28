/**
 * 跟弹动态谱 —— **薄壳**。派生在核心 `crates/taiyin-core/src/follow_score.rs`。
 *
 * 竞品跟弹动态谱（琴面上方当前弦/徽/指法、下方简谱减字高亮跟节拍）
 * 卖 ¥899；太音免费做。提示文案、速度校验、同声同时亮、休止不借
 * 位置、缺部件明说——这些判断全在核心，本文件只拼 wire 与解析。
 *
 * 与跟弹判定（`play-along.ts`，听你弹得准不准）是两件事，别混。
 */
import type { NoteColumn } from "./types";
import { getWasmSync, isWasmReady } from "./taiyin-wasm";

export interface FollowCue {
  index: number;
  startSec: number;
  durationSec: number;
  startBeat: number;
  durationBeats: number;
  bar: number;
  beatInBar: number;
  isDownbeat: boolean;
  isRest: boolean;
  simultaneous: boolean;
  toneType: string | null;
  stringNumber: number | null;
  stringLabel: string | null;
  hui: number | null;
  fenFraction: number | null;
  huiLabel: string | null;
  leftFingerLabel: string | null;
  rightActionLabel: string | null;
  fingeringLabel: string | null;
  jianziText: string | null;
  jianpuLabel: string | null;
  /** 琴面上方那一行：「四弦 · 九徽六分 · 大指按 · 右手勾 · 简谱 5」。 */
  cueLabel: string;
}

export interface FollowScoreDocument {
  cues: FollowCue[];
  noteCount: number;
  bpm: number;
  speed: number;
  effectiveBpm: number;
  beatsPerBar: number;
  totalBeats: number;
  totalSec: number;
  activeIndices: number[];
}

export interface FollowScoreOptions {
  bpm?: number;
  /** 速度倍率 0.25–2（0.5 = 半速跟弹）；越界核心指名报错。 */
  speed?: number;
  beatsPerBar?: number;
  elapsedSec?: number;
}

export function buildFollowScore(
  notes: NoteColumn[],
  options: FollowScoreOptions = {},
): FollowScoreDocument {
  if (!isWasmReady()) {
    throw new Error("跟弹动态谱核心还没加载好，请稍候重试");
  }
  const payload = {
    notes: notes.map((n) => ({
      id: n.id,
      jianpuNumber: n.jianpuNumber,
      jianpuOctave: n.jianpuOctave,
      duration: n.duration,
      jianpuDot: n.jianpuDot,
      jianzi: n.jianzi,
      lianmei: n.lianmei ?? null,
    })),
    bpm: options.bpm ?? 120,
    speed: options.speed ?? 1,
    beatsPerBar: options.beatsPerBar ?? 4,
    elapsedSec: options.elapsedSec ?? null,
  };
  const fn = (getWasmSync() as unknown as Record<string, unknown>)
    .build_follow_score;
  if (typeof fn !== "function") {
    // 提交态 .wasm 产物比源码旧时的诚实降级：说清缺什么，不抛英文 TypeError。
    throw new Error(
      "当前核心产物缺少 build_follow_score 导出（.wasm 产物比源码旧，需重建 WASM 后刷新）",
    );
  }
  return JSON.parse(
    (fn as (input: string) => string)(JSON.stringify(payload)),
  ) as FollowScoreDocument;
}
