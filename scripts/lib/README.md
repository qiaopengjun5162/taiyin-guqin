# 视觉闸门共享实现（说明）

`visibility.mjs` 里导出的 `visibleHelperSource()` 是「元素是否真的可见」的
唯一实现，供两个视觉闸门使用：

| 闸门 | 用它做什么 |
|---|---|
| `verify-layout-budget.mjs` | 数首屏可交互元素 / 文字块时跳过看不见的 |
| `verify-layout-geometry.mjs` | 查溢出 / 裁剪 / 重叠时跳过看不见的 |

## 为什么需要一份共享实现

2026-11-29 实测：我先在几何闸门里修了「折叠 `<details>` 的内容有布局盒」
这个坑，**没有同步到密度闸门**，于是密度闸门一直在数 13 个点不到的菜单链接，
首屏「可交互元素」虚高一倍（报 32，真实 18）。修了几轮布局都降不下去，
而且**压不动的原因完全不可见**。

同一段逻辑在两处各写一遍，就必然漏掉一处。

## 为什么不直接 import 这个函数

`page.evaluate(fn)` 序列化的是**函数体**，函数体里引用模块作用域的任何名字
在浏览器里都解析不到。所以两个闸门的 `collect` / `collectBreakage` 必须
**内联**这段判断。

代价是「文本上有两份」。所以旁边有 `scripts/verify-visual-gates-sync.mjs`
盯着：它比对两侧内联的源码是否逐字相同，不同就红。

改这里的规则：
1. 先改 `visibility.mjs`
2. 再同步到两个闸门的内联块
3. 跑 `node scripts/verify-visual-gates-sync.mjs`
