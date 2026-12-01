/**
 * 静态页冒烟：字全表 / 乐论 / 科普。
 *
 * 这三页没有状态机，但它们是「内容可读性」的唯一出口——
 * 排版改动把某段话挤掉、或组件接线断了，用户看到的是空白页。
 * 这里只说清楚一件事：页面能挂载、该在的段落都在。
 *
 * 2026-11-30 补：三页都接上了全站顶栏（`SiteNav`）。此前它们只有「回到
 * 编辑器」几个小链接，从工作台跳进来导航整条消失——线上真浏览器验收才
 * 看出来（页面 200、标题正确、没有横向溢出，机械检查全过）。所以这里也
 * 顺手钉住「顶栏在、且当前页高亮对得上」，别再退回去。
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

// SiteNav 用 usePathname 判断当前分组与 aria-current；页面本身不读路由，
// 所以在测试里给一个可改的假路径，逐页验高亮。
const route = vi.hoisted(() => ({ current: "/zidian" }));
vi.mock("next/navigation", () => ({ usePathname: () => route.current }));

// 字全表页里两个组件都直接吃 WASM；这里替身，只验页面骨架。
vi.mock("@/components/jianzi-dictionary", () => ({
  JianziDictionary: () => <div data-testid="dictionary">字典本体</div>,
}));
vi.mock("@/components/jianzi-frequency-panel", () => ({
  JianziFrequencyPanel: () => <div data-testid="frequency">字频统计</div>,
}));

import ZidianPage from "@/app/zidian/page";
import YuelunPage from "@/app/yuelun/page";
import JianzipuPage from "@/app/jianzipu/page";

/** 全站顶栏在这个页面挂上了，并且这一项被标成当前页；跳转链接指得进 main。 */
function expectPageChrome(href: string) {
  expect(screen.getByRole("navigation", { name: "功能导航" })).toBeInTheDocument();
  const current = screen
    .getAllByRole("link")
    .filter((el) => el.getAttribute("aria-current") === "page");
  expect(current).toHaveLength(1);
  expect(current[0]).toHaveAttribute("href", href);

  // 「跳到主内容」与 main 的锚点必须互相指得上（顶栏 5 个 Tab 停靠点）
  const skip = screen.getByRole("link", { name: "跳到主内容" });
  const target = skip.getAttribute("href")!.slice(1);
  const main = document.querySelector("main");
  expect(main?.id).toBe(target);
  expect(main?.getAttribute("tabindex")).toBe("-1");
}

describe("字全表页", () => {
  it("挂载两段：字典本体与量化分析，并说明减字码", () => {
    route.current = "/zidian";
    render(<ZidianPage />);

    expect(screen.getByText("字全表")).toBeInTheDocument();
    expect(screen.getByText("古琴 · 减字谱 · 字典")).toBeInTheDocument();
    expect(screen.getByTestId("dictionary")).toBeInTheDocument();
    expect(screen.getByTestId("frequency")).toBeInTheDocument();
    // 减字码是这一页的核心概念，写法必须露出来
    expect(screen.getByText("ad9g4")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /回到减字谱编辑器/ })).toHaveAttribute("href", "/");
    expectPageChrome("/zidian");
  });
});

describe("乐论页", () => {
  it("原文与白话对照都在", () => {
    route.current = "/yuelun";
    render(<YuelunPage />);

    // 顶栏里也有一个「乐论」链接，这里按标题定位，避免撞名
    expect(screen.getByRole("heading", { name: /乐论篇》读书/ })).toBeInTheDocument();
    expect(screen.getByText(/夫乐者，乐也，人情之所必不免也/)).toBeInTheDocument();
    expect(screen.getByText(/音乐是人的本性的自然流露/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /回到减字谱编辑器/ })).toBeInTheDocument();
    expectPageChrome("/yuelun");
  });
});

describe("减字谱科普页", () => {
  it("键盘速录与「反过来也通」都在", () => {
    route.current = "/jianzipu";
    render(<JianzipuPage />);

    // 编码是可以粘回编辑器的，这一句是「码不只是注释」的承诺
    expect(screen.getByText(/反过来也通/)).toBeInTheDocument();
    expect(screen.getAllByText(/ad9g4/).length).toBeGreaterThan(0);
    expectPageChrome("/jianzipu");
  });

  it("「为什么非减不可」引的是古人原话，不是现代概括", () => {
    route.current = "/jianzipu";
    render(<JianzipuPage />);

    // 《太音大全集》记赵耶利文字谱与曹柔减字法的原话，考订见 culture-sourcing 第八案例
    expect(screen.getByText(/动越两行，未成一句/)).toBeInTheDocument();
    expect(screen.getByText(/尤为易晓/)).toBeInTheDocument();
  });
});
