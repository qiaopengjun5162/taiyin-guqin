"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ime } from "@/lib/client";
import { useT } from "@/lib/i18n/use-t";

type Candidate = ime.Candidate;

export interface CandidateBarProps {
  /** 核心给出的候选（顺序即优先级，组件原样渲染，不重排）。 */
  candidates: Candidate[];
  /** 选中候选：宿主将其翻译为 `SetSlot(c.slot, c.value)` 交给会话。 */
  onPick: (candidate: Candidate) => void;
  /** Esc 或取消候选：由宿主收起候选栏。 */
  onClose: () => void;
}

/**
 * 候选栏（设计 2.2.2 E / T-M2-05）。
 *
 * - 候选顺序、归属槽位、可读名全由核心给；这里只渲染 `label + 槽位`，
 *   不筛选、不排序、不重新计算候选；
 * - 空列表不渲染（未就绪或空前缀时门面返回 `[]`，候选栏自然隐藏）；
 * - 上下键移动本地高亮，回车确认当前候选，Esc 关闭；高亮只是界面焦点，
 *   不改变会话快照；
 * - 键盘监听用捕获阶段挂在 `window`：候选栏显示时输入框仍持有焦点，
 *   这样上下键/回车/Esc 会先于输入框自身的回车提交与 Esc 清空生效，
 *   并且只有这四类键被拦截，字母与数字照常进入输入框。
 */
export function CandidateBar({
  candidates,
  onPick,
  onClose,
}: CandidateBarProps): ReactNode {
  const t = useT();
  const config = useMemo(() => ime.config(), []);
  const signature = candidates
    .map((candidate) => `${candidate.slot}:${candidate.value}`)
    .join("\u0000");
  const [selection, setSelection] = useState({ signature, index: 0 });
  // 候选内容变了就回到第一项（核心 rank 0 即默认高亮）；纯重渲染不重置。
  const activeIndex = selection.signature === signature ? selection.index : 0;

  useEffect(() => {
    if (candidates.length === 0) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) {
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        event.stopPropagation();
        setSelection({
          signature,
          index: Math.min(activeIndex + 1, candidates.length - 1),
        });
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        setSelection({
          signature,
          index: Math.max(activeIndex - 1, 0),
        });
      } else if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        onPick(candidates[activeIndex]);
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [activeIndex, candidates, onClose, onPick, signature]);

  if (candidates.length === 0) return null;

  return (
    <div className="w-full space-y-1.5">
      <div
        role="listbox"
        aria-label={t("ime.candidate.aria")}
        className="flex flex-wrap items-center justify-center gap-1.5 rounded-lg border border-amber-700/25 bg-[#f8f3eb] px-2.5 py-2"
      >
        {candidates.map((candidate, index) => {
          const active = index === activeIndex;
          const slotLabel = config.labels[candidate.slot];
          return (
            <button
              key={`${candidate.slot}:${candidate.value}:${index}`}
              type="button"
              role="option"
              aria-selected={active}
              aria-label={t("ime.candidate.option", {
                label: candidate.label,
                slot: slotLabel,
              })}
              data-slot={candidate.slot}
              data-value={candidate.value}
              onClick={() => onPick(candidate)}
              className={`flex items-baseline gap-1 rounded border px-2.5 py-1.5 transition-all duration-150 active:scale-95 ${
                active
                  ? "border-amber-800/70 bg-amber-700 text-amber-50 shadow-sm"
                  : "border-stone-300/50 text-stone-700 hover:border-amber-600/30 hover:bg-amber-50 hover:text-stone-900"
              }`}
            >
              <span className="text-sm">{candidate.label}</span>
              <span
                className={`text-[10px] ${active ? "text-amber-200/80" : "text-stone-400"}`}
              >
                {slotLabel}
              </span>
            </button>
          );
        })}
      </div>
      <p className="text-center text-[10px] tracking-[0.08em] text-stone-500">
        {t("ime.candidate.hint")}
      </p>
    </div>
  );
}
