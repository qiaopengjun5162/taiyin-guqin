"use client";

/**
 * 全站顶栏 —— 唯一的一级导航。
 *
 * ## 为什么重写（2026-11-28）
 *
 * 旧版把 12 个功能链接铺成三组、全展开塞进每页正文顶部的一张卡片里。
 * 实测 390px 手机视口下它撑成四行、吃掉 190px 高度；1440px 桌面首屏
 * 有 49 个可交互元素，用户第一眼不知道该点哪个。参考站（udywang.com）
 * 首屏只有 17 个。
 *
 * 现在改成：品牌 + 四个分组入口，分组默认收起，点开才展开。
 * 手机上整条顶栏一行放得下，不再挤占内容。
 *
 * ## 为什么用 details 而不是自绘下拉
 *
 * details/summary 自带键盘操作（Enter/Space 展开、Esc 收起由浏览器处理）
 * 与 aria-expanded 语义，不需要再补一套焦点管理。唯一要自己补的是
 * 「点外部关闭」——浏览器不会替我们关。见下面的 pointerdown 监听。
 *
 * ## 为什么只保留一套 DOM
 *
 * 桌面与手机共用同一份结构，靠 CSS 控制密度。两套 DOM 会让
 * `getByRole("link", { name })` 查到两个同名元素，测试与读屏都会重复。
 */

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import type { MessageKey } from "@/lib/i18n/messages";
import { useT } from "@/lib/i18n/use-t";
import { LanguageToggle } from "./language-toggle";
import { FeedbackLauncher } from "./feedback-launcher";

/*
 * 导航文案全部走词条键，不写死中文：
 * 这一条顶栏出现在每个页面上，是英文用户唯一能看懂外语的地方。
 */
type NavItem = { href: string; label: MessageKey; hint: MessageKey };
type NavGroup = {
  label: MessageKey;
  align: "left" | "right";
  items: readonly NavItem[];
};

/*
 * 主路径只有工作台与简谱转减字；其余功能（识别 / 练习 / 查与学）都属于
 * 冻结维护的扩展层，统一收进「更多」的一组，不再在首层并列抢注意力。
 */
const NAV_GROUPS: readonly NavGroup[] = [
  {
    label: "nav.compose",
    align: "left",
    items: [
      {
        href: "/",
        label: "nav.item.workspace",
        hint: "nav.item.workspace.hint",
      },
      {
        href: "/translate",
        label: "nav.item.translate",
        hint: "nav.item.translate.hint",
      },
    ],
  },
  {
    /*
     * 扩展层统一入口，靠右展开。
     *
     * 2026-11-30 实测：390px 手机视口下右侧分组面板从 x=167 起、
     * 宽 224px，右边缘落到 391——比视口宽 1px，页面多出 1px 横向滚动。
     * 改成从右边缘对齐之后，面板永远不会把视口顶宽。
     */
    label: "nav.more",
    align: "right",
    items: [
      {
        href: "/recognize",
        label: "nav.item.recognize",
        hint: "nav.item.recognize.hint",
      },
      {
        href: "/qin-board",
        label: "nav.item.qinBoard",
        hint: "nav.item.qinBoard.hint",
      },
      { href: "/tuner", label: "nav.item.tuner", hint: "nav.item.tuner.hint" },
      {
        href: "/practice-audio",
        label: "nav.item.practiceAudio",
        hint: "nav.item.practiceAudio.hint",
      },
      {
        href: "/recorder",
        label: "nav.item.recorder",
        hint: "nav.item.recorder.hint",
      },
      {
        href: "/practice-log",
        label: "nav.item.practiceLog",
        hint: "nav.item.practiceLog.hint",
      },
      {
        href: "/zidian",
        label: "nav.item.dictionary",
        hint: "nav.item.dictionary.hint",
      },
      {
        href: "/jianzipu",
        label: "nav.item.primer",
        hint: "nav.item.primer.hint",
      },
      {
        href: "/yuelun",
        label: "nav.item.yuelun",
        hint: "nav.item.yuelun.hint",
      },
    ],
  },
];

const DIRECT_LINK = { href: "/settings", label: "nav.settings" } as const;

/** 当前路径是否属于这个分组（分组内任一页都算）。 */
function groupActive(pathname: string, items: readonly { href: string }[]) {
  return items.some((it) => it.href === pathname);
}

export function SiteNav() {
  const pathname = usePathname();
  const navRef = useRef<HTMLElement>(null);
  const t = useT();

  // 点空白处收起所有展开的分组：浏览器不会替 details 做这件事。
  useEffect(() => {
    function onPointerDown(e: PointerEvent) {
      const root = navRef.current;
      if (!root) return;
      for (const el of root.querySelectorAll("details[open]")) {
        if (!el.contains(e.target as Node)) el.removeAttribute("open");
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  // 路由变化时收起（点完链接菜单还开着会挡住内容）。
  useEffect(() => {
    for (const el of navRef.current?.querySelectorAll("details[open]") ?? []) {
      el.removeAttribute("open");
    }
  }, [pathname]);

  return (
    <header className="ty-nav-shell no-print sticky top-0 z-40 border-b border-[rgba(201,169,110,0.16)] bg-[rgba(11,9,8,0.72)] backdrop-blur-xl">
      <nav
        ref={navRef}
        aria-label={t("nav.aria")}
        className="mx-auto flex h-14 w-full max-w-7xl items-center gap-4 px-4 sm:px-8"
      >
        <Link
          href="/"
          className="flex shrink-0 items-center gap-2.5"
          aria-label={t("nav.brandHome")}
        >
          <span className="ty-seal shrink-0 whitespace-nowrap !h-8 !w-8 !border-2 !text-[12px]">太音</span>
          <span className="hidden font-serif text-[15px] font-bold tracking-[0.34em] text-[#f3e9d6] sm:block">
            {t("nav.brandSuffix")}
          </span>
        </Link>

        <div className="flex flex-1 items-center gap-0.5 sm:gap-1">
          {NAV_GROUPS.map((group) => {
            const active = groupActive(pathname, group.items);
            return (
              <details key={group.label} className="group relative">
                <summary
                  aria-current={active ? "true" : undefined}
                  data-active={active ? "true" : undefined}
                  className={`ty-nav-pill flex cursor-pointer list-none items-center rounded-full px-3 py-2 text-[13.5px] tracking-[0.22em] transition-colors sm:px-3.5 ${
                    active
                      ? "text-amber-100"
                      : "text-[rgba(232,217,184,0.72)] hover:bg-[rgba(201,169,110,0.1)] hover:text-amber-50"
                  }`}
                >
                  {t(group.label)}
                </summary>
                <div
                  className={`absolute top-full mt-2 w-60 overflow-hidden rounded-2xl border border-[rgba(201,169,110,0.28)] bg-[rgba(23,16,11,0.94)] p-1.5 shadow-2xl shadow-black/70 backdrop-blur-xl ${
                    group.align === "right" ? "right-0" : "left-0"
                  }`}
                >
                  {group.items.map((item) => {
                    const current = pathname === item.href;
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        aria-current={current ? "page" : undefined}
                        className={`block rounded-xl px-3.5 py-2.5 transition-colors ${
                          current ? "bg-[rgba(201,169,110,0.16)]" : "hover:bg-[rgba(201,169,110,0.08)]"
                        }`}
                      >
                        <span
                          className={`block text-[14px] tracking-wider ${
                            current ? "text-amber-100" : "text-amber-200/85"
                          }`}
                        >
                          {t(item.label)}
                        </span>
                        <span className="mt-0.5 block text-[13px] leading-snug text-stone-500">
                          {t(item.hint)}
                        </span>
                      </Link>
                    );
                  })}
                </div>
              </details>
            );
          })}
          <Link
            href={DIRECT_LINK.href}
            aria-current={pathname === DIRECT_LINK.href ? "page" : undefined}
            data-active={pathname === DIRECT_LINK.href ? "true" : undefined}
            className={`ty-nav-pill rounded-full px-3 py-2 text-[13.5px] tracking-[0.22em] transition-colors sm:px-3.5 ${
              pathname === DIRECT_LINK.href
                ? "text-amber-100"
                : "text-[rgba(232,217,184,0.72)] hover:bg-[rgba(201,169,110,0.1)] hover:text-amber-50"
            }`}
          >
            {t(DIRECT_LINK.label)}
          </Link>
          {/*
           * 反馈入口固定在顶栏，而不是只放页脚：
           * 用户遇到问题的那一刻就要能找到它，翻到页脚往往已经放弃了。
           */}
          <FeedbackLauncher />
          <LanguageToggle />
        </div>
      </nav>
    </header>
  );
}
