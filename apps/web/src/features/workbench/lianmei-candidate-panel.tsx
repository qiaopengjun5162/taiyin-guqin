"use client";

/**
 * 联袂候选确认面板 —— 导入的谱里可能藏着的联袂，先摆出来等琴人点头。
 *
 * 核心 `lianmei.rs::detect_lianmei_candidates`（PR #64）只给候选：
 * 种类 / 下标 / 同度或八度 / 置信度 / 人话理由，**不自动成组**
 * （ADR-0004：按→散同度在普通旋律里极常见，自动判定就是猜）。
 * 本面板补确认 UI：逐条展示候选，用户点「确认成组」才经
 * `confirmLianmeiCandidate` 走既有 `link_lianmei` 分组；点「不是联袂」
 * 只是把这条在本页藏起来（不改谱、不落盘），可恢复再看。
 *
 * 候选随谱面实时重算：确认后该组音带上标记，核心不再重复报；
 * 谱被改动后旧候选自然消失，不需要维护一份会过期的候选清单。
 * 拒绝记录按音符 id 记，不按下标记——插删音后下标会漂移，
 * 按下标记会把「拒绝过」错安到别的音上。
 */

import { useMemo, useState } from "react";
import {
  detectLianmeiCandidates,
  type LianmeiCandidate,
} from "@/lib/client";
import type { TuningId } from "@/lib/tuning";
import type { NoteColumn } from "@/lib/types";

/** 候选的稳定身份：组首与成员的音符 id + 种类。 */
function candidateKey(notes: NoteColumn[], c: LianmeiCandidate): string {
  const ids = [c.headIndex, ...c.memberIndexes]
    .map((i) => notes[i]?.id ?? `?${i}`)
    .join("+");
  return `${c.kind}:${ids}`;
}

/** 一个音的人话标签，如「按一弦七徽」「散六弦」。 */
function noteLabel(note: NoteColumn | undefined): string {
  if (!note) return "？";
  const j = note.jianzi;
  const tone = j.toneType ?? "？";
  const string = j.stringNumber ? `${j.stringNumber}弦` : "？弦";
  const hui =
    j.toneType === "散" ? "" : `${j.hui ? `${j.hui}徽` : ""}${j.fen ?? ""}`;
  return `${tone}${string}${hui}`;
}

export function LianmeiCandidatePanel({
  notes,
  tuning,
  concertPitch,
  wasmReady,
  onConfirm,
}: {
  notes: NoteColumn[];
  tuning: TuningId;
  concertPitch: number;
  wasmReady: boolean;
  /** 用户确认一条候选后调用；成组逻辑在核心，面板只转交候选。 */
  onConfirm: (candidate: LianmeiCandidate) => void;
}) {
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());

  const { candidates, error } = useMemo((): {
    candidates: LianmeiCandidate[];
    error: string | null;
  } => {
    if (!wasmReady || notes.length < 2) return { candidates: [], error: null };
    try {
      return {
        candidates: detectLianmeiCandidates(notes, { tuning, concertPitch }),
        error: null,
      };
    } catch (e) {
      // 旧缓存 wasm 缺 detect 导出等：明说算不了，不假装「没有候选」。
      return {
        candidates: [],
        error: e instanceof Error ? e.message : "联袂候选识别失败",
      };
    }
  }, [notes, tuning, concertPitch, wasmReady]);

  if (notes.length < 2) return null;

  const pending = candidates.filter(
    (c) => !dismissed.has(candidateKey(notes, c)),
  );
  const dismissedCount = candidates.length - pending.length;

  const dismiss = (c: LianmeiCandidate) => {
    setDismissed((prev) => new Set(prev).add(candidateKey(notes, c)));
  };

  return (
    <section
      data-testid="lianmei-candidate-panel"
      aria-label="联袂候选确认"
      className="no-print border-t border-stone-200/80 px-4 py-4 sm:px-8"
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-[14px] font-semibold tracking-[0.12em] text-stone-800">
          联袂候选
        </h3>
        <p className="text-[12px] tracking-wider text-stone-500">
          形状对得上的先摆出来，只给候选、不自动成组；确认后才分组
        </p>
      </div>

      {!wasmReady ? (
        <p className="mt-3 text-[13px] tracking-wider text-stone-500">
          引擎装载中，候选识别待引擎就绪。
        </p>
      ) : error ? (
        <p role="alert" className="mt-3 text-[13px] tracking-wider text-amber-900">
          这一项暂时算不了：{error}
        </p>
      ) : pending.length === 0 ? (
        <p className="mt-3 text-[13px] tracking-wider text-stone-500">
          当前谱面未发现联袂候选（已成组的音不重复识别）。
        </p>
      ) : (
        <ul className="mt-3 space-y-2">
          {pending.map((c) => {
            const indexes = [c.headIndex, ...c.memberIndexes];
            const span = `第 ${c.headIndex + 1}–${indexes[indexes.length - 1] + 1} 音`;
            return (
              <li
                key={candidateKey(notes, c)}
                data-testid="lianmei-candidate"
                className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-[13px] leading-relaxed tracking-wider text-stone-700"
              >
                <span className="font-semibold text-stone-800">
                  {span} · {c.kind}
                </span>
                <span>
                  {indexes.map((i) => noteLabel(notes[i])).join(" → ")}
                </span>
                <span className="text-stone-500">
                  {c.relation} · 置信度{c.confidence}
                </span>
                <span className="w-full text-stone-500">{c.reason}</span>
                <button
                  type="button"
                  aria-label={`确认${span}为${c.kind}联袂并成组`}
                  onClick={() => onConfirm(c)}
                  className="min-h-[44px] rounded-lg border border-stone-400 px-4 text-[14px] tracking-wider text-stone-800"
                >
                  确认成组
                </button>
                <button
                  type="button"
                  aria-label={`拒绝${span}的${c.kind}候选，不是联袂`}
                  onClick={() => dismiss(c)}
                  className="min-h-[44px] rounded-lg border border-stone-300 px-4 text-[14px] tracking-wider text-stone-700"
                >
                  不是联袂
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {dismissedCount > 0 && (
        <p className="mt-3 text-[13px] tracking-wider text-stone-500">
          已忽略 {dismissedCount} 条候选（未改谱）。
          <button
            type="button"
            onClick={() => setDismissed(new Set())}
            className="min-h-[44px] px-2 text-[12px] text-stone-500 underline"
          >
            重新显示
          </button>
        </p>
      )}
    </section>
  );
}
