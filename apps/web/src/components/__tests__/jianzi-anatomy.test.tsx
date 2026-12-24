/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { JianziAnatomy } from "../jianzi-anatomy";

/*
 * 拆字样本有两套「跟动」路径，都不是纯装饰：
 *
 * 1. 指针在字上移动 → 字跟着抬 3px、转 1.2 度，标尺是**归一化后**的位移。
 *    用像素直算的话，手机（168px）上一个普通手势就把字甩出 20px，字形当场认不出。
 * 2. 指到右边某一行 → 方块里对应的那个角亮起来，角标由空心变实心。
 *    没有这一条，四角编号只是装饰：用户知道「左手指法」写在左上，
 *    但看不出哪一维对应哪个角。
 *
 * 这些断言盯的是「什么情况下不动」——不动的分支才是防抖/防抖动的护栏
 * （触屏滑动、未布局、只有单边尺寸），它们比「动了」更容易在重构中被删掉。
 */

/**
 * jsdom 没有 PointerEvent。
 *
 * 不补这一层，`fireEvent.pointerMove` 会退化成普通 Event、把 `pointerType`
 * 丢掉——`pointerType === "touch"` 那条护栏永远测不到，测试照样绿。
 */
if (typeof window !== "undefined" && typeof window.PointerEvent === "undefined") {
  class PointerEventPolyfill extends MouseEvent {
    pointerId: number;
    pointerType: string;
    constructor(type: string, params: PointerEventInit = {}) {
      super(type, params);
      this.pointerId = params.pointerId ?? 1;
      this.pointerType = params.pointerType ?? "mouse";
    }
  }
  window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** 只返回 frame 的矩形；其它元素沿用 jsdom 的零矩形（这个组件只量 frame）。 */
function stubFrameRect(width: number, height: number) {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    x: 100,
    y: 100,
    left: 100,
    top: 100,
    right: 100 + width,
    bottom: 100 + height,
    width,
    height,
    toJSON: () => ({}),
  } as DOMRect);
}

function parts(container: HTMLElement) {
  const frame = container.querySelector<HTMLElement>(".ty-anatomy-frame")!;
  const glyph = container.querySelector<HTMLElement>(".ty-anatomy-glyph")!;
  const badges = Array.from(container.querySelectorAll<HTMLElement>(".ty-anatomy-badge"));
  const rows = Array.from(container.querySelectorAll<HTMLElement>("ol > li"));
  return { frame, glyph, badges, rows };
}

/** 当前高亮的象限（半透明提亮层）；没指任何一维时不存在。 */
function glow(container: HTMLElement) {
  return container.querySelector<HTMLElement>('[class*="bg-amber-500/12"]');
}

describe("JianziAnatomy", () => {
  it("把一个字拆成四个角标与四行说明，编号从 1 起", () => {
    const { container } = render(<JianziAnatomy />);
    const { badges, rows } = parts(container);
    expect(badges.map((b) => b.textContent)).toEqual(["1", "2", "3", "4"]);
    expect(rows).toHaveLength(4);
    // 每一行都是「部件 · 问什么 → 取值」的三段结构，不是三个孤立词
    expect(rows[0].textContent).toContain("左手指法");
    expect(rows[0].textContent).toContain("哪个手指按");
    expect(rows[0].textContent).toContain("大指");
  });

  it("触屏的 pointermove 是滑动手势，不跟动（否则滑动时字会乱扭）", () => {
    stubFrameRect(200, 200);
    const { container } = render(<JianziAnatomy />);
    const { frame, glyph } = parts(container);

    fireEvent.pointerMove(frame, {
      clientX: 250,
      clientY: 150,
      pointerType: "touch",
    });

    expect(frame.hasAttribute("data-live")).toBe(false);
    expect(glyph.style.transform).toBe("");
  });

  it("还没布局（宽高都是 0）时不跟动——除以 0 会得到 NaN", () => {
    // jsdom 默认矩形全是 0，正好是「样式还没算出来」那个瞬间
    const { container } = render(<JianziAnatomy />);
    const { frame, glyph } = parts(container);

    fireEvent.pointerMove(frame, { clientX: 250, clientY: 150 });

    expect(frame.hasAttribute("data-live")).toBe(false);
    expect(glyph.style.transform).toBe("");
  });

  it("只量到宽、量不到高时同样不动（正常化不能只有一半）", () => {
    stubFrameRect(200, 0);
    const { container } = render(<JianziAnatomy />);
    const { frame, glyph } = parts(container);

    fireEvent.pointerMove(frame, { clientX: 250, clientY: 150 });

    expect(frame.hasAttribute("data-live")).toBe(false);
    expect(glyph.style.transform).toBe("");
  });

  it("指针在字上移动：归一化到 ±1 再乘 3px / 1.2 度", () => {
    stubFrameRect(200, 200);
    const { container } = render(<JianziAnatomy />);
    const { frame, glyph } = parts(container);

    // 中心 (200,200)，半宽半高各 100：(250,150) → (+0.5, -0.5)
    fireEvent.pointerMove(frame, { clientX: 250, clientY: 150 });

    expect(frame.hasAttribute("data-live")).toBe(true);
    expect(glyph.style.transform).toBe("translate3d(1.50px, -1.50px, 0) rotate(0.60deg)");
  });

  it("指针离开：撤掉 data-live，位移置空而不是写 0——交还给 CSS 弹回原位", () => {
    stubFrameRect(200, 200);
    const { container } = render(<JianziAnatomy />);
    const { frame, glyph } = parts(container);

    fireEvent.pointerMove(frame, { clientX: 250, clientY: 150 });
    expect(glyph.style.transform).not.toBe("");

    fireEvent.pointerOut(frame, { relatedTarget: document.body });

    expect(frame.hasAttribute("data-live")).toBe(false);
    expect(glyph.style.transform).toBe("");
  });

  it("指到某一行：方块对应的象限亮起，角标与行首编号变实心", () => {
    const { container } = render(<JianziAnatomy />);
    const { badges, rows } = parts(container);

    expect(glow(container)).toBeNull();

    fireEvent.mouseOver(rows[0], { bubbles: true });

    // 左上角象限被提亮，角标 1 变实心，行首编号也跟着变
    expect(glow(container)?.className).toContain("left-0 top-0 h-1/2 w-1/2");
    expect(badges[0].className).toContain("bg-amber-700");
    expect(rows[0].className).toContain("bg-amber-700/10");
    expect(rows[1].className).not.toContain("bg-amber-700/10");

    // 移出列表：恢复成没指任何一维
    fireEvent.mouseOut(rows[0], { relatedTarget: document.body });
    expect(glow(container)).toBeNull();
  });

  it("键盘焦点也算「指到这一维」，失焦即撤", () => {
    const { container } = render(<JianziAnatomy />);
    const { rows } = parts(container);

    fireEvent.focus(rows[3]);
    expect(glow(container)?.className).toContain("bottom-0 right-0 h-1/2 w-1/2");

    fireEvent.blur(rows[3]);
    expect(glow(container)).toBeNull();
  });
});
