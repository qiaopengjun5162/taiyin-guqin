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

  /**
   * 跳转链接与主内容锚点是一对，必须互相指得上。
   *
   * 2026-11-30：主页一直有「跳到主内容」，功能页此前漏了——顶栏是
   * 1 个品牌 + 3 个分组 + 1 个设置，键盘用户每换一页都要先按 5 下 Tab。
   * 这里不写死 `#main-content` 字面量，而是让链接的 href 去对 main 的 id：
   * 改任何一边（或删掉 tabIndex=-1 导致焦点落不进去）都会红。
   */
  it("跳到主内容的链接指向真的 main，且 main 可接收焦点", () => {
    const { container } = render(
      <FeatureShell title="图片识别" description="拍老谱，逐格校正">
        <p>内容</p>
      </FeatureShell>,
    );
    const skip = container.querySelector<HTMLAnchorElement>('a[href^="#"]');
    expect(skip).not.toBeNull();
    expect(skip?.textContent).toContain("跳到主内容");
    const target = skip!.getAttribute("href")!.slice(1);
    const main = container.querySelector("main");
    expect(target).toBeTruthy();
    expect(main?.id).toBe(target);
    expect(main?.getAttribute("tabindex")).toBe("-1");
    // 跳转链接在 main 之外，否则 Tab 进了内容又会绕回它
    expect(main?.contains(skip)).toBe(false);
  });

  /**
   * 冻结/实验徽章的文字必须走上下文感知的语义色。
   *
   * 2026-12-24：CI 的 `Audit readability` 报 7 个功能页 FAIL——徽章写的是
   * `text-amber-900/80` 与 `/50`，画在深墨底上实测 1.57:1 与 1.31:1。
   * jsdom 算不出对比度（没有真实样式层），所以这里钉住**产生该对比度的类名**：
   * 换回任何手挑的琥珀色（`text-amber-*`）这条就红，而浏览器闸门兜住"改完还是看不见"。
   */
  it("冻结徽章的两段文字都用语义 token，不用手挑琥珀色", () => {
    const { container } = render(
      <FeatureShell title="简谱定法" description="看减字怎么读" status="frozen">
        <p>内容</p>
      </FeatureShell>,
    );
    const badge = container.querySelector("[data-feature-status='frozen']");
    expect(badge).not.toBeNull();
    // 徽章本身在页头，祖先链上没有 bg-[var(--paper)] 可依赖 → 自己必须是 token 色
    expect(badge?.className).toContain("text-[var(--ty-aux-strong)]");
    expect(badge?.className).not.toMatch(/text-amber-\d/);
    const note = badge?.querySelector("span + span");
    expect(note?.textContent).toContain("冻结维护期");
    expect(note?.className).toContain("text-[var(--ty-aux)]");
    expect(note?.className).not.toMatch(/text-amber-\d/);
  });
});
