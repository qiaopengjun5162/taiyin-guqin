//! 输入法核心层（L2）。
//!
//! 纯逻辑：不依赖 `wasm_bindgen`、不读环境变量、不做 IO、不接触 DOM。
//! 所有输入源（点选 / 汉字 / 缩写 / 拼音）都归一为 [`ImeCommand`]，作用于
//! [`ImeSessionSnapshot`]，由 [`apply`] 返回新的快照与待执行效果。
//!
//! 对外的 WASM / HTTP 出口在 [`wire`]；本模块本身在 native 下即可 `cargo test`。

pub mod candidate;
pub mod command;
pub mod config;
pub mod grammar;
pub mod history;
pub mod render;
pub mod session;
pub mod validate;
pub mod wire;

pub use candidate::{Candidate, CandidateSource, candidates};
pub use command::{
    E_IME_BAD_REQUEST, E_IME_INTERNAL, E_IME_UNKNOWN_COMMAND, E_IME_UNKNOWN_SLOT,
    E_IME_VALUE_NOT_ALLOWED, E_IME_VERSION, ImeCommand, ImeEffect, ImeError, ImeUpdate, NoteDraft,
    SlotKey,
};
pub use config::{ImeConfig, config};
pub use history::{HistoryEntry, SlotChange, SlotHistory};
pub use render::{RenderPlan, RenderReason, RenderSurface, render_plan};
pub use session::{EditOrigin, ImePhase, ImeSessionSnapshot, SessionInit, apply, new_session};
pub use validate::{ConstraintDef, IssueLevel, ValidationIssue, constraints, validate};
pub use wire::WIRE_VERSION;

#[cfg(test)]
mod tests;
