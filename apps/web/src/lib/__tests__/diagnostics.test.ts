import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  collectDiagnostics,
  formatDiagnostics,
  recordError,
  recordFailedRequest,
  resetDiagnostics,
  setDiagnosticContext,
} from "../diagnostics";

/**
 * 诊断快照是「反馈能不能复现」的全部依据，所以这里钉住三件事：
 *
 * 1. 环形缓冲有上限（不能长会话把内存吃满）；
 * 2. 文本格式里该有的字段都在（后端连不上时用户复制的就是这一段）；
 * 3. 不采 localStorage / 会话令牌——这条只能靠「代码里没有」来保证，
 *    测试至少钉住快照里没有随手带上的额外字段。
 */

beforeEach(() => {
  resetDiagnostics();
});

describe("diagnostics", () => {
  it("错误缓冲只保留最近 20 条", () => {
    for (let i = 0; i < 25; i++) recordError(`err-${i}`);
    const snap = collectDiagnostics();
    expect(snap.consoleErrors).toHaveLength(20);
    expect(snap.consoleErrors[0].message).toBe("err-5");
    expect(snap.consoleErrors[19].message).toBe("err-24");
  });

  it("过长错误被截断，空白被压平", () => {
    recordError(`  ${"长".repeat(900)}\n\n  detail  `);
    const msg = collectDiagnostics().consoleErrors[0].message;
    expect(msg.length).toBeLessThanOrEqual(501);
    expect(msg).not.toContain("\n");
  });

  it("失败请求记方法、URL 与状态码", () => {
    recordFailedRequest("post", "https://api.example.com/x", 503);
    const req = collectDiagnostics().failedRequests[0];
    expect(req).toMatchObject({ method: "POST", url: "https://api.example.com/x", status: 503 });
  });

  it("快照不带 localStorage 内容", () => {
    localStorage.setItem("taiyin.scores.v1", "秘密曲谱");
    localStorage.setItem("taiyin.session", "token-should-not-leak");
    setDiagnosticContext({ scoreTitle: "平沙落雁" });

    const text = JSON.stringify(collectDiagnostics()) + formatDiagnostics(collectDiagnostics());

    expect(text).not.toContain("秘密曲谱");
    expect(text).not.toContain("token-should-not-leak");
    expect(text).toContain("平沙落雁");
  });

  it("formatDiagnostics 输出可复制的现场", () => {
    setDiagnosticContext({ scoreId: "abc", step: "export" });
    recordError("boom");
    recordFailedRequest("GET", "/api/v1/scores", 500);

    const text = formatDiagnostics(collectDiagnostics());
    expect(text).toContain("route:");
    expect(text).toContain("viewport:");
    expect(text).toContain("score: abc");
    expect(text).toContain("step: export");
    expect(text).toContain("errors:");
    expect(text).toContain("boom");
    expect(text).toContain("GET /api/v1/scores → 500");
  });

  it("重复安装不会把同一个错误记两次", async () => {
    vi.resetModules();
    const mod = await import("../diagnostics");
    mod.installDiagnostics();
    mod.installDiagnostics();
    window.dispatchEvent(new ErrorEvent("error", { message: "only-once" }));
    const messages = mod.collectDiagnostics().consoleErrors.map((e) => e.message);
    expect(messages.filter((m) => m === "only-once")).toHaveLength(1);
  });
});
