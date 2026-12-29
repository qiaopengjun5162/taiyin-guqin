//! 多声部先创作后分组、长音格缝、课堂播放组合与听审三问校验。
//!
//! 规格：`docs/sdd/multi-voice-classroom/spec.md`。
//! 核心纪律：音符先创作、分组后补，未分组必须显式列出不许
//! 静默归入第一声部；长音格缝是节拍信息少一道即误读；
//! 听审三问缺一不可且必须写听感备注，不合成总分不排名。

use std::collections::BTreeSet;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VoiceGroupError {
    /// 同一音符被分到两个声部（或同一声部两次）。
    DuplicateAssignment(usize),
    /// 音符下标越界。
    NoteOutOfRange(usize),
    /// 声部没有音符，或声部 id 为空。
    EmptyVoice(String),
    /// 长音时值非正，或声明格缝数与口径不符。
    SeamMismatch { declared: usize, expected: usize },
    /// 播放定位/循环/节拍器组合非法。
    InvalidClassroomCombo(String),
    /// 听审自检卡不完整（缺问/空备注/无对象）。
    IncompleteListeningCard(String),
}

impl std::fmt::Display for VoiceGroupError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::DuplicateAssignment(i) => write!(f, "音符 {i} 被重复分配声部"),
            Self::NoteOutOfRange(i) => write!(f, "音符下标 {i} 越界"),
            Self::EmptyVoice(id) => write!(f, "声部 {id:?} 为空或 id 为空"),
            Self::SeamMismatch { declared, expected } => {
                write!(f, "长音格缝声明 {declared} 道，口径应为 {expected} 道")
            }
            Self::InvalidClassroomCombo(msg) => write!(f, "课堂播放组合非法: {msg}"),
            Self::IncompleteListeningCard(msg) => write!(f, "听审自检卡不完整: {msg}"),
        }
    }
}

impl std::error::Error for VoiceGroupError {}

/// 一个声部的分组结果：声部 id + 其音符下标（时间顺序由调用方保证，
/// 本校验只管分配完整性，跨声部时间重叠合法）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VoiceAssignment {
    pub voice_id: String,
    pub note_indices: Vec<usize>,
}

/// 校验先创作后分组的分配结果，返回未分组音符下标清单（升序）。
///
/// 拒绝：重复分配、越界、空声部、空 id。未分组不是错误，
/// 但必须显式返回，不许静默当作第一声部。
pub fn validate_voice_grouping(
    note_count: usize,
    assignments: &[VoiceAssignment],
) -> Result<Vec<usize>, VoiceGroupError> {
    let mut seen: BTreeSet<usize> = BTreeSet::new();
    for assignment in assignments {
        if assignment.voice_id.trim().is_empty() || assignment.note_indices.is_empty() {
            return Err(VoiceGroupError::EmptyVoice(assignment.voice_id.clone()));
        }
        for &index in &assignment.note_indices {
            if index >= note_count {
                return Err(VoiceGroupError::NoteOutOfRange(index));
            }
            if !seen.insert(index) {
                return Err(VoiceGroupError::DuplicateAssignment(index));
            }
        }
    }
    Ok((0..note_count).filter(|i| !seen.contains(i)).collect())
}

/// 长音内部节拍格缝数口径：时值 `duration_beats` 拍、格为 1 拍，
/// 缝数 = ceil(时值) - 1；1 拍以内为 0。非正时值返回 None。
pub fn expected_beat_seams(duration_beats: f64) -> Option<usize> {
    if !duration_beats.is_finite() || duration_beats <= 0.0 {
        return None;
    }
    let cells = duration_beats.ceil() as usize;
    Some(cells.saturating_sub(1))
}

/// 校验长音声明的格缝数与口径一致。
pub fn validate_beat_seams(
    duration_beats: f64,
    declared_seams: usize,
) -> Result<(), VoiceGroupError> {
    match expected_beat_seams(duration_beats) {
        Some(expected) if expected == declared_seams => Ok(()),
        Some(expected) => Err(VoiceGroupError::SeamMismatch {
            declared: declared_seams,
            expected,
        }),
        None => Err(VoiceGroupError::SeamMismatch {
            declared: declared_seams,
            expected: 0,
        }),
    }
}

/// 课堂播放组合：定位点 + 可选循环区间 + 可选节拍器 BPM。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ClassroomCombo {
    /// 定位起始音下标。
    pub locate_index: usize,
    /// 循环区间 [start, end)，None 为不循环。
    pub loop_range: Option<(usize, usize)>,
    /// 节拍器 BPM，None 为不开。
    pub metronome_bpm: Option<u32>,
}

/// 校验课堂组合合法性：定位在谱内；循环非空、在谱内且定位
/// 落在循环内；BPM 在 30–240（含端点），超出拒绝不钳制。
pub fn validate_classroom_combo(
    note_count: usize,
    combo: &ClassroomCombo,
) -> Result<(), VoiceGroupError> {
    if combo.locate_index >= note_count {
        return Err(VoiceGroupError::InvalidClassroomCombo(format!(
            "定位点 {} 越界（共 {note_count} 音）",
            combo.locate_index
        )));
    }
    if let Some((start, end)) = combo.loop_range {
        if start >= end || end > note_count {
            return Err(VoiceGroupError::InvalidClassroomCombo(format!(
                "循环区间 [{start}, {end}) 为空或越界（共 {note_count} 音）"
            )));
        }
        if combo.locate_index < start || combo.locate_index >= end {
            return Err(VoiceGroupError::InvalidClassroomCombo(format!(
                "定位点 {} 不在循环区间 [{start}, {end}) 内",
                combo.locate_index
            )));
        }
    }
    if let Some(bpm) = combo.metronome_bpm
        && !(30..=240).contains(&bpm)
    {
        return Err(VoiceGroupError::InvalidClassroomCombo(format!(
            "节拍器 BPM {bpm} 超出 30–240"
        )));
    }
    Ok(())
}

/// 听审三问的单问判定。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ListeningVerdict {
    Pass,
    Concern,
    Fail,
}

/// 听审自检卡：对象标识 + 三问（判定 + 听感备注）。
/// 三问不合成总分、不排名；concern/fail 必须能直接定位。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ListeningCard {
    /// 对象标识：哪段录音/哪次跟弹，无对象拒绝。
    pub subject_id: String,
    /// 乐句衔接。
    pub phrase_connection: Option<(ListeningVerdict, String)>,
    /// 音色相似。
    pub timbre_similarity: Option<(ListeningVerdict, String)>,
    /// 技法自然。
    pub technique_naturalness: Option<(ListeningVerdict, String)>,
}

/// 校验自检卡完整性：对象非空、三问齐全、每问备注非空。
pub fn validate_listening_card(card: &ListeningCard) -> Result<(), VoiceGroupError> {
    if card.subject_id.trim().is_empty() {
        return Err(VoiceGroupError::IncompleteListeningCard(
            "缺对象标识（哪段录音/哪次跟弹）".to_string(),
        ));
    }
    let questions = [
        ("乐句衔接", &card.phrase_connection),
        ("音色相似", &card.timbre_similarity),
        ("技法自然", &card.technique_naturalness),
    ];
    for (name, answer) in questions {
        match answer {
            None => {
                return Err(VoiceGroupError::IncompleteListeningCard(format!(
                    "缺「{name}」一问"
                )));
            }
            Some((_, note)) if note.trim().is_empty() => {
                return Err(VoiceGroupError::IncompleteListeningCard(format!(
                    "「{name}」缺听感备注，只打勾不算听审"
                )));
            }
            Some(_) => {}
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn assignment(id: &str, indices: &[usize]) -> VoiceAssignment {
        VoiceAssignment {
            voice_id: id.to_string(),
            note_indices: indices.to_vec(),
        }
    }

    #[test]
    fn grouping_ok_and_ungrouped_listed() {
        let ungrouped = validate_voice_grouping(
            5,
            &[assignment("旋律", &[0, 2, 4]), assignment("伴奏", &[1])],
        )
        .unwrap();
        assert_eq!(ungrouped, vec![3]);
    }

    #[test]
    fn grouping_rejects_duplicate_out_of_range_and_empty() {
        assert_eq!(
            validate_voice_grouping(3, &[assignment("a", &[0, 1]), assignment("b", &[1])]),
            Err(VoiceGroupError::DuplicateAssignment(1))
        );
        assert_eq!(
            validate_voice_grouping(3, &[assignment("a", &[3])]),
            Err(VoiceGroupError::NoteOutOfRange(3))
        );
        assert!(matches!(
            validate_voice_grouping(3, &[assignment("a", &[])]),
            Err(VoiceGroupError::EmptyVoice(_))
        ));
        assert!(matches!(
            validate_voice_grouping(3, &[assignment(" ", &[0])]),
            Err(VoiceGroupError::EmptyVoice(_))
        ));
    }

    #[test]
    fn beat_seams_caliber() {
        assert_eq!(expected_beat_seams(4.0), Some(3));
        assert_eq!(expected_beat_seams(2.5), Some(2));
        assert_eq!(expected_beat_seams(0.5), Some(0));
        assert_eq!(expected_beat_seams(1.0), Some(0));
        assert_eq!(expected_beat_seams(0.0), None);
        assert!(validate_beat_seams(4.0, 3).is_ok());
        assert!(validate_beat_seams(4.0, 2).is_err());
        assert!(validate_beat_seams(-1.0, 0).is_err());
    }

    #[test]
    fn classroom_combo_rules() {
        let ok = ClassroomCombo {
            locate_index: 4,
            loop_range: Some((4, 12)),
            metronome_bpm: Some(72),
        };
        assert!(validate_classroom_combo(16, &ok).is_ok());
        let locate_outside_loop = ClassroomCombo {
            locate_index: 0,
            ..ok
        };
        assert!(validate_classroom_combo(16, &locate_outside_loop).is_err());
        let empty_loop = ClassroomCombo {
            locate_index: 4,
            loop_range: Some((4, 4)),
            metronome_bpm: None,
        };
        assert!(validate_classroom_combo(16, &empty_loop).is_err());
        let bpm_out = ClassroomCombo {
            locate_index: 0,
            loop_range: None,
            metronome_bpm: Some(300),
        };
        assert!(validate_classroom_combo(16, &bpm_out).is_err());
        let locate_oob = ClassroomCombo {
            locate_index: 16,
            loop_range: None,
            metronome_bpm: None,
        };
        assert!(validate_classroom_combo(16, &locate_oob).is_err());
    }

    fn full_card() -> ListeningCard {
        ListeningCard {
            subject_id: "跟弹录音 2026-12-29 第2遍".to_string(),
            phrase_connection: Some((ListeningVerdict::Concern, "第二句起音抢了半拍".to_string())),
            timbre_similarity: Some((ListeningVerdict::Pass, "散音音色接近示范".to_string())),
            technique_naturalness: Some((ListeningVerdict::Fail, "绰音滑动生硬".to_string())),
        }
    }

    #[test]
    fn listening_card_complete_passes() {
        assert!(validate_listening_card(&full_card()).is_ok());
    }

    #[test]
    fn listening_card_rejects_missing_question_note_and_subject() {
        let mut card = full_card();
        card.timbre_similarity = None;
        assert!(validate_listening_card(&card).is_err());
        let mut card = full_card();
        card.phrase_connection = Some((ListeningVerdict::Pass, "  ".to_string()));
        assert!(validate_listening_card(&card).is_err());
        let mut card = full_card();
        card.subject_id = String::new();
        assert!(validate_listening_card(&card).is_err());
    }
}
