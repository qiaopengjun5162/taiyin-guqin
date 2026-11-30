"use client";

/**
 * 页脚站点地图 —— 平铺的完整功能清单。
 *
 * 顶栏的分组导航是 `<details>` 折叠菜单：不展开时组内链接不在可访问树里。
 * 对读屏、爬虫、以及「我只想找某个工具」的人，这少了一条路。页脚留一份
 * 平铺清单，保证任何一个页面都至少有一条不受折叠影响的入口。
 */

import Link from "next/link";

const LINKS = [
  { href: "/", label: "打谱工作台" },
  { href: "/translate", label: "简谱转减字" },
  { href: "/recognize", label: "图片识别" },
  { href: "/qin-board", label: "琴面音位" },
  { href: "/tuner", label: "调音定弦" },
  { href: "/practice-audio", label: "跟录音练" },
  { href: "/recorder", label: "录音回听" },
  { href: "/practice-log", label: "练琴日志" },
  { href: "/zidian", label: "减字字典" },
  { href: "/jianzipu", label: "减字谱科普" },
  { href: "/yuelun", label: "乐论" },
  { href: "/settings", label: "设置" },
] as const;

export function SiteMapFooter() {
  return (
    <nav
      aria-label="全部功能"
      className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5"
    >
      {LINKS.map((l) => (
        <Link
          key={l.href}
          href={l.href}
          className="text-[13px] tracking-wider text-stone-500 underline underline-offset-2 hover:text-amber-100"
        >
          {l.label}
        </Link>
      ))}
    </nav>
  );
}
