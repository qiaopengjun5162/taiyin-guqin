/**
 * @vitest-environment jsdom
 *
 * `NoteInput` 受控统一输入框（T-M2-03）测试 —— 受控命令契约 + 真 WASM 会话联动。
 *
 * ## 双轨结构
 *
 * 1. 受控单测：直接喂 `snapshot` / `issues` / `onCommand` spy，断言组件只是
 *    「事件 → 命令」「快照 + issues → 界面」的翻译层（不本地解析、不判完整、
 *    不自动聚焦），并覆盖所有提示优先级与分支。
 * 2. 联动测试：接真实 `useImeSession` + 真实 WASM，验证非汉字打满自动成字、
 *    汉字留 `Ready` 回车才交、不可解析时提示原因且可 Esc 复原。
 *
 * 就绪与故障状态用 `vi.mock("@/lib/taiyin-wasm")` 的闸门拨动，状态机与配置仍走真 WASM。
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { useCallback, useState } from "react";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadRealWasm } from "@/lib/__tests__/load-wasm";
import { setLocale } from "@/lib/i18n/locale";

const gate = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    mode: "ready" as "ready" | "loading" | "error",
    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    setMode(mode: "ready" | "loading" | "error"): void {
      gate.mode = mode;
      for (const fn of [...listeners]) fn();
    },
  };
});

vi.mock("@/lib/taiyin-wasm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/taiyin-wasm")>();
  const React = await import("react");
  type WasmLoadState = "idle" | "loading" | "ready" | "error";
  const currentState = (): WasmLoadState =>
    gate.mode === "ready" && actual.isWasmReady() ? "ready" : gate.mode;
  const useGateWasmInit = () => {
    const [state, setState] = React.useState<WasmLoadState>(currentState);
    React.useEffect(() => {
      const sync = () => setState(currentState());
      sync();
      return gate.subscribe(sync);
    }, []);
    return {
      state,
      error: state === "error" ? new Error("测试注入：引擎装载失败") : null,
    };
  };
  return {
    ...actual,
    isWasmReady: () => gate.mode === "ready" && actual.isWasmReady(),
    getWasmSync: () => {
      if (gate.mode !== "ready") {
        throw new Error("WASM 尚未初始化（测试闸门关闭）");
      }
      return actual.getWasmSync();
    },
    useWasmInit: useGateWasmInit,
  };
});

import { NoteInput, type NoteInputProps } from "../note-input";
import { useImeSession } from "../use-ime-session";
import { ime } from "@/lib/client";

type Snapshot = NonNullable<NoteInputProps["snapshot"]>;
type Issue = NoteInputProps["issues"][number];

beforeAll(async () => {
  await loadRealWasm();
});

beforeEach(() => {
  gate.mode = "ready";
  act(() => setLocale("zh"));
});

afterEach(() => {
  cleanup();
  gate.mode = "ready";
  act(() => setLocale("zh"));
});

function makeIssue(partial: Partial<Issue> & Pick<Issue, "id" | "level" | "messageKey">): Issue {
  return { slot: null, params: {}, ...partial };
}

function makeSnapshot(
  overrides: Partial<Snapshot> = {},
  stateOverrides: Partial<Snapshot["state"]> = {},
): Snapshot {
  const base = ime.new();
  return {
    ...base,
    ...overrides,
    state: { ...base.state, ...stateOverrides },
  };
}

function renderControlled(props: Partial<NoteInputProps> = {}) {
  const onCommand = vi.fn(props.onCommand);
  return {
    onCommand,
    ...render(
      <NoteInput
        snapshot={props.snapshot === undefined ? makeSnapshot() : props.snapshot}
        issues={props.issues ?? []}
        onCommand={onCommand}
        commitCount={props.commitCount}
        initialText={props.initialText}
      />,
    ),
  };
}

function getInput(): HTMLInputElement {
  return screen.getByRole("textbox", { name: "减字输入" }) as HTMLInputElement;
}

describe("NoteInput · 静态边界（T-M2-03 不做什么）", () => {
  it("源码不含本地解析 / 完整性判断 / 自动聚焦，也不绕过门面直连绑定层", () => {
    const src = readFileSync(
      join(process.cwd(), "src/features/input/note-input.tsx"),
      "utf8",
    );
    for (const forbidden of [
      "parseRapidInput",
      "parseJianziText",
      "isComplete",
      "jianziToText",
      "jianzi-rapid",
      "taiyin-wasm",
      '"@/lib/ime"',
      "autoFocus",
    ]) {
      expect(src.includes(forbidden)).toBe(false);
    }
  });

  it("挂载时输入框不自动获得焦点（L-047）", () => {
    renderControlled();
    expect(document.activeElement).not.toBe(getInput());
  });
});

describe("NoteInput · 受控渲染与胶囊派生", () => {
  it("snapshot 为 null 时显示装载提示、不渲染胶囊，打字仍把命令交出去排队", () => {
    const { onCommand } = renderControlled({ snapshot: null });
    expect(screen.getByText("正在装载引擎…")).toBeTruthy();
    expect(document.querySelectorAll("[data-slot]").length).toBe(0);

    fireEvent.change(getInput(), { target: { value: "d9" } });
    expect(onCommand).toHaveBeenCalledWith({
      type: "InputText",
      text: "d9",
      autoCommit: true,
    });
  });

  it("胶囊只来自快照已填槽位，带核心槽位标签；外部快照变化立即反映", () => {
    const snap = makeSnapshot(
      { toneType: "按" },
      { toneType: "按", leftFinger: "大", hui: "九", rightAction: "勾" },
    );
    const { rerender } = renderControlled({ snapshot: snap, issues: [] });

    const left = document.querySelector('[data-slot="leftFinger"]');
    expect(left?.textContent).toContain("左手");
    expect(left?.textContent).toContain("大");
    expect(document.querySelector('[data-slot="hui"]')?.textContent).toContain("九");
    expect(document.querySelector('[data-slot="rightAction"]')?.textContent).toContain("勾");
    // 未填的槽不渲染胶囊
    expect(document.querySelector('[data-slot="stringNumber"]')).toBeNull();
    expect(document.querySelector('[data-slot="fen"]')).toBeNull();

    const next = makeSnapshot({ toneType: "按" }, { ...snap.state, stringNumber: "四" });
    rerender(<NoteInput snapshot={next} issues={[]} onCommand={vi.fn()} />);
    expect(document.querySelector('[data-slot="stringNumber"]')?.textContent).toContain("四");
  });

  it("槽表分支：toneType 为 null 回退散音槽表；未知音色只渲染能查到的槽", () => {
    const nullTone = makeSnapshot(
      { toneType: null },
      { toneType: null, rightAction: "勹", stringNumber: "五" },
    );
    const { rerender } = renderControlled({ snapshot: nullTone, issues: [] });
    expect(document.querySelector('[data-slot="rightAction"]')?.textContent).toContain("勹");
    expect(document.querySelector('[data-slot="toneType"]')).toBeNull();

    const unknownTone = makeSnapshot(
      { toneType: "未知音色" },
      { toneType: "未知音色", rightAction: "勾" },
    );
    rerender(<NoteInput snapshot={unknownTone} issues={[]} onCommand={vi.fn()} />);
    // 未知音色在 slotsByTone 里没有条目 → 槽列表只有 toneType
    expect(document.querySelector('[data-slot="toneType"]')?.textContent).toContain("未知音色");
    expect(document.querySelector('[data-slot="rightAction"]')).toBeNull();
  });

  it("initialText 只在挂载时读一次；commitCount 变化清空文本但保留焦点、不发多余命令", () => {
    const { onCommand, rerender } = renderControlled({ initialText: "d9" });
    const input = getInput();
    expect(input.value).toBe("d9");

    // 用户已经改过字，父组件换 initialText 不应覆盖缓冲
    fireEvent.change(input, { target: { value: "d9g" } });
    rerender(
      <NoteInput
        snapshot={makeSnapshot()}
        issues={[]}
        onCommand={onCommand}
        initialText="somethingElse"
        commitCount={0}
      />,
    );
    expect(input.value).toBe("d9g");

    input.focus();
    expect(document.activeElement).toBe(input);
    onCommand.mockClear();

    // commitCount 不变：重渲染不清文本
    rerender(
      <NoteInput
        snapshot={makeSnapshot()}
        issues={[]}
        onCommand={onCommand}
        commitCount={0}
      />,
    );
    expect(input.value).toBe("d9g");

    // commitCount 递增：清空缓冲、保留焦点、不额外发命令
    rerender(
      <NoteInput
        snapshot={makeSnapshot()}
        issues={[]}
        onCommand={onCommand}
        commitCount={1}
      />,
    );
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
    expect(onCommand).not.toHaveBeenCalled();
  });
});

describe("NoteInput · 事件到命令翻译", () => {
  it("非汉字发 InputText(autoCommit:true)，含汉字发 autoCommit:false，输入框回显原文", () => {
    const { onCommand } = renderControlled();
    const input = getInput();

    fireEvent.change(input, { target: { value: "d9g" } });
    expect(input.value).toBe("d9g");
    expect(onCommand).toHaveBeenLastCalledWith({
      type: "InputText",
      text: "d9g",
      autoCommit: true,
    });

    fireEvent.change(input, { target: { value: "大九g" } });
    expect(input.value).toBe("大九g");
    expect(onCommand).toHaveBeenLastCalledWith({
      type: "InputText",
      text: "大九g",
      autoCommit: false,
    });

    fireEvent.change(input, { target: { value: "散勾五" } });
    expect(onCommand).toHaveBeenLastCalledWith({
      type: "InputText",
      text: "散勾五",
      autoCommit: false,
    });
  });

  it("删空或只剩空白时发 Cancel 而不是空 InputText（避免核心 emptyInput 拒绝态留旧胶囊）", () => {
    const { onCommand } = renderControlled({ initialText: "d9g" });
    const input = getInput();

    fireEvent.change(input, { target: { value: "" } });
    expect(onCommand).toHaveBeenLastCalledWith({ type: "Cancel" });
    expect(screen.queryByRole("button", { name: "Esc 清空" })).toBeNull();

    fireEvent.change(input, { target: { value: "   " } });
    expect(onCommand).toHaveBeenLastCalledWith({ type: "Cancel" });
    expect(input.value).toBe("   ");
  });

  it("Enter 发 Confirm 且阻止默认换行；Esc 发 Cancel、阻止默认并清空文本；其它键不发命令", () => {
    const { onCommand } = renderControlled({ initialText: "大九" });
    const input = getInput();

    expect(fireEvent.keyDown(input, { key: "Tab" })).toBe(true);
    expect(onCommand).not.toHaveBeenCalled();

    expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false);
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenLastCalledWith({ type: "Confirm" });
    expect(input.value).toBe("大九"); // Confirm 是否清空由核心 / commitCount 决定

    expect(fireEvent.keyDown(input, { key: "Escape" })).toBe(false);
    expect(onCommand).toHaveBeenCalledTimes(2);
    expect(onCommand).toHaveBeenLastCalledWith({ type: "Cancel" });
    expect(input.value).toBe("");
  });

  it("「入谱」按钮不自判完整：Idle 缺件时也可点击并发 Confirm；Esc 清空按钮走 clearInput", () => {
    const idleSnap = makeSnapshot();
    const { onCommand } = renderControlled({ snapshot: idleSnap, initialText: "半" });
    const submit = screen.getByRole("button", { name: "入谱" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(false);

    fireEvent.click(submit);
    expect(onCommand).toHaveBeenCalledWith({ type: "Confirm" });

    fireEvent.click(screen.getByRole("button", { name: "Esc 清空" }));
    expect(onCommand).toHaveBeenLastCalledWith({ type: "Cancel" });
    expect(getInput().value).toBe("");
  });
});

describe("NoteInput · 提示行优先级与多语言", () => {
  it("无阻断问题时显示可回车提示（非 alert）；Warn 级问题不打断该提示", () => {
    const { rerender } = renderControlled({ snapshot: makeSnapshot(), issues: [] });
    expect(screen.getByText("部件已齐：回车入谱，也可以继续修改。")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();

    const warnOnly = [
      makeIssue({
        id: "C-HUI-13-FEN",
        level: "Warn",
        messageKey: "ime.issue.hui13Fen",
        params: {},
      }),
    ];
    rerender(
      <NoteInput snapshot={makeSnapshot()} issues={warnOnly} onCommand={vi.fn()} />,
    );
    expect(screen.getByText("部件已齐：回车入谱，也可以继续修改。")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("Block 带 missing 参数时把槽键翻成配置里的中文标签（未知键原样兜底），不自行算缺件", () => {
    const issues = [
      makeIssue({
        id: "C-COMPLETE-FAN-AN",
        level: "Block",
        messageKey: "ime.issue.completeFanAn",
        params: { missing: "leftFinger,hui,rightAction,stringNumber,futureSlot" },
      }),
    ];
    renderControlled({ issues });
    const hint = screen.getByText(
      "还需要：点下面的「左手」、「徽位」、「右手」、「弦序」、「futureSlot」",
    );
    expect(hint).toBeTruthy();
    expect(hint.getAttribute("role")).toBeNull();
  });

  it("Block 无 missing 参数时用 messageKey 对应词条", () => {
    const issues = [
      makeIssue({
        id: "C-SAN-NO-LEFT",
        level: "Block",
        messageKey: "ime.issue.sanNoLeft",
      }),
    ];
    renderControlled({ issues });
    expect(
      screen.getByText("散音是空弦，不能带左手、徽位、分位或装饰记号。"),
    ).toBeTruthy();
  });

  it("提示优先级：引擎失败 > snapshot.rejected（alert） > Block 缺件 > 就绪提示", () => {
    const blockIssues = [
      makeIssue({
        id: "C-COMPLETE-SAN",
        level: "Block",
        messageKey: "ime.issue.completeSan",
        params: { missing: "rightAction,stringNumber" },
      }),
    ];

    // Block 存在时 rejected 优先且是 alert
    const rejectedSnap = makeSnapshot({ rejected: "ime.issue.inputUnparsed" });
    const { rerender } = renderControlled({
      snapshot: rejectedSnap,
      issues: blockIssues,
    });
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("这个谱字还没写全或没看懂");
    expect(screen.queryByText(/还需要：点下面的/)).toBeNull();

    // 引擎失败优先于一切快照提示
    act(() => gate.setMode("error"));
    rerender(
      <NoteInput
        snapshot={rejectedSnap}
        issues={blockIssues}
        onCommand={vi.fn()}
      />,
    );
    expect(screen.getByRole("alert").textContent).toContain("引擎加载失败");

    // 恢复引擎、清空 rejected 后回到 Block 缺件提示
    act(() => gate.setMode("ready"));
    rerender(
      <NoteInput
        snapshot={makeSnapshot()}
        issues={blockIssues}
        onCommand={vi.fn()}
      />,
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.getByText("还需要：点下面的「右手」、「弦序」"),
    ).toBeTruthy();
  });

  it("英文界面下输入框标签、按钮与提示均走英文词条", () => {
    act(() => setLocale("en"));
    const issues = [
      makeIssue({
        id: "C-COMPLETE-SAN",
        level: "Block",
        messageKey: "ime.issue.completeSan",
        params: { missing: "rightAction,stringNumber" },
      }),
    ];
    renderControlled({ issues });
    expect(screen.getByRole("textbox", { name: "Jianzi input" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add" })).toBeTruthy();
    const hint = screen.getByText("Still needed: tap 「右手」、「弦序」 below");
    expect(hint.textContent).toBe("Still needed: tap 「右手」、「弦序」 below");
  });
});

/** 真会话联动夹具：NoteInput + useImeSession，外部按钮模拟点选面板入口。 */
function SessionHarness({
  onCommitSpy,
}: {
  onCommitSpy: (draft: ime.NoteDraft) => void;
}) {
  const [commitCount, setCommitCount] = useState(0);
  const handleCommit = useCallback(
    (draft: ime.NoteDraft) => {
      onCommitSpy(draft);
      setCommitCount((c) => c + 1);
    },
    [onCommitSpy],
  );
  const { snapshot, issues, dispatch } = useImeSession({ onCommit: handleCommit });

  return (
    <>
      <NoteInput
        snapshot={snapshot}
        issues={issues}
        onCommand={dispatch}
        commitCount={commitCount}
      />
      <button
        type="button"
        onClick={() => dispatch({ type: "SetSlot", slot: "rightAction", value: "勹" })}
      >
        外部点勹
      </button>
    </>
  );
}

describe("NoteInput + useImeSession · 真 WASM 联动", () => {
  it("非汉字缩写打满自动成字：一次提交、清缓冲留焦点；打字中途只显示已填胶囊与缺件提示", () => {
    const onCommitSpy = vi.fn();
    render(<SessionHarness onCommitSpy={onCommitSpy} />);
    const input = getInput();

    fireEvent.change(input, { target: { value: "d9g" } });
    expect(onCommitSpy).not.toHaveBeenCalled();
    expect(document.querySelector('[data-slot="leftFinger"]')?.textContent).toContain("大");
    expect(document.querySelector('[data-slot="hui"]')?.textContent).toContain("九");
    expect(document.querySelector('[data-slot="rightAction"]')?.textContent).toContain("勹");
    expect(screen.getByText("还需要：点下面的「弦序」")).toBeTruthy();

    input.focus();
    fireEvent.change(input, { target: { value: "d9g4" } });
    expect(onCommitSpy).toHaveBeenCalledTimes(1);
    const draft = onCommitSpy.mock.calls[0][0];
    expect(draft.jianzi).toMatchObject({
      toneType: "按",
      leftFinger: "大",
      hui: "九",
      rightAction: "勹",
      stringNumber: "四",
    });
    // 自动成字后父组件 commitCount 递增 → 输入框清空且焦点保留
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
    // 成字后回到空槽骨架，大九勹胶囊清掉
    expect(document.querySelector('[data-slot="leftFinger"]')).toBeNull();
  });

  it("汉字写全不立即入谱：进 Ready 显示可回车提示，回车提交一次并清空，缺件时回车不交", () => {
    const onCommitSpy = vi.fn();
    render(<SessionHarness onCommitSpy={onCommitSpy} />);
    const input = getInput();

    fireEvent.change(input, { target: { value: "大九勾四" } });
    expect(onCommitSpy).not.toHaveBeenCalled();
    expect(document.querySelector('[data-slot="leftFinger"]')?.textContent).toContain("大");
    expect(screen.getByText("部件已齐：回车入谱，也可以继续修改。")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommitSpy).toHaveBeenCalledTimes(1);
    expect(onCommitSpy.mock.calls[0][0].jianzi).toMatchObject({
      toneType: "按",
      leftFinger: "大",
      hui: "九",
      rightAction: "勾",
      stringNumber: "四",
    });
    expect(input.value).toBe("");

    // 提交后回到未齐骨架：提示缺件而非就绪，再回车也不会产生第二条提交
    expect(screen.queryByText("部件已齐：回车入谱，也可以继续修改。")).toBeNull();
    expect(screen.getByText(/还需要：点下面的/)).toBeTruthy();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommitSpy).toHaveBeenCalledTimes(1);
  });

  it("不可解析汉字进拒绝态：alert 显示原因且优先于缺件，Esc 复原后再输可继续", () => {
    const onCommitSpy = vi.fn();
    render(<SessionHarness onCommitSpy={onCommitSpy} />);
    const input = getInput();

    fireEvent.change(input, { target: { value: "大九勾" } });
    expect(onCommitSpy).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("这个谱字还没写全或没看懂");

    // 拒绝态按回车：核心不提交，输入缓冲保留供用户修改
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommitSpy).not.toHaveBeenCalled();
    expect(input.value).toBe("大九勾");

    // Esc 清空并 Cancel：rejected 消失，回到普通缺件提示（非 alert）
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(/还需要：点下面的/)).toBeTruthy();

    // 清掉拒绝态后继续输汉字可正常 Ready → 回车入谱
    fireEvent.change(input, { target: { value: "散勾五" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommitSpy).toHaveBeenCalledTimes(1);
    expect(onCommitSpy.mock.calls[0][0].jianzi).toMatchObject({
      toneType: "散",
      rightAction: "勾",
      stringNumber: "五",
    });
  });

  it("外部点选与打字共用同一快照：NoteInput 文本未变也会因外部命令出现胶囊", () => {
    const onCommitSpy = vi.fn();
    render(<SessionHarness onCommitSpy={onCommitSpy} />);
    const input = getInput();
    expect(input.value).toBe("");
    expect(document.querySelector('[data-slot="rightAction"]')).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "外部点勹" }));
    expect(document.querySelector('[data-slot="rightAction"]')?.textContent).toContain("勹");
    expect(input.value).toBe("");

    // 清空缓冲走 Cancel：外部点选的槽也一并清回
    fireEvent.change(input, { target: { value: "d" } });
    fireEvent.change(input, { target: { value: "" } });
    expect(document.querySelector('[data-slot="rightAction"]')).toBeNull();
  });
});
