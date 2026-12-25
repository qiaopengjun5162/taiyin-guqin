/**
 * @vitest-environment jsdom
 *
 * `CandidateBar` 候选栏（T-M2-05）测试 —— 受控交互契约 + 真 WASM 会话联动。
 *
 * 1. 受控单测：喂候选数组与 spy，断言候选栏只做「label + 槽位」渲染、
 *    上下键/回车/Esc 与点击的翻译，顺序原样保留（不按 rank 重排），
 *    空列表不渲染且不抢键盘。
 * 2. 联动测试：接真实 `useImeSession` + 真 WASM，验证 `gou → 勹（勾）` 与
 *    `xian → 一…七` 的候选顺序来自核心，选中后由宿主发 `SetSlot` 落槽。
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadRealWasm } from "@/lib/__tests__/load-wasm";
import { setLocale } from "@/lib/i18n/locale";
import { CandidateBar, type CandidateBarProps } from "../candidate-bar";
import { useImeSession } from "../use-ime-session";

type Candidate = CandidateBarProps["candidates"][number];

beforeAll(async () => {
  await loadRealWasm();
});

beforeEach(() => {
  act(() => setLocale("zh"));
});

afterEach(() => {
  cleanup();
  act(() => setLocale("zh"));
});

function makeCandidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    slot: "rightAction",
    value: "勹",
    label: "勾",
    source: "Pinyin",
    rank: 0,
    ...overrides,
  };
}

const GOU = makeCandidate();
const MO = makeCandidate({ value: "木", label: "抹", rank: 1 });
const TUO = makeCandidate({ value: "乇", label: "托", rank: 2 });

function renderBar(
  candidates: Candidate[] = [GOU, MO, TUO],
): ReturnType<typeof render> & { onPick: ReturnType<typeof vi.fn>; onClose: ReturnType<typeof vi.fn> } {
  const onPick = vi.fn();
  const onClose = vi.fn();
  const view = render(
    <CandidateBar candidates={candidates} onPick={onPick} onClose={onClose} />,
  );
  return { ...view, onPick, onClose };
}

function options(): HTMLElement[] {
  return screen.queryAllByRole("option");
}

function optionParts(option: HTMLElement): string[] {
  return Array.from(option.querySelectorAll("span")).map(
    (span) => span.textContent ?? "",
  );
}

function selectedIndex(): number {
  return options().findIndex(
    (option) => option.getAttribute("aria-selected") === "true",
  );
}

function press(key: string, init: KeyboardEventInit = {}): void {
  fireEvent.keyDown(document.body, { key, ...init });
}

describe("CandidateBar · 静态边界（T-M2-05 不做什么）", () => {
  it("源码不自行排序 / 不解析输入 / 不自建会话 / 不绕过门面", () => {
    const src = readFileSync(
      join(process.cwd(), "src/features/input/candidate-bar.tsx"),
      "utf8",
    );
    for (const forbidden of [
      "useImeSession",
      "parseRapidInput",
      "parseJianziText",
      "DEFAULT_KEYBOARD",
      '"@/lib/ime"',
      '"@/lib/taiyin-wasm"',
      '"@/lib/jianzi"',
      "taiyin-wasm",
      ".sort(",
      ".toSorted(",
      "sort(",
    ]) {
      expect(src.includes(forbidden), `源码不应出现 ${forbidden}`).toBe(false);
    }
  });
});

describe("CandidateBar · 渲染与空列表", () => {
  it("空列表不渲染任何 DOM，也不抢 Esc", () => {
    const { container, onClose } = renderBar([]);
    expect(container.firstChild).toBeNull();
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.queryAllByRole("option")).toEqual([]);

    press("Escape");
    press("ArrowDown");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("渲染 label + 槽位，按传入顺序原样展示（不按 rank 重排）", () => {
    const scrambled = [
      makeCandidate({ slot: "rightAction", value: "乇", label: "托", rank: 5 }),
      makeCandidate({ slot: "stringNumber", value: "三", label: "三", rank: 0 }),
      makeCandidate({ slot: "leftFinger", value: "大", label: "大", rank: 2 }),
    ];
    renderBar(scrambled);

    expect(screen.getByRole("listbox", { name: "输入候选" })).toBeTruthy();
    expect(screen.getByText("↑↓ 选择 · 回车确认 · Esc 关闭")).toBeTruthy();
    expect(options().map(optionParts)).toEqual([
      ["托", "右手"],
      ["三", "弦序"],
      ["大", "左手"],
    ]);
    expect(options().map((option) => option.getAttribute("aria-label"))).toEqual([
      "托 · 右手",
      "三 · 弦序",
      "大 · 左手",
    ]);
    expect(options().map((option) => option.getAttribute("aria-selected"))).toEqual([
      "true",
      "false",
      "false",
    ]);
    expect(options().map((option) => option.getAttribute("data-slot"))).toEqual([
      "rightAction",
      "stringNumber",
      "leftFinger",
    ]);
    expect(options().map((option) => option.getAttribute("data-value"))).toEqual([
      "乇",
      "三",
      "大",
    ]);
  });

  it("英文界面：aria 与快捷提示走英文词条，候选仍显示核心 label + 槽位", () => {
    act(() => setLocale("en"));
    renderBar([GOU]);

    expect(screen.getByRole("listbox", { name: "Input candidates" })).toBeTruthy();
    expect(screen.getByText("↑↓ select · Enter confirm · Esc close")).toBeTruthy();
    expect(optionParts(options()[0])).toEqual(["勾", "右手"]);
    expect(options()[0].getAttribute("aria-label")).toBe("勾 · 右手");
  });
});

describe("CandidateBar · 键盘与点击", () => {
  it("上下键移动高亮，到边界夹紧不循环", () => {
    renderBar([GOU, MO, TUO]);
    expect(selectedIndex()).toBe(0);

    press("ArrowDown");
    expect(selectedIndex()).toBe(1);
    press("ArrowDown");
    expect(selectedIndex()).toBe(2);
    press("ArrowDown");
    expect(selectedIndex()).toBe(2);

    press("ArrowUp");
    expect(selectedIndex()).toBe(1);
    press("ArrowUp");
    expect(selectedIndex()).toBe(0);
    press("ArrowUp");
    expect(selectedIndex()).toBe(0);
  });

  it("回车确认当前高亮候选：默认第一项，移动后选第二项，不关闭候选栏", () => {
    const { onPick, onClose } = renderBar([GOU, MO, TUO]);

    press("Enter");
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenLastCalledWith(GOU);

    press("ArrowDown");
    press("Enter");
    expect(onPick).toHaveBeenCalledTimes(2);
    expect(onPick).toHaveBeenLastCalledWith(MO);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("Esc 关闭候选栏，不误选当前候选", () => {
    const { onPick, onClose } = renderBar([GOU, MO]);
    press("Escape");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onPick).not.toHaveBeenCalled();
  });

  it("点击候选项直接选中该项，不依赖当前高亮", () => {
    const { onPick, onClose } = renderBar([GOU, MO, TUO]);
    expect(selectedIndex()).toBe(0);

    fireEvent.click(options()[2]);
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith(TUO);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("带修饰键或输入法组合态的按键全部放行", () => {
    const { onPick, onClose } = renderBar([GOU, MO]);

    const ignored: KeyboardEventInit[] = [
      { key: "Enter", ctrlKey: true },
      { key: "Enter", metaKey: true },
      { key: "Enter", altKey: true },
      { key: "Enter", isComposing: true },
      { key: "ArrowDown", ctrlKey: true },
      { key: "Escape", ctrlKey: true },
    ];
    for (const init of ignored) {
      press(init.key as string, init);
    }

    expect(selectedIndex()).toBe(0);
    expect(onPick).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("捕获阶段拦截导航键并阻止默认行为，普通字母照常冒泡", () => {
    const bubble = vi.fn();
    window.addEventListener("keydown", bubble);
    const { onClose } = renderBar([GOU, MO]);

    const nav = new KeyboardEvent("keydown", {
      key: "ArrowDown",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      document.body.dispatchEvent(nav);
    });
    expect(nav.defaultPrevented).toBe(true);
    expect(bubble).not.toHaveBeenCalled();
    expect(selectedIndex()).toBe(1);

    press("a");
    expect(bubble).toHaveBeenCalledTimes(1);

    const esc = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      document.body.dispatchEvent(esc);
    });
    expect(esc.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(bubble).toHaveBeenCalledTimes(1);

    window.removeEventListener("keydown", bubble);
  });

  it("候选内容变化时回到第一项；相同内容重渲染保留高亮", () => {
    const onPick = vi.fn();
    const onClose = vi.fn();
    const { rerender } = render(
      <CandidateBar
        candidates={[GOU, MO, TUO]}
        onPick={onPick}
        onClose={onClose}
      />,
    );

    press("ArrowDown");
    expect(selectedIndex()).toBe(1);

    // 同内容新数组：不是候选变化，高亮应留在第二项
    rerender(
      <CandidateBar
        candidates={[{ ...GOU }, { ...MO }, { ...TUO }]}
        onPick={onPick}
        onClose={onClose}
      />,
    );
    expect(selectedIndex()).toBe(1);

    // 换成另一组候选：回到 rank 0（第一项）
    rerender(
      <CandidateBar
        candidates={[TUO, GOU]}
        onPick={onPick}
        onClose={onClose}
      />,
    );
    expect(selectedIndex()).toBe(0);
    expect(optionParts(options()[0])).toEqual(["托", "右手"]);

    // 清空再出现新候选：同样回到第一项
    rerender(
      <CandidateBar candidates={[]} onPick={onPick} onClose={onClose} />,
    );
    expect(screen.queryByRole("listbox")).toBeNull();
    rerender(
      <CandidateBar
        candidates={[MO, GOU]}
        onPick={onPick}
        onClose={onClose}
      />,
    );
    expect(selectedIndex()).toBe(0);
    expect(optionParts(options()[0])).toEqual(["抹", "右手"]);
  });

  it("卸载后移除键盘监听", () => {
    const { onClose, unmount } = renderBar([GOU, MO]);
    unmount();
    press("Escape");
    press("ArrowDown");
    expect(onClose).not.toHaveBeenCalled();
  });
});

/** 真会话联动夹具：候选由钩子查核心，选中时宿主发 SetSlot。 */
function CandidateHarness({
  initialPrefix,
  prepareXian = false,
}: {
  initialPrefix: string;
  prepareXian?: boolean;
}) {
  const { snapshot, dispatch, candidates } = useImeSession({
    onCommit: () => {},
  });
  const [prefix, setPrefix] = useState(initialPrefix);
  const list = candidates(prefix);

  return (
    <div>
      <output data-testid="ime-state">
        {JSON.stringify(snapshot?.state ?? null)}
      </output>
      {prepareXian && (
        <button
          type="button"
          onClick={() => {
            dispatch({ type: "SetSlot", slot: "rightAction", value: "勹" });
            setPrefix("xian");
          }}
        >
          准备弦序候选
        </button>
      )}
      <CandidateBar
        candidates={list}
        onPick={(candidate) => {
          dispatch({
            type: "SetSlot",
            slot: candidate.slot,
            value: candidate.value,
          });
          setPrefix("");
        }}
        onClose={() => setPrefix("")}
      />
    </div>
  );
}

function imeState(): Record<string, unknown> {
  return JSON.parse(screen.getByTestId("ime-state").textContent ?? "{}");
}

describe("CandidateBar + useImeSession · 真 WASM 联动", () => {
  it("gou 候选显示勾 / 右手，点击后宿主发 SetSlot 落槽为字形 勹 并收起候选栏", () => {
    render(<CandidateHarness initialPrefix="gou" />);

    const option = screen.getByRole("option", { name: "勾 · 右手" });
    expect(optionParts(option)).toEqual(["勾", "右手"]);
    expect(option.getAttribute("data-slot")).toBe("rightAction");
    expect(option.getAttribute("data-value")).toBe("勹");

    fireEvent.click(option);

    expect(screen.queryByRole("listbox")).toBeNull();
    const state = imeState();
    expect(state.rightAction).toBe("勹");
    expect(state.stringNumber).toBeNull();
  });

  it("xian 候选保持核心顺序 一…七；上下键移动后回车把第三项「三」交给 SetSlot 落弦序", () => {
    render(<CandidateHarness initialPrefix="" prepareXian />);

    fireEvent.click(screen.getByRole("button", { name: "准备弦序候选" }));
    expect(screen.queryByRole("listbox")).not.toBeNull();

    expect(options().map(optionParts)).toEqual([
      ["一", "弦序"],
      ["二", "弦序"],
      ["三", "弦序"],
      ["四", "弦序"],
      ["五", "弦序"],
      ["六", "弦序"],
      ["七", "弦序"],
    ]);
    expect(selectedIndex()).toBe(0);

    press("ArrowDown");
    press("ArrowDown");
    expect(selectedIndex()).toBe(2);

    press("Enter");

    expect(screen.queryByRole("listbox")).toBeNull();
    const state = imeState();
    expect(state.rightAction).toBe("勹");
    expect(state.stringNumber).toBe("三");
  });

  it("Esc 只收起候选栏，不改会话已填槽位", () => {
    render(<CandidateHarness initialPrefix="gou" />);
    expect(imeState().rightAction).toBeNull();

    press("Escape");

    expect(screen.queryByRole("listbox")).toBeNull();
    expect(imeState().rightAction).toBeNull();
  });
});
