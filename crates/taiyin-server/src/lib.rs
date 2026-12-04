//! # taiyin-server
//!
//! 太音 · Axum 后端 API 服务。

pub mod accounts;
pub mod auth;
pub mod config;
pub mod db;
mod error;
pub mod favorites;
pub mod feedback;
pub mod llm;
pub mod mailer;
mod models;
mod routes;
pub mod sheet_segment;
pub mod template_match;

pub use config::ServerConfig;
pub use db::AppState;
pub use routes::{app, normalize_error_response};
