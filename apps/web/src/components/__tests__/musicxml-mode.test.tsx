/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

const { importMusicXml, arrangeTranscript } = vi.hoisted(() => ({
  importMusicXml: vi.fn(),
  arrangeTranscript: vi.fn(),
}));

vi.mock("@/lib/notation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/notation")>();
  return { ...actual, importMusicXml, arrangeTranscript };
});

import { MusicXmlMode } from "../jianpu-translator/musicxml-mode";
import type { JianpuArrangement } from "@/lib/taiyin-wasm";
import type { JianziCandidate } from "@/lib/generated/taiyin";
import type { MusicXmlImport, Placement, TranscriptResult } from "@/lib/notation";
import type { NoteColumn } from "@/lib/types";

function pickFile(input: HTMLInputElement, file: File) {
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  fireEvent.change(input);
}

function fileInput(container: HTMLElement) {
  return container.querySelector('input[type="file"]') as HTMLInputElement;
}

function musicXmlFile() {
  const file = new File(["<score-partwise/>"], "song.musicxml");
  Object.defineProperty(file, "text", { value: async () => "<score-partwise/>" });
  return file;
}

const EMPTY_STATS = {
  string_changes: 0,
  finger_shifts: 0,
  technique_switches: 0,
  rushed_moves: 0,
  longest_open_run: 0,
};

/** 一条候选减字：三弦散音挑，够用来验证「这一格用了哪条候选」。 */
function makeCandidate(stringNumber: number): JianziCandidate {
  return {
    score: 1,
    note: {
      note_type: "散",
      left_finger: null,
      hui: null,
      right_action: "Tiao",
      string_number: stringNumber,
      compound: null,
      ornaments: [],
      rhythm_mode: "板",
      duration: 1,
      structure_mark: null,
    },
    octave_shift: 0,
  };
}

/**
 * 一份「含休止 + 一处归位留白 + 一处编排留白」的转谱结果。
 *
 * 休止是这里的关键：`sourceIndex`（音下标）与 `eventIndex`（谱面下标）因此不同，
 * 留白位则在两套下标里各占一格。入谱与归因两条路径都要靠这套下标对齐。
 */
function makeTranscriptResult(): TranscriptResult {
  const imported: MusicXmlImport = {
    ok: true,
    fifths: -1,
    timeSignature: "4/4",
    divisions: 8,
    // 事件 0 音、1 休止、2 那个表示不了的半音、3 音、4 排不出落点的低音
    events: [
      { kind: "Note", midi: 57, durationUnits: 8, sourceIndex: 0, measure: 1, measureIndex: 0, alter: 0 },
      { kind: "Rest", midi: null, durationUnits: 8, sourceIndex: 1, measure: 1, measureIndex: 1, alter: 0 },
      { kind: "Note", midi: 51, durationUnits: 16, sourceIndex: 2, measure: 1, measureIndex: 2, alter: -1 },
      { kind: "Note", midi: 48, durationUnits: 8, sourceIndex: 3, measure: 1, measureIndex: 3, alter: 0 },
      { kind: "Note", midi: 39, durationUnits: 4, sourceIndex: 4, measure: 2, measureIndex: 0, alter: 0 },
    ],
    pitches: [57, 51, 48, 39],
    pitchesToSource: [0, 2, 3, 4],
    warnings: [],
    fatal: null,
  };
  const placement: Placement = {
    offset: 0,
    keyOffset: 0,
    octaveOffset: 0,
    notes: [
      { number: 6, octave: 0 },
      null,
      { number: 1, octave: 0 },
      { number: 3, octave: -1 },
    ],
    issues: [{ index: 1, midi: 51, reason: "chromatic" }],
  };
  const arrangement: JianpuArrangement = {
    candidates_per_note: [[makeCandidate(3)], [makeCandidate(4)], [makeCandidate(5)]],
    // 第三个可弹音排不出落点：selection 是 null，不是 0。
    selections: [0, 0, null],
    unplaced: [
      { index: 2, number: 3, octave: -1, reason: "target_octave_unreachable" },
    ],
    total_cost: 10,
    stats: EMPTY_STATS,
    greedy_stats: EMPTY_STATS,
    identical_to_greedy: false,
    phrases: [],
  };
  return {
    imported,
    placement,
    notes: [
      { number: 6, octave: 0, durationUnits: 8, duration: "四分", dotted: false, sourceIndex: 0 },
      null,
      { number: 1, octave: 0, durationUnits: 8, duration: "四分", dotted: false, sourceIndex: 3 },
      { number: 3, octave: -1, durationUnits: 4, duration: "八分", dotted: false, sourceIndex: 4 },
    ],
    arrangement,
    playableToPitch: [0, 2, 3],
    attribution: [
      {
        stage: "place",
        reason: "chromatic",
        sourceIndex: 1,
        eventIndex: 2,
        originalMidi: 51,
        userMessage: "这个音不在 1=F 的七声网格里，简谱写不出来 —— 这里留空，没有换成近邻音",
        suggestedOwner: "place",
        nextAction: "改源谱把那个音挪进调内，或在编辑器里手工补一个减字",
      },
      {
        stage: "arrange",
        reason: "target_octave_unreachable",
        sourceIndex: 3,
        eventIndex: 4,
        originalMidi: 39,
        userMessage: "这个音有指法，但都在别的八度；照原八度够不着 —— 宁可留空，也没有把八度搬走",
        suggestedOwner: "arrange",
        nextAction: "接受换八度就改源谱重导；要保住原八度就在编辑器里手工补一个减字",
      },
    ],
  };
}

describe("MusicXmlMode", () => {
  beforeEach(() => {
    importMusicXml.mockReset();
    arrangeTranscript.mockReset();
  });

  it("说明文字与文件入口存在", () => {
    const { container } = render(<MusicXmlMode onSelect={vi.fn()} />);
    expect(container.textContent).toContain("未压缩 MusicXML");
    expect(container.textContent).toContain("选择 MusicXML 文件");
  });

  it("W4 未全过（available=false）时首行提示可先用简谱体验同一套归位/编排", () => {
    const { queryByTestId, rerender } = render(<MusicXmlMode onSelect={vi.fn()} />);
    expect(queryByTestId("musicxml-dev-hint")).toBeNull();
    rerender(<MusicXmlMode onSelect={vi.fn()} available={false} />);
    expect(queryByTestId("musicxml-dev-hint")?.textContent).toBe(
      "五线谱文件导入开发中，可先用简谱体验同一套归位/编排",
    );
  });

  it(".mxl 首期明确提示改用未压缩 .musicxml", async () => {
    const { container } = render(<MusicXmlMode onSelect={vi.fn()} />);
    pickFile(fileInput(container), new File(["x"], "song.mxl"));
    await waitFor(() => {
      expect(container.textContent).toContain("首期暂不支持压缩 .mxl");
    });
    expect(importMusicXml).not.toHaveBeenCalled();
  });

  it("fatal 时整份拒绝进归因表的适配器环，并给出下一步", async () => {
    importMusicXml.mockReturnValue({
      ok: false,
      fifths: 0,
      timeSignature: null,
      divisions: 0,
      events: [],
      pitches: [],
      pitchesToSource: [],
      warnings: [],
      fatal: {
        code: "E_MUSICXML_UNSUPPORTED",
        reason: "tie",
        message: "连音线不支持",
        location: "measure 3",
      },
    });
    const { container, getByTestId } = render(<MusicXmlMode onSelect={vi.fn()} />);
    pickFile(fileInput(container), musicXmlFile());
    await waitFor(() => {
      expect(getByTestId("musicxml-fatal").textContent).toContain("连音线不支持");
    });
    expect(getByTestId("musicxml-fatal").textContent).toContain("measure 3");
    expect(getByTestId("musicxml-fatal").textContent).toContain("适配器环");
    // 第四列：说清「退给谁」之后还得说「现在做什么」，否则用户只知道自己没错。
    expect(getByTestId("musicxml-fatal").textContent).toContain(
      "下一步：按上面那句改掉源谱里的记号",
    );
    expect(getByTestId("attribution-summary").textContent).toContain("适配器 1");
  });

  it("整句编排后按环节分组归因：归位 1 / 编排 1", async () => {
    importMusicXml.mockReturnValue(makeTranscriptResult().imported);
    arrangeTranscript.mockReturnValue(makeTranscriptResult());
    const { container, getByTestId } = render(<MusicXmlMode onSelect={vi.fn()} />);
    pickFile(fileInput(container), musicXmlFile());
    await waitFor(() => expect(container.textContent).toContain("5 个事件 / 4 个音"));
    fireEvent.click(getByTestId("musicxml-arrange"));

    await waitFor(() =>
      expect(getByTestId("attribution-summary").textContent).toContain(
        "适配器 0 / 归位 1 / 编排 1，合计 2 条",
      ),
    );
    expect(getByTestId("attribution-group-place").textContent).toContain("第 2 个音");
    expect(getByTestId("attribution-group-arrange").textContent).toContain("第 4 个音");
  });

  it("入谱：归位留白是空格且保住时值，编排留白保住音高且减字留空", async () => {
    importMusicXml.mockReturnValue(makeTranscriptResult().imported);
    arrangeTranscript.mockReturnValue(makeTranscriptResult());
    const onSelect = vi.fn();
    const { container, getByTestId } = render(<MusicXmlMode onSelect={onSelect} />);
    pickFile(fileInput(container), musicXmlFile());
    await waitFor(() => expect(container.textContent).toContain("5 个事件 / 4 个音"));
    fireEvent.click(getByTestId("musicxml-arrange"));
    await waitFor(() => expect(getByTestId("issues-panel")).toBeInTheDocument());
    fireEvent.click(getByTestId("musicxml-confirm"));

    await waitFor(() => expect(onSelect).toHaveBeenCalledTimes(1));
    const columns = onSelect.mock.calls[0][0] as NoteColumn[];
    expect(columns).toHaveLength(4);
    // 音 1（那个半音）：空格 + 原谱二分，不是休止符。
    expect(columns[1].jianpuNumber).toBeNull();
    expect(columns[1].duration).toBe("二分");
    // 音 3（排不出落点）：音高与八度点保住，减字留空待补。
    expect(columns[3].jianpuNumber).toBe("3");
    expect(columns[3].jianpuOctave).toBe(",");
    expect(columns[3].jianzi.toneType).toBeNull();
    // 排得出落点的音照候选走。
    expect(columns[0].jianzi.stringNumber).toBe("三");
    expect(columns[0].jianpuNumber).toBe("6");
  });

  it("留白列的事件时值落不进传统时值表时整份不入谱，不拿四分顶替", async () => {
    const transcript = makeTranscriptResult();
    transcript.imported.events[2] = {
      ...transcript.imported.events[2],
      durationUnits: 1,
    };
    importMusicXml.mockReturnValue(transcript.imported);
    arrangeTranscript.mockReturnValue(transcript);
    const onSelect = vi.fn();
    const { container, getByTestId } = render(<MusicXmlMode onSelect={onSelect} />);
    pickFile(fileInput(container), musicXmlFile());
    await waitFor(() => expect(container.textContent).toContain("5 个事件 / 4 个音"));
    fireEvent.click(getByTestId("musicxml-arrange"));
    await waitFor(() => expect(getByTestId("issues-panel")).toBeInTheDocument());
    fireEvent.click(getByTestId("musicxml-confirm"));

    await waitFor(() => {
      expect(container.textContent).toContain("不会用四分音符顶替");
    });
    expect(onSelect).not.toHaveBeenCalled();
  });
});
