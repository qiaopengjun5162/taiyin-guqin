/**
 * @vitest-environment jsdom
 *
 * JianziBlock 的降级分支只由核心渲染计划决定（M3 单一来源）。
 * 这里部分替身门面 `ime.renderPlan` / `ime.isImeReady`，其余仍走真实 WASM，
 * 以便钉住「计划驱动分支」「按状态 key 记忆化」「未就绪回退不缓存」三件事。
 */
import { describe, it, expect, beforeAll, vi } from "vitest";
import { render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("@/lib/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client")>();
  return {
    ...actual,
    ime: {
      ...actual.ime,
      isImeReady: vi.fn(() => true),
      renderPlan: vi.fn((state: Parameters<typeof actual.ime.renderPlan>[0]) =>
        actual.ime.renderPlan(state),
      ),
    },
  };
});

import { JianziBlock } from "../jianzi-block";
import { ime } from "@/lib/client";
import { createEmptyState } from "@/lib/jianzi";
import { loadRealWasm } from "@/lib/__tests__/load-wasm";
import type { JianziState } from "@/lib/types";

beforeAll(loadRealWasm);

function make(overrides: Partial<JianziState> = {}): JianziState {
  return { ...createEmptyState(), ...overrides };
}

const mockReady = vi.mocked(ime.isImeReady);
const mockPlan = vi.mocked(ime.renderPlan);

describe("JianziBlock 读核心渲染计划", () => {
  it("本应走字体的状态，只要核心计划判 Svg 就渲染 SVG", () => {
    mockReady.mockReturnValue(true);
    mockPlan.mockClear();
    mockPlan.mockReturnValueOnce({ surface: "Svg", reason: "Hui13WithFen" });
    const s = make({ toneType: "散", rightAction: "勹", stringNumber: "五" });
    const { container } = render(<JianziBlock state={s} />);
    expect(container.querySelector("svg")).not.toBeNull();
    expect(mockPlan).toHaveBeenCalledWith(s);
  });

  it("本应走 SVG 的状态，只要核心计划判 Font 就渲染字体", () => {
    mockReady.mockReturnValue(true);
    mockPlan.mockClear();
    mockPlan.mockReturnValueOnce({ surface: "Font", reason: "Default" });
    const s = make({
      toneType: "泛",
      leftFinger: "夕",
      hui: "十三",
      fen: "六分",
      rightAction: "勹",
      stringNumber: "六",
    });
    const { container } = render(<JianziBlock state={s} />);
    expect(container.querySelector("svg")).toBeNull();
    expect(container.querySelector("[data-jianzi-block]")).not.toBeNull();
    expect(mockPlan).toHaveBeenCalledWith(s);
  });

  it("同一状态按 key 记忆化：换对象身份重复渲染也只问核心一次", () => {
    mockReady.mockReturnValue(true);
    mockPlan.mockClear();
    mockPlan.mockImplementation((state) => ({
      surface: state.hui === "十三" && state.fen !== null ? "Svg" : "Font",
      reason: "Default",
    }));
    const s = make({
      toneType: "按",
      leftFinger: "大",
      hui: "十",
      rightAction: "勹",
      stringNumber: "七",
    });
    const { rerender } = render(<JianziBlock state={s} />);
    rerender(<JianziBlock state={{ ...s }} />);
    rerender(<JianziBlock state={Object.fromEntries(Object.entries(s).reverse()) as unknown as JianziState} />);
    expect(mockPlan).toHaveBeenCalledTimes(1);
  });

  it("未就绪时的字体回退不入缓存：就绪后同一状态能拿到真实 SVG 计划", () => {
    const s = make({
      toneType: "按",
      leftFinger: "大",
      hui: "九",
      slide: "绰",
      rightAction: "木",
      stringNumber: "三",
    });
    mockReady.mockReturnValue(false);
    mockPlan.mockClear();
    mockPlan.mockReturnValueOnce({ surface: "Font", reason: "Default" });
    const { container, rerender } = render(<JianziBlock state={s} />);
    expect(container.querySelector("svg")).toBeNull();

    mockReady.mockReturnValue(true);
    mockPlan.mockReturnValueOnce({ surface: "Svg", reason: "MoWithSlide" });
    rerender(<JianziBlock state={s} />);
    expect(mockPlan).toHaveBeenCalledTimes(2);
    expect(container.querySelector("svg")).not.toBeNull();
  });

  it("组件源码不再保留本地降级判据副本", () => {
    const src = readFileSync(resolve(__dirname, "../jianzi-block.tsx"), "utf8");
    expect(src).not.toContain("needsSvg");
    expect(src).not.toMatch(/state\.fen\s*!==\s*null/);
    expect(src).not.toMatch(/ra\s*===\s*["']抹["']/);
  });
});
