//! 扒谱闭环：生成草稿 → 精修 → 跟练 → 沉淀的阶段门与权限校验。
//!
//! 规格：`docs/sdd/transcription-loop/spec.md`（吸收 JazzTranscriber
//! 闭环结构；其准确率 / 版权 / 收费说法未核验，不引用）。
//! 核心纪律：不许跳级沉淀、未校对不许分享、权利未知不许公开、
//! 校对版只读（批注与改动走私人副本）、跟练参数越界拒绝不钳制。

use std::collections::BTreeSet;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TranscriptionLoopError {
    /// 阶段跳转非法（跳级 / 沉淀后原地改）。
    IllegalTransition { from: Stage, to: Stage },
    /// 沉淀阶段门缺件（出处 / 权利登记 / 校对人）。
    ArchiveGate(String),
    /// 曲库条目不合契约（空 id / 空标题 / 重复 id）。
    InvalidEntry(String),
    /// 升层被权限门拒绝（未校对分享 / 权利未知公开）。
    VisibilityGate(String),
    /// 私人副本 / 批注隔离被破坏。
    CopyIsolation(String),
    /// 跟练会话参数非法（时间轴 / Loop / 变速 / 移调）。
    InvalidPracticeParams(String),
}

impl std::fmt::Display for TranscriptionLoopError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::IllegalTransition { from, to } => {
                write!(
                    f,
                    "阶段跳转非法: {from:?} → {to:?}（不许跳级，沉淀后改动走私人副本）"
                )
            }
            Self::ArchiveGate(msg) => write!(f, "沉淀阶段门未过: {msg}"),
            Self::InvalidEntry(msg) => write!(f, "曲库条目不合契约: {msg}"),
            Self::VisibilityGate(msg) => write!(f, "可见层升层被拒: {msg}"),
            Self::CopyIsolation(msg) => write!(f, "私人副本隔离被破坏: {msg}"),
            Self::InvalidPracticeParams(msg) => write!(f, "跟练参数非法: {msg}"),
        }
    }
}

impl std::error::Error for TranscriptionLoopError {}

/// 闭环四阶段。`Archived` 为终态。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Stage {
    /// 生成草稿（转谱 / 导入得到的未校对谱）。
    Draft,
    /// 精修（改谱 + 谱面批注）。
    Refining,
    /// 跟练（跟弹判定 / 慢练 / Loop）。
    Practicing,
    /// 沉淀（进入校对曲库，只读）。
    Archived,
}

/// 校验阶段跳转。合法：向前一格，以及跟练回退精修。
pub fn validate_transition(from: Stage, to: Stage) -> Result<(), TranscriptionLoopError> {
    let legal = matches!(
        (from, to),
        (Stage::Draft, Stage::Refining)
            | (Stage::Refining, Stage::Practicing)
            | (Stage::Practicing, Stage::Refining)
            | (Stage::Practicing, Stage::Archived)
    );
    if legal {
        Ok(())
    } else {
        Err(TranscriptionLoopError::IllegalTransition { from, to })
    }
}

/// 权利状态。未知也算已登记，但不许公开（REQ-3）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RightsStatus {
    /// 自有（自创 / 自家谱本）。
    Owned,
    /// 已获授权。
    Licensed,
    /// 公版。
    PublicDomain,
    /// 未知（未核查）。
    Unknown,
}

/// 校对状态。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProofStatus {
    /// 未校对。
    Unproofed,
    /// 已校对。
    Proofed,
}

/// 可见层：私人 < 分享 < 公开。
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Visibility {
    Private,
    Shared,
    Public,
}

/// 校对曲库条目（冷启动契约：出处 / 权利 / 校对三件套）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LibraryEntry {
    pub id: String,
    pub title: String,
    /// 出处：谱本 / 录音 / 老师 / 自创，非空。
    pub provenance: String,
    pub rights: RightsStatus,
    pub proof: ProofStatus,
    /// 校对人；已校对时必须非空。
    pub proofreader: Option<String>,
    pub visibility: Visibility,
}

/// 校验单条曲库条目契约，并校验沉淀阶段门
/// （出处非空、已校对必须有校对人）。
pub fn validate_entry(entry: &LibraryEntry) -> Result<(), TranscriptionLoopError> {
    if entry.id.trim().is_empty() {
        return Err(TranscriptionLoopError::InvalidEntry("id 为空".into()));
    }
    if entry.title.trim().is_empty() {
        return Err(TranscriptionLoopError::InvalidEntry(format!(
            "条目 {:?} 标题为空",
            entry.id
        )));
    }
    if entry.provenance.trim().is_empty() {
        return Err(TranscriptionLoopError::ArchiveGate(format!(
            "条目 {:?} 出处为空，沉淀必须可追溯",
            entry.id
        )));
    }
    if entry.proof == ProofStatus::Proofed
        && entry
            .proofreader
            .as_deref()
            .map(str::trim)
            .unwrap_or("")
            .is_empty()
    {
        return Err(TranscriptionLoopError::ArchiveGate(format!(
            "条目 {:?} 标已校对但无校对人",
            entry.id
        )));
    }
    Ok(())
}

/// 校验整库：逐条契约 + id 不重复。
pub fn validate_library(entries: &[LibraryEntry]) -> Result<(), TranscriptionLoopError> {
    let mut seen: BTreeSet<&str> = BTreeSet::new();
    for entry in entries {
        validate_entry(entry)?;
        if !seen.insert(entry.id.as_str()) {
            return Err(TranscriptionLoopError::InvalidEntry(format!(
                "id {:?} 重复，出处不可追溯",
                entry.id
            )));
        }
    }
    Ok(())
}

/// 校验可见层变更。降层永远允许；升分享须已校对；
/// 升公开须已校对且权利状态不是未知。
pub fn validate_visibility_change(
    entry: &LibraryEntry,
    to: Visibility,
) -> Result<(), TranscriptionLoopError> {
    if to <= entry.visibility {
        return Ok(());
    }
    if entry.proof != ProofStatus::Proofed {
        return Err(TranscriptionLoopError::VisibilityGate(format!(
            "条目 {:?} 未校对，不许升到 {to:?}",
            entry.id
        )));
    }
    if to == Visibility::Public && entry.rights == RightsStatus::Unknown {
        return Err(TranscriptionLoopError::VisibilityGate(format!(
            "条目 {:?} 权利状态未知，不许公开",
            entry.id
        )));
    }
    Ok(())
}

/// 私人副本：指向来源条目，批注 / 变速 / 移调只作用于副本。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PrivateCopy {
    pub copy_id: String,
    pub source_entry_id: String,
}

/// 校验私人副本隔离：副本 id 非空且 ≠ 来源 id，来源非空。
pub fn validate_private_copy(copy: &PrivateCopy) -> Result<(), TranscriptionLoopError> {
    if copy.copy_id.trim().is_empty() || copy.source_entry_id.trim().is_empty() {
        return Err(TranscriptionLoopError::CopyIsolation(
            "副本 id 与来源 id 都必须非空".into(),
        ));
    }
    if copy.copy_id == copy.source_entry_id {
        return Err(TranscriptionLoopError::CopyIsolation(format!(
            "副本 id {:?} 与来源相同，等于原地改校对版",
            copy.copy_id
        )));
    }
    Ok(())
}

/// 校验批注写入目标：已沉淀校对版只读，批注必须写私人副本。
/// `target_is_archived_entry` 为真即拒绝。
pub fn validate_annotation_target(
    target_id: &str,
    target_is_archived_entry: bool,
) -> Result<(), TranscriptionLoopError> {
    if target_id.trim().is_empty() {
        return Err(TranscriptionLoopError::CopyIsolation("批注目标为空".into()));
    }
    if target_is_archived_entry {
        return Err(TranscriptionLoopError::CopyIsolation(format!(
            "批注目标 {:?} 是已沉淀校对版，只读；请派生私人副本再批注",
            target_id
        )));
    }
    Ok(())
}

/// 乐句库条目：从私人副本截取，必须可追溯。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PhraseEntry {
    pub phrase_id: String,
    /// 来源私人副本 id，非空。
    pub source_copy_id: String,
    /// 谱字区间 [start, end)。
    pub start: usize,
    pub end: usize,
}

/// 校验乐句条目：有来源、区间非空、在谱内。
pub fn validate_phrase(
    phrase: &PhraseEntry,
    note_count: usize,
) -> Result<(), TranscriptionLoopError> {
    if phrase.phrase_id.trim().is_empty() || phrase.source_copy_id.trim().is_empty() {
        return Err(TranscriptionLoopError::CopyIsolation(
            "乐句 id 与来源副本 id 都必须非空，无来源不许入库".into(),
        ));
    }
    if phrase.start >= phrase.end || phrase.end > note_count {
        return Err(TranscriptionLoopError::CopyIsolation(format!(
            "乐句区间 [{}, {}) 为空或越界（谱面 {note_count} 个谱字）",
            phrase.start, phrase.end
        )));
    }
    Ok(())
}

/// 跟练会话参数。
#[derive(Debug, Clone, PartialEq)]
pub struct PracticeParams {
    /// 同步高亮时间轴：谱字 → 音频时间（秒），单调不减。
    pub highlight_timeline_secs: Vec<f64>,
    /// Loop 谱字区间 [start, end)。
    pub loop_start: usize,
    pub loop_end: usize,
    /// 变速倍率，合法 0.25–2.0。
    pub speed_factor: f64,
    /// 移调半音数，合法 −12..=12。
    pub transpose_semitones: i32,
}

/// 校验跟练参数：越界拒绝，不静默钳制；时间轴乱序拒绝，不排序掩盖。
pub fn validate_practice_params(
    params: &PracticeParams,
    note_count: usize,
) -> Result<(), TranscriptionLoopError> {
    let bad = |msg: String| TranscriptionLoopError::InvalidPracticeParams(msg);
    if params.highlight_timeline_secs.len() != note_count {
        return Err(bad(format!(
            "高亮时间轴 {} 点与谱面 {note_count} 个谱字对不上",
            params.highlight_timeline_secs.len()
        )));
    }
    let mut prev = f64::NEG_INFINITY;
    for (i, t) in params.highlight_timeline_secs.iter().enumerate() {
        if !t.is_finite() || *t < 0.0 {
            return Err(bad(format!("时间轴第 {} 点 {t} 非有限非负数", i + 1)));
        }
        if *t < prev {
            return Err(bad(format!(
                "时间轴第 {} 点 {t} 小于前一点 {prev}，乱序不许排序掩盖",
                i + 1
            )));
        }
        prev = *t;
    }
    if params.loop_start >= params.loop_end || params.loop_end > note_count {
        return Err(bad(format!(
            "Loop 区间 [{}, {}) 为空或越界（谱面 {note_count} 个谱字）",
            params.loop_start, params.loop_end
        )));
    }
    if !params.speed_factor.is_finite() || !(0.25..=2.0).contains(&params.speed_factor) {
        return Err(bad(format!(
            "变速倍率 {} 越界（合法 0.25–2.0），拒绝不钳制",
            params.speed_factor
        )));
    }
    if !(-12..=12).contains(&params.transpose_semitones) {
        return Err(bad(format!(
            "移调 {} 半音越界（合法 −12..=12）",
            params.transpose_semitones
        )));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(proof: ProofStatus, rights: RightsStatus, visibility: Visibility) -> LibraryEntry {
        LibraryEntry {
            id: "yulan-01".into(),
            title: "碣石调·幽兰（节选）".into(),
            provenance: "浙派谱本，老师校对".into(),
            rights,
            proof,
            proofreader: Some("老师".into()),
            visibility,
        }
    }

    #[test]
    fn legal_transitions_pass_and_skips_rejected() {
        for (from, to) in [
            (Stage::Draft, Stage::Refining),
            (Stage::Refining, Stage::Practicing),
            (Stage::Practicing, Stage::Refining),
            (Stage::Practicing, Stage::Archived),
        ] {
            assert!(validate_transition(from, to).is_ok(), "{from:?}->{to:?}");
        }
        for (from, to) in [
            (Stage::Draft, Stage::Practicing),
            (Stage::Draft, Stage::Archived),
            (Stage::Refining, Stage::Archived),
            (Stage::Archived, Stage::Refining),
            (Stage::Draft, Stage::Draft),
        ] {
            assert!(validate_transition(from, to).is_err(), "{from:?}->{to:?}");
        }
    }

    #[test]
    fn archive_gate_requires_provenance_and_proofreader() {
        let mut e = entry(
            ProofStatus::Proofed,
            RightsStatus::Owned,
            Visibility::Private,
        );
        assert!(validate_entry(&e).is_ok());
        e.provenance = "  ".into();
        assert!(validate_entry(&e).is_err());
        let mut e = entry(
            ProofStatus::Proofed,
            RightsStatus::Owned,
            Visibility::Private,
        );
        e.proofreader = None;
        assert!(validate_entry(&e).is_err());
    }

    #[test]
    fn library_rejects_duplicate_ids() {
        let e = entry(
            ProofStatus::Proofed,
            RightsStatus::Owned,
            Visibility::Private,
        );
        assert!(validate_library(&[e.clone(), e]).is_err());
    }

    #[test]
    fn visibility_gates() {
        let unproofed = entry(
            ProofStatus::Unproofed,
            RightsStatus::Owned,
            Visibility::Private,
        );
        assert!(validate_visibility_change(&unproofed, Visibility::Shared).is_err());
        let unknown_rights = entry(
            ProofStatus::Proofed,
            RightsStatus::Unknown,
            Visibility::Shared,
        );
        assert!(validate_visibility_change(&unknown_rights, Visibility::Public).is_err());
        // 降层永远允许。
        assert!(validate_visibility_change(&unknown_rights, Visibility::Private).is_ok());
        let clear = entry(
            ProofStatus::Proofed,
            RightsStatus::PublicDomain,
            Visibility::Shared,
        );
        assert!(validate_visibility_change(&clear, Visibility::Public).is_ok());
    }

    #[test]
    fn copy_isolation_and_phrase_traceability() {
        let copy = PrivateCopy {
            copy_id: "copy-1".into(),
            source_entry_id: "yulan-01".into(),
        };
        assert!(validate_private_copy(&copy).is_ok());
        let same = PrivateCopy {
            copy_id: "yulan-01".into(),
            source_entry_id: "yulan-01".into(),
        };
        assert!(validate_private_copy(&same).is_err());
        assert!(validate_annotation_target("copy-1", false).is_ok());
        assert!(validate_annotation_target("yulan-01", true).is_err());
        let phrase = PhraseEntry {
            phrase_id: "p1".into(),
            source_copy_id: "copy-1".into(),
            start: 2,
            end: 6,
        };
        assert!(validate_phrase(&phrase, 10).is_ok());
        let orphan = PhraseEntry {
            source_copy_id: "".into(),
            ..phrase.clone()
        };
        assert!(validate_phrase(&orphan, 10).is_err());
        let empty = PhraseEntry {
            start: 6,
            end: 6,
            ..phrase
        };
        assert!(validate_phrase(&empty, 10).is_err());
    }

    #[test]
    fn practice_params_reject_not_clamp() {
        let ok = PracticeParams {
            highlight_timeline_secs: vec![0.0, 0.5, 1.0, 1.5],
            loop_start: 1,
            loop_end: 3,
            speed_factor: 0.25,
            transpose_semitones: -12,
        };
        assert!(validate_practice_params(&ok, 4).is_ok());
        let edge = PracticeParams {
            speed_factor: 2.0,
            transpose_semitones: 12,
            ..ok.clone()
        };
        assert!(validate_practice_params(&edge, 4).is_ok());
        for bad in [
            PracticeParams {
                speed_factor: 0.1,
                ..ok.clone()
            },
            PracticeParams {
                speed_factor: 2.5,
                ..ok.clone()
            },
            PracticeParams {
                transpose_semitones: 13,
                ..ok.clone()
            },
            PracticeParams {
                transpose_semitones: -13,
                ..ok.clone()
            },
            PracticeParams {
                highlight_timeline_secs: vec![0.0, 1.0, 0.5, 1.5],
                ..ok.clone()
            },
            PracticeParams {
                highlight_timeline_secs: vec![0.0, -0.5, 1.0, 1.5],
                ..ok.clone()
            },
            PracticeParams {
                loop_start: 3,
                loop_end: 3,
                ..ok.clone()
            },
        ] {
            assert!(validate_practice_params(&bad, 4).is_err(), "{bad:?}");
        }
    }
}
