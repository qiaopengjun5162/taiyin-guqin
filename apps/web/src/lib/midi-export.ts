/**
 * 减字谱 / 简谱 → 标准 MIDI 文件（SMF format 0）。
 *
 * 为什么要有它：WAV 是「声音」、PNG/SVG 是「图片」，都不是「乐谱数据」。
 * 做了半天谱子却没法拿到别的软件里（打谱、DAW 加混响、AI 歌声合成、
 * 发给琴友做伴奏），等于被锁在本站。MIDI 是最小代价的解锁方式：
 * 一个文件，任何打谱/编曲软件都能打开。
 *
 * # 字节由核心产出（2026-11-30 迁入 `crates/taiyin-core/src/midi.rs`）
 *
 * 这里原先是一段 221 行的字节组装。它不碰浏览器 API，只是「时值 → tick、
 * 谱字 → 音高号、事件排序、VLQ 编码」——放在前端意味着 App 与小程序各自
 * 再抄一遍，而这种二进制格式抄错一个字节序，浏览器里不报错、只是别的
 * 软件打不开，极难查。
 *
 * 现在这里只剩两件事：把音符转成核心认得的 wire、触发下载。
 * 逐字节等价由核心侧黄金样例（迁移前 TS 实现的产物）钉住。
 *
 * 诚实的边界（与迁移前一致，不藏）：
 * - 音高与播放同源：**谱字优先**，只有简谱、没有谱字的音才按简谱推算。
 * - 音高按十二平均律取整：古琴徽位是纯律，与平均律最多差十几音分。
 * - MIDI 音高号固定按 A4=440 编号，本机「基准音」设置只影响播放与 WAV，
 *   **不会**改变本文件；需要偏低整床时在编曲软件里整体移调即可。
 * - 绰注、吟猱、撞、进复等手法 MIDI 表达不了，只保留触发点。
 */
import type { NoteColumn } from "./types";
import { jianziToWire } from "./player";
import type { TuningId } from "./tuning";
import { getWasmSync, isWasmReady } from "./taiyin-wasm";

/** 每四分音符的时间片数（ticks per quarter note）。与核心 `midi.rs` 同值。 */
export const TICKS_PER_QUARTER = 480;

/** GM 音色号（0 起算）：106 = Koto（十三弦筝）。与核心 `midi.rs` 同值。 */
export const GM_KOTO = 106;

export interface MidiExportOptions {
  /** 轨道名（曲名）。写入 UTF-8 文本事件。 */
  title?: string;
  /** 每分钟四分音符数，写入 tempo 事件。 */
  bpm?: number;
  /** 每小节拍数，写入拍号事件（分母固定为 4）。 */
  beatsPerBar?: number;
  /** GM 音色号（0 起算），默认 106 Koto。 */
  program?: number;
  /** 发音占时值的比例（0–1），留一点点缝更接近拨弦；默认 0.9。 */
  gate?: number;
  /** 通道（0–15），默认 0。 */
  channel?: number;
  /** 仅用于写入文件注释：告知 MIDI 不随本机基准音变化。 */
  concertPitch?: number;
  /** 定弦，默认正调；决定谱字对应的实际音高。 */
  tuning?: TuningId;
}

/**
 * 把乐谱编码为 SMF format 0 字节流 —— **薄壳**，字节由核心出。
 *
 * 时值、音高、事件顺序全部在 `crates/taiyin-core/src/midi.rs`：
 * 与播放排程共用 `column_midi`，与谱面排版共用 `duration_to_beats`，
 * 所以「谱面上几个音、听起来几个音、导出几个音」不会再各算一套。
 *
 * 引擎未就绪或时值名不认识时**抛错**，不返回空文件：
 * 空文件也写成 `.mid`，用户只会看到「打不开」，看不出是哪一步错了。
 */
export function scoreToMidi(
  notes: NoteColumn[],
  options: MidiExportOptions = {},
): Uint8Array {
  if (!isWasmReady()) {
    throw new Error("MIDI 导出需要先加载核心引擎（WASM 尚未就绪）");
  }
  const payload = {
    notes: notes.map((note) => ({
      id: note.id,
      jianpuNumber: note.jianpuNumber,
      jianpuOctave: note.jianpuOctave,
      duration: note.duration,
      jianpuDot: note.jianpuDot,
      jianzi: jianziToWire(note.jianzi),
      lyric: note.lyric ?? null,
    })),
    options,
  };
  // 不在这里包 try/catch：wasm-bindgen 把核心的 `Err` 抛成 `Error`，
  // message 就是核心写的中文原因（「第 3 个音：未知时值名「三十二分」」）。
  // 再包一层只会多一处「error instanceof Error ? … : …」的不可测分支，
  // 且丢掉「是哪一个音错了」这条最有用的信息。捕获交给调用方。
  return getWasmSync().encode_midi(JSON.stringify(payload));
}

/** 触发浏览器下载 .mid 文件。 */
export function downloadMidi(bytes: Uint8Array, filename: string): void {
  // 复制到独立 ArrayBuffer，避免把更大的底层 buffer 一起带走
  const ab = bytes.slice().buffer;
  const blob = new Blob([ab], { type: "audio/midi" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".mid") ? filename : `${filename}.mid`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
