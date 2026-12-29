/**
 * @vitest-environment jsdom
 *
 * 联袂候选确认面板接线测试：真实 WASM 识别 → 展示 → 确认/拒绝。
 * 守：只给候选不自动成组（确认前 onConfirm 不被调用、谱面无标记）、
 * 确认转交完整候选（含三音型的成员数）、拒绝只藏不改谱且可恢复、
 * 无候选/引擎未就绪/核心缺导出时诚实降级。四种形状的判定本身在
 * Rust 单测守（lianmei.rs detect_*），这里用正调可实现的两形接线。
 */
import { describe, it, expect, beforeAll, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { loadRealWasm } from "@/lib/__tests__/load-wasm";
import { createEmptyState } from "@/lib/jianzi";
import type { NoteColumn } from "@/lib/types";
import { LianmeiCandidatePanel } from "../lianmei-candidate-panel";

beforeAll(loadRealWasm);

function makeNote(
  id: string,
  toneType: "散" | "按",
  stringNumber: string,
  hui: string | null = null,
): NoteColumn {
  return {
    id,
    jianpuNumber: "1",
    jianpuOctave: "",
    jianpuDot: false,
    duration: "四分",
    jianzi: {
      ...createEmptyState(),
      toneType,
      leftFinger: toneType === "按" ? "大" : null,
      hui,
      rightAction: "勹",
      stringNumber,
    },
  };
}

/** 正调：按一弦七徽（C3）→ 散六弦（C3）同度异弦 = 同声候选。 */
const tongsheng = () => [
  makeNote("a", "按", "一", "七"),
  makeNote("b", "散", "六"),
];

/** 正调：同弦三按首尾同度、中间异音 = 分开候选（三音型）。 */
const fenkai = () => [
  makeNote("a", "按", "一", "七"),
  makeNote("b", "按", "一", "九"),
  makeNote("c", "按", "一", "七"),
];

function renderPanel(
  notes: NoteColumn[],
  onConfirm = vi.fn(),
  wasmReady = true,
) {
  render(
    <LianmeiCandidatePanel
      notes={notes}
      tuning="zhengdiao"
      concertPitch={440}
      wasmReady={wasmReady}
      onConfirm={onConfirm}
    />,
  );
  return onConfirm;
}

describe("LianmeiCandidatePanel", () => {
  it("少于两个音不渲染", () => {
    const { container } = render(
      <LianmeiCandidatePanel
        notes={tongsheng().slice(0, 1)}
        tuning="zhengdiao"
        concertPitch={440}
        wasmReady
        onConfirm={vi.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("展示同声候选（种类/音位/置信度/理由），确认前不分组", () => {
    const notes = tongsheng();
    const onConfirm = renderPanel(notes);
    const item = screen.getByTestId("lianmei-candidate");
    expect(within(item).getByText(/第 1–2 音 · 同声/)).toBeInTheDocument();
    expect(within(item).getByText(/按一弦七徽 → 散六弦/)).toBeInTheDocument();
    expect(within(item).getByText(/同度 · 置信度中/)).toBeInTheDocument();
    expect(within(item).getByText(/带起同声/)).toBeInTheDocument();
    // 只给候选：没点确认，回调不触发、音符不带标记
    expect(onConfirm).not.toHaveBeenCalled();
    expect(notes.every((n) => n.lianmei === undefined)).toBe(true);
  });

  it("确认后转交完整候选；三音型成员数为 2", () => {
    const onConfirm = renderPanel(fenkai());
    expect(screen.getByText(/第 1–3 音 · 分开/)).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: /确认第 1–3 音为分开联袂并成组/ }),
    );
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm.mock.calls[0][0]).toMatchObject({
      kind: "分开",
      headIndex: 0,
      memberIndexes: [1, 2],
    });
  });

  it("拒绝只藏起候选不改谱，可重新显示", () => {
    const notes = tongsheng();
    const onConfirm = renderPanel(notes);
    fireEvent.click(
      screen.getByRole("button", { name: /拒绝第 1–2 音的同声候选/ }),
    );
    expect(screen.queryByTestId("lianmei-candidate")).not.toBeInTheDocument();
    expect(screen.getByText(/已忽略 1 条候选（未改谱）/)).toBeInTheDocument();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(notes.every((n) => n.lianmei === undefined)).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "重新显示" }));
    expect(screen.getByTestId("lianmei-candidate")).toBeInTheDocument();
  });

  it("无候选时明说未发现，不编造", () => {
    renderPanel([makeNote("a", "散", "一"), makeNote("b", "散", "二")]);
    expect(screen.getByText(/未发现联袂候选/)).toBeInTheDocument();
    expect(screen.queryByTestId("lianmei-candidate")).not.toBeInTheDocument();
  });

  it("引擎未就绪时提示等待，不假装无候选", () => {
    renderPanel(tongsheng(), vi.fn(), false);
    expect(screen.getByText(/引擎装载中/)).toBeInTheDocument();
    expect(screen.queryByText(/未发现联袂候选/)).not.toBeInTheDocument();
  });

  it("核心识别抛错时诚实降级并给出原因", async () => {
    const { getWasmSync } = await import("@/lib/taiyin-wasm");
    const wasm = getWasmSync() as unknown as {
      detect_lianmei_candidates: (input: string) => string;
    };
    const spy = vi
      .spyOn(wasm, "detect_lianmei_candidates")
      .mockImplementation(() => {
        throw new Error("模拟：核心产物缺导出");
      });
    try {
      renderPanel(tongsheng());
      expect(screen.getByRole("alert")).toHaveTextContent(
        /这一项暂时算不了：模拟：核心产物缺导出/,
      );
    } finally {
      spy.mockRestore();
    }
  });
});
