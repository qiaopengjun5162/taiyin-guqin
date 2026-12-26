/**
 * @vitest-environment jsdom
 *
 * /translate 三页签的互斥契约。
 *
 * 2026-12-24：「五线谱（MusicXML）」按钮的 `aria-selected` 与 `onClick` 都被复制
 * 粘贴成了 `"code"`，于是那个页签永远切不到自己的面板——MusicXML 入口对所有人不可见。
 * 写错的三处自洽（高亮跟着 `code` 走），所以肉眼看页面是「正常」的，只有真去点才发现。
 * 这里锁住的是**标识集合唯一**与**点谁见谁**，不是任何一条文案。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/translate",
  useRouter: () => ({ push: vi.fn() }),
}));

// 外壳与三个面板都不在本文件的契约里：换成哨兵，好让「面板没切过去」这件事
// 只能由页签接线引起，而不是由面板自身的数据加载失败引起。
vi.mock("@/components/feature-shell", () => ({
  FeatureShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock("@/components/jianpu-translator", () => ({
  JianpuTranslator: () => (
    <div data-testid="panel-jianpu">简谱数字面板</div>
  ),
}));
vi.mock("@/components/jianzi-code-import", () => ({
  JianziCodeImport: () => <div data-testid="panel-code">减字文本码面板</div>,
}));
vi.mock("@/components/jianpu-translator/musicxml-mode", () => ({
  MusicXmlMode: () => <div data-testid="panel-musicxml">五线谱面板</div>,
}));

import TranslatePage from "@/app/translate/page";
import {
  MUSICXML_AVAILABLE,
  musicXmlTabLabel,
} from "@/components/jianpu-translator/musicxml-status";

const TAB_LABELS = [
  "简谱数字",
  "五线谱（MusicXML）（可用）",
  "减字文本码",
] as const;
const PANELS = {
  简谱数字: "panel-jianpu",
  "五线谱（MusicXML）（可用）": "panel-musicxml",
  减字文本码: "panel-code",
} as const;

function tabs(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
}

function selectedTab(container: HTMLElement) {
  return tabs(container).filter((b) => b.getAttribute("aria-selected") === "true");
}

describe("/translate · 录入方式页签", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("三个页签文案齐全且互不重复", () => {
    const { container } = render(<TranslatePage />);
    const buttons = tabs(container);
    expect(buttons).toHaveLength(3);
    const labels = buttons.map((b) => b.textContent?.trim());
    expect(labels).toEqual([...TAB_LABELS]);
    // 唯一性：文案是唯一驱动 id 的声明源，重复即意味着两处写成了同一个 id
    expect(new Set(labels).size).toBe(3);
  });

  it("默认选中「简谱数字」，且此刻恰有一个面板可见", () => {
    const { container, getByTestId, queryByTestId } = render(<TranslatePage />);
    expect(selectedTab(container).map((b) => b.textContent?.trim())).toEqual(["简谱数字"]);
    expect(getByTestId("panel-jianpu")).toBeInTheDocument();
    expect(queryByTestId("panel-musicxml")).toBeNull();
    expect(queryByTestId("panel-code")).toBeNull();
  });

  it.each(TAB_LABELS)("点「%s」→ 仅该页签选中、仅该面板可见", (label) => {
    const { container, getByTestId, queryByTestId } = render(<TranslatePage />);
    const button = tabs(container).find((b) => b.textContent?.trim() === label);
    expect(button).toBeDefined();
    fireEvent.click(button!);

    expect(selectedTab(container)).toHaveLength(1);
    expect(selectedTab(container)[0]).toBe(button);
    expect(getByTestId(PANELS[label])).toBeInTheDocument();
    for (const other of TAB_LABELS.filter((l) => l !== label)) {
      expect(queryByTestId(PANELS[other])).toBeNull();
    }
  });

  it("来回切换不叠加面板，选中态跟着最后一次点击走", () => {
    const { container, getByTestId, queryByTestId } = render(<TranslatePage />);
    const [jianpu, musicxml, code] = tabs(container);
    fireEvent.click(musicxml);
    fireEvent.click(code);
    fireEvent.click(musicxml);
    expect(getByTestId("panel-musicxml")).toBeInTheDocument();
    expect(queryByTestId("panel-code")).toBeNull();
    expect(queryByTestId("panel-jianpu")).toBeNull();
    expect(selectedTab(container)).toEqual([musicxml]);
    expect(jianpu.getAttribute("aria-selected")).toBe("false");
    expect(code.getAttribute("aria-selected")).toBe("false");
  });

  /*
   * 键盘这条只锁「能聚焦」：jsdom 不会把 Enter 合成 click（那是浏览器的激活行为），
   * 所以真键盘 Enter 切换由 `scripts/smoke-browser.mjs` 在真浏览器里核——
   * 在那儿写这条断言才有意义，在这里写等于测一个不存在的实现。
   */
  it("页签在 Tab 顺序里可聚焦，聚焦后点击即切换", () => {
    const { container, getByTestId } = render(<TranslatePage />);
    const musicxml = tabs(container)[1];
    expect(musicxml.tabIndex).toBeGreaterThanOrEqual(0);
    musicxml.focus();
    expect(document.activeElement).toBe(musicxml);
    fireEvent.click(musicxml);
    expect(getByTestId("panel-musicxml")).toBeInTheDocument();
  });

  it("W4 四条准入全绿时标「可用」；任一未过时文案退回「开发中」", () => {
    expect(MUSICXML_AVAILABLE).toBe(true);
    expect(musicXmlTabLabel()).toBe("五线谱（MusicXML）（可用）");
    expect(musicXmlTabLabel(false)).toBe("五线谱（MusicXML）（开发中）");
  });
});
