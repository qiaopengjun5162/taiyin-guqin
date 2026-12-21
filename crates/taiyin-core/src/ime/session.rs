//! 会话纯函数：`new_session` / `apply`。
//!
//! 快照不可变，`apply` 返回新的快照与效果；阶段由快照与校验派生。
//! 清空规则、焦点推进、自动成字、本字历史都在这里集中实现。

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::jianzi_rapid;
use crate::jianzi_text::{self, JianziState};

use super::command::{ImeCommand, ImeEffect, ImeError, ImeUpdate, NoteDraft, SlotKey, set_slot};
use super::grammar;
use super::history::SlotHistory;
use super::validate::{self, IssueLevel, ValidationIssue};
use super::wire::WIRE_VERSION;

/// 会话阶段（由快照与校验派生）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export_to = "ImePhase.ts")]
pub enum ImePhase {
    Idle,
    Composing,
    Ready,
    Rejected,
}

/// 编辑来源（沿用原音符 id）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export_to = "EditOrigin.ts")]
pub struct EditOrigin {
    #[serde(rename = "noteId")]
    pub note_id: Option<String>,
}

/// 会话创建参数。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(export_to = "SessionInit.ts")]
pub struct SessionInit {
    #[serde(rename = "toneType", default)]
    pub tone_type: Option<String>,
    #[serde(rename = "rhythmMode", default)]
    pub rhythm_mode: Option<String>,
    #[serde(default)]
    pub editing: Option<JianziState>,
    #[serde(rename = "noteId", default)]
    pub note_id: Option<String>,
}

/// 会话快照。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export_to = "ImeSessionSnapshot.ts")]
pub struct ImeSessionSnapshot {
    pub version: u32,
    #[serde(rename = "toneType")]
    pub tone_type: Option<String>,
    #[serde(rename = "rhythmMode")]
    pub rhythm_mode: Option<String>,
    pub state: JianziState,
    pub focus: Option<SlotKey>,
    pub phase: ImePhase,
    pub history: SlotHistory,
    pub origin: Option<EditOrigin>,
    /// 最近一次被拒绝的原因（messageKey）；成功输入后清空。
    pub rejected: Option<String>,
}

fn sync_context(snapshot: &mut ImeSessionSnapshot) {
    snapshot.tone_type = snapshot.state.tone_type.clone();
    snapshot.rhythm_mode = snapshot.state.rhythm_mode.clone();
}

fn derive_phase(snapshot: &ImeSessionSnapshot) -> ImePhase {
    if snapshot.rejected.is_some() {
        return ImePhase::Rejected;
    }
    if grammar::is_empty_parts(&snapshot.state) {
        return ImePhase::Idle;
    }
    if validate::is_ready(&snapshot.state) {
        ImePhase::Ready
    } else {
        ImePhase::Composing
    }
}

fn tone_of(snapshot: &ImeSessionSnapshot) -> String {
    snapshot
        .state
        .tone_type
        .clone()
        .unwrap_or_else(|| "散".to_string())
}

/// 创建一个输入会话快照。
pub fn new_session(init: SessionInit) -> ImeSessionSnapshot {
    let editing_present = init.editing.is_some();
    let mut state = init.editing.clone().unwrap_or_default();
    match init.tone_type {
        Some(tone) => state.tone_type = Some(tone),
        None if state.tone_type.is_none() => state.tone_type = Some("散".into()),
        None => {}
    }
    if let Some(rhythm) = init.rhythm_mode {
        state.rhythm_mode = Some(rhythm);
    }
    let origin = editing_present.then(|| EditOrigin {
        note_id: init.note_id.clone(),
    });
    let focus = grammar::next_required(&state, state.tone_type.as_deref().unwrap_or("散"));
    let mut snapshot = ImeSessionSnapshot {
        version: WIRE_VERSION,
        tone_type: state.tone_type.clone(),
        rhythm_mode: state.rhythm_mode.clone(),
        state,
        focus,
        phase: ImePhase::Idle,
        history: SlotHistory::default(),
        origin,
        rejected: None,
    };
    snapshot.phase = derive_phase(&snapshot);
    snapshot
}

fn cleanup_for_tone(state: &mut JianziState, tone: &str) {
    if tone == "散" {
        state.left_finger = None;
        state.hui = None;
        state.fen = None;
        state.slide = None;
    }
    if tone != "按" {
        state.slide = None;
    }
}

fn commit(snapshot: &mut ImeSessionSnapshot, effects: &mut Vec<ImeEffect>) -> bool {
    if !validate::is_ready(&snapshot.state) {
        return false;
    }
    let origin_note_id = snapshot.origin.as_ref().and_then(|o| o.note_id.clone());
    effects.push(ImeEffect::Commit {
        note_draft: NoteDraft {
            jianzi: snapshot.state.clone(),
            origin_note_id,
        },
    });
    // 下一字语境：只保留音色与节奏
    let tone = snapshot.state.tone_type.clone();
    let rhythm = snapshot.state.rhythm_mode.clone();
    snapshot.state = JianziState {
        tone_type: tone.clone(),
        rhythm_mode: rhythm,
        ..Default::default()
    };
    snapshot.tone_type = tone;
    snapshot.rhythm_mode = snapshot.state.rhythm_mode.clone();
    snapshot.history.clear();
    snapshot.origin = None;
    snapshot.rejected = None;
    snapshot.focus = grammar::next_required(&snapshot.state, &tone_of(snapshot));
    true
}

fn rapid_state_into(
    base_tone: &str,
    rhythm: Option<String>,
    parsed: &jianzi_rapid::RapidState,
) -> JianziState {
    JianziState {
        tone_type: parsed
            .tone_type
            .clone()
            .or_else(|| Some(base_tone.to_string())),
        rhythm_mode: rhythm,
        left_finger: parsed.left_finger.clone(),
        hui: parsed.hui.clone(),
        fen: parsed.fen.clone(),
        slide: parsed.slide.clone(),
        right_action: parsed.right_action.clone(),
        string_number: parsed.string_number.clone(),
        structure_mark: parsed.structure_mark.clone(),
    }
}

fn record_and_advance(
    snapshot: &mut ImeSessionSnapshot,
    before: JianziState,
    focus_before: Option<SlotKey>,
    focus_after: Option<SlotKey>,
) {
    snapshot
        .history
        .record(&before, &snapshot.state, focus_before);
    snapshot.focus = focus_after;
    snapshot.rejected = None;
}

fn input_text(
    snapshot: &mut ImeSessionSnapshot,
    text: &str,
    auto_commit: bool,
    effects: &mut Vec<ImeEffect>,
) {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        snapshot.rejected = Some("ime.issue.emptyInput".into());
        return;
    }

    if grammar::has_hanzi(trimmed) {
        match jianzi_text::parse_jianzi_text(trimmed) {
            Some(mut parsed) => {
                parsed.rhythm_mode = snapshot.state.rhythm_mode.clone();
                let before = snapshot.state.clone();
                snapshot.state = parsed;
                let tone = tone_of(snapshot);
                let focus = grammar::next_required(&snapshot.state, &tone);
                record_and_advance(snapshot, before, snapshot.focus, focus);
                snapshot.tone_type = snapshot.state.tone_type.clone();
                if auto_commit {
                    commit(snapshot, effects);
                }
            }
            None => snapshot.rejected = Some("ime.issue.inputUnparsed".into()),
        }
        return;
    }

    let tone = tone_of(snapshot);
    let normalized = jianzi_rapid::normalize_rapid_input(trimmed);
    let parsed = jianzi_rapid::parse_rapid_input(&normalized, &tone, false);
    if !parsed.tokens.is_empty() {
        let before = snapshot.state.clone();
        snapshot.state = rapid_state_into(&tone, snapshot.state.rhythm_mode.clone(), &parsed.state);
        let focus = parsed
            .next_slot
            .map(SlotKey::from_rapid)
            .or_else(|| grammar::next_required(&snapshot.state, &tone));
        record_and_advance(snapshot, before, snapshot.focus, focus);
        snapshot.tone_type = snapshot.state.tone_type.clone();
        if auto_commit && parsed.complete {
            commit(snapshot, effects);
        }
        return;
    }

    let cands = super::candidate::candidates(snapshot, &normalized);
    if cands.len() == 1 {
        let cand = &cands[0];
        let before = snapshot.state.clone();
        set_slot(&mut snapshot.state, cand.slot, Some(cand.value.clone()));
        let focus = grammar::next_required(&snapshot.state, &tone);
        record_and_advance(snapshot, before, snapshot.focus, focus);
        snapshot.tone_type = snapshot.state.tone_type.clone();
    } else if cands.is_empty() {
        snapshot.rejected = Some("ime.issue.inputUnparsed".into());
    } else {
        snapshot.rejected = Some("ime.issue.candidatesOpen".into());
    }
}

/// 应用一条命令。纯函数：不修改入参快照。
pub fn apply(snapshot: &ImeSessionSnapshot, command: &ImeCommand) -> Result<ImeUpdate, ImeError> {
    if snapshot.version != WIRE_VERSION {
        return Err(ImeError::version(format!(
            "快照版本 {} 与当前 {} 不兼容",
            snapshot.version, WIRE_VERSION
        )));
    }
    let mut snap = snapshot.clone();
    let mut effects: Vec<ImeEffect> = Vec::new();

    match command {
        ImeCommand::SetTone { tone_type } => {
            if !grammar::TONE_TYPES.contains(&tone_type.as_str()) {
                return Err(ImeError::value_not_allowed(format!(
                    "未知音色：{tone_type}"
                )));
            }
            let before = snap.state.clone();
            snap.state.tone_type = Some(tone_type.clone());
            cleanup_for_tone(&mut snap.state, tone_type);
            let focus_before = snap.focus;
            sync_context(&mut snap);
            let focus = grammar::next_required(&snap.state, tone_type);
            record_and_advance(&mut snap, before, focus_before, focus);
        }
        ImeCommand::SetRhythm { rhythm_mode } => {
            if !grammar::RHYTHM_MODES.contains(&rhythm_mode.as_str()) {
                return Err(ImeError::value_not_allowed(format!(
                    "未知节奏：{rhythm_mode}"
                )));
            }
            snap.state.rhythm_mode = Some(rhythm_mode.clone());
            snap.rhythm_mode = Some(rhythm_mode.clone());
            snap.rejected = None;
        }
        ImeCommand::SetSlot { slot, value } => {
            if *slot == SlotKey::ToneType {
                return Err(ImeError::value_not_allowed("toneType 用 SetTone 设置"));
            }
            let tone = tone_of(&snap);
            if !grammar::value_allowed(&tone, *slot, value) {
                return Err(ImeError::value_not_allowed(format!(
                    "{} 不允许取值 {}（音色 {}）",
                    slot.name(),
                    value,
                    tone
                )));
            }
            let before = snap.state.clone();
            set_slot(&mut snap.state, *slot, Some(value.clone()));
            let focus_before = snap.focus;
            sync_context(&mut snap);
            let focus = grammar::next_required(&snap.state, &tone_of(&snap));
            record_and_advance(&mut snap, before, focus_before, focus);
        }
        ImeCommand::ClearSlot { slot } => {
            let before = snap.state.clone();
            set_slot(&mut snap.state, *slot, None);
            let focus_before = snap.focus;
            sync_context(&mut snap);
            record_and_advance(&mut snap, before, focus_before, Some(*slot));
        }
        ImeCommand::InputText { text, auto_commit } => {
            input_text(&mut snap, text, *auto_commit, &mut effects);
        }
        ImeCommand::Confirm => {
            commit(&mut snap, &mut effects);
            snap.rejected = None;
        }
        ImeCommand::Cancel | ImeCommand::Reset => {
            let tone = snap.state.tone_type.clone();
            let rhythm = snap.state.rhythm_mode.clone();
            snap.state = JianziState {
                tone_type: tone.clone(),
                rhythm_mode: rhythm.clone(),
                ..Default::default()
            };
            snap.tone_type = tone;
            snap.rhythm_mode = rhythm;
            snap.history.clear();
            snap.origin = None;
            snap.rejected = None;
            snap.focus = grammar::next_required(&snap.state, &tone_of(&snap));
        }
        ImeCommand::Undo => {
            if let Some(focus) = snap.history.undo(&mut snap.state) {
                sync_context(&mut snap);
                snap.focus = focus.or_else(|| grammar::next_required(&snap.state, &tone_of(&snap)));
                snap.rejected = None;
            }
        }
        ImeCommand::Redo => {
            if snap.history.redo(&mut snap.state) {
                sync_context(&mut snap);
                snap.focus = grammar::next_required(&snap.state, &tone_of(&snap));
                snap.rejected = None;
            }
        }
        ImeCommand::EditFrom { state } => {
            snap.state = state.clone();
            sync_context(&mut snap);
            snap.history.clear();
            snap.rejected = None;
            snap.focus = grammar::next_required(&snap.state, &tone_of(&snap));
            if snap.origin.is_none() {
                snap.origin = Some(EditOrigin { note_id: None });
            }
        }
    }

    sync_context(&mut snap);
    snap.phase = derive_phase(&snap);
    let mut issues = validate::validate(&snap.state);
    if let Some(key) = snap.rejected.clone() {
        issues.push(ValidationIssue {
            id: "IME-REJECTED".into(),
            level: IssueLevel::Block,
            slot: snap.focus,
            message_key: key,
            params: Default::default(),
        });
    }
    Ok(ImeUpdate {
        snapshot: snap,
        effects,
        issues,
    })
}

/// 便于测试 / 调试：快照的序列化大小。
pub fn snapshot_json_len(snapshot: &ImeSessionSnapshot) -> usize {
    serde_json::to_string(snapshot).map_or(0, |s| s.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cmd_set(slot: SlotKey, value: &str) -> ImeCommand {
        ImeCommand::SetSlot {
            slot,
            value: value.into(),
        }
    }

    fn apply_ok(snap: &ImeSessionSnapshot, cmd: ImeCommand) -> ImeUpdate {
        apply(snap, &cmd).expect("命令应成功")
    }

    #[test]
    fn new_session_defaults_to_idle_san() {
        let snap = new_session(SessionInit::default());
        assert_eq!(snap.tone_type.as_deref(), Some("散"));
        assert_eq!(snap.phase, ImePhase::Idle);
        assert_eq!(snap.focus, Some(SlotKey::RightAction));
        assert_eq!(snap.version, WIRE_VERSION);
        assert!(snap.history.entries.is_empty());
    }

    #[test]
    fn build_an_yin_slot_by_slot_then_confirm() {
        let mut snap = new_session(SessionInit {
            tone_type: Some("按".into()),
            ..Default::default()
        });
        assert_eq!(snap.focus, Some(SlotKey::LeftFinger));
        for (slot, value) in [
            (SlotKey::LeftFinger, "大"),
            (SlotKey::Hui, "九"),
            (SlotKey::RightAction, "勹"),
            (SlotKey::StringNumber, "四"),
        ] {
            let upd = apply_ok(&snap, cmd_set(slot, value));
            assert!(upd.effects.is_empty());
            snap = upd.snapshot;
        }
        assert_eq!(snap.phase, ImePhase::Ready);
        let upd = apply_ok(&snap, ImeCommand::Confirm);
        assert_eq!(upd.effects.len(), 1);
        match &upd.effects[0] {
            ImeEffect::Commit { note_draft } => {
                assert_eq!(note_draft.jianzi.hui.as_deref(), Some("九"));
                assert!(note_draft.origin_note_id.is_none());
            }
        }
        // 提交后回到下一字语境：只保留音色
        assert_eq!(upd.snapshot.state.tone_type.as_deref(), Some("按"));
        assert!(upd.snapshot.state.left_finger.is_none());
        assert_eq!(upd.snapshot.phase, ImePhase::Idle);
        assert!(upd.snapshot.history.entries.is_empty());
    }

    #[test]
    fn auto_commit_via_rapid_input() {
        let mut snap = new_session(SessionInit {
            tone_type: Some("按".into()),
            ..Default::default()
        });
        let upd = apply_ok(
            &snap,
            ImeCommand::InputText {
                text: "djg4".into(),
                auto_commit: true,
            },
        );
        assert_eq!(upd.effects.len(), 1);
        match &upd.effects[0] {
            ImeEffect::Commit { note_draft } => {
                assert_eq!(note_draft.jianzi.left_finger.as_deref(), Some("大"));
                assert_eq!(note_draft.jianzi.hui.as_deref(), Some("九"));
                assert_eq!(note_draft.jianzi.right_action.as_deref(), Some("勹"));
                assert_eq!(note_draft.jianzi.string_number.as_deref(), Some("四"));
            }
        }
        snap = upd.snapshot;
        assert_eq!(snap.phase, ImePhase::Idle);
    }

    #[test]
    fn hanzi_input_then_confirm() {
        let mut snap = new_session(SessionInit {
            tone_type: Some("按".into()),
            ..Default::default()
        });
        let upd = apply_ok(
            &snap,
            ImeCommand::InputText {
                text: "大九勾四".into(),
                auto_commit: false,
            },
        );
        assert!(upd.effects.is_empty());
        snap = upd.snapshot;
        assert_eq!(snap.phase, ImePhase::Ready);
        let upd = apply_ok(&snap, ImeCommand::Confirm);
        assert_eq!(upd.effects.len(), 1);
    }

    #[test]
    fn switching_to_san_clears_left_hui_fen_slide() {
        let mut snap = new_session(SessionInit {
            tone_type: Some("按".into()),
            ..Default::default()
        });
        for (slot, value) in [
            (SlotKey::LeftFinger, "大"),
            (SlotKey::Hui, "九"),
            (SlotKey::Fen, "六分"),
            (SlotKey::Slide, "绰"),
            (SlotKey::RightAction, "勹"),
            (SlotKey::StringNumber, "四"),
        ] {
            snap = apply_ok(&snap, cmd_set(slot, value)).snapshot;
        }
        let upd = apply_ok(
            &snap,
            ImeCommand::SetTone {
                tone_type: "散".into(),
            },
        );
        assert!(upd.snapshot.state.left_finger.is_none());
        assert!(upd.snapshot.state.hui.is_none());
        assert!(upd.snapshot.state.fen.is_none());
        assert!(upd.snapshot.state.slide.is_none());
        // 右手与弦序本来就已填好，切到散音后仍可直接提交
        assert_eq!(upd.snapshot.state.right_action.as_deref(), Some("勹"));
        assert_eq!(upd.snapshot.state.string_number.as_deref(), Some("四"));
        assert_eq!(upd.snapshot.focus, None);
    }

    #[test]
    fn switching_away_from_an_clears_slide() {
        let mut snap = new_session(SessionInit {
            tone_type: Some("按".into()),
            ..Default::default()
        });
        for (slot, value) in [
            (SlotKey::LeftFinger, "大"),
            (SlotKey::Hui, "九"),
            (SlotKey::Slide, "绰"),
        ] {
            snap = apply_ok(&snap, cmd_set(slot, value)).snapshot;
        }
        let upd = apply_ok(
            &snap,
            ImeCommand::SetTone {
                tone_type: "泛".into(),
            },
        );
        assert!(upd.snapshot.state.slide.is_none());
        assert_eq!(upd.snapshot.state.left_finger.as_deref(), Some("大"));
    }

    #[test]
    fn set_slot_rejects_not_allowed_value() {
        let snap = new_session(SessionInit {
            tone_type: Some("散".into()),
            ..Default::default()
        });
        let err = apply(&snap, &cmd_set(SlotKey::LeftFinger, "大")).expect_err("散音不能设左手");
        assert_eq!(err.code, crate::ime::command::E_IME_VALUE_NOT_ALLOWED);
        let err = apply(&snap, &cmd_set(SlotKey::ToneType, "按")).expect_err("toneType 用 SetTone");
        assert_eq!(err.code, crate::ime::command::E_IME_VALUE_NOT_ALLOWED);
    }

    #[test]
    fn undo_redo_restores_intermediate_state() {
        let mut snap = new_session(SessionInit {
            tone_type: Some("按".into()),
            ..Default::default()
        });
        snap = apply_ok(&snap, cmd_set(SlotKey::LeftFinger, "大")).snapshot;
        snap = apply_ok(&snap, cmd_set(SlotKey::Hui, "九")).snapshot;
        assert_eq!(snap.state.hui.as_deref(), Some("九"));
        snap = apply_ok(&snap, ImeCommand::Undo).snapshot;
        assert!(snap.state.hui.is_none());
        assert_eq!(snap.state.left_finger.as_deref(), Some("大"));
        snap = apply_ok(&snap, ImeCommand::Redo).snapshot;
        assert_eq!(snap.state.hui.as_deref(), Some("九"));
    }

    #[test]
    fn cancel_resets_parts_but_keeps_tone() {
        let mut snap = new_session(SessionInit {
            tone_type: Some("按".into()),
            ..Default::default()
        });
        snap = apply_ok(&snap, cmd_set(SlotKey::LeftFinger, "大")).snapshot;
        snap = apply_ok(&snap, ImeCommand::Cancel).snapshot;
        assert!(snap.state.left_finger.is_none());
        assert_eq!(snap.state.tone_type.as_deref(), Some("按"));
        assert_eq!(snap.phase, ImePhase::Idle);
    }

    #[test]
    fn edit_mode_keeps_origin_note_id_in_commit() {
        let editing = JianziState {
            tone_type: Some("按".into()),
            left_finger: Some("大".into()),
            hui: Some("九".into()),
            right_action: Some("勹".into()),
            string_number: Some("四".into()),
            ..Default::default()
        };
        let snap = new_session(SessionInit {
            tone_type: Some("按".into()),
            editing: Some(editing),
            note_id: Some("note-42".into()),
            ..Default::default()
        });
        assert_eq!(snap.phase, ImePhase::Ready);
        let upd = apply_ok(&snap, ImeCommand::Confirm);
        match &upd.effects[0] {
            ImeEffect::Commit { note_draft } => {
                assert_eq!(note_draft.origin_note_id.as_deref(), Some("note-42"));
            }
        }
    }

    #[test]
    fn version_mismatch_is_rejected() {
        let mut snap = new_session(SessionInit::default());
        snap.version = 999;
        let err = apply(&snap, &ImeCommand::Confirm).expect_err("版本不符");
        assert_eq!(err.code, crate::ime::command::E_IME_VERSION);
    }

    #[test]
    fn unparsable_input_marks_rejected_without_changing_state() {
        let snap = new_session(SessionInit {
            tone_type: Some("按".into()),
            ..Default::default()
        });
        let upd = apply_ok(
            &snap,
            ImeCommand::InputText {
                text: "乱写".into(),
                auto_commit: false,
            },
        );
        assert_eq!(upd.snapshot.state, snap.state);
        assert_eq!(upd.snapshot.phase, ImePhase::Rejected);
        assert!(
            upd.issues
                .iter()
                .any(|i| i.message_key == "ime.issue.inputUnparsed")
        );
    }

    #[test]
    fn unique_pinyin_candidate_falls_into_slot() {
        let mut snap = new_session(SessionInit {
            tone_type: Some("按".into()),
            ..Default::default()
        });
        // 焦点左手槽；da 只给「大」
        let upd = apply_ok(
            &snap,
            ImeCommand::InputText {
                text: "da".into(),
                auto_commit: false,
            },
        );
        assert_eq!(upd.snapshot.state.left_finger.as_deref(), Some("大"));
        snap = upd.snapshot;
        assert_eq!(snap.focus, Some(SlotKey::Hui));
    }

    #[test]
    fn snapshot_stays_small() {
        let mut snap = new_session(SessionInit {
            tone_type: Some("按".into()),
            ..Default::default()
        });
        for _ in 0..12 {
            snap = apply_ok(&snap, cmd_set(SlotKey::LeftFinger, "大")).snapshot;
            snap = apply_ok(&snap, cmd_set(SlotKey::Hui, "九")).snapshot;
            snap = apply_ok(&snap, cmd_set(SlotKey::RightAction, "勹")).snapshot;
            snap = apply_ok(&snap, cmd_set(SlotKey::StringNumber, "四")).snapshot;
            snap = apply_ok(&snap, ImeCommand::Confirm).snapshot;
        }
        assert!(snapshot_json_len(&snap) <= 2048, "快照过大");
    }

    #[test]
    fn set_rhythm_does_not_touch_slots() {
        let snap = new_session(SessionInit {
            tone_type: Some("按".into()),
            ..Default::default()
        });
        let upd = apply_ok(
            &snap,
            ImeCommand::SetRhythm {
                rhythm_mode: "散".into(),
            },
        );
        assert_eq!(upd.snapshot.state.rhythm_mode.as_deref(), Some("散"));
        assert_eq!(upd.snapshot.state.left_finger, None);
    }
}
