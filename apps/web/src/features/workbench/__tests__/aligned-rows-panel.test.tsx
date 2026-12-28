/**
 * @vitest-environment jsdom
 *
 * 四行对齐面板接线测试：真实 WASM 派生 → 屏幕表格。
 * 守：四行同列、缺失 null 占位「—」、简谱反推标 *、回溯下一步、
 * 可读性 caveat 上屏、引擎未就绪诚实降级；REQ-008 只读对照分期：
 * 选中/播放分色且播放优先、五线行频率/音分、休止显「休止」、
 * 派生拼写与只读边界注上屏。派生判据在 Rust 单测守。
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

  it("五线行显频率/音分偏差，休止显「休止」不显 rest，口径与边界注上屏", () => {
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
          note(
            {
              toneType: null,
              leftFinger: null,
              hui: null,
              rightAction: null,
              stringNumber: null,
            },
            "0",
          ),
        ]}
        tuningId="zhengdiao"
        beatsPerBar={4}
        wasmReady
      />,
    );
    expect(screen.getByText("休止")).toBeInTheDocument();
    expect(screen.queryByText("rest")).not.toBeInTheDocument();
    // 散一弦实音高由核心派生：Hz 与带符号音分同格给出，不在前端重算。
    expect(screen.getByText(/\d+\.\d Hz · [+-]?\d+¢/)).toBeInTheDocument();
    expect(
      screen.getByText(/升号拼写（如 F#，不写 G♭）/),
    ).toBeInTheDocument();
    const boundary = screen.getByTestId("staff-compare-boundary");
    expect(boundary).toHaveTextContent("只读对照");
    expect(boundary).toHaveTextContent("engraving");
    expect(boundary).toHaveTextContent("不回写减字谱");
    expect(boundary).toHaveTextContent("不导出 MusicXML");
    expect(boundary).toHaveTextContent(".mxl");
    expect(boundary).toHaveTextContent("多声部");
    expect(boundary).toHaveTextContent("整份拒绝");
  });

  it("选中列与播放列分色高亮，同列时播放优先", () => {
    const notes = [
      note(
        { toneType: "散", leftFinger: null, hui: null, stringNumber: "一" },
        "5",
      ),
      note(
        { toneType: "散", leftFinger: null, hui: null, stringNumber: "二" },
        "6",
      ),
    ];
    const { container, rerender } = render(
      <AlignedRowsPanel
        notes={notes}
        tuningId="zhengdiao"
        beatsPerBar={4}
        wasmReady
        playingIndex={0}
        editingIndex={1}
      />,
    );
    // 四行 + 可读行 = 每列 5 格同色。
    expect(container.querySelectorAll("td[data-playing]")).toHaveLength(5);
    expect(container.querySelectorAll("td[data-editing]")).toHaveLength(5);
    expect(
      container.querySelector("td[data-editing]")?.className,
    ).toContain("bg-sky-700/15");
    expect(
      container.querySelector("td[data-playing]")?.className,
    ).toContain("bg-amber-700/15");

    rerender(
      <AlignedRowsPanel
        notes={notes}
        tuningId="zhengdiao"
        beatsPerBar={4}
        wasmReady
        playingIndex={1}
        editingIndex={1}
      />,
    );
    expect(container.querySelectorAll("td[data-playing]")).toHaveLength(5);
    expect(container.querySelectorAll("td[data-editing]")).toHaveLength(0);
  });
});
