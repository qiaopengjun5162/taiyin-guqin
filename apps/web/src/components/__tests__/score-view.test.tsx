/**
 * @vitest-environment jsdom
 */
import { beforeAll, describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, fireEvent } from "@testing-library/react";
import { ScoreView } from "../score-view";
import { createEmptyState } from "@/lib/jianzi";
import { parseJianpuString } from "@/lib/jianpu-parser";
import {
  RHYTHM_BEAM_STYLE,
  OCTAVE_DOT_STYLE,
  EXTENSION_DASH_STYLE,
  RHYTHM_BEAM_BAND_PX,
  RHYTHM_BEAM_TOP_GAP_PX,
} from "@/lib/score-bars";
import type { NoteColumn, JianziState, Duration, JianpuNumber } from "@/lib/types";

/*
 * 小节切分在核心（`crates/taiyin-core/src/bars.rs`，2026-11-29 迁入），
 * 所以这个组件测试要加载**真实 WASM**。
 *
 * ⚠️ 不加载时薄壳退回「整谱一节」（刻意的降级，不丢音），
 * 所有「哪里该有小节线」的断言会看到 0 条小节线——
 * 报错像组件坏了，其实是引擎没起来。
 */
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
  const { initWasmSync } = await import("@/lib/taiyin-wasm");
  await initWasmSync();
});

/**
 * jsdom 没有 PointerEvent。
 *
 * 不补这一层的话，`fireEvent.pointerMove(el, { clientX })` 会退化成普通 Event、
 * 把 clientX 丢掉——拖动测试仍然"通过"，但实际什么都没测到。这类假通过比不写还糟。
 */
if (
  typeof window !== "undefined" &&
  typeof window.PointerEvent === "undefined"
) {
  class PointerEventPolyfill extends MouseEvent {
    pointerId: number;
    constructor(type: string, params: PointerEventInit = {}) {
      super(type, params);
      this.pointerId = params.pointerId ?? 1;
    }
  }
  window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent;
}

function makeNote(overrides: Partial<NoteColumn> = {}): NoteColumn {
  const jianzi: JianziState = {
    ...createEmptyState(),
    toneType: "散",
    rightAction: "勹",
    stringNumber: "五",
  };
  return {
    id: overrides.id ?? crypto.randomUUID(),
    jianpuNumber: null,
    jianpuOctave: "",
    jianpuDot: false,
    duration: "四分",
    jianzi,
    ...overrides,
  };
}

/**
 * 取谱面上的音符列（按渲染顺序）。
 *
 * # 为什么不用 `container.firstElementChild.children`
 *
 * 2026-11-29：`ScoreView` 外层多了一层 `relative` 容器（为了挂横向滚动提示的
 * 渐变遮罩），于是 `firstElementChild.children` 从「音符列」变成了「一整块」，
 * 7 条用例同时假红。
 *
 * 拿 DOM 层级定位本来就不该用——任何包裹层调整都会误伤，而那些调整和
 * 「音符列是什么」无关。改用组件自己声明的 `data-note-column`：
 * 它是**渲染契约**的一部分（`score-view.tsx` 里每个列都带），不会因为
 * 外面套了几层 div 而改变。
 */
function noteColumns(container: HTMLElement): Element[] {
  return Array.from(container.querySelectorAll("[data-note-column]"));
}

describe("ScoreView", () => {
  describe("onEdit", () => {
    it("fires onEdit with correct index when clicking a note column", () => {
      const onEdit = vi.fn();
      const notes = [makeNote({ id: "a" }), makeNote({ id: "b" })];
      const { container } = render(<ScoreView notes={notes} onEdit={onEdit} />);
      const columns = noteColumns(container);
      fireEvent.click(columns[1]);
      expect(onEdit).toHaveBeenCalledWith(1);
    });

    it("does not fire onEdit when clicking delete button", () => {
      const onEdit = vi.fn();
      const onRemove = vi.fn();
      const notes = [makeNote({ id: "a" })];
      const { container } = render(
        <ScoreView notes={notes} onEdit={onEdit} onRemove={onRemove} editingIndex={0} />,
      );
      const column = noteColumns(container)[0];
      const deleteBtn = column.querySelector("button");
      expect(deleteBtn).not.toBeNull();
      fireEvent.click(deleteBtn!);
      expect(onRemove).toHaveBeenCalledWith("a");
      expect(onEdit).not.toHaveBeenCalled();
    });
  });

  describe("onRemove", () => {
    it("fires onRemove with note id", () => {
      const onRemove = vi.fn();
      const notes = [makeNote({ id: "test-id" })];
      const { container } = render(
        <ScoreView notes={notes} onRemove={onRemove} editingIndex={0} />,
      );
      const column = noteColumns(container)[0];
      const deleteBtn = column.querySelector("button");
      fireEvent.click(deleteBtn!);
      expect(onRemove).toHaveBeenCalledWith("test-id");
    });
  });

  describe("editingIndex highlight", () => {
    it("adds highlight class to the editing column", () => {
      const notes = [makeNote({ id: "a" }), makeNote({ id: "b" })];
      const { container } = render(
        <ScoreView notes={notes} editingIndex={1} />,
      );
      const columns = noteColumns(container);
      expect(columns[0].className).not.toContain("ring-amber");
      expect(columns[1].className).toContain("ring-amber");
    });
  });

  describe("playingIndex highlight", () => {
    it("adds playing class to the playing column", () => {
      const notes = [makeNote({ id: "a" }), makeNote({ id: "b" })];
      const { container } = render(
        <ScoreView notes={notes} playingIndex={0} />,
      );
      const columns = noteColumns(container);
      expect(columns[0].className).toContain("bg-emerald-50");
      expect(columns[1].className).not.toContain("bg-emerald-50");
    });

    it("playing highlight takes precedence over editing", () => {
      const notes = [makeNote({ id: "a" })];
      const { container } = render(
        <ScoreView notes={notes} editingIndex={0} playingIndex={0} />,
      );
      const column = noteColumns(container)[0];
      expect(column.className).toContain("bg-emerald-50");
      expect(column.className).not.toContain("ring-amber");
    });

    it("scrolls the playing column into view", () => {
      const scrollMock = vi.fn();
      (
        Element.prototype as unknown as { scrollIntoView: () => void }
      ).scrollIntoView = scrollMock;
      const notes = [makeNote({ id: "a" }), makeNote({ id: "b" })];
      render(<ScoreView notes={notes} playingIndex={1} />);
      expect(scrollMock).toHaveBeenCalledTimes(1);
      (
        Element.prototype as unknown as { scrollIntoView?: () => void }
      ).scrollIntoView = undefined;
    });
  });

  describe("empty state", () => {
    it("empty score renders nothing (no placeholder box)", () => {
      // 空态不再画 80px 虚线框：它对第一次打开的人只是噪声，
      // 还会把减字键盘往下推 120px。打了第一个字谱面才出现。
      const { container } = render(<ScoreView notes={[]} />);
      expect(container.textContent).toBe("");
    });
  });

  describe("bar lines", () => {
    it("renders a bar line after every beatsPerBar beats", () => {
      const notes = [
        makeNote({ id: "a" }),
        makeNote({ id: "b" }),
        makeNote({ id: "c" }),
        makeNote({ id: "d" }),
        makeNote({ id: "e" }),
      ];
      const { container } = render(<ScoreView notes={notes} beatsPerBar={4} />);
      const barLines = container.querySelectorAll("[data-testid='bar-line']");
      expect(barLines).toHaveLength(1);
    });

    it("renders bar lines for mixed durations", () => {
      const notes = [
        makeNote({ id: "a", duration: "四分" }),
        makeNote({ id: "b", duration: "八分" }),
        makeNote({ id: "c", duration: "八分" }),
        makeNote({ id: "d", duration: "四分" }),
        makeNote({ id: "e", duration: "四分" }),
      ];
      const { container } = render(<ScoreView notes={notes} beatsPerBar={3} />);
      const barLines = container.querySelectorAll("[data-testid='bar-line']");
      expect(barLines).toHaveLength(1);
    });
  });

  describe("lyric", () => {
    it("renders lyric text under a note", () => {
      const notes = [makeNote({ id: "a", lyric: "花" })];
      const { container } = render(<ScoreView notes={notes} />);
      expect(container.textContent).toContain("花");
    });

    it("does not render lyric for a note without one", () => {
      const notes = [makeNote({ id: "a", lyric: "花" }), makeNote({ id: "b" })];
      const { container } = render(<ScoreView notes={notes} />);
      const columns = noteColumns(container);
      expect(columns[1].textContent).not.toContain("花");
    });

    it("fires onSeekLyric with the note index when its lyric is clicked, not onEdit", () => {
      const onSeekLyric = vi.fn();
      const onEdit = vi.fn();
      const notes = [
        makeNote({ id: "a", lyric: "花" }),
        makeNote({ id: "b", lyric: "非" }),
      ];
      const { container } = render(
        <ScoreView notes={notes} onSeekLyric={onSeekLyric} onEdit={onEdit} />,
      );
      const lyricSpans = Array.from(container.querySelectorAll("span"));
      const target = lyricSpans.find((s) => s.textContent === "非")!;
      expect(target).toBeTruthy();
      fireEvent.click(target);
      expect(onSeekLyric).toHaveBeenCalledWith(1);
      expect(onEdit).not.toHaveBeenCalled();
    });
  });

  /**
   * 三种排版共用同一份小节切分，差别只在"怎么把小节组装成行"。
   * 这里钉的是组装方式本身——小节数错、或小节没成组（会被劈到两行），
   * 界面不会报错，只会看起来"小节线飘了"。
   */
  describe("排版布局", () => {
    // 4/4 下 10 个四分音符 = 3 节（4 + 4 + 2）
    const tenNotes = Array.from({ length: 10 }, (_, i) =>
      makeNote({ id: `n${i}` }),
    );

    it("默认是自然流式：内容拍平，不产生小节分组", () => {
      const { container } = render(<ScoreView notes={tenNotes} />);
      expect(
        container.querySelector("[data-score-layout='flow']"),
      ).toBeTruthy();
      expect(container.querySelectorAll("[data-bar-group]")).toHaveLength(0);
      expect(container.querySelectorAll("[data-note-column]")).toHaveLength(10);
      // 3 节 → 2 根分隔线（最后一节后面不画）
      expect(
        container.querySelectorAll("[data-testid='bar-line']"),
      ).toHaveLength(2);
    });

    it("小节换行：每节一个分组，组内音符不跨组", () => {
      const { container } = render(
        <ScoreView notes={tenNotes} layout="barline" />,
      );
      const groups = container.querySelectorAll("[data-bar-group]");
      expect(groups).toHaveLength(3);
      expect(
        Array.from(groups).map(
          (g) => g.querySelectorAll("[data-note-column]").length,
        ),
      ).toEqual([4, 4, 2]);
      // 分组起点是全谱下标：0 / 4 / 8
      expect(
        Array.from(groups).map((g) => g.getAttribute("data-bar-start")),
      ).toEqual(["0", "4", "8"]);
    });

    it("小节换行：整节不可拆（break-inside 由分组承载）", () => {
      const { container } = render(
        <ScoreView notes={tenNotes} layout="barline" />,
      );
      const group = container.querySelector<HTMLElement>("[data-bar-group]")!;
      expect(group.style.breakInside).toBe("avoid");
      // 成组靠 flex 容器把音符与小节线绑成一个不可拆的项
      expect(group.className).toContain("flex");
      expect(group.className).toContain("items-stretch");
    });

    it("等宽小节：列宽按最长的一节算，且小节自己撑满整列", () => {
      const { container } = render(
        <ScoreView notes={tenNotes} layout="equal" />,
      );
      const groups = Array.from(
        container.querySelectorAll<HTMLElement>("[data-bar-group]"),
      );
      expect(groups).toHaveLength(3);
      // 每节都撑满 grid 列，宽度由列决定 → 各节等宽、右边缘齐
      expect(groups.every((g) => g.style.width === "100%")).toBe(true);

      // 最长节 4 音：4*52 + 3*12 gap + 16 小节线 = 260px 作为列宽下限
      const shell = container.querySelector<HTMLElement>(
        "[data-score-layout]",
      )!;
      expect(shell.style.gridTemplateColumns).toBe(
        "repeat(auto-fill, minmax(260px, 1fr))",
      );
    });

    it("等宽小节的音符在节内均匀铺开", () => {
      const { container } = render(
        <ScoreView notes={tenNotes} layout="equal" />,
      );
      const group = container.querySelector<HTMLElement>("[data-bar-group]")!;
      expect(group.style.justifyContent).toBe("space-around");
    });

    it("等宽小节用 grid 让每行撑到页边，流式用 flex 顺排", () => {
      const { container: equal } = render(
        <ScoreView notes={tenNotes} layout="equal" />,
      );
      const equalShell = equal.querySelector<HTMLElement>(
        "[data-score-layout]",
      )!;
      expect(equalShell.style.display).toBe("grid");
      // 不用 space-between：一行两节时会把剩余空间全塞进中间那个间隙
      expect(equalShell.style.justifyContent).toBe("");

      for (const layout of ["flow", "barline"] as const) {
        const { container } = render(
          <ScoreView notes={tenNotes} layout={layout} />,
        );
        const shell = container.querySelector<HTMLElement>(
          "[data-score-layout]",
        )!;
        expect(shell.style.display).toBe("flex");
        expect(shell.style.flexWrap).toBe("wrap");
      }
    });

    it("小节成组后比容器还宽时自己滚，不把整页撑破", () => {
      // 成组的大节无法像单个音符那样折行；不兜住就会出现整页横向滚动条
      const { container: barline } = render(
        <ScoreView notes={tenNotes} layout="barline" />,
      );
      expect(
        barline.querySelector<HTMLElement>("[data-score-layout]")!.style
          .overflowX,
      ).toBe("auto");

      const { container: equal } = render(
        <ScoreView notes={tenNotes} layout="equal" />,
      );
      expect(
        equal.querySelector<HTMLElement>("[data-score-layout]")!.style
          .overflowX,
      ).toBe("auto");

      // 流式本来就是逐个音符折行，不需要滚动容器
      const { container: flow } = render(
        <ScoreView notes={tenNotes} layout="flow" />,
      );
      expect(
        flow.querySelector<HTMLElement>("[data-score-layout]")!.style.overflowX,
      ).toBe("");
    });

    it("疏密档位改变列间距与内边距，不改音符宽度", () => {
      const { container: compact } = render(
        <ScoreView notes={tenNotes} density="compact" />,
      );
      const { container: loose } = render(
        <ScoreView notes={tenNotes} density="loose" />,
      );
      const a = compact.querySelector<HTMLElement>("[data-score-layout]")!;
      const b = loose.querySelector<HTMLElement>("[data-score-layout]")!;
      expect(parseInt(a.style.gap, 10)).toBeLessThan(parseInt(b.style.gap, 10));
      expect(parseInt(a.style.padding, 10)).toBeLessThan(
        parseInt(b.style.padding, 10),
      );
      const noteA = compact.querySelector<HTMLElement>("[data-note-column]")!;
      const noteB = loose.querySelector<HTMLElement>("[data-note-column]")!;
      expect(noteA.style.width).toBe(noteB.style.width);
    });
  });

  /**
   * 拖动改时值：手势与「点击进编辑模式」共用同一个起点，必须靠位移阈值分开。
   * 分不开的后果是「想点一下改音，结果时值被拖没了」——这类误触最难解释。
   */
  describe("拖动改时值", () => {
    const STEP = 40;

    function columnOf(container: HTMLElement): HTMLElement {
      return container.querySelector<HTMLElement>("[data-note-column]")!;
    }

    it("向右拖两格把四分变二分", () => {
      const onChangeDuration = vi.fn();
      const { container } = render(
        <ScoreView
          notes={[makeNote({ duration: "四分" })]}
          onChangeDuration={onChangeDuration}
        />,
      );
      const col = columnOf(container);

      fireEvent.pointerDown(col, { clientX: 100 });
      fireEvent.pointerMove(col, { clientX: 100 + STEP * 2 });
      fireEvent.pointerUp(col);

      expect(onChangeDuration).toHaveBeenCalledWith(0, {
        duration: "二分",
        dotted: false,
      });
    });

    it("向左拖一格把四分变附点八分", () => {
      const onChangeDuration = vi.fn();
      const { container } = render(
        <ScoreView
          notes={[makeNote({ duration: "四分" })]}
          onChangeDuration={onChangeDuration}
        />,
      );
      const col = columnOf(container);

      fireEvent.pointerDown(col, { clientX: 100 });
      fireEvent.pointerMove(col, { clientX: 100 - STEP });
      fireEvent.pointerUp(col);

      expect(onChangeDuration).toHaveBeenCalledWith(0, {
        duration: "八分",
        dotted: true,
      });
    });

    it("位移不足阈值时不算拖动，仍按点击进编辑模式", () => {
      const onChangeDuration = vi.fn();
      const onEdit = vi.fn();
      const { container } = render(
        <ScoreView
          notes={[makeNote()]}
          onChangeDuration={onChangeDuration}
          onEdit={onEdit}
        />,
      );
      const col = columnOf(container);

      fireEvent.pointerDown(col, { clientX: 100 });
      fireEvent.pointerMove(col, { clientX: 103 });
      fireEvent.pointerUp(col);
      fireEvent.click(col);

      expect(onChangeDuration).not.toHaveBeenCalled();
      expect(onEdit).toHaveBeenCalledWith(0);
    });

    it("拖完紧跟的那次 click 被吃掉，下一次点击仍正常", () => {
      const onChangeDuration = vi.fn();
      const onEdit = vi.fn();
      const { container } = render(
        <ScoreView
          notes={[makeNote()]}
          onChangeDuration={onChangeDuration}
          onEdit={onEdit}
        />,
      );
      const col = columnOf(container);

      fireEvent.pointerDown(col, { clientX: 100 });
      fireEvent.pointerMove(col, { clientX: 100 + STEP });
      fireEvent.pointerUp(col);
      fireEvent.click(col);

      expect(onChangeDuration).toHaveBeenCalledTimes(1);
      expect(onEdit).not.toHaveBeenCalled();
      fireEvent.click(col);
      expect(onEdit).toHaveBeenCalledWith(0);
    });

    it("目标时值没变时不产生空改动（否则撤销栈里全是废步）", () => {
      const onChangeDuration = vi.fn();
      const { container } = render(
        <ScoreView
          notes={[makeNote({ duration: "四分" })]}
          onChangeDuration={onChangeDuration}
        />,
      );
      const col = columnOf(container);

      fireEvent.pointerDown(col, { clientX: 100 });
      fireEvent.pointerMove(col, { clientX: 100 + 12 });
      fireEvent.pointerUp(col);

      expect(onChangeDuration).not.toHaveBeenCalled();
    });

    it("拖动过程中浮出目标时值徽标", () => {
      const { container } = render(
        <ScoreView notes={[makeNote()]} onChangeDuration={vi.fn()} />,
      );
      const col = columnOf(container);

      expect(container.querySelector("[data-drag-preview]")).toBeNull();
      fireEvent.pointerDown(col, { clientX: 100 });
      fireEvent.pointerMove(col, { clientX: 100 + STEP * 2 });
      expect(container.querySelector("[data-drag-preview]")!.textContent).toBe(
        "二分",
      );
      fireEvent.pointerUp(col);
      expect(container.querySelector("[data-drag-preview]")).toBeNull();
    });

    it("播放中禁止拖动（时值一变，播放时间表就失效）", () => {
      const onChangeDuration = vi.fn();
      const { container } = render(
        <ScoreView
          notes={[makeNote()]}
          onChangeDuration={onChangeDuration}
          playingIndex={0}
        />,
      );
      const col = columnOf(container);

      fireEvent.pointerDown(col, { clientX: 100 });
      fireEvent.pointerMove(col, { clientX: 100 + STEP * 2 });
      fireEvent.pointerUp(col);

      expect(onChangeDuration).not.toHaveBeenCalled();
    });

    it("不传 onChangeDuration 时不接管手势（只读场景）", () => {
      const onEdit = vi.fn();
      const { container } = render(
        <ScoreView notes={[makeNote()]} onEdit={onEdit} />,
      );
      const col = columnOf(container);

      fireEvent.pointerDown(col, { clientX: 100 });
      fireEvent.pointerMove(col, { clientX: 100 + STEP * 2 });
      fireEvent.pointerUp(col);
      fireEvent.click(col);

      expect(container.querySelector("[data-drag-preview]")).toBeNull();
      expect(onEdit).toHaveBeenCalledWith(0);
    });
  });

  /**
   * 联袂呈现：组首要能看出是哪一种指法，并且与成员之间有一条连音线。
   * 连音线用绝对定位画（不参与布局），否则组内各列的减字会比同排其它列低一截。
   */
  describe("联袂呈现", () => {
    function linked(kind: "同声" | "分开" | "应合" | "放合"): NoteColumn[] {
      const head = makeNote({ id: "h" });
      const member = makeNote({ id: "m" });
      return [
        { ...head, lianmei: { kind, headId: "h" } },
        { ...member, lianmei: { kind, headId: "h" } },
        makeNote({ id: "z" }),
      ];
    }

    it("组首与成员都带上联袂标记，第三音不受影响", () => {
      const { container } = render(<ScoreView notes={linked("同声")} />);
      const cols = container.querySelectorAll("[data-note-column]");
      expect(cols[0].getAttribute("data-lianmei")).toBe("同声");
      expect(cols[0].getAttribute("data-lianmei-role")).toBe("head");
      expect(cols[1].getAttribute("data-lianmei-role")).toBe("member");
      expect(cols[2].getAttribute("data-lianmei")).toBeNull();
    });

    it("组首挂出指法名，成员不挂（否则谱面到处是重复的字）", () => {
      const { container } = render(<ScoreView notes={linked("放合")} />);
      const cols = container.querySelectorAll("[data-note-column]");
      expect(cols[0].textContent).toContain("放合");
      expect(cols[1].textContent).not.toContain("放合");
    });

    it("连音线只画在组内，组外不画", () => {
      const { container } = render(<ScoreView notes={linked("同声")} />);
      const cols = container.querySelectorAll("[data-note-column]");
      expect(cols[0].querySelector("[data-lianmei-tie]")).toBeTruthy();
      expect(cols[1].querySelector("[data-lianmei-tie]")).toBeTruthy();
      expect(cols[2].querySelector("[data-lianmei-tie]")).toBeNull();
    });

    it("没有联袂字段时不画任何东西", () => {
      const { container } = render(<ScoreView notes={[makeNote()]} />);
      const col = container.querySelector("[data-note-column]")!;
      expect(col.getAttribute("data-lianmei")).toBeNull();
      expect(col.querySelector("[data-lianmei-tie]")).toBeNull();
    });
  });

  /**
   * 谱面结构记号（少息/大息/再作/从头再作/入拍）：挂在减字下方的小注释，
   * 独立于减字四宫格，由忘机字体 sm_* 字形直渲。无记号时整块不渲染。
   */
  describe("谱面结构记号", () => {
    function noteWithMark(
      mark: NoteColumn["jianzi"]["structureMark"],
    ): NoteColumn {
      return makeNote({
        jianzi: {
          ...createEmptyState(),
          toneType: "散",
          rightAction: "勹",
          stringNumber: "五",
          structureMark: mark,
        },
      });
    }

    it("有记号时在减字下方渲染徽章", () => {
      const { container } = render(
        <ScoreView notes={[noteWithMark("少息")]} />,
      );
      const badge = container.querySelector("[data-structure-mark='少息']");
      expect(badge).not.toBeNull();
      expect(badge!.textContent).toBe("少息");
    });

    it("四字记号「从头再作」也作为独立紧凑字形渲染", () => {
      const { container } = render(
        <ScoreView notes={[noteWithMark("从头再作")]} />,
      );
      expect(
        container.querySelector("[data-structure-mark='从头再作']"),
      ).not.toBeNull();
    });

    it("无记号时不渲染任何结构记号节点", () => {
      const { container } = render(<ScoreView notes={[makeNote()]} />);
      expect(container.querySelector("[data-structure-mark-host]")).toBeNull();
    });
  });

  /**
   * 分段（六段式的第五段）。
   *
   * 段标记长在音符上，所以谱面上必须在**那一列之前**画出段头；
   * 三种排版都要画，否则换个看谱习惯段就看不见了。
   */
  describe("分段", () => {
    it("段头画在段首那一列之前", () => {
      const notes = [
        makeNote({ id: "a" }),
        makeNote({ id: "b", section: { title: "入慢" } }),
        makeNote({ id: "c" }),
      ];
      const { container } = render(<ScoreView notes={notes} />);

      const heads = container.querySelectorAll("[data-section-heading]");
      expect(heads).toHaveLength(1);
      expect(heads[0].textContent).toContain("入慢");

      // 文档顺序：段头紧挨在「段首那一列」之前
      const order = Array.from(
        container.querySelectorAll("[data-section-heading],[data-note-column]"),
      );
      const columns = noteColumns(container);
      expect(order.indexOf(heads[0])).toBe(order.indexOf(columns[1]) - 1);
    });

    it("有段无题时写「段」占位", () => {
      const { container } = render(
        <ScoreView notes={[makeNote({ section: {} })]} />,
      );
      expect(
        container.querySelector("[data-section-heading]")?.textContent,
      ).toContain("段");
    });

    it("不分段时一条段头都不画", () => {
      const { container } = render(
        <ScoreView notes={[makeNote({ id: "a" }), makeNote({ id: "b" })]} />,
      );
      expect(container.querySelector("[data-section-heading]")).toBeNull();
    });

    it("三种排版都画段头", () => {
      const notes = [
        makeNote({ id: "a", section: { title: "引子" } }),
        makeNote({ id: "b" }),
      ];
      for (const layout of ["flow", "barline", "equal"] as const) {
        const { container, unmount } = render(
          <ScoreView notes={notes} layout={layout} />,
        );
        expect(
          container.querySelectorAll("[data-section-heading]").length,
          `layout=${layout}`,
        ).toBe(1);
        unmount();
      }
    });

    it("纸上印段号：核心算的那一行只在打印态出现", () => {
      const notes = [
        makeNote({ id: "a", section: { title: "引子" } }),
        makeNote({ id: "b", section: {} }),
      ];
      const printHeadings = new Map([
        [0, "一、引子"],
        [1, "二"],
      ]);
      const { container } = render(
        <ScoreView notes={notes} printHeadings={printHeadings} />,
      );

      const printed = Array.from(
        container.querySelectorAll("[data-section-heading-print]"),
      );
      expect(printed.map((el) => el.textContent)).toEqual(["一、引子", "二"]);
      expect(printed[0].className).toContain("print:inline");

      // 屏幕上的段名要让位给段号，否则纸上会写成「一、引子引子」
      for (const head of container.querySelectorAll("[data-section-heading]")) {
        expect(head.querySelector(".print\\:hidden")).not.toBeNull();
      }
    });

    it("没算段号时不自作主张：屏幕上照旧只有段名", () => {
      const { container } = render(
        <ScoreView notes={[makeNote({ section: { title: "入慢" } })]} />,
      );
      expect(
        container.querySelector("[data-section-heading-print]"),
      ).toBeNull();
      expect(
        container.querySelector("[data-section-heading]")?.textContent,
      ).toBe("入慢");
    });
  });

  describe("简谱减时线与八度点（抗糊排版参数）", () => {
    it("减时线条数按标准简谱：全/二分/四分 0、八分 1、十六分 2，几何来自 RHYTHM_BEAM_STYLE 与固定线带", () => {
      const cases = [
        ["全", 0],
        ["二分", 0],
        ["四分", 0],
        ["八分", 1],
        ["十六分", 2],
      ] as const;
      for (const [duration, count] of cases) {
        const { container, unmount } = render(
          <ScoreView notes={[makeNote({ duration })]} />,
        );
        const band = container.querySelector(
          "[data-rhythm-band]",
        ) as HTMLElement;
        expect(band.getAttribute("data-rhythm-band")).toBe(String(count));
        expect(band.style.height).toBe(`${RHYTHM_BEAM_BAND_PX}px`);
        expect(band.style.paddingTop).toBe(`${RHYTHM_BEAM_TOP_GAP_PX}px`);
        const lines = Array.from(container.querySelectorAll("[data-rhythm-line]"));
        expect(lines.length, duration).toBe(count);
        if (count > 0) {
          const group = container.querySelector(
            "[data-rhythm-beams]",
          ) as HTMLElement;
          expect(group.getAttribute("data-rhythm-beams")).toBe(String(count));
          expect(group.style.gap).toBe(`${RHYTHM_BEAM_STYLE.gapPx}px`);
          for (const line of lines) {
            const el = line as HTMLElement;
            expect(el.style.width).toBe(`${RHYTHM_BEAM_STYLE.widthPx}px`);
            expect(el.style.height).toBe(`${RHYTHM_BEAM_STYLE.thicknessPx}px`);
          }
        } else {
          expect(container.querySelector("[data-rhythm-beams]")).toBeNull();
        }
        unmount();
      }
    });

    it("八度点渲染为显式圆点：高低/单双点数量正确，DOM 不再出现 , 或 · 字符", () => {
      const cases = [
        ["", null, 0],
        ["·", "high", 1],
        ["··", "high", 2],
        [",", "low", 1],
        [",,", "low", 2],
      ] as const;
      for (const [octave, side, count] of cases) {
        const { container, unmount } = render(
          <ScoreView
            notes={[makeNote({ jianpuNumber: "5", jianpuOctave: octave })]}
          />,
        );
        const group = container.querySelector(
          "[data-octave-dots]",
        ) as HTMLElement | null;
        if (side === null) {
          expect(group).toBeNull();
        } else {
          expect(group).not.toBeNull();
          expect(group?.getAttribute("data-octave-dots")).toBe(side);
          expect(group?.getAttribute("data-dot-count")).toBe(String(count));
          const dots = Array.from(
            group?.querySelectorAll("[data-octave-dot]") ?? [],
          );
          expect(dots.length).toBe(count);
          for (const dot of dots) {
            const el = dot as HTMLElement;
            expect(el.style.width).toBe(`${OCTAVE_DOT_STYLE.sizePx}px`);
            expect(el.style.height).toBe(`${OCTAVE_DOT_STYLE.sizePx}px`);
          }
          expect(group?.style.gap).toBe(`${OCTAVE_DOT_STYLE.doubleGapPx}px`);
          const offset = side === "high" ? group?.style.top : group?.style.bottom;
          expect(offset).toBe(`${OCTAVE_DOT_STYLE.gapPx}px`);
        }
        const columnText = noteColumns(container)[0].textContent ?? "";
        expect(columnText).not.toContain(",");
        expect(columnText).not.toContain("·");
        unmount();
      }
    });

    it("附点也渲染为显式圆点，与八度点同几何", () => {
      const { container } = render(
        <ScoreView notes={[makeNote({ jianpuNumber: "3", jianpuDot: true })]} />,
      );
      const aug = container.querySelector(
        "[data-augmentation-dot]",
      ) as HTMLElement | null;
      expect(aug).not.toBeNull();
      expect(aug?.style.width).toBe(`${OCTAVE_DOT_STYLE.sizePx}px`);
      expect(aug?.style.height).toBe(`${OCTAVE_DOT_STYLE.sizePx}px`);
      expect(noteColumns(container)[0].textContent).not.toContain("·");
    });
  });

  describe("简谱增时线、减时线与减字分层（对照《雪落下的声音》双谱）", () => {
    it("增时线在数字右侧：全 3 条、二分 1 条、四分及以下 0 条，几何来自常量", () => {
      const cases = [
        ["全", 3],
        ["二分", 1],
        ["四分", 0],
        ["八分", 0],
        ["十六分", 0],
      ] as const;
      for (const [duration, dashCount] of cases) {
        const { container, unmount } = render(
          <ScoreView notes={[makeNote({ duration, jianpuNumber: "5" })]} />,
        );
        const unit = container.querySelector(
          "[data-jianpu-unit]",
        ) as HTMLElement;
        expect(unit.getAttribute("data-duration")).toBe(duration);
        const group = unit.querySelector(
          "[data-extension-dashes]",
        ) as HTMLElement | null;
        if (dashCount === 0) {
          expect(group).toBeNull();
        } else {
          expect(group).not.toBeNull();
          expect(group!.getAttribute("data-extension-dashes")).toBe(
            String(dashCount),
          );
          expect(group!.style.gap).toBe(`${EXTENSION_DASH_STYLE.gapPx}px`);
          expect(group!.style.left).toBe("calc(50% + 12px)");
          const dashes = Array.from(
            group!.querySelectorAll("[data-extension-dash]"),
          ) as HTMLElement[];
          expect(dashes.length).toBe(dashCount);
          for (const dash of dashes) {
            expect(dash.style.width).toBe(`${EXTENSION_DASH_STYLE.widthPx}px`);
            expect(dash.style.height).toBe(
              `${RHYTHM_BEAM_STYLE.thicknessPx}px`,
            );
          }
        }
        unmount();
      }
    });

    it("减时线归在简谱单元内、位于减字区域之前；不再画 6px 时值小字标签", () => {
      const { container } = render(
        <ScoreView
          notes={[
            makeNote({ duration: "八分", jianpuNumber: "5" }),
            makeNote({ duration: "十六分", jianpuNumber: "3" }),
          ]}
        />,
      );
      for (const col of noteColumns(container)) {
        const unit = col.querySelector("[data-jianpu-unit]") as HTMLElement;
        const jianziRegion = col.querySelector(
          "[data-jianzi-region]",
        ) as HTMLElement;
        const digitBox = unit.querySelector("[data-jianpu-digit]");
        const band = unit.querySelector("[data-rhythm-band]");
        expect(digitBox).not.toBeNull();
        expect(band).not.toBeNull();
        expect(unit.contains(band)).toBe(true);
        // 单元内部顺序：数字框在上、减时线带紧随其下（线不能跑到数字上面）
        expect(
          digitBox!.compareDocumentPosition(band!) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
        // DOM 顺序：简谱单元在前，减字区域在后（减字层再不含减时线）
        expect(
          unit.compareDocumentPosition(jianziRegion) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
        expect(jianziRegion.querySelector("[data-rhythm-line]")).toBeNull();
        expect(col.querySelector(".text-\\[6px\\]")).toBeNull();
        expect(col.textContent).not.toContain("八分");
        expect(col.textContent).not.toContain("十六分");
      }
    });

    it("休止符 0：不画八度点、不摆减字（下方留空），但照画减时线/增时线/附点", () => {
      const { container } = render(
        <ScoreView
          notes={[
            makeNote({
              id: "r1",
              jianpuNumber: "0",
              jianpuOctave: ",",
              jianpuDot: true,
              duration: "八分",
            }),
            makeNote({
              id: "n1",
              jianpuNumber: "5",
              jianpuOctave: ",",
              duration: "四分",
            }),
          ]}
        />,
      );
      const [restCol, noteCol] = noteColumns(container) as HTMLElement[];
      // 休止符不占八度点（哪怕字段残留了低八度标记），但时值记号齐全
      expect(restCol.querySelector("[data-octave-dots]")).toBeNull();
      expect(restCol.querySelector("[data-augmentation-dot]")).not.toBeNull();
      expect(restCol.querySelectorAll("[data-rhythm-line]").length).toBe(1);
      expect(restCol.textContent).toContain("0");
      // 哪怕 jianzi 槽位残留了非空状态，休止符下也不摆减字；减字槽仍保留给下一列对齐
      expect(restCol.querySelector("[data-jianzi-region]")).not.toBeNull();
      expect(restCol.querySelector("[data-jianzi-block]")).toBeNull();
      expect(restCol.querySelector("svg")).toBeNull();

      expect(noteCol.querySelector("[data-octave-dots]")).not.toBeNull();
      expect(noteCol.querySelector("[data-jianzi-block]")).not.toBeNull();
    });

    it("解析⇄渲染闭环契约：N 条 `_` 解析出的时值就渲染 N 条减时线，`-` 数对应增时线", () => {
      const cases = [
        { raw: "5", lines: 0, dashes: 0, isRest: false },
        { raw: "5_", lines: 1, dashes: 0, isRest: false },
        { raw: "5__", lines: 2, dashes: 0, isRest: false },
        { raw: "5 -", lines: 0, dashes: 1, isRest: false },
        { raw: "5 - - -", lines: 0, dashes: 3, isRest: false },
        { raw: "5 - -", lines: 0, dashes: 1, isRest: false }, // 附点二分：1 增时线 + 附点
        { raw: "0_", lines: 1, dashes: 0, isRest: true },
        { raw: "0 -", lines: 0, dashes: 1, isRest: true },
      ];
      for (const c of cases) {
        const parsed = parseJianpuString(c.raw);
        expect(parsed.length, c.raw).toBe(1);
        const item = parsed[0];
        expect(item.kind, c.raw).toBe(c.isRest ? "rest" : "note");

        const columns: NoteColumn[] = [
          makeNote({
            duration: item.duration as Duration,
            jianpuDot: item.dotted,
            jianpuNumber: (item.kind === "rest"
              ? "0"
              : String(item.number)) as JianpuNumber,
          }),
        ];
        const { container, unmount } = render(
          <ScoreView notes={columns} beatsPerBar={4} />,
        );
        expect(
          container.querySelectorAll("[data-rhythm-line]").length,
          `${c.raw} → ${item.duration} 减时线`,
        ).toBe(c.lines);
        expect(
          container.querySelectorAll("[data-extension-dash]").length,
          `${c.raw} → ${item.duration} 增时线`,
        ).toBe(c.dashes);
        if (item.dotted) {
          expect(
            container.querySelectorAll("[data-augmentation-dot]").length,
            `${c.raw} 附点`,
          ).toBe(1);
        }
        if (c.isRest) {
          expect(container.querySelector("[data-jianzi-block]")).toBeNull();
        } else {
          expect(container.querySelector("[data-jianzi-block]")).not.toBeNull();
        }
        unmount();
      }
    });

    it("jianpuNumber 为 null（未定音高但占时值）时仍画对应减时线且保留 32px 数字框", () => {
      const { container } = render(
        <ScoreView notes={[makeNote({ jianpuNumber: null, duration: "八分" })]} />,
      );
      expect(container.querySelectorAll("[data-rhythm-line]").length).toBe(1);
      expect(container.querySelector("[data-jianzi-block]")).not.toBeNull();
    });
  });
});

