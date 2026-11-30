/**
 * 小节切分的**降级路径**。
 *
 * 主测试（`score-bars.test.ts`）加载真实 WASM，走的是核心分支；
 * 这里反过来把 `taiyin-wasm` 打桩成「引擎未就绪 / 核心返回错误」，
 * 钉住三条不能丢音的退路：
 * ① 未就绪 → 整谱一节；
 * ② 核心报错 → 整谱一节（不是空数组）；
 * ③ 拍号数非正 → 退回 4 拍。
 *
 * 这些分支平时不跑，但一旦引擎加载失败就会生效——那时如果返回空数组，
 * 用户看到的是「谱子突然没了」，比不分节严重得多。
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("../taiyin-wasm", () => ({
  isWasmReady: vi.fn(() => false),
  getWasmSync: vi.fn(() => {
    throw new Error("engine not ready");
  }),
}));

import { groupIntoBars, beatsPerBarFromLabel } from "../score-bars";
import type { NoteColumn, Duration } from "../types";
import { createEmptyState } from "../jianzi";

function makeNote(duration: Duration = "四分"): NoteColumn {
  return {
    id: crypto.randomUUID(),
    jianpuNumber: "5",
    jianpuOctave: "",
    jianpuDot: false,
    duration,
    jianzi: { ...createEmptyState(), toneType: "散", rightAction: "勹", stringNumber: "五" },
  };
}

describe("score-bars · 引擎未就绪时的降级", () => {
  it("整谱成一节，一个音都不丢", () => {
    const notes = [makeNote(), makeNote(), makeNote()];
    const bars = groupIntoBars(notes, 4);
    expect(bars).toHaveLength(1);
    expect(bars[0].notes).toHaveLength(3);
    expect(bars[0].startIndex).toBe(0);
  });

  it("空谱仍返回空数组（不是一节空小节）", () => {
    expect(groupIntoBars([], 4)).toEqual([]);
  });

  it("拍号在本地解析，不依赖引擎", () => {
    expect(beatsPerBarFromLabel("3/4")).toBe(3);
    expect(beatsPerBarFromLabel("6/8")).toBe(6);
  });

  it("拍号认不出时退回 4，而不是 NaN", () => {
    expect(beatsPerBarFromLabel("")).toBe(4);
    expect(beatsPerBarFromLabel("x/4")).toBe(4);
    expect(beatsPerBarFromLabel("0/4")).toBe(4);
  });
});
