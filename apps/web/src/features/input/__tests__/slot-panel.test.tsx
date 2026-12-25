/**
 * @vitest-environment jsdom
 *
 * `SlotPanel` 点选面板（T-M2-04）测试 —— 受控渲染 / 命令翻译 + 真 WASM 会话联动。
 *
 * 1. 受控单测：喂 `snapshot` / `issues` / `onCommand` spy，断言面板只做
 *    「配置 + 快照 → 分区按钮」「点选 → SetSlot / ClearSlot」的翻译，
 *    不本地判缺件、不改别的槽、不绕过门面。
 * 2. 联动测试：接真实 `useImeSession` + 真 WASM，验证点选值（字形「勹」）
 *    被核心接受、缺件提示随 issues 消失、切音色时清理发生在核心而不是面板。
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadRealWasm } from "@/lib/__tests__/load-wasm";
import { setLocale } from "@/lib/i18n/locale";
import { SlotPanel, MissingFields, type SlotPanelProps } from "../slot-panel";
import { useImeSession } from "../use-ime-session";
import { ime } from "@/lib/client";

type Snapshot = NonNullable<SlotPanelProps["snapshot"]>;
type Issue = NonNullable<SlotPanelProps["issues"]>[number];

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

function makeIssue(
  partial: Partial<Issue> & Pick<Issue, "id" | "level" | "messageKey">,
): Issue {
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

function renderPanel(props: Partial<SlotPanelProps> = {}) {
  const onCommand = vi.fn(props.onCommand);
  return {
    onCommand,
    ...render(
      <SlotPanel
        snapshot={
          props.snapshot === undefined ? makeSnapshot() : props.snapshot
        }
        onCommand={onCommand}
        toneType={props.toneType}
        issues={props.issues}
      />,
    ),
  };
}

function headingTexts(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll("p")).map(
    (p) => p.textContent ?? "",
  );
}

function button(name: string): HTMLButtonElement {
  return screen.getByRole("button", { name }) as HTMLButtonElement;
}

describe("SlotPanel · 静态边界（T-M2-04 不做什么）", () => {
  it("源码不本地判缺件 / 不留选中态 / 不内置旧配置表 / 不绕过门面", () => {
    const src = readFileSync(
      join(process.cwd(), "src/features/input/slot-panel.tsx"),
      "utf8",
    );
    for (const forbidden of [
      "useState",
      "isComplete",
      "DEFAULT_KEYBOARD",
      "parseRapidInput",
      "parseJianziText",
      '"@/lib/jianzi"',
      '"@/lib/taiyin-wasm"',
      '"@/lib/ime"',
      "taiyin-wasm",
    ]) {
      expect(src.includes(forbidden), `源码不应出现 ${forbidden}`).toBe(false);
    }
  });
});

describe("SlotPanel · 按音色渲染允许槽（配置驱动）", () => {
  it("散音只显示结构记号 / 右手 / 弦序；左手指法区一概不出现", () => {
    const { container } = renderPanel({
      snapshot: makeSnapshot({ toneType: "散" }),
      issues: [],
    });
    expect(headingTexts(container)).toEqual(["结构记号", "右手", "弦序"]);
    expect(screen.queryByRole("button", { name: /^左手 · / })).toBeNull();
    expect(screen.queryByRole("button", { name: /^徽位 · / })).toBeNull();
    expect(screen.queryByRole("button", { name: "无" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^走手音 · / })).toBeNull();
    expect(screen.queryByRole("button", { name: /^弹法 · / })).toBeNull();
    expect(screen.queryByRole("button", { name: /^吟猱 · / })).toBeNull();
  });

  it("泛音显示左手 / 徽位 / 分，但不显示装饰记号三组", () => {
    const { container } = renderPanel({
      snapshot: makeSnapshot({ toneType: "泛" }),
      issues: [],
    });
    expect(headingTexts(container)).toEqual([
      "左手",
      "徽位",
      "分",
      "结构记号",
      "右手",
      "弦序",
    ]);
    expect(screen.queryByRole("button", { name: /^走手音 · / })).toBeNull();
    expect(screen.queryByRole("button", { name: /^弹法 · / })).toBeNull();
    expect(screen.queryByRole("button", { name: /^吟猱 · / })).toBeNull();
    expect(button("无")).toBeTruthy();
  });

  it("按音显示完整槽链，装饰记号按旧界面拆成走手音 / 弹法 / 吟猱三组", () => {
    const { container } = renderPanel({
      snapshot: makeSnapshot({ toneType: "按" }),
      issues: [],
    });
    expect(headingTexts(container)).toEqual([
      "左手",
      "徽位",
      "分",
      "走手音",
      "弹法",
      "吟猱",
      "结构记号",
      "右手",
      "弦序",
    ]);
    expect(screen.getByRole("button", { name: "走手音 · 绰" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "走手音 · 注" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "弹法 · 急" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "吟猱 · 吟" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "吟猱 · 绰吟" })).toBeTruthy();
    // 分组互斥：走手音组不带「急」，弹法组只有「急」
    const walk = container.querySelectorAll(
      'button[aria-label^="走手音 · "]',
    );
    expect(Array.from(walk).map((b) => b.textContent)).toEqual(["绰", "注"]);
    const urgent = container.querySelectorAll(
      'button[aria-label^="弹法 · "]',
    );
    expect(Array.from(urgent).map((b) => b.textContent)).toEqual(["急"]);
  });

  it("右手按钮：值来自核心字形，双行标注读音；无障碍名与 title 保持旧文案", () => {
    renderPanel({ snapshot: makeSnapshot({ toneType: "散" }), issues: [] });

    const gou = button("右手 · 勾");
    expect(gou.textContent).toContain("勹");
    expect(gou.textContent).toContain("勾");
    expect(gou.title).toBe("勹 · 勾（右手）");

    const compound = button("右手 · 抹挑");
    expect(compound.textContent).toBe("抹挑");
    expect(compound.title).toBe("抹挑（右手）");

    // 值是字形「勹」，不是读音「勾」
    expect(screen.queryByRole("button", { name: "右手 · 勹" })).toBeNull();
  });

  it("snapshot 为 null 时按 toneType prop 回退渲染（未就绪仍能点选），未知音色不崩", () => {
    const { container, rerender, onCommand } = renderPanel({
      snapshot: null,
      toneType: "按",
      issues: [],
    });
    expect(headingTexts(container)).toContain("左手");
    expect(headingTexts(container)).toContain("走手音");
    expect(button("左手 · 大").getAttribute("aria-pressed")).toBe("false");

    // 快照为空时点选仍发命令（交给钩子排队）
    fireEvent.click(button("左手 · 大"));
    expect(onCommand).toHaveBeenCalledWith({
      type: "SetSlot",
      slot: "leftFinger",
      value: "大",
    });

    // 未给 toneType 时回退散音；未知音色只渲染空面板
    rerender(<SlotPanel snapshot={null} onCommand={onCommand} issues={[]} />);
    expect(headingTexts(container)).toEqual(["结构记号", "右手", "弦序"]);

    rerender(
      <SlotPanel snapshot={null} toneType="未知音色" onCommand={onCommand} issues={[]} />,
    );
    expect(container.textContent).toBe("");
  });

  it("音色优先级：快照音色压过 toneType；快照 toneType 为 null 时回退 toneType", () => {
    const { container, rerender, onCommand } = renderPanel({
      snapshot: makeSnapshot({ toneType: "散" }),
      toneType: "按",
      issues: [],
    });
    // snapshot 说散就是散，不被 prop 的「按」带出左手区
    expect(headingTexts(container)).toEqual(["结构记号", "右手", "弦序"]);

    rerender(
      <SlotPanel
        snapshot={makeSnapshot({ toneType: null }, { toneType: null })}
        toneType="泛"
        onCommand={onCommand}
        issues={[]}
      />,
    );
    expect(headingTexts(container)).toEqual([
      "左手",
      "徽位",
      "分",
      "结构记号",
      "右手",
      "弦序",
    ]);
  });
});

describe("SlotPanel · 高亮只由快照派生", () => {
  it("已填槽对应按钮高亮；快照变化立即改高亮，不保留本地选中态", () => {
    const snap = makeSnapshot(
      { toneType: "按" },
      { toneType: "按", leftFinger: "大", hui: "九", slide: "绰吟", rightAction: "勹" },
    );
    const { rerender, onCommand } = renderPanel({ snapshot: snap, issues: [] });

    expect(button("左手 · 大").getAttribute("aria-pressed")).toBe("true");
    expect(button("左手 · 夕").getAttribute("aria-pressed")).toBe("false");
    expect(button("徽位 · 九").getAttribute("aria-pressed")).toBe("true");
    expect(button("吟猱 · 绰吟").getAttribute("aria-pressed")).toBe("true");
    expect(button("右手 · 勾").getAttribute("aria-pressed")).toBe("true");
    expect(button("右手 · 抹").getAttribute("aria-pressed")).toBe("false");
    // 点选不改本地高亮：只有外部快照变化才改
    fireEvent.click(button("左手 · 夕"));
    expect(button("左手 · 大").getAttribute("aria-pressed")).toBe("true");
    expect(button("左手 · 夕").getAttribute("aria-pressed")).toBe("false");

    const next = makeSnapshot(
      { toneType: "按" },
      { ...snap.state, leftFinger: "夕", slide: null, rightAction: "木" },
    );
    rerender(
      <SlotPanel snapshot={next} issues={[]} onCommand={vi.fn()} />,
    );
    expect(button("左手 · 大").getAttribute("aria-pressed")).toBe("false");
    expect(button("左手 · 夕").getAttribute("aria-pressed")).toBe("true");
    expect(button("吟猱 · 绰吟").getAttribute("aria-pressed")).toBe("false");
    expect(button("右手 · 抹").getAttribute("aria-pressed")).toBe("true");
    expect(button("右手 · 勾").getAttribute("aria-pressed")).toBe("false");

    // 空快照不假装高亮
    rerender(<SlotPanel snapshot={null} toneType="按" issues={[]} onCommand={vi.fn()} />);
    expect(button("左手 · 夕").getAttribute("aria-pressed")).toBe("false");
    expect(onCommand).toHaveBeenCalledTimes(1);
  });

  it("分位「无」按钮：未选时高亮；选了分位后让位给对应选项", () => {
    const { rerender, onCommand } = renderPanel({
      snapshot: makeSnapshot({ toneType: "按" }),
      issues: [],
    });
    expect(button("无").getAttribute("aria-pressed")).toBe("true");

    rerender(
      <SlotPanel
        snapshot={makeSnapshot({ toneType: "按" }, { toneType: "按", fen: "五分" })}
        onCommand={onCommand}
        issues={[]}
      />,
    );
    expect(button("无").getAttribute("aria-pressed")).toBe("false");
    expect(button("分 · 五分").getAttribute("aria-pressed")).toBe("true");
  });
});

describe("SlotPanel · 点选命令翻译", () => {
  it("点未选值只发一条 SetSlot，值是核心允许的字形/记号，不顺带清别的槽", () => {
    const snap = makeSnapshot(
      { toneType: "按" },
      { toneType: "按", leftFinger: "大", hui: "九", rightAction: "勹" },
    );
    const { onCommand } = renderPanel({ snapshot: snap, issues: [] });

    fireEvent.click(button("右手 · 抹"));
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledWith({
      type: "SetSlot",
      slot: "rightAction",
      value: "木",
    });

    onCommand.mockClear();
    fireEvent.click(button("走手音 · 绰"));
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledWith({
      type: "SetSlot",
      slot: "slide",
      value: "绰",
    });

    onCommand.mockClear();
    fireEvent.click(button("吟猱 · 绰吟"));
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledWith({
      type: "SetSlot",
      slot: "slide",
      value: "绰吟",
    });

    onCommand.mockClear();
    fireEvent.click(button("弦序 · 四"));
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledWith({
      type: "SetSlot",
      slot: "stringNumber",
      value: "四",
    });

    onCommand.mockClear();
    fireEvent.click(button("结构记号 · 少息"));
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledWith({
      type: "SetSlot",
      slot: "structureMark",
      value: "少息",
    });
  });

  it("再点已选值发 ClearSlot（清理在核心），不自行改本地状态", () => {
    const snap = makeSnapshot(
      { toneType: "按" },
      { toneType: "按", leftFinger: "大", slide: "急" },
    );
    const { onCommand } = renderPanel({ snapshot: snap, issues: [] });

    fireEvent.click(button("左手 · 大"));
    expect(onCommand).toHaveBeenLastCalledWith({
      type: "ClearSlot",
      slot: "leftFinger",
    });

    fireEvent.click(button("弹法 · 急"));
    expect(onCommand).toHaveBeenLastCalledWith({
      type: "ClearSlot",
      slot: "slide",
    });
    expect(onCommand).toHaveBeenCalledTimes(2);
  });

  it("分位点「无」发 ClearSlot(fen)，即使当前没选也走同一条命令", () => {
    const { onCommand, rerender } = renderPanel({
      snapshot: makeSnapshot({ toneType: "按" }),
      issues: [],
    });
    fireEvent.click(button("无"));
    expect(onCommand).toHaveBeenLastCalledWith({
      type: "ClearSlot",
      slot: "fen",
    });

    onCommand.mockClear();
    rerender(
      <SlotPanel
        snapshot={makeSnapshot({ toneType: "按" }, { toneType: "按", fen: "半" })}
        onCommand={onCommand}
        issues={[]}
      />,
    );
    fireEvent.click(button("无"));
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenLastCalledWith({
      type: "ClearSlot",
      slot: "fen",
    });
  });

  it("切音色不由面板处理：面板不渲染音色/节奏按钮，也不发 SetTone", () => {
    const { onCommand } = renderPanel({
      snapshot: makeSnapshot({ toneType: "散" }),
      issues: [],
    });
    expect(screen.queryByRole("button", { name: /^音色 · / })).toBeNull();
    expect(screen.queryByRole("button", { name: /^节奏 · / })).toBeNull();
    fireEvent.click(button("右手 · 勾"));
    expect(onCommand).toHaveBeenCalledWith({
      type: "SetSlot",
      slot: "rightAction",
      value: "勹",
    });
  });
});

describe("MissingFields · 只读核心 issues + i18n", () => {
  it("Block 的 message_key 走词条，missing 槽键映射到可见分区名", () => {
    const issues = [
      makeIssue({
        id: "C-COMPLETE-FAN-AN",
        level: "Block",
        messageKey: "ime.issue.completeFanAn",
        params: { missing: "leftFinger,hui,rightAction,stringNumber" },
      }),
    ];
    render(<MissingFields issues={issues} />);
    expect(
      screen.getByText("这个谱字还缺部件，请补齐后再入谱。"),
    ).toBeTruthy();
    expect(
      screen.getByText("还需要：点下面的「左手」、「徽位」、「右手」、「弦序」"),
    ).toBeTruthy();
  });

  it("散音缺件：提示指向「右手」「弦序」两个可见分区", () => {
    const issues = [
      makeIssue({
        id: "C-COMPLETE-SAN",
        level: "Block",
        messageKey: "ime.issue.completeSan",
        params: { missing: "rightAction,stringNumber" },
      }),
    ];
    render(
      <SlotPanel
        snapshot={makeSnapshot({ toneType: "散" })}
        issues={issues}
        onCommand={vi.fn()}
      />,
    );
    expect(screen.getByText("散音还缺部件，请补齐右手与弦序。")).toBeTruthy();
    expect(screen.getByText("还需要：点下面的「右手」、「弦序」")).toBeTruthy();
  });

  it("缺件参数里的分/装饰映射到屏幕分区名「分」「走手音」，未知槽键原样兜底", () => {
    const issues = [
      makeIssue({
        id: "C-FUTURE",
        level: "Block",
        messageKey: "ime.issue.completeFanAn",
        params: { missing: "fen,slide,futureSlot" },
      }),
    ];
    render(<MissingFields issues={issues} />);
    expect(
      screen.getByText("还需要：点下面的「分」、「走手音」、「futureSlot」"),
    ).toBeTruthy();
  });

  it("Block 无 missing 参数时只显示 message_key 词条；Warn 级不显示", () => {
    const { container, rerender } = render(
      <MissingFields
        issues={[
          makeIssue({
            id: "C-SLIDE-ONLY-AN",
            level: "Block",
            messageKey: "ime.issue.slideOnlyAn",
          }),
        ]}
      />,
    );
    expect(
      screen.getByText("装饰记号只在按音上成立，散音或泛音请去掉装饰。"),
    ).toBeTruthy();
    expect(container.textContent).not.toContain("还需要");

    rerender(
      <MissingFields
        issues={[
          makeIssue({
            id: "C-HUI-13-FEN",
            level: "Warn",
            messageKey: "ime.issue.hui13Fen",
          }),
        ]}
      />,
    );
    expect(container.textContent).toBe("");
  });

  it("没有 issues 时不显示提示；多条 Block 各自翻译", () => {
    const { container, rerender } = render(
      <SlotPanel
        snapshot={makeSnapshot({ toneType: "散" })}
        onCommand={vi.fn()}
      />,
    );
    expect(container.textContent).not.toContain("还需要");

    rerender(
      <MissingFields
        issues={[
          makeIssue({
            id: "C-COMPLETE-SAN",
            level: "Block",
            messageKey: "ime.issue.completeSan",
            params: { missing: "rightAction" },
          }),
          makeIssue({
            id: "C-SLIDE-ONLY-AN",
            level: "Block",
            messageKey: "ime.issue.slideOnlyAn",
          }),
        ]}
      />,
    );
    expect(screen.getByText("还需要：点下面的「右手」")).toBeTruthy();
    expect(
      screen.getByText("装饰记号只在按音上成立，散音或泛音请去掉装饰。"),
    ).toBeTruthy();
  });

  it("英文界面下 message_key 与 needSections 都走英文词条", () => {
    act(() => setLocale("en"));
    render(
      <MissingFields
        issues={[
          makeIssue({
            id: "C-COMPLETE-SAN",
            level: "Block",
            messageKey: "ime.issue.completeSan",
            params: { missing: "rightAction,stringNumber" },
          }),
        ]}
      />,
    );
    expect(
      screen.getByText(
        "Open-string note still needs parts; fill right hand and string.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("Still needed: tap 「右手」、「弦序」 below"),
    ).toBeTruthy();
  });
});

/** 真会话联动夹具：SlotPanel + useImeSession，外部按钮切音色。 */
function PanelHarness({ onCommandSpy }: { onCommandSpy: (command: ime.ImeCommand) => void }) {
  const { snapshot, issues, dispatch } = useImeSession({
    onCommit: () => {},
  });
  return (
    <>
      <SlotPanel
        snapshot={snapshot}
        issues={issues}
        toneType="散"
        onCommand={(command) => {
          onCommandSpy(command);
          dispatch(command);
        }}
      />
      <button
        type="button"
        onClick={() => dispatch({ type: "SetTone", toneType: "按" })}
      >
        切按
      </button>
      <button
        type="button"
        onClick={() => dispatch({ type: "SetTone", toneType: "散" })}
      >
        切散
      </button>
    </>
  );
}

describe("SlotPanel + useImeSession · 真 WASM 联动", () => {
  it("点选字形值被核心接受、缺件提示随 issues 收敛、切音色清理发生在核心", () => {
    const onCommandSpy = vi.fn();
    render(<PanelHarness onCommandSpy={onCommandSpy} />);

    // 初始散音：缺右手与弦序，面板只给散音允许的槽
    expect(
      screen.getByText("还需要：点下面的「右手」、「弦序」"),
    ).toBeTruthy();
    expect(screen.queryByText("左手")).toBeNull();

    // 点「勾」（值是字形 勹）→ 核心接受，高亮改由新快照派生
    fireEvent.click(button("右手 · 勾"));
    expect(onCommandSpy).toHaveBeenLastCalledWith({
      type: "SetSlot",
      slot: "rightAction",
      value: "勹",
    });
    expect(button("右手 · 勾").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("还需要：点下面的「弦序」")).toBeTruthy();

    fireEvent.click(button("弦序 · 四"));
    expect(button("弦序 · 四").getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByText(/还需要：点下面的/)).toBeNull();

    // 切按音：核心保留允许的右手/弦序，并露出左手等新槽；缺件重算为左手与徽位
    fireEvent.click(screen.getByRole("button", { name: "切按" }));
    expect(screen.getByText("左手")).toBeTruthy();
    expect(screen.getByText("走手音")).toBeTruthy();
    expect(button("右手 · 勾").getAttribute("aria-pressed")).toBe("true");
    expect(button("弦序 · 四").getAttribute("aria-pressed")).toBe("true");
    expect(
      screen.getByText("还需要：点下面的「左手」、「徽位」"),
    ).toBeTruthy();

    fireEvent.click(button("左手 · 大"));
    fireEvent.click(button("徽位 · 九"));
    expect(button("左手 · 大").getAttribute("aria-pressed")).toBe("true");
    expect(button("徽位 · 九").getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByText(/还需要：点下面的/)).toBeNull();

    // 切回散音：核心清掉左手/徽位等不允许槽，面板只是按新快照收起分区
    fireEvent.click(screen.getByRole("button", { name: "切散" }));
    expect(screen.queryByText("左手")).toBeNull();
    expect(screen.queryByText("徽位")).toBeNull();
    expect(button("右手 · 勾").getAttribute("aria-pressed")).toBe("true");
    expect(button("弦序 · 四").getAttribute("aria-pressed")).toBe("true");

    // 再点已选右手：发 ClearSlot 交核心清空，缺件提示随之回来
    fireEvent.click(button("右手 · 勾"));
    expect(onCommandSpy).toHaveBeenLastCalledWith({
      type: "ClearSlot",
      slot: "rightAction",
    });
    expect(button("右手 · 勾").getAttribute("aria-pressed")).toBe("false");
    expect(
      screen.getByText("还需要：点下面的「右手」"),
    ).toBeTruthy();
  });

  it("按音下装饰三组互斥：点「急」后快照高亮只在弹法组，切到「绰吟」后迁到吟猱组", () => {
    render(
      <PanelHarness onCommandSpy={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "切按" }));
    fireEvent.click(button("弹法 · 急"));
    expect(button("弹法 · 急").getAttribute("aria-pressed")).toBe("true");
    expect(button("走手音 · 绰").getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(button("吟猱 · 绰吟"));
    expect(button("弹法 · 急").getAttribute("aria-pressed")).toBe("false");
    expect(button("吟猱 · 绰吟").getAttribute("aria-pressed")).toBe("true");
    expect(button("走手音 · 绰").getAttribute("aria-pressed")).toBe("false");
  });
});
