//! JSON 线协议与错误形状（WASM / HTTP 共用）。
//!
//! 所有成功响应带 `version`；失败统一 `{ ok:false, version, error:{code,message} }`。
//! 坏 JSON 不 panic，返回 `E_IME_BAD_REQUEST`。

use serde::Deserialize;
use serde_json::{Value, json};

use crate::jianzi_text::JianziState;

use super::candidate::candidates;
use super::command::{ImeCommand, ImeError};
use super::config::config;
use super::render::render_plan;
use super::session::{ImeSessionSnapshot, SessionInit, apply, new_session};
use super::validate::validate;

/// 线协议版本。快照不匹配时返回 `E_IME_VERSION`。
pub const WIRE_VERSION: u32 = 1;

fn to_json(value: Value) -> String {
    serde_json::to_string(&value).unwrap_or_else(|_| "{\"ok\":false}".to_string())
}

fn error_json(error: ImeError) -> String {
    to_json(json!({
        "ok": false,
        "version": WIRE_VERSION,
        "error": { "code": error.code, "message": error.message },
    }))
}

fn bad_request(message: impl Into<String>) -> String {
    error_json(ImeError::bad_request(message))
}

/// `ime_new`：`{"toneType"?, "rhythmMode"?, "editing"?, "noteId"?}`。
pub fn ime_new_json(input_json: &str) -> String {
    let init: SessionInit = match serde_json::from_str(input_json) {
        Ok(init) => init,
        Err(e) => return bad_request(format!("请求体解析失败：{e}")),
    };
    let snapshot = new_session(init);
    to_json(json!({ "ok": true, "version": WIRE_VERSION, "snapshot": snapshot }))
}

#[derive(Deserialize)]
struct ApplyRequest {
    snapshot: ImeSessionSnapshot,
    command: ImeCommand,
}

/// `ime_apply`：`{"snapshot": …, "command": …}`。
pub fn ime_apply_json(input_json: &str) -> String {
    let req: ApplyRequest = match serde_json::from_str(input_json) {
        Ok(req) => req,
        Err(e) => return bad_request(format!("请求体解析失败：{e}")),
    };
    match apply(&req.snapshot, &req.command) {
        Ok(update) => to_json(json!({
            "ok": true,
            "version": WIRE_VERSION,
            "snapshot": update.snapshot,
            "effects": update.effects,
            "issues": update.issues,
        })),
        Err(error) => error_json(error),
    }
}

#[derive(Deserialize)]
struct CandidatesRequest {
    snapshot: ImeSessionSnapshot,
    #[serde(default)]
    prefix: String,
}

/// `ime_candidates`：`{"snapshot": …, "prefix": "…"}`。
pub fn ime_candidates_json(input_json: &str) -> String {
    let req: CandidatesRequest = match serde_json::from_str(input_json) {
        Ok(req) => req,
        Err(e) => return bad_request(format!("请求体解析失败：{e}")),
    };
    let list = candidates(&req.snapshot, &req.prefix);
    to_json(json!({ "ok": true, "version": WIRE_VERSION, "candidates": list }))
}

#[derive(Deserialize)]
struct StateRequest {
    state: JianziState,
}

/// `ime_validate`：`{"state": …}`。
pub fn ime_validate_json(input_json: &str) -> String {
    let req: StateRequest = match serde_json::from_str(input_json) {
        Ok(req) => req,
        Err(e) => return bad_request(format!("请求体解析失败：{e}")),
    };
    let issues = validate(&req.state);
    to_json(json!({ "ok": true, "version": WIRE_VERSION, "issues": issues }))
}

/// `ime_render_plan`：`{"state": …}`。
pub fn ime_render_plan_json(input_json: &str) -> String {
    let req: StateRequest = match serde_json::from_str(input_json) {
        Ok(req) => req,
        Err(e) => return bad_request(format!("请求体解析失败：{e}")),
    };
    let plan = render_plan(&req.state);
    to_json(json!({ "ok": true, "version": WIRE_VERSION, "plan": plan }))
}

/// `ime_config`：无入参，返回完整配置。
pub fn ime_config_json() -> String {
    to_json(json!({ "ok": true, "version": WIRE_VERSION, "config": config() }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(value: &str) -> Value {
        serde_json::from_str(value).expect("输出应为 JSON")
    }

    #[test]
    fn bad_json_returns_bad_request_not_panic() {
        let out = parse(&ime_apply_json("not json"));
        assert_eq!(out["ok"], false);
        assert_eq!(out["error"]["code"], "E_IME_BAD_REQUEST");
        assert_eq!(out["version"], WIRE_VERSION);
    }

    #[test]
    fn new_session_shape_has_snapshot_and_version() {
        let out = parse(&ime_new_json(r#"{"toneType":"按"}"#));
        assert_eq!(out["ok"], true);
        assert_eq!(out["version"], WIRE_VERSION);
        assert_eq!(out["snapshot"]["toneType"], "按");
        assert_eq!(out["snapshot"]["phase"], "Idle");
    }

    #[test]
    fn apply_roundtrip_through_json() {
        let new = parse(&ime_new_json(r#"{"toneType":"按"}"#));
        let snapshot = &new["snapshot"];
        let request = json!({
            "snapshot": snapshot,
            "command": { "type": "SetSlot", "slot": "leftFinger", "value": "大" }
        });
        let out = parse(&ime_apply_json(&request.to_string()));
        assert_eq!(out["ok"], true);
        assert_eq!(out["snapshot"]["state"]["leftFinger"], "大");
        assert_eq!(out["snapshot"]["focus"], "hui");
    }

    #[test]
    fn version_mismatch_returns_ime_version() {
        let new = parse(&ime_new_json("{}"));
        let mut snapshot = new["snapshot"].clone();
        snapshot["version"] = json!(999);
        let request = json!({ "snapshot": snapshot, "command": { "type": "Confirm" } });
        let out = parse(&ime_apply_json(&request.to_string()));
        assert_eq!(out["ok"], false);
        assert_eq!(out["error"]["code"], "E_IME_VERSION");
    }

    #[test]
    fn validate_and_render_plan_shapes() {
        let state = json!({
            "toneType": "按", "leftFinger": "大", "hui": "九",
            "rightAction": "勹", "stringNumber": "四"
        });
        let req = json!({ "state": state }).to_string();
        let v = parse(&ime_validate_json(&req));
        assert_eq!(v["ok"], true);
        assert!(v["issues"].as_array().expect("数组").is_empty());

        let p = parse(&ime_render_plan_json(&req));
        assert_eq!(p["plan"]["surface"], "Font");
        assert_eq!(p["plan"]["reason"], "Default");
    }

    #[test]
    fn config_shape() {
        let out = parse(&ime_config_json());
        assert_eq!(out["ok"], true);
        assert_eq!(out["config"]["toneTypes"][0], "散");
        assert!(out["config"]["slotsByTone"]["按"].is_array());
    }

    #[test]
    fn candidates_requires_snapshot() {
        let new = parse(&ime_new_json(r#"{"toneType":"按"}"#));
        let request = json!({ "snapshot": new["snapshot"], "prefix": "" });
        let out = parse(&ime_candidates_json(&request.to_string()));
        assert_eq!(out["ok"], true);
        assert!(out["candidates"].as_array().expect("数组").is_empty());
    }
}
