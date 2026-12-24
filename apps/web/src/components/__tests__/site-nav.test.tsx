/**
 * @vitest-environment jsdom
 *
 * 全站顶栏的两条交互契约：
 * ① 点空白处收起已展开的分组（浏览器不会替 `<details>` 做这件事）；
 * ② 路由一变就收起（点完链接菜单还开着会挡住内容）。
 *
 * 这两条都只在真交互里生效，单元测试量不到「菜单挡住内容」这种观感问题，
 * 但能钉住「点了没反应」——那是最容易被当成页面坏了的一类 bug。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, fireEvent, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

const h = vi.hoisted(() => ({ pathname: "/translate" }));

vi.mock("next/navigation", () => ({
  usePathname: () => h.pathname,
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
  } & React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { SiteNav } from "../site-nav";

describe("SiteNav · 分组开合", () => {
  beforeEach(() => {
    h.pathname = "/translate";
  });

  it("当前分组有「当前页」标记，其他分组没有", () => {
    const { container } = render(<SiteNav />);

    /*
     * 2026-12-03：标记从「文字后面跟一颗 4px 圆点」换成「标题下一条朱砂」，
     * 因为 14px 字号下「打谱•」看起来就是标点漏了出来。
     *
     * 断言跟着换，并且比原来严：原先只数 `summary span[aria-hidden]` 的个数，
     * 数对了也不证明「那颗点就该在这个分组上」。现在直接查**哪个** summary
     * 拿到了 `aria-current` 与 `data-active`——两者都是真实语义，
     * 不是靠形状倒推。
     */
    const summaries = [...container.querySelectorAll("summary")];
    expect(summaries.length).toBeGreaterThan(1);

    const marked = summaries.filter(
      (s) => s.getAttribute("aria-current") === "true",
    );
    expect(marked).toHaveLength(1);
    expect(marked[0].getAttribute("data-active")).toBe("true");
    // 而且落在「打谱」这一组上——/translate 是它的子页
    expect(marked[0].textContent).toContain("打谱");
  });

  it("点空白处收起已展开的分组", () => {
    const { container } = render(<SiteNav />);
    const details = container.querySelector("details")!;
    details.setAttribute("open", "");
    expect(details.hasAttribute("open")).toBe(true);

    fireEvent.pointerDown(document.body);
    expect(details.hasAttribute("open")).toBe(false);
  });

  it("点分组内部不会误收起（点链接时菜单要能点得到）", () => {
    const { container } = render(<SiteNav />);
    const details = container.querySelector("details")!;
    details.setAttribute("open", "");
    const link = details.querySelector("a")!;

    fireEvent.pointerDown(link);
    expect(details.hasAttribute("open")).toBe(true);
  });

  it("路由变化时收起（点完链接菜单不挡内容）", () => {
    const { container, rerender } = render(<SiteNav />);
    const details = container.querySelector("details")!;
    details.setAttribute("open", "");

    h.pathname = "/qin-board";
    act(() => {
      rerender(<SiteNav />);
    });
    expect(details.hasAttribute("open")).toBe(false);
  });

  it("在「设置」页时直链标成当前页", () => {
    h.pathname = "/settings";
    const { container } = render(<SiteNav />);
    const settings = container.querySelector('a[href="/settings"]')!;
    expect(settings).toHaveAttribute("aria-current", "page");
  });
});
