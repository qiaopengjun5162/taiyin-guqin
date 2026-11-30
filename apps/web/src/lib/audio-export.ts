/**
 * 旋律离线渲染为音频文件（WAV）。
 *
 * 用 OfflineAudioContext 跑一遍与实时播放完全相同的 Karplus-Strong 合成，
 * 可选把节拍器点击声一起烘进音轨（带伴奏节拍的练习轨），
 * 并支持在旋律前加若干小节预备拍（起手前先响几拍找速度），
 * 再把渲染出的 AudioBuffer 编码为 16-bit PCM WAV（无损、无需额外依赖）。
 * MP3 需引入编码库，WAV 已足够作为可分享/二次剪辑的母带。
 *
 * **分工**：渲染（`OfflineAudioContext`）与下载（`Blob` + `<a download>`）
 * 留在本文件——只有浏览器有这些 API；**WAV 字节由核心产出**
 * （`crates/taiyin-core/src/wav.rs`，2026-12-01 迁入），
 * 否则 App 和小程序要各抄一遍 44 字节头，抄错了不报错、只是别的软件打不开。
 */
import type { NoteColumn, NoteType } from "./types";
import { buildSchedule } from "./player";
import { CONCERT_PITCH_DEFAULT } from "./concert-pitch";
import { DEFAULT_TUNING, type TuningId } from "./tuning";
import { schedulePluck, scheduleClick, TONE_PROFILE } from "./audio-synth";
import { getWasmSync, isWasmReady } from "./taiyin-wasm";

function tailOf(toneType: NoteType | null): number {
  return toneType ? TONE_PROFILE[toneType].tail : TONE_PROFILE["按"].tail;
}

export interface RenderOptions {
  /** 拍号（每小节拍数），用于烘入节拍点击声。 */
  beatsPerBar?: number;
  /** 是否把节拍器点击声烘进音轨，默认 false。 */
  withMetronome?: boolean;
  /** 旋律前预备拍小节数（起手前先响几拍找速度），默认 0。 */
  leadInBars?: number;
  /** 采样率，默认 44100。 */
  sampleRate?: number;
  /** A4 基准频率，默认 440；导出音轨需与播放时的琴音高一致。 */
  concertPitch?: number;
  /** 定弦，默认正调；决定谱字（弦/徽）对应的真实音高。 */
  tuning?: TuningId;
}

/**
 * 把乐谱离线渲染成 AudioBuffer。
 * 若 withMetronome 为真，会按 bpm/拍号在每个拍点叠加点击声，
 * 强拍（每小节第 1 拍）为低沉重音、其余为清亮轻拍。
 * 若 leadInBars > 0，旋律整体推迟对应小节数，预备拍区只响节拍、不响旋律。
 */
export async function renderScoreToBuffer(
  notes: NoteColumn[],
  bpm: number,
  opts: RenderOptions = {},
): Promise<AudioBuffer> {
  const {
    beatsPerBar = 4,
    withMetronome = false,
    leadInBars = 0,
    sampleRate = 44100,
    concertPitch = CONCERT_PITCH_DEFAULT,
    tuning = DEFAULT_TUNING,
  } = opts;
  const beatMs = 60000 / bpm;
  const beatSec = beatMs / 1000;
  const beatOffset = 0.05; // 与实时播放一样的起拍前导
  const leadInBeats = leadInBars * beatsPerBar;
  const startOffset = leadInBeats * beatSec;
  // 排期来自核心。引擎未就绪时 `buildSchedule` 会返回空表——它在播放场景里是
  // 对的（宁可不响也别乱响），但导出场景下等于「渲染出一条静音轨再让用户下载」，
  // 那是最难查的一种错：文件有、时长对、就是没声。这里直接抛，让上层提示失败。
  if (!isWasmReady()) {
    throw new Error("核心引擎还没加载好，暂时算不出排期");
  }
  const schedule = buildSchedule(notes, beatMs, concertPitch, tuning);
  const total = schedule.reduce(
    (end, s) => Math.max(end, s.start + s.duration + tailOf(s.toneType)),
    0,
  );
  const length = Math.max(1, Math.ceil((startOffset + total + 0.3) * sampleRate));
  const ctx = new OfflineAudioContext(1, length, sampleRate);

  for (const s of schedule) {
    if (s.freq !== null) {
      schedulePluck(ctx, s.freq, s.start + startOffset, s.duration, s.toneType, s.slide);
    }
  }

  if (withMetronome && beatsPerBar > 0) {
    const totalBeats = Math.ceil((total + 0.2) / beatSec) + leadInBeats;
    for (let k = 0; k <= totalBeats; k++) {
      const t = beatOffset + k * beatSec;
      if (t < length / sampleRate) {
        scheduleClick(ctx, t, k % beatsPerBar === 0);
      }
    }
  }

  return ctx.startRendering();
}

/**
 * AudioBuffer 编码为 16-bit PCM WAV（多声道按帧交错）—— **薄壳**。
 *
 * 字节由核心 `wav::encode_pcm16_wav` 产出（逐字节等迁移前的 TS 实现，
 * 黄金样例在 Rust 侧）。这里只做两件事：把各声道数据首尾相接成一块
 * `Float32Array`（核心要的就是 `AudioBuffer.getChannelData(c)` 拼起来的形状），
 * 再拷成一个独立的 `ArrayBuffer`。
 *
 * 引擎未就绪时**抛错**而不是返回空字节：空字节也写得成 `.wav`，
 * 用户只会看到「打不开」。
 */
export function audioBufferToWav(buffer: AudioBuffer): ArrayBuffer {
  if (!isWasmReady()) {
    throw new Error("音频编码核心还没加载好，请稍候重试");
  }
  const numCh = buffer.numberOfChannels;
  const frames = buffer.length;
  const samples = new Float32Array(frames * numCh);
  for (let c = 0; c < numCh; c++) {
    const data = buffer.getChannelData(c);
    // 声道长度不齐时 `set` 会静默留白，写出一个「后半段没声音」的 WAV。
    // 这是内部不变量，宁可抛错也不要交出一个能播但错的文件。
    if (data.length !== frames) {
      throw new Error(
        `第 ${c + 1} 声道长度 ${data.length} 与音轨帧数 ${frames} 不一致`,
      );
    }
    samples.set(data, c * frames);
  }
  const bytes = getWasmSync().encode_wav(samples, numCh, buffer.sampleRate);
  // 单独拷一份：wasm 返回值是 wasm 线性内存上的视图，生命周期跟着下次分配走。
  const out = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(out).set(bytes);
  return out;
}

/** 触发浏览器下载一个 ArrayBuffer 为 .wav 文件。 */
export function downloadWav(buffer: AudioBuffer, filename: string): void {
  const ab = audioBufferToWav(buffer);
  const blob = new Blob([ab], { type: "audio/wav" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".wav") ? filename : `${filename}.wav`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
