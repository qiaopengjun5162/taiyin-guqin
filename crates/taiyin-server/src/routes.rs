use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Extension, Path, Query, State},
    http::{
        HeaderMap, HeaderValue, Method, StatusCode,
        header::{CONTENT_TYPE, RETRY_AFTER},
    },
    middleware::{from_fn_with_state, map_response},
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use serde_json::json;
use sqlx::PgPool;
use std::sync::Arc;
use tower_governor::{
    GovernorLayer, governor::GovernorConfigBuilder, key_extractor::SmartIpKeyExtractor,
};
use tower_http::cors::{AllowHeaders, AllowMethods, AllowOrigin, CorsLayer};
use uuid::Uuid;

use crate::accounts;
use crate::auth::require_api_key;
use crate::config::ServerConfig;
use crate::db::AppState;
use crate::error::{AppError, AppResult};
use crate::favorites;
use crate::feedback;
use crate::llm::{
    LlmConfig, RecognizeRequest, RecognizeResponse, RecognizeSheetCell, RecognizeSheetResponse,
    SelectRequest, SelectResponse, heuristic_selections, recognize_jianzi_with_llm,
    recognize_sheet_with_llm, select_with_llm,
};
use crate::mailer::{Mailer, OutgoingMail};
use crate::models::{
    AdminResetPasswordRequest, CreateScoreRequest, ForgotPasswordRequest, LoginRequest, PublicUser,
    RegisterRequest, ReportedScore, ResetPasswordWithTokenRequest, Score, ScoreListItem,
    UpdateScoreRequest, User,
};
use crate::sheet_segment;
use crate::template_match::{self, RecognizeMode};
use taiyin_core::jianpu::JianpuNote;

const MAX_TITLE_LENGTH: usize = 200;
/// 署名上限：留足「某某琴社·某某」这类写法，又不至于把列表撑爆。
const MAX_AUTHOR_LENGTH: usize = 40;
/// 别名上限：一行够用（别名就是一个名字）。
const MAX_ALIAS_LENGTH: usize = 60;
/// 解题 / 后记上限：允许成段，但不能长到撑爆导出文本。
const MAX_PROSE_LENGTH: usize = 2000;
/// 发布者凭证的请求头。前端首发布时生成，之后改 / 删都要带上同一个值。
const OWNER_TOKEN_HEADER: &str = "x-owner-token";
/// 凭证长度上限：UUID 是 36，留足余量但不接受任意长串（避免把 header 当存储用）。
const MAX_OWNER_TOKEN_LENGTH: usize = 128;
/// 管理员口令的请求头。
const ADMIN_TOKEN_HEADER: &str = "x-admin-token";
/// 列表默认一页条数：一次能滚完、又不至于让首屏拉几百条。
pub(crate) const DEFAULT_PAGE_SIZE: i64 = 50;
/// 单页硬上限：没有它，`?limit=1000000` 就是一条把整库拖出来的捷径。
pub(crate) const MAX_PAGE_SIZE: i64 = 200;
/// 列表总条数的响应头。分页必须同时给出总数，否则「还有几首没显示」无从判断。
pub(crate) const TOTAL_COUNT_HEADER: &str = "x-total-count";
/// 请求体上限（字节）。**唯一来源**：`Json` 提取器也认这个值。
///
/// 5 MiB 是 base64 文本的尺寸，换算成原图约 3.7 MiB —— 一张 2000×1500 的
/// 手机截图约 2–3 MiB，留出余量。注意它**约束不了像素数**：同样的字节数
/// 可以解出上千万像素（见 `perf_probe` 的内存放大一节）。
pub(crate) const MAX_BODY_BYTES: usize = 5 * 1024 * 1024;

/// 构造 CORS 层。
///
/// - `allowed` 为空：开发态放开（`permissive`），并在 `main` 中记录 warning。
/// - `allowed` 非空：仅允许列出的来源（生产应配置 `ALLOWED_ORIGINS`）。
fn build_cors(allowed: &[String]) -> CorsLayer {
    // 限流响应头必须显式暴露，否则跨域下浏览器会把它们藏起来：
    // 前端只能看到一句英文 "Too Many Requests"，说不出「还要等几秒」，
    // 用户只能盲目重试、越试等得越久。
    let expose = [
        axum::http::HeaderName::from_static("retry-after"),
        axum::http::HeaderName::from_static("x-ratelimit-after"),
        axum::http::HeaderName::from_static("x-ratelimit-limit"),
        axum::http::HeaderName::from_static("x-ratelimit-remaining"),
        // 分页总数：不暴露的话前端读不到，只能「翻到空页才知道到底了」
        axum::http::HeaderName::from_static(TOTAL_COUNT_HEADER),
    ];

    if allowed.is_empty() {
        return CorsLayer::permissive().expose_headers(expose);
    }
    let origins: Vec<HeaderValue> = allowed
        .iter()
        .filter_map(|o| HeaderValue::from_str(o).ok())
        .collect();
    CorsLayer::new()
        .allow_origin(AllowOrigin::list(origins))
        .allow_methods(AllowMethods::list([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::DELETE,
        ]))
        .allow_headers(AllowHeaders::list([
            axum::http::header::CONTENT_TYPE,
            axum::http::header::AUTHORIZATION,
            axum::http::HeaderName::from_static("x-api-key"),
            // 所有权凭证：不加进白名单的话，浏览器跨域预检会直接拦掉，
            // 表现是「发布能成、改删必失败」，且只报 CORS 错误、看不出真正原因。
            axum::http::HeaderName::from_static(OWNER_TOKEN_HEADER),
            // 管理员口令：目前管理端用 curl 调，但留一个浏览器直调的余地，
            // 否则将来做管理页时会踩同一个「预检被拦」的坑。
            axum::http::HeaderName::from_static(ADMIN_TOKEN_HEADER),
        ]))
        .expose_headers(expose)
}

/// 把限流（429）与体积超限（413）的错误体统一成 JSON。
///
/// 这两类错误原先由 tower-governor / axum 各自构造：`text/plain`、没有 content-type、
/// 文案是「Too Many Requests! Wait for 0s」。App / 小程序按 `res.ok` 判断后想读
/// `error` 字段，结果拿到一段英文散文；而 `retry-after: 0` 会让客户端立刻重试，
/// 把限流变成重试风暴。
///
/// 只改错误响应：状态码、`x-ratelimit-*` 头与所有成功路径一律不动。
/// 放在外层中间件，覆盖全局限流、认证/发布/翻译三组限流与 DefaultBodyLimit。
pub async fn normalize_error_response(resp: Response) -> Response {
    let status = resp.status();
    if status != StatusCode::TOO_MANY_REQUESTS && status != StatusCode::PAYLOAD_TOO_LARGE {
        return resp;
    }
    let (mut parts, _) = resp.into_parts();
    let body = if status == StatusCode::TOO_MANY_REQUESTS {
        // 不足 1 秒的等待被 governor 截成 0 秒：抬到至少 1 秒，否则客户端
        // 收到「等 0 秒」会立即重发，限流反而放大成重试风暴。
        let wait = parts
            .headers
            .get(RETRY_AFTER)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(1)
            .max(1);
        parts.headers.insert(
            RETRY_AFTER,
            HeaderValue::from_str(&wait.to_string())
                .unwrap_or_else(|_| HeaderValue::from_static("1")),
        );
        json!({ "error": "请求太频繁，请稍后再试", "retryAfterSeconds": wait })
    } else {
        json!({ "error": "请求体过大，请压缩或分批提交", "maxBodyBytes": MAX_BODY_BYTES })
    };
    parts
        .headers
        .insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    Response::from_parts(parts, body.to_string().into())
}

pub fn app(state: AppState, config: &ServerConfig) -> Router {
    let cors = build_cors(&config.allowed_origins);

    // 翻译端点：独立严格限流（per-IP）+ 可选 API-key 闸门。
    // 该端点直接消耗服务端 Anthropic 额度，是成本敞口最大的地方。
    let translate_limiter = Arc::new(
        GovernorConfigBuilder::default()
            .key_extractor(SmartIpKeyExtractor)
            .per_second(config.translate_per_second)
            .burst_size(config.translate_burst)
            .use_headers()
            .finish()
            .expect("translate rate config must be valid"),
    );
    let translate_key: Option<Arc<str>> = config.translate_api_key.as_deref().map(Arc::from);

    // 认证端点：独立严格限流，与全局限流**叠加**（两者都要过）。
    //
    // 全局限流管的是「整体别把服务刷垮」，管不住这一条：口令散列是**故意慢**的
    // （Argon2id 每次数百毫秒），攻击者只要在全局 burst 窗口里连发几十个注册请求，
    // 就能让单核 VPS 的 CPU 满载、正常用户全部超时。这是「用正常功能当放大器」，
    // 开销比普通请求高三个数量级，必须单独设卡。
    //
    // 同时它也是撞库的唯一入口：per-IP 严格限流让在线爆破变得不划算。
    let auth_limiter = Arc::new(
        GovernorConfigBuilder::default()
            .key_extractor(SmartIpKeyExtractor)
            .per_second(config.auth_per_second)
            .burst_size(config.auth_burst)
            // 刻意不开 `use_headers()`：两层限流同时写 `x-ratelimit-limit` 会互相覆盖，
            // 表现是正常响应里写着「上限 200」（全局的），可实际第 9 次登录就被挡了——
            // 数字自相矛盾比没有数字更让人困惑。`retry-after` 默认就会带，够前端用了。
            .finish()
            .expect("auth rate config must be valid"),
    );

    let auth_routes = Router::new()
        .route("/api/v1/auth/register", post(register))
        .route("/api/v1/auth/login", post(login))
        .route("/api/v1/auth/logout", post(logout))
        // 找回口令两步：申请（寄信）与凭令牌重置。都走认证限流——
        // 重置要算一次 Argon2（故意慢），不设限就是单核 CPU 开关。
        .route("/api/v1/auth/forgot-password", post(forgot_password))
        .route(
            "/api/v1/auth/reset-password",
            post(reset_password_with_token),
        )
        .route_layer(GovernorLayer::new(auth_limiter));

    // `/auth/me` 刻意**不进**认证限流组：它是只读的，没有口令散列开销，
    // 却是前端每次打开页面校验登录态要走的接口。一旦它被限流，前端会把它
    // 当成「会话失效」而清掉登录态——用户会莫名其妙被登出，这比被刷几次糟得多。
    let me_route = Router::new().route("/api/v1/auth/me", get(me));

    // 发布端点：独立限流（只挂在 POST 上，读列表不受影响）。
    //
    // 发布是写库操作，是全站唯一「一个请求换一行数据」的口子。没有它，
    // 一台机器循环 `curl -d` 就能把社区列表灌满，正常人翻十页看到的都是垃圾。
    // 挂载方式注意：`route_layer` 只覆盖**当前已注册的** method，所以必须先
    // `post(...)` 再 `route_layer`，最后才 `.get(...)`——顺序反了，GET 列表
    // 会一起进限流池，翻页翻到一半就 429。
    let write_limiter = Arc::new(
        GovernorConfigBuilder::default()
            .key_extractor(SmartIpKeyExtractor)
            .per_second(config.write_per_second)
            .burst_size(config.write_burst)
            // 与认证层同理：不开 `use_headers()`，避免和全局限流互相覆盖数字。
            .finish()
            .expect("write rate config must be valid"),
    );
    let scores_collection = post(create_score)
        // clone 而不是 move：反馈入口要用同一把限流（见下方 feedback_routes）
        .route_layer(GovernorLayer::new(write_limiter.clone()))
        .get(list_scores);

    // 反馈提交：与发布共用一把写限流。
    //
    // 不另开一组数值：反馈是「用户遇到问题时的应急出口」，它被限流过严
    // （比如 1/10s）反而会把最该收进来的第一条意见挡掉；与发布同池（1/s，
    // burst 10）既能挡住脚本，又不会让正常用户等。
    let feedback_routes =
        feedback::feedback_routes().route_layer(GovernorLayer::new(write_limiter.clone()));

    // 发布配额：与限流互补的**存量**闸门（限流管每秒几次，配额管一共能有几首）。
    let publish_quota = PublishQuota {
        per_account: config.publish_quota_per_account,
        per_device: config.publish_quota_per_device,
    };
    let admin_auth = AdminAuth(config.admin_token.as_deref().map(Arc::from));
    // 找回口令的发信件：发信后端 + 链接站点前缀，整包走 Extension（同配额先例）。
    let reset_mailer = ResetMailer {
        mailer: config.mailer.clone(),
        app_base_url: config.app_base_url.clone(),
    };

    let translate_routes = Router::new()
        .route("/api/v1/translate/select", post(select_candidates))
        .route("/api/v1/jianzi/recognize", post(recognize_jianzi))
        .route("/api/v1/jianzi/recognize-sheet", post(recognize_sheet))
        .route_layer(GovernorLayer::new(translate_limiter))
        .route_layer(from_fn_with_state(translate_key, require_api_key));

    // 纯计算端点：不碰数据库、不耗 LLM 额度、无状态。
    //
    // 这些是「薄客户端」的入口——App / 小程序 / 第三方不打包 WASM 也能拿到
    // 与网页逐字节一致的领域逻辑（码表、回溯、编码）。不挂 translate 限流：
    // 那条锁是为 LLM 成本设的，套在纯 CPU 计算上只会误伤正常输入。
    let domain_routes = Router::new()
        .route("/api/v1/jianzi/rapid-parse", post(rapid_parse))
        .route("/api/v1/jianzi/rapid-slots", get(rapid_slots))
        .route("/api/v1/jianzi/encode-batch", post(encode_batch))
        .route("/api/v1/jianzi/decode-batch", post(decode_batch))
        .route("/api/v1/jianpu/parse", post(parse_jianpu_route))
        .route("/api/v1/pitch/jianzi", post(jianzi_pitch_route))
        .route("/api/v1/explain/jianzi", post(explain_jianzi_route))
        .route("/api/v1/jianzi/text", post(jianzi_to_text_route))
        .route("/api/v1/jianzi/parse", post(parse_jianzi_text_route))
        .route("/api/v1/lianmei/normalize", post(lianmei_normalize))
        .route("/api/v1/lianmei/groups", post(lianmei_groups))
        .route("/api/v1/lianmei/relation", post(lianmei_relation))
        .route("/api/v1/lianmei/link", post(lianmei_link))
        .route("/api/v1/lianmei/clear", post(lianmei_clear))
        .route("/api/v1/lianmei/options", get(lianmei_options));

    Router::new()
        .route("/health", get(health_check))
        .route("/api/v1/scores", scores_collection)
        .route(
            "/api/v1/scores/{id}",
            get(get_score).put(update_score).delete(delete_score),
        )
        // 认领：把「本机凭证」发布的旧谱挂到账号下（必须出示原凭证）
        .route("/api/v1/scores/{id}/claim", post(claim_score))
        // 举报（需登录）：只记录，不自动下架——理由见 migrations/008
        .route("/api/v1/scores/{id}/report", post(report_score))
        // 管理端：全部走 x-admin-token，未配置 ADMIN_TOKEN 时整体 503
        .route("/api/v1/admin/reported", get(list_reported))
        .route("/api/v1/admin/scores/{id}/hide", post(hide_score))
        .route("/api/v1/admin/scores/{id}/restore", post(restore_score))
        // 过渡版「找回口令」：管理员给指定邮箱设新口令，并踢掉其全部会话
        .route(
            "/api/v1/admin/users/reset-password",
            post(admin_reset_password),
        )
        // 收藏：跟账号走，故三条都要求登录态（见 `favorites.rs`）
        .route(
            "/api/v1/scores/{id}/favorite",
            put(favorites::favorite_score).delete(favorites::unfavorite_score),
        )
        .route("/api/v1/favorites", get(favorites::list_favorites))
        .route("/api/v1/favorites/ids", get(favorites::favorite_ids))
        // 认证端点带自己的限流层；路径与其它组不重叠，merge 不会冲突。
        .merge(auth_routes)
        .merge(me_route)
        .merge(translate_routes)
        .merge(domain_routes)
        .merge(feedback_routes)
        // 管理端反馈：读取 / 详情 / 标记处理状态，全部走 x-admin-token
        .merge(feedback::admin_feedback_routes())
        // 请求体上限**只有这一处**。之前用 tower-http 的 `RequestBodyLimitLayer::new(5MB)`
        // 是无效配置：`Json` 提取器读的是 axum 自己的 `DefaultBodyLimit`（默认 2MB），
        // 两者取小，于是 2.7MB 的手机截图（base64 后）直接被 413——而这类图正是
        // 识别端点的主要输入。上限只保留一个来源，避免再出现「写的 5MB、实际 2MB」。
        //
        // 5MB 是 base64 文本的大小，换算成原图约 3.7MB；解码成 RGBA8 后可能到
        // 数十 MB（像素数不受字节数约束），并发由 translate 限流（1/s，burst 5）兜住。
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
        .layer(map_response(normalize_error_response))
        .layer(cors)
        .layer(Extension(publish_quota))
        .layer(Extension(admin_auth))
        .layer(Extension(reset_mailer))
        .with_state(state)
}

async fn fetch_score(pool: &PgPool, id: Uuid) -> AppResult<Score> {
    sqlx::query_as::<_, Score>(
        "SELECT id, title, notes, tuning, author, meta, owner_token, owner_user_id, created_at, updated_at, \
                (hidden_at IS NOT NULL) AS hidden \
         FROM scores WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or(AppError::NotFound)
}

/// 从请求头读取发布者凭证。缺失、非法编码、空白或超长都视为「没带」。
fn read_owner_token(headers: &HeaderMap) -> Option<String> {
    headers
        .get(OWNER_TOKEN_HEADER)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|v| !v.is_empty() && v.len() <= MAX_OWNER_TOKEN_LENGTH)
        .map(str::to_string)
}

/// 一次请求里「我是谁」的全部凭据：登录态（可选）+ 本机凭证（可选）。
///
/// 两者是**并列的两条腿**，不是二选一：老用户没注册过，仍靠本机凭证改删；
/// 注册并认领之后，换设备、清缓存都不再失去自己的谱。
#[derive(Debug, Default)]
struct Caller {
    /// 当前登录账号（由 `Authorization: Bearer <session>` 解析而来）。
    user_id: Option<Uuid>,
    /// 本机持有的发布者凭证（`x-owner-token`）。
    owner_token: Option<String>,
}

/// 从请求头还原调用者身份。会话查库（要能吊销），凭证只读头。
async fn read_caller(headers: &HeaderMap, pool: &PgPool) -> AppResult<Caller> {
    let user = accounts::current_user(headers, pool).await?;
    Ok(Caller {
        user_id: user.map(|u| u.id),
        owner_token: read_owner_token(headers),
    })
}

/// 发布配额策略。由 `app()` 从配置塞进请求扩展。
///
/// 用 `Extension` 而不是加进 `AppState`：配额是**策略**，和连接池、LLM 配置
/// 这类资源不是一类东西；而且 `AppState` 一加字段，所有测试里的结构体字面量
/// 都要跟着改一遍——为一个只在一处用到的数改十几个文件不划算。
#[derive(Clone, Copy, Debug)]
struct PublishQuota {
    per_account: i64,
    per_device: i64,
}

/// 数「这个身份已经占了多少行」。
///
/// 两个条件都走占位符，并且刻意合并成**一条**查询：登录用户既数账号名下的谱，
/// 也数这台设备还没认领的谱。分成两条 SQL 容易只更新一条，症状是
/// 「登录之后额度突然翻倍」——不会报错，只会绕开闸门。
///
/// 被数到的集合必须是「这个身份删得掉的集合」的子集。否则有人把额度用满之后
/// 连自己腾地方都做不到，只能等管理员进库删行——那等于把配额做成了封号。
const PUBLISHED_COUNT_SQL: &str = "\
SELECT count(*) FROM scores \
WHERE ($1::uuid IS NOT NULL AND owner_user_id = $1) \
   OR ($2::text IS NOT NULL AND owner_user_id IS NULL AND owner_token = $2)";

/// 在事务里检查并「预留」一个发布位；超额直接 409。
///
/// 必须是事务（`pg_advisory_xact_lock` + 计数 + 插入同进同出）：
/// 只把计数放在插入之前，两个并发请求会同时数到 `limit - 1`，然后一起插进去。
/// 锁的粒度是**身份**，不是全表：两个不同用户发谱互不阻塞。
async fn reserve_publish_slot(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    caller: &Caller,
    quota: PublishQuota,
) -> AppResult<()> {
    // 有登录态就按账号算，否则按本机凭证算——与 `ensure_can_edit` 认的两种身份一致。
    let by_account = caller.user_id.is_some();
    let limit = if by_account {
        quota.per_account
    } else {
        quota.per_device
    };

    let lock_key = match (caller.user_id, caller.owner_token.as_deref()) {
        (Some(id), _) => format!("taiyin:quota:user:{id}"),
        (None, Some(token)) => format!("taiyin:quota:device:{token}"),
        // 调用方保证「至少有一条腿」；真走到这里当未授权处理，不 panic。
        (None, None) => {
            return Err(AppError::Unauthorized("发布到社区需要发布者身份".into()));
        }
    };
    // `hashtextextended` 把身份串压成一个 bigint 锁号；第二个参数是种子，固定 0。
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(&lock_key)
        .execute(&mut **tx)
        .await?;

    let used: i64 = sqlx::query_scalar(PUBLISHED_COUNT_SQL)
        .bind(caller.user_id)
        .bind(caller.owner_token.as_deref())
        .fetch_one(&mut **tx)
        .await?;

    if used < limit {
        return Ok(());
    }

    // 文案里必须带上「怎么解开」。一句干巴巴的「超出配额」会让人以为服务坏了，
    // 而实际上这是唯一一条**用户自己就能解除**的限制：删掉旧谱即可。
    //
    // 措辞用「已有」而不是「已发布」：这个端点在界面上就是「保存」，
    // 而保存即入库、进而出现在社区列表里。同一句提示要同时读得通。
    Err(AppError::Conflict(if by_account {
        format!(
            "你在社区已有 {used} 首，达到账号上限（{limit} 首）。\
             删掉几首旧谱就能继续。"
        )
    } else {
        format!(
            "这台设备在社区已有 {used} 首，达到未登录上限（{limit} 首）。\
             登录后每个账号可存 {} 首，也可以先删掉几首旧谱。",
            quota.per_account
        )
    }))
}

/// 管理员口令（从配置塞进请求扩展）。`None` = 管理端未启用。
#[derive(Clone, Debug)]
pub(crate) struct AdminAuth(Option<Arc<str>>);

/// 找回口令的发信件（发信后端 + 重置链接的站点前缀）。
///
/// 用 `Extension` 而不是塞进 `AppState`：和 [`AdminAuth`] / [`PublishQuota`] 一样，
/// 这是启动时装好的**策略件**，不是连接池那类基础资源。
#[derive(Clone)]
struct ResetMailer {
    mailer: Mailer,
    app_base_url: String,
}

/// 常数时间比较，避免「按字节提前返回」泄露口令前缀。
///
/// 一次 HTTP 往返的抖动远大于单字节比较的差异，理论上这条攻击很难真跑通；
/// 但常数时间比较只多几行代码，没有理由留一个「理论上」。
fn constant_time_eq(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b) {
        diff |= x ^ y;
    }
    diff == 0
}

/// 这次请求是不是管理员。
fn is_admin(headers: &HeaderMap, admin: &AdminAuth) -> bool {
    let Some(expected) = admin.0.as_deref() else {
        return false;
    };
    headers
        .get(ADMIN_TOKEN_HEADER)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|provided| constant_time_eq(provided.trim(), expected))
}

/// 管理端闸门。
///
/// 未配置口令时返回 503 而不是 404：这台机器就是**没有**管理入口，
/// 与其让维护者以为「路径写错了」翻半天，不如直说没开。
pub(crate) fn require_admin(headers: &HeaderMap, admin: &AdminAuth) -> AppResult<()> {
    if admin.0.is_none() {
        return Err(AppError::ServiceUnavailable(
            "管理端未启用：请设置 ADMIN_TOKEN 环境变量后重启服务".into(),
        ));
    }
    if !is_admin(headers, admin) {
        return Err(AppError::Unauthorized("管理员口令不正确".into()));
    }
    Ok(())
}

/// 举报一首谱（需登录）。
///
/// 只记「谁举报了什么」，**不自动下架**——理由见迁移 008：注册不需要邮箱验证，
/// 自动下架等于给攻击者一个「三个小号删任何谱」的开关。
async fn report_score(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
) -> AppResult<Json<serde_json::Value>> {
    // 举报必须登录：本机凭证是设备钥匙，存进举报表等于把改删凭据多存一份（见迁移注释）。
    let Some(user) = accounts::current_user(&headers, &state.pool).await? else {
        return Err(AppError::Unauthorized(
            "举报需要登录：匿名举报无法去重，也无法追溯".into(),
        ));
    };

    let score = fetch_score(&state.pool, id).await?;
    // 已下架的谱不再接受举报：已经处理过了，再报只是往表里灌重复数据。
    if score.hidden {
        return Err(AppError::NotFound);
    }
    if score.owner_user_id == Some(user.id) {
        return Err(AppError::Validation(
            "这是你自己的谱。想删除请用「删除」，不必举报".into(),
        ));
    }

    // `ON CONFLICT DO NOTHING` + 检查 rows_affected 一次搞定「是否重复举报」：
    // 不用先 SELECT 再 INSERT，也就没有「查的时候没有、插的时候有了」的竞态。
    let inserted = sqlx::query(
        "INSERT INTO score_reports (user_id, score_id) VALUES ($1, $2) \
         ON CONFLICT (user_id, score_id) DO NOTHING",
    )
    .bind(user.id)
    .bind(id)
    .execute(&state.pool)
    .await?
    .rows_affected()
        > 0;

    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM score_reports WHERE score_id = $1")
        .bind(id)
        .fetch_one(&state.pool)
        .await?;

    Ok(Json(json!({"reported": inserted, "reports_count": count})))
}

/// 管理端：按被举报数排序的曲谱列表。
async fn list_reported(
    State(state): State<AppState>,
    Extension(admin): Extension<AdminAuth>,
    headers: HeaderMap,
) -> AppResult<Json<Vec<ReportedScore>>> {
    require_admin(&headers, &admin)?;

    let rows = sqlx::query_as::<_, ReportedScore>(
        "SELECT s.id, s.title, s.author, count(r.user_id) AS reports_count, \
                s.hidden_at, s.updated_at \
         FROM scores s JOIN score_reports r ON r.score_id = s.id \
         GROUP BY s.id \
         ORDER BY reports_count DESC, s.updated_at DESC \
         LIMIT 100",
    )
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(rows))
}

/// 管理端：下架 / 恢复。
///
/// 两个动作合成一个函数：它们只差 `hidden_at` 的取值，分开写会多出一份
/// 「取行、判断存在、更新」的重复代码——而重复代码最怕的就是只改了一处。
async fn set_hidden(pool: &PgPool, id: Uuid, hidden: bool) -> AppResult<Json<serde_json::Value>> {
    // `hidden_at = CASE WHEN $2 THEN COALESCE(hidden_at, now()) ELSE NULL END`：
    // 重复下架不刷新时间戳（保留「第一次下架」的时刻），恢复则清零。
    let result = sqlx::query(
        "UPDATE scores SET hidden_at = CASE WHEN $2 THEN COALESCE(hidden_at, now()) \
                ELSE NULL END \
         WHERE id = $1",
    )
    .bind(id)
    .bind(hidden)
    .execute(pool)
    .await?;

    if result.rows_affected() == 0 {
        return Err(AppError::NotFound);
    }
    Ok(Json(json!({"id": id, "hidden": hidden})))
}

async fn hide_score(
    State(state): State<AppState>,
    Extension(admin): Extension<AdminAuth>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
) -> AppResult<Json<serde_json::Value>> {
    require_admin(&headers, &admin)?;
    set_hidden(&state.pool, id, true).await
}

async fn restore_score(
    State(state): State<AppState>,
    Extension(admin): Extension<AdminAuth>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
) -> AppResult<Json<serde_json::Value>> {
    require_admin(&headers, &admin)?;
    set_hidden(&state.pool, id, false).await
}

/// 管理端：重置指定邮箱的口令（过渡版「找回」）。
///
/// 自助找回要等邮件通道；在那之前「忘口令 = 废号」是不可接受的，
/// 所以先给管理员一条正路：一条请求换新口令，不用手进数据库算 Argon2 散列。
///
/// **改密即吊销该用户全部会话**：重置的语义就是「从现在起只有新口令算数」。
/// 不踢会话的话，偷到旧会话 token 的人照样能进——改密改了个寂寞。
async fn admin_reset_password(
    State(state): State<AppState>,
    Extension(admin): Extension<AdminAuth>,
    headers: HeaderMap,
    Json(req): Json<AdminResetPasswordRequest>,
) -> AppResult<Json<serde_json::Value>> {
    require_admin(&headers, &admin)?;

    let email = accounts::normalize_email(&req.email)?;
    // 服务端生成的口令回显**一次**（只存散列，过了这村没这店）；
    // 管理员自己指定的不回显——回显等于把明文又抄一份到聊天记录里。
    let (password, temporary) = match req.new_password {
        Some(p) => {
            accounts::validate_password(&p)?;
            (p, false)
        }
        None => (accounts::generate_temporary_password(), true),
    };
    // 克隆一份送进 blocking 池：`password` 后面还要回显（临时口令只此一次）。
    let password_hash = accounts::hash_password_async(password.clone()).await?;

    // 查无此人给 404：这是管理端，管理员需要知道是不是邮箱写错了
    //（不是登录接口，不必防账号枚举）。
    let user_id: Option<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE email = $1")
        .bind(&email)
        .fetch_optional(&state.pool)
        .await?;
    let Some(user_id) = user_id else {
        return Err(AppError::NotFound);
    };

    // 改密与踢会话放一个事务：分开做的话，中间崩一下会留下
    // 「口令已是新的、旧会话还活着」的窗口——那正是重置要堵的洞。
    let mut tx = state.pool.begin().await?;
    set_password_and_revoke_tx(&mut tx, user_id, &password_hash).await?;
    tx.commit().await?;

    let mut body = json!({"email": email, "user_id": user_id, "temporary": temporary});
    if temporary {
        body["temporary_password"] = json!(password);
    }
    Ok(Json(body))
}

/// 改密 + 吊销该用户全部会话，在**调用方的事务**里执行。
///
/// 必须与改密同事务：分开做会留下「口令已是新的、旧会话还活着」的窗口，
/// 那正是重置要堵的洞（偷到旧登录态的人照样能进）。
/// 两个调用方（管理端重置 / 自助找回）各自还有别的写库要放同一个事务。
async fn set_password_and_revoke_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    user_id: Uuid,
    password_hash: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE users SET password_hash = $1 WHERE id = $2")
        .bind(password_hash)
        .bind(user_id)
        .execute(&mut **tx)
        .await?;
    sqlx::query("DELETE FROM sessions WHERE user_id = $1")
        .bind(user_id)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

/// 自助找回口令第一步：把一次性重置链接寄到注册邮箱。
///
/// **防账号枚举**：注册过与没注册过，响应一模一样（都是 202）。
/// 区分了的话，这个接口就成了「批量探测哪些邮箱在本站注册过」的工具。
/// 发信失败同样不影响响应——报错等于告诉旁人「这个邮箱注册过」；失败记日志。
async fn forgot_password(
    State(state): State<AppState>,
    Extension(mailer): Extension<ResetMailer>,
    Json(req): Json<ForgotPasswordRequest>,
) -> AppResult<(StatusCode, Json<serde_json::Value>)> {
    // 形状校验照常报错（注册接口对同样的坏输入也报错），不泄露「是否注册」。
    let email = accounts::normalize_email(&req.email)?;

    let user_id: Option<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE email = $1")
        .bind(&email)
        .fetch_optional(&state.pool)
        .await?;

    if let Some(user_id) = user_id {
        let (token, token_hash) = accounts::generate_reset_token();
        // 连点几次「发链接」时旧链接一起作废：不然「到底哪封算数」是笔糊涂账，
        // 旧信躺在信箱里也多一分被误用的敞口。
        sqlx::query("DELETE FROM password_reset_tokens WHERE user_id = $1")
            .bind(user_id)
            .execute(&state.pool)
            .await?;
        sqlx::query(
            "INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)",
        )
        .bind(user_id)
        .bind(&token_hash)
        .bind(accounts::reset_token_expires_at())
        .execute(&state.pool)
        .await?;

        let link = format!(
            "{}/?reset_token={}",
            mailer.app_base_url.trim_end_matches('/'),
            token
        );
        let mail = OutgoingMail {
            to: email.clone(),
            subject: "太音古琴 · 重置口令".into(),
            body: format!(
                "你申请了重置太音古琴的口令。\n\n\
                 点开下面的链接设新口令（{ttl} 分钟内有效，仅本次申请有效）：\n\n\
                 {link}\n\n\
                 如果这不是你本人操作，忽略这封信即可——口令不会有任何变化。\n",
                ttl = accounts::RESET_TOKEN_TTL_MINUTES,
            ),
        };
        // 发信**不等响应**，但只对走网络的后端这样处理。
        //
        // ① SMTP 往返可能是几秒（远端排队 / 超时重试），让用户干等没必要；
        // ② 更要紧的是**耗时侧信道**——「注册过 → 花一次 SMTP 往返、没注册 → 立即返回」
        //    的时间差本身就是账号枚举预言机。响应体与状态码已经做成一致，
        //    耗时不能再留第二条线索。
        // ③ `Log` / `Capture` 是本地即时后端（写日志 / 写内存），同步做完即可：
        //    没有网络可等，行为也更可预期。
        if mailer.mailer.is_remote() {
            let backend = mailer.mailer.clone();
            let to_for_log = email.clone();
            tokio::spawn(async move {
                if let Err(e) = backend.send(mail).await {
                    tracing::error!(error = %e, to = %to_for_log, "找回口令邮件发送失败");
                }
            });
        } else if let Err(e) = mailer.mailer.send(mail).await {
            tracing::error!(error = %e, to = %email, "找回口令邮件发送失败");
        }
    }

    // 注册过 / 没注册过，响应一模一样。202：信是异步寄出的，「已受理」而不是「已送达」。
    Ok((StatusCode::ACCEPTED, Json(json!({"ok": true}))))
}

/// 自助找回口令第二步：凭邮件里的一次性令牌设新口令。
///
/// 令牌**一次有效**（用过即废）、有过期时间、只存 sha256 散列。
/// 无效 / 过期 / 已用都回同一句话——区分了就是个「令牌是否猜对」的预言机。
/// 改密与踢会话、废令牌在**同一事务**里（理由见 [`set_password_and_revoke_tx`]）。
async fn reset_password_with_token(
    State(state): State<AppState>,
    Json(req): Json<ResetPasswordWithTokenRequest>,
) -> AppResult<Json<serde_json::Value>> {
    // 先验口令再消费令牌：口令太短就报错且令牌保持有效——
    // 用户改个口令重来即可，不该逼他重新收一遍信。
    accounts::validate_password(&req.new_password)?;
    let password_hash = accounts::hash_password_async(req.new_password.clone()).await?;
    let token_hash = accounts::hash_reset_token(req.token.trim());
    // 无效令牌的统一话术（查不到 / 过期 / 已用都用它，不给预言机）。
    const INVALID: &str = "链接无效或已过期，请重新申请找回";

    let mut tx = state.pool.begin().await?;
    // FOR UPDATE 锁定令牌行：两个请求拿同一令牌并发进来时，
    // 后一个会等前一个提交后重判，看到 used_at 已置而拿不到行——单次有效才成立。
    let row: Option<(Uuid,)> = sqlx::query_as(
        "SELECT user_id FROM password_reset_tokens \
         WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() \
         FOR UPDATE",
    )
    .bind(&token_hash)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((user_id,)) = row else {
        return Err(AppError::Validation(INVALID.into()));
    };

    set_password_and_revoke_tx(&mut tx, user_id, &password_hash).await?;
    // 标记本令牌已用（单次有效），其余未用令牌一并作废（旧申请不再算数）。
    sqlx::query("UPDATE password_reset_tokens SET used_at = now() WHERE token_hash = $1")
        .bind(&token_hash)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "DELETE FROM password_reset_tokens \
         WHERE user_id = $1 AND token_hash <> $2 AND used_at IS NULL",
    )
    .bind(user_id)
    .bind(&token_hash)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    Ok(Json(json!({"ok": true})))
}

///
/// 校验「这个调用者能否改 / 删这首谱」。
///
/// 满足**任意一条**即可：账号匹配，或出示了匹配的本机凭证。
/// 两条都不满足时一律拒绝——包括「无主谱」（迁移前老数据）与匿名请求，
/// 宁可让管理员手工清理，也不留一个「谁都能删」的口子。
fn ensure_can_edit(caller: &Caller, score: &Score) -> AppResult<()> {
    let by_account = matches!(
        (score.owner_user_id, caller.user_id),
        (Some(owner), Some(me)) if owner == me
    );
    let by_token = matches!(
        (score.owner_token.as_deref(), caller.owner_token.as_deref()),
        (Some(stored), Some(provided)) if stored == provided
    );

    if by_account || by_token {
        Ok(())
    } else {
        Err(AppError::Forbidden(
            "这不是你发布到社区的曲谱，无法修改或删除".into(),
        ))
    }
}

/// 合法定弦标识，与前端 `apps/web/src/lib/tuning.ts` 的 `TuningId` 一一对应。
///
/// 六种里只有前三种能进 WASM 的简谱编排：编排核心 `taiyin_core::jianpu::Tuning`
/// 用「1=F 清乐七声」的简谱数字建模，清商 / 太簇 / 凄凉的空弦含 D♯、F♯ 这类
/// 变化音，在这套记谱里写不出来。后三种只负责存谱、调音、播放时的空弦音高，
/// 由前端的 MIDI 表表达，不参与候选生成——这不是漏实现，是记谱模型的边界。
///
/// 这份名单与前端 `TuningId` / `isTuningId` 的一致性由
/// `scripts/verify-tuning-contract.mjs` 在 CI 里复核，两处必须一起改。
const VALID_TUNINGS: [&str; 6] = [
    "zhengdiao",
    "ruibin",
    "manjiao",
    "qingshang",
    "taicu",
    "qiliang",
];
const DEFAULT_TUNING: &str = "zhengdiao";

fn validate_tuning(tuning: &str) -> AppResult<()> {
    if VALID_TUNINGS.contains(&tuning) {
        Ok(())
    } else {
        Err(AppError::Validation(format!(
            "未知定弦：{tuning}（可用：{}）",
            VALID_TUNINGS.join(" / ")
        )))
    }
}

/// 校验标题长度。
///
/// 用 `chars().count()` 而非 `len()`：`len()` 数的是 UTF-8 **字节**，
/// 一个汉字占 3 字节，会让「200 字」实际只允许 66 个汉字，与提示文案不符
/// （英文标题则刚好卡在 200 字符）。按字符数才是用户感知的长度。
fn validate_title(title: &str) -> AppResult<()> {
    if title.chars().count() > MAX_TITLE_LENGTH {
        Err(AppError::Validation(format!(
            "标题不能超过 {MAX_TITLE_LENGTH} 字"
        )))
    } else {
        Ok(())
    }
}

/// 校验署名长度。空串合法（等价于匿名），不做必填。
fn validate_author(author: &str) -> AppResult<()> {
    if author.chars().count() > MAX_AUTHOR_LENGTH {
        Err(AppError::Validation(format!(
            "署名不能超过 {MAX_AUTHOR_LENGTH} 字"
        )))
    } else {
        Ok(())
    }
}

/// 校验谱面题跋（别名 / 解题 / 后记）。
///
/// 只认三个键，值必须是字符串，各自有字数上限。**不认识的键直接拒绝**，
/// 不静默丢弃（ADR-0001：用户意图的载体，不认识就报错）。丢弃的代价很隐蔽：
/// 用户写完换了设备，回来发现那段话没了，而任何一处都不报错。
fn validate_meta(meta: &serde_json::Value) -> AppResult<()> {
    let Some(obj) = meta.as_object() else {
        return Err(AppError::Validation("题跋必须是一个对象".into()));
    };
    for (key, value) in obj {
        let max = match key.as_str() {
            "alias" => MAX_ALIAS_LENGTH,
            "annotation" | "postscript" => MAX_PROSE_LENGTH,
            other => {
                return Err(AppError::Validation(format!(
                    "不认识的题跋字段：{other}（只支持 alias / annotation / postscript）"
                )));
            }
        };
        let Some(text) = value.as_str() else {
            return Err(AppError::Validation(format!("题跋字段 {key} 必须是字符串")));
        };
        if text.chars().count() > max {
            return Err(AppError::Validation(format!(
                "题跋字段 {key} 不能超过 {max} 字"
            )));
        }
    }
    Ok(())
}

async fn health_check() -> &'static str {
    "🪕 taiyin ok"
}

// ──────────────────────────────────────────────
// 纯计算端点（薄客户端入口）
//
// 这 15 个 handler 只是把 `taiyin-core` 的同一份实现对非浏览器客户端暴露出来。
// 它们刻意不做业务校验、不落库：领域逻辑在核心里，这里只负责传输格式与资源边界。
// 网页走 WASM 调同一份代码，因此三个客户端的行为天然一致。
//
// 资源边界只存在于 HTTP 出口，不进 core / WASM：它是服务端防滥用的闸门，
// 不是领域规则——浏览器本地算得慢只影响浏览器自己。
// ──────────────────────────────────────────────

/// 单个计算请求体上限 256 KiB。外层 `MAX_BODY_BYTES`（5 MiB）管整条 HTTP 请求，
/// 这里再收一层：core 的输出会按输入长度放大（简谱实测约 30 倍）。
const MAX_COMPUTE_BODY_BYTES: usize = 256 * 1024;

/// 批量端点单批最多 2048 条。一首长曲也就几百个音；实测 20k 条解码
/// 会产生 3.6 MB 响应（47 倍放大），够不着这么大的真实需求。
const MAX_COMPUTE_BATCH_ITEMS: usize = 2048;

/// `input` 字段（连打串 / 简谱串）最多 8192 字符。3.2 MiB 简谱曾产出
/// 96.9 MB 响应、单核 8.4 秒——不是算法慢，是没有边界。
const MAX_COMPUTE_INPUT_CHARS: usize = 8192;

/// 把 core 的同步计算挪到 blocking 线程。
///
/// tokio worker 是协作式调度：一个 worker 上跑满 CPU 的 8 秒，期间同 worker 上的
/// `/health`、限流、别的请求全部排队。10 核本机 p95 1 ms 永远测不出来；
/// 单核 VPS 上一发大请求就是健康检查超时 → 重启风暴。
async fn compute<F>(f: F) -> Response
where
    F: FnOnce() -> Response + Send + 'static,
{
    match tokio::task::spawn_blocking(f).await {
        Ok(resp) => resp,
        Err(e) => {
            tracing::error!(error = %e, "domain compute task failed to join");
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "计算线程异常，请重试" })),
            )
                .into_response()
        }
    }
}

/// 带请求体的计算端点：预算检查与 core 调用都在 blocking 线程里，
/// 不占 tokio worker 的时间片。
async fn compute_with_body<F>(body: String, f: F) -> Response
where
    F: FnOnce(String) -> Response + Send + 'static,
{
    compute(move || match check_compute_budget(&body) {
        Ok(()) => f(body),
        Err(reason) => bad_request(reason),
    })
    .await
}

/// 超限直接 400 + 原因，不让 core 先算 8 秒再说「太大」。
/// 请求体不是 JSON / 字段缺失时不在这里拦：core 有更精确的错误报文，
/// 这里抢答只会把「坏 JSON」与「超过预算」混成一类。
fn check_compute_budget(body: &str) -> Result<(), String> {
    if body.len() > MAX_COMPUTE_BODY_BYTES {
        return Err(format!(
            "请求体 {} KiB，超过 {} KiB 上限；请分批提交",
            body.len() / 1024,
            MAX_COMPUTE_BODY_BYTES / 1024
        ));
    }
    let Ok(value) = serde_json::from_str::<serde_json::Value>(body) else {
        return Ok(());
    };
    if let Some(notes) = value.get("notes").and_then(serde_json::Value::as_array)
        && notes.len() > MAX_COMPUTE_BATCH_ITEMS
    {
        return Err(format!(
            "notes 有 {} 条，单批最多 {MAX_COMPUTE_BATCH_ITEMS} 条；请分批提交",
            notes.len()
        ));
    }
    if let Some(text) = value.get("text").and_then(serde_json::Value::as_str)
        && text.split_whitespace().count() > MAX_COMPUTE_BATCH_ITEMS
    {
        return Err(format!(
            "text 有 {} 个片段，单批最多 {MAX_COMPUTE_BATCH_ITEMS} 个；请分批提交",
            text.split_whitespace().count()
        ));
    }
    if let Some(input) = value.get("input").and_then(serde_json::Value::as_str)
        && input.chars().count() > MAX_COMPUTE_INPUT_CHARS
    {
        return Err(format!(
            "input 有 {} 个字符，最多 {MAX_COMPUTE_INPUT_CHARS} 个；请分批提交",
            input.chars().count()
        ));
    }
    Ok(())
}

fn bad_request(reason: impl Into<String>) -> Response {
    (
        StatusCode::BAD_REQUEST,
        Json(json!({ "error": reason.into() })),
    )
        .into_response()
}

/// 连打解析：`{"input":"djg4","tone":"按","force":false}` → 解析结果。
///
/// 请求体直接透传给核心，因为核心已经定义了这套 JSON 契约（`parse_rapid_input_json`）。
///
/// 唯一的例外是「请求体本身不是 JSON」：核心的签名返回 `String` 而不是
/// `Result`（WASM 出口没有状态码，只能把错误编进 body），所以它会把失败
/// 编码成 `{"error":…}` 交回来。HTTP 出口有状态码就必须用上——其余 10 个
/// 端点对坏请求体一律 400，这里若照抄 200，客户端 `if (res.ok)` 会把
/// 「我传错了」当成解析成功，然后在缺字段的地方炸掉（真服务实测发现）。
async fn rapid_parse(body: String) -> Response {
    compute_with_body(body, |body| {
        let out = taiyin_core::jianzi_rapid::parse_rapid_input_json(&body);
        match serde_json::from_str::<serde_json::Value>(&out) {
            Ok(v) if v.get("error").is_some() => (StatusCode::BAD_REQUEST, Json(v)).into_response(),
            _ => json_text(out),
        }
    })
    .await
}

/// 各音色的连打槽位顺序——客户端渲染输入提示用，不必抄一份槽位表。
async fn rapid_slots() -> Response {
    compute(|| json_text(taiyin_core::jianzi_rapid::slots_json().to_string())).await
}

/// 批量编码：`{"notes":[{...}]}` → `{"codes":["sg3",null,...]}`。
async fn encode_batch(body: String) -> Response {
    compute_with_body(
        body,
        |body| match taiyin_core::jianzi_code::encode_batch_json(&body) {
            Ok(out) => json_text(out),
            Err(e) => bad_request(e),
        },
    )
    .await
}

/// 批量解码：`{"text":"ad9g4 sg3"}` → 逐条结果（坏码只坏一条）。
async fn decode_batch(body: String) -> Response {
    compute_with_body(
        body,
        |body| match taiyin_core::jianzi_code::decode_batch_json(&body) {
            Ok(out) => json_text(out),
            Err(e) => bad_request(e),
        },
    )
    .await
}

/// 联袂成组归一化：清理删除/插入后不成立的关系。
async fn lianmei_normalize(body: String) -> Response {
    compute_with_body(body, |body| {
        match taiyin_core::lianmei::normalize_json(&body) {
            Ok(out) => json_text(out),
            Err(e) => bad_request(e),
        }
    })
    .await
}

/// 解析所有成立的联袂组。
async fn lianmei_groups(body: String) -> Response {
    compute_with_body(body, |body| {
        match taiyin_core::lianmei::groups_json(&body) {
            Ok(out) => json_text(out),
            Err(e) => bad_request(e),
        }
    })
    .await
}

/// 判定两个频率的关系（同度 / 八度 / 不合）。
async fn lianmei_relation(body: String) -> Response {
    compute_with_body(body, |body| {
        match taiyin_core::lianmei::relation_json(&body) {
            Ok(out) => json_text(out),
            Err(e) => bad_request(e),
        }
    })
    .await
}

/// 四种联袂指法的元数据，供客户端渲染按钮而不必抄一份。
async fn lianmei_options() -> Response {
    compute(|| json_text(taiyin_core::lianmei::options_json())).await
}

/// 成组：`{"notes":[...],"headIndex":0,"kind":"同声"}`。
async fn lianmei_link(body: String) -> Response {
    compute_with_body(body, |body| match taiyin_core::lianmei::link_json(&body) {
        Ok(out) => json_text(out),
        Err(e) => bad_request(e),
    })
    .await
}

/// 解组：`{"notes":[...],"index":0}`。
async fn lianmei_clear(body: String) -> Response {
    compute_with_body(body, |body| match taiyin_core::lianmei::clear_json(&body) {
        Ok(out) => json_text(out),
        Err(e) => bad_request(e),
    })
    .await
}

/// 简谱字符串解析：`{"input":"5 6 1 2"}` → 逐项音符/休止 + 时值单位。
async fn parse_jianpu_route(body: String) -> Response {
    compute_with_body(body, |body| {
        match taiyin_core::jianpu_parse::parse_json(&body) {
            Ok(out) => json_text(out),
            Err(e) => bad_request(e),
        }
    })
    .await
}

/// 减字 → 音高与简谱唱名：`{"stringNumber":4,"toneType":"按","hui":9}`。
async fn jianzi_pitch_route(body: String) -> Response {
    compute_with_body(body, |body| {
        match taiyin_core::pitch::frequency_json(&body) {
            Ok(out) => json_text(out),
            Err(e) => bad_request(e),
        }
    })
    .await
}

/// 减字释义：`{"state":{...}}` → 逐项读法 + 一句话总结。
async fn explain_jianzi_route(body: String) -> Response {
    compute_with_body(body, |body| {
        match taiyin_core::explain::explain_json(&body) {
            Ok(out) => json_text(out),
            Err(e) => bad_request(e),
        }
    })
    .await
}

/// 减字状态 → 字体可渲染文本：`{"state":{...}}` → `"大九勾四"`。
async fn jianzi_to_text_route(body: String) -> Response {
    compute_with_body(body, |body| {
        match taiyin_core::jianzi_text::to_text_json(&body) {
            Ok(out) => json_text(out),
            Err(e) => bad_request(e),
        }
    })
    .await
}

/// 减字文本 → 状态：`{"text":"大九勾四"}` → 状态或 `null`。
async fn parse_jianzi_text_route(body: String) -> Response {
    compute_with_body(
        body,
        |body| match taiyin_core::jianzi_text::from_text_json(&body) {
            Ok(out) => json_text(out),
            Err(e) => bad_request(e),
        },
    )
    .await
}

/// 把核心返回的 JSON 字符串原样作为 `application/json` 响应。
///
/// 不经过 `serde_json::from_str` 再序列化：核心已经产出合法 JSON，
/// 再解一遍只是白白多一次分配，还会在数字精度上引入无谓的往返。
fn json_text(body: String) -> Response {
    (
        StatusCode::OK,
        [(axum::http::header::CONTENT_TYPE, "application/json")],
        body,
    )
        .into_response()
}

/// 简谱数字只有 1–7（八度用 `octave` 表达）。
///
/// 非法数字以前会静默返回空候选，用户看到的是「无候选」，以为是琴谱或琴的问题；
/// 这里直接说清合法范围。`octave` 不做范围限制：琴上够不着的音返回空候选是合理的。
fn validate_notes(notes: &[JianpuNote]) -> Result<(), String> {
    notes
        .iter()
        .find(|n| !(1..=7).contains(&n.number))
        .map(|bad| format!("简谱数字必须是 1 到 7，收到 {}", bad.number))
        .map_or(Ok(()), Err)
}

/// AI 候选选择：生成各音候选后交 LLM 择优；未配置或失败时回退启发式 top1。
async fn select_candidates(
    State(state): State<AppState>,
    Json(req): Json<SelectRequest>,
) -> AppResult<Json<SelectResponse>> {
    let tuning = req.tuning.unwrap_or(taiyin_core::jianpu::Tuning::ZhengDiao);
    validate_notes(&req.notes).map_err(AppError::Validation)?;
    let candidates = taiyin_core::jianpu::translate_jianpu_sequence(&req.notes, tuning);

    let (method, selections) =
        match select_with_llm(&state.llm, &req.notes, tuning, &candidates).await {
            Ok(Some(sels)) => ("llm", sels),
            Ok(None) => ("heuristic", heuristic_selections(&candidates)),
            Err(e) => {
                tracing::warn!("llm selection failed, falling back to heuristic: {e}");
                ("heuristic", heuristic_selections(&candidates))
            }
        };

    Ok(Json(SelectResponse { method, selections }))
}

/// 模板匹配结果 → 识别响应。
fn template_response(m: &template_match::TemplateMatch) -> RecognizeResponse {
    RecognizeResponse {
        method: "template",
        glyph: Some(m.text.clone()),
        explanation: Some(format!(
            "模板匹配（字形 {}）：距离 {:.3}，与次优差 {:.3}，置信度 {:.0}%",
            m.name,
            m.distance,
            m.margin,
            m.confidence() * 100.0
        )),
        confidence: Some(m.confidence()),
    }
}

/// 减字谱单字图像识别。
///
/// 识别路径（`RECOGNIZE_MODE` 控制，默认 `auto`）：
/// 1. **模板匹配**（`template_match`）：对电子谱面（本项目字体渲染的干净减字图）
///    确定性命中，exact_match 100%，零成本、毫秒级；
/// 2. **LLM 视觉识别**：拍照/扫描件等模板覆盖不了的分布，或模板置信度不足时。
///
/// auto 模式下模板置信度（top-2 margin 比）≥ `RECOGNIZE_TEMPLATE_MIN_MARGIN`
/// （默认 0.3）直接采用模板结果；否则落 LLM。LLM 未配置时用模板结果兜底，
/// 不再直接 503。
async fn recognize_jianzi(
    State(state): State<AppState>,
    Json(req): Json<RecognizeRequest>,
) -> AppResult<Json<RecognizeResponse>> {
    // 仅放行常见图片类型，避免向 Anthropic 透传任意 media_type。
    let media_type = req.media_type.as_str();
    if !matches!(media_type, "image/jpeg" | "image/png" | "image/webp") {
        return Err(AppError::Validation(
            "不支持的图片类型，仅支持 jpeg/png/webp".into(),
        ));
    }
    if req.image_base64.is_empty() {
        return Err(AppError::Validation("缺少图片数据".into()));
    }

    let strategy = template_match::RecognizeStrategy::from_env();

    // 模板路径需要解码像素；解码失败（如超大图/损坏图）时安静降级到 LLM。
    let tpl = if strategy.mode != RecognizeMode::Llm {
        base64::Engine::decode(
            &base64::engine::general_purpose::STANDARD,
            req.image_base64.trim(),
        )
        .ok()
        .and_then(|bytes| template_match::match_image_bytes(&bytes).ok())
    } else {
        None
    };

    if let Some(m) = &tpl
        && template_match::prefer_template(&strategy, m.confidence())
    {
        return Ok(Json(template_response(m)));
    }

    match recognize_jianzi_with_llm(&state.llm, &req.image_base64, media_type).await {
        Ok(Some(resp)) => Ok(Json(resp)),
        Ok(None) => {
            // LLM 未配置：auto/template 模式下用模板兜底（即便置信度不高，
            // 也比直接 503 有用）；显式 llm 模式维持原 503 语义。
            if strategy.mode != RecognizeMode::Llm
                && let Some(m) = &tpl
            {
                return Ok(Json(template_response(m)));
            }
            Err(AppError::ServiceUnavailable(
                "LLM 未配置（缺少 ANTHROPIC_API_KEY）".into(),
            ))
        }
        Err(e) => {
            tracing::warn!("jianzi recognition failed: {e}");
            Err(AppError::ServiceUnavailable(format!("识别失败：{e}")))
        }
    }
}

/// 整页模板匹配结果 → 识别响应（`method = "template"`）。
fn sheet_template_response(cells: &[sheet_segment::SheetCellMatch]) -> RecognizeSheetResponse {
    RecognizeSheetResponse {
        method: "template",
        cells: cells
            .iter()
            .map(|c| RecognizeSheetCell {
                row: c.row,
                col: c.col,
                glyph: Some(c.m.text.clone()),
                explanation: Some(format!(
                    "模板匹配（字形 {}）：距离 {:.3}，与次优差 {:.3}，置信度 {:.0}%",
                    c.m.name,
                    c.m.distance,
                    c.m.margin,
                    c.m.confidence() * 100.0
                )),
                confidence: Some(c.m.confidence()),
            })
            .collect(),
    }
}

/// 整页减字谱图像识别（策略核心，测试直调；路由只做校验 + 取环境策略）。
///
/// 识别路径（`RECOGNIZE_MODE` 控制，默认 `auto`）：
/// 1. **模板切分 + 逐格匹配**（`sheet_segment`）：电子谱面确定性路径，
///    字高 ≥72px 时逐格 exact 100%、间隙 ≥0.2×字高切分全对，毫秒级零成本；
/// 2. **LLM 视觉识别**：拍照/扫描件等模板覆盖不了的分布，或整页置信度不足时。
///
/// auto 模式下全页平均置信度（top-2 margin 比）≥ `RECOGNIZE_TEMPLATE_MIN_MARGIN`
/// （默认 0.3）直接采用模板结果；否则落 LLM。LLM 未配置时用模板结果兜底
/// （含「一个字都没切出来」的空结果，前端据此提示换图），不再直接 503；
/// 显式 `llm` 模式维持 503 语义。
async fn recognize_sheet_auto(
    llm: &LlmConfig,
    req: &RecognizeRequest,
    strategy: template_match::RecognizeStrategy,
) -> AppResult<RecognizeSheetResponse> {
    // 模板路径需要解码像素；解码失败（损坏图/超大图）安静降级到 LLM。
    let tpl_cells = if strategy.mode != RecognizeMode::Llm {
        base64::Engine::decode(
            &base64::engine::general_purpose::STANDARD,
            req.image_base64.trim(),
        )
        .ok()
        .and_then(|bytes| {
            sheet_segment::recognize_sheet_image_bytes(&template_match::INDEX, &bytes).ok()
        })
    } else {
        None
    };

    if let Some(cells) = &tpl_cells
        && !cells.is_empty()
        && template_match::prefer_template(&strategy, sheet_segment::mean_margin_ratio(cells))
    {
        return Ok(sheet_template_response(cells));
    }

    match recognize_sheet_with_llm(llm, &req.image_base64, &req.media_type).await {
        Ok(Some(resp)) => Ok(resp),
        Ok(None) => {
            // LLM 未配置：auto/template 模式下用模板兜底（空结果也是有效
            // 答案——「没切出字」比 503 对用户更有用）；显式 llm 模式维持 503。
            if strategy.mode != RecognizeMode::Llm
                && let Some(cells) = &tpl_cells
            {
                return Ok(sheet_template_response(cells));
            }
            Err(AppError::ServiceUnavailable(
                "LLM 未配置（缺少 ANTHROPIC_API_KEY）".into(),
            ))
        }
        Err(e) => {
            tracing::warn!("jianzi sheet recognition failed: {e}");
            Err(AppError::ServiceUnavailable(format!("识别失败：{e}")))
        }
    }
}

/// 整页减字谱图像识别：电子谱面走模板切分（`method = "template"`），
/// 其余落 LLM 多模态识别（`method = "llm"`）；LLM 未配置且无模板结果时 503。
async fn recognize_sheet(
    State(state): State<AppState>,
    Json(req): Json<RecognizeRequest>,
) -> AppResult<Json<RecognizeSheetResponse>> {
    // 与单字识别一致的媒体类型/空数据校验
    let media_type = req.media_type.as_str();
    if !matches!(media_type, "image/jpeg" | "image/png" | "image/webp") {
        return Err(AppError::Validation(
            "不支持的图片类型，仅支持 jpeg/png/webp".into(),
        ));
    }
    if req.image_base64.is_empty() {
        return Err(AppError::Validation("缺少图片数据".into()));
    }
    let strategy = template_match::RecognizeStrategy::from_env();
    Ok(Json(
        recognize_sheet_auto(&state.llm, &req, strategy).await?,
    ))
}

async fn create_score(
    State(state): State<AppState>,
    Extension(quota): Extension<PublishQuota>,
    headers: HeaderMap,
    Json(req): Json<CreateScoreRequest>,
) -> AppResult<Json<Score>> {
    let title = req.title.unwrap_or_else(|| "未命名曲谱".to_string());
    validate_title(&title)?;
    let tuning = req.tuning.unwrap_or_else(|| DEFAULT_TUNING.to_string());
    validate_tuning(&tuning)?;
    // 去空白后校验：只有一个空格的署名等于匿名，不该占满长度配额。
    let author = req.author.unwrap_or_default().trim().to_string();
    validate_author(&author)?;
    // 题跋跟着谱走：省略落空对象（与建表默认值一致），给了就校验形状与长度。
    let meta = req.meta.unwrap_or_else(|| serde_json::json!({}));
    validate_meta(&meta)?;
    // 发布必须带着「我是谁」：登录态或本机凭证，二者有其一即可。
    //
    // 以前没带也放行，代价是出现**无主谱**——谁也改不了、删不了，只能管理员
    // 进数据库手工清。脚本灌库时每一行都是这种死数据，事后清理比事前拦下贵得多。
    // 现在改成「至少有一条腿」：浏览器端 `getOwnerToken()` 首次调用就会生成并
    // 持久化凭证，用户完全感觉不到；而一个裸 `curl` 会被挡在门外。
    //
    // 注意这不等于反垃圾的全部：脚本随手造一个 UUID 也能算「有主」。真正治本
    // 靠三样东西合力——发布限流（`write_limiter`）管速率，发布配额
    // （`reserve_publish_slot`）管存量，账号体系让代价落到具体的人身上。
    let caller = read_caller(&headers, &state.pool).await?;
    if caller.user_id.is_none() && caller.owner_token.is_none() {
        return Err(AppError::Unauthorized(
            "发布到社区需要发布者身份：页面会自动带上本机凭证，\
             脚本请加 x-owner-token 请求头（或带上登录态的 Authorization）"
                .into(),
        ));
    }

    // 配额检查与插入必须同处一个事务：中间隔开，两个并发请求就都能通过检查。
    let mut tx = state.pool.begin().await?;
    reserve_publish_slot(&mut tx, &caller, quota).await?;

    let score = sqlx::query_as::<_, Score>(
        "INSERT INTO scores (title, notes, tuning, author, meta, owner_token, owner_user_id) \
         VALUES ($1, $2, $3, $4, $5, $6, $7) \
         RETURNING id, title, notes, tuning, author, meta, owner_token, owner_user_id, \
                   created_at, updated_at, (hidden_at IS NOT NULL) AS hidden",
    )
    .bind(&title)
    .bind(&req.notes)
    .bind(&tuning)
    .bind(&author)
    .bind(&meta)
    .bind(&caller.owner_token)
    .bind(caller.user_id)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;

    Ok(Json(score))
}

/// 列表查询参数。都省略时按 `DEFAULT_PAGE_SIZE` 返回第一页。
#[derive(Debug, serde::Deserialize)]
struct ListScoresQuery {
    limit: Option<i64>,
    offset: Option<i64>,
    /// `recent`（默认）= 按更新时间倒序；`popular` = 按收藏数倒序（热度）。
    /// 只认这两个值，其它一律当 `recent`——不把任意字符串塞进 SQL（排序子句无法参数化）。
    sort: Option<String>,
    /// 关键词：同时匹配标题与署名（大小写不敏感的字面子串）。空 / 纯空白视为「不给」。
    /// 拼进 SQL 的是**占位符 `$1`**，实际值走 bind——绝不把用户输入当 SQL 片段拼；
    /// 也不包 `%` 交给 ILIKE（见 `list_scores` 里的 `position`）。
    q: Option<String>,
    /// 定弦过滤：只留等于该值的谱。非法值直接 400（而非静默忽略），
    /// 否则「我以为筛了其实没筛」比不提供筛选更让人困惑。
    tuning: Option<String>,
}

/// 社区曲谱列表（分页）。
///
/// 以前是全表返回：谱少时看不出问题，谱一多就是「打开加载框卡三秒、滚不动」，
/// 而且每次翻页都要重传整个库。现在按页取，并在响应头里给出总条数。
///
/// `limit` / `offset` 都做了夹紧，不接受任意值：负数 offset 是 SQL 错误，
/// 超大的 limit 是把库一次性拖出来的捷径。
async fn list_scores(
    State(state): State<AppState>,
    Query(q): Query<ListScoresQuery>,
) -> AppResult<impl IntoResponse> {
    let limit = q.limit.unwrap_or(DEFAULT_PAGE_SIZE).clamp(1, MAX_PAGE_SIZE);
    let offset = q.offset.unwrap_or(0).max(0);

    // 排序方向由 Rust 选中常量后再拼进 SQL：sort 只可能取两个写死的字面量之一，
    // 用户传的任何其它字符串都会被 `match` 落到 `recent` 分支，绝不会进语句。
    let order_by = match q.sort.as_deref() {
        Some("popular") => "ORDER BY favorites_count DESC, updated_at DESC",
        _ => "ORDER BY updated_at DESC",
    };

    // 关键词：同时匹配标题与署名（大小写不敏感）。空 / 纯空白视为「不给」。
    // 值走 bind，绝不把用户输入当 SQL 片段拼；也**不包 `%` 交给 ILIKE**：
    // 那样用户搜 `%` 会被当成「任意字符串」返回全库，`_` 会匹配任意单字符，
    // 列表内容和 x-total-count 会一起错，而且一句错话都不报。
    // 改成 position() 做字面子串匹配，`%` / `_` / `\` 都只是普通字符。
    let q_param: Option<String> =
        q.q.as_ref()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(str::to_string);
    // 定弦过滤：只留等于该值的谱。非法值直接 400（而非静默忽略），
    // 否则「我以为筛了其实没筛」比不提供筛选更让人困惑。
    let tuning_param: Option<String> = match q.tuning.as_deref() {
        None => None,
        Some(t) => {
            validate_tuning(t)?;
            Some(t.to_string())
        }
    };

    let scores = sqlx::query_as::<_, ScoreListItem>(&format!(
        "SELECT id, title, tuning, author, owner_user_id, favorites_count, created_at, updated_at \
         FROM scores \
         WHERE hidden_at IS NULL \
           AND ($1::text IS NULL OR position(lower($1) in lower(title)) > 0 \
                OR position(lower($1) in lower(author)) > 0) \
           AND ($2::text IS NULL OR tuning = $2) \
         {order_by} LIMIT $3 OFFSET $4"
    ))
    .bind(q_param.clone())
    .bind(tuning_param.clone())
    .bind(limit)
    .bind(offset)
    .fetch_all(&state.pool)
    .await?;

    // 单独查一次总数，而不是在同一条 SQL 里用 `count(*) OVER ()`：
    // 后者在 offset 超出总数时**一行都不返回**，总数也跟着丢了——
    // 而「这里已经没有更多了」恰恰是前端最需要判断的事。
    // 这里用**同样的过滤条件**，否则「已显示 N / 总数」会与列表内容对不上。
    let total: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM scores \
         WHERE hidden_at IS NULL \
           AND ($1::text IS NULL OR position(lower($1) in lower(title)) > 0 \
                OR position(lower($1) in lower(author)) > 0) \
           AND ($2::text IS NULL OR tuning = $2)",
    )
    .bind(q_param.clone())
    .bind(tuning_param.clone())
    .fetch_one(&state.pool)
    .await?;

    let mut headers = HeaderMap::new();
    if let Ok(value) = HeaderValue::from_str(&total.to_string()) {
        headers.insert(TOTAL_COUNT_HEADER, value);
    }

    Ok((headers, Json(scores)))
}

/// 读单首谱。
///
/// 已下架的谱对**外人一律 404**（否则下架只是从列表里消失，分享链接照样能打开，
/// 等于没下架）；但对**谱主和管理员**仍然可见——谱主要知道自己的谱被下架了、
/// 才有机会改好再申请恢复，管理员要能读内容才能判断该不该恢复。
async fn get_score(
    State(state): State<AppState>,
    Extension(admin): Extension<AdminAuth>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
) -> AppResult<Json<Score>> {
    let score = fetch_score(&state.pool, id).await?;
    if score.hidden {
        let caller = read_caller(&headers, &state.pool).await?;
        let may_see = ensure_can_edit(&caller, &score).is_ok() || is_admin(&headers, &admin);
        if !may_see {
            // 用 404 而不是 403：403 等于告诉对方「这首确实存在，只是被下架了」，
            // 与「不存在」区分开没有好处，只会让人反复试探。
            return Err(AppError::NotFound);
        }
    }
    Ok(Json(score))
}

async fn update_score(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    Json(req): Json<UpdateScoreRequest>,
) -> AppResult<Json<Score>> {
    let existing = fetch_score(&state.pool, id).await?;
    // 先校验所有权再动任何字段：否则别人能改掉你的谱面内容（比删更隐蔽）
    let caller = read_caller(&headers, &state.pool).await?;
    ensure_can_edit(&caller, &existing)?;

    let title = req.title.unwrap_or(existing.title);
    validate_title(&title)?;
    let notes = req.notes.unwrap_or(existing.notes);
    let tuning = req.tuning.unwrap_or(existing.tuning);
    validate_tuning(&tuning)?;
    let author = req
        .author
        .map(|a| a.trim().to_string())
        .unwrap_or(existing.author);
    validate_author(&author)?;
    // 整体替换而不是逐字段合并：用户把「解题」删空就是真的不想要了，
    // 合并会把旧的又恢复回来。
    let meta = req.meta.unwrap_or(existing.meta);
    validate_meta(&meta)?;

    let score = sqlx::query_as::<_, Score>(
        "UPDATE scores SET title = $1, notes = $2, tuning = $3, author = $4, meta = $5, \
         updated_at = now() \
         WHERE id = $6 \
         RETURNING id, title, notes, tuning, author, meta, owner_token, owner_user_id, \
                   created_at, updated_at, (hidden_at IS NOT NULL) AS hidden",
    )
    .bind(&title)
    .bind(&notes)
    .bind(&tuning)
    .bind(&author)
    .bind(&meta)
    .bind(id)
    .fetch_one(&state.pool)
    .await?;

    Ok(Json(score))
}

async fn delete_score(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
) -> AppResult<Json<serde_json::Value>> {
    // 先取一次做所有权校验：无主谱 / 凭证不符一律 403，
    // 不能让「知道 id」等价于「有权删除」——分享链接里正好带着 id。
    let existing = fetch_score(&state.pool, id).await?;
    let caller = read_caller(&headers, &state.pool).await?;
    ensure_can_edit(&caller, &existing)?;

    let result = sqlx::query("DELETE FROM scores WHERE id = $1")
        .bind(id)
        .execute(&state.pool)
        .await?;

    if result.rows_affected() == 0 {
        return Err(AppError::NotFound);
    }

    Ok(Json(json!({"deleted": true})))
}

/// 注册。返回账号信息 + 会话 token（注册即登录，省一步）。
///
/// 邮箱只做形状校验、不验证真实性：没有邮件通道，假装验证了更糟。
/// 这条要在界面上写清楚，别让人以为注册过就能找回口令。
async fn register(
    State(state): State<AppState>,
    Json(req): Json<RegisterRequest>,
) -> AppResult<Json<accounts::AuthResponse>> {
    let email = accounts::normalize_email(&req.email)?;
    accounts::validate_password(&req.password)?;
    let display_name = accounts::normalize_display_name(req.display_name.as_deref())?;
    let password_hash = accounts::hash_password_async(req.password.clone()).await?;

    let inserted = sqlx::query_as::<_, User>(
        "INSERT INTO users (email, password_hash, display_name) \
         VALUES ($1, $2, $3) \
         RETURNING id, email, password_hash, display_name, created_at",
    )
    .bind(&email)
    .bind(&password_hash)
    .bind(&display_name)
    .fetch_one(&state.pool)
    .await;

    // 并发下唯一索引才是权威：先到先得，后到的收到「已注册」而不是 500。
    let user = match inserted {
        Ok(user) => user,
        Err(sqlx::Error::Database(e)) if e.code().as_deref() == Some("23505") => {
            return Err(AppError::Conflict("这个邮箱已经注册过了".into()));
        }
        Err(e) => return Err(e.into()),
    };

    let token = accounts::create_session(&state.pool, user.id).await?;
    Ok(Json(accounts::AuthResponse {
        user: accounts::public_user(&user),
        token,
    }))
}

/// 登录。
async fn login(
    State(state): State<AppState>,
    Json(req): Json<LoginRequest>,
) -> AppResult<Json<accounts::AuthResponse>> {
    let email = accounts::normalize_email(&req.email)?;

    let user = sqlx::query_as::<_, User>(
        "SELECT id, email, password_hash, display_name, created_at \
         FROM users WHERE email = $1",
    )
    .bind(&email)
    .fetch_optional(&state.pool)
    .await?;

    // 「邮箱不存在」与「口令不对」返回同一句话：区分了等于帮人枚举账号。
    let Some(user) = user else {
        return Err(AppError::Unauthorized("邮箱或口令不对".into()));
    };
    // 克隆散列串：`user` 后面还要整体借给 `public_user()`，不能把它部分移走。
    if !accounts::verify_password_async(req.password, user.password_hash.clone()).await {
        return Err(AppError::Unauthorized("邮箱或口令不对".into()));
    }

    let token = accounts::create_session(&state.pool, user.id).await?;
    Ok(Json(accounts::AuthResponse {
        user: accounts::public_user(&user),
        token,
    }))
}

/// 登出：删掉会话行。会话存库而非自证，正是为了能这样立刻吊销。
async fn logout(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> AppResult<Json<serde_json::Value>> {
    if let Some(token) = accounts::bearer_token(&headers) {
        accounts::revoke_session(&state.pool, token).await?;
    }
    Ok(Json(json!({"ok": true})))
}

/// 当前登录者。会话缺失 / 过期都返回 401，前端据此清掉本地登录态。
async fn me(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<PublicUser>> {
    let user = accounts::current_user(&headers, &state.pool)
        .await?
        .ok_or_else(|| AppError::Unauthorized("未登录或登录已过期".into()))?;
    Ok(Json(accounts::public_user(&user)))
}

/// 认领旧谱：把「本机凭证」发布的谱挂到账号下。
///
/// **必须出示原凭证**，只登录不行——否则任何人注册一下就能把别人的谱认领走。
/// 成功之后这首谱就同时拥有账号归属，换设备、清缓存都不会再失去它。
async fn claim_score(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
) -> AppResult<Json<Score>> {
    let caller = read_caller(&headers, &state.pool).await?;
    let Some(_user_id) = caller.user_id else {
        return Err(AppError::Unauthorized("请先登录再认领曲谱".into()));
    };
    let score = fetch_score(&state.pool, id).await?;

    // 认领走的是「原凭证」这条腿：故意不用 ensure_can_edit，
    // 因为账号那条腿此刻必然不匹配（这首谱还没归我）。
    let by_token = matches!(
        (score.owner_token.as_deref(), caller.owner_token.as_deref()),
        (Some(stored), Some(provided)) if stored == provided
    );
    if !by_token {
        return Err(AppError::Forbidden(
            "只有当初发布这首谱的那台设备能认领它".into(),
        ));
    }

    // 不动 updated_at：认领不是内容变更，不该把旧谱顶到列表最前面。
    //
    // WHERE 里的归属约束不能省：owner_token 在认领后**故意保留**（换设备还能靠
    // 账号认谱，旧凭证也要能继续认自己别的谱）。只比对凭证的话，同一台设备
    // 换个账号登录再调一次 claim，就能把已经归到前一个账号名下的谱抢过来——
    // 前一个账号不会收到任何通知，只是悄悄失去改删权。
    // 允许 `owner_user_id = $1` 是为了让本人重复点击保持幂等。
    // 条件写在 UPDATE 里而不是先查后改，靠行锁保证并发时只有一个账号能得手。
    let updated = sqlx::query_as::<_, Score>(
        "UPDATE scores SET owner_user_id = $1 \
         WHERE id = $2 AND (owner_user_id IS NULL OR owner_user_id = $1) \
         RETURNING id, title, notes, tuning, author, meta, owner_token, owner_user_id, \
                   created_at, updated_at, (hidden_at IS NOT NULL) AS hidden",
    )
    .bind(caller.user_id)
    .bind(id)
    .fetch_optional(&state.pool)
    .await?;

    updated
        .map(Json)
        .ok_or_else(|| AppError::Conflict("这首曲谱已归属其他账号，不能重复认领".into()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::template_match::{INDEX, RecognizeStrategy};
    use axum::body::Body;
    use axum::extract::Request;
    use tower::ServiceExt;

    /// 域端点（纯计算）的路由：不挂状态、不挂限流，正好验证「薄客户端」这一层。
    fn domain_app() -> Router {
        Router::new()
            .route("/api/v1/jianzi/rapid-parse", post(rapid_parse))
            .route("/api/v1/jianzi/rapid-slots", get(rapid_slots))
            .route("/api/v1/jianzi/encode-batch", post(encode_batch))
            .route("/api/v1/jianzi/decode-batch", post(decode_batch))
            .route("/api/v1/jianpu/parse", post(parse_jianpu_route))
            .route("/api/v1/pitch/jianzi", post(jianzi_pitch_route))
            .route("/api/v1/explain/jianzi", post(explain_jianzi_route))
            .route("/api/v1/jianzi/text", post(jianzi_to_text_route))
            .route("/api/v1/jianzi/parse", post(parse_jianzi_text_route))
            .route("/api/v1/lianmei/normalize", post(lianmei_normalize))
            .route("/api/v1/lianmei/groups", post(lianmei_groups))
            .route("/api/v1/lianmei/relation", post(lianmei_relation))
            .route("/api/v1/lianmei/link", post(lianmei_link))
            .route("/api/v1/lianmei/clear", post(lianmei_clear))
            .route("/api/v1/lianmei/options", get(lianmei_options))
    }

    async fn get_uri(uri: &str) -> (StatusCode, String) {
        let resp = domain_app()
            .oneshot(Request::builder().uri(uri).body(Body::empty()).unwrap())
            .await
            .unwrap();
        let status = resp.status();
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
            .await
            .unwrap();
        (status, String::from_utf8(bytes.to_vec()).unwrap())
    }

    async fn post_json(uri: &str, body: &str) -> (StatusCode, String) {
        let resp = domain_app()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(uri)
                    .header("content-type", "application/json")
                    .body(Body::from(body.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = resp.status();
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
            .await
            .unwrap();
        (status, String::from_utf8(bytes.to_vec()).unwrap())
    }

    /// 429 / 413 的错误体必须让 App 能解析：`application/json` + `error` 字段，
    /// 且等待时间不能是 0 秒（`retry-after: 0` 会诱发重试风暴）。
    #[tokio::test]
    async fn error_response_is_json_with_useful_retry_after() {
        let resp = Response::builder()
            .status(StatusCode::TOO_MANY_REQUESTS)
            .header(RETRY_AFTER, "0")
            .header("x-ratelimit-limit", "60")
            .body(Body::from("Too Many Requests! Wait for 0s"))
            .unwrap();
        let resp = normalize_error_response(resp).await;
        assert_eq!(resp.status(), StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(
            resp.headers().get(CONTENT_TYPE).unwrap(),
            "application/json"
        );
        assert_eq!(resp.headers().get(RETRY_AFTER).unwrap(), "1");
        assert_eq!(resp.headers().get("x-ratelimit-limit").unwrap(), "60");
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
            .await
            .unwrap();
        let v: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(v["error"], json!("请求太频繁，请稍后再试"));
        assert_eq!(v["retryAfterSeconds"], json!(1));

        let resp = Response::builder()
            .status(StatusCode::PAYLOAD_TOO_LARGE)
            .body(Body::from("Failed to deserialize the JSON body"))
            .unwrap();
        let resp = normalize_error_response(resp).await;
        assert_eq!(resp.status(), StatusCode::PAYLOAD_TOO_LARGE);
        assert_eq!(
            resp.headers().get(CONTENT_TYPE).unwrap(),
            "application/json"
        );
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
            .await
            .unwrap();
        let v: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert!(v["error"].as_str().unwrap().contains("请求体过大"));
        assert_eq!(v["maxBodyBytes"], json!(MAX_BODY_BYTES));
    }

    /// 成功响应不能被归一化层碰到——否则所有 `text/plain` 会被改成 JSON。
    #[tokio::test]
    async fn error_response_normalization_leaves_success_alone() {
        let resp = Response::builder()
            .status(StatusCode::OK)
            .header(CONTENT_TYPE, "text/plain")
            .body(Body::from("🪕 taiyin ok"))
            .unwrap();
        let resp = normalize_error_response(resp).await;
        assert_eq!(resp.headers().get(CONTENT_TYPE).unwrap(), "text/plain");
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
            .await
            .unwrap();
        assert_eq!(bytes.as_ref(), "🪕 taiyin ok".as_bytes());
    }

    /// 归一化层真的挂在 DefaultBodyLimit 外面：413 能被拦到并改写。
    #[tokio::test]
    async fn error_normalization_layer_catches_body_limit() {
        let app = Router::new()
            .route("/echo", post(|body: String| async move { body }))
            .layer(DefaultBodyLimit::max(64))
            .layer(map_response(normalize_error_response));
        let resp = app
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/echo")
                    .body(Body::from("x".repeat(100)))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::PAYLOAD_TOO_LARGE);
        assert_eq!(
            resp.headers().get(CONTENT_TYPE).unwrap(),
            "application/json"
        );
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
            .await
            .unwrap();
        let v: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert!(v["error"].as_str().unwrap().contains("请求体过大"));
    }

    /// 计算不能占住 tokio worker：单核机器上这曾让 `/health` 卡 8 秒。
    #[tokio::test(flavor = "multi_thread", worker_threads = 1)]
    async fn domain_compute_runs_off_the_runtime_worker() {
        let worker = tokio::task::spawn(async { std::thread::current().id() })
            .await
            .unwrap();
        // 必须 spawn 到 worker 上 poll：直接 await 时 future 跑在测试线程，
        // 即使把 spawn_blocking 去掉，线程 id 也不等 worker，测试会假绿。
        let resp = tokio::spawn(compute(move || {
            json_text(json!({ "onWorker": std::thread::current().id() == worker }).to_string())
        }))
        .await
        .unwrap();
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
            .await
            .unwrap();
        assert_eq!(
            String::from_utf8(bytes.to_vec()).unwrap(),
            r#"{"onWorker":false}"#
        );
    }

    /// 预算闸门：超限要在 core 开算之前 400，并把「怎么办」写进错误报文。
    #[tokio::test]
    async fn domain_compute_budget_rejects_oversized_requests() {
        // 用 core 认的合法 note：否则 400 来自字段校验，测的就不是预算闸门了。
        let note = r#"{"toneType":"散","rightAction":"勾","stringNumber":"三","leftFinger":null,"hui":null,"fen":null,"slide":null}"#;
        let notes = |n: usize| {
            format!(
                r#"{{"notes":[{}]}}"#,
                (0..n).map(|_| note).collect::<Vec<_>>().join(",")
            )
        };
        let bodies = [
            (
                "/api/v1/jianzi/encode-batch",
                notes(MAX_COMPUTE_BATCH_ITEMS + 1),
                "单批最多",
            ),
            (
                "/api/v1/jianzi/decode-batch",
                format!(
                    r#"{{"text":"{}"}}"#,
                    "sg3 ".repeat(MAX_COMPUTE_BATCH_ITEMS + 1)
                ),
                "单批最多",
            ),
            (
                "/api/v1/jianpu/parse",
                format!(
                    r#"{{"input":"{}"}}"#,
                    "5 ".repeat(MAX_COMPUTE_INPUT_CHARS + 1)
                ),
                "最多",
            ),
            (
                "/api/v1/jianzi/decode-batch",
                format!(
                    r#"{{"text":"sg3","padding":"{}"}}"#,
                    "x".repeat(MAX_COMPUTE_BODY_BYTES + 1)
                ),
                "上限",
            ),
        ];
        for (uri, body, keyword) in bodies {
            let (status, text) = post_json(uri, &body).await;
            assert_eq!(status, StatusCode::BAD_REQUEST, "{uri}: {text}");
            assert!(
                text.contains(keyword),
                "{uri} 的错误报文缺 {keyword:?}: {text}"
            );
        }
    }

    /// 闸门不能误伤真实请求：刚好到上限的批量、常见短串都该照常 200。
    #[tokio::test]
    async fn domain_compute_budget_allows_real_requests() {
        let note = r#"{"toneType":"散","rightAction":"勾","stringNumber":"三","leftFinger":null,"hui":null,"fen":null,"slide":null}"#;
        let notes = (0..MAX_COMPUTE_BATCH_ITEMS)
            .map(|_| note)
            .collect::<Vec<_>>()
            .join(",");
        let (status, _) = post_json(
            "/api/v1/jianzi/encode-batch",
            &format!(r#"{{"notes":[{notes}]}}"#),
        )
        .await;
        assert_eq!(status, StatusCode::OK);

        let (status, text) = post_json(
            "/api/v1/jianzi/decode-batch",
            &format!(r#"{{"text":"{}"}}"#, "sg3 ".repeat(MAX_COMPUTE_BATCH_ITEMS)),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "2048 条解码边界: {text}");

        // 坏 JSON 仍由 core 报，预算层不抢答——否则两种错误会被混成一类。
        let (status, text) = post_json("/api/v1/jianpu/parse", "{").await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert!(text.contains("请求体解析失败"), "{text}");
    }

    /// HTTP 出口必须与 WASM 出口同源——这是「App / 小程序共用一套逻辑」的前提。
    #[tokio::test]
    async fn rapid_parse_endpoint_matches_core_behaviour() {
        let (status, body) = post_json(
            "/api/v1/jianzi/rapid-parse",
            r#"{"input":"djg4","tone":"按"}"#,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let v: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(v["complete"], json!(true));
        assert_eq!(v["state"]["leftFinger"], json!("大"));
        assert_eq!(v["state"]["hui"], json!("九"));
        assert_eq!(v["state"]["rightAction"], json!("勹"));
        assert_eq!(v["state"]["stringNumber"], json!("四"));
        // 与 WASM 出口同一契约：rhythmMode 恒为 null
        assert_eq!(v["state"]["rhythmMode"], serde_json::Value::Null);
    }

    #[tokio::test]
    async fn rapid_parse_endpoint_reports_partial_input() {
        let (status, body) = post_json(
            "/api/v1/jianzi/rapid-parse",
            r#"{"input":"dj","tone":"按"}"#,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let v: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(v["complete"], json!(false));
        assert_eq!(v["nextSlot"], json!("rightAction"));
    }

    #[tokio::test]
    async fn rapid_slots_endpoint_returns_all_three_tones() {
        let resp = domain_app()
            .oneshot(
                Request::builder()
                    .uri("/api/v1/jianzi/rapid-slots")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
            .await
            .unwrap();
        let v: serde_json::Value =
            serde_json::from_slice(&bytes).expect("rapid-slots 应返回合法 JSON");
        assert_eq!(
            v["散"],
            json!(["rightAction", "stringNumber", "structureMark"])
        );
        assert!(v["按"].as_array().unwrap().contains(&json!("slide")));
        assert!(!v["散"].as_array().unwrap().contains(&json!("slide")));
    }

    #[tokio::test]
    async fn encode_endpoint_returns_codes() {
        let (status, body) = post_json(
            "/api/v1/jianzi/encode-batch",
            r#"{"notes":[{"toneType":"散","rightAction":"勾","stringNumber":"三",
                          "leftFinger":null,"hui":null,"fen":null,"slide":null}]}"#,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "body={body}");
        let v: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(v["codes"][0], json!("sg3"));
    }

    #[tokio::test]
    async fn decode_endpoint_round_trips() {
        let (status, body) = post_json("/api/v1/jianzi/decode-batch", r#"{"text":"sg3"}"#).await;
        assert_eq!(status, StatusCode::OK, "body={body}");
        let v: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(v["ok"], json!(1));
        assert_eq!(v["entries"][0]["code"], json!("sg3"));
    }

    /// 坏请求体必须 400 且带原因——这些端点是给 App / 小程序用的公开面，
    /// 静默返回 `{}` 会让客户端把「我传错了」误当成「这里没有数据」。
    ///
    /// 15 个端点**全部**在列：`rapid-parse` 曾经是唯一的例外（核心返回
    /// `String`，handler 无脑 200，错误被包在 body 里），真服务实测时
    /// `if (res.ok)` 会把它当成成功。凡是「坏输入」就只能是 400，不按实现
    /// 签名分派，否则下一个照着抄的人还会漏。
    #[tokio::test]
    async fn domain_endpoints_reject_malformed_body_with_reason() {
        for uri in [
            "/api/v1/jianzi/rapid-parse",
            "/api/v1/jianzi/encode-batch",
            "/api/v1/jianzi/decode-batch",
            "/api/v1/jianpu/parse",
            "/api/v1/pitch/jianzi",
            "/api/v1/explain/jianzi",
            "/api/v1/jianzi/text",
            "/api/v1/jianzi/parse",
            "/api/v1/lianmei/normalize",
            "/api/v1/lianmei/groups",
            "/api/v1/lianmei/relation",
            "/api/v1/lianmei/link",
            "/api/v1/lianmei/clear",
        ] {
            let (status, body) = post_json(uri, "not json").await;
            assert_eq!(status, StatusCode::BAD_REQUEST, "{uri} 应拒绝坏 JSON");
            let v: serde_json::Value = serde_json::from_str(&body).expect("错误体仍是 JSON");
            assert!(
                v["error"].as_str().is_some_and(|s| !s.is_empty()),
                "{uri} 的错误体应带原因：{body}"
            );
        }
    }

    /// 简谱解析端点：HTTP 出口与网页 WASM 出口必须给同一份 items + units。
    #[tokio::test]
    async fn jianpu_parse_endpoint_returns_items_and_units() {
        let (status, body) = post_json("/api/v1/jianpu/parse", r#"{"input":"5_ 6. 0"}"#).await;
        assert_eq!(status, StatusCode::OK, "body={body}");
        let v: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(v["items"].as_array().unwrap().len(), 3);
        // 八分 = 4、附点四分 = 12、休止四分 = 8（1/8 拍为单位）
        assert_eq!(v["units"], json!([4, 12, 8]));
        assert_eq!(v["items"][0]["duration"], json!("八分"));
        assert_eq!(v["items"][1]["dotted"], json!(true));
        assert_eq!(v["items"][2]["kind"], json!("rest"));
    }

    /// 音高端点：推不出时必须是两个 null，而不是猜一个数字。
    #[tokio::test]
    async fn pitch_endpoint_reports_null_when_unresolvable() {
        let (status, body) = post_json(
            "/api/v1/pitch/jianzi",
            r#"{"stringNumber":4,"toneType":"按","hui":9}"#,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "body={body}");
        let v: serde_json::Value = serde_json::from_str(&body).unwrap();
        let freq = v["frequency"].as_f64().expect("应给出频率");
        assert!((freq - 293.99657698631194).abs() < 0.01, "freq={freq}");
        assert_eq!(v["jianpu"]["number"], json!(6));

        let (status, body) = post_json(
            "/api/v1/pitch/jianzi",
            r#"{"stringNumber":4,"toneType":"按","hui":99}"#,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "越界徽位不该 500：{body}");
        let v: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(v["frequency"], serde_json::Value::Null);
        assert_eq!(v["jianpu"], serde_json::Value::Null);
    }

    /// 未知音色 / 定弦是输入错误，要说清可用值。
    #[tokio::test]
    async fn pitch_endpoint_names_unknown_tone_and_tuning() {
        let (status, body) = post_json(
            "/api/v1/pitch/jianzi",
            r#"{"stringNumber":1,"toneType":"不存在的音色"}"#,
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert!(body.contains("散 / 按 / 泛"), "应列出可用音色：{body}");

        let (status, body) = post_json(
            "/api/v1/pitch/jianzi",
            r#"{"stringNumber":1,"toneType":"散","tuning":"不存在"}"#,
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert!(body.contains("未知定弦"), "应说明是哪一项错：{body}");
    }

    /// 减字文本互转端点：出去能渲染、回来能还原。
    #[tokio::test]
    async fn jianzi_text_endpoints_round_trip() {
        let state = json!({
            "toneType": "按", "leftFinger": "大", "hui": "九",
            "rightAction": "勹", "stringNumber": "四"
        });
        let (status, body) = post_json(
            "/api/v1/jianzi/text",
            &json!({ "state": state }).to_string(),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "body={body}");
        let text: String = serde_json::from_str(&body).unwrap();
        assert_eq!(text, "大九勾四");

        let (status, body) =
            post_json("/api/v1/jianzi/parse", &json!({ "text": text }).to_string()).await;
        assert_eq!(status, StatusCode::OK, "body={body}");
        let v: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(v["leftFinger"], json!("大"));
        // 解析回来的右手指法是**可读名**（勾），不是键盘字形（勹）——
        // 键盘渲染才做字形映射，状态本身存的是名。
        assert_eq!(v["rightAction"], json!("勾"));
    }

    /// 释义端点：给人读的一句话必须在，且不需要客户端再拼一遍术语。
    #[tokio::test]
    async fn explain_endpoint_returns_human_readable_summary() {
        let state = json!({
            "toneType": "按", "leftFinger": "大", "hui": "九",
            "rightAction": "勹", "stringNumber": "四"
        });
        let (status, body) = post_json(
            "/api/v1/explain/jianzi",
            &json!({ "state": state }).to_string(),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "body={body}");
        let v: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(v["complete"], json!(true));
        let summary = v["summary"].as_str().expect("应有 summary");
        assert!(summary.contains("大指"), "summary 应是完整读法：{summary}");
        assert!(v["parts"].as_array().is_some_and(|a| !a.is_empty()));
        assert_eq!(v["missing"], json!([]));
    }

    /// 联袂四个端点：成组 → 查组 → 解组，HTTP 层走一遍与 WASM 同一条路径。
    #[tokio::test]
    async fn lianmei_endpoints_link_group_and_clear() {
        let notes = json!([{ "id": "a" }, { "id": "b" }]);

        let (status, body) = post_json(
            "/api/v1/lianmei/link",
            &json!({ "notes": notes, "headIndex": 0, "kind": "同声" }).to_string(),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "body={body}");
        let linked: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(linked["changed"], json!(true));

        let linked_notes = linked["notes"].clone();
        let (status, body) = post_json(
            "/api/v1/lianmei/groups",
            &json!({ "notes": linked_notes }).to_string(),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "body={body}");
        let v: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(v["groups"].as_array().unwrap().len(), 1);
        assert_eq!(v["groups"][0]["kind"], json!("同声"));

        let (status, body) = post_json(
            "/api/v1/lianmei/clear",
            &json!({ "notes": linked_notes, "index": 0 }).to_string(),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "body={body}");
        let v: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(v["changed"], json!(true));
        assert_eq!(v["notes"][0]["lianmei"], serde_json::Value::Null);
    }

    /// 归一化端点：删除后悬空的关系要被清掉，否则列表里会留下点开就断的组。
    #[tokio::test]
    async fn lianmei_normalize_endpoint_drops_dangling_links() {
        let notes = json!([
            { "id": "a", "lianmei": { "kind": "同声", "headId": "gone" } },
            { "id": "b" }
        ]);
        let (status, body) = post_json(
            "/api/v1/lianmei/normalize",
            &json!({ "notes": notes }).to_string(),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "body={body}");
        let v: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(v["changed"], json!(true));
        assert_eq!(v["notes"][0]["lianmei"], serde_json::Value::Null);
    }

    /// 频率关系端点与选项端点：纯查表，不必让客户端抄一份指法元数据。
    #[tokio::test]
    async fn lianmei_relation_and_options_endpoints() {
        let (status, body) =
            post_json("/api/v1/lianmei/relation", r#"{"freqA":440,"freqB":880}"#).await;
        assert_eq!(status, StatusCode::OK, "body={body}");
        let v: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(v["relation"], json!("八度"));

        let (status, body) = get_uri("/api/v1/lianmei/options").await;
        assert_eq!(status, StatusCode::OK);
        let v: serde_json::Value = serde_json::from_str(&body).unwrap();
        let kinds: Vec<&str> = v["options"]
            .as_array()
            .unwrap()
            .iter()
            .map(|o| o["kind"].as_str().unwrap())
            .collect();
        for kind in ["同声", "应合", "放合", "分开"] {
            assert!(kinds.contains(&kind), "缺少 {kind}");
        }
    }

    /// 简谱数字越界以前会静默返回空候选，用户以为是琴谱或琴的问题。
    #[test]
    fn translate_rejects_jianpu_number_outside_1_to_7() {
        for bad in [0u8, 8, 255] {
            let msg = validate_notes(&[JianpuNote::new(bad, 0)]).expect_err("非法数字应被拒");
            assert!(msg.contains("1 到 7"), "应写清合法范围：{msg}");
            assert!(msg.contains(&bad.to_string()), "应写清收到的值：{msg}");
        }
        assert!(validate_notes(&[]).is_ok(), "空列表不该报错");
        assert!(
            validate_notes(&[JianpuNote::new(1, -3), JianpuNote::new(7, 4)]).is_ok(),
            "合法数字不应报错（octave 不限）"
        );
    }

    #[test]
    fn tuning_whitelist_matches_frontend_tuning_ids() {
        // 前端 lib/tuning.ts 的 TuningId 联合（六种）。跨语言一致性另由
        // scripts/verify-tuning-contract.mjs 在 CI 里做静态复核。
        let frontend_ids = [
            "zhengdiao",
            "ruibin",
            "manjiao",
            "qingshang",
            "taicu",
            "qiliang",
        ];
        assert_eq!(VALID_TUNINGS.len(), frontend_ids.len());
        for id in frontend_ids {
            assert!(VALID_TUNINGS.contains(&id), "后端白名单少了 {id}");
            assert!(validate_tuning(id).is_ok(), "{id} 应能存谱 / 筛选");
        }
        assert_eq!(DEFAULT_TUNING, "zhengdiao");
    }

    #[test]
    fn tuning_whitelist_rejects_unknown_values() {
        // 注意 "zheng" 是 WASM 编排的 wire 值，不是存谱用的定弦标识，别混。
        for bad in ["bogus", "", "zheng", "Zhengdiao"] {
            let err = validate_tuning(bad).expect_err("未给定弦应拒绝");
            assert!(matches!(err, AppError::Validation(_)), "{err:?}");
        }
        // 报错要列出全部可用值，别让用户只看到一个「未知定弦」。
        let err = validate_tuning("bogus").expect_err("未给定弦应拒绝");
        let AppError::Validation(msg) = err else {
            panic!("应是 Validation 错误");
        };
        for id in VALID_TUNINGS {
            assert!(msg.contains(id), "报错未列出 {id}：{msg}");
        }
    }

    #[test]
    fn title_limit_counts_chars_not_bytes() {
        // 200 个汉字 = 600 字节，按 `len()` 会被误拒；按字符数应放行。
        let ok = "琴".repeat(MAX_TITLE_LENGTH);
        assert!(validate_title(&ok).is_ok(), "200 个汉字应合法");

        let too_long = "琴".repeat(MAX_TITLE_LENGTH + 1);
        assert!(validate_title(&too_long).is_err(), "201 个汉字应拒绝");
    }

    #[test]
    fn author_validation_allows_empty_and_caps_chars() {
        assert!(validate_author("").is_ok(), "匿名发布（空署名）应合法");
        assert!(validate_author("张百忍").is_ok());

        let ok = "琴".repeat(MAX_AUTHOR_LENGTH);
        assert!(validate_author(&ok).is_ok(), "40 个汉字应合法");

        let too_long = "琴".repeat(MAX_AUTHOR_LENGTH + 1);
        let err = validate_author(&too_long).expect_err("41 个汉字应拒绝");
        assert!(matches!(err, AppError::Validation(_)), "{err:?}");
    }

    fn score_with(owner_token: Option<&str>, owner_user_id: Option<Uuid>) -> Score {
        Score {
            id: Uuid::nil(),
            title: "测试谱".into(),
            notes: json!([]),
            tuning: "zhengdiao".into(),
            author: String::new(),
            meta: json!({}),
            owner_token: owner_token.map(str::to_string),
            owner_user_id,
            created_at: chrono::DateTime::<chrono::Utc>::UNIX_EPOCH,
            updated_at: chrono::DateTime::<chrono::Utc>::UNIX_EPOCH,
            hidden: false,
        }
    }

    #[test]
    fn meta_validation_caps_and_rejects_unknown_keys() {
        assert!(validate_meta(&json!({})).is_ok());
        assert!(
            validate_meta(&json!({
                "alias": "七十二滚拂",
                "annotation": "伯牙所作。",
                "postscript": "据《天闻阁琴谱》。",
            }))
            .is_ok()
        );

        // 边界：正好到顶合法，多一字拒绝。别名 60、解题与后记 2000。
        let alias_edge = "琴".repeat(MAX_ALIAS_LENGTH);
        assert!(validate_meta(&json!({ "alias": alias_edge })).is_ok());
        let alias_over = "琴".repeat(MAX_ALIAS_LENGTH + 1);
        assert!(matches!(
            validate_meta(&json!({ "alias": alias_over })).expect_err("超一字应拒绝"),
            AppError::Validation(_)
        ));
        let prose_edge = "琴".repeat(MAX_PROSE_LENGTH);
        assert!(
            validate_meta(&json!({ "annotation": prose_edge, "postscript": prose_edge })).is_ok()
        );

        // 不认识的键拒绝而不是静默丢弃——丢了用户也看不出来。
        let err = validate_meta(&json!({ "notes": "顺手塞的" })).expect_err("未知键应拒绝");
        assert!(matches!(err, AppError::Validation(_)), "{err:?}");
        // 类型必须对：数字当题跋一律拒绝。
        assert!(validate_meta(&json!({ "alias": 42 })).is_err());
        assert!(validate_meta(&json!([])).is_err(), "数组不是题跋对象");
    }

    #[test]
    fn editing_needs_either_account_or_token() {
        let me = Uuid::new_v4();
        let other = Uuid::new_v4();

        // 认领到账号的谱：本人可改，别人不行
        let mine = score_with(None, Some(me));
        assert!(
            ensure_can_edit(
                &Caller {
                    user_id: Some(me),
                    owner_token: None
                },
                &mine
            )
            .is_ok()
        );
        assert!(
            ensure_can_edit(
                &Caller {
                    user_id: Some(other),
                    owner_token: None
                },
                &mine
            )
            .is_err()
        );

        // 老路径仍然有效：没登录，出示本机凭证也能改
        let by_token = score_with(Some("t"), None);
        assert!(
            ensure_can_edit(
                &Caller {
                    user_id: None,
                    owner_token: Some("t".into())
                },
                &by_token
            )
            .is_ok()
        );
        assert!(
            ensure_can_edit(
                &Caller {
                    user_id: None,
                    owner_token: Some("x".into())
                },
                &by_token
            )
            .is_err()
        );

        // 无主谱：谁都改不了，登录了也不行
        let orphan = score_with(None, None);
        assert!(
            ensure_can_edit(
                &Caller {
                    user_id: Some(me),
                    owner_token: Some("t".into())
                },
                &orphan
            )
            .is_err()
        );
    }

    #[test]
    fn owner_token_header_is_read_safely() {
        let mut headers = HeaderMap::new();
        assert_eq!(read_owner_token(&headers), None, "缺失即没有");

        headers.insert(OWNER_TOKEN_HEADER, HeaderValue::from_static("  abc  "));
        assert_eq!(read_owner_token(&headers).as_deref(), Some("abc"), "去空白");

        headers.insert(OWNER_TOKEN_HEADER, HeaderValue::from_static("   "));
        assert_eq!(read_owner_token(&headers), None, "纯空白视为没带");

        // 超长串不接受，避免有人把 header 当存储用
        let long = "a".repeat(MAX_OWNER_TOKEN_LENGTH + 1);
        headers.insert(OWNER_TOKEN_HEADER, HeaderValue::from_str(&long).unwrap());
        assert_eq!(read_owner_token(&headers), None);
    }

    /// 用索引模板拼一张 2x2 合成整页（墨=0 白底），编码为 PNG base64 ——
    /// 与 sheet_segment 回环测试同一构造，端到端验证「切分→匹配→响应」接线。
    fn synthetic_sheet_b64() -> (String, [&'static str; 4]) {
        use image::ImageEncoder;

        let picks = [0usize, 1, 2, 3];
        let scale = 2usize;
        let gap = 24usize;
        let margin = 12usize;
        let cell = template_match::SIZE * scale;
        let w = margin * 2 + cell * 2 + gap;
        let h = margin * 2 + cell * 2 + gap;
        let mut img = vec![255u8; w * h];
        let mut names = [""; 4];
        for (i, &pi) in picks.iter().enumerate() {
            names[i] = INDEX.entries[pi].name.as_str();
            let (r, c) = (i / 2, i % 2);
            let ox = margin + c * (cell + gap);
            let oy = margin + r * (cell + gap);
            let src = &INDEX.entries[pi].pixels;
            for y in 0..cell {
                for x in 0..cell {
                    let v = src[(y / scale) * template_match::SIZE + (x / scale)];
                    img[(oy + y) * w + (ox + x)] = 255 - v;
                }
            }
        }
        let mut png = Vec::new();
        image::codecs::png::PngEncoder::new(&mut png)
            .write_image(&img, w as u32, h as u32, image::ExtendedColorType::L8)
            .expect("encode png");
        (
            base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &png),
            names,
        )
    }

    fn req(b64: &str) -> RecognizeRequest {
        RecognizeRequest {
            image_base64: b64.to_string(),
            media_type: "image/png".into(),
        }
    }

    #[tokio::test]
    async fn sheet_auto_prefers_template_on_clean_page() {
        let (b64, names) = synthetic_sheet_b64();
        let resp = recognize_sheet_auto(
            &LlmConfig::default(),
            &req(&b64),
            RecognizeStrategy {
                mode: RecognizeMode::Auto,
                min_margin_ratio: 0.3,
            },
        )
        .await
        .expect("模板路径不应失败");
        assert_eq!(resp.method, "template");
        assert_eq!(resp.cells.len(), 4);
        for (i, cell) in resp.cells.iter().enumerate() {
            assert_eq!((cell.row, cell.col), (i / 2, i % 2), "坐标顺序");
            let glyph = cell.glyph.as_deref().unwrap_or_default();
            let truth = INDEX
                .entries
                .iter()
                .find(|e| e.name == names[i])
                .map(|e| e.truths.clone())
                .unwrap_or_default();
            assert!(
                truth.iter().any(|t| t.as_str() == glyph),
                "第 {i} 格应是 {} 的等价写法之一，got {glyph}",
                names[i]
            );
            assert!(cell.confidence.unwrap_or(0.0) >= 0.3, "干净页面置信度应高");
        }
    }

    #[tokio::test]
    async fn sheet_template_mode_works_without_llm() {
        let (b64, _) = synthetic_sheet_b64();
        let resp = recognize_sheet_auto(
            &LlmConfig::default(),
            &req(&b64),
            RecognizeStrategy {
                mode: RecognizeMode::Template,
                min_margin_ratio: 0.99, // 显式 template 模式不看阈值
            },
        )
        .await
        .expect("template 模式应直出");
        assert_eq!(resp.method, "template");
        assert_eq!(resp.cells.len(), 4);
    }

    #[tokio::test]
    async fn sheet_llm_mode_without_key_is_503() {
        let (b64, _) = synthetic_sheet_b64();
        let err = recognize_sheet_auto(
            &LlmConfig::default(),
            &req(&b64),
            RecognizeStrategy {
                mode: RecognizeMode::Llm,
                min_margin_ratio: 0.3,
            },
        )
        .await
        .expect_err("显式 llm 模式且未配置应 503");
        assert!(matches!(err, AppError::ServiceUnavailable(_)), "{err:?}");
    }

    #[tokio::test]
    async fn sheet_auto_blank_page_falls_back_to_empty_template() {
        // 空白图切不出字格 → auto 应兜底返回空 cells（前端提示换图），而非 503
        use image::ImageEncoder;
        let img = vec![255u8; 64 * 64];
        let mut png = Vec::new();
        image::codecs::png::PngEncoder::new(&mut png)
            .write_image(&img, 64, 64, image::ExtendedColorType::L8)
            .expect("encode png");
        let b64 = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &png);
        let resp = recognize_sheet_auto(
            &LlmConfig::default(),
            &req(&b64),
            RecognizeStrategy {
                mode: RecognizeMode::Auto,
                min_margin_ratio: 0.3,
            },
        )
        .await
        .expect("空白页应回空结果而不是错误");
        assert_eq!(resp.method, "template");
        assert!(resp.cells.is_empty());
    }
}
