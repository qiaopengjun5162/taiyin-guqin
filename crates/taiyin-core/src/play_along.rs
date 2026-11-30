//! 跟弹评分 —— 把「谱上要求弹的」与「实际听到的」对上，判哪里准、哪里错。
//!
//! # 为什么在核心里（2026-11-30 从 `apps/web/src/lib/play-along.ts` 迁入）
//!
//! 这个模块里的每一个常数都是**评分标准**，不是实现细节：
//!
//! - `tolerance_cents = 50`：古琴按音常带微分，卡 50 已接近「调音器级」
//! - `slide_tolerance_cents = 250`：带绰/注的音音高本来就在滑，卡死等于判它错
//! - `wrong_cents = 900`：超过这个当「按错徽位/错弦」，而不是「没调准」
//! - `pass_ratio = 0.8` / `max_missed = 2`：整句十来个音，漏一两个是手滑，不是不会
//!
//! 这些数放在前端时，改一个数不会有人知道它同时是「产品对用户的标准」。
//! 放在核心里，它们至少和算法待在一起，改的时候能看到旁边写着为什么。
//!
//! # 两条容易错、错了用户会莫名不及格的规则
//!
//! 1. **静默音不参与判定**。休止符与没标简谱的音本来就不该有声音，
//!    把它们算成「漏弹」，用户会在明明弹对的地方挂科。
//! 2. **配对窗口跟着时值走**（`duration * 0.5`，钳在 0.15–0.6 秒）。
//!    固定窗口会让连续十六分音符互相重叠，配出的对是随机的。

use serde::{Deserialize, Serialize};

/// 从采样里切出来的一个音。
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct DetectedNote {
    /// 起音时刻（秒）。
    pub start: f64,
    /// 代表音高（该音有效帧的中位数）。
    pub freq: f64,
    /// 持续时长（秒）。
    pub duration: f64,
}

/// 谱上要求弹的一个音。
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct ExpectedNote {
    /// 在原始音符数组里的下标，用来回指谱面。
    pub index: usize,
    /// 预期起音时刻（秒，相对句首）。
    pub start: f64,
    pub duration: f64,
    pub freq: f64,
    /// 该音带绰/注：音高本来就在滑，不能按固定音分卡它。
    pub slide: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Verdict {
    Ok,
    Sharp,
    Flat,
    Wrong,
    Missed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct JudgedNote {
    pub expected: ExpectedNote,
    pub detected: Option<DetectedNote>,
    /// 偏差音分，正=偏高，负=偏低；没检出为 `None`。
    pub cents: Option<f64>,
    /// 起音时刻偏差（秒），正=晚了；没检出为 `None`。
    #[serde(rename = "onsetOffset")]
    pub onset_offset: Option<f64>,
    pub verdict: Verdict,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct JudgeResult {
    pub notes: Vec<JudgedNote>,
    /// 配对上的音数。
    pub matched: usize,
    /// 谱上有、没听见的。
    pub missed: usize,
    /// 听见了但谱上没要求（重复拨弦、试音）。
    pub extra: usize,
    /// 弹准的比例，分母是**全部期望音**——漏掉的算没弹对。
    #[serde(rename = "pitchOkRatio")]
    pub pitch_ok_ratio: f64,
    /// 整段相对拍子的中位偏移（秒），正=整体偏晚。
    pub offset: f64,
    pub passed: bool,
    /// 一句可以直接显示给人看的话。
    pub summary: String,
}

/// 评分标准。**这些数是产品对「弹得怎么样」的定义**，不是实现细节。
#[derive(Debug, Clone, Copy)]
pub struct JudgeOptions {
    /// 音准容差（音分）。古琴按音常带微分，卡 50 已接近「调音器级」。
    pub tolerance_cents: f64,
    /// 带绰/注的音放宽到这么多：它本来就在滑，卡死等于判它错。
    pub slide_tolerance_cents: f64,
    /// 偏差超过这个就当按错徽位/错弦，而不是「没调准」。
    pub wrong_cents: f64,
    /// 通过线：弹准的比例。
    pub pass_ratio: f64,
    /// 允许漏几个音。整句十来个音，漏一两个是手滑，不是不会。
    pub max_missed: usize,
    /// 全局对齐的最大校正量（秒）。超过说明不是「晚了一点」，是真的弹错了。
    pub max_offset_seconds: f64,
}

impl Default for JudgeOptions {
    fn default() -> Self {
        Self {
            tolerance_cents: 50.0,
            slide_tolerance_cents: 250.0,
            wrong_cents: 900.0,
            pass_ratio: 0.8,
            max_missed: 2,
            max_offset_seconds: 0.5,
        }
    }
}

/// 采样流切分参数。
#[derive(Debug, Clone, Copy)]
pub struct SegmentOptions {
    /// 相关系数下限，低于此值当噪声。
    pub min_clarity: f64,
    /// 低于此 RMS 当静音。
    pub min_rms: f64,
    /// 相对前一有效帧涨这么多倍，算一次新的拨弦。
    pub onset_ratio: f64,
    /// 绝对增量下限：极弱的地方 1.6 倍可能只是抖动。
    pub onset_delta: f64,
    /// 断续超过这么久，这个音就结束了。
    pub gap_seconds: f64,
    /// 太短的段当杂音丢掉（指甲刮弦、椅子响）。
    pub min_duration_seconds: f64,
    /// 两个音的起点至少隔这么久，防止音量抖动被切成一串碎音。
    pub min_note_seconds: f64,
}

impl Default for SegmentOptions {
    fn default() -> Self {
        Self {
            min_clarity: 0.55,
            min_rms: 0.004,
            onset_ratio: 1.6,
            onset_delta: 0.004,
            gap_seconds: 0.12,
            min_duration_seconds: 0.05,
            min_note_seconds: 0.07,
        }
    }
}

/// 一帧采样。
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct PitchSample {
    pub t: f64,
    pub freq: Option<f64>,
    pub clarity: f64,
    pub rms: f64,
}

fn median(values: &mut [f64]) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    values.sort_by(|a, b| a.partial_cmp(b).expect("no NaN in pitch medians"));
    let mid = values.len() / 2;
    if values.len().is_multiple_of(2) {
        (values[mid - 1] + values[mid]) / 2.0
    } else {
        values[mid]
    }
}

/// 把采样流切成一个个音。
///
/// 只用音量台阶与静音断续两种信号，不看音高跳变——同弦上相邻两徽只差
/// 一百音分，按音高切会把它们误判成两个音；而每次拨弦的音量台阶一定存在。
pub fn segment_notes(samples: &[PitchSample], opt: SegmentOptions) -> Vec<DetectedNote> {
    let mut out = Vec::new();
    let mut current: Option<Current> = None;

    fn flush(current: &mut Option<Current>, out: &mut Vec<DetectedNote>, opt: SegmentOptions) {
        if let Some(c) = current.take()
            && c.last_t - c.start >= opt.min_duration_seconds
            && !c.freqs.is_empty()
        {
            let mut freqs = c.freqs;
            out.push(DetectedNote {
                start: c.start,
                freq: median(&mut freqs),
                duration: c.last_t - c.start,
            });
        }
    }

    let mut last_rms = 0.0f64;

    for sample in samples {
        let Some(freq) = sample.freq else {
            if let Some(c) = &current
                && sample.t - c.last_t > opt.gap_seconds
            {
                flush(&mut current, &mut out, opt);
            }
            continue;
        };
        if sample.clarity < opt.min_clarity || sample.rms < opt.min_rms {
            if let Some(c) = &current
                && sample.t - c.last_t > opt.gap_seconds
            {
                flush(&mut current, &mut out, opt);
            }
            continue;
        }

        if let Some(c) = &current {
            let gap = sample.t - c.last_t;
            let stepped = sample.rms >= last_rms * opt.onset_ratio
                && sample.rms - last_rms >= opt.onset_delta;
            let separated = sample.t - c.start >= opt.min_note_seconds;
            if gap > opt.gap_seconds || (stepped && separated) {
                flush(&mut current, &mut out, opt);
            }
        }

        let c = current.get_or_insert_with(|| Current {
            start: sample.t,
            freqs: Vec::new(),
            last_t: sample.t,
        });
        c.freqs.push(freq);
        c.last_t = sample.t;
        last_rms = sample.rms;
    }
    flush(&mut current, &mut out, opt);

    out
}

struct Current {
    start: f64,
    freqs: Vec<f64>,
    last_t: f64,
}

/// 两个频率之间的音分差。
pub fn cents_between(freq: f64, reference: f64) -> f64 {
    if freq <= 0.0 || reference <= 0.0 {
        return 0.0;
    }
    1200.0 * (freq / reference).log2()
}

struct Pairing {
    pairs: Vec<(ExpectedNote, Option<DetectedNote>)>,
}

/// 把期望音与实际听到的音一一配对。
///
/// `shift` 会把整段期望音轴的起点往后挪，用于校正「整体晚了一点」。
/// 配对时要求单调：后一个期望音不能被配到前一个已用掉的实际音上，
/// 否则一次手滑会让后面整段错位。
fn pair(expected: &[ExpectedNote], detected: &[DetectedNote], shift: f64) -> Pairing {
    let mut used = vec![false; detected.len()];
    let mut pairs = Vec::with_capacity(expected.len());

    for note in expected {
        let target = note.start + shift;
        // 窗口跟着时值走：长音允许偏得多一点，短音严一些；但有上下限，
        // 否则连续十六分音符的窗口会互相重叠，配出的对是随机的。
        let window = (note.duration * 0.5).clamp(0.15, 0.6);
        let mut best: Option<usize> = None;
        let mut best_dist = f64::INFINITY;
        for (i, d) in detected.iter().enumerate() {
            if used[i] {
                continue;
            }
            let dist = (d.start - target).abs();
            if dist <= window && dist < best_dist {
                best = Some(i);
                best_dist = dist;
            }
        }
        if let Some(i) = best {
            used[i] = true;
        }
        pairs.push((*note, best.map(|i| detected[i])));
    }

    Pairing { pairs }
}

/// 用第一次配对的中位偏差估计「整体晚/早了多少」。
fn estimate_offset(pairs: &[(ExpectedNote, Option<DetectedNote>)]) -> f64 {
    let mut deltas: Vec<f64> = pairs
        .iter()
        .filter_map(|(e, d)| d.map(|d| d.start - e.start))
        .collect();
    median(&mut deltas)
}

fn verdict_label(v: Verdict) -> &'static str {
    match v {
        Verdict::Ok => "ok",
        Verdict::Sharp => "sharp",
        Verdict::Flat => "flat",
        Verdict::Wrong => "wrong",
        Verdict::Missed => "missed",
    }
}

fn describe(
    notes: &[JudgedNote],
    matched: usize,
    missed: usize,
    extra: usize,
    offset: f64,
    passed: bool,
    opt: JudgeOptions,
) -> String {
    if matched == 0 {
        return if missed > 0 {
            format!("这一段没听到声音（应弹 {missed} 个音）。检查麦克风或靠近一些。")
        } else if extra > 0 {
            format!("听到 {extra} 声，但谱上这一段没有音——像在试音。")
        } else {
            "没有可判定的内容。".to_string()
        };
    }

    let total = notes.len();
    let ok = notes.iter().filter(|n| n.verdict == Verdict::Ok).count();
    let sharp = notes.iter().filter(|n| n.verdict == Verdict::Sharp).count();
    let flat = notes.iter().filter(|n| n.verdict == Verdict::Flat).count();
    let wrong = notes.iter().filter(|n| n.verdict == Verdict::Wrong).count();

    let mut parts = vec![format!("{ok}/{total} 个音准")];
    if missed > 0 {
        parts.push(format!("漏 {missed} 个"));
    }
    if extra > 0 {
        parts.push(format!("多 {extra} 声"));
    }
    if wrong > 0 {
        parts.push(format!("{wrong} 个按错位置"));
    } else if sharp > 0 || flat > 0 {
        let mut tilt = Vec::new();
        if sharp > 0 {
            tilt.push(format!("{sharp} 个偏高"));
        }
        if flat > 0 {
            tilt.push(format!("{flat} 个偏低"));
        }
        parts.push(tilt.join("、"));
    }
    if offset.abs() > 0.05 {
        parts.push(format!(
            "整体{} {:.0} 毫秒",
            if offset > 0.0 { "偏晚" } else { "偏早" },
            offset.abs() * 1000.0
        ));
    }
    parts.push(if passed {
        "算过了".to_string()
    } else {
        format!("差一点（要 {}% 准）", (opt.pass_ratio * 100.0).round())
    });

    let _ = opt.tolerance_cents;
    let _ = verdict_label(Verdict::Ok);
    parts.join(" · ")
}

/// 判定一次跟弹。
pub fn judge_take(
    expected: &[ExpectedNote],
    detected: &[DetectedNote],
    opt: JudgeOptions,
) -> JudgeResult {
    if expected.is_empty() {
        return JudgeResult {
            notes: Vec::new(),
            matched: 0,
            missed: 0,
            extra: detected.len(),
            pitch_ok_ratio: 0.0,
            offset: 0.0,
            passed: false,
            summary: describe(&[], 0, 0, detected.len(), 0.0, false, opt),
        };
    }

    let first = pair(expected, detected, 0.0);
    let raw_offset = estimate_offset(&first.pairs);
    let shift = if raw_offset.abs() > 0.05 && raw_offset.abs() <= opt.max_offset_seconds {
        raw_offset
    } else {
        0.0
    };
    let final_pairs = if shift == 0.0 {
        first
    } else {
        pair(expected, detected, shift)
    };

    let mut matched = 0usize;
    let mut missed = 0usize;
    let mut ok = 0usize;

    let notes: Vec<JudgedNote> = final_pairs
        .pairs
        .iter()
        .map(|(e, d)| match d {
            None => {
                missed += 1;
                JudgedNote {
                    expected: *e,
                    detected: None,
                    cents: None,
                    onset_offset: None,
                    verdict: Verdict::Missed,
                }
            }
            Some(d) => {
                matched += 1;
                let cents = cents_between(d.freq, e.freq);
                let tolerance = if e.slide {
                    opt.slide_tolerance_cents
                } else {
                    opt.tolerance_cents
                };
                let verdict = if cents.abs() >= opt.wrong_cents {
                    Verdict::Wrong
                } else if cents.abs() <= tolerance {
                    Verdict::Ok
                } else if cents > 0.0 {
                    Verdict::Sharp
                } else {
                    Verdict::Flat
                };
                if verdict == Verdict::Ok {
                    ok += 1;
                }
                JudgedNote {
                    expected: *e,
                    detected: Some(*d),
                    cents: Some(cents),
                    onset_offset: Some(d.start - (e.start + shift)),
                    verdict,
                }
            }
        })
        .collect();

    let extra = detected.len().saturating_sub(matched);
    let pitch_ok_ratio = ok as f64 / expected.len() as f64;
    let passed = pitch_ok_ratio >= opt.pass_ratio && missed <= opt.max_missed;

    let summary = describe(&notes, matched, missed, extra, shift, passed, opt);
    JudgeResult {
        notes,
        matched,
        missed,
        extra,
        pitch_ok_ratio,
        offset: shift,
        passed,
        summary,
    }
}

// ──────────────────────────────────────────────
// JSON 桥接
// ──────────────────────────────────────────────

/// 输入 `{"samples":[...],"segment":{...}}` → 输出 `{"notes":[...]}`
pub fn segment_notes_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Request {
        samples: Vec<PitchSample>,
        #[serde(default)]
        segment: Option<SegmentOverrides>,
    }
    let req: Request =
        serde_json::from_str(input_json).map_err(|e| format!("请求体解析失败：{e}"))?;
    let mut opt = SegmentOptions::default();
    if let Some(o) = req.segment {
        if let Some(v) = o.min_clarity {
            opt.min_clarity = v;
        }
        if let Some(v) = o.min_rms {
            opt.min_rms = v;
        }
        if let Some(v) = o.onset_ratio {
            opt.onset_ratio = v;
        }
        if let Some(v) = o.onset_delta {
            opt.onset_delta = v;
        }
        if let Some(v) = o.gap_seconds {
            opt.gap_seconds = v;
        }
        if let Some(v) = o.min_duration_seconds {
            opt.min_duration_seconds = v;
        }
        if let Some(v) = o.min_note_seconds {
            opt.min_note_seconds = v;
        }
    }
    let notes = segment_notes(&req.samples, opt);
    Ok(serde_json::json!({ "notes": notes }).to_string())
}

#[derive(Debug, Default, Deserialize)]
struct SegmentOverrides {
    #[serde(rename = "minClarity", default)]
    min_clarity: Option<f64>,
    #[serde(rename = "minRms", default)]
    min_rms: Option<f64>,
    #[serde(rename = "onsetRatio", default)]
    onset_ratio: Option<f64>,
    #[serde(rename = "onsetDelta", default)]
    onset_delta: Option<f64>,
    #[serde(rename = "gapSeconds", default)]
    gap_seconds: Option<f64>,
    #[serde(rename = "minDurationSeconds", default)]
    min_duration_seconds: Option<f64>,
    #[serde(rename = "minNoteSeconds", default)]
    min_note_seconds: Option<f64>,
}

/// 输入 `{"expected":[...],"detected":[...],"options":{...}}` → 输出 `JudgeResult`
pub fn judge_take_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Request {
        expected: Vec<ExpectedNote>,
        detected: Vec<DetectedNote>,
        #[serde(default)]
        options: Option<JudgeOverrides>,
    }
    let req: Request =
        serde_json::from_str(input_json).map_err(|e| format!("请求体解析失败：{e}"))?;
    let mut opt = JudgeOptions::default();
    if let Some(o) = req.options {
        if let Some(v) = o.tolerance_cents {
            opt.tolerance_cents = v;
        }
        if let Some(v) = o.slide_tolerance_cents {
            opt.slide_tolerance_cents = v;
        }
        if let Some(v) = o.wrong_cents {
            opt.wrong_cents = v;
        }
        if let Some(v) = o.pass_ratio {
            opt.pass_ratio = v;
        }
        if let Some(v) = o.max_missed {
            opt.max_missed = v;
        }
        if let Some(v) = o.max_offset_seconds {
            opt.max_offset_seconds = v;
        }
    }
    let r = judge_take(&req.expected, &req.detected, opt);
    serde_json::to_string(&r).map_err(|e| e.to_string())
}

#[derive(Debug, Default, Deserialize)]
struct JudgeOverrides {
    #[serde(rename = "toleranceCents", default)]
    tolerance_cents: Option<f64>,
    #[serde(rename = "slideToleranceCents", default)]
    slide_tolerance_cents: Option<f64>,
    #[serde(rename = "wrongCents", default)]
    wrong_cents: Option<f64>,
    #[serde(rename = "passRatio", default)]
    pass_ratio: Option<f64>,
    #[serde(rename = "maxMissed", default)]
    max_missed: Option<usize>,
    #[serde(rename = "maxOffsetSeconds", default)]
    max_offset_seconds: Option<f64>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(t: f64, freq: Option<f64>, rms: f64) -> PitchSample {
        PitchSample {
            t,
            freq,
            clarity: 0.95,
            rms,
        }
    }

    fn expected(index: usize, start: f64, freq: f64) -> ExpectedNote {
        ExpectedNote {
            index,
            start,
            duration: 0.6,
            freq,
            slide: false,
        }
    }

    #[test]
    fn cents_math_is_octave_aware() {
        assert!((cents_between(880.0, 440.0) - 1200.0).abs() < 1e-6);
        assert!((cents_between(440.0, 880.0) + 1200.0).abs() < 1e-6);
        assert_eq!(cents_between(0.0, 440.0), 0.0);
        assert_eq!(cents_between(440.0, 0.0), 0.0);
    }

    #[test]
    fn segmentation_finds_two_plucks() {
        // 两段各 5 帧，中间静音够久
        let mut samples = Vec::new();
        for i in 0..5 {
            samples.push(sample(i as f64 * 0.02, Some(220.0), 0.1));
        }
        for i in 5..10 {
            samples.push(sample(i as f64 * 0.02, None, 0.0));
        }
        for i in 10..15 {
            samples.push(sample(i as f64 * 0.02, Some(220.0), 0.1));
        }
        let notes = segment_notes(&samples, SegmentOptions::default());
        assert_eq!(notes.len(), 2, "音乐句应切成两段");
        assert!(notes.iter().all(|n| (n.freq - 220.0).abs() < 1e-9));
    }

    #[test]
    fn segmentation_drops_too_short_segments() {
        // 只 1 帧（20ms），低于 min_duration 50ms
        let samples = vec![sample(0.0, Some(220.0), 0.1), sample(0.02, None, 0.0)];
        let notes = segment_notes(&samples, SegmentOptions::default());
        assert!(notes.is_empty(), "过短的段应被当杂音丢掉");
    }

    #[test]
    fn segmentation_ignores_low_clarity() {
        let mut samples = Vec::new();
        for i in 0..10 {
            let mut s = sample(i as f64 * 0.02, Some(220.0), 0.1);
            s.clarity = 0.1; // 低于 0.55
            samples.push(s);
        }
        assert!(segment_notes(&samples, SegmentOptions::default()).is_empty());
    }

    #[test]
    fn perfect_take_passes() {
        let exp = vec![expected(0, 0.0, 220.0), expected(1, 0.6, 247.0)];
        let det = vec![
            DetectedNote {
                start: 0.0,
                freq: 220.0,
                duration: 0.5,
            },
            DetectedNote {
                start: 0.6,
                freq: 247.0,
                duration: 0.5,
            },
        ];
        let r = judge_take(&exp, &det, JudgeOptions::default());
        assert_eq!(r.matched, 2);
        assert_eq!(r.missed, 0);
        assert!(r.passed);
        assert!((r.pitch_ok_ratio - 1.0).abs() < 1e-9);
    }

    #[test]
    fn slightly_sharp_is_flagged_not_wrong() {
        let exp = vec![expected(0, 0.0, 220.0)];
        // 高了 100 音分：超过 50 容差，但远小于 900 的「按错」
        let det = vec![DetectedNote {
            start: 0.0,
            freq: 220.0 * 2f64.powf(100.0 / 1200.0),
            duration: 0.5,
        }];
        let r = judge_take(&exp, &det, JudgeOptions::default());
        assert_eq!(r.notes[0].verdict, Verdict::Sharp);
        assert!(!r.passed, "1/1 准但比例 0 < 0.8");
    }

    #[test]
    fn far_off_is_wrong_not_sharp() {
        let exp = vec![expected(0, 0.0, 220.0)];
        // 高 1000 音分，超过 wrong_cents 900
        let det = vec![DetectedNote {
            start: 0.0,
            freq: 220.0 * 2f64.powf(1000.0 / 1200.0),
            duration: 0.5,
        }];
        let r = judge_take(&exp, &det, JudgeOptions::default());
        assert_eq!(r.notes[0].verdict, Verdict::Wrong);
    }

    #[test]
    fn slide_note_gets_wider_tolerance() {
        let mut e = expected(0, 0.0, 220.0);
        e.slide = true;
        // 高 200 音分：普通容差 50 会判 sharp，滑音容差 250 判 ok
        let det = vec![DetectedNote {
            start: 0.0,
            freq: 220.0 * 2f64.powf(200.0 / 1200.0),
            duration: 0.5,
        }];
        let r = judge_take(&[e], &det, JudgeOptions::default());
        assert_eq!(r.notes[0].verdict, Verdict::Ok, "滑音应放宽容差");
    }

    #[test]
    fn missing_notes_count_as_missed() {
        let exp = vec![expected(0, 0.0, 220.0), expected(1, 0.6, 247.0)];
        let det = vec![DetectedNote {
            start: 0.0,
            freq: 220.0,
            duration: 0.5,
        }];
        let r = judge_take(&exp, &det, JudgeOptions::default());
        assert_eq!(r.missed, 1);
        assert_eq!(r.notes[1].verdict, Verdict::Missed);
        // 1/2 = 0.5 < 0.8
        assert!(!r.passed);
    }

    #[test]
    fn extra_notes_are_reported() {
        let exp = vec![expected(0, 0.0, 220.0)];
        let det = vec![
            DetectedNote {
                start: 0.0,
                freq: 220.0,
                duration: 0.5,
            },
            DetectedNote {
                start: 3.0,
                freq: 300.0,
                duration: 0.5,
            },
        ];
        let r = judge_take(&exp, &det, JudgeOptions::default());
        assert_eq!(r.extra, 1);
    }

    #[test]
    fn global_lateness_is_corrected() {
        // 整段晚 0.1 秒：应被 shift 校正，而不是全判成配对不上
        let exp = vec![expected(0, 0.0, 220.0), expected(1, 0.6, 247.0)];
        let det = vec![
            DetectedNote {
                start: 0.1,
                freq: 220.0,
                duration: 0.5,
            },
            DetectedNote {
                start: 0.7,
                freq: 247.0,
                duration: 0.5,
            },
        ];
        let r = judge_take(&exp, &det, JudgeOptions::default());
        assert_eq!(r.matched, 2, "应校正整体偏移后全部配上");
        assert!((r.offset - 0.1).abs() < 1e-6, "offset 应为 0.1s");
    }

    #[test]
    fn huge_offset_is_not_applied() {
        // 晚 2 秒，超过 max_offset 0.5 → 不校正，全部配不上
        let exp = vec![expected(0, 0.0, 220.0)];
        let det = vec![DetectedNote {
            start: 2.0,
            freq: 220.0,
            duration: 0.5,
        }];
        let r = judge_take(&exp, &det, JudgeOptions::default());
        assert_eq!(r.offset, 0.0, "超限的偏移不该被应用");
        assert_eq!(r.missed, 1);
    }

    #[test]
    fn empty_expected_reports_extra() {
        let r = judge_take(
            &[],
            &[DetectedNote {
                start: 0.0,
                freq: 220.0,
                duration: 0.5,
            }],
            JudgeOptions::default(),
        );
        assert_eq!(r.extra, 1);
        assert!(!r.passed);
        assert!(r.summary.contains("试音"));
    }

    #[test]
    fn json_bridge_roundtrip() {
        let json = serde_json::json!({
            "expected": [{"index":0,"start":0.0,"duration":0.6,"freq":220.0,"slide":false}],
            "detected": [{"start":0.0,"freq":220.0,"duration":0.5}],
        })
        .to_string();
        let out = judge_take_json(&json).expect("应可判定");
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["matched"], 1);
        assert_eq!(v["passed"], true);
    }

    #[test]
    fn segment_json_bridge() {
        // 4 帧 × 20ms = 60ms，过 min_duration 50ms。
        // 3 帧只有 40ms 会被当杂音丢掉——那是**正确行为**，别改实现去迁就。
        let json = serde_json::json!({
            "samples": [
                {"t":0.0,"freq":220.0,"clarity":0.95,"rms":0.1},
                {"t":0.02,"freq":220.0,"clarity":0.95,"rms":0.1},
                {"t":0.04,"freq":220.0,"clarity":0.95,"rms":0.1},
                {"t":0.06,"freq":220.0,"clarity":0.95,"rms":0.1},
            ]
        })
        .to_string();
        let out = segment_notes_json(&json).expect("应可切分");
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["notes"].as_array().unwrap().len(), 1);
    }
}
