/**
 * @vitest-environment jsdom
 *
 * 面板接线测试：真实 WASM 报告 → 屏幕文字。
 * 守三件事：音区/腔音/caveat 都展示、特殊徽分只警告不改谱、
 * 选中音优先于全谱扫描。判据本身在 Rust 单测守。
 */
import { describe, it, expect, beforeAll } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { loadRealWasm } from "@/lib/__tests__/load-wasm";
import { MelodyHuifenPanel } from "../melody-huifen-panel";
import type { NoteColumn } from "@/lib/types";

beforeAll(loadRealWasm);

let seq = 0;
function note(partial: Partial<NoteColumn["jianzi"]>): NoteColumn {
  seq += 1;
  return {
    id: `n${seq}`,
    jianpuNumber: null,
    jianpuOctave: "",
    jianpuDot: false,
    duration: "四分",
    jianzi: {
      toneType: "按",
      rhythmMode: null,
      leftFinger: "大",
      hui: "九",
      fen: null,
      slide: null,
      rightAction: "挑",
      stringNumber: "三",
      ...partial,
    },
  };
}

describe("MelodyHuifenPanel", () => {
  it("空谱不渲染", () => {
    const { container } = render(
      <MelodyHuifenPanel
        notes={[]}
        tuning="zhengdiao"
        editingIndex={null}
        wasmReady
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("展示音区、腔音、警告与 caveat", () => {
    const notes = Array.from({ length: 8 }, () =>
      note({ stringNumber: "七" }),
    );
    render(
      <MelodyHuifenPanel
        notes={notes}
        tuning="zhengdiao"
        editingIndex={null}
        wasmReady
      />,
    );
    expect(screen.getByTestId("melody-huifen-panel")).toBeInTheDocument();
    expect(
      screen
        .getAllByText(/高音区（六七弦）/)
        .some((el) => el.textContent?.includes("100%")),
    ).toBe(true);
    expect(screen.getByText(/0\/8 按音/)).toBeInTheDocument();
    expect(screen.getByText(/中音区（三四弦）仅/)).toBeInTheDocument();
    // caveat 随展示：经验值口径不能被摘掉。
    expect(screen.getByText(/非律学定律/)).toBeInTheDocument();
    expect(screen.getByText(/只警告，不改谱/)).toBeInTheDocument();
  });

  it("未选中时扫出特殊徽分（八徽三分），只提示不校正", () => {
    const notes = [
      note({ stringNumber: "二", hui: "八", fen: "三分" }),
      note({ stringNumber: "三", hui: "七", fen: null }),
    ];
    render(
      <MelodyHuifenPanel
        notes={notes}
        tuning="zhengdiao"
        editingIndex={null}
        wasmReady
      />,
    );
    expect(screen.getByText(/第 1 音 · 二弦八徽三分/)).toBeInTheDocument();
    expect(screen.getByText("特殊徽分")).toBeInTheDocument();
    expect(screen.getByText(/不自动校正/)).toBeInTheDocument();
    expect(screen.getByText(/定弦混淆候选/)).toBeInTheDocument();
  });

  it("选中按音优先展示其结论；弦材切换改变张力提示", () => {
    const notes = [
      note({ stringNumber: "二", hui: "八", fen: "三分" }),
      note({ stringNumber: "三", hui: "七", fen: null }),
    ];
    render(
      <MelodyHuifenPanel
        notes={notes}
        tuning="zhengdiao"
        editingIndex={1}
        wasmReady
      />,
    );
    expect(screen.getByText(/第 2 音 · 三弦七徽/)).toBeInTheDocument();
    expect(screen.getByText("非特殊")).toBeInTheDocument();
    expect(screen.queryByText(/第 1 音/)).not.toBeInTheDocument();
    expect(screen.getByText(/弦材未知：钢弦按压/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("弦材"), {
      target: { value: "steel" },
    });
    expect(screen.getByText(/钢弦延伸率小/)).toBeInTheDocument();
  });

  it("引擎未就绪时只报装载中，不假装有结论", () => {
    render(
      <MelodyHuifenPanel
        notes={[note({})]}
        tuning="zhengdiao"
        editingIndex={null}
        wasmReady={false}
      />,
    );
    expect(screen.getByText(/引擎装载中/)).toBeInTheDocument();
    expect(screen.queryByText(/腔音密度/)).not.toBeInTheDocument();
  });
});
