//! 输入命令、效果、槽位与错误类型。

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::jianzi_rapid::Slot as RapidSlot;
use crate::jianzi_text::JianziState;

/// 输入法槽位。与 `JianziState` 字段一一对应（`rhythmMode` 由 `SetRhythm` 独立承载）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export_to = "SlotKey.ts")]
pub enum SlotKey {
    ToneType,
    LeftFinger,
    Hui,
    Fen,
    Slide,
    RightAction,
    StringNumber,
    StructureMark,
}

impl SlotKey {
    /// 全部槽位，按书写顺序（`toneType` 在首）。
    pub const ALL: [SlotKey; 8] = [
        SlotKey::ToneType,
        SlotKey::LeftFinger,
        SlotKey::Hui,
        SlotKey::Fen,
        SlotKey::Slide,
        SlotKey::RightAction,
        SlotKey::StringNumber,
        SlotKey::StructureMark,
    ];

    /// 线协议字段名（与 `JianziState` 的 camelCase 一致）。
    pub fn name(self) -> &'static str {
        match self {
            SlotKey::ToneType => "toneType",
            SlotKey::LeftFinger => "leftFinger",
            SlotKey::Hui => "hui",
            SlotKey::Fen => "fen",
            SlotKey::Slide => "slide",
            SlotKey::RightAction => "rightAction",
            SlotKey::StringNumber => "stringNumber",
            SlotKey::StructureMark => "structureMark",
        }
    }

    /// 可省略槽：未填不阻塞成字。
    pub fn is_optional(self) -> bool {
        matches!(
            self,
            SlotKey::ToneType | SlotKey::Fen | SlotKey::Slide | SlotKey::StructureMark
        )
    }

    /// 与 `jianzi_rapid::Slot` 对齐（连打文法的槽位顺序是唯一来源）。
    pub fn from_rapid(slot: RapidSlot) -> Self {
        match slot {
            RapidSlot::ToneType => SlotKey::ToneType,
            RapidSlot::LeftFinger => SlotKey::LeftFinger,
            RapidSlot::Hui => SlotKey::Hui,
            RapidSlot::Fen => SlotKey::Fen,
            RapidSlot::Slide => SlotKey::Slide,
            RapidSlot::RightAction => SlotKey::RightAction,
            RapidSlot::StringNumber => SlotKey::StringNumber,
            RapidSlot::StructureMark => SlotKey::StructureMark,
        }
    }
}

/// 读取状态里的某个槽位。
pub fn get_slot(state: &JianziState, slot: SlotKey) -> Option<&String> {
    match slot {
        SlotKey::ToneType => state.tone_type.as_ref(),
        SlotKey::LeftFinger => state.left_finger.as_ref(),
        SlotKey::Hui => state.hui.as_ref(),
        SlotKey::Fen => state.fen.as_ref(),
        SlotKey::Slide => state.slide.as_ref(),
        SlotKey::RightAction => state.right_action.as_ref(),
        SlotKey::StringNumber => state.string_number.as_ref(),
        SlotKey::StructureMark => state.structure_mark.as_ref(),
    }
}

/// 写入状态里的某个槽位（`None` 表示清空）。
pub fn set_slot(state: &mut JianziState, slot: SlotKey, value: Option<String>) {
    match slot {
        SlotKey::ToneType => state.tone_type = value,
        SlotKey::LeftFinger => state.left_finger = value,
        SlotKey::Hui => state.hui = value,
        SlotKey::Fen => state.fen = value,
        SlotKey::Slide => state.slide = value,
        SlotKey::RightAction => state.right_action = value,
        SlotKey::StringNumber => state.string_number = value,
        SlotKey::StructureMark => state.structure_mark = value,
    }
}

// ──────────────────────────────────────────────
// 错误码（全接口统一，见设计 2.2.1）
// ──────────────────────────────────────────────

pub const E_IME_BAD_REQUEST: &str = "E_IME_BAD_REQUEST";
pub const E_IME_UNKNOWN_COMMAND: &str = "E_IME_UNKNOWN_COMMAND";
pub const E_IME_UNKNOWN_SLOT: &str = "E_IME_UNKNOWN_SLOT";
pub const E_IME_VALUE_NOT_ALLOWED: &str = "E_IME_VALUE_NOT_ALLOWED";
pub const E_IME_VERSION: &str = "E_IME_VERSION";
pub const E_IME_INTERNAL: &str = "E_IME_INTERNAL";

/// 契约级错误（不是业务校验结果；业务问题走 `issues`）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImeError {
    pub code: String,
    pub message: String,
}

impl ImeError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.to_string(),
            message: message.into(),
        }
    }

    pub fn bad_request(message: impl Into<String>) -> Self {
        Self::new(E_IME_BAD_REQUEST, message)
    }

    pub fn unknown_command(message: impl Into<String>) -> Self {
        Self::new(E_IME_UNKNOWN_COMMAND, message)
    }

    pub fn unknown_slot(message: impl Into<String>) -> Self {
        Self::new(E_IME_UNKNOWN_SLOT, message)
    }

    pub fn value_not_allowed(message: impl Into<String>) -> Self {
        Self::new(E_IME_VALUE_NOT_ALLOWED, message)
    }

    pub fn version(message: impl Into<String>) -> Self {
        Self::new(E_IME_VERSION, message)
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(E_IME_INTERNAL, message)
    }
}

/// 输入命令。`type` 标签用 PascalCase，与前端门面逐字对齐。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "type")]
#[ts(export_to = "ImeCommand.ts")]
pub enum ImeCommand {
    SetTone {
        #[serde(rename = "toneType")]
        tone_type: String,
    },
    SetRhythm {
        #[serde(rename = "rhythmMode")]
        rhythm_mode: String,
    },
    SetSlot {
        slot: SlotKey,
        value: String,
    },
    ClearSlot {
        slot: SlotKey,
    },
    InputText {
        text: String,
        #[serde(default, rename = "autoCommit")]
        auto_commit: bool,
    },
    Confirm,
    Cancel,
    Undo,
    Redo,
    Reset,
    EditFrom {
        state: JianziState,
    },
}

/// 待执行效果。一次 `apply` 至多一个 `Commit`。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "type")]
#[ts(export_to = "ImeEffect.ts")]
pub enum ImeEffect {
    Commit {
        #[serde(rename = "noteDraft")]
        note_draft: NoteDraft,
    },
}

/// 一次提交的谱字。`originNoteId` 只在编辑模式下沿用原 id。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export_to = "NoteDraft.ts")]
pub struct NoteDraft {
    pub jianzi: JianziState,
    #[serde(rename = "originNoteId")]
    pub origin_note_id: Option<String>,
}

/// 应用一条命令后的完整结果。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export_to = "ImeUpdate.ts")]
pub struct ImeUpdate {
    pub snapshot: crate::ime::session::ImeSessionSnapshot,
    pub effects: Vec<ImeEffect>,
    pub issues: Vec<crate::ime::validate::ValidationIssue>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slot_names_match_state_fields() {
        let names: Vec<&str> = SlotKey::ALL.iter().map(|s| s.name()).collect();
        assert_eq!(
            names,
            [
                "toneType",
                "leftFinger",
                "hui",
                "fen",
                "slide",
                "rightAction",
                "stringNumber",
                "structureMark"
            ]
        );
    }

    #[test]
    fn optional_slots_are_the_four() {
        let optional: Vec<&str> = SlotKey::ALL
            .iter()
            .filter(|s| s.is_optional())
            .map(|s| s.name())
            .collect();
        assert_eq!(optional, ["toneType", "fen", "slide", "structureMark"]);
    }

    #[test]
    fn rapid_slot_mapping_covers_all() {
        let rapid = [
            RapidSlot::ToneType,
            RapidSlot::LeftFinger,
            RapidSlot::Hui,
            RapidSlot::Fen,
            RapidSlot::Slide,
            RapidSlot::RightAction,
            RapidSlot::StringNumber,
            RapidSlot::StructureMark,
        ];
        let mapped: Vec<&str> = rapid
            .iter()
            .map(|s| SlotKey::from_rapid(*s).name())
            .collect();
        assert_eq!(
            mapped,
            SlotKey::ALL.iter().map(|s| s.name()).collect::<Vec<_>>()
        );
    }

    #[test]
    fn get_set_slot_roundtrip() {
        let mut state = JianziState::default();
        for slot in SlotKey::ALL {
            set_slot(&mut state, slot, Some(format!("v-{}", slot.name())));
        }
        for slot in SlotKey::ALL {
            assert_eq!(
                get_slot(&state, slot).map(String::as_str),
                Some(format!("v-{}", slot.name()).as_str())
            );
        }
        for slot in SlotKey::ALL {
            set_slot(&mut state, slot, None);
        }
        for slot in SlotKey::ALL {
            assert!(get_slot(&state, slot).is_none());
        }
    }

    #[test]
    fn command_serde_shapes_are_pascal_type_camel_fields() {
        let cases = [
            (
                ImeCommand::SetSlot {
                    slot: SlotKey::Hui,
                    value: "九".into(),
                },
                r#"{"type":"SetSlot","slot":"hui","value":"九"}"#,
            ),
            (
                ImeCommand::InputText {
                    text: "djg4".into(),
                    auto_commit: true,
                },
                r#"{"type":"InputText","text":"djg4","autoCommit":true}"#,
            ),
            (ImeCommand::Confirm, r#"{"type":"Confirm"}"#),
        ];
        for (cmd, expected) in cases {
            assert_eq!(serde_json::to_string(&cmd).expect("序列化"), expected);
            let back: ImeCommand = serde_json::from_str(expected).expect("反序列化");
            assert_eq!(back, cmd);
        }
    }

    #[test]
    fn effect_commit_shape() {
        let effect = ImeEffect::Commit {
            note_draft: NoteDraft {
                jianzi: JianziState::default(),
                origin_note_id: Some("note-1".into()),
            },
        };
        let json = serde_json::to_value(&effect).expect("序列化");
        assert_eq!(json["type"], "Commit");
        assert_eq!(json["noteDraft"]["originNoteId"], "note-1");
    }

    #[test]
    fn error_constructors_and_codes() {
        assert_eq!(ImeError::version("v").code, E_IME_VERSION);
        assert_eq!(ImeError::bad_request("x").code, E_IME_BAD_REQUEST);
        assert_eq!(
            ImeError::value_not_allowed("x").code,
            E_IME_VALUE_NOT_ALLOWED
        );
    }
}
