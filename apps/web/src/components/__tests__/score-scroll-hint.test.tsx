/**
 * @vitest-environment jsdom
 *
 * 谱面横向滚动提示：只在真的溢出时出现，滚到边界就消失。
 *
 * # 这个文件在守什么
 *
 * 2026-11-29 实测：390px 手机上「小节换行 / 等宽小节」两种布局、
 * **全部三种疏密都会溢出**（14~96px）。而移动端滚动条默认不显示，
 * 用户看到的是「一行只有 3 个音」，不知道右边还有第 4 个。
 *
 * 加的提示必须满足两条，缺一条就是假提示：
 *   ① 不溢出时不出现（否则每首短谱都在喊「可以滑」，变成噪声）
 *   ② 滚到某一端时，那一端的提示消失（否则永远指着不存在的方向）
 *
 * jsdom 不做布局，`scrollWidth` / `clientWidth` 恒为 0，所以这里**手动桩**
 * 这两个只读属性，再触发 scroll 事件——测的是判定逻辑，不是真实像素。
 * 真实像素由 `scripts/verify-layout-geometry.mjs` 在真浏览器里量。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { ScoreView } from "../score-view";
import type { NoteColumn } from "@/lib/types";

/** 造 n 个散音音符（不需要减字引擎也能渲染）。 */
function makeNotes(n: number): NoteColumn[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `n${i}`,
    jianpuNumber: "5",
    jianpuOctave: "",
    jianpuDot: false,
    duration: "四分",
    jianzi: {
      toneType: "散",
      rhythmMode: null,
      leftFinger: null,
      hui: null,
      fen: null,
      slide: null,
      rightAction: "勹",
      stringNumber: "三",
    },
  })) as NoteColumn[];
}

/**
 * 把容器的 scrollWidth / clientWidth 桩成指定值，并派发一次 scroll。
 *
 * `scrollLeft` 是可写属性，直接赋值即可。
 */
function stubScroll(
  el: HTMLElement,
  { scrollWidth, clientWidth, scrollLeft = 0 }: { scrollWidth: number; clientWidth: number; scrollLeft?: number },
) {
  Object.defineProperty(el, "scrollWidth", { configurable: true, value: scrollWidth });
  Object.defineProperty(el, "clientWidth", { configurable: true, value: clientWidth });
  Object.defineProperty(el, "scrollLeft", { configurable: true, writable: true, value: scrollLeft });
  act(() => {
    el.dispatchEvent(new Event("scroll"));
  });
}

/** 从渲染结果里找出谱面容器。 */
function findShell(container: HTMLElement): HTMLElement | null {
  return container.querySelector("[data-score-layout]") as HTMLElement | null;
}

const rightHint = () => document.querySelector('[data-testid="scroll-hint-right"]');
const leftHint = () => document.querySelector('[data-testid="scroll-hint-left"]');

describe("谱面横向滚动提示", () => {
  let origRO: typeof ResizeObserver | undefined;

  beforeEach(() => {
    // jsdom 没有 ResizeObserver；组件里已做存在性判断，这里显式移除避免干扰
    origRO = (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
    delete (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
  });

  afterEach(() => {
    if (origRO) (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver = origRO;
  });

  it("不溢出时两个提示都不出现", () => {
    const { container } = render(
      <ScoreView notes={makeNotes(4)} layout="barline" beatsPerBar={4} />,
    );
    const shell = findShell(container);
    expect(shell).not.toBeNull();
    stubScroll(shell!, { scrollWidth: 300, clientWidth: 300 });

    expect(rightHint()).toBeNull();
    expect(leftHint()).toBeNull();
  });

  it("溢出且停在最左：只出现右提示", () => {
    const { container } = render(
      <ScoreView notes={makeNotes(8)} layout="barline" beatsPerBar={4} />,
    );
    const shell = findShell(container)!;
    stubScroll(shell, { scrollWidth: 400, clientWidth: 300, scrollLeft: 0 });

    expect(rightHint()).not.toBeNull();
    expect(leftHint()).toBeNull();
  });

  it("滚到最右：右提示消失、左提示出现", () => {
    const { container } = render(
      <ScoreView notes={makeNotes(8)} layout="barline" beatsPerBar={4} />,
    );
    const shell = findShell(container)!;
    // scrollLeft = scrollWidth - clientWidth 即「已到最右」
    stubScroll(shell, { scrollWidth: 400, clientWidth: 300, scrollLeft: 100 });

    expect(rightHint()).toBeNull();
    expect(leftHint()).not.toBeNull();
  });

  it("滚到中间：两个提示同时出现（两边都有内容）", () => {
    const { container } = render(
      <ScoreView notes={makeNotes(12)} layout="barline" beatsPerBar={4} />,
    );
    const shell = findShell(container)!;
    stubScroll(shell, { scrollWidth: 600, clientWidth: 300, scrollLeft: 100 });

    expect(rightHint()).not.toBeNull();
    expect(leftHint()).not.toBeNull();
  });

  it("容器上标出溢出状态，供视觉闸门与人工排查读取", () => {
    const { container } = render(
      <ScoreView notes={makeNotes(8)} layout="barline" beatsPerBar={4} />,
    );
    const shell = findShell(container)!;

    stubScroll(shell, { scrollWidth: 400, clientWidth: 300 });
    expect(shell.getAttribute("data-overflowing")).toBe("1");

    stubScroll(shell, { scrollWidth: 300, clientWidth: 300 });
    expect(shell.getAttribute("data-overflowing")).toBe("0");
  });

  it("flow 布局折行，不会溢出，因此不出现提示", () => {
    const { container } = render(
      <ScoreView notes={makeNotes(12)} layout="flow" beatsPerBar={4} />,
    );
    const shell = findShell(container)!;
    // flow 是 flex-wrap + overflow visible，实测 scrollWidth == clientWidth
    stubScroll(shell, { scrollWidth: 300, clientWidth: 300 });

    expect(rightHint()).toBeNull();
    expect(leftHint()).toBeNull();
  });
});
