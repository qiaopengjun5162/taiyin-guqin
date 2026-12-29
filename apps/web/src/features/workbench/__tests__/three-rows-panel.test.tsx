/**
 * @vitest-environment jsdom
 *
 * 三行对照前端接线测试（#84 前端，规格 docs/sdd/three-rows-frontend）：
 * 三行渲染、泛按散标记、拍号变化标注、出处输入与本机保存。
 *
 * 这里以核心 JSON 形状的夹具替身守**前端接线**：提交态 .wasm 比
 * #84 核心旧（无 threeRows/toneMarker 字段），真实 WASM 路径由
 * aligned-rows-panel.test.tsx 与薄壳归一测试守，核心派生判据在
 * Rust 单测守，生产 / 预览现编 WASM 走真核心。
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { NoteColumn } from "@/lib/types";

vi.mock("@/lib/client", () => ({
  formatAlignedRows: (
    notes: NoteColumn[],
    options: {
      beatsPerBar?: number;
      meterChanges?: Array<{ atIndex: number; beatsPerBar: number }>;
      provenance?: Record<string, string | null> | null;
    } = {},
  ) => {
    const meterChanges = options.meterChanges ?? [];
    const toneMarker = notes.map((n) =>
      n.jianpuNumber === "0" ? "休止" : (n.jianzi.toneType ?? "未知"),
    );
    const provenance = Object.fromEntries(
      Object.entries(options.provenance ?? {}).filter(
        ([, v]) => typeof v === "string" && v.trim() !== "",
      ),
    );
    return {
      tuningId: "zhengdiao",
      ...(Object.keys(provenance).length > 0 ? { provenance } : {}),
      meterChanges,
      rows: {
        staff: notes.map((_, i) => `C${3 + i}`),
        jianpu: notes.map((n) => n.jianpuNumber),
        jianzi: notes.map((n) => `${n.jianzi.toneType ?? ""}字`),
        tab: notes.map(() => "散·1弦"),
        toneMarker,
      },
      threeRows: {
        staff: notes.map((_, i) => `C${3 + i}`),
        jianpu: notes.map((n) => n.jianpuNumber),
        jianzi: notes.map((n) => `${n.jianzi.toneType ?? ""}字`),
      },
      columns: notes.map((n, i) => {
        const change = meterChanges.find((m) => m.atIndex === i);
        return {
          index: i,
          bar: 1,
          sectionOrdinal: 0,
          staff: `C${3 + i}`,
          jianpu: n.jianpuNumber,
          jianpuSource: "score",
          jianzi: `${n.jianzi.toneType ?? ""}字`,
          tab: "散·1弦",
          toneMarker: toneMarker[i],
          beatsPerBar: change?.beatsPerBar ?? options.beatsPerBar ?? 4,
          meterChange: Boolean(change),
          components: [],
          trace: [],
          frequencyHz: 130.8,
          centsDeviation: 0,
          readability: 100,
          readabilityBand: "clear",
        };
      }),
      summary: {
        noteCount: notes.length,
        readability: 100,
        clear: notes.length,
        review: 0,
        hard: 0,
        caveat: "可读性分是内部代理指标",
      },
    };
  },
}));

import { AlignedRowsPanel } from "../aligned-rows-panel";

let seq = 0;
function note(toneType: "散" | "按" | "泛", jianpuNumber: string): NoteColumn {
  seq += 1;
  return {
    id: `n${seq}`,
    jianpuNumber: jianpuNumber as NoteColumn["jianpuNumber"],
    jianpuOctave: "",
    jianpuDot: false,
    duration: "四分",
    jianzi: {
      toneType,
      rhythmMode: null,
      leftFinger: toneType === "散" ? null : "大",
      hui: toneType === "散" ? null : "九",
      fen: null,
      slide: null,
      rightAction: "挑",
      stringNumber: "一",
    },
  };
}

const notes = () => [note("散", "5"), note("按", "6"), note("泛", "1")];

beforeEach(() => {
  window.localStorage.clear();
});

describe("三行对照接线", () => {
  it("切到三行：五线/简谱/减字/音色同列，泛按散标记上屏，无 TAB 行", () => {
    render(
      <AlignedRowsPanel
        notes={notes()}
        tuningId="zhengdiao"
        beatsPerBar={4}
        wasmReady
        title="测试曲"
      />,
    );
    expect(screen.getByText("TAB")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "三行对照" }));
    expect(screen.queryByText("TAB")).not.toBeInTheDocument();
    expect(screen.getByText("拍号")).toBeInTheDocument();
    expect(screen.getByText("音色")).toBeInTheDocument();
    expect(screen.getByText("散")).toBeInTheDocument();
    expect(screen.getByText("按")).toBeInTheDocument();
    expect(screen.getByText("泛")).toBeInTheDocument();
    expect(screen.getByText(/音色行是泛 \/ 按 \/ 散标记/)).toBeInTheDocument();
  });

  it("出处四要素填写后回显并按曲名存本机", () => {
    render(
      <AlignedRowsPanel
        notes={notes()}
        tuningId="zhengdiao"
        beatsPerBar={4}
        wasmReady
        title="测试曲"
      />,
    );
    expect(screen.getByTestId("provenance-line")).toHaveTextContent("未标注");
    fireEvent.change(screen.getByLabelText("谱集名"), {
      target: { value: "某谱集" },
    });
    fireEvent.change(screen.getByLabelText("版本 / 馆藏"), {
      target: { value: "某馆藏本" },
    });
    fireEvent.change(screen.getByLabelText("卷次 / 页码"), {
      target: { value: "卷上 · 3页" },
    });
    fireEvent.change(screen.getByLabelText("流派 / 打谱人"), {
      target: { value: "浙派" },
    });
    const line = screen.getByTestId("provenance-line");
    expect(line).toHaveTextContent("出处（标注，非核验）");
    expect(line).toHaveTextContent("谱集名：某谱集");
    expect(line).toHaveTextContent("版本 / 馆藏：某馆藏本");
    expect(line).toHaveTextContent("卷次 / 页码：卷上 · 3页");
    expect(line).toHaveTextContent("流派 / 打谱人：浙派");
    const saved = window.localStorage.getItem("taiyin-three-rows:测试曲");
    expect(saved).toContain("某谱集");
    expect(saved).toContain("浙派");
  });

  it("选中音标注拍号变化：拍号行标记、列表出现、删除后消失", () => {
    const { container } = render(
      <AlignedRowsPanel
        notes={notes()}
        tuningId="zhengdiao"
        beatsPerBar={4}
        wasmReady
        editingIndex={1}
        title="测试曲"
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "在选中音处标拍号变化" }),
    );
    expect(screen.getByText(/第 2 音起 · 3 拍\/小节/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "三行对照" }));
    expect(screen.getByText("3 拍")).toBeInTheDocument();
    expect(
      container.querySelectorAll("td[data-meter-change]").length,
    ).toBeGreaterThan(0);
    fireEvent.click(
      screen.getByRole("button", { name: "删除第 2 音的拍号变化" }),
    );
    expect(screen.queryByText(/第 2 音起/)).not.toBeInTheDocument();
    expect(screen.queryByText("3 拍")).not.toBeInTheDocument();
  });

  it("未选中音时拍号标注按钮禁用并给提示", () => {
    render(
      <AlignedRowsPanel
        notes={notes()}
        tuningId="zhengdiao"
        beatsPerBar={4}
        wasmReady
        title="测试曲"
      />,
    );
    expect(
      screen.getByRole("button", { name: "在选中音处标拍号变化" }),
    ).toBeDisabled();
    expect(screen.getByText(/先点选谱面上一个音/)).toBeInTheDocument();
  });

  it("已存标注超出谱长时显式报错且仍可删除恢复", () => {
    window.localStorage.setItem(
      "taiyin-three-rows:测试曲",
      JSON.stringify({
        provenance: {},
        meterChanges: [{ atIndex: 9, beatsPerBar: 3 }],
      }),
    );
    render(
      <AlignedRowsPanel
        notes={notes()}
        tuningId="zhengdiao"
        beatsPerBar={4}
        wasmReady
        title="测试曲"
      />,
    );
    expect(screen.getByText(/超出当前谱长/)).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "删除第 10 音的拍号变化" }),
    );
    expect(screen.queryByText(/超出当前谱长/)).not.toBeInTheDocument();
    expect(screen.getByText("五线")).toBeInTheDocument();
  });
});
