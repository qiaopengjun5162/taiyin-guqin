/**
 * @vitest-environment jsdom
 *
 * 打谱日志面板接线测试：录入校验、本地保存、删除、导出触发。
 * 形状校验与 Markdown 排版在 dapu-log.test.ts 守。
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { DapuLogPanel } from "../dapu-log-panel";

beforeEach(() => window.localStorage.clear());

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(`打谱日志·${label}`), {
    target: { value },
  });
}

describe("DapuLogPanel", () => {
  it("记一条：列表展示四要素且本地保存", () => {
    render(<DapuLogPanel title="仙翁操" />);
    expect(screen.getByText(/暂无记录/)).toBeInTheDocument();
    fill("改了什么", "第三句气口放长");
    fill("为什么", "参照管平湖处理");
    fill("结果（可后补）", "弹下来顺了");
    fill("下次规范（可后补）", "气口先标再打");
    fireEvent.click(screen.getByRole("button", { name: "记一条日志" }));
    expect(screen.getByText(/仙翁操/)).toBeInTheDocument();
    expect(screen.getByText(/改了什么：第三句气口放长/)).toBeInTheDocument();
    expect(screen.getByText(/下次规范：气口先标再打/)).toBeInTheDocument();
    const saved = JSON.parse(
      window.localStorage.getItem("taiyin-dapu-log") ?? "[]",
    );
    expect(saved).toHaveLength(1);
    expect(saved[0].title).toBe("仙翁操");
  });

  it("缺「为什么」被指名拦下，不进列表", () => {
    render(<DapuLogPanel title="仙翁操" />);
    fill("改了什么", "吟改浅");
    fireEvent.click(screen.getByRole("button", { name: "记一条日志" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/为什么/);
    expect(screen.getByText(/暂无记录/)).toBeInTheDocument();
  });

  it("删除后回空态；导出触发下载", () => {
    const createObjectURL = vi.fn(() => "blob:mock");
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    render(<DapuLogPanel title="沧海一声笑" />);
    fill("改了什么", "泛音段放慢");
    fill("为什么", "留白不够");
    fireEvent.click(screen.getByRole("button", { name: "记一条日志" }));
    fireEvent.click(screen.getByRole("button", { name: "导出日志" }));
    expect(createObjectURL).toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: /删除 .* 沧海一声笑 的打谱日志/ }),
    );
    expect(screen.getByText(/暂无记录/)).toBeInTheDocument();
    click.mockRestore();
    vi.unstubAllGlobals();
  });
});
