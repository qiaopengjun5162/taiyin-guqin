/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, fireEvent, waitFor, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { JianpuTranslator } from "../jianpu-translator";
import { resetTuningCache, setTuning } from "@/lib/tuning";
import { ARRANGEMENT_TUNING_IDS, isArrangementTuning } from "../jianpu-translator/types";
import {
  translateJianpuToJianziSync,
  translateJianpuSequenceToJianziSync,
  useWasmInit,
} from "@/lib/taiyin-wasm";

const singleCandidate = {
  score: 150,
  note: {
    note_type: "散",
    left_finger: null,
    hui: null,
    right_action: "Tiao",
    string_number: 1,
  },
};

/*
 * 只替身两个翻译函数，其余**保留真实模块**。
 *
 * 为什么必须这样：简谱解析（`jianpu-parser.ts`）现在调 Rust 的 `parse_jianpu`，
 * 靠 `isWasmReady()` 判断引擎是否就绪。整个模块被 mock 掉时那个判断是假的，
 * 解析直接返回空数组 → 翻译不出任何候选 → 一整套序列用例全红。
 *
 * `importOriginal` 让真实的 `isWasmReady` / `getWasmSync` 活着，
 * 由下面的 `beforeAll` 装载真实 `.wasm` 产物。
 */
/**
 * 装载真实 WASM 产物：简谱解析（Rust `parse_jianpu`）要靠它。
 * 用替身测不到「解析出来几个音」，而那正是这一组用例的前提。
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
  const mod = await import("@/lib/taiyin-wasm");
  await mod.initWasmSync();
});

vi.mock("@/lib/taiyin-wasm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/taiyin-wasm")>();
  return {
    ...actual,
  translateJianpuToJianziSync: vi.fn(() =>
    JSON.stringify({ candidates: [singleCandidate] }),
  ),
  translateJianpuSequenceToJianziSync: vi.fn(() =>
    JSON.stringify({
      candidates_per_note: [
        [singleCandidate],
        [
          {
            score: 140,
            note: {
              note_type: "泛",
              left_finger: "Da",
              hui: { hui: 10, fen: null },
              right_action: "Tiao",
              string_number: 5,
            },
          },
          {
            score: 135,
            note: {
              note_type: "散",
              left_finger: null,
              hui: null,
              right_action: "Tiao",
              string_number: 2,
            },
          },
        ],
        [
          {
            score: 110,
            note: {
              note_type: "按",
              left_finger: "Da",
              hui: { hui: 4, fen: null },
              right_action: "Tiao",
              string_number: 1,
            },
          },
        ],
      ],
    }),
  ),
  // S2 迁移哨兵：translator 已走同步版，误调 async 版就红。
  translateJianpuToJianzi: () => { throw new Error("single-note 仍在走 async 翻译"); },
  translateJianpuSequenceToJianzi: () => { throw new Error("sequence-mode 仍在走 async 翻译"); },
  useWasmInit: vi.fn(() => ({ state: "ready", error: null })),
  };
});

vi.mock("@/lib/api", () => ({
  selectCandidates: vi.fn(async () => ({
    method: "llm",
    selections: [{ note_index: 1, candidate_index: 1, reason: "把位连贯" }],
  })),
}));

beforeEach(() => {
  vi.mocked(useWasmInit).mockReturnValue({ state: "ready", error: null });
});

describe("JianpuTranslator single mode", () => {
  beforeEach(() => {
    vi.mocked(useWasmInit).mockReturnValue({ state: "ready", error: null });
  });

  it("renders inputs and translate button", () => {
    const { container } = render(<JianpuTranslator onSelect={vi.fn()} />);
    expect(container.textContent).toContain("查音位");
  });

  it("calls onSelect with an array when clicking a candidate", async () => {
    const onSelect = vi.fn();
    const { getByText, container } = render(<JianpuTranslator onSelect={onSelect} />);

    // select[0] 为调式，select[1] 为数字
    fireEvent.change(container.querySelectorAll("select")[1] as HTMLSelectElement, {
      target: { value: "5" },
    });
    fireEvent.click(getByText("查音位"));

    await waitFor(() => {
      expect(getByText("散挑一")).toBeInTheDocument();
    });

    fireEvent.click(getByText("散挑一"));
    expect(onSelect).toHaveBeenCalledTimes(1);
    const selected = onSelect.mock.calls[0][0];
    expect(Array.isArray(selected)).toBe(true);
    expect(selected[0].jianzi.rightAction).toBe("乚");
    expect(selected[0].jianzi.stringNumber).toBe("一");
    expect(selected[0].jianpuNumber).toBe("5");
  });

  it("passes selected tuning to WASM payload", async () => {
    const { getByText, container } = render(<JianpuTranslator onSelect={vi.fn()} />);

    fireEvent.change(container.querySelectorAll("select")[0] as HTMLSelectElement, {
      target: { value: "ruibin" },
    });
    fireEvent.change(container.querySelectorAll("select")[1] as HTMLSelectElement, {
      target: { value: "5" },
    });
    fireEvent.click(getByText("查音位"));

    await waitFor(() => {
      expect(getByText("散挑一")).toBeInTheDocument();
    });
    expect(vi.mocked(translateJianpuToJianziSync).mock.calls.at(-1)?.[0]).toContain('"tuning":"ruibin"');
  });

  it("invalidates candidates when tuning changes", async () => {
    const { getByText, queryByText, container } = render(<JianpuTranslator onSelect={vi.fn()} />);

    fireEvent.change(container.querySelectorAll("select")[1] as HTMLSelectElement, {
      target: { value: "5" },
    });
    fireEvent.click(getByText("查音位"));

    await waitFor(() => {
      expect(getByText("散挑一")).toBeInTheDocument();
    });

    fireEvent.change(container.querySelectorAll("select")[0] as HTMLSelectElement, {
      target: { value: "ruibin" },
    });

    expect(queryByText("散挑一")).not.toBeInTheDocument();
    expect(getByText("调式已变更，请重新查音位")).toBeInTheDocument();
  });

  it("shows WASM initialization error and disables translate", () => {
    vi.mocked(useWasmInit).mockReturnValue({
      state: "error",
      error: new Error("wasm load failed"),
    });
    const { container } = render(<JianpuTranslator onSelect={vi.fn()} />);
    expect(container.textContent).toContain("引擎加载失败");
    expect(container.textContent).toContain("wasm load failed");
  });
});

describe("JianpuTranslator sequence mode", () => {
  it("renders sequence input after switching mode", () => {
    const { container, getByText } = render(<JianpuTranslator onSelect={vi.fn()} />);
    fireEvent.click(getByText("序列"));
    expect(container.querySelector("textarea")).toBeInTheDocument();
  });

  // 面板锚点：smoke 数 `[data-testid="jianpu-panel"]` 判断页签互斥。理由见
  // `jianzi-code-import.test.tsx` 同名用例——两个面板都有 textarea，靠 textarea 认面板会误报。
  it("根节点带面板锚点，供页签互斥检查认领", () => {
    const { getByTestId } = render(<JianpuTranslator onSelect={vi.fn()} />);
    expect(getByTestId("jianpu-panel")).toBeInTheDocument();
  });

  it("translates a sequence and confirms all notes", async () => {
    const onSelect = vi.fn();
    const { getByText, container } = render(<JianpuTranslator onSelect={onSelect} />);

    fireEvent.click(getByText("序列"));
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "5 6 1" } });
    fireEvent.click(getByText("翻译"));

    await waitFor(() => {
      expect(getByText("散挑一")).toBeInTheDocument();
    });

    fireEvent.click(getByText("确认全部"));
    expect(onSelect).toHaveBeenCalledTimes(1);
    const selected = onSelect.mock.calls[0][0];
    expect(Array.isArray(selected)).toBe(true);
    expect(selected).toHaveLength(3);
    expect(selected[0].jianzi.toneType).toBe("散");
    expect(selected[1].jianzi.toneType).toBe("泛");
    expect(selected[2].jianzi.toneType).toBe("按");
    expect(selected[2].jianzi.leftFinger).toBe("大");
    expect(selected[2].jianzi.hui).toBe("四");
  });

  it("carries parsed durations into confirmed notes", async () => {
    const onSelect = vi.fn();
    const { getByText, container } = render(<JianpuTranslator onSelect={onSelect} />);

    fireEvent.click(getByText("序列"));
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "5 - 6_ 1." } });
    fireEvent.click(getByText("翻译"));

    await waitFor(() => {
      expect(getByText("散挑一")).toBeInTheDocument();
    });

    fireEvent.click(getByText("确认全部"));
    const selected = onSelect.mock.calls[0][0];
    expect(selected).toHaveLength(3);
    expect(selected[0].duration).toBe("二分");
    expect(selected[0].jianpuDot).toBe(false);
    expect(selected[1].duration).toBe("八分");
    expect(selected[2].duration).toBe("四分");
    expect(selected[2].jianpuDot).toBe(true);
  });

  it("inserts a rest column for 0 when confirming", async () => {
    const onSelect = vi.fn();
    const { getByText, container } = render(<JianpuTranslator onSelect={onSelect} />);

    fireEvent.click(getByText("序列"));
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "5 0 6" } });
    fireEvent.click(getByText("翻译"));

    await waitFor(() => {
      expect(getByText("散挑一")).toBeInTheDocument();
    });

    fireEvent.click(getByText("确认全部"));
    const selected = onSelect.mock.calls[0][0];
    expect(selected).toHaveLength(3);
    expect(selected[1].jianpuNumber).toBe("0");
    expect(selected[1].duration).toBe("四分");
    expect(selected[1].jianzi.toneType).toBeNull();
    expect(selected[1].jianzi.rightAction).toBeNull();
  });

  it("sends notes and tuning as object payload in sequence mode", async () => {
    const { getByText, container } = render(<JianpuTranslator onSelect={vi.fn()} />);

    fireEvent.change(container.querySelectorAll("select")[0] as HTMLSelectElement, {
      target: { value: "manjiao" },
    });
    fireEvent.click(getByText("序列"));
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "5 6 1" } });
    fireEvent.click(getByText("翻译"));

    await waitFor(() => {
      expect(getByText("散挑一")).toBeInTheDocument();
    });
    const payload = vi.mocked(translateJianpuSequenceToJianziSync).mock.calls.at(-1)?.[0] ?? "";
    expect(payload).toContain('"tuning":"manjiao"');
    expect(payload).toContain('"notes":');
  });

  it("applies LLM selections when clicking AI 优选", async () => {
    const onSelect = vi.fn();
    const { getByText, container } = render(<JianpuTranslator onSelect={onSelect} />);

    fireEvent.click(getByText("序列"));
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "5 6 1" } });
    fireEvent.click(getByText("翻译"));

    await waitFor(() => {
      expect(getByText("散挑一")).toBeInTheDocument();
    });

    fireEvent.click(getByText("AI 优选"));

    await waitFor(() => {
      expect(getByText("AI 已优选")).toBeInTheDocument();
    });

    // LLM 为第二音选择了 candidate_index 1（散挑二）
    fireEvent.click(getByText("确认全部"));
    const selected = onSelect.mock.calls[0][0];
    expect(selected[1].jianzi.toneType).toBe("散");
    expect(selected[1].jianzi.stringNumber).toBe("二");
  });

  it("hides confirm and candidates when tuning changes in sequence mode", async () => {
    const { getByText, queryByText, container } = render(<JianpuTranslator onSelect={vi.fn()} />);

    fireEvent.click(getByText("序列"));
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "5 6 1" } });
    fireEvent.click(getByText("翻译"));

    await waitFor(() => {
      expect(getByText("确认全部")).toBeInTheDocument();
    });

    fireEvent.change(container.querySelectorAll("select")[0] as HTMLSelectElement, {
      target: { value: "manjiao" },
    });

    expect(queryByText("确认全部")).not.toBeInTheDocument();
    expect(getByText("调式已变更，请重新翻译")).toBeInTheDocument();
  });
});

describe("JianpuTranslator 定弦边界", () => {
  // setTuning 会通知所有 useSyncExternalStore 订阅者；组件还挂着时
  // 必须在 act 里改，否则测试虽过但会刷一片 React 更新告警。
  const resetTuning = () =>
    act(() => {
      resetTuningCache();
      setTuning("zhengdiao");
    });

  beforeEach(resetTuning);
  afterEach(resetTuning);

  it("只有三种 1=F 记谱调式可编排，外调不算", () => {
    expect(new Set(ARRANGEMENT_TUNING_IDS)).toEqual(
      new Set(["zhengdiao", "ruibin", "manjiao"]),
    );
    for (const id of ["zhengdiao", "ruibin", "manjiao"] as const) {
      expect(isArrangementTuning(id)).toBe(true);
    }
    for (const id of ["qingshang", "taicu", "qiliang"] as const) {
      expect(isArrangementTuning(id)).toBe(false);
    }
  });

  it("曲谱用了外调时，明确写出编排与发声会差半音", () => {
    act(() => setTuning("qingshang"));
    const { getByRole } = render(<JianpuTranslator onSelect={vi.fn()} />);
    const hint = getByRole("status");
    expect(hint.textContent).toContain("清商调");
    expect(hint.textContent).toContain("没有对应的编排调式");
    expect(hint.textContent).toContain("差半音");
  });

  it("曲谱定弦与手动选的编排调式不一致时也提示", () => {
    act(() => setTuning("manjiao"));
    const { container, getByRole } = render(<JianpuTranslator onSelect={vi.fn()} />);
    fireEvent.change(container.querySelectorAll("select")[0] as HTMLSelectElement, {
      target: { value: "zheng" },
    });
    const hint = getByRole("status");
    expect(hint.textContent).toContain("不一致");
    expect(hint.textContent).toContain("慢角调");
  });
});
