"use client";

import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n/use-t";
import { SiteMapFooter } from "./site-map-footer";
import { TOUR_REPLAY_EVENT } from "./guided-tour";

/**
 * 首页的「页面框架」：跳转链接、页脚、回到顶部。
 *
 * 这三块彼此位置不连续（跳转链接在 main 之外，页脚与回到顶部在末尾），
 * 但都不参与打谱业务，也没有跨块的 state，所以收在一个文件里按位置分别导出。
 * 唯一的 state 是回到顶部的滚动位置，连同监听一起内聚在 BackToTop 里。
 *
 * 曾经的「品牌顶栏」与「页内导航」已经不在这里：前者并进了 site-nav
 * （全站同一套顶栏，避免每页各写一份又开始漂），后者由 block-nav 负责。
 */

/**
 * 键盘用户 Tab 第一下就能跳过顶栏与示例，直接进主内容。
 * 必须放在 main 之外：跳进去之后 Tab 才会继续往内容里走，而不是又回到这条链接。
 * 用 translate 移出视口而不是 sr-only：sr-only 的 not-sr-only 会把 position 重置成
 * static，与 fixed 打架，焦点态会跑位。
 */
export function SkipLink() {
  const t = useT();
  return (
    <a
      href="#main-content"
      className="ty-touch-link no-print fixed left-4 top-4 z-[60] -translate-y-24 rounded border border-amber-700/40 bg-[var(--paper)] px-3 py-2 text-[12px] text-[var(--ink)] shadow-lg transition-transform focus:translate-y-0"
    >
      {t("chrome.skip")}
    </a>
  );
}

export function SiteFooter() {
  const t = useT();
  return (
    <footer className="no-print mt-auto w-full border-t border-[rgba(201,169,110,0.16)] bg-[rgba(11,9,8,0.5)] px-4 py-12">
      <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-4">
        <p className="text-center font-serif text-[15px] tracking-[0.3em] text-[rgba(232,217,184,0.8)]">
          {t("chrome.footer.tagline")}
        </p>
        <button
          type="button"
          onClick={() => window.dispatchEvent(new Event(TOUR_REPLAY_EVENT))}
          className="text-[13px] tracking-wider text-stone-500 underline underline-offset-2 hover:text-amber-100"
        >
          重看新手引导
        </button>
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
          {t("chrome.footer.fontCredit")}
        </a>
      </div>
    </footer>
  );
}

export function BackToTop() {
  const t = useT();
  const [showBackToTop, setShowBackToTop] = useState(false);
  useEffect(() => {
    function onScroll() {
      setShowBackToTop(window.scrollY > window.innerHeight * 0.8);
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  /**
   * 回到顶部。
   *
   * 「减少动态效果」下必须是 `auto`：从这个按钮出现的位置回到顶部通常有一到两屏，
   * 平滑滚动等于给用户放一段一到两秒的全屏移动——那正是这个偏好想避免的东西。
   * 动画层里其它所有效果都能被 CSS 一次性关掉，只有这里写在 JS 里，得单独判一次。
   */
  function scrollToTop() {
    const reduce =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
  }

  if (!showBackToTop) return null;
  return (
    <button
      type="button"
      onClick={scrollToTop}
      aria-label={t("chrome.backToTop")}
      className="ty-safe-fixed-bottom no-print fixed z-50 flex h-11 w-11 items-center justify-center rounded-full border border-[rgba(201,169,110,0.4)] bg-[rgba(23,16,11,0.85)] text-amber-200/90 shadow-lg shadow-black/50 backdrop-blur-xl transition-colors hover:text-amber-50 hover:border-[rgba(201,169,110,0.7)]"
    >
      <span aria-hidden className="text-[16px] leading-none">
        ↑
      </span>
    </button>
  );
}
