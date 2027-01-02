/**
 * @vitest-environment jsdom
 *
 * `ImeKeyboard` 容器（T-M2-06）测试 —— 四入口共用会话 + 编辑替换 + 降级排队。
 *
 * 1. 静态边界：容器不越过门面，不本地解析 / 判完整，页面只换装配。
 * 2. 真 WASM 行为：点选 / 汉字 / 缩写 / 拼音候选共用一份会话；编辑替换用
 *    显式 `EditFrom`（不 remount、保留原 id 与附加字段）；离开编辑后新音不复用旧 id。
 * 3. 未就绪降级：通过 `@/lib/taiyin-wasm` 闸门让命令排队，就绪后重放并提交。
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act, waitFor } from "@testing-library/react";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { loadRealWasm } from "@/lib/__tests__/load-wasm";
import { setLocale } from "@/lib/i18n/locale";
import { __resetCustomJianziForTests } from "@/lib/custom-jianzi";
import type { NoteColumn } from "@/lib/types";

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

import { ImeKeyboard } from "../ime-keyboard";

beforeAll(async () => {
  await loadRealWasm();
});

beforeEach(() => {
  gate.mode = "ready";
  act(() => setLocale("zh"));
  act(() => {
    window.localStorage.clear();
    __resetCustomJianziForTests();
  });
});

afterEach(() => {
  cleanup();
  gate.mode = "ready";
  act(() => setLocale("zh"));
  act(() => {
    window.localStorage.clear();
    __resetCustomJianziForTests();
  });
});

function input(): HTMLInputElement {
  return screen.getByRole("textbox", { name: "减字输入" }) as HTMLInputElement;
}

function confirmButton(): HTMLButtonElement {
  return screen.getByRole("button", {
    name: /^(确认|更新)$/,
  }) as HTMLButtonElement;
}

function panelDetails(container: HTMLElement): HTMLDetailsElement {
  const details = Array.from(container.querySelectorAll("details")).find(
    (item) => item.querySelector("summary")?.textContent?.includes("按部件点选"),
  );
  if (!details) throw new Error("未找到部件面板 details");
  return details;
}

function button(name: string): HTMLButtonElement {
  return screen.getByRole("button", { name }) as HTMLButtonElement;
}

function pick(name: string): void {
  fireEvent.click(button(name));
}

function noteAt(onAppend: ReturnType<typeof vi.fn>, index = 0): NoteColumn {
  return onAppend.mock.calls[index][0] as NoteColumn;
}

function makeEditingNote(overrides: Partial<NoteColumn> = {}): NoteColumn {
  return {
    id: "fixed-id",
    jianpuNumber: "5",
    jianpuOctave: ",",
    jianpuDot: true,
    duration: "八分",
    jianzi: {
      toneType: "散",
      rhythmMode: "板",
      leftFinger: null,
      hui: null,
      fen: null,
      slide: null,
      rightAction: "勹",
      stringNumber: "五",
    },
    lyric: "咏",
    ...overrides,
  };
}

describe("ImeKeyboard · 静态边界（T-M2-06 不做什么）", () => {
  it("容器不直连绑定层、不本地解析/判完整，页面只换 import 与装配", () => {
    const src = readFileSync(
      join(process.cwd(), "src/features/input/ime-keyboard.tsx"),
      "utf8",
    );
    for (const forbidden of [
      "parseRapidInput",
      "parseJianziText",
      "isComplete",
      "DEFAULT_KEYBOARD",
      "RAPID_SLOTS_BY_TONE",
      "handleSelect",
      "autoFocus",
      '"@/lib/jianzi"',
      '"@/lib/taiyin-wasm"',
      '"@/lib/ime"',
      '"@/lib/jianzi-rapid"',
      '"@/components/jianzipu-keyboard"',
      ".sort(",
    ]) {
      expect(src.includes(forbidden), `源码不应出现 ${forbidden}`).toBe(false);
    }

    const page = readFileSync(join(process.cwd(), "src/app/page.tsx"), "utf8");
    expect(page).toContain(
      'import { ScoreWorkbench } from "@/features/workbench/score-workbench";',
    );
    expect(page).not.toContain("JianzipuKeyboard");

    // M4 分层收口后工作台从 page.tsx 抽到 features/workbench；
    // 「页面必须装配输入法键盘」的守门对象跟着搬到 ScoreWorkbench。
    const workbench = readFileSync(
      join(process.cwd(), "src/features/workbench/score-workbench.tsx"),
      "utf8",
    );
    expect(workbench).toContain(
      'import { ImeKeyboard } from "@/features/input/ime-keyboard";',
    );
    expect(workbench).not.toContain("JianzipuKeyboard");
    expect(workbench).not.toContain('key={editingIndex ?? "default"}');
  });

  it("旧键盘 jianzipu-keyboard.tsx 已删除，生产源码无残留引用（T-M2-07）", () => {
    const legacyFile = join(process.cwd(), "src/components/jianzipu-keyboard.tsx");
    expect(existsSync(legacyFile), "旧键盘组件文件应已删除").toBe(false);

    const srcRoot = join(process.cwd(), "src");
    const files = readdirSync(srcRoot, { recursive: true })
      .map((entry) => String(entry))
      .filter(
        (rel) =>
          /\.(ts|tsx)$/.test(rel) &&
          !rel.includes("__tests__") &&
          !rel.includes(".test."),
      );
    const offenders = files.filter((rel) => {
      const text = readFileSync(join(srcRoot, rel), "utf8");
      return text.includes("jianzipu-keyboard") || text.includes("JianzipuKeyboard");
    });
    expect(offenders, `生产源码仍引用旧键盘：${offenders.join(", ")}`).toEqual([]);
  });
});

describe("ImeKeyboard · 点选与提交（真 WASM）", () => {
  it("点选补齐前确认禁用；补齐右手/弦序后确认产出完整 NoteColumn 并复位", () => {
    const onAppend = vi.fn();
    const { container } = render(<ImeKeyboard onAppend={onAppend} />);

    expect(confirmButton().textContent).toBe("确认");
    expect(confirmButton().disabled).toBe(true);
    expect(container.textContent).toContain("还需要：点下面的");
    expect(container.textContent).toContain("「右手」");
    expect(container.textContent).toContain("「弦序」");

    pick("弦序 · 四");
    expect(confirmButton().disabled).toBe(true);
    pick("右手 · 勾");
    expect(confirmButton().disabled).toBe(false);
    expect(button("右手 · 勾").getAttribute("aria-pressed")).toBe("true");
    expect(button("弦序 · 四").getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(confirmButton());

    expect(onAppend).toHaveBeenCalledTimes(1);
    const note = noteAt(onAppend);
    expect(note.id).toMatch(/\S+/);
    expect(note.jianpuNumber).toBeNull();
    expect(note.jianpuOctave).toBe("");
    expect(note.jianpuDot).toBe(false);
    expect(note.duration).toBe("四分");
    expect(note.jianzi).toEqual({
      toneType: "散",
      rhythmMode: null,
      leftFinger: null,
      hui: null,
      fen: null,
      slide: null,
      rightAction: "勹",
      stringNumber: "四",
    });
    expect("structureMark" in note.jianzi).toBe(false);

    expect(confirmButton().disabled).toBe(true);
    expect(button("右手 · 勾").getAttribute("aria-pressed")).toBe("false");
    expect(button("音色 · 散").getAttribute("aria-pressed")).toBe("true");
  });

  it("再点已选槽位发 ClearSlot；结构记号透传进提交结果", () => {
    const onAppend = vi.fn();
    render(<ImeKeyboard onAppend={onAppend} />);

    pick("右手 · 勾");
    expect(button("右手 · 勾").getAttribute("aria-pressed")).toBe("true");
    pick("右手 · 勾");
    expect(button("右手 · 勾").getAttribute("aria-pressed")).toBe("false");
    expect(confirmButton().disabled).toBe(true);

    pick("右手 · 勾");
    pick("弦序 · 四");
    pick("结构记号 · 少息");
    fireEvent.click(confirmButton());

    const note = noteAt(onAppend);
    expect(note.jianzi.structureMark).toBe("少息");
    expect(note.jianzi.rightAction).toBe("勹");
    expect(note.jianzi.stringNumber).toBe("四");
  });

  it("简谱 / 八度 / 附点 / 时值由容器持有并随确认写入；八度再点回中音", () => {
    const onAppend = vi.fn();
    render(<ImeKeyboard onAppend={onAppend} />);

    pick("简谱 · 5");
    pick("低");
    expect(button("低").getAttribute("aria-pressed")).toBe("true");
    pick("低");
    expect(button("低").getAttribute("aria-pressed")).toBe("false");
    pick("低");
    expect(button("低").getAttribute("aria-pressed")).toBe("true");
    expect(button("— 关闭").textContent).toBe("— 关闭");
    pick("— 关闭");
    expect(button("· 开启").textContent).toBe("· 开启");
    pick("时值 · 八分");

    pick("右手 · 勾");
    pick("弦序 · 四");
    fireEvent.click(confirmButton());

    const note = noteAt(onAppend);
    expect(note.jianpuNumber).toBe("5");
    expect(note.jianpuOctave).toBe(",");
    expect(note.jianpuDot).toBe(true);
    expect(note.duration).toBe("八分");
  });

  it("音色切换与节奏走核心：按→散清掉左手/徽分/装饰但保留右手与弦序", () => {
    const onAppend = vi.fn();
    render(<ImeKeyboard onAppend={onAppend} />);

    pick("音色 · 按");
    expect(screen.queryByRole("button", { name: "左手 · 大" })).not.toBeNull();
    pick("左手 · 大");
    pick("徽位 · 九");
    pick("分 · 六分");
    pick("走手音 · 绰");
    pick("节奏 · 板");
    pick("右手 · 勾");
    pick("弦序 · 四");

    pick("音色 · 散");
    expect(screen.queryByRole("button", { name: "左手 · 大" })).toBeNull();
    expect(screen.queryByRole("button", { name: "走手音 · 绰" })).toBeNull();
    expect(button("右手 · 勾").getAttribute("aria-pressed")).toBe("true");
    expect(button("弦序 · 四").getAttribute("aria-pressed")).toBe("true");
    expect(button("节奏 · 板").getAttribute("aria-pressed")).toBe("true");
    expect(confirmButton().disabled).toBe(false);

    fireEvent.click(confirmButton());
    const note = noteAt(onAppend);
    expect(note.jianzi).toEqual({
      toneType: "散",
      rhythmMode: "板",
      leftFinger: null,
      hui: null,
      fen: null,
      slide: null,
      rightAction: "勹",
      stringNumber: "四",
    });
  });
});

describe("ImeKeyboard · 汉字与缩写入口（共用会话）", () => {
  it("汉字不自动提交，回车才入谱并保留焦点；残缺时 alert 且回车不提交", () => {
    const onAppend = vi.fn();
    const { container } = render(<ImeKeyboard onAppend={onAppend} />);
    const box = input();
    box.focus();
    const topLevelPreview = () =>
      Array.from(container.querySelectorAll(".w-28")).some(
        (el) => el.closest("details") === null,
      );
    expect(topLevelPreview()).toBe(false);

    fireEvent.change(box, { target: { value: "散勾五" } });
    expect(onAppend).not.toHaveBeenCalled();
    expect(box.value).toBe("散勾五");
    expect(topLevelPreview()).toBe(true);
    expect(container.querySelector(".w-28")?.textContent).toContain("散勾五");

    fireEvent.keyDown(box, { key: "Enter" });
    expect(onAppend).toHaveBeenCalledTimes(1);
    expect(noteAt(onAppend).jianzi).toEqual({
      toneType: "散",
      rhythmMode: null,
      leftFinger: null,
      hui: null,
      fen: null,
      slide: null,
      rightAction: "勾",
      stringNumber: "五",
    });
    expect(box.value).toBe("");
    expect(document.activeElement).toBe(box);

    fireEvent.change(box, { target: { value: "大九勾" } });
    expect(onAppend).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert").textContent).toContain("这个谱字还没写全");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onAppend).toHaveBeenCalledTimes(1);
    expect(box.value).toBe("大九勾");

    fireEvent.keyDown(box, { key: "Escape" });
    expect(box.value).toBe("");
    expect(confirmButton().disabled).toBe(true);
  });

  it("缩写打满自动成字（散 g4、按 djg4），半截留在输入框不自判", () => {
    const onAppend = vi.fn();
    render(<ImeKeyboard onAppend={onAppend} />);
    const box = input();

    fireEvent.change(box, { target: { value: "g4" } });
    expect(onAppend).toHaveBeenCalledTimes(1);
    expect(box.value).toBe("");
    let note = noteAt(onAppend);
    expect(note.jianzi).toEqual({
      toneType: "散",
      rhythmMode: null,
      leftFinger: null,
      hui: null,
      fen: null,
      slide: null,
      rightAction: "勹",
      stringNumber: "四",
    });

    pick("音色 · 按");
    fireEvent.change(box, { target: { value: "djg" } });
    expect(onAppend).toHaveBeenCalledTimes(1);
    expect(box.value).toBe("djg");
    expect(confirmButton().disabled).toBe(true);

    fireEvent.change(box, { target: { value: "djg4" } });
    expect(onAppend).toHaveBeenCalledTimes(2);
    expect(box.value).toBe("");
    note = noteAt(onAppend, 1);
    expect(note.jianzi).toEqual({
      toneType: "按",
      rhythmMode: null,
      leftFinger: "大",
      hui: "九",
      fen: null,
      slide: null,
      rightAction: "勹",
      stringNumber: "四",
    });
  });
});

describe("ImeKeyboard · 四入口共用会话（真 WASM）", () => {
  it("拼音候选 → 点选 → 缩写 → 汉字 同一渲染内交替，共用音色/节奏且输入框不重挂", () => {
    const onAppend = vi.fn();
    render(<ImeKeyboard onAppend={onAppend} />);
    const box = input();

    // 1. 拼音 + 点选：先点右手，再用拼音候选补弦序，已点的右手不能丢
    pick("右手 · 勾");
    fireEvent.change(box, { target: { value: "xian" } });
    expect(screen.getAllByRole("option")).toHaveLength(7);
    fireEvent.click(screen.getAllByRole("option")[2]);
    expect(button("右手 · 勾").getAttribute("aria-pressed")).toBe("true");
    expect(button("弦序 · 三").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(confirmButton());
    expect(noteAt(onAppend).jianzi).toMatchObject({
      toneType: "散",
      rhythmMode: null,
      rightAction: "勹",
      stringNumber: "三",
    });

    // 2. 点选：切按音 + 板，补齐左手/徽位/右手/弦序
    pick("音色 · 按");
    pick("节奏 · 板");
    pick("左手 · 大");
    pick("徽位 · 九");
    pick("右手 · 勾");
    pick("弦序 · 四");
    fireEvent.click(confirmButton());
    expect(noteAt(onAppend, 1).jianzi).toEqual({
      toneType: "按",
      rhythmMode: "板",
      leftFinger: "大",
      hui: "九",
      fen: null,
      slide: null,
      rightAction: "勹",
      stringNumber: "四",
    });

    // 3. 缩写：沿用点选留在会话里的按音/板，打满自动成字
    fireEvent.change(box, { target: { value: "djg4" } });
    expect(onAppend).toHaveBeenCalledTimes(3);
    expect(noteAt(onAppend, 2).jianzi).toEqual({
      toneType: "按",
      rhythmMode: "板",
      leftFinger: "大",
      hui: "九",
      fen: null,
      slide: null,
      rightAction: "勹",
      stringNumber: "四",
    });

    // 4. 汉字：仍沿用会话里的按音/板，回车入谱
    fireEvent.change(box, { target: { value: "大九勾五" } });
    expect(onAppend).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onAppend).toHaveBeenCalledTimes(4);
    expect(noteAt(onAppend, 3).jianzi).toEqual({
      toneType: "按",
      rhythmMode: "板",
      leftFinger: "大",
      hui: "九",
      fen: null,
      slide: null,
      rightAction: "勾",
      stringNumber: "五",
    });
    expect(box.value).toBe("");
    expect(input()).toBe(box);
  });
});

describe("ImeKeyboard · 拼音与候选栏（真 WASM）", () => {
  it("唯一拼音直接落槽、不弹候选栏", () => {
    const onAppend = vi.fn();
    render(<ImeKeyboard onAppend={onAppend} />);

    pick("音色 · 按");
    fireEvent.change(input(), { target: { value: "xi" } });

    expect(screen.queryByRole("listbox")).toBeNull();
    expect(button("左手 · 夕").getAttribute("aria-pressed")).toBe("true");
    expect(input().value).toBe("xi");
  });

  it("多候选拼音弹出核心候选；点击第三项落弦序并收起，输入清空", () => {
    const onAppend = vi.fn();
    render(<ImeKeyboard onAppend={onAppend} />);

    pick("右手 · 勾");
    const box = input();
    fireEvent.change(box, { target: { value: "xian" } });

    expect(screen.getByRole("listbox", { name: "输入候选" })).toBeTruthy();
    const options = screen.getAllByRole("option");
    expect(options.map((option) => option.getAttribute("data-value"))).toEqual([
      "一",
      "二",
      "三",
      "四",
      "五",
      "六",
      "七",
    ]);
    expect(options[0].getAttribute("aria-label")).toBe("一 · 弦序");

    fireEvent.click(options[2]);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(box.value).toBe("");
    expect(button("右手 · 勾").getAttribute("aria-pressed")).toBe("true");
    expect(button("弦序 · 三").getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(confirmButton());
    const note = noteAt(onAppend);
    expect(note.jianzi.rightAction).toBe("勹");
    expect(note.jianzi.stringNumber).toBe("三");
  });

  it("候选栏上下键 + 回车确认；Esc 只收起候选并保留已填右手", () => {
    const onAppend = vi.fn();
    render(<ImeKeyboard onAppend={onAppend} />);

    pick("右手 · 勾");
    fireEvent.change(input(), { target: { value: "xian" } });
    expect(screen.getAllByRole("option")).toHaveLength(7);

    fireEvent.keyDown(document.body, { key: "ArrowDown" });
    fireEvent.keyDown(document.body, { key: "ArrowDown" });
    fireEvent.keyDown(document.body, { key: "Enter" });

    expect(screen.queryByRole("listbox")).toBeNull();
    expect(input().value).toBe("");
    expect(button("弦序 · 三").getAttribute("aria-pressed")).toBe("true");
    pick("重置");

    pick("右手 · 勾");
    fireEvent.change(input(), { target: { value: "xian" } });
    expect(screen.getAllByRole("option")).toHaveLength(7);

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(input().value).toBe("");
    expect(button("右手 · 勾").getAttribute("aria-pressed")).toBe("true");
    expect(button("弦序 · 三").getAttribute("aria-pressed")).toBe("false");
    expect(confirmButton().disabled).toBe(true);
    expect(onAppend).not.toHaveBeenCalled();
  });
});

describe("ImeKeyboard · 编辑替换与生命周期（不 remount）", () => {
  it("编辑模式自动展开面板、预填文本、保留原 id/附加字段；重置恢复原值", () => {
    const onAppend = vi.fn();
    const original = makeEditingNote();
    const { container } = render(
      <ImeKeyboard onAppend={onAppend} defaultNote={original} />,
    );

    expect(panelDetails(container).open).toBe(true);
    expect(input().value).toBe("散勾五");
    expect(confirmButton().textContent).toBe("更新");
    expect(confirmButton().disabled).toBe(false);
    expect(button("节奏 · 板").getAttribute("aria-pressed")).toBe("true");

    pick("弦序 · 一");
    expect(button("弦序 · 五").getAttribute("aria-pressed")).toBe("false");
    pick("简谱 · 1");
    pick("高");
    pick("· 开启");
    pick("时值 · 全");

    fireEvent.click(button("重置"));
    expect(button("弦序 · 五").getAttribute("aria-pressed")).toBe("true");
    expect(button("简谱 · 5").getAttribute("aria-pressed")).toBe("true");
    expect(button("低").getAttribute("aria-pressed")).toBe("true");
    expect(button("· 开启").getAttribute("aria-pressed")).toBe("true");
    expect(button("时值 · 八分").getAttribute("aria-pressed")).toBe("true");
    expect(input().value).toBe("散勾五");

    fireEvent.click(confirmButton());
    expect(onAppend).toHaveBeenCalledTimes(1);
    const note = noteAt(onAppend);
    expect(note.id).toBe("fixed-id");
    expect(note.jianzi).toEqual(original.jianzi);
    expect(note.jianpuNumber).toBe("5");
    expect(note.jianpuOctave).toBe(",");
    expect(note.jianpuDot).toBe(true);
    expect(note.duration).toBe("八分");
    expect(note.lyric).toBe("咏");
  });

  it("切换编辑对象不重挂载输入框；离开编辑后清空，再新增不复用旧 id", () => {
    const onAppend = vi.fn();
    const noteA = makeEditingNote();
    const noteB: NoteColumn = {
      id: "note-b",
      jianpuNumber: "3",
      jianpuOctave: "·",
      jianpuDot: false,
      duration: "二分",
      jianzi: {
        toneType: "按",
        rhythmMode: null,
        leftFinger: "大",
        hui: "九",
        fen: null,
        slide: null,
        rightAction: "勹",
        stringNumber: "四",
      },
    };
    const { container, rerender } = render(
      <ImeKeyboard onAppend={onAppend} defaultNote={noteA} />,
    );
    const box = input();
    expect(box.value).toBe("散勾五");
    pick("弦序 · 一");

    rerender(<ImeKeyboard onAppend={onAppend} defaultNote={noteB} />);
    expect(input()).toBe(box);
    expect(box.value).toBe("大九勾四");
    expect(panelDetails(container).open).toBe(true);
    expect(button("音色 · 按").getAttribute("aria-pressed")).toBe("true");
    expect(button("简谱 · 3").getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(confirmButton());
    const replaced = noteAt(onAppend);
    expect(replaced.id).toBe("note-b");
    expect(replaced.jianzi.leftFinger).toBe("大");
    expect(replaced.jianzi.hui).toBe("九");
    expect(replaced.jianpuNumber).toBe("3");
    expect(replaced.jianpuOctave).toBe("·");
    expect(replaced.duration).toBe("二分");

    rerender(<ImeKeyboard onAppend={onAppend} defaultNote={undefined} />);
    expect(input()).toBe(box);
    expect(box.value).toBe("");
    expect(panelDetails(container).open).toBe(false);
    expect(confirmButton().textContent).toBe("确认");
    expect(confirmButton().disabled).toBe(true);
    expect(button("音色 · 散").getAttribute("aria-pressed")).toBe("true");

    pick("右手 · 勾");
    pick("弦序 · 四");
    fireEvent.click(confirmButton());
    expect(onAppend).toHaveBeenCalledTimes(2);
    const appended = noteAt(onAppend, 1);
    expect(appended.id).toMatch(/\S+/);
    expect(appended.id).not.toBe("fixed-id");
    expect(appended.id).not.toBe("note-b");
    expect(appended.jianzi.rightAction).toBe("勹");
    expect(appended.jianzi.stringNumber).toBe("四");
  });

  it("编辑态用汉字入口回车替换，仍保留原 id、附加字段与排版字段", () => {
    const onAppend = vi.fn();
    render(<ImeKeyboard onAppend={onAppend} defaultNote={makeEditingNote()} />);

    fireEvent.change(input(), { target: { value: "散勾四" } });
    fireEvent.keyDown(input(), { key: "Enter" });

    expect(onAppend).toHaveBeenCalledTimes(1);
    const note = noteAt(onAppend);
    expect(note.id).toBe("fixed-id");
    expect(note.lyric).toBe("咏");
    expect(note.jianpuNumber).toBe("5");
    expect(note.jianpuOctave).toBe(",");
    expect(note.jianpuDot).toBe(true);
    expect(note.duration).toBe("八分");
    expect(note.jianzi).toMatchObject({
      toneType: "散",
      rhythmMode: "板",
      rightAction: "勾",
      stringNumber: "四",
    });
  });

  it("编辑态用缩写入口自动成字替换，仍保留原 id 与附加字段", () => {
    const onAppend = vi.fn();
    const applying: NoteColumn = {
      ...makeEditingNote(),
      jianzi: {
        toneType: "按",
        rhythmMode: "板",
        leftFinger: "大",
        hui: "九",
        fen: null,
        slide: null,
        rightAction: "勹",
        stringNumber: "四",
      },
    };
    render(<ImeKeyboard onAppend={onAppend} defaultNote={applying} />);

    fireEvent.change(input(), { target: { value: "djg5" } });

    expect(onAppend).toHaveBeenCalledTimes(1);
    const note = noteAt(onAppend);
    expect(note.id).toBe("fixed-id");
    expect(note.lyric).toBe("咏");
    expect(note.jianpuNumber).toBe("5");
    expect(note.duration).toBe("八分");
    expect(note.jianzi).toEqual({
      toneType: "按",
      rhythmMode: "板",
      leftFinger: "大",
      hui: "九",
      fen: null,
      slide: null,
      rightAction: "勹",
      stringNumber: "五",
    });
  });
});

describe("ImeKeyboard · 保存栏与降级", () => {
  it("自动入谱后的字可存为常用；重置后填入该字可再次提交", () => {
    const onAppend = vi.fn();
    render(<ImeKeyboard onAppend={onAppend} />);

    const save = () =>
      screen.getByRole("button", { name: "存为常用" }) as HTMLButtonElement;
    expect(save().disabled).toBe(true);

    fireEvent.change(input(), { target: { value: "g4" } });
    expect(onAppend).toHaveBeenCalledTimes(1);
    expect(save().disabled).toBe(false);
    fireEvent.click(save());
    const fill = screen.getByRole("button", { name: "填入 散勾四" });

    fireEvent.click(button("重置"));
    expect(confirmButton().disabled).toBe(true);

    fireEvent.click(fill);
    expect(input().value).toBe("散勾四");
    expect(confirmButton().disabled).toBe(false);
    expect(button("右手 · 勾").getAttribute("aria-pressed")).toBe("true");
    expect(button("弦序 · 四").getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(confirmButton());
    expect(onAppend).toHaveBeenCalledTimes(2);
    expect(noteAt(onAppend, 1).id).not.toBe(noteAt(onAppend, 0).id);
    expect(noteAt(onAppend, 1).jianzi.rightAction).toBe("勹");
    expect(noteAt(onAppend, 1).jianzi.stringNumber).toBe("四");
  });

  it("引擎未就绪时显示装载提示，点选命令排队，就绪后重放并可确认", async () => {
    act(() => gate.setMode("loading"));
    const onAppend = vi.fn();
    const { container } = render(<ImeKeyboard onAppend={onAppend} />);

    expect(container.textContent).toContain("正在装载引擎");
    pick("右手 · 勾");
    pick("弦序 · 四");
    expect(onAppend).not.toHaveBeenCalled();

    act(() => gate.setMode("ready"));
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    expect(container.textContent).not.toContain("正在装载引擎");

    fireEvent.click(confirmButton());
    expect(onAppend).toHaveBeenCalledTimes(1);
    const note = noteAt(onAppend);
    expect(note.jianzi.rightAction).toBe("勹");
    expect(note.jianzi.stringNumber).toBe("四");
  });

  it("引擎装载失败时给出失败提示，恢复就绪后排队命令仍会重放", async () => {
    act(() => gate.setMode("error"));
    const onAppend = vi.fn();
    const { container } = render(<ImeKeyboard onAppend={onAppend} />);

    expect(container.textContent).toContain("引擎加载失败");
    pick("右手 · 勾");
    pick("弦序 · 四");
    expect(onAppend).not.toHaveBeenCalled();

    act(() => gate.setMode("ready"));
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    expect(container.textContent).not.toContain("引擎加载失败");
    expect(button("右手 · 勾").getAttribute("aria-pressed")).toBe("true");
    expect(button("弦序 · 四").getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(confirmButton());
    expect(onAppend).toHaveBeenCalledTimes(1);
    expect(noteAt(onAppend).jianzi.rightAction).toBe("勹");
  });

  it("未就绪且旧音缺音色时仍回退散音展示，不因空音色崩掉", () => {
    act(() => gate.setMode("loading"));
    const legacy: NoteColumn = {
      ...makeEditingNote(),
      jianzi: { ...makeEditingNote().jianzi, toneType: null },
    };
    const { container } = render(<ImeKeyboard defaultNote={legacy} />);

    expect(container.textContent).toContain("正在装载引擎");
    expect(button("音色 · 散").getAttribute("aria-pressed")).toBe("true");
    expect(panelDetails(container).open).toBe(true);
  });
});

describe("ImeKeyboard · 单字深链（?code=，规格 single-jianzi-deep-link）", () => {
  afterEach(() => {
    window.history.pushState(null, "", "/");
    Reflect.deleteProperty(navigator, "clipboard");
  });

  it("字不完整时不显示复制按钮；拼好后复制的链接只带 ?code= 且码对应这个字", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    render(<ImeKeyboard onAppend={vi.fn()} />);

    expect(screen.queryByRole("button", { name: "复制单字链接" })).toBeNull();

    pick("右手 · 勾");
    pick("弦序 · 四");
    fireEvent.click(button("复制单字链接"));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const url = writeText.mock.calls[0][0] as string;
    expect(new URL(url).search).toBe("?code=sg4");
    expect(await screen.findByText(/单字链接已复制（sg4）/)).toBeTruthy();
  });

  it("打开 ?code=sg4 把散勾四装进录入区，确认后才入谱", async () => {
    window.history.pushState(null, "", "/?code=sg4");
    const onAppend = vi.fn();
    render(<ImeKeyboard onAppend={onAppend} />);

    expect(await screen.findByText(/已载入链接里的减字/)).toBeTruthy();
    expect(onAppend).not.toHaveBeenCalled();
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    expect(button("右手 · 勾").getAttribute("aria-pressed")).toBe("true");
    expect(button("弦序 · 四").getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(confirmButton());
    expect(onAppend).toHaveBeenCalledTimes(1);
    expect(noteAt(onAppend).jianzi).toMatchObject({
      toneType: "散",
      rightAction: "勹",
      stringNumber: "四",
    });
  });

  it("坏码与休止符码不装填、给错误提示；与整谱参数并存时整谱优先", async () => {
    window.history.pushState(null, "", "/?code=r");
    const first = render(<ImeKeyboard onAppend={vi.fn()} />);
    expect(await screen.findByText(/读不通，没有载入/)).toBeTruthy();
    expect(confirmButton().disabled).toBe(true);
    first.unmount();

    window.history.pushState(null, "", "/?code=sg4&s=whatever");
    render(<ImeKeyboard onAppend={vi.fn()} />);
    // 整谱优先：单字不载入、不报错，录入区保持初始态
    expect(screen.queryByText(/已载入链接里的减字/)).toBeNull();
    expect(screen.queryByText(/读不通/)).toBeNull();
    expect(confirmButton().disabled).toBe(true);
  });
});
