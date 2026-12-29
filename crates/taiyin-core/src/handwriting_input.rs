//! 手写输入验收契约校验：48×48 笔画图、真人笔迹验收集、
//! 低置信拒识。
//!
//! 规格：`docs/sdd/handwriting-input/spec.md`。
//! 核心纪律：输入表示统一但轨迹不丢；合成图成绩不能冒充
//! 真人成绩；低置信与歧义必须拒识，不对任何涂画强答。
//! 本模块不含识别模型，减字识别 Spike No-Go 结论不变。

use std::collections::HashSet;

/// 栅格边长（REQ-1.1）。
pub const RASTER_SIZE: usize = 48;
/// 墨迹占比上限（REQ-1.2）。
pub const MAX_INK_RATIO: f64 = 0.6;
/// 默认置信度阈值（REQ-3.2）。
pub const DEFAULT_THRESHOLD: f64 = 0.6;
/// 第一、第二候选最小差距（REQ-3.3）。
pub const MIN_MARGIN: f64 = 0.1;
/// 验收集最少书写者数（REQ-2.2）。
pub const MIN_WRITERS: usize = 3;

#[derive(Debug, Clone, PartialEq)]
pub enum HandwritingError {
    /// 栅格或轨迹不合法。
    InvalidRaster(String),
    /// 验收集或准确率宣称不合法。
    InvalidEvalSet(String),
    /// 候选或阈值不合法。
    InvalidCandidate(String),
}

impl std::fmt::Display for HandwritingError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidRaster(msg) => write!(f, "手写栅格非法: {msg}"),
            Self::InvalidEvalSet(msg) => write!(f, "手写验收集非法: {msg}"),
            Self::InvalidCandidate(msg) => write!(f, "手写候选非法: {msg}"),
        }
    }
}

impl std::error::Error for HandwritingError {}

/// 一笔轨迹：归一化坐标点序列（REQ-1.3）。
pub type Stroke = Vec<(f64, f64)>;

/// 48×48 二值笔画图加原始轨迹。
#[derive(Debug, Clone, PartialEq)]
pub struct StrokeRaster {
    pub width: usize,
    pub height: usize,
    /// 行优先像素，只许 0/1。
    pub pixels: Vec<u8>,
    pub strokes: Vec<Stroke>,
}

/// 校验栅格与轨迹（REQ-1）。
pub fn validate_raster(raster: &StrokeRaster) -> Result<(), HandwritingError> {
    if raster.width != RASTER_SIZE || raster.height != RASTER_SIZE {
        return Err(HandwritingError::InvalidRaster(format!(
            "栅格必须 {RASTER_SIZE}×{RASTER_SIZE}，实际 {}×{}",
            raster.width, raster.height
        )));
    }
    if raster.pixels.len() != RASTER_SIZE * RASTER_SIZE {
        return Err(HandwritingError::InvalidRaster(format!(
            "像素数必须 {}，实际 {}",
            RASTER_SIZE * RASTER_SIZE,
            raster.pixels.len()
        )));
    }
    if raster.pixels.iter().any(|&p| p > 1) {
        return Err(HandwritingError::InvalidRaster(
            "像素只许 0/1 二值墨迹".into(),
        ));
    }
    let ink = raster.pixels.iter().filter(|&&p| p == 1).count();
    if ink == 0 {
        return Err(HandwritingError::InvalidRaster("空图无墨迹".into()));
    }
    let ratio = ink as f64 / raster.pixels.len() as f64;
    if ratio > MAX_INK_RATIO {
        return Err(HandwritingError::InvalidRaster(format!(
            "墨迹占比 {ratio:.2} 超过 {MAX_INK_RATIO}，疑似涂满或背景反转"
        )));
    }
    if raster.strokes.is_empty() {
        return Err(HandwritingError::InvalidRaster(
            "原始轨迹不得为空，栅格化不许丢轨迹".into(),
        ));
    }
    for stroke in &raster.strokes {
        if stroke.is_empty() {
            return Err(HandwritingError::InvalidRaster("存在空笔画".into()));
        }
        for &(x, y) in stroke {
            if !x.is_finite()
                || !y.is_finite()
                || !(0.0..=1.0).contains(&x)
                || !(0.0..=1.0).contains(&y)
            {
                return Err(HandwritingError::InvalidRaster(format!(
                    "轨迹坐标 ({x}, {y}) 越界或非有限"
                )));
            }
        }
    }
    Ok(())
}

/// 样本来源（REQ-2.1）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SampleSource {
    /// 真人手写。
    RealHuman,
    /// 标准笔画路径合成。
    SyntheticStroke,
    /// 字体渲染。
    FontRender,
}

/// 验收集中的一个样本。
#[derive(Debug, Clone, PartialEq)]
pub struct EvalSample {
    pub id: String,
    pub label: String,
    pub source: SampleSource,
    /// 书写者匿名标识；真人样本必填（REQ-2.2）。
    pub writer_id: Option<String>,
}

/// 校验验收集可否支撑验收结论（REQ-2.1–2.3）。
pub fn validate_eval_set(samples: &[EvalSample]) -> Result<(), HandwritingError> {
    if samples.is_empty() {
        return Err(HandwritingError::InvalidEvalSet("验收集为空".into()));
    }
    let mut ids = HashSet::new();
    let mut writers = HashSet::new();
    let mut has_real = false;
    for sample in samples {
        if sample.label.trim().is_empty() {
            return Err(HandwritingError::InvalidEvalSet(format!(
                "样本 {} 标签为空",
                sample.id
            )));
        }
        if !ids.insert(sample.id.as_str()) {
            return Err(HandwritingError::InvalidEvalSet(format!(
                "样本 id 重复: {}",
                sample.id
            )));
        }
        if sample.source == SampleSource::RealHuman {
            has_real = true;
            match &sample.writer_id {
                Some(w) if !w.trim().is_empty() => {
                    writers.insert(w.as_str());
                }
                _ => {
                    return Err(HandwritingError::InvalidEvalSet(format!(
                        "真人样本 {} 缺书写者标识",
                        sample.id
                    )));
                }
            }
        }
    }
    if !has_real {
        return Err(HandwritingError::InvalidEvalSet(
            "纯合成/字体集不能冒充真人验收".into(),
        ));
    }
    if writers.len() < MIN_WRITERS {
        return Err(HandwritingError::InvalidEvalSet(format!(
            "书写者 {} 位，少于 {MIN_WRITERS} 位，防单人过拟合",
            writers.len()
        )));
    }
    Ok(())
}

/// 准确率宣称（REQ-2.4）。
#[derive(Debug, Clone, PartialEq)]
pub struct AccuracyClaim {
    pub accuracy: f64,
    /// 拒识率；宣称时必填。
    pub reject_rate: Option<f64>,
    /// 口径来源；必须含真人。
    pub sources: Vec<SampleSource>,
}

/// 校验准确率宣称口径（REQ-2.4）。
pub fn validate_accuracy_claim(claim: &AccuracyClaim) -> Result<(), HandwritingError> {
    if !claim.accuracy.is_finite() || !(0.0..=1.0).contains(&claim.accuracy) {
        return Err(HandwritingError::InvalidEvalSet(
            "准确率必须在 [0,1] 内".into(),
        ));
    }
    match claim.reject_rate {
        Some(r) if r.is_finite() && (0.0..=1.0).contains(&r) => {}
        _ => {
            return Err(HandwritingError::InvalidEvalSet(
                "准确率宣称必须同时报告拒识率".into(),
            ));
        }
    }
    if !claim.sources.contains(&SampleSource::RealHuman) {
        return Err(HandwritingError::InvalidEvalSet(
            "只报合成集准确率不许宣称真人可用".into(),
        ));
    }
    Ok(())
}

/// 一个识别候选。
#[derive(Debug, Clone, PartialEq)]
pub struct Candidate {
    pub label: String,
    pub confidence: f64,
}

/// 拒识原因（REQ-3）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RejectReason {
    /// 无候选。
    NoCandidate,
    /// 最高置信度低于阈值。
    LowConfidence,
    /// 第一、第二候选太接近。
    Ambiguous,
}

/// 判定结果：接受或拒识，拒识带原因供人工兜底（REQ-3.4）。
#[derive(Debug, Clone, PartialEq)]
pub enum Decision {
    Accept(String),
    Reject(RejectReason),
}

/// 按阈值与差距门判定候选（REQ-3）。不强答。
pub fn decide(candidates: &[Candidate], threshold: f64) -> Result<Decision, HandwritingError> {
    if !threshold.is_finite() || threshold <= 0.0 || threshold > 1.0 {
        return Err(HandwritingError::InvalidCandidate(
            "阈值必须在 (0,1] 内".into(),
        ));
    }
    let mut labels = HashSet::new();
    for candidate in candidates {
        if candidate.label.trim().is_empty() {
            return Err(HandwritingError::InvalidCandidate("候选标签为空".into()));
        }
        if !labels.insert(candidate.label.as_str()) {
            return Err(HandwritingError::InvalidCandidate(format!(
                "候选标签重复: {}",
                candidate.label
            )));
        }
        if !candidate.confidence.is_finite() || !(0.0..=1.0).contains(&candidate.confidence) {
            return Err(HandwritingError::InvalidCandidate(format!(
                "候选 {} 置信度越界",
                candidate.label
            )));
        }
    }
    if candidates.is_empty() {
        return Ok(Decision::Reject(RejectReason::NoCandidate));
    }
    let mut sorted: Vec<&Candidate> = candidates.iter().collect();
    sorted.sort_by(|a, b| b.confidence.total_cmp(&a.confidence));
    let top = sorted[0];
    if top.confidence < threshold {
        return Ok(Decision::Reject(RejectReason::LowConfidence));
    }
    if let Some(second) = sorted.get(1) {
        if top.confidence - second.confidence < MIN_MARGIN {
            return Ok(Decision::Reject(RejectReason::Ambiguous));
        }
    }
    Ok(Decision::Accept(top.label.clone()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn raster(ink: usize) -> StrokeRaster {
        let mut pixels = vec![0u8; RASTER_SIZE * RASTER_SIZE];
        pixels.iter_mut().take(ink).for_each(|p| *p = 1);
        StrokeRaster {
            width: RASTER_SIZE,
            height: RASTER_SIZE,
            pixels,
            strokes: vec![vec![(0.1, 0.1), (0.9, 0.9)]],
        }
    }

    fn sample(id: &str, source: SampleSource, writer: Option<&str>) -> EvalSample {
        EvalSample {
            id: id.into(),
            label: "勾".into(),
            source,
            writer_id: writer.map(str::to_string),
        }
    }

    #[test]
    fn raster_ok_and_size_gate() {
        assert!(validate_raster(&raster(200)).is_ok());
        let mut bad = raster(200);
        bad.width = 32;
        assert!(validate_raster(&bad).is_err());
        let mut bad = raster(200);
        bad.pixels[0] = 2;
        assert!(validate_raster(&bad).is_err());
    }

    #[test]
    fn raster_empty_full_and_stroke_gate() {
        assert!(validate_raster(&raster(0)).is_err());
        assert!(validate_raster(&raster(2000)).is_err());
        let mut bad = raster(200);
        bad.strokes = vec![vec![(1.5, 0.5)]];
        assert!(validate_raster(&bad).is_err());
        let mut bad = raster(200);
        bad.strokes.clear();
        assert!(validate_raster(&bad).is_err());
    }

    #[test]
    fn eval_set_needs_real_humans() {
        let synthetic = vec![
            sample("a", SampleSource::SyntheticStroke, None),
            sample("b", SampleSource::FontRender, None),
        ];
        assert!(validate_eval_set(&synthetic).is_err());
        let real = vec![
            sample("a", SampleSource::RealHuman, Some("w1")),
            sample("b", SampleSource::RealHuman, Some("w2")),
            sample("c", SampleSource::RealHuman, Some("w3")),
            sample("d", SampleSource::SyntheticStroke, None),
        ];
        assert!(validate_eval_set(&real).is_ok());
    }

    #[test]
    fn eval_set_writer_and_dup_gate() {
        let few = vec![
            sample("a", SampleSource::RealHuman, Some("w1")),
            sample("b", SampleSource::RealHuman, Some("w1")),
        ];
        assert!(validate_eval_set(&few).is_err());
        let no_writer = vec![sample("a", SampleSource::RealHuman, None)];
        assert!(validate_eval_set(&no_writer).is_err());
        let dup = vec![
            sample("a", SampleSource::RealHuman, Some("w1")),
            sample("a", SampleSource::RealHuman, Some("w2")),
            sample("c", SampleSource::RealHuman, Some("w3")),
        ];
        assert!(validate_eval_set(&dup).is_err());
    }

    #[test]
    fn accuracy_claim_needs_reject_rate_and_real() {
        let ok = AccuracyClaim {
            accuracy: 0.9,
            reject_rate: Some(0.05),
            sources: vec![SampleSource::RealHuman],
        };
        assert!(validate_accuracy_claim(&ok).is_ok());
        let mut bad = ok.clone();
        bad.reject_rate = None;
        assert!(validate_accuracy_claim(&bad).is_err());
        let mut bad = ok;
        bad.sources = vec![SampleSource::SyntheticStroke];
        assert!(validate_accuracy_claim(&bad).is_err());
    }

    fn cand(label: &str, confidence: f64) -> Candidate {
        Candidate {
            label: label.into(),
            confidence,
        }
    }

    #[test]
    fn decide_accepts_clear_winner() {
        let decision = decide(&[cand("勾", 0.9), cand("挑", 0.05)], DEFAULT_THRESHOLD);
        assert_eq!(decision, Ok(Decision::Accept("勾".into())));
    }

    #[test]
    fn decide_rejects_low_confidence_and_empty() {
        assert_eq!(
            decide(&[cand("勾", 0.4)], DEFAULT_THRESHOLD),
            Ok(Decision::Reject(RejectReason::LowConfidence))
        );
        assert_eq!(
            decide(&[], DEFAULT_THRESHOLD),
            Ok(Decision::Reject(RejectReason::NoCandidate))
        );
    }

    #[test]
    fn decide_rejects_ambiguous_even_above_threshold() {
        assert_eq!(
            decide(&[cand("勾", 0.62), cand("挑", 0.58)], DEFAULT_THRESHOLD),
            Ok(Decision::Reject(RejectReason::Ambiguous))
        );
        // 调低阈值不能绕过歧义门。
        assert_eq!(
            decide(&[cand("勾", 0.32), cand("挑", 0.30)], 0.3),
            Ok(Decision::Reject(RejectReason::Ambiguous))
        );
    }

    #[test]
    fn decide_rejects_invalid_candidates() {
        assert!(decide(&[cand("勾", 1.5)], DEFAULT_THRESHOLD).is_err());
        assert!(decide(&[cand("勾", 0.9), cand("勾", 0.1)], DEFAULT_THRESHOLD).is_err());
        assert!(decide(&[cand("勾", 0.9)], 0.0).is_err());
    }
}
