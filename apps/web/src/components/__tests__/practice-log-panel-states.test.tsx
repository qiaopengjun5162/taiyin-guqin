/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

/*
 * 引擎还没就绪 / 加载失败时的降级外观。
 *
 * 这一面在 2026-12-03 之前根本不存在：面板只判「挂载了没」，于是在 :3100 上
 * 真机看到的是**永远** 14 根 3px 空条——`initWasmSync` 是异步的，挂载那一刻
 * 引擎还没编译完，`useMemo` 算了一遍空结果，依赖后再没变过。
 *
 * 所以这里替身的是 `useWasmInit` 本身（唯一的状态来源），而不是 WASM：
 * 要测的是「订阅到没就绪」这件事，真引擎在 ready 之后的行为由
 * `practice-log-panel.test.tsx` 用真实产物覆盖。
 */
const engine = vi.hoisted(() => ({
  state: "idle" as "idle" | "loading" | "ready" | "error",
  error: null as Error | null,
}));

vi.mock("@/lib/client", () => ({
  useWasmInit: () => ({ state: engine.state, error: engine.error }),
}));

import { PracticeLogPanel } from "@/components/practice-log-panel";
import { __resetPracticeStoreForTests } from "@/lib/practice-log";

beforeEach(() => {
  __resetPracticeStoreForTests();
  engine.state = "idle";
  engine.error = null;
});

afterEach(cleanup);

describe("PracticeLogPanel · 引擎未就绪", () => {
  it("条带先铺 14 根中性占位条，不把「还没算」画成「一天都没练」", async () => {
    const { container } = render(<PracticeLogPanel />);
    await act(async () => {});

    // 一个格子都没有：真日期来自本地时区 + 核心，此刻两者都不存在
    expect(container.querySelectorAll("[data-day]")).toHaveLength(0);

    const bars = Array.from(container.querySelectorAll<HTMLElement>("[aria-hidden] span"));
    expect(bars).toHaveLength(14);
    // 3px 中性条：既不闪（不是 0 高），也不冒充数据（不是彩色柱）
    expect(bars[0].style.height).toBe("3px");
    expect(bars[0].className).toContain("bg-stone-400/10");
  });

  it("月份是客户端事实：没就绪时「本月」的标题留空，而不是烘一个构建月的数字", async () => {
    render(<PracticeLogPanel />);
    await act(async () => {});

    expect(screen.getByText("周一起算")).toBeTruthy();

    fireEvent.click(screen.getByText("本月"));
    // 按钮变按下态，标题仍然是空——写死月份会在跳月/水合时对不上
    expect(screen.getByText("本月").getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByText(/^\d+ 月$/)).toBeNull();
  });

  it("引擎加载失败时说明原因，并给出可执行的下一步（刷新）", async () => {
    engine.state = "error";
    engine.error = new Error("WASM 加载失败: 404");

    render(<PracticeLogPanel />);
    await act(async () => {});

    expect(screen.getByText(/引擎加载失败：WASM 加载失败: 404/)).toBeTruthy();
    expect(screen.getByText(/请刷新页面重试/)).toBeTruthy();
  });

  it("失败但没带错误对象时不漏成空白", async () => {
    engine.state = "error";
    engine.error = null;

    render(<PracticeLogPanel />);
    await act(async () => {});

    expect(screen.getByText(/引擎加载失败：未知错误/)).toBeTruthy();
  });
});
