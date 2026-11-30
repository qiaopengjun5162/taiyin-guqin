/**
 * 基频检测（自相关法），给古琴调音用 —— **薄壳**。
 *
 * 实现在核心：`crates/taiyin-core/src/pitch_detect.rs`（2026-11-30 迁入）。
 *
 * 那里面写清了每个设计决策对应的失败模式：
 * - 不用 FFT 取最大峰：低音弦能量常在谐波上，会稳定报高八度
 * - 用两段窗口能量的几何平均做分母：读数与音量无关
 * - 取「最早达到 0.9×最大」的 lag：避开 2T/3T 次峰（否则低一个八度）
 * - 从 lag=1 开始算：高声区真实过零点可能在 minLag 之前
 *
 * 迁移时做过数值对拍：8 组输入（C2 / A2 / D3 / 1kHz / 谐波丰富 / 直流偏置 /
 * 轻拨 / 静音）Rust 与 TS 的频率差 <0.01Hz、clarity/rms 差 <1e-4。
 */

import { getWasmSync, isWasmReady } from "./taiyin-wasm";

export interface PitchResult {
  /** 基频（Hz）；判不出时 null。 */
  freq: number | null;
  /** 0–1，周期性可信度。低于阈值即为噪声/杂音。 */
  clarity: number;
  /** 均方根音量（0–1）。 */
  rms: number;
}

export interface DetectOptions {
  /** 搜索下限（Hz），默认 55（低于古琴最低空弦 C2）。 */
  minFreq?: number;
  /** 搜索上限（Hz），默认 1200（覆盖高徽按音与泛音）。 */
  maxFreq?: number;
  /** 低于此 RMS 视为静音，默认 0.004。 */
  silenceRms?: number;
  /** 相关系数下限，低于此值判为噪声，默认 0.6。 */
  clarityThreshold?: number;
}

/**
 * 基频检测 —— **薄壳**，算法在核心 `pitch_detect.rs`（2026-11-30 迁入）。
 *
 * 算法里每个选择都对应一个具体失败模式（不用 FFT 因为低音弦能量在谐波上、
 * 取最早达峰避免低八度、从 lag=1 开始算避免漏掉真实过零点），
 * 那些理由现在写在 Rust 模块头里——放在这里的话，改代码的人只会看到
 * 一堆魔法常数。
 *
 * 引擎未就绪时返回「无读数」而不是猜一个：调音器给出错读数比不给读数糟，
 * 用户会照着调，把音越调越偏。
 */
export function detectPitch(
  samples: Float32Array,
  sampleRate: number,
  options: DetectOptions = {},
): PitchResult {
  const quiet: PitchResult = { freq: null, clarity: 0, rms: 0 };
  if (!isWasmReady()) return quiet;
  const raw = getWasmSync().detect_pitch(
    JSON.stringify({
      samples: Array.from(samples),
      sampleRate,
      minFreq: options.minFreq,
      maxFreq: options.maxFreq,
      silenceRms: options.silenceRms,
      clarityThreshold: options.clarityThreshold,
    }),
  );
  const parsed = JSON.parse(raw) as PitchResult & { error?: string };
  if (parsed.error) return quiet;
  return { freq: parsed.freq, clarity: parsed.clarity, rms: parsed.rms };
}

/** 生成一段测试用的正弦（含可选谐波），供单测与自检使用。 */
export function toneBuffer(
  freq: number,
  sampleRate: number,
  length: number,
  harmonics: number[] = [1],
): Float32Array {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    let v = 0;
    for (const [k, gain] of harmonics.entries()) {
      v += gain * Math.sin((2 * Math.PI * freq * (k + 1) * i) / sampleRate);
    }
    out[i] = v;
  }
  return out;
}
