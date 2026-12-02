/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeAll } from "vitest";
import { render } from "@testing-library/react";
import { JianziBlock } from "../jianzi-block";
import { createEmptyState } from "@/lib/jianzi";
import { SCORE_JIANZI_BLOCK_EM } from "@/lib/score-bars";
import { loadRealWasm } from "@/lib/__tests__/load-wasm";
import type { JianziState } from "@/lib/types";

/*
 * `jianziToText` 已迁进 Rust（`taiyin-core/src/jianzi_text.rs`），
 * 未装载真实 WASM 时薄壳走降级拼接、不做偏旁→全字转换
 * （「散乚一」而非「散挑一」），断言会红在意料之外的地方。
 */
beforeAll(loadRealWasm);

function make(overrides: Partial<JianziState> = {}): JianziState {
  return { ...createEmptyState(), ...overrides };
}

describe("JianziBlock", () => {
  it("renders text via GSUB font for 散音", () => {
    const s = make({ toneType: "散", rightAction: "勹", stringNumber: "五" });
    const { container } = render(<JianziBlock state={s} />);
    const span = container.querySelector("span");
    expect(span?.textContent).toBe("散勾五");
  });

  /*
   * 泛音 2026-12-02 起改走字体：主体「大七勾六」在字体里是整整 1em 一个方块、
   * 笔画相连，比 SVG 积木紧凑；只有「泛」这个标记仍用楷体手写叠在顶部。
   */
  it("泛音走字体主体 + 手写「泛」，不再整块降级成 SVG", () => {
    const s = make({ toneType: "泛", leftFinger: "大", hui: "十", rightAction: "勹", stringNumber: "三" });
    const { container } = render(<JianziBlock state={s} />);
    expect(container.querySelector("svg")).toBeNull();
    // 主体文本里不带「泛」（字体画的那个只有 0.15em，糊成一点）
    expect(container.querySelector("span:last-child")?.textContent).toBe("大十勾三");
    // 「泛」是单独的标记
    expect(container.textContent).toContain("泛");
  });

  it("紧凑模式不显示「泛」标记", () => {
    const s = make({ toneType: "泛", leftFinger: "大", hui: "十", rightAction: "勹", stringNumber: "三" });
    const { container } = render(<JianziBlock state={s} compact />);
    expect(container.textContent).not.toContain("泛");
  });

  /*
   * 打 / 摘 / 擘 曾经整类降级成 SVG，理由是「实测散成 6em」。
   * 那次量的是**映射前的字符**（丁 / 倽 / 擘），而 right_action_glyph() 会先把它们
   * 换成打 / 摘 / 劈 再交给字体。换成映射后的字符重测全是 1em
   * （5 手 × 6 徽 × 3 指 × 2 弦 = 180 条抽样无一条溢出）。
   *
   * 两种写法都要测：存档里既可能存键盘符号（丁 / 倽 / 尸），也可能存显示字
   * （打 / 摘 / 劈）——RIGHT_ACTION_MAP 两套都认。只测一种会让守卫形同虚设。
   */
  it("打 / 摘 走字体（映射后是「打 / 摘」，字体能合成整字）", () => {
    for (const [ra, glyph] of [["丁", "打"], ["打", "打"], ["倽", "摘"], ["摘", "摘"]] as const) {
      const s = make({ toneType: "散", rightAction: ra, stringNumber: "一" });
      const { container } = render(<JianziBlock state={s} />);
      expect(container.querySelector("svg"), `${ra} 不该再降级成积木`).toBeNull();
      expect(container.querySelector("span")?.textContent).toBe(`散${glyph}一`);
    }
  });

  it("擘 / 劈 / 尸 走字体（right_action_glyph 把它们都映射成「劈」）", () => {
    for (const ra of ["擘", "劈", "尸"]) {
      const s = make({ toneType: "按", leftFinger: "大", hui: "七", rightAction: ra, stringNumber: "六" });
      const { container } = render(<JianziBlock state={s} />);
      expect(container.querySelector("svg"), `${ra} 不该再降级成积木`).toBeNull();
      expect(container.querySelector("span")?.textContent, `${ra} 应映射成「劈」`).toBe("大七劈六");
    }
  });

  it("compact mode hides toneType in GSUB branch", () => {
    const s = make({ toneType: "散", rightAction: "勹", stringNumber: "五" });
    const { container } = render(<JianziBlock state={s} compact />);
    expect(container.querySelector("span")?.textContent).toBe("勾五");
  });

  it("returns null for empty state", () => {
    const { container } = render(<JianziBlock state={createEmptyState()} />);
    expect(container.firstChild).toBeNull();
  });

  /*
   * 两字徽位只有「十三」接分数会散（实测 2em，分数被甩到主字下方，记成别的音位）；
   * 十一、十二接分数都是 1em。旧条件写的是 hui.length > 1，把这三者一锅端了。
   */
  it("十三徽 + 分位走 SVG（唯一真正散的两字徽位组合）", () => {
    const s = make({ toneType: "泛", leftFinger: "夕", hui: "十三", fen: "六分", rightAction: "勹", stringNumber: "四" });
    const { container } = render(<JianziBlock state={s} />);
    expect(container.querySelector("svg")).not.toBeNull();
  });

  it("十一 / 十二徽 + 分位走字体（实测 1em，不该陪着十三一起降级）", () => {
    for (const hui of ["十一", "十二"]) {
      const s = make({ toneType: "按", leftFinger: "大", hui, fen: "六分", rightAction: "勹", stringNumber: "四" });
      const { container } = render(<JianziBlock state={s} />);
      expect(container.querySelector("svg"), `${hui} 不该降级`).toBeNull();
      expect(container.querySelector("span")?.textContent).toBe(`大${hui}六勾四`);
    }
  });
});

describe("JianziBlock 走手音分支", () => {
  it("普通按音走字体，序列化里把绰排在分数之后", () => {
    const s = make({
      toneType: "按", leftFinger: "大", hui: "九", fen: "六分",
      slide: "绰", rightAction: "勹", stringNumber: "四",
    });
    const { container } = render(<JianziBlock state={s} />);
    expect(container.querySelector("span")?.textContent).toBe("大九六绰勾四");
    expect(container.querySelector("svg")).toBeNull();
  });

  it("「抹」+ 走手音走 SVG（字体渲染是坏图，不是「宽一点」）", () => {
    // 实测：大九六抹四 1.00em，大九六绰抹四 1.50em，而绰接勾/挑/剔/托都还是 1.00em。
    // 把 1.50em 那版按字体渲染出来看，「大九」被顶到 em 框上方、和「抹四」断开成两截，
    // 上半截还会压到上一行的简谱数字——所以这条降级不是保守，是必需。
    const s = make({
      toneType: "按", leftFinger: "大", hui: "九",
      slide: "绰", rightAction: "木", stringNumber: "四",
    });
    const { container } = render(<JianziBlock state={s} />);
    expect(container.querySelector("svg")).not.toBeNull();
  });

  it("旧存档没有 slide 字段时，「抹」仍走字体（不能误降级）", () => {
    const legacy = make({
      toneType: "按", leftFinger: "名", hui: "九", rightAction: "木", stringNumber: "四",
    });
    // 模拟旧 JSON：字段整个不存在
    delete (legacy as unknown as Record<string, unknown>).slide;
    const { container } = render(<JianziBlock state={legacy} />);
    expect(container.querySelector("svg")).toBeNull();
    expect(container.querySelector("span")?.textContent).toBe("名九抹四");
  });
});

describe("JianziBlock 急（急弹记号）", () => {
  it("急 走字体，序列化排在分数之后", () => {
    const s = make({
      toneType: "按", leftFinger: "大", hui: "九", fen: "六分",
      slide: "急", rightAction: "勹", stringNumber: "四",
    });
    const { container } = render(<JianziBlock state={s} />);
    expect(container.querySelector("span")?.textContent).toBe("大九六急勾四");
    expect(container.querySelector("svg")).toBeNull();
  });

  it("「抹」+ 急 也走 SVG（与绰/注 同一条降级规则）", () => {
    const s = make({
      toneType: "按", leftFinger: "大", hui: "九",
      slide: "急", rightAction: "木", stringNumber: "四",
    });
    const { container } = render(<JianziBlock state={s} />);
    expect(container.querySelector("svg")).not.toBeNull();
  });
});

/*
 * 两条渲染路径的方块高度必须同源（2026-12-02）。
 *
 * 改之前各写一份：字体分支 `lineHeight: 1.2`（40px 字 → 48px 行盒），
 * SVG 分支 `1.3em`（52px）。同一行谱里散音（字体）比泛音（SVG）矮 4px，
 * 混排时行高参差——实测列高中位数 145.5 vs 155.5，肉眼看是「这行有点抖」。
 * 这两条断言锁的是「两边都读同一个常量」，不是某个具体数值；
 * 常量本身改了也不会红，只有某一侧又被写死才会红。
 */
describe("减字方块高度：字体分支与 SVG 分支同源", () => {
  /*
   * 宽度不能用固定 width：字体连字在个别平台会漏掉某些组合
   * （CI 的 Linux Chromium 上「大九六绰挑四」是 1.5em，本地 macOS 是 1em）。
   * 写死 40px 会把字裁掉，几何闸门当场报「span 被 div 裁掉 20px」。
   */
  it("字体分支用 minWidth 兜底，不写死 width", () => {
    const s = make({ toneType: "散", rightAction: "勹", stringNumber: "五" });
    const { container } = render(<JianziBlock state={s} fontSize="40px" />);
    const div = container.firstChild as HTMLElement;
    expect(div.style.minWidth).toBe("40px");
    expect(div.style.width).toBe("");
  });

  it("字体分支的块高取自 SCORE_JIANZI_BLOCK_EM，不是写死的 1.2 行盒", () => {
    const s = make({ toneType: "散", rightAction: "勹", stringNumber: "五" });
    const { container } = render(<JianziBlock state={s} fontSize="40px" />);
    const div = container.firstChild as HTMLElement;
    expect(parseFloat(div.style.height)).toBeCloseTo(40 * SCORE_JIANZI_BLOCK_EM, 5);
  });

  it("40px 字时两分支块高相等（字体 1.3em = SVG 52px）", () => {
    const fontState = make({ toneType: "散", rightAction: "勹", stringNumber: "五" });
    // 走 SVG 的必须是真的会降级的状态：右手的「丁」现在走字体了，用「抹 + 绰」
    const svgState = make({ toneType: "按", leftFinger: "大", hui: "九", slide: "绰", rightAction: "木", stringNumber: "四" });
    const a = render(<JianziBlock state={fontState} fontSize="40px" />);
    const b = render(<JianziBlock state={svgState} fontSize="40px" />);
    const fontBox = parseFloat((a.container.firstChild as HTMLElement).style.height);
    const svgBox = parseFloat((b.container.firstChild as HTMLElement).style.height);
    expect(fontBox).toBeCloseTo(svgBox, 5);
  });
});
