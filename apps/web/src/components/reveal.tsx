"use client";

/**
 * 滚动入场：往下滚时，内容是「落」到位，而不是本来就摆在那里。
 *
 * # 为什么是 hook 不是包裹组件
 *
 * 一开始写的是 `<Reveal>...</Reveal>`。但包裹组件会多插一层 div——
 * 而这一层会改变真实的 DOM 结构：`main > div` 这类选择器、flex 的子项关系、
 * 现有的快照测试全都跟着变。**动效不该惊动版式**，所以改成只给一个 ref，
 * 由调用方把它挂到本来就要渲染的那个元素上，一个节点都不加。
 *
 * # 为什么不是一进页面就全动
 *
 * 首屏之外的元素在加载那一刻**不该**播动画——用户看不见，等他滚到那里
 * 动画早演完了，等于白跑一遍还可能掉帧。用 IntersectionObserver 让它
 * 「快被看到时」才开始。
 *
 * # 为什么只入场一次
 *
 * 滚回去再滚下来又淡入一次，会让人觉得页面在不停刷新。
 * 见过一次就 `unobserve`，它从此是正常内容。
 *
 * # 和 CSS 的分工（三层兜底）
 *
 * 初态（opacity 0 + 下移 18px）写在 globals.css 的 `.ty-reveal` 里，
 * 且**只在 `html[data-motion="ready"]` 时生效**。这个属性由 layout 的内联
 * 脚本在首帧前写入，于是：
 *
 * - 脚本没跑（JS 被禁 / CSP / 解析错）→ 选择器整体不匹配 → 内容直接可见；
 * - 没有 IntersectionObserver（老浏览器 / jsdom）→ 这里直接补 data-shown；
 * - 脚本跑到了但 React 包挂了 → CSS 里有一条 4 秒兜底动画按上最终状态。
 *
 * 三层都是「最坏情况变成没有动画」，没有一层会变成「看不见」。
 */

import { useEffect, useRef } from "react";

/**
 * 返回一个 ref，挂到要做入场效果的元素上；该元素自己带 `ty-reveal` 类。
 *
 * 用法：
 * ```tsx
 * const ref = useRevealRef();
 * <div ref={ref} className="ty-reveal" style={{ "--ty-reveal-delay": "90ms" }}>
 * ```
 */
export function useRevealRef<T extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<T>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    // 没有观察器：直接呈现最终状态，不做动画也不留白。
    if (typeof IntersectionObserver === "undefined") {
      el.setAttribute("data-shown", "");
      return;
    }

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.setAttribute("data-shown", "");
          io.unobserve(entry.target);
        }
      },
      {
        // 底部收 12%：元素露出一半就动。等它完全进屏才动的话，
        // 用户的眼睛已经先到了，动画变成「追着跑」。
        rootMargin: "0px 0px -12% 0px",
        threshold: 0.08,
      },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return ref;
}
