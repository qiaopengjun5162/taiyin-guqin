//! 琴面音位全览 —— 七弦 × 十三徽每一个落点的频率 / MIDI / 音名。
//!
//! # 为什么在核心里（2026-11-29 从 `apps/web/src/lib/qin-board.ts` 迁入）
//!
//! 迁移前，这套物理模型在项目里有**两份实现**：
//!   - `crates/taiyin-core/src/pitch.rs` 的 `frequency_of`（减字 → 频率）
//!   - `apps/web/src/lib/qin-board.ts` 的 `boardFrequency`（音位 → 频率）
//!
//! 两份写的是同一个公式（散 = 空弦、泛 = 谐波次数 × 空弦、按 = 空弦 / (1−p)），
//! 但它们各自演化。**一个点算错不会报错，只会让图上一点、耳朵听见另一点**——
//! 而琴面音位图的全部价值就是「点哪听哪」。
//!
//! 迁进核心后，减字与音位共用同一个 `frequency_of`，从结构上消灭这类偏差。
//!
//! # 与 `frequency_of` 的关系
//!
//! `frequency_of` 吃的是「减字那边」的入参（弦序 1..=7、徽位、分位比例）；
//! 这里吃的是「琴面坐标」（弦下标 0..=6、连续 ratio）。两者最终都走同一个
//! 空弦频率与同一个泛音谐波表，不是两套算法。

use serde::{Deserialize, Serialize};

use crate::pitch::{
    CONCERT_PITCH_DEFAULT, PitchContext, PitchTuning, ToneType, harmonic_for_hui, hui_fraction,
    open_string_frequency, parse_tuning,
};

/// 十二平均律音名（与前端 `qin-board.ts` 的 `NOTE_NAMES` 逐项一致）。
///
/// 用 `♯` / `♭` 而不是 `#` / `b`：琴面图上这些是给人看的标题，
/// 印刷体里降号写作 `♭` 才对得上传统记谱习惯。
const NOTE_NAMES: [&str; 12] = [
    "C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B",
];

/// 七弦中文序号。
const STRING_NUMERALS: [&str; 7] = ["一", "二", "三", "四", "五", "六", "七"];

/// 琴面上的一个落点。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BoardDot {
    /// 稳定标识，用于 React key 与测试定位：`按-3-7`。
    pub key: String,
    /// 音色（散 / 按 / 泛）。
    pub kind: ToneType,
    /// 0 = 一弦 … 6 = 七弦。
    #[serde(rename = "stringIndex")]
    pub string_index: u8,
    /// 「一」…「七」。
    #[serde(rename = "stringNumber")]
    pub string_number: String,
    /// 泛/按音为 1–13；散音为 `null`。
    pub hui: Option<u8>,
    /// 按弦点占全弦长比例（散音为 0）。
    pub ratio: f64,
    /// 绝对音高（十二平均律，可能是小数）。
    pub midi: f64,
    /// 与最近整数 MIDI 的偏差，单位音分。泛音常不为 0（纯律 vs 等分律）。
    pub cents: i32,
    pub freq: f64,
    /// 「F2」「F♯4」这类音名。
    #[serde(rename = "noteName")]
    pub note_name: String,
}

/// 频率 → MIDI（含小数）。A4 = 69。
pub fn freq_to_midi(freq: f64, concert_pitch: f64) -> f64 {
    69.0 + 12.0 * (freq / concert_pitch).log2()
}

/// MIDI → 音名 + 偏差音分。
///
/// 音分数取整（`round`），与前端一致——琴面图上显示「+3 音分」比
/// 「+2.87 音分」更好读，而且这个精度对「调音时耳朵听不听得出来」足够。
pub fn midi_to_note(midi: f64) -> (String, i32) {
    let rounded = midi.round();
    let cents = ((midi - rounded) * 100.0).round() as i32;
    let pitch_class = (((rounded as i64 % 12) + 12) % 12) as usize;
    let octave = (rounded / 12.0).floor() as i64 - 1;
    (format!("{}{}", NOTE_NAMES[pitch_class], octave), cents)
}

/// 按弦点比例 `ratio` → 该位置的发声频率。
///
/// 与 `pitch::frequency_of` 同一套公式，只是入参形态不同：
/// 这里拿的是连续的 `ratio`（拖动时可以不在整徽上），那边拿的是「徽位 + 分位」。
fn board_frequency(
    string_index: u8,
    ratio: f64,
    hui: Option<u8>,
    kind: ToneType,
    ctx: PitchContext,
) -> Option<f64> {
    // `open_string_frequency` 的入参是 1..=7 的弦序
    let open = open_string_frequency(string_index + 1, ctx)?;
    match kind {
        ToneType::散 => Some(open),
        ToneType::泛 => {
            // 泛音必须知道是哪一徽（谐波次数由徽位定）——拖动中的连续位置没有徽位
            let h = hui?;
            let harmonic = harmonic_for_hui(h)?;
            Some(open * f64::from(harmonic))
        }
        ToneType::按 => {
            let active = 1.0 - ratio;
            if active > 0.0 {
                Some(open / active)
            } else {
                None
            }
        }
    }
}

fn make_dot(
    string_index: u8,
    hui: Option<u8>,
    kind: ToneType,
    ctx: PitchContext,
) -> Option<BoardDot> {
    let ratio = match hui {
        None => 0.0,
        Some(h) => hui_fraction(h, None)?,
    };
    let freq = board_frequency(string_index, ratio, hui, kind, ctx)?;
    let midi = freq_to_midi(freq, ctx.concert_pitch);
    let (note_name, cents) = midi_to_note(midi);
    Some(BoardDot {
        key: format!(
            "{}-{}-{}",
            tone_label(kind),
            string_index,
            hui.map_or_else(|| "散".to_string(), |h| h.to_string())
        ),
        kind,
        string_index,
        string_number: STRING_NUMERALS[string_index as usize].to_string(),
        hui,
        ratio,
        midi,
        cents,
        freq,
        note_name,
    })
}

/// 音色 → 用于 key 的中文标签（与前端 `BoardDot.key` 一致）。
fn tone_label(kind: ToneType) -> &'static str {
    match kind {
        ToneType::散 => "散",
        ToneType::按 => "按",
        ToneType::泛 => "泛",
    }
}

/// 整张琴上某一类音的落点：散音 7 个，按/泛音各 91 个（7 弦 × 13 徽）。
pub fn board_dots(kind: ToneType, ctx: PitchContext) -> Vec<BoardDot> {
    let mut out = Vec::new();
    for s in 0..7u8 {
        if kind == ToneType::散 {
            if let Some(d) = make_dot(s, None, ToneType::散, ctx) {
                out.push(d);
            }
            continue;
        }
        for hui in 1..=13u8 {
            if let Some(d) = make_dot(s, Some(hui), kind, ctx) {
                out.push(d);
            }
        }
    }
    out
}

/// 拖动时按连续位置取音：`ratio` 由横坐标给出，不吸附到整徽。
///
/// 这样「走手音」才是连续变化，而不是在十三个点上跳。
pub fn board_dot_at(
    string_index: u8,
    ratio: f64,
    kind: ToneType,
    ctx: PitchContext,
) -> Option<BoardDot> {
    let clamped = ratio.clamp(0.01, 0.95);
    let freq = board_frequency(string_index, clamped, None, kind, ctx)?;
    let midi = freq_to_midi(freq, ctx.concert_pitch);
    let (note_name, cents) = midi_to_note(midi);
    Some(BoardDot {
        key: format!("{}-{}-drag", tone_label(kind), string_index),
        kind,
        string_index,
        string_number: STRING_NUMERALS[string_index as usize].to_string(),
        hui: None,
        ratio: clamped,
        midi,
        cents,
        freq,
        note_name,
    })
}

// ──────────────────────────────────────────────
// JSON 桥接
// ──────────────────────────────────────────────

/// 输入 `{"kind":"按","tuning":"zhengdiao","concertPitch":440}`
/// 输出 `{"dots":[{"key":"按-0-1","kind":"按",...}]}`
pub fn board_dots_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Request {
        kind: String,
        #[serde(default)]
        tuning: Option<String>,
        #[serde(rename = "concertPitch", default)]
        concert_pitch: Option<f64>,
    }
    let req: Request =
        serde_json::from_str(input_json).map_err(|e| format!("请求体解析失败：{e}"))?;
    let kind = ToneType::parse(&req.kind)
        .ok_or_else(|| format!("未知音色：{}（可用：散 / 按 / 泛）", req.kind))?;
    let tuning = match req.tuning.as_deref() {
        Some(s) => parse_tuning(s).ok_or_else(|| format!("未知定弦：{s}"))?,
        None => PitchTuning::ZhengDiao,
    };
    let ctx = PitchContext {
        tuning,
        concert_pitch: req.concert_pitch.unwrap_or(CONCERT_PITCH_DEFAULT),
    };
    Ok(serde_json::json!({ "dots": board_dots(kind, ctx) }).to_string())
}

/// 输入 `{"stringIndex":3,"ratio":0.42,"kind":"按","tuning":"zhengdiao","concertPitch":440}`
/// 输出 `{"dot":{...}}`；算不出时 `{"dot":null}`。
pub fn board_dot_at_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Request {
        #[serde(rename = "stringIndex")]
        string_index: u8,
        ratio: f64,
        kind: String,
        #[serde(default)]
        tuning: Option<String>,
        #[serde(rename = "concertPitch", default)]
        concert_pitch: Option<f64>,
    }
    let req: Request =
        serde_json::from_str(input_json).map_err(|e| format!("请求体解析失败：{e}"))?;
    if req.string_index > 6 {
        return Err(format!("弦下标越界：{}（应为 0–6）", req.string_index));
    }
    let kind = ToneType::parse(&req.kind)
        .ok_or_else(|| format!("未知音色：{}（可用：散 / 按 / 泛）", req.kind))?;
    let tuning = match req.tuning.as_deref() {
        Some(s) => parse_tuning(s).ok_or_else(|| format!("未知定弦：{s}"))?,
        None => PitchTuning::ZhengDiao,
    };
    let ctx = PitchContext {
        tuning,
        concert_pitch: req.concert_pitch.unwrap_or(CONCERT_PITCH_DEFAULT),
    };
    Ok(
        serde_json::json!({ "dot": board_dot_at(req.string_index, req.ratio, kind, ctx) })
            .to_string(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ctx() -> PitchContext {
        PitchContext::default()
    }

    #[test]
    fn scattered_has_seven_dots_and_pressed_has_ninety_one() {
        assert_eq!(board_dots(ToneType::散, ctx()).len(), 7);
        assert_eq!(board_dots(ToneType::按, ctx()).len(), 91);
        assert_eq!(board_dots(ToneType::泛, ctx()).len(), 91);
    }

    #[test]
    fn seventh_hui_is_exactly_one_octave_up() {
        // 七徽 p = 1/2，按音频率 = 空弦 / (1 − 1/2) = 2 × 空弦
        let dots = board_dots(ToneType::按, ctx());
        let one_string = dots
            .iter()
            .find(|d| d.string_index == 0 && d.hui == Some(7))
            .expect("一弦七徽必须存在");
        // 正调一弦 C2 = 65.406 Hz
        assert!(
            (one_string.freq - 130.81).abs() < 0.02,
            "一弦七徽应为 C3 ≈ 130.81 Hz，实际 {}",
            one_string.freq
        );
        assert_eq!(one_string.note_name, "C3");
    }

    #[test]
    fn harmonic_at_hui_seven_is_two_times_open() {
        // 七徽泛音 = 2 次谐波
        let dots = board_dots(ToneType::泛, ctx());
        let d = dots
            .iter()
            .find(|x| x.string_index == 0 && x.hui == Some(7))
            .unwrap();
        let open = open_string_frequency(1, ctx()).unwrap();
        assert!((d.freq - open * 2.0).abs() < 1e-9);
    }

    #[test]
    fn keys_are_stable_and_unique() {
        for kind in [ToneType::散, ToneType::按, ToneType::泛] {
            let dots = board_dots(kind, ctx());
            let mut keys: Vec<&str> = dots.iter().map(|d| d.key.as_str()).collect();
            keys.sort_unstable();
            let before = keys.len();
            keys.dedup();
            assert_eq!(before, keys.len(), "{kind:?} 的 key 有重复");
        }
    }

    #[test]
    fn board_dot_at_clamps_and_returns_continuous_position() {
        let d = board_dot_at(0, 0.0, ToneType::按, ctx()).expect("下限应可算");
        assert!((d.ratio - 0.01).abs() < 1e-9, "应夹到 0.01");
        let d = board_dot_at(0, 5.0, ToneType::按, ctx()).expect("上限应可算");
        assert!((d.ratio - 0.95).abs() < 1e-9, "应夹到 0.95");
    }

    #[test]
    fn json_bridge_roundtrip() {
        let out = board_dots_json(r#"{"kind":"散","tuning":"zhengdiao","concertPitch":440}"#)
            .expect("散音应可算");
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["dots"].as_array().unwrap().len(), 7);

        let out = board_dot_at_json(
            r#"{"stringIndex":0,"ratio":0.5,"kind":"按","tuning":"zhengdiao","concertPitch":440}"#,
        )
        .expect("连续位置应可算");
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert!(v["dot"].is_object());
        assert_eq!(v["dot"]["noteName"], "C3");
    }

    #[test]
    fn json_bridge_rejects_bad_input() {
        assert!(board_dots_json(r#"{"kind":"不存在的音色"}"#).is_err());
        assert!(board_dots_json(r#"{"kind":"散","tuning":"不存在的调"}"#).is_err());
        assert!(board_dot_at_json(r#"{"stringIndex":9,"ratio":0.5,"kind":"按"}"#).is_err());
    }

    #[test]
    fn external_tunings_shift_open_strings() {
        // 清商调紧二弦：二弦（下标 1）散音应比正调高半音
        let zheng = board_dots(
            ToneType::散,
            PitchContext {
                tuning: PitchTuning::ZhengDiao,
                ..ctx()
            },
        );
        let qs = board_dots(
            ToneType::散,
            PitchContext {
                tuning: PitchTuning::QingShang,
                ..ctx()
            },
        );
        let a = zheng.iter().find(|d| d.string_index == 1).unwrap();
        let b = qs.iter().find(|d| d.string_index == 1).unwrap();
        let ratio = b.freq / a.freq;
        assert!(
            (ratio - 2f64.powf(1.0 / 12.0)).abs() < 1e-9,
            "清商二弦应为正调的半音之上，比值 {ratio}"
        );
    }

    #[test]
    fn midi_to_note_matches_known_pitches() {
        assert_eq!(midi_to_note(60.0), ("C4".to_string(), 0));
        assert_eq!(midi_to_note(69.0), ("A4".to_string(), 0));
        // 69.5 → 四舍五入到 70（B♭4），偏差 -50 音分
        let (name, cents) = midi_to_note(69.5);
        assert_eq!(name, "B♭4");
        assert_eq!(cents, -50);
    }

    proptest::proptest! {
        /// 频率翻倍 = MIDI +12（一个八度），任意正频率成立。
        #[test]
        fn octave_doubling_adds_twelve_midi(freq in 20.0f64..8000.0) {
            let diff = freq_to_midi(freq * 2.0, 440.0) - freq_to_midi(freq, 440.0);
            proptest::prop_assert!((diff - 12.0).abs() < 1e-9, "diff={diff}");
        }

        /// 音分偏差永远落在 [-50, 50]，不会显示出「+73 音分」这种假音名。
        #[test]
        fn cents_always_within_half_semitone(midi in 0.0f64..127.0) {
            let (_, cents) = midi_to_note(midi);
            proptest::prop_assert!((-50..=50).contains(&cents), "cents={cents}");
        }

        /// 拖动位置任意越界都夹进 [0.01, 0.95]，且按音频率随 ratio 单调不减、
        /// 恒不低于空弦（按弦只会升调）。
        #[test]
        fn drag_ratio_clamped_and_freq_monotonic(
            string_index in 0u8..7,
            r1 in -5.0f64..5.0,
            r2 in -5.0f64..5.0,
        ) {
            let (lo, hi) = if r1 <= r2 { (r1, r2) } else { (r2, r1) };
            let a = board_dot_at(string_index, lo, ToneType::按, ctx()).unwrap();
            let b = board_dot_at(string_index, hi, ToneType::按, ctx()).unwrap();
            proptest::prop_assert!((0.01..=0.95).contains(&a.ratio));
            proptest::prop_assert!((0.01..=0.95).contains(&b.ratio));
            proptest::prop_assert!(b.freq >= a.freq, "{} < {}", b.freq, a.freq);
            let open = open_string_frequency(string_index + 1, ctx()).unwrap();
            proptest::prop_assert!(a.freq >= open);
        }
    }
}
