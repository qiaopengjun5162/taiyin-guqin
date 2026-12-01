"use client";

/**
 * 首屏的「拆字」样本 —— 用一个真实减字讲清这个产品在做什么。
 *
 * # 为什么需要它
 *
 * 2026-11-29 实测：产品首页从上到下**一个减字都没有**。用户打开一个
 * 「古琴打谱工具」，看到的是「这张谱还是空的」和三个按钮——而这个产品
 * 最独特的东西（那种一个方块里塞四个动作的字），首页完全看不见。
 *
 * 结果是：看完首屏不知道这是什么产品。PPT 里最有说服力的那句话
 * （「敲一个简谱 1，琴上有几个位置」）藏在文档里，不在产品里。
 * 注：那句话当年的数字是 134（旧口径，后被证伪，见台账 L-019）；
 * 音高筛选后降到 34，八度收口后定为同八度 7 处（L-037）。数字会变，这句话的结构不变。
 *
 * # 为什么是「拆」而不是「摆一排」
 *
 * 只摆几个漂亮的字，用户只会觉得「这字体挺好看」。
 * 把它拆开、把四个部件指出来并报出名字，用户才明白：
 * **这不是一个汉字，是四条指令压进了一个方块。**
 *
 * # 为什么用真组件而不是截图
 *
 * 复用 `JianziBlock`，走的是与谱面完全相同的渲染路径（字体 GSUB + SVG 降级）。
 * 截图会漂——哪天渲染改了，图上还是旧的，而且没人看得出来。
 */

import { useState } from "react";
import { JianziBlock } from "./jianzi-block";
import type { JianziState } from "@/lib/types";

/** 四个部件：每个都说清「它是哪一维」。 */
interface Part {
  /** 在减字里的位置，用于 CSS 定位。 */
  slot: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  /** 部件说法（琴人用的词）。 */
  what: string;
  /** 这一维在问什么。 */
  asks: string;
  /** 本例的取值。 */
  value: string;
}

const DEMO: JianziState = {
  toneType: "按",
  rhythmMode: null,
  leftFinger: "大",
  hui: "九",
  fen: "六分",
  slide: "绰",
  rightAction: "挑",
  stringNumber: "四",
};

const PARTS: Part[] = [
  {
    slot: "top-left",
    what: "左手指法",
    asks: "哪个手指按",
    value: "大指",
  },
  {
    slot: "top-right",
    what: "徽位",
    asks: "按在琴的哪里",
    value: "九徽六分",
  },
  {
    slot: "bottom-left",
    what: "走手音",
    asks: "手指怎么移动",
    value: "绰（上滑）",
  },
  {
    slot: "bottom-right",
    what: "右手指法 · 弦序",
    asks: "哪个手指弹哪根弦",
    value: "挑 · 四弦",
  },
];

/**
 * 部件在样本上的位置。
 *
 * 数字角标必须**压在方块的四角上**（而不是飘在框外）：
 * 它指认的是「这一维写在这个角」，位置一偏就指错了。
 * 用内缩 6% 而不是 8%，让角标半压在字上——视觉上更像标注而不是装饰。
 */
const SLOT_POS: Record<Part["slot"], string> = {
  "top-left": "left-[3%] top-[3%]",
  "top-right": "right-[3%] top-[3%]",
  "bottom-left": "left-[3%] bottom-[3%]",
  "bottom-right": "right-[3%] bottom-[3%]",
};

/**
 * 高亮层：盖住对应象限的浅色矩形。
 *
 * 用 `bg-amber-500/12` 而不是描边：描边会压住字形笔画，
 * 半透明色块只把那一角「提亮」，字仍然清楚。
 */
const SLOT_GLOW: Record<Part["slot"], string> = {
  "top-left": "left-0 top-0 h-1/2 w-1/2",
  "top-right": "right-0 top-0 h-1/2 w-1/2",
  "bottom-left": "bottom-0 left-0 h-1/2 w-1/2",
  "bottom-right": "bottom-0 right-0 h-1/2 w-1/2",
};

/**
 * 把一个减字拆成四维。
 *
 * 桌面是「左字右表」，手机是上下堆叠——拆字本身要能在大字旁边
 * 指清楚位置，挤成两列就没法看了。
 */
export function JianziAnatomy() {
  /** 当前指到第几维（null = 没有指任何一维）。 */
  const [active, setActive] = useState<number | null>(null);

  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center sm:gap-7">
      {/* 左：一个大减字，四角标 + 象限高亮 */}
      <div className="relative shrink-0">
        <div
          className="relative flex items-center justify-center overflow-hidden rounded-lg border border-stone-300/80"
          style={{ width: "clamp(120px, 15vw, 168px)", height: "clamp(120px, 15vw, 168px)" }}
        >
          {/* 高亮层垫在字下面，不遮笔画 */}
          {active !== null && (
            <span
              aria-hidden
              className={`pointer-events-none absolute bg-amber-500/12 ${SLOT_GLOW[PARTS[active].slot]}`}
            />
          )}
          <JianziBlock state={DEMO} fontSize="clamp(72px, 9vw, 104px)" />
        </div>
        {PARTS.map((p, i) => (
          <span
            key={p.slot}
            aria-hidden
            className={`absolute ${SLOT_POS[p.slot]} flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-medium transition-colors ${
              active === i ? "bg-amber-700 text-[var(--paper)]" : "bg-stone-800/85 text-[var(--paper)]"
            }`}
          >
            {i + 1}
          </span>
        ))}
      </div>

      {/*
       * 右：四维说明。指到哪一行，方块里对应的角就亮。
       *
       * 光列个表、旁边摆个字，用户还是不知道「左手指法」到底写在哪个角。
       * 这一步把「知道」变成「看见」——没有它，四角角标只是装饰性编号。
       */}
      <ol className="min-w-0 flex-1 space-y-1" onMouseLeave={() => setActive(null)}>
        {PARTS.map((p, i) => (
          <li
            key={p.slot}
            onMouseEnter={() => setActive(i)}
            onFocus={() => setActive(i)}
            onBlur={() => setActive(null)}
            tabIndex={0}
            className={`flex cursor-default items-baseline gap-2.5 rounded-md px-2 py-1.5 outline-none transition-colors ${
              active === i ? "bg-amber-700/10" : ""
            }`}
          >
            <span
              className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-medium transition-colors ${
                active === i
                  ? "border-amber-700 bg-amber-700 text-[var(--paper)]"
                  : "border-stone-400/60 text-stone-600"
              }`}
            >
              {i + 1}
            </span>
            {/*
             * 分隔符用 `text-stone-400` 而不是 `text-stone-300`。
             *
             * 2026-11-30 可读性审查实测：这行落在宣纸色卡片
             * （rgb(245,239,230)）上，`stone-300` 的对比度只有 **1.30:1**——
             * 几乎看不见。而这两个符号不是纯装饰：它们承载
             * 「左手指法 · 哪个手指按 → 大指」的**问答结构**，
             * 看不见就等于把一句话读成三个孤立词。
             *
             * `stone-400` 是 2.21:1：可见，又不会和正文抢注意力。
             * （`stone-500` 是 4.20:1，但那会与同行的说明文字同色，
             * 反而分不出哪是结构、哪是内容。）
             */}
            <p className="min-w-0 text-[13px] leading-snug text-stone-500">
              <span className="text-stone-700">{p.what}</span>
              <span className="mx-1.5 text-stone-400">·</span>
              {p.asks}
              <span className="mx-1.5 text-stone-400">→</span>
              <span className="font-medium text-stone-900">{p.value}</span>
            </p>
          </li>
        ))}
      </ol>
    </div>
  );
}
