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

const NAV_GROUPS = [
  {
    label: "打谱",
    align: "left" as const,
    items: [
      { href: "/", label: "打谱工作台", hint: "键盘拼减字、听音、导出" },
      { href: "/translate", label: "简谱转减字", hint: "敲一行数字生成候选指法" },
      { href: "/recognize", label: "图片识别", hint: "拍老谱，逐格校正后导入" },
    ],
  },
  {
    label: "练琴",
    align: "left" as const,
    items: [
      { href: "/qin-board", label: "琴面音位", hint: "七弦十三徽点哪听哪" },
      { href: "/tuner", label: "调音定弦", hint: "对着麦克风调七根弦" },
      { href: "/practice-audio", label: "跟录音练", hint: "导入老师的录音分段跟弹" },
      { href: "/recorder", label: "录音回听", hint: "录下自己弹的，回放对照" },
      { href: "/practice-log", label: "练琴日志", hint: "哪天练了什么、哪句最卡" },
    ],
  },
  {
    /*
     * 最后一组靠右展开。
     *
     * 2026-11-30 实测：390px 手机视口下「查与学」的展开面板从 x=167 起、
     * 宽 224px，右边缘落到 391——比视口宽 1px，页面多出 1px 横向滚动，
     * 看起来像抖了一下。窄一点的机器（360px）会差更多。改成从右边缘
     * 对齐之后，面板永远不会把视口顶宽。
     */
    label: "查与学",
    align: "right" as const,
    items: [
      { href: "/zidian", label: "减字字典", hint: "字形、释义、谱中出处" },
      { href: "/jianzipu", label: "减字谱科普", hint: "为什么它长成这样" },
      { href: "/yuelun", label: "乐论", hint: "《荀子·乐论》读书页" },
    ],
  },
] as const;

const DIRECT_LINK = { href: "/settings", label: "设置" } as const;

/** 当前路径是否属于这个分组（分组内任一页都算）。 */
function groupActive(pathname: string, items: readonly { href: string }[]) {
  return items.some((it) => it.href === pathname);
}

export function SiteNav() {
  const pathname = usePathname();
  const navRef = useRef<HTMLElement>(null);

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
    <header className="no-print sticky top-0 z-40 border-b border-amber-700/20 bg-[#141312]/85 backdrop-blur-md">
      <nav
        ref={navRef}
        aria-label="功能导航"
        className="mx-auto flex h-14 w-full max-w-6xl items-center gap-3 px-3 sm:px-5"
      >
        <Link href="/" className="flex shrink-0 items-center gap-2.5" aria-label="太音 · 古琴打谱 首页">
          <span className="ty-seal !h-8 !w-8 !border-2 !text-[13px]">太音</span>
          <span className="hidden text-[14px] font-bold tracking-[0.14em] text-[#f3e9d6] sm:block">
            古琴打谱
          </span>
        </Link>

        <div className="flex flex-1 items-center gap-0.5 sm:gap-1">
          {NAV_GROUPS.map((group) => {
            const active = groupActive(pathname, group.items);
            return (
              <details key={group.label} className="group relative">
                <summary
                  className={`flex cursor-pointer list-none items-center gap-1 rounded-md px-2.5 py-2 text-[14px] tracking-wider transition-colors sm:px-3 ${
                    active
                      ? "text-amber-100"
                      : "text-amber-200/60 hover:bg-white/5 hover:text-amber-100"
                  }`}
                >
                  {group.label}
                  {active && <span aria-hidden className="h-1 w-1 rounded-full bg-amber-400" />}
                </summary>
                <div
                  className={`absolute top-full mt-1.5 w-56 overflow-hidden rounded-lg border border-amber-700/25 bg-[#1b1a18] p-1 shadow-2xl shadow-black/60 ${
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
                        className={`block rounded-md px-3 py-2 transition-colors ${
                          current ? "bg-amber-800/30" : "hover:bg-white/5"
                        }`}
                      >
                        <span
                          className={`block text-[14px] tracking-wider ${
                            current ? "text-amber-100" : "text-amber-200/85"
                          }`}
                        >
                          {item.label}
                        </span>
                        <span className="mt-0.5 block text-[13px] leading-snug text-stone-500">
                          {item.hint}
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
            className={`rounded-md px-2.5 py-2 text-[14px] tracking-wider transition-colors sm:px-3 ${
              pathname === DIRECT_LINK.href
                ? "text-amber-100"
                : "text-amber-200/60 hover:bg-white/5 hover:text-amber-100"
            }`}
          >
            {DIRECT_LINK.label}
          </Link>
        </div>
      </nav>
    </header>
  );
}
