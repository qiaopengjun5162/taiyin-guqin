//! 黄金集核心往返：合法集必须可校验通过、文本可往返；非法集必须命中预期硬约束。

use std::collections::HashSet;

use proptest::prelude::*;
use serde_json::Value;

use crate::jianzi_text::{JianziState, jianzi_to_text, parse_jianzi_text};

use super::command::ImeCommand;
use super::session::{SessionInit, apply, new_session};
use super::validate::{IssueLevel, validate};

fn golden() -> Value {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../scripts/fixtures/ime-golden.json"
    );
    let raw = std::fs::read_to_string(path).expect("读取黄金集失败");
    serde_json::from_str(&raw).expect("黄金集应为 JSON")
}

fn state_of(entry: &Value) -> JianziState {
    serde_json::from_value(entry["state"].clone()).expect("黄金状态应可反序列化")
}

#[test]
fn valid_entries_validate_and_roundtrip_text() {
    let golden = golden();
    let valid = golden["valid"].as_array().expect("valid 数组");
    assert!(valid.len() >= 80, "黄金集合规模异常：{}", valid.len());
    for entry in valid {
        let id = entry["id"].as_str().unwrap_or("?");
        let state = state_of(entry);
        let blocks: Vec<String> = validate(&state)
            .into_iter()
            .filter(|i| i.level == IssueLevel::Block)
            .map(|i| i.id)
            .collect();
        assert!(blocks.is_empty(), "{id} 合法谱字被 Block：{blocks:?}");

        let expected = entry["text"].as_str().expect("text");
        assert_eq!(jianzi_to_text(&state), expected, "{id} 渲染串不一致");

        let parsed = parse_jianzi_text(expected).unwrap_or_else(|| panic!("{id} 文本无法解析"));
        assert_eq!(
            jianzi_to_text(&parsed),
            expected,
            "{id} 文本往返后渲染串不一致"
        );
    }
}

#[test]
fn valid_entries_commit_through_hanzi_input() {
    let golden = golden();
    for entry in golden["valid"].as_array().expect("valid 数组") {
        let id = entry["id"].as_str().unwrap_or("?");
        let state = state_of(entry);
        let tone = state.tone_type.clone();
        let snapshot = new_session(SessionInit {
            tone_type: tone,
            ..Default::default()
        });
        let expected = entry["text"].as_str().expect("text").to_string();
        let update = apply(
            &snapshot,
            &ImeCommand::InputText {
                text: expected.clone(),
                auto_commit: true,
            },
        )
        .unwrap_or_else(|e| panic!("{id} 输入被拒：{:?}", e));
        assert_eq!(
            update.effects.len(),
            1,
            "{id} 未产出 Commit（text={expected}）"
        );
        match &update.effects[0] {
            super::command::ImeEffect::Commit { note_draft } => {
                assert_eq!(
                    jianzi_to_text(&note_draft.jianzi),
                    expected,
                    "{id} Commit 渲染串不一致"
                );
            }
        }
    }
}

#[test]
fn invalid_entries_hit_expected_blocks() {
    let golden = golden();
    let invalid = golden["invalid"].as_array().expect("invalid 数组");
    assert!(!invalid.is_empty());
    for entry in invalid {
        let id = entry["id"].as_str().unwrap_or("?");
        let state = state_of(entry);
        let blocks: HashSet<String> = validate(&state)
            .into_iter()
            .filter(|i| i.level == IssueLevel::Block)
            .map(|i| i.id)
            .collect();
        let expected: Vec<String> = entry["expectedBlock"]
            .as_array()
            .expect("expectedBlock")
            .iter()
            .map(|v| v.as_str().unwrap_or("").to_string())
            .collect();
        for want in expected {
            assert!(
                blocks.contains(&want),
                "{id} 未命中 {want}，实际 {blocks:?}"
            );
        }
    }
}
// ──────────────────────────────────────────────
// 属性测试：apply 幂等与回放
// ──────────────────────────────────────────────

proptest! {
    /// 同一（快照，命令）必得同一结果（幂等）。
    #[test]
    fn apply_is_deterministic(text in "[a-z0-9]{0,8}", auto in any::<bool>()) {
        let snapshot = new_session(SessionInit {
            tone_type: Some("按".into()),
            ..Default::default()
        });
        let command = ImeCommand::InputText { text, auto_commit: auto };
        let a = apply(&snapshot, &command);
        let b = apply(&snapshot, &command);
        prop_assert_eq!(format!("{a:?}"), format!("{b:?}"));
    }

    /// 快照可序列化回放：先跑一段随机输入，JSON 往返后再执行同一命令，结果一致。
    #[test]
    fn snapshot_replays_after_json_roundtrip(
        texts in proptest::collection::vec("[a-z0-9]{0,8}", 0..6)
    ) {
        let mut snapshot = new_session(SessionInit {
            tone_type: Some("按".into()),
            ..Default::default()
        });
        for text in texts {
            let command = ImeCommand::InputText { text, auto_commit: false };
            if let Ok(update) = apply(&snapshot, &command) {
                snapshot = update.snapshot;
            }
        }
        let json = serde_json::to_string(&snapshot).expect("快照应可序列化");
        let replayed: super::session::ImeSessionSnapshot =
            serde_json::from_str(&json).expect("快照应可反序列化");
        // 线协议不保存 `focusBefore`（历史栈体积约束），其余字段必须逐字段一致。
        prop_assert_eq!(serde_json::to_string(&snapshot).unwrap(), json.clone());
        prop_assert_eq!(snapshot.state.clone(), replayed.state.clone());
        prop_assert_eq!(snapshot.phase, replayed.phase);
        prop_assert_eq!(snapshot.focus, replayed.focus);
        prop_assert_eq!(snapshot.history.cursor, replayed.history.cursor);

        let command = ImeCommand::Undo;
        let a = apply(&snapshot, &command).map(|u| (u.snapshot.state, u.effects));
        let b = apply(&replayed, &command).map(|u| (u.snapshot.state, u.effects));
        prop_assert_eq!(format!("{a:?}"), format!("{b:?}"));
    }
}
