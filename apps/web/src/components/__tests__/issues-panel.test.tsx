/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { IssuesPanel } from "../jianpu-translator/issues-panel";
import type { AttributionEntry } from "@/lib/notation";

/** 造一条归因；缺省是「归位环的半音」，各用例只覆盖自己要的那几个字段。 */
function entry(over: Partial<AttributionEntry> = {}): AttributionEntry {
  return {
    stage: "place",
    reason: "chromatic",
    sourceIndex: 1,
    eventIndex: 1,
    originalMidi: 61,
    userMessage: "这个音不在 1=F 的七声网格里，简谱写不出来",
    suggestedOwner: "place",
    nextAction: "改源谱把那个音挪进调内",
    ...over,
  };
}

/** 从「适配器 a / 归位 b / 编排 c，合计 t 条」里把三个分类计数与合计抠出来。 */
function summaryCounts(
  text: string | null,
): { total: number; parts: number[]; sum: number } | null {
  const match = text?.match(
    /适配器 (\d+) \/ 归位 (\d+) \/ 编排 (\d+)，合计 (\d+) 条/,
  );
  if (!match) return null;
  const parts = [Number(match[1]), Number(match[2]), Number(match[3])];
  return {
    total: Number(match[4]),
    parts,
    sum: parts.reduce((a, b) => a + b, 0),
  };
}

describe("IssuesPanel", () => {
  it("逐音列出位置、原音高、说明与下一步；点击按 eventIndex 定位", () => {
    const onLocate = vi.fn();
    const { getByText, container } = render(
      <IssuesPanel
        attribution={[
          entry(),
          entry({
            stage: "arrange",
            reason: "target_octave_unreachable",
            sourceIndex: 4,
            // 前面有休止：谱面下标比音下标大 1。按 sourceIndex 定位就会跳错格。
            eventIndex: 5,
            originalMidi: 96,
            userMessage: "这个音有指法，但都在别的八度",
            suggestedOwner: "arrange",
            nextAction: "接受换八度就改源谱重导",
          }),
        ]}
        onLocate={onLocate}
      />,
    );
    expect(container.textContent).toContain("有 2 个音在古琴上表示不了");
    fireEvent.click(getByText(/第 2 个音 · 原音高 MIDI 61/));
    expect(onLocate).toHaveBeenCalledWith(1);
    fireEvent.click(getByText(/第 5 个音 · 原音高 MIDI 96/));
    expect(onLocate).toHaveBeenLastCalledWith(5);
    expect(container.textContent).toContain("下一步：接受换八度就改源谱重导");
    expect(container.textContent).toContain("这个音有指法，但都在别的八度");
  });

  it("三环各一条时按环节分组，分组合计与明细条数一致", () => {
    const attribution = [
      entry({
        stage: "adapter",
        reason: "unsupported_structure",
        sourceIndex: -1,
        eventIndex: -1,
        originalMidi: null,
        userMessage: "连音线（<tie>/<tied>）首期整份拒绝（measure 3）",
        suggestedOwner: "adapter",
      }),
      entry({ sourceIndex: 0, eventIndex: 0, originalMidi: 51 }),
      entry({
        stage: "arrange",
        reason: "no_candidate",
        sourceIndex: 3,
        eventIndex: 4,
        originalMidi: 39,
        userMessage: "这个音在本定弦的弦徽表里找不到任何落点",
        suggestedOwner: "arrange",
      }),
    ];
    const { getByTestId, getAllByTestId } = render(<IssuesPanel attribution={attribution} />);

    const summary = summaryCounts(getByTestId("attribution-summary").textContent);
    expect(summary).not.toBeNull();
    expect(summary!.total).toBe(3);
    expect(summary!.parts).toEqual([1, 1, 1]);
    // 三个分类之和必须等于合计（REQ-ATTR-5）。
    expect(summary!.sum).toBe(summary!.total);
    // 分组标题的条数加起来必须等于明细条数（REQ-ATTR-5）。
    const groups = getAllByTestId(/^attribution-group-/);
    expect(groups).toHaveLength(2); // 逐音的两环各一组；适配器环是整份拒绝，另成一块
    const fatalRows = getByTestId("musicxml-fatal").querySelectorAll("li").length;
    const groupCounts = groups.map((group) => {
      const m = group.textContent?.match(/环 (\d+) 条/);
      expect(m, `分组标题没写条数：${group.textContent}`).not.toBeNull();
      return Number(m![1]);
    });
    expect(groupCounts.reduce((a, b) => a + b, 0)).toBe(summary!.parts[1] + summary!.parts[2]);
    // 界面上能数到的明细行（红框里的 + 各分组里的）必须等于合计。
    const rows = getAllByTestId(/^attribution-group-/).flatMap((group) =>
      Array.from(group.querySelectorAll("li")),
    );
    expect(rows).toHaveLength(2);
    expect(fatalRows + rows.length).toBe(summary!.total);
    expect(getByTestId("musicxml-fatal").textContent).toContain("整份没有产出");
    expect(getByTestId("musicxml-fatal").textContent).toContain("measure 3");
  });

  it("空组样本下合计仍等于明细数（只有归位环 / 只有适配器环）", () => {
    const placeOnly = render(
      <IssuesPanel
        attribution={[
          entry({ sourceIndex: 0, eventIndex: 0, originalMidi: 51 }),
          entry({ sourceIndex: 2, eventIndex: 2, originalMidi: 64 }),
        ]}
      />,
    );
    const p = summaryCounts(placeOnly.getByTestId("attribution-summary").textContent);
    expect(p).not.toBeNull();
    expect(p!.parts).toEqual([0, 2, 0]);
    expect(p!.total).toBe(2);
    expect(p!.sum).toBe(p!.total);
    expect(placeOnly.getAllByTestId(/^attribution-group-/)).toHaveLength(1);
    expect(
      placeOnly.getByTestId("attribution-group-place").querySelectorAll("li"),
    ).toHaveLength(2);
    placeOnly.unmount();

    const adapterOnly = render(
      <IssuesPanel
        attribution={[
          entry({
            stage: "adapter",
            reason: "parse_error",
            sourceIndex: -1,
            eventIndex: -1,
            originalMidi: null,
          }),
        ]}
      />,
    );
    const a = summaryCounts(adapterOnly.getByTestId("attribution-summary").textContent);
    expect(a).not.toBeNull();
    expect(a!.parts).toEqual([1, 0, 0]);
    expect(a!.total).toBe(1);
    expect(a!.sum).toBe(a!.total);
    expect(adapterOnly.queryByTestId("issues-panel")).not.toBeInTheDocument();
    expect(
      adapterOnly.getByTestId("musicxml-fatal").querySelectorAll("li"),
    ).toHaveLength(1);
  });

  it("适配器环整份拒绝时给红框，且不编造「第 N 个音」", () => {
    const { getByTestId, queryByTestId } = render(
      <IssuesPanel
        attribution={[
          entry({
            stage: "adapter",
            reason: "parse_error",
            sourceIndex: -1,
            eventIndex: -1,
            originalMidi: null,
            userMessage: "MusicXML 解析失败：根元素不是 <score-partwise>",
            suggestedOwner: "adapter",
            nextAction: "在打谱软件里重新导出 MusicXML，再导一次",
          }),
        ]}
      />,
    );
    const fatal = getByTestId("musicxml-fatal");
    expect(fatal.textContent).toContain("根元素不是");
    expect(fatal.textContent).toContain("下一步：在打谱软件里重新导出 MusicXML");
    expect(fatal.textContent).not.toContain("第 0 个音");
    expect(queryByTestId("issues-panel")).not.toBeInTheDocument();
  });

  it("warnings 独立呈现，不混进归因表", () => {
    const { getByTestId, queryByTestId } = render(
      <IssuesPanel
        attribution={[]}
        warnings={[{ sourceIndex: 0, original: "1/3", rounded: "3", kind: "RoundingWarning" }]}
      />,
    );
    expect(getByTestId("musicxml-warnings").textContent).toContain("1/3");
    expect(queryByTestId("issues-panel")).not.toBeInTheDocument();
    expect(queryByTestId("attribution-summary")).not.toBeInTheDocument();
  });

  it("没有归因也没有提示时整块不渲染", () => {
    const { container } = render(<IssuesPanel attribution={[]} warnings={[]} />);
    expect(container.textContent).toBe("");
  });
});
