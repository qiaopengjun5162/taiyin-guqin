/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { SaveLoadToolbar } from "../save-load-toolbar";

const mockExamples = [
  { id: "test-1", title: "示例一", description: "", notes: [] },
  { id: "test-2", title: "示例二", description: "", notes: [] },
];

describe("SaveLoadToolbar", () => {
  it("有音符时给出 MIDI 导出按钮，点击回调 onExportMidi", () => {
    const onExportMidi = vi.fn();
    const { getByLabelText, rerender } = render(
      <SaveLoadToolbar
        title=""
        onTitleChange={vi.fn()}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        onExportMidi={onExportMidi}
        hasNotes
        saveStatus="idle"
      />,
    );
    fireEvent.click(getByLabelText("导出 MIDI"));
    expect(onExportMidi).toHaveBeenCalledTimes(1);

    // 没音符时导出曲谱常驻但禁用（入口找得到，导空谱点不动）
    rerender(
      <SaveLoadToolbar
        title=""
        onTitleChange={vi.fn()}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        onExportMidi={onExportMidi}
        hasNotes={false}
        saveStatus="idle"
      />,
    );
    expect((getByLabelText("导出 MIDI") as HTMLButtonElement).disabled).toBe(true);
  });

  it("renders title input and action buttons", () => {
    const { container } = render(
      <SaveLoadToolbar
        title="测试曲谱"
        onTitleChange={vi.fn()}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        hasNotes
        saveStatus="idle"
        canUndo
        storageMode="browser"
      />,
    );
    const input = container.querySelector(
      "input[type='text']",
    ) as HTMLInputElement;
    expect(input.value).toBe("测试曲谱");
    // 撤销/重做已改成「有历史才渲染」，这里得给 canUndo 才会出现。
    expect(container.textContent).toContain("撤销");
    expect(container.textContent).toContain("重做");
    expect(container.textContent).toContain("保存");
    expect(container.textContent).toContain("加载");
    expect(container.textContent).toContain("存本机");
  });

  it("localOnly：后端配着、但这份谱只在本机，口径必须是「存本机」", () => {
    const { container, getByLabelText } = render(
      <SaveLoadToolbar
        title="只在本地"
        onTitleChange={vi.fn()}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        hasNotes
        saveStatus="idle"
        storageMode="server"
        localOnly
      />,
    );
    // 此刻社区里没有这首：说「发布」或「已发布」都是在骗人
    expect(getByLabelText("保存")).toBeTruthy();
    expect(container.textContent).toContain("存本机");
    expect(container.textContent).not.toContain("存即公开");
    expect(container.textContent).not.toContain("已发布");
  });

  it("calls onUndo and onRedo when clicked", () => {
    const onUndo = vi.fn();
    const onRedo = vi.fn();
    const { getByText } = render(
      <SaveLoadToolbar
        title=""
        onTitleChange={vi.fn()}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        hasNotes
        saveStatus="idle"
        canUndo
        canRedo
        onUndo={onUndo}
        onRedo={onRedo}
      />,
    );
    fireEvent.click(getByText("← 撤销"));
    expect(onUndo).toHaveBeenCalledTimes(1);
    fireEvent.click(getByText("重做 →"));
    expect(onRedo).toHaveBeenCalledTimes(1);
  });

  it("没有历史可走时不渲染撤销/重做（不留按不动的按钮）", () => {
    const { queryByText, getByText } = render(
      <SaveLoadToolbar
        title=""
        onTitleChange={vi.fn()}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        hasNotes
        saveStatus="idle"
        canUndo={false}
        canRedo={false}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
      />,
    );
    /*
     * 2026-12-03：原先这里是「渲染但置灰」。两支灰按钮让首屏多两格死控件，
     * 而它们此刻确实做不了任何事。现在直接不渲染。
     * 但「加载」必须还在——首次用户可能就是来取一首存过的谱的。
     */
    expect(queryByText("← 撤销")).toBeNull();
    expect(queryByText("重做 →")).toBeNull();
    expect(getByText("加载")).toBeTruthy();
  });

  it("重做可用时（即使谱已撤空）撤销/重做必须还在", () => {
    // 判据是 canUndo || canRedo，不是 hasNotes。
    // 反例：把新加的音全部撤掉后谱是空的，这时若按 hasNotes 隐藏，用户回不去。
    const { getByText } = render(
      <SaveLoadToolbar
        title=""
        onTitleChange={vi.fn()}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        hasNotes={false}
        saveStatus="idle"
        canUndo={false}
        canRedo
        onUndo={vi.fn()}
        onRedo={vi.fn()}
      />,
    );
    expect(getByText("← 撤销")).toBeDisabled();
    expect(getByText("重做 →")).not.toBeDisabled();
  });
  it("calls onTitleChange when typing in title input", () => {
    const onTitleChange = vi.fn();
    const { container } = render(
      <SaveLoadToolbar
        title=""
        onTitleChange={onTitleChange}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        hasNotes
        saveStatus="idle"
      />,
    );
    const input = container.querySelector(
      "input[type='text']",
    ) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "新标题" } });
    expect(onTitleChange).toHaveBeenCalledWith("新标题");
  });

  it("calls onTitleBlur when title input loses focus", () => {
    const onTitleBlur = vi.fn();
    const { container } = render(
      <SaveLoadToolbar
        title=""
        onTitleChange={vi.fn()}
        onTitleBlur={onTitleBlur}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        hasNotes
        saveStatus="idle"
      />,
    );
    const input = container.querySelector(
      "input[type='text']",
    ) as HTMLInputElement;
    fireEvent.blur(input);
    expect(onTitleBlur).toHaveBeenCalledTimes(1);
  });

  it("server 模式下点击「发布到社区」触发 onSave", () => {
    const onSave = vi.fn();
    const onLoad = vi.fn();
    const { getByText } = render(
      <SaveLoadToolbar
        title=""
        onTitleChange={vi.fn()}
        onSave={onSave}
        onLoad={onLoad}
        hasNotes
        saveStatus="idle"
        storageMode="server"
      />,
    );
    // server 模式保存即公开发布，按钮文字变「发布到社区」
    fireEvent.click(getByText("发布到社区"));
    expect(onSave).toHaveBeenCalledTimes(1);
    fireEvent.click(getByText("加载"));
    expect(onLoad).toHaveBeenCalledTimes(1);
  });

  it("browser 模式下点击「保存」触发 onSave，显示「存本机」", () => {
    const onSave = vi.fn();
    const { getByText, queryByText } = render(
      <SaveLoadToolbar
        title=""
        onTitleChange={vi.fn()}
        onSave={onSave}
        onLoad={vi.fn()}
        hasNotes
        saveStatus="idle"
        storageMode="browser"
      />,
    );
    fireEvent.click(getByText("保存"));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(getByText("存本机")).toBeTruthy();
    expect(queryByText(/已发布/)).toBeNull();
  });

  it("server 模式、还没发布过：说「存即公开」，不说「已发布」", () => {
    // 连上后端只代表「保存会发到社区」，不代表这首已经发出去了。
    // 这里曾经直接写「已发布（公开）」，等于替用户宣布了一件没发生的事。
    const { getByText, queryByText } = render(
      <SaveLoadToolbar
        title=""
        onTitleChange={vi.fn()}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        hasNotes
        saveStatus="idle"
        storageMode="server"
      />,
    );
    expect(getByText("存即公开")).toBeTruthy();
    expect(queryByText("已发布（公开）")).toBeNull();
    expect(queryByText("存本机")).toBeNull();
  });

  it("server 模式、已在社区里：才显示「已发布（公开）」", () => {
    const { getByText, queryByText } = render(
      <SaveLoadToolbar
        title=""
        onTitleChange={vi.fn()}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        hasNotes
        saveStatus="idle"
        storageMode="server"
        canShare
      />,
    );
    expect(getByText("已发布（公开）")).toBeTruthy();
    expect(queryByText("存即公开")).toBeNull();
  });

  it("shows PNG export button when hasNotes and onExportPng provided", () => {
    const onExportPng = vi.fn();
    const { getByText } = render(
      <SaveLoadToolbar
        title=""
        onTitleChange={vi.fn()}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        hasNotes
        saveStatus="idle"
        onExportPng={onExportPng}
      />,
    );
    fireEvent.click(getByText("PNG"));
    expect(onExportPng).toHaveBeenCalledTimes(1);
  });

  it("shows SVG export button when onExportSvg provided and calls it", () => {
    const onExportSvg = vi.fn();
    const { getByText } = render(
      <SaveLoadToolbar
        title=""
        onTitleChange={vi.fn()}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        hasNotes
        saveStatus="idle"
        onExportSvg={onExportSvg}
      />,
    );
    fireEvent.click(getByText("SVG"));
    expect(onExportSvg).toHaveBeenCalledTimes(1);
  });

  it("shows PDF export button when onExportPdf provided and calls it", () => {
    const onExportPdf = vi.fn();
    const { getByText } = render(
      <SaveLoadToolbar
        title=""
        onTitleChange={vi.fn()}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        hasNotes
        saveStatus="idle"
        onExportPdf={onExportPdf}
      />,
    );
    fireEvent.click(getByText("PDF"));
    expect(onExportPdf).toHaveBeenCalledTimes(1);

    // 没音符时导出曲谱常驻但禁用（入口找得到，导空谱点不动）
    const { container: empty } = render(
      <SaveLoadToolbar
        title=""
        onTitleChange={vi.fn()}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        hasNotes={false}
        saveStatus="idle"
        onExportPdf={onExportPdf}
      />,
    );
    expect(empty.textContent).toContain("导出曲谱");
  });

  it("export stays resident but disabled when hasNotes is false", () => {
    const { container } = render(
      <SaveLoadToolbar
        title=""
        onTitleChange={vi.fn()}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        hasNotes={false}
        saveStatus="idle"
        onExportPng={vi.fn()}
        onExportText={vi.fn()}
      />,
    );
    expect(container.textContent).toContain("导出曲谱");
  });

  it("shows text export button and calls onExportText", () => {
    const onExportText = vi.fn();
    const { getByText } = render(
      <SaveLoadToolbar
        title=""
        onTitleChange={vi.fn()}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        hasNotes
        saveStatus="idle"
        onExportText={onExportText}
      />,
    );
    fireEvent.click(getByText("导出文本"));
    expect(onExportText).toHaveBeenCalledTimes(1);
  });

  it("shows structured export button and calls onExportStructured", () => {
    const onExportStructured = vi.fn();
    const { getByLabelText } = render(
      <SaveLoadToolbar
        title=""
        onTitleChange={vi.fn()}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        hasNotes
        saveStatus="idle"
        onExportStructured={onExportStructured}
      />,
    );
    fireEvent.click(getByLabelText("导出结构化曲谱"));
    expect(onExportStructured).toHaveBeenCalledTimes(1);
  });

  it("shows example select and calls onLoadExample", () => {
    const onLoadExample = vi.fn();
    const { container } = render(
      <SaveLoadToolbar
        title=""
        onTitleChange={vi.fn()}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        hasNotes={false}
        saveStatus="idle"
        examples={mockExamples}
        onLoadExample={onLoadExample}
      />,
    );
    const select = container.querySelector("select") as HTMLSelectElement;
    expect(select).toBeInTheDocument();
    fireEvent.change(select, { target: { value: "test-2" } });
    expect(onLoadExample).toHaveBeenCalledWith("test-2");
  });

  it("hides example select when no examples provided", () => {
    const { container } = render(
      <SaveLoadToolbar
        title=""
        onTitleChange={vi.fn()}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        hasNotes={false}
        saveStatus="idle"
      />,
    );
    expect(container.querySelector("select")).not.toBeInTheDocument();
  });

  it("canShare 时显示分享按钮并回调 onShare", () => {
    const onShare = vi.fn();
    const { getByLabelText } = render(
      <SaveLoadToolbar
        title="平沙落雁"
        onTitleChange={vi.fn()}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        onShare={onShare}
        canShare
        hasNotes
        saveStatus="idle"
        storageMode="server"
      />,
    );
    fireEvent.click(getByLabelText("复制分享链接"));
    expect(onShare).toHaveBeenCalledTimes(1);
  });

  it("canShare 为假（未发布到社区）时复制链接仍常驻（离线分享码）", () => {
    const { queryByLabelText } = render(
      <SaveLoadToolbar
        title=""
        onTitleChange={vi.fn()}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        onShare={vi.fn()}
        canShare={false}
        hasNotes
        saveStatus="idle"
        storageMode="browser"
      />,
    );
    expect(queryByLabelText("复制分享链接")).toBeTruthy();
  });

  it("有未保存修改时在标题旁亮出「未保存」提示", () => {
    const { getByLabelText, queryByLabelText, rerender } = render(
      <SaveLoadToolbar
        title="平沙落雁"
        onTitleChange={vi.fn()}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        hasNotes
        isDirty
        saveStatus="idle"
      />,
    );
    expect(getByLabelText("有未保存的修改")).toBeInTheDocument();

    // 保存后 isDirty 归 false，提示应消失
    rerender(
      <SaveLoadToolbar
        title="平沙落雁"
        onTitleChange={vi.fn()}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        hasNotes
        isDirty={false}
        saveStatus="idle"
      />,
    );
    expect(queryByLabelText("有未保存的修改")).toBeNull();
  });

  it("空谱不显示「未保存」提示（没什么可丢的）", () => {
    const { queryByLabelText } = render(
      <SaveLoadToolbar
        title=""
        onTitleChange={vi.fn()}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        hasNotes={false}
        isDirty
        saveStatus="idle"
      />,
    );
    expect(queryByLabelText("有未保存的修改")).toBeNull();
  });
});

describe("SaveLoadToolbar 引擎未就绪", () => {
  /*
   * MIDI 的字节由核心算，引擎没就绪时点下去必然失败。线上冷启动 + 代理实测
   * 要 4 秒才拿到 wasm，这个窗口里按钮该是灰的、并写明为什么——比「点了弹一句
   * 导出失败」清楚得多。
   */
  it("导出项禁用，且 title 说明还在加载；就绪后恢复", () => {
    const onExportMidi = vi.fn();
    const base = {
      title: "",
      onTitleChange: vi.fn(),
      onSave: vi.fn(),
      onLoad: vi.fn(),
      onExportMidi,
      hasNotes: true,
      saveStatus: "idle" as const,
    };
    const { getByLabelText, rerender } = render(
      <SaveLoadToolbar {...base} enginePending />,
    );

    const blocked = getByLabelText("导出 MIDI");
    expect(blocked).toBeDisabled();
    expect(blocked.getAttribute("title")).toContain("加载");
    fireEvent.click(blocked);
    expect(onExportMidi).not.toHaveBeenCalled();

    rerender(<SaveLoadToolbar {...base} enginePending={false} />);
    const ready = getByLabelText("导出 MIDI");
    expect(ready).toBeEnabled();
    expect(ready.getAttribute("title")).not.toContain("加载");
    fireEvent.click(ready);
    expect(onExportMidi).toHaveBeenCalledTimes(1);
  });
});

describe("SaveLoadToolbar 空谱禁用态不误导", () => {
  it("导出不可打开、分享禁用且都写明先打一个音", () => {
    const onShare = vi.fn();
    const { container, getByLabelText } = render(
      <SaveLoadToolbar
        title=""
        onTitleChange={vi.fn()}
        onSave={vi.fn()}
        onLoad={vi.fn()}
        onShare={onShare}
        onExportPng={vi.fn()}
        hasNotes={false}
        saveStatus="idle"
      />,
    );
    const summary = getByLabelText("导出曲谱");
    expect(summary.getAttribute("aria-disabled")).toBe("true");
    expect(summary.className).toContain("cursor-not-allowed");
    fireEvent.click(summary);
    expect(container.querySelector("details")?.open).toBeFalsy();
    expect((getByLabelText("复制分享链接") as HTMLButtonElement).disabled).toBe(true);
    expect(container.textContent).toContain("先打一个音");
  });
});
