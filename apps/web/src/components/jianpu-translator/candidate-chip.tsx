"use client";

/**
 * 音位候选卡片。
 *
 * 旧版候选是一排纯文字按钮（「散挑一」「大九勾四」）：能选，但看不出
 * 这个位置在几弦几徽、哪根手指、听起来差在哪。这里换成
 * **真减字字形 + 弦徽指法小字 + 试听**，一个音位一眼看完。
 *
 * 字形走 `JianziBlock`（字体 GSUB 为主、SVG 积木兜底），与谱面同一套渲染，
 * 所以候选里长什么样，录进谱子就长什么样。
 */

import type { JianziState } from "@/lib/types";
import { shortCaption } from "@/lib/jianzi-explain";
import { JianziBlock } from "../jianzi-block";

/**
 * 八度差的读法：差 1 不写数字（「低八度」），差 2 以上写**汉字**数字。
 *
 * 这里不能直接把 `Math.abs(shift)` 插进字符串。卡片只有 72px 宽、标签是 9px
 * 字号，「低2八度」在一整行汉字里会跳出来——同一个界面里，弦序和徽位都是
 * 「六弦」「十徽」，只有这个标签冒出一个阿拉伯数字，读起来像报错信息。
 *
 * 表只到四度：古琴满打满算四个八度，再长的差值不会有意义落点。真出现
 * 更离谱的（`?? String()` 那一支）也照原样印数字，不能印 `undefined八度`。
 */
const OCTAVE_COUNT = ["", "一", "二", "三", "四"];

export function CandidateChip({
  state,
  selected,
  score,
  octaveShift = 0,
  onPick,
  onPreview,
}: {
  state: JianziState;
  selected?: boolean;
  /** Rust 侧舒适性评分，鼠标悬停时说明「为什么排前面」。 */
  score?: number;
  /**
   * 这个落点比目标音高差几个八度（`JianziCandidate.octave_shift`）。
   *
   * 非 0 只出现在「目标八度在琴上整个不可达」的时候（如正调上低于一弦散音
   * C2 的音）。那时列表里给的是邻八度的落点——**必须标出来**：
   * 差一个八度靠弦序是看不出来的（六弦散音和六弦七徽泛音在卡片上一样「正常」），
   * 不标就等于替人改了音还装作没改。
   */
  octaveShift?: number;
  onPick: () => void;
  /** 有回调才显示试听按钮（无音频上下文的环境下不画）。 */
  onPreview?: () => void;
}) {
  const caption = shortCaption(state);
  const tone = state.toneType ?? "按";
  const shift = Math.abs(octaveShift);
  // 差 1 不写数字：72px 的卡片上「低一八度」比「低八度」多占一个字，没有信息增量
  const shiftCount = shift > 1 ? (OCTAVE_COUNT[shift] ?? String(shift)) : "";
  const shiftLabel = octaveShift === 0 ? null : `${octaveShift > 0 ? "高" : "低"}${shiftCount}八度`;

  return (
    <div
      className={`relative flex flex-col items-stretch overflow-hidden rounded border transition-colors ${
        selected
          ? "border-amber-700 bg-amber-100/80"
          : "border-amber-700/25 bg-white/70 hover:border-amber-700/50 hover:bg-amber-50"
      }`}
      title={
        score != null
          ? `${caption.full}${shiftLabel ? `（${shiftLabel}）` : ""}（舒适度 ${score}）`
          : `${caption.full}${shiftLabel ? `（${shiftLabel}）` : ""}`
      }
    >
      <button
        type="button"
        onClick={onPick}
        aria-pressed={selected ?? false}
        aria-label={`${caption.full}${shiftLabel ? `，${shiftLabel}` : ""}，录入此音位`}
        className="flex flex-col items-center gap-0.5 px-1 pt-1 pb-1.5 text-center"
      >
        <span
          className="flex h-10 w-10 items-center justify-center rounded-sm border border-amber-900/10 bg-white shadow-sm"
          // 泛音是虚按，字形压淡一点，扫视时能和按/散分开
          style={{ opacity: tone === "泛" ? 0.85 : 1 }}
        >
          <JianziBlock state={state} fontSize="26px" />
        </span>
        {/*
         * 两行说明不再 `truncate`。
         *
         * 卡片只有 72px 宽，而说明是「一弦 · 散」「食指挑」这种两段式短句。
         * 原先单行截断，12px 字号时勉强够；2026-11-18 正文提到 14px 后
         * 被截成「六弦 · 散食指挑」这种连在一起读不懂的半句（实拍确认）。
         *
         * 改成允许两行、按词断行：宁可卡片高一点，也要让人读得懂自己在选什么。
         * `break-words` 保证长串（如「大指按」+「食指挑」）能在中间断开而不是溢出。
         */}
        <span className="w-full text-[10px] leading-tight text-stone-700 break-words">
          {caption.primary}
        </span>
        <span className="w-full text-[9px] leading-tight text-stone-500 break-words">
          {caption.secondary}
        </span>
        {shiftLabel && (
          <span className="mt-0.5 w-full rounded-sm bg-amber-700/12 py-px text-[9px] leading-tight font-medium text-amber-900">
            {shiftLabel}
          </span>
        )}
      </button>
      {onPreview && (
        /*
         * 试听按钮从「右上角绝对定位」挪到卡片底部一行。
         *
         * 原先它是 `absolute right-0 top-0` 的一个小「▶」，直接压在减字方块上——
         * 72px 宽的卡片里，那个三角和减字的笔画混在一起，既看不清字也点不准按钮
         * （2026-11-18 实拍确认）。
         *
         * 现在独占底部一条：`▶ 听` 明确说明这是「听一下」，且与说明文字分开，
         * 不会和减字抢位置。高度 20px 够手指点。
         */
        <button
          type="button"
          onClick={onPreview}
          aria-label={`试听：${caption.full}`}
          className="flex min-h-[22px] w-full items-center justify-center gap-0.5 border-t border-amber-700/15 text-[9px] leading-none text-amber-700/60 transition-colors hover:bg-amber-50 hover:text-amber-900"
        >
          ▶ 听
        </button>
      )}
    </div>
  );
}
