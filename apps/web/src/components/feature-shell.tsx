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

import type { CSSProperties, ReactNode } from "react";
import type { MessageKey } from "@/lib/i18n/messages";
import { useT } from "@/lib/i18n/use-t";
import { BackToTop, SkipLink } from "./page-chrome";
import { useRevealRef } from "./reveal";
import { SiteNav } from "./site-nav";
import { SiteMapFooter } from "./site-map-footer";

/**
 * 冻结/实验状态徽章：扩展层页面用同一份标注，不新造外壳。
 *
 * ⚠️ 文字颜色只走 `--ty-aux` / `--ty-aux-strong`，不写 `text-amber-900/*` 这类手挑的半透明色。
 * 这枚徽章画在**深墨底**上，而 amber-900 是深棕：`/80` 与 `/50` 实测 1.57:1 与 1.31:1，
 * 等于把「这页是冻结维护期」这句要人读的话画没了。语义 token 随表面翻面
 * （墨底浅金 9.9~10.4:1、纸上深棕 6.5~7.4:1），既能读又不会被下一次改底色打回原形（L-061）。
 */
export function FeatureStatusBadge({ status }: { status: "experimental" | "frozen" }) {
  const t = useT();
  return (
    <p
      data-feature-status={status}
      className="mb-4 inline-flex items-center gap-2 rounded-md border border-amber-700/30 bg-amber-900/10 px-2.5 py-1 text-[12px] tracking-wider text-[var(--ty-aux-strong)]"
    >
      <span>{t("frozen.badge")}</span>
      <span className="text-[var(--ty-aux)]">{t("frozen.note")}</span>
    </p>
  );
}

export function FeatureShell({
  title,
  description,
  titleKey,
  descriptionKey,
  status,
  children,
}: {
  title: string;
  description: string;
  /** 有词条就优先用词条（中英文都有）；没有则回退到传入的中文字面量。 */
  titleKey?: MessageKey;
  descriptionKey?: MessageKey;
  /** 扩展层冻结状态；主路径页面不传。 */
  status?: "experimental" | "frozen";
  children: ReactNode;
}) {
  const t = useT();
  const heading = titleKey ? t(titleKey) : title;
  const sub = descriptionKey ? t(descriptionKey) : description;

  /*
   * 入场：标题先落，卡片隔 90ms 再落。
   * 两件东西一齐出现就像「一整块图加载完了」；错开一点才有「页面在做开场」。
   * 延迟只给到 90ms：再长用户已经想往下滚了。
   *
   * 用 hook 把 `ty-reveal` 挂到**本来就存在**的那两个元素上，不包一层 div——
   * 多包一层会改变 `main > div` 这类真实结构，连快照测试都会跟着变。
   */
  const headerRef = useRevealRef<HTMLElement>();
  const cardRef = useRevealRef();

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
        className="mx-auto flex w-full max-w-4xl flex-1 flex-col justify-center px-4 pb-20 pt-12 sm:px-6 sm:pt-16"
      >
        <header
          ref={headerRef}
          className="ty-reveal mb-8"
          style={{ "--ty-reveal-delay": "0ms" } as CSSProperties}
        >
          <p aria-hidden className="mb-4 flex items-center gap-3 text-[11px] font-semibold tracking-[0.42em] text-[var(--gold)]">
            太音
            <span className="h-px w-14 bg-gradient-to-r from-[rgba(201,169,110,0.7)] to-transparent" />
          </p>
          <h1 className="font-serif text-[clamp(28px,5vw,40px)] font-bold leading-tight tracking-[0.14em] text-[#f7f1e3]">
            {heading}
          </h1>
          <p className="mt-3 max-w-2xl text-[14.5px] leading-relaxed tracking-wider text-[rgba(232,217,184,0.78)]">{sub}</p>
          {status ? (
            <div className="mt-3">
              <FeatureStatusBadge status={status} />
            </div>
          ) : null}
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
        <div
          ref={cardRef}
          className="ty-reveal ty-panel ty-paper overflow-hidden rounded-[1.75rem] border border-amber-700/25 bg-[var(--paper)] px-5 py-7 sm:px-9 sm:py-9"
          style={{ "--ty-reveal-delay": "90ms" } as CSSProperties}
        >
          {children}
        </div>
      </main>
      <footer className="no-print border-t border-[rgba(201,169,110,0.16)] px-4 py-10">
        <div className="mx-auto flex w-full max-w-4xl flex-col items-center gap-3">
          <SiteMapFooter />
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
      <BackToTop />
    </div>
  );
}
