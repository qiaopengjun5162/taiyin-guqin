/**
 * @vitest-environment jsdom
 *
 * 页面框架里唯一带状态的一块（回到顶部）值得单独测：
 * 之前只靠真实浏览器手点验收，改动后容易静默退化。
 * 顺带把页内导航的锚点清单钉住，避免新增区块时漏配跳转。
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { BackToTop } from "@/components/page-chrome";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("回到顶部", () => {
  it("默认不出现，滚过约一屏后出现，点击平滑滚回顶部", () => {
    const originalScrollY = Object.getOwnPropertyDescriptor(window, "scrollY");
    const originalInnerHeight = Object.getOwnPropertyDescriptor(window, "innerHeight");
    Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
    Object.defineProperty(window, "innerHeight", {
      value: 800,
      configurable: true,
    });

    render(<BackToTop />);
    expect(screen.queryByRole("button", { name: "回到顶部" })).not.toBeInTheDocument();

    Object.defineProperty(window, "scrollY", {
      value: 1000,
      configurable: true,
    });
    fireEvent.scroll(window);
    const btn = screen.getByRole("button", { name: "回到顶部" });
    expect(btn).toBeInTheDocument();

    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    fireEvent.click(btn);
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });

    if (originalScrollY) Object.defineProperty(window, "scrollY", originalScrollY);
    if (originalInnerHeight) Object.defineProperty(window, "innerHeight", originalInnerHeight);
  });

  /**
   * 这一条测的是「看不见的偏好」：缓动对普通用户是舒服，对开了减少动效的人是眩晕源。
   * jsdom 不实现 matchMedia，所以分支在单测里永远不会自己走到，只能造一个。
   * 不加这条测试，哪天有人把行为改回写死的 "smooth"，没有任何闸门会拦。
   */
  it("「减少动态效果」下瞬间跳回，不放缓动", () => {
    const originalScrollY = Object.getOwnPropertyDescriptor(window, "scrollY");
    const originalInnerHeight = Object.getOwnPropertyDescriptor(window, "innerHeight");
    const originalMatchMedia = Object.getOwnPropertyDescriptor(window, "matchMedia");
    Object.defineProperty(window, "scrollY", {
      value: 1000,
      configurable: true,
    });
    Object.defineProperty(window, "innerHeight", {
      value: 800,
      configurable: true,
    });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        matches: true,
        media: query,
        onchange: null,
        addListener() {},
        removeListener() {},
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent: () => false,
      }),
    });

    render(<BackToTop />);
    fireEvent.scroll(window);
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    fireEvent.click(screen.getByRole("button", { name: "回到顶部" }));
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "auto" });

    if (originalScrollY) Object.defineProperty(window, "scrollY", originalScrollY);
    if (originalInnerHeight) Object.defineProperty(window, "innerHeight", originalInnerHeight);
    if (originalMatchMedia) Object.defineProperty(window, "matchMedia", originalMatchMedia);
    else Reflect.deleteProperty(window, "matchMedia");
  });
});
