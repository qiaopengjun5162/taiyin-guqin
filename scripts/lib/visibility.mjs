/**
 * 浏览器内可见性判断 —— 视觉闸门共用的那一份。
 *
 * # 为什么抽出来
 *
 * 「元素是否真的可见」在两个闸门里都需要：
 *   - `verify-layout-budget.mjs` 数首屏可交互元素 / 文字块
 *   - `verify-layout-geometry.mjs` 查溢出 / 裁剪 / 重叠
 *
 * 2026-11-29 实测：我先在几何闸门里修了「折叠 `<details>` 的内容有布局盒」
 * 这个坑，**没有同步到密度闸门**，于是密度闸门一直在数 13 个点不到的菜单链接，
 * 首屏指标虚高一倍（32 vs 真实 18），修了几轮布局都降不下去。
 *
 * 同一段逻辑在两处各写一遍，就必然漏掉一处。所以收进这里。
 *
 * # 用法
 *
 * 这些函数会被 `page.evaluate()` **序列化送进浏览器**，所以：
 *   - 不能引用模块作用域的任何变量
 *   - 只能用作参数传入、或被别的序列化函数调用
 * 为此它们都被包在同一个对象里，调用方直接 `page.evaluate(visibility.isVisible, el)`
 * 或在使用处内联展开（避免跨函数引用）。
 */

/** 不可见的典型来源，按踩到顺序排列。 */
export const INVISIBLE_REASONS = [
  "折叠的 <details> 内容（有布局盒，画不出也点不到）",
  ".sr-only（读屏专用视觉隐藏）",
  "display:none / visibility:hidden / opacity:0",
  "零尺寸",
];

/**
 * 生成可见性判断的**源码字符串**，供两处闸门内联使用。
 *
 * 为什么用字符串而不是直接 import 函数：`page.evaluate` 序列化的是函数体，
 * 函数体里引用外部名字（哪怕同文件）在浏览器里都解析不到。把判断逻辑作为
 * 源码片段拼进去，是唯一能让「两处用同一份实现」又可序列化的办法。
 */
export function visibleHelperSource() {
  return `
    const isTrulyVisible = (el) => {
      // ① 折叠的 <details>：内容 display 仍是 block、getBoundingClientRect()
      //    返回真实尺寸，但既画不出来也点不到。实测点击坐标命中的是它下面的 h1。
      let d = el.closest("details");
      while (d) {
        if (!d.open && d.contains(el) && el !== d) return false;
        d = d.parentElement?.closest("details") ?? null;
      }
      // ② 浏览器给出的最终可见性（覆盖 content-visibility 等）
      if (typeof el.checkVisibility === "function") {
        if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
      }
      // ③ 常规 CSS 隐藏
      const s = getComputedStyle(el);
      if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return false;
      // ④ 零尺寸
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
  `;
}
