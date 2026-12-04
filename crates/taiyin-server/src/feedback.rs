//! 用户反馈：收现场、去重、给维护者一个能排序的列表。
//!
//! ## 为什么这个模块存在
//!
//! 「有问题可以提意见」最便宜的形态是一个邮箱地址，最贵的是维护者一轮轮追问：
//! 哪个页面？什么手机？点了什么？控制台红没红？用户通常在回答第一个问题前就走了。
//!
//! 所以提交时由前端把**可复现的现场**一起带上来（路由、语言、视口、UA、版本、
//! 最近的错误、可选截图），服务端只做三件事：校验长度、算指纹、落库。
//! 判断「是不是真 bug」仍然是人做——那是本项目的既定立场（见 ADR 0004）。
//!
//! ## 为什么提交不需要登录
//!
//! 提意见的门槛必须接近零。要求注册才能反馈，等于只收到最耐心的那批人的意见。
//! 防滥用靠限流（挂 `write_limiter`）与长度上限，不靠身份：一条反馈最多
//! 几 KB + 一张图，脚本刷也刷不出比曲谱发布更大的洞。

use axum::{
    Extension, Json,
    extract::{Path, Query, State},
    http::HeaderMap,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::{
    db::AppState,
    error::{AppError, AppResult},
    routes::{AdminAuth, require_admin},
};

/// 正文长度上下限（按**字符**数，不是字节：中文一个字三字节）。
///
/// 下限 4 是为了挡住「test」「啊啊」这类没有信息量的提交；
/// 上限 2000 不是怕存不下，是怕用户把整篇日志贴进来——那种内容该进附件，
/// 不该让维护者在一屏文字里找人话。
pub const MIN_MESSAGE_CHARS: usize = 4;
pub const MAX_MESSAGE_CHARS: usize = 2000;

/// 联系方式上限：够放一个邮箱或微信号，不够放一整段自传。
const MAX_CONTACT_CHARS: usize = 120;

/// 截图上限（base64 文本长度）。
///
/// 1.5 MB 的 base64 约等于 1.1 MB 原图，足够看清界面；再大就不是截图，
/// 是原始照片，压缩后也没必要通过反馈通道传。
pub const MAX_SCREENSHOT_BYTES: usize = 2_000_000;

/// `context` 序列化后的上限。它只装「最近 20 条错误 + 几个字段」，
/// 正常几百字节；16 KB 是给「错误信息特别长」留的余量。
const MAX_CONTEXT_BYTES: usize = 16_384;

const VALID_KINDS: [&str; 4] = ["bug", "idea", "content", "other"];
const VALID_STATUSES: [&str; 4] = ["new", "triaged", "fixed", "wontfix"];

/// 提交体。字段全部可选（除 message）——老前端、脚本、手写 curl 都能用。
#[derive(Debug, Deserialize)]
pub struct FeedbackInput {
    pub kind: Option<String>,
    pub message: String,
    pub contact: Option<String>,
    pub route: Option<String>,
    pub locale: Option<String>,
    pub app_version: Option<String>,
    pub user_agent: Option<String>,
    pub viewport: Option<String>,
    pub context: Option<Value>,
    /// `data:image/...;base64,...`，可空。
    pub screenshot: Option<String>,
}

/// 列表行：**不含截图**。列表要快，截图只在详情里取。
#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct FeedbackRow {
    pub id: Uuid,
    pub created_at: DateTime<Utc>,
    pub kind: String,
    pub message: String,
    pub contact: Option<String>,
    pub route: String,
    pub locale: String,
    pub app_version: String,
    pub user_agent: String,
    pub viewport: String,
    pub context: Value,
    pub status: String,
    pub has_screenshot: bool,
    /// 同一指纹一共提交过几次（含本条）。
    ///
    /// 1 表示「只出现过一次」；>1 通常是同一个人重试或双击，也可能真是
    /// 两个人都碰到同一个报错（他们复制了同样的报错文字）。
    pub same_report_count: i64,
}

/// 详情行：在列表行基础上多一个截图。
#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct FeedbackDetail {
    pub id: Uuid,
    pub created_at: DateTime<Utc>,
    pub kind: String,
    pub message: String,
    pub contact: Option<String>,
    pub route: String,
    pub locale: String,
    pub app_version: String,
    pub user_agent: String,
    pub viewport: String,
    pub context: Value,
    pub status: String,
    pub screenshot: Option<String>,
}

/// 校验通过后的提交体（字段已截断、已归一）。
#[derive(Debug, Clone, PartialEq, Eq)]
struct Validated {
    kind: String,
    message: String,
    contact: Option<String>,
    route: String,
    locale: String,
    app_version: String,
    user_agent: String,
    viewport: String,
    context: Value,
    screenshot: Option<String>,
    fingerprint: String,
}

/// 按字符截断（不切坏代理对：emoji / 生僻字都是两个 UTF-16 码元）。
fn truncate_chars(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}

/// 归一化正文用于算指纹：小写、空白折叠。
///
/// 只做到这一步是**有意**的。指纹要抓的是「同一段文字被重复提交」，
/// 不是「意思相近的两段话」。把标点、错别字也抹平，会把两条无关的反馈
/// 并成一条，那比不合并更糟。
fn normalize_for_fingerprint(message: &str) -> String {
    let collapsed = message.split_whitespace().collect::<Vec<_>>().join(" ");
    truncate_chars(&collapsed.to_lowercase(), 500)
}

fn fingerprint(kind: &str, route: &str, message: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(kind.as_bytes());
    hasher.update(b"|");
    hasher.update(route.as_bytes());
    hasher.update(b"|");
    hasher.update(normalize_for_fingerprint(message).as_bytes());
    format!("{:x}", hasher.finalize())
}

fn is_image_data_url(s: &str) -> bool {
    const PREFIXES: [&str; 4] = [
        "data:image/png;base64,",
        "data:image/jpeg;base64,",
        "data:image/jpg;base64,",
        "data:image/webp;base64,",
    ];
    PREFIXES.iter().any(|p| s.starts_with(p))
}

/// 纯校验：不碰数据库，便于单测。
fn validate(input: FeedbackInput) -> AppResult<Validated> {
    let message = input.message.trim().to_string();
    let len = message.chars().count();
    if len < MIN_MESSAGE_CHARS {
        return Err(AppError::Validation(format!(
            "反馈太短：至少 {MIN_MESSAGE_CHARS} 个字"
        )));
    }
    if len > MAX_MESSAGE_CHARS {
        return Err(AppError::Validation(format!(
            "反馈太长：最多 {MAX_MESSAGE_CHARS} 个字"
        )));
    }

    let kind = input.kind.unwrap_or_else(|| "other".into());
    let kind = kind.trim().to_lowercase();
    if !VALID_KINDS.contains(&kind.as_str()) {
        return Err(AppError::Validation(
            "kind 只能是 bug / idea / content / other".into(),
        ));
    }

    let contact = input
        .contact
        .map(|c| c.trim().to_string())
        .filter(|c| !c.is_empty())
        .map(|c| truncate_chars(&c, MAX_CONTACT_CHARS));

    let route = truncate_chars(input.route.unwrap_or_default().trim(), 200);
    let locale = truncate_chars(input.locale.unwrap_or_default().trim(), 16);
    let app_version = truncate_chars(input.app_version.unwrap_or_default().trim(), 64);
    let user_agent = truncate_chars(input.user_agent.unwrap_or_default().trim(), 400);
    let viewport = truncate_chars(input.viewport.unwrap_or_default().trim(), 32);

    let context = input.context.unwrap_or_else(|| json!({}));
    if !context.is_object() {
        return Err(AppError::Validation("context 必须是 JSON 对象".into()));
    }
    // 序列化失败时按「太大」处理（usize::MAX）：宁可拒收，也不要存进一个
    // 没量过的体积。
    let context_bytes = serde_json::to_vec(&context).map_or(usize::MAX, |v| v.len());
    if context_bytes > MAX_CONTEXT_BYTES {
        return Err(AppError::Validation("context 太大（上限 16 KB）".into()));
    }

    let screenshot = match input.screenshot {
        // 空串等同没附：前端「勾了又取消」容易发过来一个 ""。
        Some(s) if s.trim().is_empty() => None,
        Some(s) => {
            if !is_image_data_url(&s) {
                return Err(AppError::Validation(
                    "screenshot 必须是 data:image/png|jpeg|webp;base64, 开头的字符串".into(),
                ));
            }
            if s.len() > MAX_SCREENSHOT_BYTES {
                return Err(AppError::Validation(format!(
                    "screenshot 太大：最多 {MAX_SCREENSHOT_BYTES} 字节"
                )));
            }
            Some(s)
        }
        None => None,
    };

    let fp = fingerprint(&kind, &route, &message);

    Ok(Validated {
        kind,
        message,
        contact,
        route,
        locale,
        app_version,
        user_agent,
        viewport,
        context,
        screenshot,
        fingerprint: fp,
    })
}

/// `POST /api/v1/feedback` —— 公开提交。
async fn submit_feedback(
    State(state): State<AppState>,
    Json(input): Json<FeedbackInput>,
) -> AppResult<Json<Value>> {
    let v = validate(input)?;

    // 返回 id 而不是整行：提交方不需要再读回来，给它一个能引用的编号就够了。
    let (id, created_at): (Uuid, DateTime<Utc>) = sqlx::query_as(
        "INSERT INTO feedback \
         (kind, message, contact, route, locale, app_version, user_agent, viewport, context, screenshot, fingerprint) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) \
         RETURNING id, created_at",
    )
    .bind(&v.kind)
    .bind(&v.message)
    .bind(&v.contact)
    .bind(&v.route)
    .bind(&v.locale)
    .bind(&v.app_version)
    .bind(&v.user_agent)
    .bind(&v.viewport)
    .bind(&v.context)
    .bind(&v.screenshot)
    .bind(&v.fingerprint)
    .fetch_one(&state.pool)
    .await?;

    Ok(Json(json!({ "id": id, "created_at": created_at })))
}

#[derive(Debug, Deserialize)]
struct ListQuery {
    status: Option<String>,
    limit: Option<i64>,
}

/// `GET /api/v1/admin/feedback?status=new&limit=50`
async fn list_feedback(
    State(state): State<AppState>,
    Extension(admin): Extension<AdminAuth>,
    headers: HeaderMap,
    Query(q): Query<ListQuery>,
) -> AppResult<Json<Vec<FeedbackRow>>> {
    require_admin(&headers, &admin)?;

    let status = q
        .status
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty());
    if let Some(s) = &status
        && !VALID_STATUSES.contains(&s.as_str())
    {
        return Err(AppError::Validation(
            "status 只能是 new / triaged / fixed / wontfix".into(),
        ));
    }
    // 上限 200：一次翻太多等于把截图之外的整表拽进内存，而维护者一屏也看不了 200 条。
    let limit = q.limit.unwrap_or(50).clamp(1, 200);

    let rows = sqlx::query_as::<_, FeedbackRow>(
        "SELECT f.id, f.created_at, f.kind, f.message, f.contact, f.route, f.locale, \
                f.app_version, f.user_agent, f.viewport, f.context, f.status, \
                (f.screenshot IS NOT NULL) AS has_screenshot, \
                count(*) OVER (PARTITION BY f.fingerprint) AS same_report_count \
         FROM feedback f \
         WHERE ($1::text IS NULL OR f.status = $1) \
         ORDER BY f.created_at DESC \
         LIMIT $2",
    )
    .bind(&status)
    .bind(limit)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(rows))
}

/// `GET /api/v1/admin/feedback/{id}` —— 含截图。
async fn feedback_detail(
    State(state): State<AppState>,
    Extension(admin): Extension<AdminAuth>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> AppResult<Json<FeedbackDetail>> {
    require_admin(&headers, &admin)?;

    let row = sqlx::query_as::<_, FeedbackDetail>(
        "SELECT id, created_at, kind, message, contact, route, locale, app_version, \
                user_agent, viewport, context, status, screenshot \
         FROM feedback WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or(AppError::NotFound)?;

    Ok(Json(row))
}

#[derive(Debug, Deserialize)]
struct StatusInput {
    status: String,
}

/// `PATCH /api/v1/admin/feedback/{id}` `{ "status": "triaged" }`
async fn set_feedback_status(
    State(state): State<AppState>,
    Extension(admin): Extension<AdminAuth>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(input): Json<StatusInput>,
) -> AppResult<Json<Value>> {
    require_admin(&headers, &admin)?;

    let status = input.status.trim().to_lowercase();
    if !VALID_STATUSES.contains(&status.as_str()) {
        return Err(AppError::Validation(
            "status 只能是 new / triaged / fixed / wontfix".into(),
        ));
    }

    let affected = sqlx::query("UPDATE feedback SET status = $1 WHERE id = $2")
        .bind(&status)
        .bind(id)
        .execute(&state.pool)
        .await?
        .rows_affected();
    if affected == 0 {
        return Err(AppError::NotFound);
    }

    Ok(Json(json!({ "id": id, "status": status })))
}

// ── 路由挂载（在 routes.rs 里调用，避免把三个 handler 全塞进那个大文件）──

pub fn feedback_routes() -> axum::Router<AppState> {
    axum::Router::new().route("/api/v1/feedback", axum::routing::post(submit_feedback))
}

pub fn admin_feedback_routes() -> axum::Router<AppState> {
    use axum::routing::get;
    axum::Router::new()
        .route("/api/v1/admin/feedback", get(list_feedback))
        .route(
            "/api/v1/admin/feedback/{id}",
            get(feedback_detail).patch(set_feedback_status),
        )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(message: &str) -> FeedbackInput {
        FeedbackInput {
            kind: None,
            message: message.into(),
            contact: None,
            route: None,
            locale: None,
            app_version: None,
            user_agent: None,
            viewport: None,
            context: None,
            screenshot: None,
        }
    }

    #[test]
    fn rejects_short_message() {
        let err = validate(input("啊")).unwrap_err();
        assert!(matches!(err, AppError::Validation(_)));
    }

    #[test]
    fn rejects_unknown_kind() {
        let mut i = input("导出按钮点了没反应");
        i.kind = Some("praise".into());
        assert!(matches!(validate(i).unwrap_err(), AppError::Validation(_)));
    }

    #[test]
    fn trims_and_defaults_kind() {
        let v = validate(input("  导出按钮点了没反应  ")).unwrap();
        assert_eq!(v.kind, "other");
        assert_eq!(v.message, "导出按钮点了没反应");
    }

    #[test]
    fn fingerprint_ignores_case_and_spacing() {
        let a = fingerprint("bug", "/", "Export  does nothing");
        let b = fingerprint("bug", "/", "export does nothing");
        assert_eq!(a, b);
        // 不同路由不能合并：同一个症状在两个页面是两件事。
        assert_ne!(a, fingerprint("bug", "/jianzipu", "export does nothing"));
    }

    #[test]
    fn rejects_non_image_screenshot() {
        let mut i = input("截图存不下来");
        i.screenshot = Some("data:text/plain;base64,aGk=".into());
        assert!(matches!(validate(i).unwrap_err(), AppError::Validation(_)));
    }

    #[test]
    fn accepts_image_screenshot() {
        let mut i = input("截图存不下来");
        i.screenshot = Some("data:image/png;base64,aGk=".into());
        assert!(validate(i).unwrap().screenshot.is_some());
    }

    #[test]
    fn empty_screenshot_is_none() {
        let mut i = input("勾了截图又取消");
        i.screenshot = Some("   ".into());
        assert!(validate(i).unwrap().screenshot.is_none());
    }

    #[test]
    fn rejects_non_object_context() {
        let mut i = input("上下文不是对象");
        i.context = Some(json!([1, 2, 3]));
        assert!(matches!(validate(i).unwrap_err(), AppError::Validation(_)));
    }

    #[test]
    fn clamps_contact_length() {
        let mut i = input("联系方式太长");
        i.contact = Some("x".repeat(500));
        let v = validate(i).unwrap();
        assert_eq!(v.contact.unwrap().chars().count(), MAX_CONTACT_CHARS);
    }
}
