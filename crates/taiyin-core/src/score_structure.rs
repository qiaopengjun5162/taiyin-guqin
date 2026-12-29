//! 结构化乐谱中间层契约校验：本体分层、像素与结构化判定、
//! 小节时值、简谱移调数字不变、OMR 人工复核重点。
//!
//! 规格：`docs/sdd/score-structure/spec.md`。
//! 核心纪律：结构化看语义不看扩展名，像素区域不是本体
//! 元素；小节时值必须对得上拍号，不完整要显式声明；
//! 简谱数字是相对主音的音级，移调只改主音声明不改数字；
//! OMR 高风险与低置信项未人工复核不许入库。

use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, PartialEq)]
pub enum ScoreStructureError {
    /// 本体分层或语义字段不合法。
    InvalidOntology(String),
    /// 像素/结构化判定不合法或声称与语义不符。
    InvalidClassification(String),
    /// 小节时值与拍号对不上。
    InvalidMeasure(String),
    /// 简谱移调数字或半音数不合法。
    InvalidTranspose(String),
    /// OMR 复核不完整或置信度不合法。
    InvalidReview(String),
}

impl std::fmt::Display for ScoreStructureError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidOntology(msg) => write!(f, "结构化本体非法: {msg}"),
            Self::InvalidClassification(msg) => write!(f, "像素/结构化判定非法: {msg}"),
            Self::InvalidMeasure(msg) => write!(f, "小节时值非法: {msg}"),
            Self::InvalidTranspose(msg) => write!(f, "简谱移调非法: {msg}"),
            Self::InvalidReview(msg) => write!(f, "OMR 复核非法: {msg}"),
        }
    }
}

impl std::error::Error for ScoreStructureError {}

/// 本体元素种类。`PixelRegion` 不是本体元素，仅用于
/// 判定混入时拒绝（REQ-1.3）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ElementKind {
    Score,
    Part,
    Measure,
    Note,
    Rest,
    Chord,
    Tuplet,
    PixelRegion,
}

/// 结构化中间层的一个元素。
#[derive(Debug, Clone, PartialEq)]
pub struct ScoreElement {
    pub id: String,
    pub kind: ElementKind,
    pub parent: Option<String>,
    /// MIDI 音高；Note 必填，Rest 必须为 None。
    pub pitch_midi: Option<i32>,
    /// 时值（ticks）；Note/Rest 必填且为正。
    pub duration_ticks: Option<u64>,
}

/// 校验本体分层与语义字段（REQ-1）。
pub fn validate_ontology(elements: &[ScoreElement]) -> Result<(), ScoreStructureError> {
    if elements.is_empty() {
        return Err(ScoreStructureError::InvalidOntology("本体为空".to_string()));
    }
    let mut by_id: HashMap<&str, &ScoreElement> = HashMap::new();
    for e in elements {
        if e.id.trim().is_empty() || by_id.insert(e.id.as_str(), e).is_some() {
            return Err(ScoreStructureError::InvalidOntology(format!(
                "元素 id「{}」为空或重复",
                e.id
            )));
        }
        if e.kind == ElementKind::PixelRegion {
            return Err(ScoreStructureError::InvalidOntology(format!(
                "元素 {} 是像素区域，像素不是本体元素，只能作溯源附件",
                e.id
            )));
        }
    }
    let roots: Vec<&ScoreElement> = elements.iter().filter(|e| e.parent.is_none()).collect();
    if roots.len() != 1 || roots[0].kind != ElementKind::Score {
        return Err(ScoreStructureError::InvalidOntology(
            "本体必须有且只有一个 Score 根元素".to_string(),
        ));
    }
    for e in elements {
        // 父引用存在且不成环。
        let mut seen: HashSet<&str> = HashSet::new();
        let mut cur = e;
        while let Some(parent_id) = &cur.parent {
            if !seen.insert(cur.id.as_str()) {
                return Err(ScoreStructureError::InvalidOntology(format!(
                    "元素 {} 的父链成环",
                    e.id
                )));
            }
            cur = by_id.get(parent_id.as_str()).ok_or_else(|| {
                ScoreStructureError::InvalidOntology(format!(
                    "元素 {} 的父元素「{parent_id}」不存在",
                    e.id
                ))
            })?;
        }
        let parent_kind = e.parent.as_ref().map(|pid| by_id[pid.as_str()].kind);
        match e.kind {
            ElementKind::Score => {}
            ElementKind::Part => {
                if parent_kind != Some(ElementKind::Score) {
                    return Err(ScoreStructureError::InvalidOntology(format!(
                        "Part {} 必须挂在 Score 下",
                        e.id
                    )));
                }
            }
            ElementKind::Measure => {
                if parent_kind != Some(ElementKind::Part) {
                    return Err(ScoreStructureError::InvalidOntology(format!(
                        "Measure {} 必须挂在 Part 下",
                        e.id
                    )));
                }
            }
            ElementKind::Note => {
                if !matches!(
                    parent_kind,
                    Some(ElementKind::Measure)
                        | Some(ElementKind::Chord)
                        | Some(ElementKind::Tuplet)
                ) {
                    return Err(ScoreStructureError::InvalidOntology(format!(
                        "Note {} 必须挂在 Measure/Chord/Tuplet 下",
                        e.id
                    )));
                }
                if e.pitch_midi.is_none() {
                    return Err(ScoreStructureError::InvalidOntology(format!(
                        "Note {} 缺音高语义",
                        e.id
                    )));
                }
                if e.duration_ticks.map_or(true, |d| d == 0) {
                    return Err(ScoreStructureError::InvalidOntology(format!(
                        "Note {} 缺正时值语义",
                        e.id
                    )));
                }
            }
            ElementKind::Rest => {
                if e.pitch_midi.is_some() {
                    return Err(ScoreStructureError::InvalidOntology(format!(
                        "Rest {} 不得带音高",
                        e.id
                    )));
                }
                if e.duration_ticks.map_or(true, |d| d == 0) {
                    return Err(ScoreStructureError::InvalidOntology(format!(
                        "Rest {} 缺正时值语义",
                        e.id
                    )));
                }
            }
            ElementKind::Chord | ElementKind::Tuplet => {
                if parent_kind != Some(ElementKind::Measure) {
                    return Err(ScoreStructureError::InvalidOntology(format!(
                        "元素 {} 必须挂在 Measure 下",
                        e.id
                    )));
                }
            }
            ElementKind::PixelRegion => unreachable!("像素区域已在上方拒绝"),
        }
    }
    Ok(())
}

/// 待判定乐谱制品的语义声明（REQ-2）。
#[derive(Debug, Clone, PartialEq)]
pub struct ScoreArtifact {
    /// 来源格式名，如 `musicxml` / `png` / `pdf`；只作记录，
    /// 不参与判定——改扩展名不改变判定。
    pub format: String,
    pub claims_structured: bool,
    pub has_pitch_semantics: bool,
    pub has_duration_semantics: bool,
    pub has_measure_relations: bool,
    pub has_only_raster_coordinates: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ArtifactClass {
    Structured,
    Pixel,
}

/// 判定制品是结构化还是像素（REQ-2）。
pub fn classify_artifact(artifact: &ScoreArtifact) -> Result<ArtifactClass, ScoreStructureError> {
    let mut missing: Vec<&str> = Vec::new();
    if !artifact.has_pitch_semantics {
        missing.push("音高语义");
    }
    if !artifact.has_duration_semantics {
        missing.push("时值语义");
    }
    if !artifact.has_measure_relations {
        missing.push("小节归属关系");
    }
    if missing.is_empty() {
        return Ok(ArtifactClass::Structured);
    }
    if artifact.claims_structured {
        return Err(ScoreStructureError::InvalidClassification(format!(
            "声称结构化却缺{}，格式名「{}」不改变判定",
            missing.join("、"),
            artifact.format
        )));
    }
    if artifact.has_only_raster_coordinates {
        return Ok(ArtifactClass::Pixel);
    }
    Err(ScoreStructureError::InvalidClassification(format!(
        "既缺{}又无栅格坐标，无法判定，不默认放行",
        missing.join("、")
    )))
}

/// 小节时值校验输入（REQ-3）。
#[derive(Debug, Clone, PartialEq)]
pub struct MeasureCheck {
    pub number: u32,
    /// 拍号分子：每小节几拍。
    pub beats_per_measure: u32,
    /// 拍号分母：以几分音符为一拍。
    pub beat_unit: u32,
    /// 每四分音符的 divisions（MusicXML 口径）。
    pub divisions_per_quarter: u32,
    pub note_durations_ticks: Vec<u64>,
    /// 弱起/末小节等不完整小节的声明时值；完整小节为 None。
    pub declared_partial_ticks: Option<u64>,
}

/// 校验小节时值和与拍号是否对得上（REQ-3）。
pub fn validate_measure(measure: &MeasureCheck) -> Result<(), ScoreStructureError> {
    if measure.beats_per_measure == 0
        || measure.beat_unit == 0
        || measure.divisions_per_quarter == 0
    {
        return Err(ScoreStructureError::InvalidMeasure(format!(
            "小节 {} 拍号/divisions 为零",
            measure.number
        )));
    }
    let numerator =
        u64::from(measure.beats_per_measure) * u64::from(measure.divisions_per_quarter) * 4;
    let denominator = u64::from(measure.beat_unit);
    if numerator % denominator != 0 {
        return Err(ScoreStructureError::InvalidMeasure(format!(
            "小节 {} 拍号 {}/{} 与 divisions {} 不能整除出期望时值，不四舍五入",
            measure.number,
            measure.beats_per_measure,
            measure.beat_unit,
            measure.divisions_per_quarter
        )));
    }
    let expected = numerator / denominator;
    if measure.note_durations_ticks.iter().any(|d| *d == 0) {
        return Err(ScoreStructureError::InvalidMeasure(format!(
            "小节 {} 含零时值音符",
            measure.number
        )));
    }
    let sum: u64 = measure.note_durations_ticks.iter().sum();
    if sum > expected {
        return Err(ScoreStructureError::InvalidMeasure(format!(
            "小节 {} 时值超满：实际 {sum} > 期望 {expected}",
            measure.number
        )));
    }
    match measure.declared_partial_ticks {
        None => {
            if sum != expected {
                return Err(ScoreStructureError::InvalidMeasure(format!(
                    "小节 {} 时值不满：实际 {sum} < 期望 {expected}，且未声明为不完整小节",
                    measure.number
                )));
            }
        }
        Some(declared) => {
            if declared >= expected || declared != sum {
                return Err(ScoreStructureError::InvalidMeasure(format!(
                    "小节 {} 不完整声明 {declared} 与实际 {sum}/期望 {expected} 对不上",
                    measure.number
                )));
            }
        }
    }
    Ok(())
}

/// 简谱移调校验输入（REQ-4）。
#[derive(Debug, Clone, PartialEq)]
pub struct JianpuTranspose {
    /// 移调前主音（1 = 该音）的 MIDI 音高。
    pub from_tonic_midi: i32,
    /// 移调后主音的 MIDI 音高。
    pub to_tonic_midi: i32,
    /// 声称移动的半音数（上行正、下行负）。
    pub claimed_semitones: i32,
    /// 移调前简谱数字序列（0 休止，1–7 音级）。
    pub before_degrees: Vec<u8>,
    /// 移调后简谱数字序列；纯移调必须与移调前逐个相等。
    pub after_degrees: Vec<u8>,
}

/// 校验简谱移调数字不变（REQ-4）。
pub fn validate_jianpu_transpose(t: &JianpuTranspose) -> Result<(), ScoreStructureError> {
    for (label, degrees) in [("移调前", &t.before_degrees), ("移调后", &t.after_degrees)] {
        if degrees.iter().any(|d| *d > 7) {
            return Err(ScoreStructureError::InvalidTranspose(format!(
                "{label}数字越界（只许 0–7）"
            )));
        }
    }
    if t.before_degrees != t.after_degrees {
        return Err(ScoreStructureError::InvalidTranspose(
            "数字被改动却声称纯移调：简谱数字是相对主音的音级，移调只改主音声明；改数字是改谱，须走编辑流程"
                .to_string(),
        ));
    }
    let actual = t.to_tonic_midi - t.from_tonic_midi;
    if actual != t.claimed_semitones {
        return Err(ScoreStructureError::InvalidTranspose(format!(
            "主音实际移动 {actual} 半音，与声称 {} 对不上",
            t.claimed_semitones
        )));
    }
    Ok(())
}

/// 生成简谱移调解释文本（REQ-4.3）。
pub fn jianpu_transpose_explanation(t: &JianpuTranspose) -> String {
    format!(
        "简谱数字是相对主音的音级，不是绝对音高：本次移调把「1」从 MIDI {} 改到 MIDI {}，\
         绝对音高整体移动 {} 半音，数字序列不变是正确的——变的是 1 = 哪个调，不变的是音级关系。",
        t.from_tonic_midi, t.to_tonic_midi, t.claimed_semitones
    )
}

/// OMR 复核风险种类（REQ-5）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OmrRiskKind {
    MeasureDurationMismatch,
    TieOrSlur,
    Accidental,
    Tuplet,
    VoiceAssignment,
    Ornament,
    LowConfidenceNote,
}

/// 复核优先级，数字越小越先复核（REQ-5.1）。
pub fn omr_review_priority(kind: OmrRiskKind) -> u8 {
    match kind {
        OmrRiskKind::MeasureDurationMismatch => 0,
        OmrRiskKind::TieOrSlur => 1,
        OmrRiskKind::Accidental => 2,
        OmrRiskKind::Tuplet => 3,
        OmrRiskKind::VoiceAssignment => 4,
        OmrRiskKind::Ornament => 5,
        OmrRiskKind::LowConfidenceNote => 6,
    }
}

/// 高风险种类：无论置信度多高都必须人工复核（REQ-5.2）。
fn is_high_risk(kind: OmrRiskKind) -> bool {
    matches!(
        kind,
        OmrRiskKind::MeasureDurationMismatch
            | OmrRiskKind::TieOrSlur
            | OmrRiskKind::Accidental
            | OmrRiskKind::Tuplet
    )
}

/// OMR 结果的一项待复核条目。
#[derive(Debug, Clone, PartialEq)]
pub struct OmrItem {
    pub id: String,
    pub kind: OmrRiskKind,
    /// 置信度千分比，0–1000。
    pub confidence_permille: u32,
    pub reviewed: bool,
}

/// 校验 OMR 复核完整性（REQ-5）。
pub fn validate_omr_review(
    items: &[OmrItem],
    confidence_threshold_permille: u32,
) -> Result<(), ScoreStructureError> {
    if items.is_empty() {
        return Err(ScoreStructureError::InvalidReview(
            "OMR 结果为空，空结果不是识别无误".to_string(),
        ));
    }
    if confidence_threshold_permille > 1000 {
        return Err(ScoreStructureError::InvalidReview(
            "置信阈值越界（千分比只许 0–1000）".to_string(),
        ));
    }
    let mut unreviewed: Vec<&OmrItem> = Vec::new();
    for item in items {
        if item.confidence_permille > 1000 {
            return Err(ScoreStructureError::InvalidReview(format!(
                "条目 {} 置信度 {} 越界（千分比只许 0–1000）",
                item.id, item.confidence_permille
            )));
        }
        let needs_review =
            is_high_risk(item.kind) || item.confidence_permille < confidence_threshold_permille;
        if needs_review && !item.reviewed {
            unreviewed.push(item);
        }
    }
    if !unreviewed.is_empty() {
        unreviewed.sort_by_key(|item| omr_review_priority(item.kind));
        let names: Vec<&str> = unreviewed.iter().map(|item| item.id.as_str()).collect();
        return Err(ScoreStructureError::InvalidReview(format!(
            "以下条目未人工复核，不许入库：{}",
            names.join("、")
        )));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn el(
        id: &str,
        kind: ElementKind,
        parent: Option<&str>,
        pitch: Option<i32>,
        dur: Option<u64>,
    ) -> ScoreElement {
        ScoreElement {
            id: id.to_string(),
            kind,
            parent: parent.map(str::to_string),
            pitch_midi: pitch,
            duration_ticks: dur,
        }
    }

    fn valid_ontology() -> Vec<ScoreElement> {
        vec![
            el("score", ElementKind::Score, None, None, None),
            el("part", ElementKind::Part, Some("score"), None, None),
            el("m1", ElementKind::Measure, Some("part"), None, None),
            el("n1", ElementKind::Note, Some("m1"), Some(60), Some(480)),
            el("r1", ElementKind::Rest, Some("m1"), None, Some(480)),
        ]
    }

    #[test]
    fn ontology_valid_passes() {
        assert!(validate_ontology(&valid_ontology()).is_ok());
    }

    #[test]
    fn ontology_rejects_pixel_and_missing_semantics() {
        let mut with_pixel = valid_ontology();
        with_pixel.push(el("px", ElementKind::PixelRegion, Some("m1"), None, None));
        assert!(validate_ontology(&with_pixel).is_err());

        let mut no_pitch = valid_ontology();
        no_pitch[3].pitch_midi = None;
        assert!(validate_ontology(&no_pitch).is_err());

        let mut rest_pitch = valid_ontology();
        rest_pitch[4].pitch_midi = Some(60);
        assert!(validate_ontology(&rest_pitch).is_err());

        let mut orphan = valid_ontology();
        orphan[3].parent = Some("ghost".to_string());
        assert!(validate_ontology(&orphan).is_err());
    }

    fn artifact(
        claims: bool,
        pitch: bool,
        dur: bool,
        measure: bool,
        raster: bool,
    ) -> ScoreArtifact {
        ScoreArtifact {
            format: "musicxml".to_string(),
            claims_structured: claims,
            has_pitch_semantics: pitch,
            has_duration_semantics: dur,
            has_measure_relations: measure,
            has_only_raster_coordinates: raster,
        }
    }

    #[test]
    fn classify_by_semantics_not_extension() {
        assert_eq!(
            classify_artifact(&artifact(true, true, true, true, false)),
            Ok(ArtifactClass::Structured)
        );
        // OMR 结果带栅格溯源但语义齐全，仍是结构化。
        assert_eq!(
            classify_artifact(&artifact(true, true, true, true, true)),
            Ok(ArtifactClass::Structured)
        );
        assert_eq!(
            classify_artifact(&artifact(false, false, false, false, true)),
            Ok(ArtifactClass::Pixel)
        );
        // 声称结构化却缺小节关系：拒绝，扩展名救不了。
        assert!(classify_artifact(&artifact(true, true, true, false, true)).is_err());
        // 无法判定不默认放行。
        assert!(classify_artifact(&artifact(false, true, false, false, false)).is_err());
    }

    fn measure(durations: Vec<u64>, partial: Option<u64>) -> MeasureCheck {
        MeasureCheck {
            number: 1,
            beats_per_measure: 4,
            beat_unit: 4,
            divisions_per_quarter: 480,
            note_durations_ticks: durations,
            declared_partial_ticks: partial,
        }
    }

    #[test]
    fn measure_full_and_pickup_pass() {
        assert!(validate_measure(&measure(vec![480, 480, 960], None)).is_ok());
        // 弱起小节：声明 480 且实际 480。
        assert!(validate_measure(&measure(vec![480], Some(480))).is_ok());
    }

    #[test]
    fn measure_rejects_over_under_and_zero() {
        assert!(validate_measure(&measure(vec![960, 960, 480], None)).is_err());
        assert!(validate_measure(&measure(vec![480], None)).is_err());
        assert!(validate_measure(&measure(vec![480], Some(960))).is_err());
        assert!(validate_measure(&measure(vec![480, 0, 1440], None)).is_err());
        let mut odd = measure(vec![100], None);
        odd.beats_per_measure = 1;
        odd.beat_unit = 3;
        odd.divisions_per_quarter = 100;
        assert!(validate_measure(&odd).is_err());
    }

    fn transpose(after: Vec<u8>, claimed: i32) -> JianpuTranspose {
        JianpuTranspose {
            from_tonic_midi: 60,
            to_tonic_midi: 62,
            claimed_semitones: claimed,
            before_degrees: vec![1, 2, 3, 0, 5],
            after_degrees: after,
        }
    }

    #[test]
    fn jianpu_transpose_digits_unchanged() {
        let t = transpose(vec![1, 2, 3, 0, 5], 2);
        assert!(validate_jianpu_transpose(&t).is_ok());
        let text = jianpu_transpose_explanation(&t);
        assert!(text.contains("数字序列不变"));
        assert!(text.contains("MIDI 60"));
    }

    #[test]
    fn jianpu_transpose_rejects_changed_digits_and_wrong_semitones() {
        assert!(validate_jianpu_transpose(&transpose(vec![2, 3, 4, 0, 6], 2)).is_err());
        assert!(validate_jianpu_transpose(&transpose(vec![1, 2, 3, 0, 5], 3)).is_err());
        assert!(validate_jianpu_transpose(&transpose(vec![1, 2, 3, 0, 8], 2)).is_err());
    }

    fn omr(id: &str, kind: OmrRiskKind, conf: u32, reviewed: bool) -> OmrItem {
        OmrItem {
            id: id.to_string(),
            kind,
            confidence_permille: conf,
            reviewed,
        }
    }

    #[test]
    fn omr_review_complete_passes() {
        let items = vec![
            omr("a", OmrRiskKind::Accidental, 990, true),
            omr("b", OmrRiskKind::LowConfidenceNote, 950, false),
        ];
        assert!(validate_omr_review(&items, 800).is_ok());
    }

    #[test]
    fn omr_review_rejects_unreviewed_high_risk_and_low_confidence() {
        let items = vec![
            omr("mismatch", OmrRiskKind::MeasureDurationMismatch, 999, false),
            omr("low", OmrRiskKind::LowConfidenceNote, 500, false),
        ];
        let err = validate_omr_review(&items, 800).unwrap_err();
        // 时值对不上优先级最高，点名排在前面。
        let msg = err.to_string();
        assert!(msg.find("mismatch").unwrap() < msg.find("low").unwrap());
        assert!(validate_omr_review(&[], 800).is_err());
        assert!(validate_omr_review(&[omr("x", OmrRiskKind::Ornament, 1001, true)], 800).is_err());
    }
}
