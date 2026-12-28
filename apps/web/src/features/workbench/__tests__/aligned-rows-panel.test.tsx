/**
 * @vitest-environment jsdom
 *
 * 四行对齐面板接线测试：真实 WASM 派生 → 屏幕表格。
 * 守：四行同列、缺失 null 占位「—」、简谱反推标 *、回溯下一步、
 * 可读性 caveat 上屏、引擎未就绪诚实降级。派生判据在 Rust 单测守。
 */
import { describe, it, expect, beforeAll } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { loadRealWasm } from "@/lib/__tests__/load-wasm";
import { AlignedRowsPanel } from "../aligned-rows-panel";
import type { NoteColumn } from "@/lib/types";

beforeAll(loadRealWasm);

let seq = 0;
function note(
  jianzi: Partial<NoteColumn["jianzi"]>,
  jianpuNumber: NoteColumn["jianpuNumber"] = null,
): NoteColumn {
  seq += 1;
  return {
    id: `n${seq}`,
    jianpuNumber,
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
      ...jianzi,
    },
  };
}

describe("AlignedRowsPanel", () => {
  it("空谱不渲染", () => {
    const { container } = render(
      <AlignedRowsPanel
        notes={[]}
        tuningId="zhengdiao"
        beatsPerBar={4}
        wasmReady
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("四行同列：散音 TAB、缺徽位占位与回溯、caveat 上屏", () => {
    render(
      <AlignedRowsPanel
        notes={[
          note(
            {
              toneType: "散",
              leftFinger: null,
              hui: null,
              stringNumber: "一",
            },
            "5",
          ),
          // 缺徽位：音高推不出，格子占位、回溯指出下一步，不猜。
          note({ hui: null, rightAction: "勾", stringNumber: "四" }),
        ]}
        tuningId="zhengdiao"
        beatsPerBar={4}
        wasmReady
      />,
    );
    expect(screen.getByText("五线")).toBeInTheDocument();
    expect(screen.getByText("TAB")).toBeInTheDocument();
    expect(screen.getByText("散·1弦")).toBeInTheDocument();
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
    expect(screen.getByText(/可读性代理分/)).toBeInTheDocument();
    expect(screen.getByText(/内部代理指标/)).toBeInTheDocument();
    expect(screen.getAllByText(/第 2 音：/).length).toBeGreaterThan(0);
  });

  it("简谱反推标 *，与谱面原记区分", () => {
    render(
      <AlignedRowsPanel
        notes={[note({ hui: "七", stringNumber: "三" })]}
        tuningId="zhengdiao"
        beatsPerBar={4}
        wasmReady
      />,
    );
    // 三弦七徽 = 空弦高八度，正调三弦 F → 简谱反推带 *。
    expect(screen.getByText(/^\d[·,]*\*$/)).toBeInTheDocument();
    expect(screen.getByText(/简谱带 \* = 由弦徽反推/)).toBeInTheDocument();
  });

  it("引擎未就绪显示原因，不编造表格", () => {
    render(
      <AlignedRowsPanel
        notes={[note({})]}
        tuningId="zhengdiao"
        beatsPerBar={4}
        wasmReady={false}
      />,
    );
    expect(screen.getByText(/核心还没加载好/)).toBeInTheDocument();
    expect(screen.queryByText("五线")).not.toBeInTheDocument();
  });
});
