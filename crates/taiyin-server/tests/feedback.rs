//! 用户反馈的端到端测试。
//!
//! 要钉住的是四条「不会报错、只会悄悄失效」的规矩：
//!
//! 1. 提交要真的落库，且把现场字段一起存下来（只存 message 等于没做这件事）；
//! 2. 校验必须挡住「太短」「假截图」——它们会污染列表，让维护者失去看列表的意愿；
//! 3. 指纹能把重复提交归到一起（同一个人双击不能算两条问题）；
//! 4. 管理端没配口令时是关着的，列表里也不该漏出别人的截图。

mod common;

use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use taiyin_server::{AppState, ServerConfig, app};
use tower::util::ServiceExt;
use uuid::Uuid;

const ADMIN: &str = "test-admin-feedback-0";

fn config() -> ServerConfig {
    ServerConfig {
        admin_token: Some(ADMIN.into()),
        // 用例里一个测试要连发好几条反馈，别让限流先挡住。
        write_per_second: 1000,
        write_burst: 200,
        global_per_second: 1000,
        global_burst: 400,
        ..ServerConfig::default()
    }
}

fn router(pool: PgPool) -> Router {
    app(
        AppState {
            pool,
            llm: Default::default(),
        },
        &config(),
    )
}

/// 每条用例用自己的路由 + 正文，避免撞上别的用例留下的指纹。
fn unique_route() -> String {
    format!("/probe-{}", Uuid::new_v4())
}

async fn send(
    router: &Router,
    method: &str,
    uri: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    // 限流按客户端 IP 取 key；oneshot 没有 peer 地址，不补这个头会被
    // SmartIpKeyExtractor 打成 500（错误体只有一句 Unable To Extract Key!）。
    let req = Request::builder()
        .method(method)
        .uri(uri)
        .header("x-forwarded-for", "203.0.113.77");
    // 管理端接口统一带口令；公开提交与列表读到的是不同路径。
    let req = if uri.contains("/admin/") {
        req.header("x-admin-token", ADMIN)
    } else {
        req
    };
    let req = match body {
        Some(b) => req
            .header("content-type", "application/json")
            .body(Body::from(b.to_string()))
            .unwrap(),
        None => req.body(Body::empty()).unwrap(),
    };
    let res = router.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let bytes = axum::body::to_bytes(res.into_body(), usize::MAX)
        .await
        .unwrap();
    let value = match serde_json::from_slice(&bytes) {
        Ok(v) => v,
        Err(_) => {
            // 非 JSON 响应（空体、纯文本 500）在断言里只显示 null，排查时等于没说
            eprintln!("non-json body: {:?}", String::from_utf8_lossy(&bytes));
            Value::Null
        }
    };
    (status, value)
}

#[tokio::test]
async fn submit_persists_the_scene() {
    let pool = common::test_pool().await;
    let r = router(pool.clone());
    let route = unique_route();

    let (status, body) = send(
        &r,
        "POST",
        "/api/v1/feedback",
        Some(json!({
            "kind": "bug",
            "message": "点了导出没有反应，控制台报 undefined",
            "contact": "someone@example.com",
            "route": route,
            "locale": "zh",
            "app_version": "abc123",
            "user_agent": "Mozilla/5.0 test",
            "viewport": "390x844",
            "context": {
                "consoleErrors": [{"at": "2026-12-03T00:00:00Z", "message": "TypeError: x is undefined"}],
                "failedRequests": []
            }
        })),
    )
    .await;

    assert_eq!(status, StatusCode::OK, "body: {body}");
    let id: Uuid = body["id"].as_str().unwrap().parse().unwrap();

    let (kind, message, contact, viewport, ctx): (String, String, Option<String>, String, Value) =
        sqlx::query_as(
            "SELECT kind, message, contact, viewport, context FROM feedback WHERE id = $1",
        )
        .bind(id)
        .fetch_one(&pool)
        .await
        .unwrap();

    assert_eq!(kind, "bug");
    assert!(message.contains("导出"));
    assert_eq!(contact.as_deref(), Some("someone@example.com"));
    assert_eq!(viewport, "390x844");
    // 现场必须原样存下来：这是「能不能复现」的全部依据。
    assert_eq!(
        ctx["consoleErrors"][0]["message"],
        json!("TypeError: x is undefined")
    );
}

#[tokio::test]
async fn rejects_too_short_and_fake_screenshot() {
    let pool = common::test_pool().await;
    let r = router(pool);

    let (status, body) = send(
        &r,
        "POST",
        "/api/v1/feedback",
        Some(json!({ "message": "啊" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "body: {body}");

    let (status, body) = send(
        &r,
        "POST",
        "/api/v1/feedback",
        Some(json!({
            "message": "截图是伪造的",
            "screenshot": "data:text/html;base64,PHNjcmlwdD4="
        })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "body: {body}");
    assert!(
        body["error"]
            .as_str()
            .unwrap_or_default()
            .contains("screenshot"),
        "错误信息要指出是哪一项不对：{body}"
    );
}

#[tokio::test]
async fn duplicate_submissions_are_counted_not_hidden() {
    let pool = common::test_pool().await;
    let r = router(pool);
    let route = unique_route();
    let payload = json!({
        "kind": "idea",
        "message": "希望导出能记住上次选的格式",
        "route": &route,
    });
    for _ in 0..2 {
        let (status, _) = send(&r, "POST", "/api/v1/feedback", Some(payload.clone())).await;
        assert_eq!(status, StatusCode::OK);
    }

    let (status, body) = send(&r, "GET", "/api/v1/admin/feedback?limit=200", None).await;
    assert_eq!(status, StatusCode::OK, "body: {body}");
    let rows = body.as_array().expect("列表应是数组");
    // 只按正文找会跨次运行串起来：测试库是持久的，上一次跑留下的同文反馈还在，
    // 于是「4 条」这种失败跟本次提交毫无关系。路由是本条用例独有的，用它圈定。
    let mine: Vec<&Value> = rows
        .iter()
        .filter(|row| row["message"] == json!("希望导出能记住上次选的格式"))
        .filter(|row| row["route"] == json!(route))
        .collect();
    assert_eq!(mine.len(), 2, "两条都要留着：删掉一条就丢了一次现场");
    for row in mine {
        assert_eq!(
            row["same_report_count"], 2,
            "同指纹要能看出是同一件事被提交了两次"
        );
    }
}

#[tokio::test]
async fn admin_list_is_closed_without_token() {
    let pool = common::test_pool().await;
    let r = router(pool);

    // 不带口令：is_admin 恒假 → 401（口令已配置但不是这个值）
    let res = r
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/admin/feedback")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn detail_carries_screenshot_and_status_can_be_updated() {
    let pool = common::test_pool().await;
    let r = router(pool);
    let route = unique_route();
    let shot = "data:image/png;base64,aGVsbG8=";

    let (status, body) = send(
        &r,
        "POST",
        "/api/v1/feedback",
        Some(json!({
            "message": "谱面在手机上溢出屏幕",
            "route": route,
            "screenshot": shot,
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "body: {body}");
    let id = body["id"].as_str().unwrap().to_string();

    let (status, detail) = send(&r, "GET", &format!("/api/v1/admin/feedback/{id}"), None).await;
    assert_eq!(status, StatusCode::OK, "body: {detail}");
    assert_eq!(detail["screenshot"], json!(shot));
    assert_eq!(detail["status"], json!("new"));

    let (status, updated) = send(
        &r,
        "PATCH",
        &format!("/api/v1/admin/feedback/{id}"),
        Some(json!({ "status": "triaged" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "body: {updated}");

    let (_, detail) = send(&r, "GET", &format!("/api/v1/admin/feedback/{id}"), None).await;
    assert_eq!(detail["status"], json!("triaged"));

    // 非法状态要挡住，而不是把 "done" 这种随手写的值存进去
    let (status, _) = send(
        &r,
        "PATCH",
        &format!("/api/v1/admin/feedback/{id}"),
        Some(json!({ "status": "done" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}
