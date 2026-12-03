/**
 * `RuntimeBoot`：水合后的两件启动事。
 *
 * 它不渲染任何东西，所以「挂载没报错」不构成证据。断言落在它真正改到的两处外部状态：
 * `<html lang>`（读屏与浏览器翻译都看它）和诊断钩子（反馈窗口靠它拿最近错误）。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { RuntimeBoot } from "../runtime-boot";
import { collectDiagnostics, resetDiagnostics } from "@/lib/diagnostics";

beforeEach(() => {
  resetDiagnostics();
  window.localStorage.clear();
  document.documentElement.lang = "zh-CN";
  delete document.documentElement.dataset.locale;
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("RuntimeBoot", () => {
  it("没选过语言时把 <html> 保持成 zh-CN", () => {
    render(<RuntimeBoot />);
    expect(document.documentElement.lang).toBe("zh-CN");
    expect(document.documentElement.dataset.locale).toBe("zh");
  });

  it("选过英文就把 lang 对齐到 en（内联脚本被禁时的兜底）", () => {
    window.localStorage.setItem("taiyin.locale", "en");
    render(<RuntimeBoot />);
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dataset.locale).toBe("en");
  });

  it("装好诊断钩子：之后的脚本错误进得了快照", () => {
    render(<RuntimeBoot />);
    window.dispatchEvent(new ErrorEvent("error", { message: "第 7 段还是抢" }));

    const snap = collectDiagnostics();
    expect(snap.consoleErrors.map((e) => e.message)).toContain("第 7 段还是抢");
  });
});
