//! 识别结果播放校对校验：识别是草稿不是成品，导出前先整谱
//! 播放、逐音处置，低置信音单独试听，导出留痕。
//!
//! 规格：`docs/sdd/recognition-review/spec.md`。
//! 本模块不含识别模型，减字识别 Spike No-Go 结论不变；
//! 只校验外部识别结果进门之后的校对状态与导出门。

/// 低置信阈值（REQ-2.3）：低于此值须单独试听。
pub const LOW_CONFIDENCE: f64 = 0.6;
/// 导出物强制标注（REQ-3.2）。
pub const EXPORT_LABEL: &str = "识别校对稿";

#[derive(Debug, Clone, PartialEq)]
pub enum ReviewError {
    /// 会话或识别音本身不合法。
    InvalidSession(String),
    /// 校对未完成，禁止导出。
    NotReady(String),
}

impl std::fmt::Display for ReviewError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidSession(msg) => write!(f, "识别校对会话非法: {msg}"),
            Self::NotReady(msg) => write!(f, "识别校对未完成: {msg}"),
        }
    }
}

impl std::error::Error for ReviewError {}

/// 逐音处置状态（REQ-2.2）。
#[derive(Debug, Clone, PartialEq)]
pub enum Disposition {
    /// 待校对（初始态，REQ-1.2）。
    Pending,
    /// 确认，保留识别标签。
    Confirmed,
    /// 修正为新标签。
    Corrected(String),
    /// 剔除，不入导出但保留记录。
    Rejected,
}

/// 一个识别音。
#[derive(Debug, Clone, PartialEq)]
pub struct RecognizedNote {
    pub index: usize,
    pub label: String,
    pub confidence: f64,
    pub disposition: Disposition,
    /// 是否单独试听过（低置信音必填，REQ-2.3）。
    pub played_individually: bool,
}

/// 一次识别校对会话。
#[derive(Debug, Clone, PartialEq)]
pub struct ReviewSession {
    /// 来源声明，如「简谱照片」（REQ-1.3）。
    pub source: String,
    /// 识别器标识，名称或版本（REQ-1.3）。
    pub recognizer: String,
    pub notes: Vec<RecognizedNote>,
    /// 整谱是否完整播放过至少一遍（REQ-2.1）。
    pub full_playback_done: bool,
}

/// 导出摘要（REQ-3.1/3.2）。
#[derive(Debug, Clone, PartialEq)]
pub struct ExportSummary {
    pub kept: usize,
    pub corrected: usize,
    pub rejected: usize,
    pub source: String,
    pub recognizer: String,
    /// 强制标注，恒为 [`EXPORT_LABEL`]。
    pub label: &'static str,
}

/// 校验会话结构（REQ-1）。
pub fn validate_session(session: &ReviewSession) -> Result<(), ReviewError> {
    if session.source.trim().is_empty() {
        return Err(ReviewError::InvalidSession("来源声明缺失".into()));
    }
    if session.recognizer.trim().is_empty() {
        return Err(ReviewError::InvalidSession("识别器标识缺失".into()));
    }
    if session.notes.is_empty() {
        return Err(ReviewError::InvalidSession("识别结果为空".into()));
    }
    for (expected, note) in session.notes.iter().enumerate() {
        if note.index != expected {
            return Err(ReviewError::InvalidSession(format!(
                "序号须从 0 连续，位置 {expected} 实际 {}",
                note.index
            )));
        }
        if note.label.trim().is_empty() {
            return Err(ReviewError::InvalidSession(format!(
                "第 {} 音标签为空",
                note.index
            )));
        }
        if !note.confidence.is_finite() || !(0.0..=1.0).contains(&note.confidence) {
            return Err(ReviewError::InvalidSession(format!(
                "第 {} 音置信度 {} 不在 [0,1]",
                note.index, note.confidence
            )));
        }
        if let Disposition::Corrected(new_label) = &note.disposition {
            if new_label.trim().is_empty() {
                return Err(ReviewError::InvalidSession(format!(
                    "第 {} 音修正标签为空",
                    note.index
                )));
            }
            if new_label == &note.label {
                return Err(ReviewError::InvalidSession(format!(
                    "第 {} 音修正标签与原标签相同，应为确认",
                    note.index
                )));
            }
        }
    }
    Ok(())
}

/// 新会话入口校验（REQ-1.2）：初始一律待校对，
/// 来源预置已确认/已修正/已剔除的一律拒绝。
pub fn validate_fresh_session(session: &ReviewSession) -> Result<(), ReviewError> {
    validate_session(session)?;
    if session
        .notes
        .iter()
        .any(|n| n.disposition != Disposition::Pending)
    {
        return Err(ReviewError::InvalidSession(
            "识别结果预置处置状态，校对只能在本会话内发生".into(),
        ));
    }
    Ok(())
}

/// 导出门（REQ-2/REQ-3）：校对齐全才给摘要，否则拒绝并说明。
pub fn export_readiness(session: &ReviewSession) -> Result<ExportSummary, ReviewError> {
    validate_session(session)?;
    if !session.full_playback_done {
        return Err(ReviewError::NotReady("整谱未完整播放过，先听再导出".into()));
    }
    let pending = session
        .notes
        .iter()
        .filter(|n| n.disposition == Disposition::Pending)
        .count();
    if pending > 0 {
        return Err(ReviewError::NotReady(format!(
            "还有 {pending} 音待校对，逐音处置后才能导出"
        )));
    }
    let unplayed_low = session
        .notes
        .iter()
        .filter(|n| {
            n.confidence < LOW_CONFIDENCE
                && n.disposition != Disposition::Rejected
                && !n.played_individually
        })
        .count();
    if unplayed_low > 0 {
        return Err(ReviewError::NotReady(format!(
            "还有 {unplayed_low} 个低置信音未单独试听"
        )));
    }
    let rejected = session
        .notes
        .iter()
        .filter(|n| n.disposition == Disposition::Rejected)
        .count();
    let corrected = session
        .notes
        .iter()
        .filter(|n| matches!(n.disposition, Disposition::Corrected(_)))
        .count();
    let kept = session.notes.len() - rejected;
    if kept == 0 {
        return Err(ReviewError::NotReady("全部剔除，禁止导出空谱".into()));
    }
    Ok(ExportSummary {
        kept,
        corrected,
        rejected,
        source: session.source.clone(),
        recognizer: session.recognizer.clone(),
        label: EXPORT_LABEL,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(index: usize, confidence: f64, disposition: Disposition) -> RecognizedNote {
        RecognizedNote {
            index,
            label: format!("音{index}"),
            confidence,
            disposition,
            played_individually: false,
        }
    }

    fn session(notes: Vec<RecognizedNote>) -> ReviewSession {
        ReviewSession {
            source: "简谱照片".into(),
            recognizer: "external-ocr v1".into(),
            notes,
            full_playback_done: true,
        }
    }

    #[test]
    fn fresh_session_must_be_pending() {
        let ok = session(vec![note(0, 0.9, Disposition::Pending)]);
        assert!(validate_fresh_session(&ok).is_ok());
        let preset = session(vec![note(0, 0.9, Disposition::Confirmed)]);
        assert!(validate_fresh_session(&preset).is_err());
    }

    #[test]
    fn rejects_bad_index_confidence_and_missing_source() {
        let gap = session(vec![note(1, 0.9, Disposition::Pending)]);
        assert!(validate_session(&gap).is_err());
        let bad_conf = session(vec![note(0, 1.2, Disposition::Pending)]);
        assert!(validate_session(&bad_conf).is_err());
        let mut no_source = session(vec![note(0, 0.9, Disposition::Pending)]);
        no_source.source = " ".into();
        assert!(validate_session(&no_source).is_err());
        let mut no_recognizer = session(vec![note(0, 0.9, Disposition::Pending)]);
        no_recognizer.recognizer.clear();
        assert!(validate_session(&no_recognizer).is_err());
    }

    #[test]
    fn export_requires_full_playback() {
        let mut s = session(vec![note(0, 0.9, Disposition::Confirmed)]);
        s.full_playback_done = false;
        assert!(export_readiness(&s).is_err());
    }

    #[test]
    fn export_blocked_by_pending() {
        let s = session(vec![
            note(0, 0.9, Disposition::Confirmed),
            note(1, 0.9, Disposition::Pending),
        ]);
        let err = export_readiness(&s).unwrap_err();
        assert!(err.to_string().contains('1'));
    }

    #[test]
    fn correction_needs_different_nonempty_label() {
        let empty = session(vec![note(0, 0.9, Disposition::Corrected(" ".into()))]);
        assert!(validate_session(&empty).is_err());
        let same = session(vec![note(0, 0.9, Disposition::Corrected("音0".into()))]);
        assert!(validate_session(&same).is_err());
    }

    #[test]
    fn low_confidence_needs_individual_playback() {
        let s = session(vec![note(0, 0.4, Disposition::Confirmed)]);
        assert!(export_readiness(&s).is_err());
        let mut played = note(0, 0.4, Disposition::Confirmed);
        played.played_individually = true;
        assert!(export_readiness(&session(vec![played])).is_ok());
    }

    #[test]
    fn low_confidence_rejected_needs_no_playback() {
        let s = session(vec![
            note(0, 0.9, Disposition::Confirmed),
            note(1, 0.3, Disposition::Rejected),
        ]);
        assert!(export_readiness(&s).is_ok());
    }

    #[test]
    fn all_rejected_cannot_export_empty() {
        let s = session(vec![note(0, 0.9, Disposition::Rejected)]);
        assert!(export_readiness(&s).is_err());
    }

    #[test]
    fn export_summary_counts_and_label() {
        let mut low = note(1, 0.5, Disposition::Corrected("散勾四".into()));
        low.played_individually = true;
        let s = session(vec![
            note(0, 0.95, Disposition::Confirmed),
            low,
            note(2, 0.9, Disposition::Rejected),
        ]);
        let summary = export_readiness(&s).unwrap();
        assert_eq!(summary.kept, 2);
        assert_eq!(summary.corrected, 1);
        assert_eq!(summary.rejected, 1);
        assert_eq!(summary.label, "识别校对稿");
        assert_eq!(summary.source, "简谱照片");
    }
}
