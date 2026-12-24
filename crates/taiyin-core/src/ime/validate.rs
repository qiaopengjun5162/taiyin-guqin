//! 校验约束表 —— 单一来源、可枚举、可追溯依据。
//!
//! 表是数据（[`CONSTRAINT_DEFS`]），求值是纯函数（[`validate`]）。
//! 硬约束（`Block`）阻断提交；软提示（`Warn`）只展示。
//! 未核实领域限制（spec Q-1~Q-5）不写成硬约束——`C-HUI-13-FEN` 只作 `Warn`。

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::jianzi_text::{JianziState, is_complete};

use super::command::SlotKey;
use super::grammar;

/// 问题级别。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export_to = "IssueLevel.ts")]
pub enum IssueLevel {
    /// 硬阻断：不满足则不能提交。
    Block,
    /// 软提示：不阻断提交。
    Warn,
}

/// 一条校验问题。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export_to = "ValidationIssue.ts")]
pub struct ValidationIssue {
    pub id: String,
    pub level: IssueLevel,
    pub slot: Option<SlotKey>,
    #[serde(rename = "messageKey")]
    pub message_key: String,
    pub params: BTreeMap<String, String>,
}

/// 约束定义（数据行）。
#[derive(Debug, Clone, PartialEq)]
pub struct ConstraintDef {
    pub id: &'static str,
    pub level: IssueLevel,
    pub scope: &'static str,
    pub message_key: &'static str,
    pub basis: &'static str,
}

/// 约束表。顺序即输出顺序。
pub const CONSTRAINT_DEFS: &[ConstraintDef] = &[
    ConstraintDef {
        id: "C-COMPLETE-SAN",
        level: IssueLevel::Block,
        scope: "tone:散",
        message_key: "ime.issue.completeSan",
        basis: "jianzi_text::is_complete（前端/核心同口径真值表）",
    },
    ConstraintDef {
        id: "C-COMPLETE-FAN-AN",
        level: IssueLevel::Block,
        scope: "tone:泛|按",
        message_key: "ime.issue.completeFanAn",
        basis: "jianzi_text::is_complete（同上）",
    },
    ConstraintDef {
        id: "C-TONE-UNKNOWN",
        level: IssueLevel::Block,
        scope: "toneType",
        message_key: "ime.issue.toneUnknown",
        basis: "is_complete 的 match 语义：未列出音色一律不完整",
    },
    ConstraintDef {
        id: "C-SAN-NO-LEFT",
        level: IssueLevel::Block,
        scope: "tone:散",
        message_key: "ime.issue.sanNoLeft",
        basis: "空弦无左手（现 handleSelect 清理逻辑）",
    },
    ConstraintDef {
        id: "C-SLIDE-ONLY-AN",
        level: IssueLevel::Block,
        scope: "tone:泛|散",
        message_key: "ime.issue.slideOnlyAn",
        basis: "装饰记号只在按音成立（面板条件渲染 + types.ts 注释）",
    },
    ConstraintDef {
        id: "C-FEN-FOLLOWS-HUI",
        level: IssueLevel::Block,
        scope: "slot:fen",
        message_key: "ime.issue.fenFollowsHui",
        basis: "槽位链语义：分位是徽位的细分",
    },
    ConstraintDef {
        id: "C-RIGHT-ACTION-KNOWN",
        level: IssueLevel::Block,
        scope: "slot:rightAction",
        message_key: "ime.issue.rightActionUnknown",
        basis: "DEFAULT_KEYBOARD.rightActions 与 right_action_name 映射",
    },
    ConstraintDef {
        id: "C-STRING-RANGE",
        level: IssueLevel::Block,
        scope: "slot:stringNumber",
        message_key: "ime.issue.stringRange",
        basis: "DEFAULT_KEYBOARD.stringNumbers（一～七）",
    },
    ConstraintDef {
        id: "C-HUI-13-FEN",
        level: IssueLevel::Warn,
        scope: "slot:hui",
        message_key: "ime.issue.hui13Fen",
        basis: "仅渲染降级条件（实测 2em）；记谱合法性待核实 spec Q-1，不得升级为 Block",
    },
];

/// 对外暴露约束表（只读）。
pub fn constraints() -> &'static [ConstraintDef] {
    CONSTRAINT_DEFS
}

fn issue(
    def: &ConstraintDef,
    slot: Option<SlotKey>,
    params: BTreeMap<String, String>,
) -> ValidationIssue {
    ValidationIssue {
        id: def.id.to_string(),
        level: def.level,
        slot,
        message_key: def.message_key.to_string(),
        params,
    }
}

fn params(pairs: &[(&str, String)]) -> BTreeMap<String, String> {
    pairs
        .iter()
        .map(|(k, v)| ((*k).to_string(), v.clone()))
        .collect()
}

/// 对任意状态求值约束表；不 panic，也不要求状态来自会话。
pub fn validate(state: &JianziState) -> Vec<ValidationIssue> {
    let tone = state.tone_type.as_deref();
    let mut out = Vec::new();
    for def in CONSTRAINT_DEFS {
        let hit = match def.id {
            "C-COMPLETE-SAN" => {
                tone == Some("散")
                    && (state.right_action.is_none() || state.string_number.is_none())
            }
            "C-COMPLETE-FAN-AN" => {
                matches!(tone, Some("泛") | Some("按"))
                    && (state.left_finger.is_none()
                        || state.hui.is_none()
                        || state.right_action.is_none()
                        || state.string_number.is_none())
            }
            "C-TONE-UNKNOWN" => matches!(tone, Some(t) if !grammar::TONE_TYPES.contains(&t)),
            "C-SAN-NO-LEFT" => {
                tone == Some("散")
                    && (state.left_finger.is_some()
                        || state.hui.is_some()
                        || state.fen.is_some()
                        || state.slide.is_some())
            }
            "C-SLIDE-ONLY-AN" => state.slide.is_some() && tone != Some("按"),
            "C-FEN-FOLLOWS-HUI" => state.fen.is_some() && state.hui.is_none(),
            "C-RIGHT-ACTION-KNOWN" => state.right_action.as_deref().is_some_and(|v| {
                !grammar::RIGHT_ACTIONS.contains(&v)
                    && !crate::jianzi_text::is_known_right_action(v)
            }),
            "C-STRING-RANGE" => state
                .string_number
                .as_deref()
                .is_some_and(|v| !grammar::STRING_NUMBERS.contains(&v)),
            "C-HUI-13-FEN" => state.hui.as_deref() == Some("十三") && state.fen.is_some(),
            _ => false,
        };
        if !hit {
            continue;
        }
        let (slot, p) = match def.id {
            "C-COMPLETE-SAN" => {
                let mut missing = Vec::new();
                if state.right_action.is_none() {
                    missing.push("rightAction");
                }
                if state.string_number.is_none() {
                    missing.push("stringNumber");
                }
                (
                    Some(SlotKey::RightAction),
                    params(&[("missing", missing.join(","))]),
                )
            }
            "C-COMPLETE-FAN-AN" => {
                let mut missing = Vec::new();
                for (slot, value) in [
                    (SlotKey::LeftFinger, &state.left_finger),
                    (SlotKey::Hui, &state.hui),
                    (SlotKey::RightAction, &state.right_action),
                    (SlotKey::StringNumber, &state.string_number),
                ] {
                    if value.is_none() {
                        missing.push(slot.name());
                    }
                }
                (
                    Some(SlotKey::LeftFinger),
                    params(&[("missing", missing.join(","))]),
                )
            }
            "C-TONE-UNKNOWN" => (
                Some(SlotKey::ToneType),
                params(&[("toneType", tone.unwrap_or("").to_string())]),
            ),
            "C-SAN-NO-LEFT" => (Some(SlotKey::LeftFinger), BTreeMap::new()),
            "C-SLIDE-ONLY-AN" => (
                Some(SlotKey::Slide),
                params(&[("toneType", tone.unwrap_or("").to_string())]),
            ),
            "C-FEN-FOLLOWS-HUI" => (Some(SlotKey::Fen), BTreeMap::new()),
            "C-RIGHT-ACTION-KNOWN" => (
                Some(SlotKey::RightAction),
                params(&[(
                    "rightAction",
                    state.right_action.clone().unwrap_or_default(),
                )]),
            ),
            "C-STRING-RANGE" => (
                Some(SlotKey::StringNumber),
                params(&[(
                    "stringNumber",
                    state.string_number.clone().unwrap_or_default(),
                )]),
            ),
            "C-HUI-13-FEN" => (Some(SlotKey::Hui), BTreeMap::new()),
            _ => (None, BTreeMap::new()),
        };
        out.push(issue(def, slot, p));
    }
    out
}

/// 是否可提交：完整且无硬阻断问题。
pub fn is_ready(state: &JianziState) -> bool {
    is_complete(state) && !validate(state).iter().any(|i| i.level == IssueLevel::Block)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn an() -> JianziState {
        JianziState {
            tone_type: Some("按".into()),
            left_finger: Some("大".into()),
            hui: Some("九".into()),
            right_action: Some("勹".into()),
            string_number: Some("四".into()),
            ..Default::default()
        }
    }

    fn ids(state: &JianziState) -> Vec<String> {
        validate(state).into_iter().map(|i| i.id).collect()
    }

    #[test]
    fn table_ids_are_unique_and_cover_hard_constraints() {
        let mut ids: Vec<&str> = CONSTRAINT_DEFS.iter().map(|d| d.id).collect();
        let before = ids.len();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(before, ids.len(), "约束 id 重复");
        for required in [
            "C-COMPLETE-SAN",
            "C-COMPLETE-FAN-AN",
            "C-TONE-UNKNOWN",
            "C-SAN-NO-LEFT",
            "C-SLIDE-ONLY-AN",
            "C-FEN-FOLLOWS-HUI",
            "C-RIGHT-ACTION-KNOWN",
            "C-STRING-RANGE",
            "C-HUI-13-FEN",
        ] {
            assert!(ids.contains(&required), "缺少 {required}");
        }
    }

    #[test]
    fn valid_complete_state_has_no_block() {
        assert!(ids(&an()).is_empty());
        assert!(is_ready(&an()));
    }

    #[test]
    fn unknown_or_empty_tone() {
        assert!(ids(&JianziState::default()).is_empty());
        assert!(!is_ready(&JianziState::default()));
        let s = JianziState {
            tone_type: Some("花指".into()),
            ..Default::default()
        };
        assert!(ids(&s).contains(&"C-TONE-UNKNOWN".to_string()));
    }

    #[test]
    fn san_constraints() {
        let mut s = an();
        s.tone_type = Some("散".into());
        s.left_finger = Some("大".into());
        let got = ids(&s);
        assert!(got.contains(&"C-SAN-NO-LEFT".to_string()), "{got:?}");

        let mut missing = JianziState {
            tone_type: Some("散".into()),
            right_action: Some("勹".into()),
            ..Default::default()
        };
        assert!(ids(&missing).contains(&"C-COMPLETE-SAN".to_string()));
        missing.string_number = Some("四".into());
        assert!(!ids(&missing).contains(&"C-COMPLETE-SAN".to_string()));
    }

    #[test]
    fn slide_only_an_and_fen_follows_hui() {
        let mut s = an();
        s.tone_type = Some("泛".into());
        s.slide = Some("绰".into());
        assert!(ids(&s).contains(&"C-SLIDE-ONLY-AN".to_string()));

        let mut no_hui = an();
        no_hui.fen = Some("六分".into());
        no_hui.hui = None;
        let got = ids(&no_hui);
        assert!(got.contains(&"C-FEN-FOLLOWS-HUI".to_string()));
        assert!(got.contains(&"C-COMPLETE-FAN-AN".to_string()));
    }

    #[test]
    fn unknown_right_action_and_string_range() {
        let mut s = an();
        s.right_action = Some("乱写".into());
        assert!(ids(&s).contains(&"C-RIGHT-ACTION-KNOWN".to_string()));

        let mut bad = an();
        bad.string_number = Some("八".into());
        assert!(ids(&bad).contains(&"C-STRING-RANGE".to_string()));
    }

    #[test]
    fn hui13_fen_is_warn_not_block() {
        let mut s = an();
        s.hui = Some("十三".into());
        s.fen = Some("六分".into());
        let issues = validate(&s);
        let issue = issues
            .iter()
            .find(|i| i.id == "C-HUI-13-FEN")
            .expect("应有十三徽提示");
        assert_eq!(issue.level, IssueLevel::Warn);
        assert!(is_ready(&s), "软提示不得阻断提交");
    }

    #[test]
    fn every_issue_has_message_key() {
        let mut s = an();
        s.right_action = Some("乱写".into());
        s.string_number = Some("八".into());
        for issue in validate(&s) {
            assert!(!issue.message_key.is_empty(), "{}", issue.id);
        }
    }
}
