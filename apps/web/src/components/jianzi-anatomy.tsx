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

import { useRef, useState } from "react";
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
 * 角标在方框**外面**，四角各一枚，靠一圈留白当引线（2026-12-03）。
 *
 * 原先角标内缩 3%、半压在字上，理由是「半压着才像标注」。实测反了：
 * 168px 的框里放 20px 近黑圆点，正好盖掉「夬」右上那一撇和「罒」的下沿——
 * 标本上最重要的是笔画，最先被挡住的却是笔画。
 *
 * 现在方框留 16px 边距（`p-4`），角标正好填满那个方格：它贴着对应的角，
 * 但一个字都不挡。位置信息一点没丢，读起来也更像正经的技术插图，
 * 而不是把徽章贴在画上。
 */
const SLOT_POS: Record<Part["slot"], string> = {
  "top-left": "left-0 top-0",
  "top-right": "right-0 top-0",
  "bottom-left": "left-0 bottom-0",
  "bottom-right": "right-0 bottom-0",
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
 *
 * # 「像小人一样」（2026-12-03）
 *
 * 这个方块是产品唯一不可替代的产物。静态摆着，用户只会觉得「字体挺好看」；
 * 让他看见它**在动**，才会意识到这不是一个汉字，是一个活的机构。
 *
 * 动法四条，全都小到不破坏字形识别：
 *
 * 1. 入场：一条扫描线从上到下过一遍（像在「读」这个字），
 *    四个角标接着 1→4 依次盖章落下。
 * 2. 待机：标本框的辉光呼吸（6.5s）——不是闪烁，是呼吸，让人知道它是「开着」的。
 * 3. 指针在字上移动：整个字跟着指针往那个方向抬 3px、转 1.2度，
 *    同时两个 HUD 角往外张开一点。这是「小人」的那点活气。
 * 4. 指针进到右边某一行：字的对应象限亮起来，角标记变实心。
 *
 * 所有位移都写在 CSS 里并且能被 prefers-reduced-motion 一次性关掉；
 * 第 3 条用 ref 直写 style，不经过 React state——指针每动 1px 就重渲染
 * 一次整个组件，会让这个本来就在首屏的东西变得比动画本身还卡。
 */
export function JianziAnatomy() {
  /** 当前指到第几维（null = 没有指任何一维）。 */
  const [active, setActive] = useState<number | null>(null);

  const frameRef = useRef<HTMLDivElement>(null);
  const glyphRef = useRef<HTMLDivElement>(null);

  /**
   * 指针跟动。
   *
   * 归一化到 -1~1 再乘最大位移，而不是直接用像素偏移：
   * 用像素的话在手机（168px）上一个小手势就把字甩出去 20px，字形当场认不出。
   */
  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    // 触屏的 pointermove 是滑动手势，不是「指到哪」——跟动会让字在滑动时乱扭。
    if (e.pointerType === "touch") return;
    const frame = frameRef.current;
    const glyph = glyphRef.current;
    if (!frame || !glyph) return;

    const rect = frame.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = (e.clientX - (rect.left + rect.width / 2)) / (rect.width / 2);
    const ny = (e.clientY - (rect.top + rect.height / 2)) / (rect.height / 2);

    frame.setAttribute("data-live", "");
    glyph.style.transform = `translate3d(${(nx * 3).toFixed(2)}px, ${(
      ny * 3
    ).toFixed(2)}px, 0) rotate(${(nx * 1.2).toFixed(2)}deg)`;
  }

  function handlePointerLeave() {
    frameRef.current?.removeAttribute("data-live");
    // 置空而不是写 translate3d(0,0,0)：置空后交还给 CSS 的 transition，
    // 从当前角度「弹」回原位，而不是瞬移。
    if (glyphRef.current) glyphRef.current.style.transform = "";
  }

  return (
    /*
     * 手机上也是「字在左、四行在右」，不是上下。
     *
     * 2026-12-03 量：390px 下上下排时这块 347px 高，把减字键盘顶到 1128px（屏幕高 664）。
     * 竖着排不用改内容，只是方向换一下：字 94px 配右侧 284px 宽，每行刚好一行字，
     * 整块降到 180px 左右——首屏先看得到要做什么，再轮到这里讲解。
     */
    <div className="flex items-center gap-3 sm:gap-7">
      {/* 左：一个大减字，四角标 + 象限高亮 */}
      <div className="relative shrink-0 p-4">
        <div
          ref={frameRef}
          className="ty-anatomy-frame relative flex items-center justify-center overflow-hidden rounded-lg border border-stone-300/80"
          style={{
            width: "clamp(84px, 24vw, 168px)",
            height: "clamp(84px, 24vw, 168px)",
          }}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
        >
          {/*
           * 扫描线：入场时从上到下过一次，1.4s 结束，不循环。
           * 循环的扫描线是监控大屏的语汇，不是书法的。
           */}
          <span aria-hidden className="ty-anatomy-scan" />

          {/*
           * 巡游：四个象限在入场末段依次亮一下（1 → 2 → 3 → 4）。
           * 两个意义：一是把角标与象限连起来（光就落在被编号的那一角），
           * 二是演示「一个方块 = 四个角」——这比扫描线更在讲内容。
           * 延迟接在角标盖章之后（后者 420ms 起、隔 140ms），
           * 所以读到的顺序是：读字 → 编号 → 逐角指认。
           */}
          <div aria-hidden className="ty-anatomy-tour">
            {PARTS.map((p, i) => (
              <span
                key={p.slot}
                className={SLOT_GLOW[p.slot]}
                style={{ animationDelay: `${980 + i * 220}ms` }}
              />
            ))}
          </div>

          {/* 高亮层垫在字下面，不遮笔画 */}
          {active !== null && (
            <span
              aria-hidden
              className={`pointer-events-none absolute bg-amber-500/12 ${SLOT_GLOW[PARTS[active].slot]}`}
            />
          )}
          <div ref={glyphRef} className="ty-anatomy-glyph">
            <JianziBlock state={DEMO} fontSize="clamp(52px, 15vw, 104px)" />
          </div>
        </div>
        {PARTS.map((p, i) => (
          <span
            key={p.slot}
            aria-hidden
            className={`ty-anatomy-badge absolute ${SLOT_POS[p.slot]} flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-semibold transition-colors ${
              active === i
                ? "bg-amber-700 text-[var(--paper)]"
                : "bg-stone-800/85 text-[var(--paper)]"
            }`}
            style={{ animationDelay: `${420 + i * 140}ms` }}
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
      <ol
        className="min-w-0 flex-1 space-y-0.5 sm:space-y-1"
        onMouseLeave={() => setActive(null)}
      >
        {PARTS.map((p, i) => (
          <li
            key={p.slot}
            onMouseEnter={() => setActive(i)}
            onFocus={() => setActive(i)}
            onBlur={() => setActive(null)}
            tabIndex={0}
            className={`flex cursor-default items-baseline gap-2.5 rounded-md px-2 py-1 outline-none transition-colors sm:py-1.5 ${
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
