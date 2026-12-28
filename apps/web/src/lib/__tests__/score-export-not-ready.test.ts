/**
 * @vitest-environment node
 *
 * 文本导出薄壳在**引擎未就绪**时的行为。
 *
 * 刻意不调 `loadRealWasm()`——要的就是「没装引擎」那一刻。
 *
 * 迁移前这里会降级：不出编码行，减字行按字形硬拼（`散乚七` 而不是 `散挑七`）。
 * 那份文本内容是错的，用户还当它是对的存下来、发给别人。
 * 排版进核心之后没有第二条路可走，所以直接抛错，由导出入口提示失败。
 */
import { describe, it, expect } from "vitest";
import {
  formatAlignedRows,
  formatScoreAsStructured,
  formatScoreAsText,
} from "../score-export";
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

describe("formatScoreAsText 引擎未就绪", () => {
  it("前置条件：这个文件里引擎确实没装", () => {
    expect(isWasmReady()).toBe(false);
  });

  it("抛错，而不是给一份内容错的降级文本", () => {
    expect(() => formatScoreAsText([oneNote])).toThrow(/核心/);
  });

  it("空谱也一样抛错（不因为「没音符」就放过）", () => {
    expect(() => formatScoreAsText([])).toThrow(/核心/);
  });
});

describe("formatAlignedRows 引擎未就绪", () => {
  it("抛错，而不是给一份残缺的四行对齐", () => {
    expect(() => formatAlignedRows([oneNote])).toThrow(/核心/);
  });
});

describe("formatScoreAsStructured 引擎未就绪", () => {
  it("抛错，而不是给一份残缺的结构化 JSON", () => {
    expect(() => formatScoreAsStructured([oneNote])).toThrow(/核心/);
  });

  it("空谱也一样抛错", () => {
    expect(() => formatScoreAsStructured([])).toThrow(/核心/);
  });
});
