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

  it("当前分组有高亮圆点，其他分组没有", () => {
    const { container } = render(<SiteNav />);
    const active = container.querySelectorAll("summary");
    const dots = container.querySelectorAll("summary span[aria-hidden]");
    expect(active.length).toBeGreaterThan(0);
    expect(dots).toHaveLength(1);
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
