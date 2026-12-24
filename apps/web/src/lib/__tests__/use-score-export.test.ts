/**
 * @vitest-environment jsdom
 *
 * `useScoreExport().exportText` —— 文本导出的**用户可见**出口。
 *
 * 为什么单独测这一层：排版进核心之后，「引擎没起来」不再降级成「不带码的三行」，
 * 而是整条失败。这个变化只有在 hook 这一层才看得见（用户是点了按钮才知道的），
 * 底下 `formatScoreAsText` 抛不抛错测不到「有没有人接住」。
 */
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from "vitest";
import { renderHook } from "@testing-library/react";
import { useScoreExport } from "../use-score-export";
import { createEmptyState } from "../jianzi";
import { DEFAULT_TUNING } from "../tuning";
import { loadRealWasm } from "./load-wasm";
import type { NoteColumn } from "../types";

beforeAll(loadRealWasm);

function note(overrides: Partial<NoteColumn> = {}): NoteColumn {
  return {
    id: "n1",
    jianpuNumber: "1",
    jianpuOctave: "",
    jianpuDot: false,
    duration: "四分",
    jianzi: {
      ...createEmptyState(),
      toneType: "散",
      rightAction: "乚",
      stringNumber: "一",
    },
    ...overrides,
  };
}

function setup(score: NoteColumn[]) {
  const onError = vi.fn();
  const { result } = renderHook(() =>
    useScoreExport({
      score,
      scoreTitle: "小曲",
      bpm: 60,
      beatsPerBar: 4,
      concertPitch: 440,
      tuning: DEFAULT_TUNING,
      tuningLabel: "正调 · 1=F",
      linkMetronome: false,
      exportWithCountIn: false,
      containerRef: { current: null },
      onError,
    }),
  );
  return { result, onError };
}

let clicked: string[] = [];

beforeEach(() => {
  clicked = [];
  Object.defineProperty(URL, "createObjectURL", {
    value: vi.fn(() => "blob:x"),
    configurable: true,
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    value: vi.fn(),
    configurable: true,
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
    function (this: HTMLAnchorElement) {
      clicked.push(this.download);
    },
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("exportText", () => {
  it("成功时下载 .txt，且不报错", () => {
    const { result, onError } = setup([note()]);

    result.current.exportText();

    expect(onError).not.toHaveBeenCalled();
    expect(clicked).toEqual(["小曲.txt"]);
  });

  it("核心拒绝时走 onError，而不是闷声不出文件也不提示", () => {
    // 三十二分不在可导出时值的表里，核心会明确报错
    const { result, onError } = setup([
      note({ duration: "三十二分" as NoteColumn["duration"] }),
    ]);

    result.current.exportText();

    expect(onError).toHaveBeenCalledWith("文本导出失败");
    expect(clicked).toEqual([]);
  });
});

describe("exportStructured", () => {
  it("成功时下载 .score.json（application/json），且不报错", () => {
    const create = vi.fn((blob: Blob) => {
      expect(blob.type).toBe("application/json;charset=utf-8");
      return "blob:x";
    });
    Object.defineProperty(URL, "createObjectURL", {
      value: create,
      configurable: true,
    });
    const { result, onError } = setup([note()]);

    result.current.exportStructured();

    expect(onError).not.toHaveBeenCalled();
    expect(clicked).toEqual(["小曲.score.json"]);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("核心拒绝时走 onError，不下载半份文件", () => {
    const { result, onError } = setup([
      note({ duration: "三十二分" as NoteColumn["duration"] }),
    ]);

    result.current.exportStructured();

    expect(onError).toHaveBeenCalledWith("结构化导出失败");
    expect(clicked).toEqual([]);
  });
});

describe("空谱不弹错误", () => {
  /*
   * 空谱时 WAV / MIDI 两个按钮本来就是禁用的，程序路径走到这里只说明
   * 有人绕过了按钮；这时弹「导出失败」只会让人以为是故障。
   */
  it("exportMidi 直接返回，不下载也不报错", () => {
    const { result, onError } = setup([]);
    result.current.exportMidi();
    expect(onError).not.toHaveBeenCalled();
    expect(clicked).toEqual([]);
  });

  it("exportWav 直接返回，不渲染也不报错", () => {
    const { result, onError } = setup([]);
    void result.current.exportWav();
    expect(onError).not.toHaveBeenCalled();
    expect(clicked).toEqual([]);
  });
});

describe("exportMidi", () => {
  it("成功时下载 .mid（字节来自核心）", () => {
    const { result, onError } = setup([note()]);

    result.current.exportMidi();

    expect(onError).not.toHaveBeenCalled();
    expect(clicked).toEqual(["小曲.mid"]);
  });
});
