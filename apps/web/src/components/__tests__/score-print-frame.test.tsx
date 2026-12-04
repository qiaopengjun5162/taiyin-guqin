/**
 * @vitest-environment jsdom
 *
 * 谱头 / 后记的排版内容。打印媒体本身测不了（jsdom 没有分页），
 * 这里守的是**纸上会印什么字、以及什么时候整块不出现**——
 * 空白字段印成「别名：」比不印更糟，属于这一层能拦住的错。
 */
import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { ScorePrintHead, ScorePrintPostscript } from "../score-print-frame";

describe("ScorePrintHead", () => {
  it("按六段式的次序印：标题 → 别名 → 定弦 → 解题", () => {
    const { container } = render(
      <ScorePrintHead
        title="流水"
        alias="七十二滚拂"
        tuning="正调 · 仲吕调 · 1=F"
        annotation="据《天闻阁琴谱》，取川派张孔山本。"
      />,
    );
    const head = container.querySelector("[data-print-score-head]")!;
    const text = head.textContent ?? "";
    expect(text).toContain("流水");
    expect(head.querySelector("h1")?.textContent).toBe("流水");

    const order = ["别名：七十二滚拂", "定弦：正调", "解题"];
    let last = -1;
    for (const piece of order) {
      const at = text.indexOf(piece);
      expect(at, `${piece} 缺失`).toBeGreaterThan(last);
      last = at;
    }
  });

  it("标题不带书名号：纸眉上它是这张纸的名字，不是引用", () => {
    const { container } = render(<ScorePrintHead title="流水" />);
    expect(container.querySelector("h1")?.textContent).not.toContain("《");
  });

  it("只给了标题也能印，不给的字段不留空标签", () => {
    const { container } = render(<ScorePrintHead title="流水" />);
    const text = container.querySelector(
      "[data-print-score-head]",
    )?.textContent;
    expect(text).not.toContain("别名");
    expect(text).not.toContain("定弦");
    expect(text).not.toContain("解题");
  });

  it("全部为空时整块不出现（不留一条空白的页眉）", () => {
    const { container } = render(<ScorePrintHead alias="   " annotation="" />);
    expect(container.querySelector("[data-print-score-head]")).toBeNull();
  });

  it("屏幕上隐藏、打印时铺开：不占编辑器的版面", () => {
    const { container } = render(<ScorePrintHead title="流水" />);
    const className =
      container.querySelector("[data-print-score-head]")?.className ?? "";
    expect(className).toContain("hidden");
    expect(className).toContain("print:flex");
  });
});

describe("ScorePrintPostscript", () => {
  it("有后记就印在谱尾", () => {
    const { container } = render(
      <ScorePrintPostscript postscript="  初稿于丙午冬，第七段仍待改。  " />,
    );
    const text = container.querySelector(
      "[data-print-score-postscript]",
    )?.textContent;
    expect(text).toContain("后记");
    expect(text).toContain("初稿于丙午冬，第七段仍待改。");
    // 两端空白不该带上纸
    expect(text?.startsWith("后记")).toBe(true);
  });

  it("没有后记就什么都不留", () => {
    // 用 JS 表达式传：JSX 属性字符串不处理转义，`"  \n "` 会是反斜杠 + n
    const { container } = render(<ScorePrintPostscript postscript={"  \n "} />);
    expect(container.querySelector("[data-print-score-postscript]")).toBeNull();
  });
});
