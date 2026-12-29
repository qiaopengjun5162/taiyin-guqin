//! 谱面来源分层与四对应校验（见 docs/sdd/source-layers/spec.md）。
//!
//! 只判归属声明：古谱原有 / 打谱解释 / 整理者记谱三层，
//! 以及古谱、演奏家、音响、现代记谱四对应是否如实声明。
//! 不核验史实真伪，不判定解释优劣。

/// 来源层级。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SourceLayer {
    /// 古谱原有：须带谱本引用。
    AncientScore,
    /// 打谱解释：琴家打谱定谱的解释，须具名。
    PerformerInterpretation,
    /// 整理者记谱：整理者以现代记谱记录的实现，须具名。
    TranscriberNotation,
}

/// 被归属的谱面字段。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScoreField {
    /// 节奏：传统减字谱不记，不可标古谱原有。
    Rhythm,
    /// 句法：同节奏，属解释层。
    Phrasing,
    /// 指法：古谱可原有。
    Fingering,
    /// 弦位：古谱可原有。
    StringPosition,
    /// 徽位：古谱可原有。
    HuiPosition,
    /// 音位实现：古谱给弦徽，具体音高实现可属解释层。
    PitchRealization,
}

/// 一条字段级来源归属。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Attribution {
    pub field: ScoreField,
    pub layer: SourceLayer,
    /// 可核查的来源引用：谱本、录音或记谱出版物标识。
    pub source_ref: String,
    /// 责任人：解释层必填，古谱层不得以人名代替谱本引用。
    pub actor: Option<String>,
}

/// 四对应声明：古谱、演奏家、音响、现代记谱。
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FourWayCorrespondence {
    pub ancient_score_ref: Option<String>,
    pub performer: Option<String>,
    pub audio_ref: Option<String>,
    pub modern_notation_ref: Option<String>,
    /// 是否宣称四对应完整。
    pub claims_complete: bool,
}

/// 校验失败原因，逐条点名。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SourceLayerError {
    EmptyAttributions,
    MissingSourceRef { field: ScoreField },
    AnonymousInterpretation { field: ScoreField },
    RhythmClaimedAncient { field: ScoreField },
    DuplicateAttribution { field: ScoreField, layer: SourceLayer },
    OriginalClaimWithoutAncientLayer { field: ScoreField },
    IncompleteCorrespondence { missing: Vec<&'static str> },
    BypassAttempt,
}

fn non_empty(s: &Option<String>) -> bool {
    s.as_deref().is_some_and(|v| !v.trim().is_empty())
}

/// 校验字段归属表与原有宣称。
pub fn validate_attributions(
    attributions: &[Attribution],
    claimed_original: &[ScoreField],
    skip_labeling: bool,
) -> Result<(), Vec<SourceLayerError>> {
    if skip_labeling {
        return Err(vec![SourceLayerError::BypassAttempt]);
    }
    let mut errors = Vec::new();
    if attributions.is_empty() {
        errors.push(SourceLayerError::EmptyAttributions);
    }
    for (i, a) in attributions.iter().enumerate() {
        if a.source_ref.trim().is_empty() {
            errors.push(SourceLayerError::MissingSourceRef { field: a.field });
        }
        if a.layer != SourceLayer::AncientScore && !non_empty(&a.actor) {
            errors.push(SourceLayerError::AnonymousInterpretation { field: a.field });
        }
        if a.layer == SourceLayer::AncientScore
            && matches!(a.field, ScoreField::Rhythm | ScoreField::Phrasing)
        {
            errors.push(SourceLayerError::RhythmClaimedAncient { field: a.field });
        }
        if attributions[..i]
            .iter()
            .any(|p| p.field == a.field && p.layer == a.layer)
        {
            errors.push(SourceLayerError::DuplicateAttribution {
                field: a.field,
                layer: a.layer,
            });
        }
    }
    for field in claimed_original {
        let has_ancient = attributions
            .iter()
            .any(|a| a.field == *field && a.layer == SourceLayer::AncientScore);
        if !has_ancient {
            errors.push(SourceLayerError::OriginalClaimWithoutAncientLayer { field: *field });
        }
    }
    if errors.is_empty() {
        Ok(())
    } else {
        Err(errors)
    }
}

/// 校验四对应声明：宣称完整时四者缺一不可，缺项逐项点名。
pub fn validate_correspondence(c: &FourWayCorrespondence) -> Result<(), Vec<SourceLayerError>> {
    if !c.claims_complete {
        return Ok(());
    }
    let mut missing = Vec::new();
    if !non_empty(&c.ancient_score_ref) {
        missing.push("ancient_score_ref");
    }
    if !non_empty(&c.performer) {
        missing.push("performer");
    }
    if !non_empty(&c.audio_ref) {
        missing.push("audio_ref");
    }
    if !non_empty(&c.modern_notation_ref) {
        missing.push("modern_notation_ref");
    }
    if missing.is_empty() {
        Ok(())
    } else {
        Err(vec![SourceLayerError::IncompleteCorrespondence { missing }])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ancient(field: ScoreField) -> Attribution {
        Attribution {
            field,
            layer: SourceLayer::AncientScore,
            source_ref: "谱本:示例古谱".into(),
            actor: None,
        }
    }
    fn interp(field: ScoreField) -> Attribution {
        Attribution {
            field,
            layer: SourceLayer::PerformerInterpretation,
            source_ref: "录音:示例".into(),
            actor: Some("示例琴家".into()),
        }
    }

    #[test]
    fn layered_score_passes() {
        let a = vec![
            ancient(ScoreField::Fingering),
            ancient(ScoreField::StringPosition),
            interp(ScoreField::Rhythm),
        ];
        assert!(validate_attributions(&a, &[ScoreField::Fingering], false).is_ok());
    }

    #[test]
    fn rhythm_cannot_be_ancient() {
        let a = vec![ancient(ScoreField::Rhythm)];
        assert!(validate_attributions(&a, &[], false).is_err());
    }

    #[test]
    fn phrasing_cannot_be_ancient() {
        let a = vec![ancient(ScoreField::Phrasing)];
        assert!(validate_attributions(&a, &[], false).is_err());
    }

    #[test]
    fn anonymous_interpretation_rejected() {
        let mut a = interp(ScoreField::Rhythm);
        a.actor = None;
        assert!(validate_attributions(&[a], &[], false).is_err());
    }

    #[test]
    fn missing_source_ref_rejected() {
        let mut a = ancient(ScoreField::Fingering);
        a.source_ref = " ".into();
        assert!(validate_attributions(&[a], &[], false).is_err());
    }

    #[test]
    fn original_claim_needs_ancient_layer() {
        let a = vec![interp(ScoreField::PitchRealization)];
        assert!(validate_attributions(&a, &[ScoreField::PitchRealization], false).is_err());
    }

    #[test]
    fn duplicate_same_layer_rejected_multi_layer_ok() {
        let dup = vec![ancient(ScoreField::Fingering), ancient(ScoreField::Fingering)];
        assert!(validate_attributions(&dup, &[], false).is_err());
        let multi = vec![
            ancient(ScoreField::PitchRealization),
            interp(ScoreField::PitchRealization),
        ];
        assert!(validate_attributions(&multi, &[], false).is_ok());
    }

    #[test]
    fn empty_and_bypass_rejected() {
        assert!(validate_attributions(&[], &[], false).is_err());
        assert!(validate_attributions(&[ancient(ScoreField::Fingering)], &[], true).is_err());
    }

    #[test]
    fn complete_correspondence_needs_all_four() {
        let mut c = FourWayCorrespondence {
            ancient_score_ref: Some("谱本".into()),
            performer: Some("琴家".into()),
            audio_ref: None,
            modern_notation_ref: Some("记谱".into()),
            claims_complete: true,
        };
        let err = validate_correspondence(&c).unwrap_err();
        assert!(matches!(
            &err[0],
            SourceLayerError::IncompleteCorrespondence { missing } if missing == &vec!["audio_ref"]
        ));
        c.audio_ref = Some("录音".into());
        assert!(validate_correspondence(&c).is_ok());
        c.audio_ref = None;
        c.claims_complete = false;
        assert!(validate_correspondence(&c).is_ok());
    }
}
