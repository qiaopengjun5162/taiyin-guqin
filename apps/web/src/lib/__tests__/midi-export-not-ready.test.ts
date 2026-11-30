/**
 * @vitest-environment node
 *
 * 薄壳在**引擎未就绪**时的行为。
 *
 * 这个文件刻意不调 `loadRealWasm()`——它要的就是「没装引擎」那一刻。
 * 为什么值得单独一个文件：别处都在验「装好引擎之后算得对」，
 * 而真实用户点击导出的时机不受我们控制（首屏几十毫秒内、或引擎加载失败时）。
 * 那时如果返回一个空 `Uint8Array`，`downloadMidi` 照样会下载出一个 0 字节的
 * `.mid`——用户双击打不开，也看不出是浏览器、是网络、还是谱子的问题。
 */
import { describe, it, expect } from "vitest";
import { scoreToMidi } from "../midi-export";
import { isWasmReady } from "../taiyin-wasm";
import { createEmptyState } from "../jianzi";
import type { NoteColumn } from "../types";

const oneNote: NoteColumn = {
  id: "n1",
  jianpuNumber: "1",
  jianpuOctave: "",
  jianpuDot: false,
  duration: "四分",
  jianzi: createEmptyState(),
};

describe("scoreToMidi 引擎未就绪", () => {
  it("抛错，而不是返回空字节", () => {
    // 前置条件本身就断言一次：若哪天 vitest 不再隔离模块，这条会先红，
    // 而不是让下面那条「没抛错」变成看起来像实现坏了的假红。
    expect(isWasmReady()).toBe(false);
    expect(() => scoreToMidi([oneNote])).toThrow(/核心引擎/);
  });

  it("空谱也一样抛错（不因为「没音符」就放过）", () => {
    expect(() => scoreToMidi([])).toThrow(/核心引擎/);
  });
});
