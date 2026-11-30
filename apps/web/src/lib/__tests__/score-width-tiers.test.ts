/**
 * @vitest-environment jsdom
 *
 * 谱面行宽三档必须**真的产生三种宽度**。
 *
 * # 这个文件在守什么
 *
 * 2026-11-29 实测发现一个静默失效：`page.tsx` 的 `<main>` 写死
 * `max-w-3xl`（768px），而谱面「宽」档是 68rem = 1088px。于是三档实测为
 *
 *   窄 574px / 中 718px / **宽 718px**   ← 宽档与中档完全一样
 *
 * 用户点「宽」以为一行能多放几个音，其实什么都没发生，界面上也没有任何提示。
 * 而当时 1447 条测试全绿——因为没有人问过「这三档真的是三种宽度吗」。
 *
 * # 这里只测纯逻辑，真实宽度归视觉闸门
 *
 * 第一版这里有一条「读 page.tsx 源码、用正则匹配 maxWidth 表达式」的断言。
 * 那是**平庸测试**：它测的是「源码文本里有没有这段字符串」，不是「三档是否
 * 真的产生三种宽度」。把 `<main>` 改写成 CSS 变量、或换个等价写法，它就假红；
 * 而真把宽度写死、只是字符串恰好长得像，它又会假绿。
 *
 * 现在分工明确：
 *   - 本文件：只测 `WIDTH_MAX_REM` 表本身（纯算术，不需要 DOM）
 *   - `scripts/verify-layout-budget.mjs`：真浏览器逐档量宽度，三档必须不同
 */

import { describe, it, expect } from "vitest";
import { WIDTH_MAX_REM, WIDTH_OPTIONS, DEFAULT_LAYOUT_PREF } from "../score-layout";

describe("谱面行宽三档", () => {
  it("三档宽度必须两两不同（否则选择器是假的）", () => {
    const widths = WIDTH_OPTIONS.map((o) => WIDTH_MAX_REM[o.id]);
    expect(new Set(widths).size).toBe(3);
    // 且必须递增：窄 < 中 < 宽
    const [narrow, normal, wide] = widths;
    expect(narrow).toBeLessThan(normal);
    expect(normal).toBeLessThan(wide);
  });

  it("宽档必须在 80rem 上限之内（否则会被封顶成中档）", () => {
    // 68rem 谱面 + 3rem 内边距 = 71rem < 80rem。
    // 这条是纯算术，能在这里守；**真实宽度是否生效**必须用真浏览器量，
    // 见 scripts/verify-layout-budget.mjs 的「三档宽度必须不同」检查。
    expect(WIDTH_MAX_REM.wide + 3).toBeLessThanOrEqual(80);
  });

  it("默认档有合理的一行容纳量（不是最窄那档）", () => {
    // 默认若是 narrow，长曲一屏只放 4 个音，滚到崩溃
    expect(DEFAULT_LAYOUT_PREF.width).not.toBe("narrow");
    expect(WIDTH_MAX_REM[DEFAULT_LAYOUT_PREF.width]).toBeGreaterThanOrEqual(48);
  });
});
