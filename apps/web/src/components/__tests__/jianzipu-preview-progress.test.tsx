/**
 * @vitest-environment jsdom
 *
 * 预览框的「进度」必须与 `isComplete` 用同一套判据。
 *
 * # 这个文件在守什么
 *
 * 2026-11-29 加进度显示时，我按「音色 + 右手指法 + 弦序 = 散音 3 步」写，
 * 而 `isComplete` 对散音只查后两项。于是会出现**显示 3/3 却仍然「未完成」**
 * ——用户会以为界面坏了，而且没有任何测试会发现。
 *
 * 这类不一致只能靠「让两个来源互相对照」来守：
 *   进度满  ⟺  isComplete 为真  ⟺  确认按钮可用
 *
 * 三者一旦有一个走偏，这里就红。
 */

import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { JianzipuPreview } from "../jianzipu-preview";
import { createEmptyState, isComplete } from "@/lib/jianzi";
import type { JianziState } from "@/lib/types";

/** 从渲染结果里读出「已选/总数」。 */
function readProgress(state: JianziState): { filled: number; total: number } | null {
  const { container, unmount } = render(<JianzipuPreview state={state} />);
  const text = container.textContent ?? "";
  unmount();
  const m = text.match(/(\d+)\s*\/\s*(\d+)/);
  if (!m) return null;
  return { filled: Number(m[1]), total: Number(m[2]) };
}

const empty = (): JianziState => createEmptyState();

describe("减字预览的进度与完整性判定一致", () => {
  it("散音：两步（右手指法 + 弦序），音色不计入", () => {
    const s = { ...empty(), toneType: "散" as const };
    const p = readProgress(s);
    expect(p).toEqual({ filled: 0, total: 2 });
    expect(isComplete(s)).toBe(false);
  });

  it("散音选齐两步后：isComplete 为真，且改画真字（不再显示进度）", () => {
    const s = { ...empty(), toneType: "散" as const, rightAction: "勹", stringNumber: "三" };
    expect(isComplete(s)).toBe(true);
    // 完整时不再显示「x/y」——进度条只服务「还没打完」这个阶段
    expect(readProgress(s)).toBeNull();
  });

  it("散音只差一步时，进度显示 1/2 而不是满格", () => {
    // 这条守的是「满格 ⟺ 完整」的另一半：
    // 如果进度先满、完整性后满，用户会看到 2/2 却点不动「确认」
    const s = { ...empty(), toneType: "散" as const, rightAction: "勹" };
    expect(readProgress(s)).toEqual({ filled: 1, total: 2 });
    expect(isComplete(s)).toBe(false);
  });

  it("按音：四步（左手指法 + 徽位 + 右手指法 + 弦序）", () => {
    const s = { ...empty(), toneType: "按" as const };
    expect(readProgress(s)).toEqual({ filled: 0, total: 4 });
  });

  it("按音逐步补齐：前三步进度递增，第四步时改画真字", () => {
    const steps: Partial<JianziState>[] = [
      { leftFinger: "大" },
      { hui: "九" },
      { rightAction: "勹" },
    ];
    let prev = 0;
    let s: JianziState = { ...empty(), toneType: "按" };
    for (const step of steps) {
      s = { ...s, ...step };
      const p = readProgress(s);
      expect(p).not.toBeNull();
      expect(p!.filled).toBeGreaterThan(prev);
      prev = p!.filled;
    }
    expect(prev).toBe(3);
    expect(isComplete(s)).toBe(false);

    // 补最后一步 → 完整，进度消失
    s = { ...s, stringNumber: "三" };
    expect(isComplete(s)).toBe(true);
    expect(readProgress(s)).toBeNull();
  });

  it("还没选音色时显示 0/0，而不是 NaN 或乱码", () => {
    const p = readProgress(empty());
    // 没选音色 = 整条链还没开始。total 为 0 时显示 0/0 也算诚实，
    // 但不能是 NaN——那会让用户看到「NaN/NaN」。
    expect(p).toEqual({ filled: 0, total: 0 });
    expect(isComplete(empty())).toBe(false);
  });

  it("完整时不再显示进度（改画真实的字）", () => {
    const s: JianziState = {
      ...empty(),
      toneType: "散",
      rightAction: "勹",
      stringNumber: "三",
    };
    const { container, unmount } = render(<JianzipuPreview state={s} />);
    const text = container.textContent ?? "";
    unmount();
    // 完整时画字，不出现「x/y」进度
    expect(text).not.toMatch(/\d+\s*\/\s*\d+/);
  });
});
