/**
 * @vitest-environment jsdom
 *
 * `CandidateChip` —— 音位候选卡片。
 *
 * ## 为什么单独测「八度标签」
 *
 * `octaveShift` 是 2026-12-01 加的口径：目标八度**在琴上整个不可达**时
 * （如正调上低于一弦散音 C2 的 `1,`），候选列表给的是邻八度的落点。
 *
 * 差一个八度**靠弦序看不出来**——六弦散音和六弦七徽泛音在卡片上长得一样「正常」。
 * 不标出来就等于替人改了音还装作没改。所以这条链上的三个分支
 * （`== 0` / `> 0` / `|shift| > 1`）都必须有测试盯着，不能只靠
 * `sequence-mode` 的集成用例顺带过——那里的 mock 候选一律没有 `octave_shift`，
 * 走到的永远是「0」这一边。
 */

import { describe, it, expect, beforeAll, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { CandidateChip } from "../jianpu-translator/candidate-chip";
import { createEmptyState } from "@/lib/jianzi";
import { loadRealWasm } from "@/lib/__tests__/load-wasm";
import type { JianziState } from "@/lib/types";

// 完整减字（散 · 勾 · 五）——说明文字要读得出「几弦几徽、谁弹」，需要真 WASM
beforeAll(loadRealWasm);

function make(overrides: Partial<JianziState> = {}): JianziState {
  return { ...createEmptyState(), ...overrides };
}

const sanGouWu = make({ toneType: "散", rightAction: "勹", stringNumber: "五" });

describe("CandidateChip", () => {
  describe("八度标签", () => {
    it("不传 octaveShift：不画标签，读屏也不提八度", () => {
      const { container } = render(<CandidateChip state={sanGouWu} onPick={() => {}} />);
      const btn = screen.getByRole("button", { name: /录入此音位/ });

      expect(btn.getAttribute("aria-label")).not.toContain("八度");
      // 标签是 `mt-0.5` 那一行的 `<span>`；没标签时整行都不该存在
      expect(container.textContent).not.toContain("八度");
    });

    it("显式传 0：与不传时一致", () => {
      const { container } = render(
        <CandidateChip state={sanGouWu} octaveShift={0} onPick={() => {}} />,
      );
      expect(container.textContent).not.toContain("八度");
    });

    it("高一个八度：写「高八度」（差 1 不带数字）", () => {
      render(<CandidateChip state={sanGouWu} octaveShift={1} onPick={() => {}} />);
      expect(screen.getByRole("button", { name: /高八度/ })).toBeTruthy();
      expect(screen.getByText("高八度")).toBeTruthy();
    });

    it("低两个八度：写「低二八度」——用汉字数字，不插阿拉伯数字", () => {
      const { container } = render(
        <CandidateChip state={sanGouWu} octaveShift={-2} onPick={() => {}} />,
      );
      expect(screen.getByText("低二八度")).toBeTruthy();
      // 「低2八度」在一行汉字里会跳出来（卡片 72px / 9px 字号）
      expect(container.textContent).not.toContain("低2八度");
    });

    it("低一个八度：与「高」反向对照，别把方向写反", () => {
      const { container } = render(
        <CandidateChip state={sanGouWu} octaveShift={-1} onPick={() => {}} />,
      );
      expect(container.textContent).toContain("低八度");
      expect(container.textContent).not.toContain("高八度");
    });

    it("十二八度：十一～十三走「十X」，不冒阿拉伯数字", () => {
      const { container } = render(
        <CandidateChip state={sanGouWu} octaveShift={-12} onPick={() => {}} />,
      );
      expect(container.textContent).toContain("低十二八度");
      expect(container.textContent).not.toContain("低12八度");
    });

    it("超出十三照原样印数字，不印 undefined", () => {
      const { container } = render(
        <CandidateChip state={sanGouWu} octaveShift={-14} onPick={() => {}} />,
      );
      expect(container.textContent).toContain("低14八度");
      expect(container.textContent).not.toContain("undefined");
    });
  });

  describe("悬停说明", () => {
    it("给了评分就写「舒适度」，让排序有理由可查", () => {
      const { container } = render(
        <CandidateChip state={sanGouWu} score={88} onPick={() => {}} />,
      );
      const card = container.firstElementChild as HTMLElement;
      expect(card.title).toContain("舒适度 88");
    });

    it("没给评分就不提舒适度", () => {
      const { container } = render(<CandidateChip state={sanGouWu} onPick={() => {}} />);
      const card = container.firstElementChild as HTMLElement;
      expect(card.title).not.toContain("舒适度");
    });

    it("八度差写进 title：鼠标悬停也能看出来", () => {
      const { container } = render(
        <CandidateChip state={sanGouWu} score={88} octaveShift={-2} onPick={() => {}} />,
      );
      const card = container.firstElementChild as HTMLElement;
      expect(card.title).toContain("（低二八度）");
      expect(card.title).toContain("舒适度 88");
    });  });

  describe("交互", () => {
    it("点卡片触发 onPick", () => {
      const onPick = vi.fn();
      render(<CandidateChip state={sanGouWu} onPick={onPick} />);
      screen.getByRole("button", { name: /录入此音位/ }).click();
      expect(onPick).toHaveBeenCalledTimes(1);
    });

    it("选中态用 aria-pressed 表达，不靠颜色", () => {
      const { container } = render(
        <CandidateChip state={sanGouWu} selected onPick={() => {}} />,
      );
      expect(
        screen.getByRole("button", { name: /录入此音位/ }).getAttribute("aria-pressed"),
      ).toBe("true");
      // 选中态另有一层底色，扫视时能分开
      expect((container.firstElementChild as HTMLElement).className).toContain("bg-amber-100");
    });

    it("没传 onPreview 就不画试听按钮", () => {
      render(<CandidateChip state={sanGouWu} onPick={() => {}} />);
      expect(screen.queryByRole("button", { name: /试听/ })).toBeNull();
    });

    it("传了 onPreview 才画试听按钮，且点它只试听不录入", () => {
      const onPick = vi.fn();
      const onPreview = vi.fn();
      render(<CandidateChip state={sanGouWu} onPick={onPick} onPreview={onPreview} />);

      screen.getByRole("button", { name: /试听/ }).click();
      expect(onPreview).toHaveBeenCalledTimes(1);
      expect(onPick).not.toHaveBeenCalled();
    });
  });

  describe("音色", () => {
    it("泛音虚按，字形压淡；散音/按音不压", () => {
      const { container: fan } = render(
        <CandidateChip
          state={make({ toneType: "泛", leftFinger: "大", hui: "十", rightAction: "勹", stringNumber: "三" })}
          onPick={() => {}}
        />,
      );
      const fanGlyph = fan.querySelector(".h-10.w-10") as HTMLElement;
      expect(fanGlyph.style.opacity).toBe("0.85");

      const { container: san } = render(<CandidateChip state={sanGouWu} onPick={() => {}} />);
      const sanGlyph = san.querySelector(".h-10.w-10") as HTMLElement;
      expect(sanGlyph.style.opacity).toBe("1");
    });

    it("toneType 缺失时按「按音」处理（不当作泛音压淡）", () => {
      const state = make({ leftFinger: "大", hui: "九", rightAction: "勹", stringNumber: "四" });
      const { container } = render(<CandidateChip state={state} onPick={() => {}} />);
      const glyph = container.querySelector(".h-10.w-10") as HTMLElement;
      expect(glyph.style.opacity).toBe("1");
    });
  });
});
