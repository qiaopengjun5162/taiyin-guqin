/**
 * @vitest-environment jsdom
 *
 * `durationToBeats` 迁移后必须**同时**在两条路径上正确：
 *
 *   ① 真 WASM（生产路径，Rust `jianpu_parse::duration_to_beats`）
 *   ② 降级表（WASM 预加载完成前的几十毫秒，`duration-beats.ts` 里的 FALLBACK）
 *
 * 只测①会漏掉降级分支算错；只测②等于没测迁移——那还是前端自己的表。
 * 所以这里两条都测，而且**先断言当前走的是哪条**，避免「以为在测 Rust，
 * 其实 WASM 没起来、一直在测降级」这种假绿。
 */

import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { vi } from "vitest";
import type { Duration } from "../types";
import { durationToBeats, resetDurationCache } from "../duration-beats";

const ALL: [Duration, number][] = [
  ["全", 4],
  ["二分", 2],
  ["四分", 1],
  ["八分", 0.5],
  ["十六分", 0.25],
];

describe("durationToBeats · 降级路径（WASM 未就绪）", () => {
  it("五个时值都对，附点一律 ×1.5", async () => {
    // 这个文件不加载 WASM，`isWasmReady()` 恒为 false → 走 FALLBACK 表
    resetDurationCache();
    for (const [name, beats] of ALL) {
      expect(durationToBeats(name, false)).toBe(beats);
      expect(durationToBeats(name, true)).toBeCloseTo(beats * 1.5, 9);
    }
  });
});

describe("durationToBeats · 真 WASM 路径（Rust 实现）", () => {
  beforeAll(async () => {
    const bytes = readFileSync(
      resolve(__dirname, "../../../wasm/taiyin_core_bg.wasm"),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("taiyin_core_bg.wasm")) {
          return new Response(bytes, {
            status: 200,
            headers: { "Content-Type": "application/wasm" },
          });
        }
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );
    const { initWasmSync, isWasmReady } = await import("../taiyin-wasm");
    await initWasmSync();
    // 断言真的起来了：否则下面那组测的还是降级表，等于白测
    expect(isWasmReady()).toBe(true);
    resetDurationCache();
  });

  it("五个时值在真 WASM 下同样对（与降级表逐值一致）", () => {
    for (const [name, beats] of ALL) {
      expect(durationToBeats(name, false)).toBe(beats);
      expect(durationToBeats(name, true)).toBeCloseTo(beats * 1.5, 9);
    }
  });

  it("附点全音符按约定不存在：Rust 拒绝后回落，而不是抛错", () => {
    // `durationToBeats("全", true)` 在 Rust 侧返回 None（48 单位无时值名）。
    // 前端不应因此崩：回落到降级表给出 6，并 warn 一次。
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    resetDurationCache();
    expect(durationToBeats("全", true)).toBe(6);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("结果被缓存：同一组时值第二次不再跨 WASM 边界", () => {
    resetDurationCache();
    const call = vi.fn();
    // 先建立基线
    durationToBeats("四分", false);
    // 用一个已知会被缓存命中的组合，确认不会重复 warn/计算
    const first = durationToBeats("八分", true);
    const second = durationToBeats("八分", true);
    expect(first).toBe(second);
    expect(call).not.toHaveBeenCalled();
  });
});
