/**
 * @vitest-environment jsdom
 *
 * 单功能页外壳的版式契约。
 *
 * 2026-11-30：真浏览器逐页验收时发现，功能页内容卡贴顶排布，
 * 1440×900 投屏下卡片下方留 500px 空白，看起来像没做完的草稿。
 * jsdom 量不到布局，所以这里钉住**产生该布局的类名组合**：
 * 内容区必须是 flex 列 + justify-center（短页居中），同时保留 flex-1
 * 与 pb-16（长页自然撑开、不被裁切）。删掉任一处这条测试会红。
 */
import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { FeatureShell } from "../feature-shell";

vi.mock("next/navigation", () => ({
  usePathname: () => "/translate",
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

describe("FeatureShell · 功能页外壳版式", () => {
  it("短内容页垂直居中，且长内容页仍能撑开滚动", () => {
    const { container } = render(
      <FeatureShell title="简谱转减字" description="把数字变成减字谱">
        <p>内容卡</p>
      </FeatureShell>,
    );
    const main = container.querySelector("main");
    expect(main).not.toBeNull();
    const cls = main?.className ?? "";
    // 居中所需：flex 容器 + 列方向 + 主轴居中
    expect(cls).toContain("flex");
    expect(cls).toContain("flex-col");
    expect(cls).toContain("justify-center");
    // 长页保护：占满剩余高度 + 底部留白，不裁切
    expect(cls).toContain("flex-1");
    expect(cls).toContain("pb-16");
    // 单列限宽不能被改成多列
    expect(cls).toContain("max-w-4xl");
    expect(cls).not.toMatch(/grid-cols-2/);
  });

  it("标题与内容仍在同一列，内容卡材质未变", () => {
    const { container, getByRole } = render(
      <FeatureShell title="调音与定弦" description="对着麦克风调七根弦">
        <button type="button">开始调音</button>
      </FeatureShell>,
    );
    expect(getByRole("heading", { name: "调音与定弦" })).toBeInTheDocument();
    expect(getByRole("button", { name: "开始调音" })).toBeInTheDocument();
    const card = container.querySelector("main > div");
    expect(card?.className).toContain("bg-[var(--paper)]");
    expect(container.querySelector("nav")).toBeInTheDocument();
    expect(container.querySelector("footer")).toBeInTheDocument();
  });
});
