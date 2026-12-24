"use client";

/**
 * 墨涟漪：点哪儿，哪儿在宣纸上洇开一圈。
 *
 * # 为什么挂在 document 上，而不是往按钮里插节点
 *
 * 往每个按钮内部插一个 <span> 做水波，等于给全站按钮改 DOM 结构：
 * `getByRole("button", { name })` 取到的可及名会多一层内容，快照全跟着变；
 * 而且 `overflow-hidden` 的按钮会把涟漪裁掉，`position: static` 的按钮
 * 会让涟漪跑到别处。为了一段装饰去改几十个按钮的 HTML，
 * 正是动效最容易把产品改坏的地方。
 *
 * 这里反过来：**一个全局指针层，只往 body 上追加装饰节点**。
 * 产品代码一行不动，按钮、链接、键盘按键、卡片自动获得反馈。
 *
 * # 为什么用 DOM 直写而不是 React state
 *
 * 一次点击一个节点。用 state 就意味着一整棵树为一段 620ms 的装饰重渲染一次。
 * 这里 createElement + animationend 自杀，React 完全不知情。
 *
 * # 边界（这些约束是有意的，别放松）
 * - `position: fixed` + `pointer-events: none`：不参与命中测试，
 *   绝不改变任何一次点击落在哪里。反馈不能改行为。
 * - 同时最多 8 圈；连续猛点由旧圈自然结束，不给主线程堆节点。
 * - 用户开了「减少动态效果」就**整层不安装**，不是装上去再隐藏。
 * - 键盘激活（Enter / 空格）也有一圈，画在当前焦点元素的中心——
 *   只给鼠标做反馈，等于告诉键盘用户「这个产品不是给你做的」。
 */

import { useEffect } from "react";

/** 圈的直径上限。再大就像「屏幕闪了一下」，不是「点了一下」。 */
const MAX_SIZE = 180;
/** 小图标按钮（32px）也得有可见面积，否则看起来像没反应。 */
const MIN_SIZE = 64;
/** 同时在场的圈数上限。 */
const MAX_LIVE = 8;
/** 兜底移除时间。动画在后台标签页会被暂停，animationend 可能永远不来。 */
const SWEEP_MS = 1200;

const INTERACTIVE = "button, a, [role='button'], summary, label, input, select, textarea";

/**
 * 圈的直径取「被点元素较长边 × 1.5」，夹在 MIN/MAX 之间。
 *
 * 按元素算而不是写死：点一个 32px 的图标按钮和点一张 600px 的卡片，
 * 同样 120px 的圈，一个看着像爆开、一个看着像没反应。
 */
function sizeFor(target: Element | null): number {
  const el = target instanceof Element ? target.closest(INTERACTIVE) : null;
  if (!el) return MIN_SIZE * 1.6;
  const rect = el.getBoundingClientRect();
  const longest = Math.max(rect.width, rect.height);
  return Math.min(MAX_SIZE, Math.max(MIN_SIZE, longest * 1.2));
}

export function InkTapLayer() {
  useEffect(() => {
    // 系统级「减少动态效果」：连节点都不装。
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let live = 0;

    function spawn(x: number, y: number, target: Element | null) {
      if (live >= MAX_LIVE) return;

      const node = document.createElement("span");
      node.className = "ty-ink-ripple";
      // 装饰节点：读屏不该念到它，也不该被当成可聚焦内容。
      node.setAttribute("aria-hidden", "true");
      node.style.left = `${x}px`;
      node.style.top = `${y}px`;
      node.style.setProperty("--ty-ripple-size", `${sizeFor(target)}px`);
      // 颜色跟着底色走：墨碧在宣纸上、青碧在深墨上（见下面的函数）。
      node.dataset.on = backdropIsLight(target) ? "paper" : "ink";

      live += 1;
      const sweep = () => {
        // animationend 与兜底计时器会各调一次，谁先到谁清，另一个空转。
        if (!node.isConnected) return;
        node.remove();
        live -= 1;
      };
      node.addEventListener("animationend", sweep, { once: true });
      window.setTimeout(sweep, SWEEP_MS);

      document.body.appendChild(node);
    }

    function onPointerDown(e: PointerEvent) {
      // 右键 / 中键 / 长按菜单不画：那不是「操作」，是系统手势。
      if (e.button !== 0) return;
      spawn(e.clientX, e.clientY, e.target as Element | null);
    }

    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Enter" && e.key !== " ") return;
      const el = document.activeElement;
      if (!(el instanceof Element) || !el.matches(INTERACTIVE)) return;
      const rect = el.getBoundingClientRect();
      // 键盘没有「点在哪」，就画在元素中心——对应鼠标点在正中间的那一下。
      spawn(rect.left + rect.width / 2, rect.top + rect.height / 2, el);
    }

    // passive：这个监听器永远不 preventDefault，别让浏览器等它。
    document.addEventListener("pointerdown", onPointerDown, { passive: true });
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  return null;
}

/**
 * 这一下点在了浅色纸上，还是深墨上？
 *
 * 这不是炫技。全站有两种材质：深墨底（页面）与宣纸（谱面、功能卡、键盘）。
 * 青碧涟漪（#57e3d4）在深墨上很漂亮，**画在宣纸上对比度只有 1.2:1**——
 * 用户在有内容的区域里点，反而什么反馈也看不见。而键盘、谱面、功能卡
 * 恰好就是用户真正在操作的东西。
 *
 * 浏览器不提供「这个点底下是什么颜色」的 API，所以往上找第一个
 * **不透明的** backgroundColor 作代理。跳过的透明层（大多数包装 div）
 * 不参与绘画，本来就不能当底色。
 *
 * 找不到（一路透明到 body）就当深墨底——那就是 body 自己的底。
 */
function backdropIsLight(target: Element | null): boolean {
  let el = target instanceof Element ? target : null;
  for (let depth = 0; el && depth < 16; depth += 1) {
    const bg = window.getComputedStyle(el).backgroundColor;
    const parts = /rgba?\(([^)]+)\)/.exec(bg)?.[1].split(",");
    if (parts) {
      const [r, g, b] = parts.map((n) => Number.parseFloat(n));
      const alpha = parts.length > 3 ? Number.parseFloat(parts[3]) : 1;
      if (alpha > 0.5) {
        // 相对亮度用近似式就够：这里只需要分清「宣纸」与「深墨」两档。
        return 0.299 * r + 0.587 * g + 0.114 * b > 140;
      }
    }
    el = el.parentElement;
  }
  return false;
}
