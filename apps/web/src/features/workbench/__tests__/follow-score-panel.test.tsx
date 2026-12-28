/**
 * @vitest-environment jsdom
 *
 * 跟弹动态谱面板接线测试：真实 WASM 派生 → 琴面提示行 / 简谱减字条 /
 * 当前格高亮 / 速度滑杆。派生判据（同声、休止、缺部件、速度校验）
 * 在 Rust `follow_score` 单测守；这里守接线不丢。
 */
import { describe, it, expect, beforeAll, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { loadRealWasm } from "@/lib/__tests__/load-wasm";
import { FollowScorePanel } from "../follow-score-panel";
import type { NoteColumn } from "@/lib/types";

beforeAll(loadRealWasm);

let seq = 0;
function note(
  jianzi: Partial<NoteColumn["jianzi"]>,
  jianpuNumber: NoteColumn["jianpuNumber"],
): NoteColumn {
  seq += 1;
  return {
    id: `f${seq}`,
    jianpuNumber,
    jianpuOctave: "",
    jianpuDot: false,
    duration: "四分",
    jianzi: {
      toneType: "按",
      rhythmMode: null,
      leftFinger: "大",
      hui: "九",
      fen: "六分",
      slide: null,
      rightAction: "勹",
      stringNumber: "四",
      ...jianzi,
    },
  };
}

const NOTES = [
  note({}, "5"),
  note(
    { toneType: "散", leftFinger: null, hui: null, fen: null, rightAction: "乚", stringNumber: "三" },
    "1",
  ),
  note({}, "0"),
];

function renderPanel(playingIndex: number | null, onBpmChange = vi.fn()) {
  return {
    onBpmChange,
    ...render(
      <FollowScorePanel
        notes={NOTES}
        bpm={120}
        onBpmChange={onBpmChange}
        beatsPerBar={4}
        playingIndex={playingIndex}
        isPlaying={playingIndex !== null}
        onPlay={() => {}}
        onStop={() => {}}
        wasmReady
      />,
    ),
  };
}

describe("FollowScorePanel", () => {
  it("空谱不渲染", () => {
    const { container } = render(
      <FollowScorePanel
        notes={[]}
        bpm={120}
        onBpmChange={() => {}}
        beatsPerBar={4}
        playingIndex={null}
        isPlaying={false}
        onPlay={() => {}}
        onStop={() => {}}
        wasmReady
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("当前音提示行写弦/徽/指法/简谱，下一音预览，当前格高亮", () => {
    const { container } = renderPanel(0);
    expect(
      screen.getByText(/第 1 音 · 第 1 小节 · 四弦 · 九徽六分 · 大指按 · 右手勾 · 简谱 5/),
    ).toBeInTheDocument();
    expect(screen.getByText(/下一音：一弦|下一音：三弦 · 散音/)).toBeInTheDocument();
    const active = container.querySelector('[data-follow-cue="0"]');
    expect(active).toHaveAttribute("data-active", "true");
    expect(container.querySelector('[data-follow-cue="1"]')).not.toHaveAttribute(
      "data-active",
    );
    // 休止格照实显示，不借上一音位置。
    expect(container.querySelector('[data-follow-cue="2"]')).toHaveTextContent("休");
  });

  it("速度滑杆可调并回报 bpm，全曲时长随核心换算显示", () => {
    const { onBpmChange } = renderPanel(null);
    expect(screen.getByText(/全曲约 1\.5 秒 · 共 3 音/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("跟弹速度（BPM）"), {
      target: { value: "60" },
    });
    expect(onBpmChange).toHaveBeenCalledWith(60);
    expect(
      screen.getByText(/点「跟弹播放」，当前弦、徽位、指法会逐音亮在这里/),
    ).toBeInTheDocument();
  });

  it("引擎未就绪诚实降级，不编造提示", () => {
    render(
      <FollowScorePanel
        notes={NOTES}
        bpm={120}
        onBpmChange={() => {}}
        beatsPerBar={4}
        playingIndex={null}
        isPlaying={false}
        onPlay={() => {}}
        onStop={() => {}}
        wasmReady={false}
      />,
    );
    expect(screen.getByText(/跟弹动态谱核心还没加载好/)).toBeInTheDocument();
  });
});
