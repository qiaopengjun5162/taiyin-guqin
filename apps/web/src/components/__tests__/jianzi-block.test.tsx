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

  it("renders SVG for 打 (丁)", () => {
    const s = make({ toneType: "散", rightAction: "丁", stringNumber: "一" });
    const { container } = render(<JianziBlock state={s} />);
    expect(container.querySelector("svg")).not.toBeNull();
  });

  it("renders SVG for 摘 (倽)", () => {
    const s = make({ toneType: "散", rightAction: "倽", stringNumber: "一" });
    const { container } = render(<JianziBlock state={s} />);
    expect(container.querySelector("svg")).not.toBeNull();
  });

  /*
   * 「擘/劈」字体里没有连字：实测「大七擘六」渲染成 6em（一个字 + 五个散字），
   * 会把整列撑破。这是扫描 840 个泛音组合时发现的——除擘以外全部 1em。
   */
  it("擘/劈 走 SVG（字体无连字，实测 6em）", () => {
    for (const ra of ["擘", "劈"]) {
      const s = make({ toneType: "泛", leftFinger: "大", hui: "七", rightAction: ra, stringNumber: "六" });
      const { container } = render(<JianziBlock state={s} />);
      expect(container.querySelector("svg"), `${ra} 应走 SVG`).not.toBeNull();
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

  it("uses SVG branch for 名 finger in 泛音" + "（两字徽位带分位仍降级）", () => {
    const s = make({ toneType: "泛", leftFinger: "夕", hui: "十三", fen: "六分", rightAction: "勹", stringNumber: "四" });
    const { container } = render(<JianziBlock state={s} />);
    expect(container.querySelector("svg")).not.toBeNull();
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

  it("「抹」+ 走手音走 SVG（字体没有这个连字，实测会散成 1.5em）", () => {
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

  it("「抹」+ 急 也走 SVG（与绰/注 同一条降级规则，实测 1.5em）", () => {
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
    const svgState = make({ toneType: "泛", leftFinger: "大", hui: "七", rightAction: "丁", stringNumber: "三" });
    const a = render(<JianziBlock state={fontState} fontSize="40px" />);
    const b = render(<JianziBlock state={svgState} fontSize="40px" />);
    const fontBox = parseFloat((a.container.firstChild as HTMLElement).style.height);
    const svgBox = parseFloat((b.container.firstChild as HTMLElement).style.height);
    expect(fontBox).toBeCloseTo(svgBox, 5);
  });
});
