//! 候选（拼音 / 缩写补全）—— 带槽位、可读名、来源与稳定排序。
//!
//! 只返回**当前音色允许**的候选；空前缀返回空列表；顺序确定可复现。
//! 候选不静默落槽（除非唯一，由会话决定）。

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::jianzi_text::right_action_name;
use crate::pinyin::lookup_pinyin;

use super::command::SlotKey;
use super::grammar;
use super::session::ImeSessionSnapshot;

/// 候选来源。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export_to = "CandidateSource.ts")]
pub enum CandidateSource {
    /// 拼音码表。
    Pinyin,
    /// 缩写补全（预留；当前候选查询只走拼音源）。
    Rapid,
}

/// 一个候选。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export_to = "Candidate.ts")]
pub struct Candidate {
    pub slot: SlotKey,
    pub value: String,
    pub label: String,
    pub source: CandidateSource,
    pub rank: u16,
}

fn label_for(slot: SlotKey, value: &str) -> String {
    if slot == SlotKey::RightAction {
        right_action_name(value)
    } else {
        value.to_string()
    }
}

/// 当前上下文下的候选。`prefix` 为空时返回空列表。
pub fn candidates(snapshot: &ImeSessionSnapshot, prefix: &str) -> Vec<Candidate> {
    let trimmed = prefix.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let tone = snapshot
        .state
        .tone_type
        .as_deref()
        .or(snapshot.tone_type.as_deref())
        .unwrap_or("按");
    let slot = snapshot
        .focus
        .filter(|s| !s.is_optional())
        .or_else(|| grammar::next_required(&snapshot.state, tone))
        .unwrap_or(SlotKey::RightAction);
    let allowed = grammar::options_for(tone, slot);

    let mut out: Vec<Candidate> = Vec::new();
    for value in lookup_pinyin(trimmed) {
        if !allowed.contains(&value) {
            continue;
        }
        if out.iter().any(|c| c.slot == slot && c.value == value) {
            continue;
        }
        let rank = out.len() as u16;
        out.push(Candidate {
            slot,
            label: label_for(slot, &value),
            value,
            source: CandidateSource::Pinyin,
            rank,
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ime::session::{SessionInit, new_session};

    #[test]
    fn empty_prefix_gives_nothing() {
        let snap = new_session(SessionInit {
            tone_type: Some("按".into()),
            ..Default::default()
        });
        assert!(candidates(&snap, "").is_empty());
        assert!(candidates(&snap, "   ").is_empty());
    }

    #[test]
    fn pinyin_filtered_by_current_slot() {
        let snap = new_session(SessionInit {
            tone_type: Some("按".into()),
            ..Default::default()
        });
        // 焦点在 leftFinger；gou 只给右手「勹」，应被过滤掉
        assert!(candidates(&snap, "gou").is_empty());
        // da 在左手槽只留「大」
        let list = candidates(&snap, "da");
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].slot, SlotKey::LeftFinger);
        assert_eq!(list[0].value, "大");
    }

    #[test]
    fn right_action_candidate_has_readable_label() {
        let mut snap = new_session(SessionInit {
            tone_type: Some("按".into()),
            ..Default::default()
        });
        snap.state.left_finger = Some("大".into());
        snap.state.hui = Some("九".into());
        snap.focus = Some(SlotKey::RightAction);
        let list = candidates(&snap, "gou");
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].value, "勹");
        assert_eq!(list[0].label, "勾");
        assert_eq!(list[0].source, CandidateSource::Pinyin);
        assert_eq!(list[0].rank, 0);
    }

    #[test]
    fn results_are_deterministic() {
        let snap = new_session(SessionInit {
            tone_type: Some("按".into()),
            ..Default::default()
        });
        let a = candidates(&snap, "s");
        let b = candidates(&snap, "s");
        assert_eq!(a, b);
    }
}
