import { describe, expect, it } from "vitest";
import { applyJianziDrop, resolveDropMode } from "@/lib/drag-drop-jianzi";
import type { JianziState, NoteColumn } from "@/lib/types";

const state: JianziState = {
  toneType: "按",
  rhythmMode: null,
  leftFinger: "大",
  hui: "九",
  fen: null,
  slide: null,
  rightAction: "勾",
  stringNumber: "四",
};

function note(id: string, extra: Partial<NoteColumn> = {}): NoteColumn {
  return {
    id,
    jianpuNumber: "5",
    jianpuOctave: "",
    jianpuDot: false,
    duration: "四分",
    jianzi: { ...state, stringNumber: "一" },
    ...extra,
  };
}

describe("resolveDropMode", () => {
  const rect = { left: 100, width: 60 };
  it("左三分之一插入前、右三分之一插入后、中间替换", () => {
    expect(resolveDropMode(105, rect)).toBe("insert-before");
    expect(resolveDropMode(130, rect)).toBe("replace");
    expect(resolveDropMode(155, rect)).toBe("insert-after");
  });
  it("边界归中间，零宽退化为替换", () => {
    expect(resolveDropMode(120, rect)).toBe("replace");
    expect(resolveDropMode(140, rect)).toBe("replace");
    expect(resolveDropMode(100, { left: 100, width: 0 })).toBe("replace");
  });
});

describe("applyJianziDrop", () => {
  const notes = [note("a"), note("b", { lyric: "月" }), note("c")];

  it("替换保留 id/歌词/时值，去掉联袂", () => {
    const withLink = [
      notes[0],
      { ...notes[1], lianmei: { kind: "放合" as const, headId: "b" } },
      notes[2],
    ];
    const next = applyJianziDrop(withLink, state, { index: 1, mode: "replace" }, () => "x");
    expect(next).toHaveLength(3);
    expect(next[1].id).toBe("b");
    expect(next[1].lyric).toBe("月");
    expect(next[1].jianzi).toBe(state);
    expect(next[1].lianmei).toBeUndefined();
    expect(withLink[1].jianzi.stringNumber).toBe("一"); // 原数组不动
  });

  it("插入前/后位置正确，新 id 且不带歌词", () => {
    const before = applyJianziDrop(notes, state, { index: 1, mode: "insert-before" }, () => "x");
    expect(before.map((n) => n.id)).toEqual(["a", "x", "b", "c"]);
    expect(before[1].lyric).toBeUndefined();
    expect(before[1].duration).toBe("四分");
    const after = applyJianziDrop(notes, state, { index: 1, mode: "insert-after" }, () => "y");
    expect(after.map((n) => n.id)).toEqual(["a", "b", "y", "c"]);
  });

  it("index 越界原样返回", () => {
    expect(applyJianziDrop(notes, state, { index: 9, mode: "replace" }, () => "x")).toBe(notes);
    expect(applyJianziDrop([], state, { index: 0, mode: "insert-after" }, () => "x")).toEqual([]);
  });
});
