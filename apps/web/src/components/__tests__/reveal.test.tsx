/**
 * `useRevealRef`：滚动入场的三层兜底里，中间那层。
 *
 * 这个 hook 的价值全在「最坏情况退化成没有动画，而不是看不见」：
 * - 没有 IntersectionObserver（老浏览器 / jsdom）→ 直接标 `data-shown`；
 * - 有观察器 → 元素快进屏时才标，且只标一次；
 * - 卸载 → 断开观察，不留回调。
 *
 * 断言盯 `data-shown` 属性本身，因为 CSS 只在 `html[data-motion="ready"]` 下
 * 才把 `.ty-reveal` 设成 opacity: 0——没这个属性，元素就是正常可见内容。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { useRevealRef } from "../reveal";

function Harness() {
  const ref = useRevealRef<HTMLDivElement>();
  return <div ref={ref} data-testid="target" className="ty-reveal" />;
}

/** 假观察器：把回调与参数留出来，由测试决定「什么时候进屏」。 */
function fakeObserver() {
  const instances: {
    callback: IntersectionObserverCallback;
    options?: IntersectionObserverInit;
    observed: Element[];
    unobserved: Element[];
    disconnected: boolean;
  }[] = [];
  class FakeIO {
    state = {
      callback: (() => {}) as IntersectionObserverCallback,
      options: undefined as IntersectionObserverInit | undefined,
      observed: [] as Element[],
      unobserved: [] as Element[],
      disconnected: false,
    };
    constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
      this.state.callback = callback;
      this.state.options = options;
      instances.push(this.state);
    }
    observe(el: Element) {
      this.state.observed.push(el);
    }
    unobserve(el: Element) {
      this.state.unobserved.push(el);
    }
    disconnect() {
      this.state.disconnected = true;
    }
  }
  vi.stubGlobal("IntersectionObserver", FakeIO);
  return instances;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useRevealRef", () => {
  it("没有观察器时直接呈现最终状态，不做动画也不留白", () => {
    // jsdom 本来就没有 IntersectionObserver
    const { getByTestId } = render(<Harness />);
    expect(getByTestId("target").hasAttribute("data-shown")).toBe(true);
  });

  it("有观察器时先不标，等元素快进屏才标，且只标一次", () => {
    const instances = fakeObserver();
    const { getByTestId } = render(<Harness />);
    const el = getByTestId("target");

    expect(instances).toHaveLength(1);
    // 底部收 12%：露出一半就动，等完全进屏再动会变成「追着跑」
    expect(instances[0].options).toMatchObject({
      rootMargin: "0px 0px -12% 0px",
      threshold: 0.08,
    });
    expect(instances[0].observed).toEqual([el]);
    expect(el.hasAttribute("data-shown")).toBe(false);

    // 还没进屏：什么都不该发生
    instances[0].callback(
      [
        {
          target: el,
          isIntersecting: false,
        } as unknown as IntersectionObserverEntry,
      ],
      instances[0] as unknown as IntersectionObserver,
    );
    expect(el.hasAttribute("data-shown")).toBe(false);

    instances[0].callback(
      [
        {
          target: el,
          isIntersecting: true,
        } as unknown as IntersectionObserverEntry,
      ],
      instances[0] as unknown as IntersectionObserver,
    );
    expect(el.hasAttribute("data-shown")).toBe(true);
    // 见过一次就取消观察：滚回去再滚下来不该重演
    expect(instances[0].unobserved).toEqual([el]);
  });

  it("卸载时断开观察，不留回调", () => {
    const instances = fakeObserver();
    const view = render(<Harness />);
    view.unmount();
    expect(instances[0].disconnected).toBe(true);
  });
});
