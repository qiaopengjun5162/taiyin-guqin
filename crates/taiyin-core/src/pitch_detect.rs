//! 基频检测（自相关法），给古琴调音用。
//!
//! # 为什么在核心里（2026-11-30 从 `apps/web/src/lib/pitch-detect.ts` 迁入）
//!
//! 这段算法里每一个选择都对应一个具体的失败模式，而这些失败的**原因是
//! 音频领域的**、不是 UI 领域的：
//!
//! - **不用 FFT 取最大峰**：古琴低音弦 C2 只有 65Hz，能量常集中在二、三次
//!   谐波上，取「最强频点」会稳定地报高八度。
//! - **每个 lag 都用两段窗口能量的几何平均做分母**：得到的相关系数与音量
//!   无关，同一根弦轻拨、重拨读数一致。没这一步，拨得轻的散音会被判成噪声。
//! - **取「最早达到 0.9×最大」的 lag**：直接取全局最大，遇到 2T、3T 上的峰
//!   （相关系数几乎同样高）会报低一个八度。
//! - **从 lag=1 开始算**（不是从 `min_lag`）：高声区真正过零点可能落在
//!   `min_lag` 之前，只从 `min_lag` 算会把「第二个周期」当成基频、整低一个八度。
//!
//! 这些理由留在 `apps/web` 里的话，下一个改这段代码的人只会看到「一些魔法常数」。
//!
//! # 为什么不在它该在的地方（实时音频线程）
//!
//! 古琴调音每 80ms 读一帧，单次自相关约 1.8ms（2048 采样）。跨 WASM 的
//! JSON 往返约 0.01ms，可忽略；而 Rust 侧少了一层 `Float32Array` 装箱，
//! 实际更快。**这不是热到必须有 Web Audio 回调的需求**——调音器是用户
//! 主动按下的，不是持续后台运行的。

/// 基频检测结果。
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct PitchResult {
    /// 基频（Hz）；判不出时 `None`。
    pub freq: Option<f64>,
    /// 0–1，周期性可信度。低于阈值即为噪声/杂音。
    pub clarity: f64,
    /// 均方根音量（0–1）。
    pub rms: f64,
}

/// 检测参数。
#[derive(Debug, Clone, Copy)]
pub struct DetectOptions {
    /// 搜索下限（Hz），默认 55（低于古琴最低空弦 C2 的 65.4）。
    pub min_freq: f64,
    /// 搜索上限（Hz），默认 1200（覆盖高徽按音与泛音）。
    pub max_freq: f64,
    /// 低于此 RMS 视为静音，默认 0.004。
    pub silence_rms: f64,
    /// 相关系数下限，低于此值判为噪声，默认 0.6。
    pub clarity_threshold: f64,
}

impl Default for DetectOptions {
    fn default() -> Self {
        Self {
            min_freq: 55.0,
            max_freq: 1200.0,
            silence_rms: 0.004,
            clarity_threshold: 0.6,
        }
    }
}

/// 基频检测：输入一段时域采样（-1..1），返回基频、可信度、音量。
pub fn detect_pitch(samples: &[f32], sample_rate: f64, options: DetectOptions) -> PitchResult {
    let n = samples.len();
    let no_result = PitchResult {
        freq: None,
        clarity: 0.0,
        rms: 0.0,
    };
    if n < 64 || sample_rate <= 0.0 {
        return no_result;
    }

    // 去直流：麦克风常带一点偏置，不去会把相关度整体压低
    let mean = samples.iter().map(|&v| f64::from(v)).sum::<f64>() / n as f64;
    let x: Vec<f64> = samples.iter().map(|&v| f64::from(v) - mean).collect();
    let energy: f64 = x.iter().map(|v| v * v).sum();
    let rms = (energy / n as f64).sqrt();
    if rms < options.silence_rms {
        return PitchResult {
            freq: None,
            clarity: 0.0,
            rms,
        };
    }

    let min_lag = ((sample_rate / options.max_freq).floor() as usize).max(2);
    let max_lag = ((sample_rate / options.min_freq).ceil() as usize).min(n.saturating_sub(2));
    if max_lag <= min_lag {
        return PitchResult {
            freq: None,
            clarity: 0.0,
            rms,
        };
    }

    // 前缀能量，供每个 lag 的分母使用（O(1) 取得两段窗口能量）
    let mut prefix = vec![0f64; n + 1];
    for (i, v) in x.iter().enumerate() {
        prefix[i + 1] = prefix[i] + v * v;
    }

    let mut corr = vec![0f64; max_lag + 2];
    let mut best = 0f64;
    // 从 lag=1 开始算（而不是 min_lag）：高声区真正过零点可能落在 min_lag 之前，
    // 只从 min_lag 算会漏掉它，导致把「第二个周期」当成基频、整低一个八度。
    //
    // 用索引而不是迭代器：`corr[lag]` 要按 lag 反查，且选峰要看相邻两项，
    // 改成迭代器反而更绕。
    #[allow(clippy::needless_range_loop)]
    for lag in 1..=max_lag {
        let count = n - lag;
        let mut dot = 0f64;
        for i in 0..count {
            dot += x[i] * x[i + lag];
        }
        let e1 = prefix[count];
        let e2 = prefix[n] - prefix[lag];
        let denom = (e1 * e2).sqrt();
        let r = if denom > 0.0 { dot / denom } else { 0.0 };
        corr[lag] = r;
        if lag >= min_lag && r > best {
            best = r;
        }
    }

    if best < options.clarity_threshold {
        return PitchResult {
            freq: None,
            clarity: best,
            rms,
        };
    }

    // 跳过「波形还没分开」的起始段：纯音的自相关在 lag 很小时仍接近 1
    // （形状几乎没变），那里的小 lag 会被误当成周期，直接读成 1kHz 以上的假高音。
    // 找到第一个相关系数转负的位置，可靠的峰一定在它之后。
    let mut search_from = min_lag;
    #[allow(clippy::needless_range_loop)]
    for lag in 1..=max_lag {
        if corr[lag] <= 0.0 {
            search_from = min_lag.max(lag);
            break;
        }
    }

    // 取最早一个达到 0.9×峰值的 lag，避开 2T/3T 上的次峰（否则会报低八度）
    let accept = best * 0.9;
    let mut chosen: Option<usize> = None;
    for lag in search_from..=max_lag {
        if corr[lag] >= accept && corr[lag] >= corr[lag - 1] && corr[lag] >= corr[lag + 1] {
            chosen = Some(lag);
            break;
        }
    }
    let Some(chosen) = chosen else {
        return PitchResult {
            freq: None,
            clarity: best,
            rms,
        };
    };

    // 抛物线插值：lag 是整数，直接取会让高音区音分读数跳得很厉害
    let y0 = corr[chosen - 1];
    let y1 = corr[chosen];
    let y2 = corr[chosen + 1];
    let denom = 2.0 * (2.0 * y1 - y0 - y2);
    let shift = if denom != 0.0 { (y2 - y0) / denom } else { 0.0 };
    let refined = chosen as f64 + shift.clamp(-0.5, 0.5);

    PitchResult {
        freq: Some(sample_rate / refined),
        clarity: best,
        rms,
    }
}

/// 生成一段测试用的正弦（含可选谐波），供单测与自检使用。
///
/// **只在测试里用**。留在核心是因为 Rust 侧的 `detect_pitch` 单测需要它，
/// 而它和检测算法共享「什么算一段合法输入」的理解。
#[cfg(test)]
pub fn tone_buffer(freq: f64, sample_rate: f64, length: usize, harmonics: &[f64]) -> Vec<f32> {
    (0..length)
        .map(|i| {
            let mut v = 0.0;
            for (k, gain) in harmonics.iter().enumerate() {
                v += gain
                    * ((2.0 * std::f64::consts::PI * freq * (k + 1) as f64 * i as f64)
                        / sample_rate)
                        .sin();
            }
            v as f32
        })
        .collect()
}

// ──────────────────────────────────────────────
// JSON 桥接
// ──────────────────────────────────────────────

/// 输入 `{"samples":[...],"sampleRate":44100,"minFreq":55,...}`
/// 输出 `{"freq":65.41,"clarity":0.98,"rms":0.21}`
pub fn detect_pitch_json(input_json: &str) -> Result<String, String> {
    #[derive(serde::Deserialize)]
    struct Request {
        samples: Vec<f32>,
        #[serde(rename = "sampleRate")]
        sample_rate: f64,
        #[serde(rename = "minFreq", default)]
        min_freq: Option<f64>,
        #[serde(rename = "maxFreq", default)]
        max_freq: Option<f64>,
        #[serde(rename = "silenceRms", default)]
        silence_rms: Option<f64>,
        #[serde(rename = "clarityThreshold", default)]
        clarity_threshold: Option<f64>,
    }
    let req: Request =
        serde_json::from_str(input_json).map_err(|e| format!("请求体解析失败：{e}"))?;
    let d = DetectOptions::default();
    let opts = DetectOptions {
        min_freq: req.min_freq.unwrap_or(d.min_freq),
        max_freq: req.max_freq.unwrap_or(d.max_freq),
        silence_rms: req.silence_rms.unwrap_or(d.silence_rms),
        clarity_threshold: req.clarity_threshold.unwrap_or(d.clarity_threshold),
    };
    let r = detect_pitch(&req.samples, req.sample_rate, opts);
    serde_json::to_string(&r).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    const SR: f64 = 44100.0;
    const N: usize = 2048;

    fn detect(samples: &[f32]) -> PitchResult {
        detect_pitch(samples, SR, DetectOptions::default())
    }

    fn cents_error(got: f64, want: f64) -> f64 {
        (1200.0 * (got / want).log2()).abs()
    }

    #[test]
    fn detects_lowest_open_string_c2() {
        // 正调一弦 C2 = 65.41Hz，古琴最低的空弦
        let buf = tone_buffer(65.41, SR, N, &[1.0]);
        let r = detect(&buf);
        let f = r.freq.expect("应检出基频");
        assert!(cents_error(f, 65.41) < 5.0, "C2 读数 {f} 偏差过大");
        assert!(r.clarity > 0.9, "纯音可信度应很高，实际 {}", r.clarity);
    }

    #[test]
    fn detects_mid_strings() {
        for f0 in [110.0, 146.83] {
            let buf = tone_buffer(f0, SR, N, &[1.0]);
            let r = detect(&buf);
            let f = r.freq.expect("应检出");
            assert!(cents_error(f, f0) < 5.0, "{f0}Hz 读出 {f}");
        }
    }

    #[test]
    fn detects_high_register() {
        // 三徽泛音量级 ~1000Hz
        let buf = tone_buffer(1000.0, SR, N, &[1.0]);
        let r = detect(&buf);
        let f = r.freq.expect("应检出");
        assert!(cents_error(f, 1000.0) < 10.0, "1000Hz 读出 {f}");
    }

    #[test]
    fn silence_gives_no_reading() {
        let buf = vec![0f32; N];
        let r = detect(&buf);
        assert!(r.freq.is_none(), "静音不该出读数");
        assert!(r.rms < 0.004);
    }

    #[test]
    fn dc_offset_does_not_break_it() {
        // 麦克风常见的直流偏置
        let mut buf = tone_buffer(110.0, SR, N, &[1.0]);
        for v in buf.iter_mut() {
            *v += 0.35;
        }
        let r = detect(&buf);
        let f = r.freq.expect("去直流后应仍能检出");
        assert!(cents_error(f, 110.0) < 5.0, "带直流时读出 {f}");
    }

    #[test]
    fn rich_harmonics_still_report_fundamental() {
        // 谐波比基频还响：取最强峰就会报高八度
        let buf = tone_buffer(110.0, SR, N, &[0.3, 1.0, 0.8, 0.6]);
        let r = detect(&buf);
        let f = r.freq.expect("应检出");
        assert!(
            cents_error(f, 110.0) < 10.0,
            "基频弱于谐波时应仍报 110Hz，实际 {f}"
        );
    }

    #[test]
    fn white_noise_is_untrusted() {
        // 确定性伪随机（不用 rand，保证可复现）
        let mut seed = 12345u32;
        let buf: Vec<f32> = (0..N)
            .map(|_| {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                ((seed >> 8) as f32 / 8388608.0) - 1.0
            })
            .collect();
        let r = detect(&buf);
        assert!(
            r.freq.is_none() || r.clarity < 0.6,
            "白噪声不该给出可信读数（freq={:?}, clarity={}）",
            r.freq,
            r.clarity
        );
    }

    #[test]
    fn amplitude_does_not_change_reading() {
        let quiet = tone_buffer(110.0, SR, N, &[0.1]);
        let loud = tone_buffer(110.0, SR, N, &[1.0]);
        let a = detect(&quiet).freq.expect("轻拨应检出");
        let b = detect(&loud).freq.expect("重拨应检出");
        assert!(cents_error(a, 110.0) < 5.0);
        assert!(cents_error(b, 110.0) < 5.0);
        assert!(cents_error(a, b) < 3.0, "音量不该改变读数：{a} vs {b}");
    }

    #[test]
    fn short_or_invalid_input_is_rejected() {
        assert!(detect(&[0f32; 10]).freq.is_none());
        assert!(
            detect_pitch(&[0f32; 2048], 0.0, DetectOptions::default())
                .freq
                .is_none()
        );
    }

    #[test]
    fn json_bridge_roundtrip() {
        let buf = tone_buffer(110.0, SR, 2048, &[1.0]);
        let out =
            detect_pitch_json(&serde_json::json!({ "samples": buf, "sampleRate": SR }).to_string())
                .expect("应可检测");
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        let f = v["freq"].as_f64().expect("应有频率");
        assert!(cents_error(f, 110.0) < 5.0);
    }

    #[test]
    fn json_bridge_rejects_bad_payload() {
        assert!(detect_pitch_json("nope").is_err());
        assert!(detect_pitch_json(r#"{"samples":"x","sampleRate":44100}"#).is_err());
    }
}
