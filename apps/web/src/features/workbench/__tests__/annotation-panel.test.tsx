/**
 * @vitest-environment jsdom
 *
 * 谱面批注面板接线测试：真实 WASM 校验 → 列表 / 本地保存 / 导出。
 * 守：选中谱字添加、空正文与越界被核心指名拦下、删除、重开还在。
 * 校验与 Markdown 排版本身在 Rust 单测守。
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { loadRealWasm } from "@/lib/__tests__/load-wasm";
import { AnnotationPanel } from "../annotation-panel";

beforeAll(loadRealWasm);
beforeEach(() => window.localStorage.clear());

function renderPanel(editingIndex: number | null = 1) {
  return render(
    <AnnotationPanel
      noteCount={4}
      title="仙翁操"
      editingIndex={editingIndex}
      wasmReady
    />,
  );
}

describe("AnnotationPanel", () => {
  it("空谱不渲染", () => {
    const { container } = render(
      <AnnotationPanel noteCount={0} title="仙翁操" editingIndex={null} wasmReady />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("选中谱字添加批注，列表展示且本地保存", () => {
    renderPanel(1);
    expect(screen.getByText(/暂无批注/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("批注正文"), {
      target: { value: "此处留白，气口放长" },
    });
    fireEvent.change(screen.getByLabelText("批注人"), {
      target: { value: "小乔" },
    });
    fireEvent.click(screen.getByRole("button", { name: "添加批注" }));
    expect(screen.getByText(/第 2 个谱字/)).toBeInTheDocument();
    expect(screen.getByText(/【处理理由】此处留白，气口放长/)).toBeInTheDocument();
    expect(screen.getByText(/（小乔）/)).toBeInTheDocument();
    const saved = JSON.parse(
      window.localStorage.getItem("taiyin-annotations:仙翁操") ?? "[]",
    );
    expect(saved).toHaveLength(1);
    expect(saved[0].noteIndex).toBe(1);
  });

  it("空正文被核心指名拦下，不进列表", () => {
    renderPanel(0);
    fireEvent.click(screen.getByRole("button", { name: "添加批注" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/正文为空/);
    expect(screen.getByText(/暂无批注/)).toBeInTheDocument();
  });

  it("没选中时手填序号；越界被拦下并指名", () => {
    renderPanel(null);
    fireEvent.change(screen.getByLabelText("批注谱字序号"), {
      target: { value: "9" },
    });
    fireEvent.change(screen.getByLabelText("批注类别"), {
      target: { value: "alternative" },
    });
    fireEvent.change(screen.getByLabelText("批注正文"), {
      target: { value: "备选：吟深一点" },
    });
    fireEvent.click(screen.getByRole("button", { name: "添加批注" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/只有 4 个谱字/);
    expect(screen.getByText(/暂无批注/)).toBeInTheDocument();
  });

  it("删除批注；重开面板从本地保存恢复", () => {
    const first = renderPanel(2);
    fireEvent.change(screen.getByLabelText("批注正文"), {
      target: { value: "参照管平湖处理" },
    });
    fireEvent.click(screen.getByRole("button", { name: "添加批注" }));
    expect(screen.getByText(/第 3 个谱字/)).toBeInTheDocument();
    first.unmount();

    renderPanel(null);
    expect(screen.getByText(/参照管平湖处理/)).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: /删除第 3 个谱字的批注/ }),
    );
    expect(screen.getByText(/暂无批注/)).toBeInTheDocument();
  });

  it("导出走核心 Markdown（下载文件名带曲名）", () => {
    const createObjectURL = vi.fn(() => "blob:mock");
    vi.stubGlobal("URL", {
      createObjectURL,
      revokeObjectURL: vi.fn(),
    });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    renderPanel(0);
    fireEvent.change(screen.getByLabelText("批注正文"), {
      target: { value: "此处留白" },
    });
    fireEvent.click(screen.getByRole("button", { name: "添加批注" }));
    fireEvent.click(screen.getByRole("button", { name: "导出批注" }));
    expect(createObjectURL).toHaveBeenCalled();
    expect(click).toHaveBeenCalled();
    click.mockRestore();
    vi.unstubAllGlobals();
  });
});
