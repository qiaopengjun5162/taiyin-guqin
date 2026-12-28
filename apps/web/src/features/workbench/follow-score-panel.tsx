"use client";

/**
 * 跟弹动态谱面板 —— 琴面在上、当前弦/徽/指法一行、简谱+减字条在下，
 * 播放时同步高亮跟节拍。竞品同类功能卖 ¥899，太音免费。
 *
 * 派生全在核心 `follow_score.rs`（提示文案、速度换算、同声同时亮、
 * 休止/缺部件明说），本组件只渲染 cue 表 + 当前下标（播放器的
 * `playingIndex`，其排程同样来自核心）。与跟弹判定（听准不准）分工
 * 不同：这里是「看着跟」，判定是「弹完评」。
 *
 * 速度滑杆与演奏控制台共用同一个 bpm 状态：调速即改播放速度，
 * 下次播放生效；cue 表的秒数随之重算并显示全曲时长。
 */

import { useEffect, useMemo, useRef } from "react";
import { QinBoard } from "@/components/qin-board";
import {
  buildFollowScore,
  type FollowScoreDocument,
} from "@/lib/client";
import type { NoteColumn, NoteType } from "@/lib/types";

const CN_STRING = ["一", "二", "三", "四", "五", "六", "七"];

type Section =
  | { ok: true; data: FollowScoreDocument }
  | { ok: false; error: string };

export function FollowScorePanel({
  notes,
  bpm,
  onBpmChange,
  beatsPerBar,
  playingIndex,
  isPlaying,
  onPlay,
  onStop,
  wasmReady,
}: {
  notes: NoteColumn[];
  bpm: number;
  onBpmChange: (bpm: number) => void;
  beatsPerBar: number;
  playingIndex: number | null;
  isPlaying: boolean;
  onPlay: () => void;
  onStop: () => void;
  wasmReady: boolean;
}) {
  const section: Section = useMemo(() => {
    if (!wasmReady) {
      return { ok: false, error: "跟弹动态谱核心还没加载好，请稍候重试" };
    }
    if (notes.length === 0) return { ok: false, error: "" };
    try {
      return {
        ok: true,
        data: buildFollowScore(notes, { bpm, beatsPerBar }),
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [notes, bpm, beatsPerBar, wasmReady]);

  const stripRef = useRef<HTMLDivElement | null>(null);
  // 高亮格滚进视野：长谱跟弹时眼睛不用追着找当前音。
  useEffect(() => {
    if (playingIndex === null) return;
    const el = stripRef.current?.querySelector(
      `[data-follow-cue="${playingIndex}"]`,
    );
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest", inline: "center" });
    }
  }, [playingIndex]);

  if (notes.length === 0) return null;

  const cues = section.ok ? section.data.cues : [];
  const current =
    playingIndex !== null ? (cues[playingIndex] ?? null) : null;
  const next =
    playingIndex !== null ? (cues[playingIndex + 1] ?? null) : null;
  const boardHighlight =
    current && current.stringNumber !== null && current.toneType
      ? {
          kind: current.toneType as NoteType,
          stringNumber: CN_STRING[current.stringNumber - 1],
          hui: current.hui,
        }
      : null;

  return (
    <section
      data-testid="follow-score-panel"
      aria-label="跟弹动态谱"
      className="no-print border-t border-stone-200/80 px-4 py-4 sm:px-8"
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-[14px] font-semibold tracking-[0.12em] text-stone-800">
          跟弹动态谱
        </h3>
        <p className="text-[12px] tracking-wider text-stone-500">
          琴面弦徽、简谱、减字同步高亮跟节拍 · 免费
        </p>
      </div>

      {!section.ok ? (
        <p className="mt-2 text-[13px] leading-relaxed tracking-wider text-amber-900">
          这一项暂时算不了：{section.error}
        </p>
      ) : (
        <>
          {/* 当前弦/徽/指法：琴面上方那一行，播放时逐音换。 */}
          <div
            data-follow-current
            className="mt-3 rounded-lg border border-amber-700/25 bg-amber-700/[0.06] px-3 py-2"
          >
            <p className="text-[15px] font-semibold tracking-wider text-amber-950">
              {current
                ? `第 ${current.index + 1} 音 · 第 ${current.bar} 小节 · ${current.cueLabel}`
                : isPlaying
                  ? "准备…"
                  : "点「跟弹播放」，当前弦、徽位、指法会逐音亮在这里"}
            </p>
            {next && (
              <p className="mt-0.5 text-[12px] tracking-wider text-stone-500">
                下一音：{next.cueLabel}
              </p>
            )}
          </div>

          <div className="mt-3">
            <QinBoard highlight={boardHighlight} />
          </div>

          {/* 简谱 + 减字同步条：当前格高亮，休止与缺部件照实显示。 */}
          <div
            ref={stripRef}
            data-follow-strip
            className="mt-3 flex gap-1 overflow-x-auto pb-1"
          >
            {cues.map((cue) => {
              const active = cue.index === playingIndex;
              return (
                <div
                  key={cue.index}
                  data-follow-cue={cue.index}
                  data-active={active || undefined}
                  aria-current={active || undefined}
                  title={cue.cueLabel}
                  className={`flex min-w-12 shrink-0 flex-col items-center rounded-md border px-1.5 py-1 transition-colors ${
                    active
                      ? "border-amber-700 bg-amber-700/15 text-amber-950"
                      : "border-stone-200 text-stone-600"
                  }`}
                >
                  <span className="text-[13px] font-semibold leading-tight">
                    {cue.jianpuLabel ?? "—"}
                  </span>
                  <span className="text-[15px] leading-tight">
                    {cue.isRest ? "休" : (cue.jianziText ?? "—")}
                  </span>
                  <span className="text-[10px] leading-tight text-stone-400">
                    {cue.stringLabel ?? ""}
                    {cue.huiLabel && !cue.isRest ? `·${cue.huiLabel}` : ""}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={isPlaying ? onStop : onPlay}
              aria-label={isPlaying ? "停止跟弹" : "跟弹播放"}
              className="ty-cta-primary min-h-[42px] rounded-full px-5 text-[13px]"
            >
              {isPlaying ? "■ 停止" : "▶ 跟弹播放"}
            </button>
            <label className="flex min-w-52 flex-1 items-center gap-2 text-[12px] tracking-wider text-stone-600">
              跟弹速度 {bpm} BPM
              <input
                type="range"
                min={40}
                max={200}
                step={1}
                value={bpm}
                onChange={(e) => onBpmChange(parseInt(e.target.value, 10))}
                aria-label="跟弹速度（BPM）"
                className="flex-1 accent-amber-700"
              />
            </label>
            <span className="text-[12px] tracking-wider text-stone-500">
              全曲约 {section.data.totalSec.toFixed(1)} 秒 · 共{" "}
              {section.data.noteCount} 音
            </span>
          </div>
        </>
      )}
    </section>
  );
}
