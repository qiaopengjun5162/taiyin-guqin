//! 徽分按音分析 —— 特殊徽分**不自动校正**。
//!
//! # 出处与立场
//!
//! 杨威锐《古琴徽分记谱法所记录按音的准确性研究》（《音乐文化研究》
//! 2026 年第 2 期）：七徽七分、八徽三分这类不符合五度相生律的「特殊」
//! 徽分，过去常被当作张力误差或抄刻讹误加以「校正」；论文的结论是
//! 徽分记录总体准确，特殊徽分更可能是琴律自由取音（自然律取向、
//! 流派审美），打谱时不应主观校正为某种律制的音位，应先排除
//! 计算约分、定弦混淆等误差可能，再结合旋律与文献解读。
//!
//! 本模块把这条结论落成数据契约，三件事：
//!
//! 1. **不自动校正**：分析只报告偏差与可能解释，`suggested_correction`
//!    恒为 `None`，原徽分原样保留在报告里。任何「吸附到最近律制音位」
//!    的逻辑都不许进核心——那等于替古人改谱。
//! 2. **钢 / 丝弦张力提示**：按弦下压改变张力，钢弦延伸率小、张力
//!    变化明显，按音位置偏差更可感知；丝弦延伸率大、张力变化小，
//!    记录与徽分大体吻合。报告按弦材给出提示，未知弦材明说未知。
//! 3. **定弦混淆检测**：同一绝对音高，若换一种定弦恰好落在整徽 /
//!    常用分（0、3、6、8 分）上，而当前定弦下是非典型徽分，提示
//!    「可能记的是另一种定弦」，列出候选定弦——只提示，不改谱。
//!
//! 另外报告徽分约分本身的量化不确定度：徽分只记到「分」（0.1 徽），
//! 半个分位的取整在中上准可超过 ±10 音分的人耳同一性宽容度，
//! 这部分偏差是记谱精度问题，不是取音问题，两者要分开看。

use serde::{Deserialize, Serialize};

use crate::pitch::{PitchTuning, hui_fraction};

/// 人耳同一性音准宽容度（音分），论文引 ±10 音分。
pub const PITCH_IDENTITY_TOLERANCE_CENTS: f64 = 10.0;

/// 常用分位（整徽、3、6、8 分）——谱面最常见的徽分取值。
const COMMON_FEN: [f64; 4] = [0.0, 0.3, 0.6, 0.8];

/// 琴弦材质——决定按弦张力变化的量级。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StringMaterial {
    /// 钢弦（钢丝 / 尼龙缠钢）：延伸率小，按压张力变化明显。
    Steel,
    /// 丝弦：延伸率大，按压张力变化小。
    Silk,
    /// 未知——报告里明说，不猜。
    #[default]
    Unknown,
}

/// 一次徽分分析的输入：弦序 + 徽位/分 + 定弦 + 弦材。
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct HuifenQuery {
    /// 弦序 1..=7。
    pub string_number: u8,
    /// 徽位 1..=13。
    pub hui: u8,
    /// 分位比例（七分 = 0.7）；`None` 按整徽。
    pub fen_fraction: Option<f64>,
    pub tuning: PitchTuning,
    #[serde(default)]
    pub material: StringMaterial,
}

/// 定弦混淆候选：换这种定弦，同一音高落在哪个徽分上。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TuningConfusionCandidate {
    pub tuning: PitchTuning,
    /// 该定弦下等音高的分位比例（同徽内）。
    pub equivalent_fen_fraction: f64,
}

/// 徽分分析报告。原徽分原样回显，永不给出校正值。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HuifenReport {
    /// 原样保留的徽位——分析不改谱。
    pub hui: u8,
    /// 原样保留的分位比例。
    pub fen_fraction: Option<f64>,
    /// 相对空弦的音程（音分）。
    pub cents_above_open: f64,
    /// 与最近半音的偏差（音分，带符号）。
    pub cents_from_nearest_semitone: f64,
    /// 偏差超出 ±10 音分宽容度 → 「特殊徽分」。
    pub is_special: bool,
    /// 徽分约分量化不确定度（音分）：半个分位取整带来的音高范围。
    pub rounding_uncertainty_cents: f64,
    /// 弦材张力提示（人话）。
    pub tension_hint: String,
    /// 定弦混淆候选；空 = 没检出混淆迹象。
    pub tuning_confusion: Vec<TuningConfusionCandidate>,
    /// 恒为 `None`：特殊徽分不自动校正，这是本模块的立场字段。
    pub suggested_correction: Option<f64>,
    /// 结论（人话）：保留原记 + 先排除哪类误差。
    pub verdict: String,
}

const ALL_TUNINGS: [PitchTuning; 6] = [
    PitchTuning::ZhengDiao,
    PitchTuning::RuiBin,
    PitchTuning::ManJiao,
    PitchTuning::QingShang,
    PitchTuning::TaiCu,
    PitchTuning::QiLiang,
];

fn tension_hint(material: StringMaterial) -> String {
    match material {
        StringMaterial::Steel => "钢弦延伸率小，按弦下压张力变化明显，实际按音位置\
            可能与谱面徽分有可感知偏差；偏差先按张力效应理解，不要急着改谱。"
            .to_string(),
        StringMaterial::Silk => "丝弦延伸率大，按弦张力变化小，谱面徽分与实际音高\
            大体吻合；特殊徽分更可能是自觉取音。"
            .to_string(),
        StringMaterial::Unknown => "弦材未知：钢弦按压张力变化明显、丝弦则小，\
            偏差成因无法区分，先确认弦材再下结论。"
            .to_string(),
    }
}

/// 分析一个徽分按音。非法弦序 / 徽位返回 `None`，不猜。
pub fn analyze_huifen(query: &HuifenQuery) -> Option<HuifenReport> {
    if !(1..=7).contains(&query.string_number) {
        return None;
    }
    let p = hui_fraction(query.hui, query.fen_fraction)?;
    if !(p > 0.0 && p < 1.0) {
        return None;
    }
    let fen = query.fen_fraction.unwrap_or(0.0);
    // 按音音程：有效弦长 1-p，频率比 1/(1-p)。
    let cents_above_open = -1200.0 * (1.0 - p).log2();
    let nearest = (cents_above_open / 100.0).round() * 100.0;
    let cents_from_nearest_semitone = cents_above_open - nearest;
    let is_special = cents_from_nearest_semitone.abs() > PITCH_IDENTITY_TOLERANCE_CENTS;

    // 约分不确定度：分位记到 0.1，半步 0.05 的音高范围。
    // d(cents)/d(fen) = (1200/ln2) * 徽间隔 / (1-p)；徽间隔由相邻点差分近似。
    let p_lo = hui_fraction(query.hui, Some((fen - 0.05).max(0.0)))?;
    let p_hi = hui_fraction(query.hui, Some(fen + 0.05))?;
    let rounding_uncertainty_cents =
        (-1200.0 * (1.0 - p_hi).log2() + 1200.0 * (1.0 - p_lo).log2()).abs() / 2.0;

    // 定弦混淆：徽分特殊时，看其他定弦下等音高是否落在常用分上。
    // （八徽三分的分位本身常用，特殊在音高——所以按 is_special 触发，
    // 不能按分位是否典型触发。）
    let mut tuning_confusion = Vec::new();
    if is_special {
        let open_midi = query.tuning.open_midi()[(query.string_number - 1) as usize];
        let absolute_midi = open_midi + cents_above_open / 100.0;
        for alt in ALL_TUNINGS {
            if alt == query.tuning {
                continue;
            }
            let alt_open = alt.open_midi()[(query.string_number - 1) as usize];
            if (alt_open - open_midi).abs() < f64::EPSILON {
                continue; // 这根弦在两种定弦下同高，无从混淆
            }
            // 等音高在 alt 定弦下需要的按弦点 p'：
            // alt_open - 12*log2(1-p') = absolute_midi
            let alt_p = 1.0 - 2f64.powf(-(absolute_midi - alt_open) / 12.0);
            // 反解同徽内的分位：p' = base + fen' * interval
            let base = hui_fraction(query.hui, Some(0.0))?;
            let next = hui_fraction(query.hui, Some(1.0))?;
            let interval = next - base;
            if interval.abs() < f64::EPSILON {
                continue;
            }
            let alt_fen = (alt_p - base) / interval;
            if COMMON_FEN.iter().any(|c| (alt_fen - c).abs() < 0.05) {
                tuning_confusion.push(TuningConfusionCandidate {
                    tuning: alt,
                    equivalent_fen_fraction: alt_fen,
                });
            }
        }
    }

    let verdict = if !is_special {
        "徽分与最近半音偏差在 ±10 音分宽容度内，按原记演奏即可。".to_string()
    } else if !tuning_confusion.is_empty() {
        "特殊徽分：保留原记，不自动校正。先排除定弦混淆（见候选定弦），\
         再考虑琴律自由取音，结合旋律与文献解读。"
            .to_string()
    } else {
        "特殊徽分：保留原记，不自动校正。先排除约分误差与弦材张力效应，\
         再考虑琴律自由取音，结合旋律与文献解读。"
            .to_string()
    };

    Some(HuifenReport {
        hui: query.hui,
        fen_fraction: query.fen_fraction,
        cents_above_open,
        cents_from_nearest_semitone,
        is_special,
        rounding_uncertainty_cents,
        tension_hint: tension_hint(query.material),
        tuning_confusion,
        suggested_correction: None,
        verdict,
    })
}

/// JSON 桥接入口（WASM / HTTP 共用），与 `pitch::frequency_json` 同口径：
/// 定弦收前端 `TuningId` 字符串、经 `pitch::parse_tuning` 解析，
/// 未知定弦报错而不是静默回落正调（回落会让混淆检测整段算错且不报错）。
///
/// 输入 `{"stringNumber":2,"hui":8,"fenFraction":0.3,"tuning":"zhengdiao",
/// "material":"steel"}`；`tuning` 缺省正调，`material` 缺省 `unknown`
/// （`steel` / `silk` / `unknown`），`fenFraction` 缺省或 `null` 按整徽。
/// 输出 camelCase 报告，`suggestedCorrection` 恒为 `null`。
pub fn analyze_huifen_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Request {
        string_number: u8,
        hui: u8,
        #[serde(default)]
        fen_fraction: Option<f64>,
        #[serde(default)]
        tuning: Option<String>,
        #[serde(default)]
        material: StringMaterial,
    }

    let req: Request =
        serde_json::from_str(input_json).map_err(|e| format!("徽分分析参数解析失败：{e}"))?;
    let tuning = match req.tuning.as_deref() {
        Some(s) => crate::pitch::parse_tuning(s).ok_or_else(|| format!("未知定弦：{s}"))?,
        None => PitchTuning::ZhengDiao,
    };
    let query = HuifenQuery {
        string_number: req.string_number,
        hui: req.hui,
        fen_fraction: req.fen_fraction,
        tuning,
        material: req.material,
    };
    let report = analyze_huifen(&query)
        .ok_or_else(|| "徽分分析参数不合法：弦序须 1..=7、徽位须 1..=13".to_string())?;
    serde_json::to_string(&report).map_err(|e| format!("徽分报告序列化失败：{e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn query(hui: u8, fen: Option<f64>) -> HuifenQuery {
        HuifenQuery {
            string_number: 2,
            hui,
            fen_fraction: fen,
            tuning: PitchTuning::ZhengDiao,
            material: StringMaterial::Unknown,
        }
    }

    /// 论文例：八徽三分是特殊徽分——报告保留原记、绝不给校正值。
    #[test]
    fn special_huifen_is_preserved_never_corrected() {
        let report = analyze_huifen(&query(8, Some(0.3))).unwrap();
        assert!(report.is_special, "八徽三分应判特殊：{report:?}");
        assert_eq!(report.hui, 8);
        assert_eq!(report.fen_fraction, Some(0.3));
        assert_eq!(report.suggested_correction, None);
        assert!(report.verdict.contains("不自动校正"));
    }

    /// 整徽七徽正好八度：不特殊。
    #[test]
    fn whole_hui_octave_is_not_special() {
        let report = analyze_huifen(&query(7, None)).unwrap();
        assert!(!report.is_special);
        assert!(report.cents_from_nearest_semitone.abs() < 1.0);
    }

    /// 钢 / 丝弦提示必须不同，未知明说未知。
    #[test]
    fn tension_hint_depends_on_material() {
        let steel = analyze_huifen(&HuifenQuery {
            material: StringMaterial::Steel,
            ..query(8, Some(0.3))
        })
        .unwrap();
        let silk = analyze_huifen(&HuifenQuery {
            material: StringMaterial::Silk,
            ..query(8, Some(0.3))
        })
        .unwrap();
        assert!(steel.tension_hint.contains("钢弦"));
        assert!(silk.tension_hint.contains("丝弦"));
        assert_ne!(steel.tension_hint, silk.tension_hint);
        let unknown = analyze_huifen(&query(8, Some(0.3))).unwrap();
        assert!(unknown.tension_hint.contains("未知"));
    }

    /// 定弦混淆：正调二弦八徽三分的音高，在紧二弦的定弦（清商/凄凉）
    /// 下约等于八徽整徽——应检出候选，且只提示不改谱。
    #[test]
    fn tuning_confusion_detected_for_ba_hui_san_fen() {
        let report = analyze_huifen(&query(8, Some(0.3))).unwrap();
        assert!(
            report.tuning_confusion.iter().any(|c| {
                c.tuning == PitchTuning::QingShang || c.tuning == PitchTuning::QiLiang
            }),
            "应检出紧二弦定弦候选：{:?}",
            report.tuning_confusion
        );
        assert_eq!(report.suggested_correction, None);
    }

    /// 九徽六分虽特殊，但换定弦也落不到常用分上——不误报混淆。
    #[test]
    fn no_false_confusion_for_jiu_hui_liu_fen() {
        let report = analyze_huifen(&query(9, Some(0.6))).unwrap();
        assert!(report.tuning_confusion.is_empty());
    }

    /// 约分不确定度为正且中上准更大（论文：中上准约分误差更明显）。
    #[test]
    fn rounding_uncertainty_grows_toward_longyin() {
        let low = analyze_huifen(&query(5, Some(0.5))).unwrap();
        let high = analyze_huifen(&query(11, Some(0.5))).unwrap();
        assert!(low.rounding_uncertainty_cents > 0.0);
        assert!(high.rounding_uncertainty_cents > low.rounding_uncertainty_cents);
    }

    /// JSON 入口：camelCase 出参、校正值恒 null、弦材与定弦 id 都认。
    #[test]
    fn json_entry_camel_case_and_never_corrects() {
        let out = analyze_huifen_json(
            r#"{"stringNumber":2,"hui":8,"fenFraction":0.3,"tuning":"zhengdiao","material":"steel"}"#,
        )
        .unwrap();
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["isSpecial"], true);
        assert_eq!(v["suggestedCorrection"], serde_json::Value::Null);
        assert!(v["tensionHint"].as_str().unwrap().contains("钢弦"));
        assert!(v["verdict"].as_str().unwrap().contains("不自动校正"));
        // 混淆候选的定弦以 pitch 层 id 回出，前端可直接查定弦表。
        let tunings: Vec<&str> = v["tuningConfusion"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| c["tuning"].as_str().unwrap())
            .collect();
        assert!(
            tunings.contains(&"qingshang") || tunings.contains(&"qiliang"),
            "候选定弦应为 id 形式：{tunings:?}"
        );
    }

    #[test]
    fn json_entry_defaults_and_errors() {
        // tuning/material/fenFraction 全缺省：正调 + 未知弦材 + 整徽。
        let out = analyze_huifen_json(r#"{"stringNumber":2,"hui":7}"#).unwrap();
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["isSpecial"], false);
        assert!(v["tensionHint"].as_str().unwrap().contains("未知"));
        // 未知定弦报错，不静默回落正调。
        assert!(
            analyze_huifen_json(r#"{"stringNumber":2,"hui":8,"tuning":"bogus"}"#)
                .unwrap_err()
                .contains("未知定弦")
        );
        // 非法弦序/徽位报错，不猜。
        assert!(analyze_huifen_json(r#"{"stringNumber":0,"hui":8}"#).is_err());
        assert!(analyze_huifen_json(r#"{"stringNumber":2,"hui":14}"#).is_err());
    }

    #[test]
    fn invalid_inputs_yield_none() {
        assert!(analyze_huifen(&query(14, None)).is_none());
        let bad_string = HuifenQuery {
            string_number: 0,
            ..query(7, None)
        };
        assert!(analyze_huifen(&bad_string).is_none());
    }
}
