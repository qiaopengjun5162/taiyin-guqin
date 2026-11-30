"use client";

import { useEffect, useState } from "react";
import { SiteMapFooter } from "./site-map-footer";

/**
 * 首页的「页面框架」：跳转链接、品牌顶栏、页内导航、页脚、回到顶部。
 *
 * 这五块彼此位置不连续（跳转链接在 main 之外，其余分散在两栏与末尾），
 * 但都不参与打谱业务，也没有跨块的 state，所以收在一个文件里按位置分别导出。
 * 唯一的 state 是回到顶部的滚动位置，连同监听一起内聚在 BackToTop 里。
 */

/**
 * 键盘用户 Tab 第一下就能跳过顶栏与示例，直接进主内容。
 * 必须放在 main 之外：跳进去之后 Tab 才会继续往内容里走，而不是又回到这条链接。
 * 用 translate 移出视口而不是 sr-only：sr-only 的 not-sr-only 会把 position 重置成
 * static，与 fixed 打架，焦点态会跑位。
 */
export function SkipLink() {
  return (
    <a
      href="#main-content"
      className="no-print fixed left-4 top-4 z-[60] -translate-y-24 rounded border border-amber-700/40 bg-[var(--paper)] px-3 py-2 text-[12px] text-[var(--ink)] shadow-lg transition-transform focus:translate-y-0"
    >
      跳到主内容
    </a>
  );
}

export function SiteFooter() {
  return (
    <footer className="no-print mt-auto w-full border-t border-amber-700/15 px-4 py-6">
      <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-3">
        <p className="text-center text-[14px] tracking-[0.12em] text-stone-500">
          先选音色，再依次拼出完整减字
        </p>
        <SiteMapFooter />
        {/*
         * 字体署名。减字谱字形是这个项目的核心，但那套字形不是我们画的：
         * 是「忘机减字谱楷体」（OFL 1.1）——原样分发，只换引用方式。
         * 署名挂在每个页面都看得见的页脚，而不是塞进源码注释里，
         * 不然「字是谁做的」这件事就只存在于 git 历史中。
         */}
        <a
          href="https://www.wjjzp.com/jzpWeb/index.html"
          target="_blank"
          rel="noreferrer noopener"
          className="text-[13px] tracking-wider text-stone-500 underline underline-offset-2 hover:text-amber-100"
        >
          减字谱字形：忘机减字谱楷体（OFL 1.1）
        </a>
      </div>
    </footer>
  );
}

export function BackToTop() {
  const [showBackToTop, setShowBackToTop] = useState(false);
  useEffect(() => {
    function onScroll() {
      setShowBackToTop(window.scrollY > window.innerHeight * 0.8);
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  if (!showBackToTop) return null;
  return (
    <button
      type="button"
      onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
      aria-label="回到顶部"
      className="no-print fixed bottom-6 right-6 z-50 flex h-11 w-11 items-center justify-center rounded-full border border-amber-700/40 bg-[#211f1c]/90 text-amber-200/80 shadow-lg shadow-black/40 backdrop-blur transition-colors hover:text-amber-100 hover:border-amber-600/60"
    >
      <span aria-hidden className="text-[16px] leading-none">↑</span>
    </button>
  );
}
