/**
 * 全局墨涟漪（`InkTapLayer`）。
 *
 * 这一层最容易「看起来没事、其实改坏了行为」，所以断言集中在三条边界上：
 *
 * 1. **反馈不能改行为**：节点只进 body、`pointer-events: none`，右键与中键不画；
 * 2. **键盘也得有反馈**：Enter / 空格画在当前焦点元素中心；
 * 3. **减少动态效果 = 整层不装**，不是装上去再隐藏。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { InkTapLayer } from "../ink-tap-layer";

/** jsdom 没有 matchMedia；这一层在 effect 里直接读它，不桩会抛。 */
function stubMatchMedia(reduce: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: reduce && query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

function ripples(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(".ty-ink-ripple")];
}

/** jsdom 的 getBoundingClientRect 恒为 0，需要真实尺寸时自己造一个。 */
function stubRect(el: Element, width: number, height: number, left = 0, top = 0) {
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue({
    width,
    height,
    left,
    top,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect);
}

beforeEach(() => {
  stubMatchMedia(false);
});

afterEach(() => {
  cleanup();
  ripples().forEach((n) => n.remove());
  vi.restoreAllMocks();
  vi.useRealTimers();
  Reflect.deleteProperty(window, "matchMedia");
});

describe("指针反馈", () => {
  it("主键点击在 body 上落一个装饰节点，坐标与点击处一致", () => {
    render(<InkTapLayer />);
    fireEvent.pointerDown(document.body, {
      clientX: 40,
      clientY: 70,
      button: 0,
    });

    const [node] = ripples();
    expect(node).toBeTruthy();
    expect(node.style.left).toBe("40px");
    expect(node.style.top).toBe("70px");
    // 装饰节点：读屏不该念到它
    expect(node.getAttribute("aria-hidden")).toBe("true");
    // 点的地方不是按钮/链接：给一个大一档的固定尺寸
    expect(node.style.getPropertyValue("--ty-ripple-size")).toBe("102.4px");
  });

  it("点在按钮上按元素尺寸算圈，并夹在上限内", () => {
    render(<InkTapLayer />);
    const button = document.createElement("button");
    document.body.appendChild(button);
    stubRect(button, 300, 40);

    fireEvent.pointerDown(button, { clientX: 1, clientY: 2, button: 0 });

    // 300 × 1.2 = 360 → 夹到 180，不会像「屏幕闪了一下」
    expect(ripples()[0].style.getPropertyValue("--ty-ripple-size")).toBe("180px");
    button.remove();
  });

  it("右键与中键不画：那是系统手势，不是操作", () => {
    render(<InkTapLayer />);
    fireEvent.pointerDown(document.body, { clientX: 1, clientY: 1, button: 2 });
    fireEvent.pointerDown(document.body, { clientX: 1, clientY: 1, button: 1 });
    expect(ripples()).toHaveLength(0);
  });

  it("同时最多 8 圈，连点不往主线程堆节点", () => {
    render(<InkTapLayer />);
    for (let i = 0; i < 20; i += 1) {
      fireEvent.pointerDown(document.body, {
        clientX: i,
        clientY: i,
        button: 0,
      });
    }
    expect(ripples()).toHaveLength(8);
  });

  it("animationend 到达就移除；后台标签页里靠兜底计时器", () => {
    vi.useFakeTimers();
    render(<InkTapLayer />);

    fireEvent.pointerDown(document.body, { clientX: 5, clientY: 5, button: 0 });
    expect(ripples()).toHaveLength(1);
    fireEvent.animationEnd(ripples()[0]);
    expect(ripples()).toHaveLength(0);

    fireEvent.pointerDown(document.body, { clientX: 6, clientY: 6, button: 0 });
    expect(ripples()).toHaveLength(1);
    // 动画在后台被暂停时 animationend 永远不来，1200ms 后必须自己收
    vi.advanceTimersByTime(1200);
    expect(ripples()).toHaveLength(0);
  });
});

describe("键盘反馈", () => {
  it("Enter 画在当前焦点元素中心（不是鼠标位置）", () => {
    render(<InkTapLayer />);
    const button = document.createElement("button");
    document.body.appendChild(button);
    stubRect(button, 100, 40, 200, 300);
    button.focus();

    fireEvent.keyDown(button, { key: "Enter" });

    const [node] = ripples();
    expect(node.style.left).toBe("250px"); // 200 + 100/2
    expect(node.style.top).toBe("320px"); // 300 + 40/2
    button.remove();
  });

  it("焦点不在可交互元素上就不画（否则读屏用户会看到凭空一圈）", () => {
    render(<InkTapLayer />);
    const div = document.createElement("div");
    div.tabIndex = 0;
    document.body.appendChild(div);
    div.focus();

    fireEvent.keyDown(div, { key: "Enter" });
    expect(ripples()).toHaveLength(0);
    div.remove();
  });
});

describe("底色与开关", () => {
  it.each([
    ["rgba(250, 248, 243, 1)", "paper"],
    ["rgb(28, 27, 26)", "ink"],
    ["rgba(0, 0, 0, 0.2)", "ink"], // 太透明，不算底色
  ])("%s → %s", (backgroundColor, expected) => {
    vi.spyOn(window, "getComputedStyle").mockReturnValue({
      backgroundColor,
    } as CSSStyleDeclaration);
    render(<InkTapLayer />);
    fireEvent.pointerDown(document.body, { clientX: 1, clientY: 1, button: 0 });
    expect(ripples()[0].dataset.on).toBe(expected);
  });

  it("开了「减少动态效果」就整层不装，而不是装上去再隐藏", () => {
    stubMatchMedia(true);
    render(<InkTapLayer />);
    fireEvent.pointerDown(document.body, { clientX: 1, clientY: 1, button: 0 });
    expect(ripples()).toHaveLength(0);
  });

  it("卸载后不再有反馈节点（路由切换不留监听器）", () => {
    const view = render(<InkTapLayer />);
    view.unmount();
    fireEvent.pointerDown(document.body, { clientX: 1, clientY: 1, button: 0 });
    expect(ripples()).toHaveLength(0);
  });
});
