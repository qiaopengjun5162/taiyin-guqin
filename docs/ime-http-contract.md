# IME HTTP 出口契约（本期只定契约，不落地路由）

> 状态：契约草案（M1/T-M1-13）。落地触发条件：出现第一个非浏览器消费方（小程序接入、第三方调用）。
> 原则：与 WASM 导出**同一核心函数、同一错误码表、同一 JSON 字段**，不另写实现。
> 本期**不新增** `routes.rs` 路由（冻结闸门守生产路由数不增）。

## 端点

| 方法 + 路径 | 请求体 | 成功响应 | 错误映射 | 对应 WASM |
|---|---|---|---|---|
| `POST /api/v1/ime/apply` | `{ "snapshot", "command" }` | `{ "ok": true, "version", "snapshot", "effects", "issues" }` | 400 / 409 / 422 | `ime_apply` |
| `POST /api/v1/ime/candidates` | `{ "snapshot", "prefix" }` | `{ "ok": true, "version", "candidates" }` | 400 / 409 | `ime_candidates` |
| `POST /api/v1/ime/validate` | `{ "state" }` | `{ "ok": true, "version", "issues" }` | 400 | `ime_validate` |
| `POST /api/v1/ime/render-plan` | `{ "state" }` | `{ "ok": true, "version", "plan" }` | 400 | `ime_render_plan` |
| `GET /api/v1/ime/config` | — | `{ "ok": true, "version", "config" }` | — | `ime_config` |
| `POST /api/v1/ime/new` | `{ "toneType"?, "rhythmMode"?, "editing"?, "noteId"? }` | `{ "ok": true, "version", "snapshot" }` | 400 | `ime_new` |

## 错误形状

```json
{ "ok": false, "version": 1, "error": { "code": "E_IME_VALUE_NOT_ALLOWED", "message": "…" } }
```

错误码：`E_IME_BAD_REQUEST` / `E_IME_UNKNOWN_COMMAND` / `E_IME_UNKNOWN_SLOT` /
`E_IME_VALUE_NOT_ALLOWED` / `E_IME_VERSION` / `E_IME_INTERNAL`。

## 可执行的契约夹具

`crates/taiyin-core/tests/ime_http_contract_fixture.rs` 用同一批 JSON 直接调用
`ime::wire::*`，断言请求 / 响应字段形状。落地 HTTP 时，handler 只需把这几个
`String -> String` 函数接到 Axum 的 JSON 出口，并用同样的夹具做双端逐字段对账。

## 安全与限流

- 无鉴权（不涉及用户数据），但落地时必须复用全局 per-IP 限流。
- 本组端点不消耗外部额度，按全局限流即可；`/translate/select` 的严格限流不适用于这里。