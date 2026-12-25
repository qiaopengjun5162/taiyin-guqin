/**
 * @vitest-environment jsdom
 *
 * 输入法会话钩子（`useImeSession`）的行为测试 —— 真 WASM + 就绪闸门。
 *
 * ## 为什么要包一层就绪闸门
 *
 * 钩子的核心承诺是「WASM 未就绪时先排队，就绪后按序重放，卸载丢弃」。
 * 真实环境里这个窗口只有首屏几十到几百毫秒，测试不能靠 `setTimeout` 猜；
 * 这里用 `vi.mock` 包住 `taiyin-wasm`，把就绪状态做成由测试拨动的闸门
 * （`gate.setReady(true/false)`），其余读写与状态机仍走真实 WASM 产物。
 *
 * 覆盖五类行为：
 * - 就绪就建会话：初始快照、`issues`、`init` 处理（默认 / 指定音色 / 编辑模式）；
 * - `dispatch` 推进快照并刷新 `issues`，`Commit` 只把核心 `NoteDraft` 交 `onCommit`；
 * - 拒绝不吞状态：不可解析输入进 `Rejected` + `IME-REJECTED`，后续命令可继续；
 * - 未就绪排队：上限 16 保留最近、就绪后按序重放并对齐快照、重放中的拒绝与契约错误；
 * - 生命周期：卸载丢弃队列、StrictMode 不重复建会话、`onCommit` 始终调最新回调。
 *
 * 钩子「不放规则」：所有成字 / 校验 / 候选判断都由 Rust 做出，这里只断言转发结果。
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { StrictMode } from "react";
import { render, renderHook, act, cleanup } from "@testing-library/react";
import { loadRealWasm } from "@/lib/__tests__/load-wasm";

const gate = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    ready: true,
    listenerCount: () => listeners.size,
    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    setReady(ready: boolean): void {
      gate.ready = ready;
      for (const fn of listeners) fn();
    },
  };
});

vi.mock("@/lib/taiyin-wasm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/taiyin-wasm")>();
  const React = await import("react");
  type WasmInitState = "idle" | "loading" | "ready" | "error";
  const readyNow = () => gate.ready && actual.isWasmReady();
  const useFakeWasmInit = () => {
    const [state, setState] = React.useState<WasmInitState>(() =>
      readyNow() ? "ready" : "loading",
    );
    React.useEffect(() => {
      const sync = () => setState(readyNow() ? "ready" : "loading");
      sync();
      return gate.subscribe(sync);
    }, []);
    return { state, error: null };
  };
  return {
    ...actual,
    isWasmReady: readyNow,
    getWasmSync: () => {
      if (!gate.ready) {
        throw new Error("WASM 尚未初始化：请等待 initWasm() 或挂载 WasmBootstrap");
      }
      return actual.getWasmSync();
    },
    useWasmInit: useFakeWasmInit,
  };
});

import { useImeSession, IME_PENDING_LIMIT } from "../use-ime-session";
import { ime } from "@/lib/client";
import type { JianziState as DomainJianziState } from "@/lib/types";

beforeAll(loadRealWasm);
beforeEach(() => {
  gate.ready = true;
});
afterEach(() => {
  cleanup();
  gate.ready = true;
});

/** 按音完整减字「大九勾四」的线形状。 */
const AN_JIANZI = {
  toneType: "按",
  rhythmMode: null,
  leftFinger: "大",
  hui: "九",
  fen: null,
  slide: null,
  rightAction: "勹",
  stringNumber: "四",
  structureMark: null,
};

/** 按音完整减字的前端窄状态（`structureMark` 可省）。 */
const AN_STATE: DomainJianziState = {
  toneType: "按",
  rhythmMode: null,
  leftFinger: "大",
  hui: "九",
  fen: null,
  slide: null,
  rightAction: "勹",
  stringNumber: "四",
};

/** 点选按音四槽的命令序列。 */
const FILL_AN = [
  { type: "SetSlot", slot: "leftFinger", value: "大" },
  { type: "SetSlot", slot: "hui", value: "九" },
  { type: "SetSlot", slot: "rightAction", value: "勹" },
  { type: "SetSlot", slot: "stringNumber", value: "四" },
] as const satisfies ReadonlyArray<ime.ImeCommand>;

describe("useImeSession · 就绪态", () => {
  it("挂载即建会话：缺省散音骨架、初始 issues 来自校验、候选按焦点给字形", () => {
    const onCommit = vi.fn();
    const { result } = renderHook(() => useImeSession({ onCommit }));

    const snap = result.current.snapshot;
    expect(snap).not.toBeNull();
    expect(snap?.version).toBe(ime.IME_WIRE_VERSION);
    expect(snap?.toneType).toBe("散");
    expect(snap?.focus).toBe("rightAction");
    expect(snap?.phase).toBe("Idle");
    expect(snap?.history).toEqual({ entries: [], cursor: 0, limit: 32 });
    expect(snap?.origin).toBeNull();
    expect(snap?.rejected).toBeNull();
    expect(snap?.state.structureMark).toBeNull();

    const block = result.current.issues.find(
      (i) => i.id === "C-COMPLETE-SAN",
    );
    expect(block?.level).toBe("Block");
    expect(block?.params.missing).toBe("rightAction,stringNumber");
    expect(result.current.candidates("gou")).toEqual([
      {
        slot: "rightAction",
        value: "勹",
        label: "勾",
        source: "Pinyin",
        rank: 0,
      },
    ]);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("init 指定按音：首焦点落在 leftFinger，初始 issues 报四项缺件", () => {
    const { result } = renderHook(() =>
      useImeSession({ init: { toneType: "按" }, onCommit: vi.fn() }),
    );

    expect(result.current.snapshot?.toneType).toBe("按");
    expect(result.current.snapshot?.focus).toBe("leftFinger");
    const block = result.current.issues.find(
      (i) => i.id === "C-COMPLETE-FAN-AN",
    );
    expect(block?.params.missing).toBe(
      "leftFinger,hui,rightAction,stringNumber",
    );
  });

  it("dispatch 推进快照并刷新 issues；Confirm 只把核心 NoteDraft 交给 onCommit", () => {
    const onCommit = vi.fn();
    const { result } = renderHook(() =>
      useImeSession({ init: { toneType: "按" }, onCommit }),
    );

    for (const command of FILL_AN) {
      act(() => result.current.dispatch(command));
    }
    expect(result.current.snapshot?.phase).toBe("Ready");
    expect(result.current.issues).toEqual([]);
    expect(onCommit).not.toHaveBeenCalled();

    act(() => result.current.dispatch({ type: "Confirm" }));

    expect(onCommit).toHaveBeenCalledTimes(1);
    const draft = onCommit.mock.calls[0][0] as ime.NoteDraft;
    // 宿主决定 NoteColumn id 与撤销栈：钩子只转交核心字段，不添 id、不写历史
    expect(draft).toEqual({ jianzi: AN_JIANZI, originNoteId: null });

    // 成字后清部件留音色，issues 回到新一字的缺件
    expect(result.current.snapshot?.phase).toBe("Idle");
    expect(result.current.snapshot?.state.toneType).toBe("按");
    expect(result.current.snapshot?.state.leftFinger).toBeNull();
    expect(result.current.snapshot?.origin).toBeNull();
    const block = result.current.issues.find(
      (i) => i.id === "C-COMPLETE-FAN-AN",
    );
    expect(block?.level).toBe("Block");
  });

  it("InputText autoCommit 连打成字；candidates 按当前焦点过滤", () => {
    const onCommit = vi.fn();
    const { result } = renderHook(() =>
      useImeSession({ init: { toneType: "按" }, onCommit }),
    );

    act(() =>
      result.current.dispatch({
        type: "InputText",
        text: "djg4",
        autoCommit: true,
      }),
    );
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect((onCommit.mock.calls[0][0] as ime.NoteDraft).jianzi).toEqual(
      AN_JIANZI,
    );
    expect(result.current.snapshot?.state.leftFinger).toBeNull();

    act(() => result.current.dispatch(FILL_AN[0]));
    act(() => result.current.dispatch(FILL_AN[1]));
    expect(result.current.snapshot?.focus).toBe("rightAction");
    expect(result.current.candidates("gou")).toEqual([
      {
        slot: "rightAction",
        value: "勹",
        label: "勾",
        source: "Pinyin",
        rank: 0,
      },
    ]);
    expect(result.current.candidates("")).toEqual([]);
  });

  it("编辑模式 init：会话带 origin，Confirm 沿用 originNoteId", () => {
    const onCommit = vi.fn();
    const { result } = renderHook(() =>
      useImeSession({
        init: { editing: { ...AN_STATE }, noteId: "note-42" },
        onCommit,
      }),
    );

    expect(result.current.snapshot?.phase).toBe("Ready");
    expect(result.current.snapshot?.origin).toEqual({ noteId: "note-42" });

    act(() => result.current.dispatch({ type: "Confirm" }));

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit.mock.calls[0][0]).toEqual({
      jianzi: AN_JIANZI,
      originNoteId: "note-42",
    });
    expect(result.current.snapshot?.phase).toBe("Idle");
    expect(result.current.snapshot?.origin).toBeNull();
  });

  it("实时拒绝不吞状态：Rejected + IME-REJECTED，不产出 Commit，后续合法命令清除原因", () => {
    const onCommit = vi.fn();
    const { result } = renderHook(() => useImeSession({ onCommit }));
    const stateBefore = JSON.stringify(result.current.snapshot?.state);

    act(() =>
      result.current.dispatch({
        type: "InputText",
        text: "乱写",
        autoCommit: false,
      }),
    );

    expect(result.current.snapshot?.phase).toBe("Rejected");
    expect(result.current.snapshot?.rejected).toBe("ime.issue.inputUnparsed");
    expect(JSON.stringify(result.current.snapshot?.state)).toBe(stateBefore);
    const rejected = result.current.issues.find((i) => i.id === "IME-REJECTED");
    expect(rejected?.level).toBe("Block");
    expect(rejected?.messageKey).toBe("ime.issue.inputUnparsed");
    expect(onCommit).not.toHaveBeenCalled();

    act(() =>
      result.current.dispatch({
        type: "SetSlot",
        slot: "rightAction",
        value: "勹",
      }),
    );
    expect(result.current.snapshot?.rejected).toBeNull();
    expect(result.current.snapshot?.phase).toBe("Composing");
    expect(result.current.issues.some((i) => i.id === "IME-REJECTED")).toBe(
      false,
    );
  });

  it("实时契约错误从 dispatch 原样抛出 ImeCallError，不改快照、不触发提交", () => {
    const onCommit = vi.fn();
    const { result } = renderHook(() => useImeSession({ onCommit }));
    const snapBefore = result.current.snapshot;

    expect(() =>
      act(() => {
        result.current.dispatch({
          type: "SetSlot",
          slot: "slide",
          value: "吟",
        });
      }),
    ).toThrow(ime.ImeCallError);

    expect(result.current.snapshot).toBe(snapBefore);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("onCommit 每次渲染更新到 ref：重渲染后派发调最新回调", () => {
    const first = vi.fn();
    const second = vi.fn();
    const { result, rerender } = renderHook(
      ({ onCommit }: { onCommit: (draft: ime.NoteDraft) => void }) =>
        useImeSession({ init: { toneType: "按" }, onCommit }),
      { initialProps: { onCommit: first } },
    );

    rerender({ onCommit: second });
    act(() =>
      result.current.dispatch({
        type: "InputText",
        text: "djg4",
        autoCommit: true,
      }),
    );

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("首帧渲染（effect 建会话前）candidates 兜底为空表，建会话后按焦点给候选", () => {
    const seen: ime.Candidate[][] = [];
    function Probe() {
      const { candidates } = useImeSession({ onCommit: vi.fn() });
      seen.push(candidates("gou"));
      return null;
    }

    render(<Probe />);

    expect(seen[0]).toEqual([]);
    expect(seen[seen.length - 1]).toEqual([
      {
        slot: "rightAction",
        value: "勹",
        label: "勾",
        source: "Pinyin",
        rank: 0,
      },
    ]);
  });

  it("就绪状态机抖动（ready→loading→ready）不重建会话、不丢已填槽位", () => {
    const onCommit = vi.fn();
    const { result } = renderHook(() =>
      useImeSession({ init: { toneType: "按" }, onCommit }),
    );

    act(() => result.current.dispatch(FILL_AN[0]));
    expect(result.current.snapshot?.state.leftFinger).toBe("大");

    act(() => gate.setReady(false));
    act(() => gate.setReady(true));

    expect(result.current.snapshot?.state.leftFinger).toBe("大");
    expect(result.current.snapshot?.toneType).toBe("按");
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("StrictMode 下 effect 重复执行不重复建会话、不误触发提交", () => {
    const onCommit = vi.fn();
    const { result } = renderHook(
      () => useImeSession({ init: { toneType: "按" }, onCommit }),
      { wrapper: ({ children }) => <StrictMode>{children}</StrictMode> },
    );

    expect(result.current.snapshot?.toneType).toBe("按");
    expect(result.current.snapshot?.phase).toBe("Idle");
    expect(result.current.snapshot?.focus).toBe("leftFinger");
    expect(onCommit).not.toHaveBeenCalled();
  });
});

describe("useImeSession · 未就绪排队与重放", () => {
  it("未就绪时快照为空、查询降级、dispatch 只排队不提交", () => {
    gate.ready = false;
    const onCommit = vi.fn();
    const { result } = renderHook(() => useImeSession({ onCommit }));

    expect(result.current.snapshot).toBeNull();
    expect(result.current.issues).toEqual([]);
    expect(result.current.candidates("gou")).toEqual([]);

    act(() => {
      result.current.dispatch({ type: "Confirm" });
    });
    expect(result.current.snapshot).toBeNull();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("就绪后按序重放并把快照对齐到逐条实时应用的结果", () => {
    gate.ready = false;
    const onCommit = vi.fn();
    const { result } = renderHook(() =>
      useImeSession({ init: { toneType: "按" }, onCommit }),
    );

    act(() => {
      for (const command of FILL_AN) {
        result.current.dispatch(command);
      }
      result.current.dispatch({ type: "Confirm" });
    });
    expect(result.current.snapshot).toBeNull();
    expect(onCommit).not.toHaveBeenCalled();

    act(() => gate.setReady(true));

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect((onCommit.mock.calls[0][0] as ime.NoteDraft).jianzi).toEqual(
      AN_JIANZI,
    );
    expect(result.current.snapshot?.phase).toBe("Idle");
    expect(result.current.snapshot?.state.toneType).toBe("按");
    expect(result.current.snapshot?.state.leftFinger).toBeNull();

    let aligned = ime.new({ toneType: "按" });
    for (const command of FILL_AN) {
      aligned = ime.apply(aligned, command).snapshot;
    }
    aligned = ime.apply(aligned, { type: "Confirm" }).snapshot;
    expect(result.current.snapshot).toEqual(aligned);

    // 重放后继续实时派发，快照接得上
    act(() =>
      result.current.dispatch({
        type: "SetSlot",
        slot: "leftFinger",
        value: "大",
      }),
    );
    expect(result.current.snapshot?.state.leftFinger).toBe("大");
  });

  it("待重放的连打命令按原顺序提交", () => {
    gate.ready = false;
    const onCommit = vi.fn();
    const { result } = renderHook(() =>
      useImeSession({ init: { toneType: "按" }, onCommit }),
    );

    act(() => {
      result.current.dispatch({
        type: "InputText",
        text: "djg3",
        autoCommit: true,
      });
      result.current.dispatch({
        type: "InputText",
        text: "djg4",
        autoCommit: true,
      });
    });
    act(() => gate.setReady(true));

    expect(onCommit).toHaveBeenCalledTimes(2);
    const drafts = onCommit.mock.calls.map(([d]) => d as ime.NoteDraft);
    expect(drafts[0].jianzi.stringNumber).toBe("三");
    expect(drafts[1].jianzi.stringNumber).toBe("四");
    expect(drafts[0].jianzi.rightAction).toBe("勹");
    expect(result.current.snapshot?.phase).toBe("Idle");
  });

  it("重放中的拒绝：快照留下 Rejected 与 IME-REJECTED、状态保留，继续 Confirm 可成字", () => {
    gate.ready = false;
    const onCommit = vi.fn();
    const { result } = renderHook(() =>
      useImeSession({ init: { toneType: "按" }, onCommit }),
    );

    act(() => {
      for (const command of FILL_AN) {
        result.current.dispatch(command);
      }
      result.current.dispatch({
        type: "InputText",
        text: "乱写",
        autoCommit: false,
      });
    });
    act(() => gate.setReady(true));

    expect(result.current.snapshot?.phase).toBe("Rejected");
    expect(result.current.snapshot?.rejected).toBe("ime.issue.inputUnparsed");
    expect(result.current.snapshot?.state).toMatchObject(AN_JIANZI);
    const rejected = result.current.issues.find((i) => i.id === "IME-REJECTED");
    expect(rejected?.level).toBe("Block");
    expect(rejected?.messageKey).toBe("ime.issue.inputUnparsed");
    expect(onCommit).not.toHaveBeenCalled();

    // 状态完好：用户看见原因后直接确认即可成字
    act(() => result.current.dispatch({ type: "Confirm" }));
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect((onCommit.mock.calls[0][0] as ime.NoteDraft).jianzi).toEqual(
      AN_JIANZI,
    );
    expect(result.current.snapshot?.rejected).toBeNull();
  });

  it("队列上限 16：超出时丢最早的、保留最近 16 条重放", () => {
    gate.ready = false;
    const onCommit = vi.fn();
    const { result } = renderHook(() =>
      useImeSession({ init: { toneType: "按" }, onCommit }),
    );

    act(() => {
      result.current.dispatch({
        type: "InputText",
        text: "djg3",
        autoCommit: true,
      });
      for (let i = 0; i < IME_PENDING_LIMIT; i += 1) {
        result.current.dispatch({
          type: "InputText",
          text: "djg4",
          autoCommit: true,
        });
      }
    });
    act(() => gate.setReady(true));

    expect(IME_PENDING_LIMIT).toBe(16);
    expect(onCommit).toHaveBeenCalledTimes(IME_PENDING_LIMIT);
    const strings = onCommit.mock.calls.map(
      ([d]) => (d as ime.NoteDraft).jianzi.stringNumber,
    );
    // 最早的「三弦」那条被挤掉，留下的 16 条全是「四弦」
    expect(strings).toEqual(
      Array.from({ length: IME_PENDING_LIMIT }, () => "四"),
    );
  });

  it("重放中的契约错误跳过该条、继续后续命令", () => {
    gate.ready = false;
    const onCommit = vi.fn();
    const { result } = renderHook(() => useImeSession({ onCommit }));

    act(() => {
      result.current.dispatch({ type: "SetTone", toneType: "散" });
      // 散音不允许装饰：核心抛 E_IME_VALUE_NOT_ALLOWED
      result.current.dispatch({ type: "SetSlot", slot: "slide", value: "绰" });
      result.current.dispatch({
        type: "SetSlot",
        slot: "rightAction",
        value: "勹",
      });
    });
    act(() => gate.setReady(true));

    expect(result.current.snapshot?.state.toneType).toBe("散");
    expect(result.current.snapshot?.state.slide).toBeNull();
    expect(result.current.snapshot?.state.rightAction).toBe("勹");
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("编辑模式 init + 排队 Confirm：重放仍沿用 originNoteId", () => {
    gate.ready = false;
    const onCommit = vi.fn();
    const { result } = renderHook(() =>
      useImeSession({
        init: { editing: { ...AN_STATE }, noteId: "note-7" },
        onCommit,
      }),
    );

    act(() => {
      result.current.dispatch({ type: "Confirm" });
    });
    act(() => gate.setReady(true));

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit.mock.calls[0][0]).toEqual({
      jianzi: AN_JIANZI,
      originNoteId: "note-7",
    });
    expect(result.current.snapshot?.phase).toBe("Idle");
  });

  it("卸载丢弃队列：卸载后即使引擎就绪也不再重放或提交", () => {
    gate.ready = false;
    const onCommit = vi.fn();
    const { result, unmount } = renderHook(() => useImeSession({ onCommit }));

    act(() =>
      result.current.dispatch({
        type: "InputText",
        text: "大九勾四",
        autoCommit: true,
      }),
    );
    unmount();
    act(() => gate.setReady(true));

    expect(gate.listenerCount()).toBe(0);
    expect(onCommit).not.toHaveBeenCalled();
  });
});
