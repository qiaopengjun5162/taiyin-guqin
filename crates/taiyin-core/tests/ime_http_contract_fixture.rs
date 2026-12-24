//! IME HTTP 出口契约夹具（本期不落地路由，只钉 JSON 形状）。
//!
//! 与 `docs/ime-http-contract.md` 对应：这些 JSON 就是未来
//! `POST /api/v1/ime/*` 的请求 / 响应体。WASM 与 HTTP 共用同一核心函数，
//! 落地时用本文件做双端逐字段对账。

use serde_json::{Value, json};

fn parse(raw: &str) -> Value {
    serde_json::from_str(raw).expect("wire 输出必须是 JSON")
}

#[test]
fn new_session_contract() {
    let editing = json!({
        "toneType": "按", "leftFinger": "大", "hui": "九",
        "rightAction": "勹", "stringNumber": "四"
    });
    let request = json!({ "toneType": "按", "noteId": "note-7", "editing": editing });
    let out = parse(&taiyin_core::ime::wire::ime_new_json(&request.to_string()));
    assert_eq!(out["ok"], true);
    assert_eq!(out["version"], 1);
    assert_eq!(out["snapshot"]["version"], 1);
    assert_eq!(out["snapshot"]["toneType"], "按");
    assert_eq!(out["snapshot"]["origin"]["noteId"], "note-7");
}

#[test]
fn apply_contract_matches_wasm_shape() {
    let new = parse(&taiyin_core::ime::wire::ime_new_json(
        r#"{"toneType":"按"}"#,
    ));
    let request = json!({
        "snapshot": new["snapshot"],
        "command": { "type": "InputText", "text": "djg4", "autoCommit": true }
    });
    let out = parse(&taiyin_core::ime::wire::ime_apply_json(
        &request.to_string(),
    ));
    assert_eq!(out["ok"], true);
    assert_eq!(out["version"], 1);
    assert_eq!(out["effects"][0]["type"], "Commit");
    assert_eq!(out["effects"][0]["noteDraft"]["jianzi"]["hui"], "九");
    assert!(out["issues"].is_array());
}

#[test]
fn query_contracts() {
    let state = json!({
        "toneType": "按", "leftFinger": "大", "hui": "十三", "fen": "六分",
        "rightAction": "木", "slide": "绰", "stringNumber": "四"
    });
    let state_req = json!({ "state": state }).to_string();

    let v = parse(&taiyin_core::ime::wire::ime_validate_json(&state_req));
    assert_eq!(v["ok"], true);
    assert!(
        v["issues"]
            .as_array()
            .expect("issues")
            .iter()
            .any(|i| i["id"] == "C-HUI-13-FEN")
    );

    let p = parse(&taiyin_core::ime::wire::ime_render_plan_json(&state_req));
    assert_eq!(p["plan"]["surface"], "Svg");
    assert_eq!(p["plan"]["reason"], "Hui13WithFen");

    let cfg = parse(&taiyin_core::ime::wire::ime_config_json());
    assert_eq!(cfg["config"]["slotsByTone"]["按"][0], "leftFinger");
}

#[test]
fn error_contract() {
    let out = parse(&taiyin_core::ime::wire::ime_apply_json("{bad json"));
    assert_eq!(out["ok"], false);
    assert_eq!(out["version"], 1);
    assert_eq!(out["error"]["code"], "E_IME_BAD_REQUEST");
    assert!(
        out["error"]["message"]
            .as_str()
            .is_some_and(|m| !m.is_empty())
    );
}
