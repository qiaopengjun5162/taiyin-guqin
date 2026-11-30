"use client";

/**
 * 单功能页的统一外壳：全站顶栏（SiteNav）+ 一列内容 + 页脚。
 *
 * 2026-11-28 第二次改版：上一版仍是「品牌卡 + 三组十二个功能链接平铺」，
 * 12 个链接在 390px 手机上撑成四行、吃掉近 190px，而且和工作台主页各画一套
 * 顶栏，页面之间观感不连续。
 *
 * 现在导航只有一份（`site-nav.tsx`，sticky 顶栏、分组收起），本文件只负责
 * 「一列、限宽、留白」的版式。主导航不再随页面重复。
 */

import type { ReactNode } from "react";
import { BackToTop, SkipLink } from "./page-chrome";
import { SiteNav } from "./site-nav";
import { SiteMapFooter } from "./site-map-footer";

export function FeatureShell({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col">
      {/*
       * 键盘用户 Tab 第一下就跳过顶栏。顶栏是 1 个品牌 + 3 个分组 + 1 个设置，
       * 不跳的话每换一页都要先按 5 下 Tab 才到内容——主页一直有这条链接，
       * 功能页此前漏了。
       */}
      <SkipLink />
      <SiteNav />
      {/*
       * 2026-11-30：功能页内容少（简谱转减字、识别、调音各只有一张卡），
       * 原先贴顶排布会在 1440×900 投屏时留下 500px 空白，看起来像没做完。
       * 这里让标题+内容卡在 nav/footer 之间的剩余空间里垂直居中：短内容页
       * 变成「一屏一件事」，长内容页（设置）仍自然撑开、正常滚动。
       * `flex-1` 给的是分配到的剩余高度，不是固定高度，内容超高时不裁切。
       */}
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto flex w-full max-w-4xl flex-1 flex-col justify-center px-4 pb-16 pt-8 sm:px-6"
      >
        <header className="mb-6">
          <h1 className="font-serif text-2xl font-bold tracking-[0.08em] text-[#f3e9d6]">
            {title}
          </h1>
          <p className="mt-2 max-w-2xl text-[14px] leading-relaxed text-stone-400">
            {description}
          </p>
        </header>
        {/*
         * 内容卡与主页同一种材质：宣纸。
         *
         * 2026-11-29：此前这里是一张深色卡（#1b1a18/80），而主页的谱面与键盘
         * 都是宣纸。功能页与工作台因此像两个不同的产品——用户在导航里跳来跳去，
         * 每跳一次就要重新适应一次明暗。现在全站只有一种纸。
         *
         * ⚠️ 必须用 `bg-[var(--paper)]` 这个**类名**，不能用 style 内联同色。
         * globals.css 有一段可读性覆盖层，靠属性选择器 `[class~="bg-[var(--paper)]"]`
         * 判断"现在在浅色纸上"，把 `--ty-aux` 从浅金翻成深棕。换成内联样式后
         * 选择器匹配不到，卡片里的次要文字就全是浅色叠浅色——实测对比度 1.54:1。
         */}
        <div className="rounded-xl border border-amber-700/25 bg-[var(--paper)] px-5 py-6 shadow-xl shadow-black/30 sm:px-8 sm:py-7">
          {children}
        </div>
      </main>
      <footer className="no-print border-t border-amber-700/15 px-4 py-6">
        <div className="mx-auto flex w-full max-w-4xl flex-col items-center gap-3">
          <SiteMapFooter />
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
      <BackToTop />
    </div>
  );
}
