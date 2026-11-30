/**
 * 旋律播放的纯逻辑层 —— **薄壳**。
 *
 * 实现在核心：`crates/taiyin-core/src/playback.rs`（2026-11-30 迁入）。
 *
 * 迁进核心的两条规则，都是「错了听得出、但测试各自绿」的类型：
 *
 * 1. **减字优先、简谱兜底**——否则「散挑三」弹 C4 而琴上三弦是 F2。
 * 2. **`PITCH_BASE_MIDI = 41`（1=F）**——这个数原来在 Rust `jianpu.rs` 与
 *    本文件各一份，注释互相指着说「与对面一致」。两份漂开，查音位（Rust）
 *    与播放（TS）差一个八度，没有任何测试会红。
 *
 * 现在两边共用同一个常量，`playback::pitch_base_matches_candidate_engine`
 * 守着不许再分家。本文件只留 Web Audio 接线与 wire 转换。
 *
 * ## 原有设计说明（仍然有效）
 *
 * 音高来源有两条，**减字优先**：
 * 1. 谱字本身（音色 + 弦序 + 徽位）→ `jianziToFrequency` 的物理模型，
 *    这是「谱上写着哪个位置，耳朵就听到那个位置的声音」。
 * 2. 没有谱字（只有简谱，或旧存档缺字段）→ 退回简谱推算。
 *
 * 为什么必须减字优先：以前只按简谱发声，减字只是个画在旁边的字。
 * 于是「散挑三」弹出来是 C4，而琴上三弦明明是 F2——谱与声差一个四度加两个八度，
 * 跟着谱练的人永远对不上；纯减字谱（没填简谱）更是整首无声。
 *
 * 简谱按 **1=F 记谱**（与 Rust 候选引擎完全一致）：
 * 1 = F，未标记八度的「1」落在 F1（MIDI 29）；正调宫音=三弦 F2 对应「1」的高八度记号，
 * 未标记的「5」才是散一弦 C2。这样「查音位」（Rust）给出的位置与谱面播放（TS）音高对得上，
 * 不再差一个四度加若干八度。
 * 休止符（jianpuNumber "0"）与两条来源都推不出音高的音：静默但占位时值。
 */

import type { JianziState, NoteColumn, NoteType, PitchSlide } from "./types";
import { durationToBeats, pitchSlide } from "./jianzi";
import { chineseNumToHui, fenToFraction, jianziToFrequency } from "./jianzi-pitch";
import { DEFAULT_TUNING, type TuningId } from "./tuning";
import { CONCERT_PITCH_DEFAULT } from "./concert-pitch";
import { getWasmSync, isWasmReady } from "./taiyin-wasm";

/*
 * 简谱半音表已随 `jianpuToMidi` 一起进核心（`playback::SEMITONES`）。
 * 迁移前这里有一份 `Object.fromEntries(JIANPU_DEGREES)`，
 * 而核心 `jianpu.rs` 有另一份 `DEGREE_SEMITONES`——又一处「注释说同源、
 * 机制上不同源」的重复。现在只有一份。
 */

/**
 * 简谱数字 + 八度偏移 → MIDI 音高号 —— **薄壳**，实现在核心
 * `playback::jianpu_to_midi`（与候选引擎共用同一个 `PITCH_BASE_MIDI`）。
 *
 * 与调式无关：三种调式共用这套 1=F 记谱，调式只决定每根空弦落在第几级。
 * MIDI 号与基准音无关（MIDI 世界固定 A4=440 的等分律编号）。
 */
export function jianpuToMidi(
  number: string | null,
  octave: string,
): number | null {
  if (!isWasmReady()) return null;
  const raw = getWasmSync().jianpu_to_midi(JSON.stringify({ number, octave }));
  const parsed = JSON.parse(raw) as { midi?: number | null; error?: string };
  if (parsed.error) return null;
  return parsed.midi ?? null;
}

/**
 * 简谱数字 + 八度偏移 → 播放频率（Hz）—— **薄壳**。
 *
 * `concertPitch` 为 A4 的频率（默认 440）。古琴常整床偏低，改这一个数即可
 * 让整谱跟着自己的琴走——相对音程不变，只是整体平移。
 */
export function jianpuToFrequency(
  number: string | null,
  octave: string,
  concertPitch: number = CONCERT_PITCH_DEFAULT,
): number | null {
  const midi = jianpuToMidi(number, octave);
  if (midi === null) return null;
  return concertPitch * Math.pow(2, (midi - 69) / 12);
}

/**
 * 谱字 → 实际振动频率；散音只需弦序，按/泛音还要徽位。
 * 谱字没填全（旧存档、只录了一半）时返回 null，交给简谱兜底。
 */
function jianziFrequency(
  jianzi: JianziState | undefined | null,
  concertPitch: number,
  tuning: TuningId,
): number | null {
  if (!jianzi) return null;
  return jianziToFrequency(jianzi, { tuning, concertPitch });
}

/**
 * 一个音符列真正的发音频率：**减字优先，简谱兜底**。
 *
 * 减字推得出音高就用它——那是琴上真实的位置；
 * 推不出（只有简谱 / 谱字残缺 / 休止）才退回简谱的相对音高。
 */
export function columnFrequency(
  note: NoteColumn,
  concertPitch: number = CONCERT_PITCH_DEFAULT,
  tuning: TuningId = DEFAULT_TUNING,
): number | null {
  const fromJianzi = jianziFrequency(note.jianzi, concertPitch, tuning);
  if (fromJianzi !== null) return fromJianzi;
  return jianpuToFrequency(note.jianpuNumber, note.jianpuOctave, concertPitch);
}

/**
 * 一个音符列的 MIDI 音高号（等分律取整，恒按 A4=440）。
 *
 * 与 `columnFrequency` 同一套来源，只是把频率换成 MIDI 号——
 * MIDI 文件里存的是绝对音高号，本机基准音（415Hz 之类）不该改它。
 */
export function columnMidi(
  note: NoteColumn,
  tuning: TuningId = DEFAULT_TUNING,
): number | null {
  const freq = columnFrequency(note, 440, tuning);
  if (freq === null) return null;
  return Math.max(0, Math.min(127, Math.round(69 + 12 * Math.log2(freq / 440))));
}

export interface ScheduledNote {
  /** 相对播放起点的时间（秒）。 */
  start: number;
  /** 时值（秒）。 */
  duration: number;
  /** 频率；null 表示静默（休止/无简谱）。 */
  freq: number | null;
  /** 音技法（散/泛/按）；null 表示未指定，播放时退回默认按音音色。 */
  toneType: NoteType | null;
  /** 会滑音高的记号（绰/注）；决定起音是否从本位上下方滑过来。
   *  「急」不在此列——急弹不改音高，谱面留着它，音频按直音弹。 */
  slide: PitchSlide | null;
}

/** 核心返回的 wire 形状（字段名与 `ScheduledNote` 只差 `toneType` 的宽松类型）。 */
interface WireScheduleItem {
  start: number;
  duration: number;
  freq: number | null;
  toneType: string | null;
  slide: string | null;
}

/**
 * 把音符的减字转成核心要的 wire（**已解析的数值**，不是中文）。
 *
 * 中文 → 数值用前端已有的 `chineseNumToHui` / `fenToFraction`，
 * 理由与 `jianziToFrequency` 相同：那套转换前端已有一份，核心再抄一遍
 * 只会多一处会漂的地方。
 */
function jianziToWire(jianzi: JianziState): {
  toneType?: string | null;
  stringNumber?: number | null;
  hui?: number | null;
  fenFraction?: number | null;
  slide?: string | null;
} {
  const stringIndex = jianzi.stringNumber
    ? "一二三四五六七".indexOf(jianzi.stringNumber) + 1
    : 0;
  return {
    toneType: jianzi.toneType ?? null,
    stringNumber: stringIndex > 0 ? stringIndex : null,
    hui: jianzi.hui ? chineseNumToHui(jianzi.hui) : null,
    fenFraction: jianzi.fen ? fenToFraction(jianzi.fen) : null,
    slide: jianzi.slide ?? null,
  };
}

export function buildSchedule(
  notes: NoteColumn[],
  beatMs: number,
  concertPitch: number = CONCERT_PITCH_DEFAULT,
  tuning: TuningId = DEFAULT_TUNING,
): ScheduledNote[] {
  if (!isWasmReady()) {
    // 没有引擎就没法算音高与时间轴。返回空表而不是猜：
    // 猜出来的排程会让播放器按下「播放」后一片安静，用户以为坏了。
    return [];
  }
  const raw = getWasmSync().build_schedule(
    JSON.stringify({
      notes: notes.map((n) => ({
        id: n.id,
        jianpuNumber: n.jianpuNumber,
        jianpuOctave: n.jianpuOctave,
        duration: n.duration,
        jianpuDot: n.jianpuDot,
        jianzi: jianziToWire(n.jianzi),
        lianmei: n.lianmei
          ? { kind: n.lianmei.kind, headId: n.lianmei.headId }
          : null,
      })),
      beatMs,
      concertPitch,
      tuning,
    }),
  );
  const parsed = JSON.parse(raw) as { schedule?: WireScheduleItem[]; error?: string };
  if (parsed.error || !parsed.schedule) return [];
  return parsed.schedule.map((s) => ({
    start: s.start,
    duration: s.duration,
    freq: s.freq,
    toneType: (s.toneType as NoteType | null) ?? null,
    slide: (s.slide as PitchSlide | null) ?? null,
  }));
}
