//! 本字中间态的撤销 / 重做栈。
//!
//! 只记录槽位差异（不做整份状态列表），深度上限 32（小于工作台撤销栈的 50）。
//! `Confirm` / `Cancel` 清空本字栈；已入谱的音仍由工作台撤销栈负责。

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::jianzi_text::JianziState;

use super::command::{SlotKey, get_slot, set_slot};

/// 单槽差异：`[槽位, 变更前, 变更后]`。
///
/// 用元组而不是 `{slot,before,after}` 对象：历史栈每次按键都要随快照跨 WASM 往返，
/// 32 步时对象键名会把快照撑过 2KB；元组在 TS 侧仍是类型安全的
/// `[SlotKey, string | null, string | null]`。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export_to = "SlotChange.ts")]
pub struct SlotChange(pub SlotKey, pub Option<String>, pub Option<String>);

/// 一次状态变化。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export_to = "HistoryEntry.ts")]
pub struct HistoryEntry {
    pub changes: Vec<SlotChange>,
    /// 撤销时的焦点槽只影响体验，不进线协议：每步都带一个槽名会把 32 步快照撑破 2KB。
    /// 撤销后由 `next_required` 重新推导焦点。
    #[serde(skip)]
    #[ts(skip)]
    pub focus_before: Option<SlotKey>,
}

/// 本字历史栈。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export_to = "SlotHistory.ts")]
pub struct SlotHistory {
    pub entries: Vec<HistoryEntry>,
    pub cursor: u16,
    pub limit: u16,
}

impl Default for SlotHistory {
    fn default() -> Self {
        Self {
            entries: Vec::new(),
            cursor: 0,
            limit: 32,
        }
    }
}

impl SlotHistory {
    fn apply(state: &mut JianziState, entry: &HistoryEntry, forward: bool) {
        for change in &entry.changes {
            let SlotChange(slot, before, after) = change;
            let value = if forward {
                after.clone()
            } else {
                before.clone()
            };
            set_slot(state, *slot, value);
        }
    }

    /// 记录一次状态变化；无差异则不记。
    pub fn record(
        &mut self,
        before: &JianziState,
        after: &JianziState,
        focus_before: Option<SlotKey>,
    ) {
        let changes: Vec<SlotChange> = SlotKey::ALL
            .iter()
            .filter_map(|slot| {
                let b = get_slot(before, *slot).cloned();
                let a = get_slot(after, *slot).cloned();
                (b != a).then_some(SlotChange(*slot, b, a))
            })
            .collect();
        if changes.is_empty() {
            return;
        }
        // 新命令截断 redo 分支
        self.entries.truncate(self.cursor as usize);
        self.entries.push(HistoryEntry {
            changes,
            focus_before,
        });
        if self.entries.len() > self.limit as usize {
            let overflow = self.entries.len() - self.limit as usize;
            self.entries.drain(0..overflow);
        }
        self.cursor = self.entries.len() as u16;
    }

    /// 撤销一步；返回撤销后的焦点槽。
    pub fn undo(&mut self, state: &mut JianziState) -> Option<Option<SlotKey>> {
        if self.cursor == 0 {
            return None;
        }
        let idx = self.cursor as usize - 1;
        let entry = self.entries[idx].clone();
        Self::apply(state, &entry, false);
        self.cursor -= 1;
        Some(entry.focus_before)
    }

    /// 重做一步。
    pub fn redo(&mut self, state: &mut JianziState) -> bool {
        if self.cursor as usize >= self.entries.len() {
            return false;
        }
        let entry = self.entries[self.cursor as usize].clone();
        Self::apply(state, &entry, true);
        self.cursor += 1;
        true
    }

    pub fn clear(&mut self) {
        self.entries.clear();
        self.cursor = 0;
    }

    pub fn can_undo(&self) -> bool {
        self.cursor > 0
    }

    pub fn can_redo(&self) -> bool {
        (self.cursor as usize) < self.entries.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state_with(hui: &str, string: &str) -> JianziState {
        JianziState {
            tone_type: Some("按".into()),
            left_finger: Some("大".into()),
            hui: Some(hui.into()),
            right_action: Some("勹".into()),
            string_number: Some(string.into()),
            ..Default::default()
        }
    }

    #[test]
    fn record_diff_and_undo_redo() {
        let before = JianziState::default();
        let after = state_with("九", "四");
        let mut history = SlotHistory::default();
        history.record(&before, &after, None);
        assert_eq!(history.cursor, 1);
        assert!(history.can_undo() && !history.can_redo());
        assert_eq!(history.entries[0].changes.len(), 5);

        let mut state = after.clone();
        let focus = history.undo(&mut state);
        assert_eq!(focus, Some(None));
        assert_eq!(state, before);
        assert!(!history.can_undo() && history.can_redo());

        assert!(history.redo(&mut state));
        assert_eq!(state, after);
    }

    #[test]
    fn new_record_truncates_redo_branch() {
        let a = state_with("九", "四");
        let b = state_with("七", "三");
        let mut history = SlotHistory::default();
        history.record(&JianziState::default(), &a, None);
        let mut state = a.clone();
        history.undo(&mut state);
        assert!(history.can_redo());
        history.record(&state, &b, None);
        assert!(!history.can_redo(), "新命令后 redo 分支应被截断");
        assert_eq!(history.entries.len(), 1);
    }

    #[test]
    fn depth_limit_is_32() {
        let mut history = SlotHistory::default();
        for i in 0..40 {
            let before = state_with("九", "四");
            let mut after = before.clone();
            after.structure_mark = Some(format!("m{i}"));
            history.record(&before, &after, None);
        }
        assert_eq!(history.entries.len(), 32);
        assert_eq!(history.limit, 32);
    }

    #[test]
    fn empty_diff_is_not_recorded() {
        let state = state_with("九", "四");
        let mut history = SlotHistory::default();
        history.record(&state, &state, None);
        assert!(history.entries.is_empty());
    }

    #[test]
    fn clear_resets() {
        let mut history = SlotHistory::default();
        history.record(&JianziState::default(), &state_with("九", "四"), None);
        history.clear();
        assert!(!history.can_undo() && !history.can_redo());
        assert_eq!(history.cursor, 0);
    }

    #[test]
    fn full_history_within_2kb_after_32_steps() {
        let mut history = SlotHistory::default();
        for i in 0..32 {
            let before = state_with("九", "四");
            let mut after = before.clone();
            after.structure_mark = Some(format!("少息{i}"));
            history.record(&before, &after, Some(SlotKey::Hui));
        }
        let json = serde_json::to_string(&history).expect("序列化");
        assert!(json.len() <= 2048, "历史栈过大：{} 字节", json.len());
    }
}
