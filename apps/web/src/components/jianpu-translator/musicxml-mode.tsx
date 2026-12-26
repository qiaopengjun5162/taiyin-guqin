"use client";

/** 五线谱（MusicXML）导入：文件 → 归位 → 编排 → 入谱。 */

import { useState } from "react";
import { createEmptyState } from "@/lib/jianzi";
import type { Duration, JianpuNumber, NoteColumn } from "@/lib/types";
import {
  adapterAttribution,
  arrangeTranscript,
  importMusicXml,
  unitsToDuration,
  type MusicXmlImport,
  type TranscriptNote,
  type TranscriptResult,
} from "@/lib/notation";
import { candidateToNoteColumn, jianpuOctaveMark } from "./candidate";
import { IssuesPanel } from "./issues-panel";
import { MUSICXML_DEV_HINT } from "./musicxml-status";
import type { Tuning } from "./types";

/**
 * 归位环就没搬进网格的音：整格留空（`jianpuNumber: null`），时值照原音占住。
 *
 * 不能写成 `"0"`——那是休止符，会随谱存档、被导出、被播放器当成有声事件。
 * 「这个音表示不了」和「这里没有音」是两件事：写成休止等于把失败伪装成结果，
 * 用户拿到的是一份「没有空格」的谱，再也找不回哪里要他补。
 */
function blankColumn(duration: Duration, dotted: boolean): NoteColumn {
  return {
    id: crypto.randomUUID(),
    jianpuNumber: null,
    jianpuOctave: "",
    jianpuDot: dotted,
    duration,
    jianzi: createEmptyState(),
  };
}

/**
 * 归位成功、编排没落点：音高保住，减字留空待补。
 *
 * 与简谱输入模式同一条降级口径（见 `sequence-mode.tsx`）——能播、能改，
 * 只是这一格的指法由人来定。丢弃音高会让后面的音整体左移，小节线全错位。
 */
function unbuiltColumn(note: TranscriptNote): NoteColumn {
  return {
    id: crypto.randomUUID(),
    jianpuNumber: String(note.number) as JianpuNumber,
    jianpuOctave: jianpuOctaveMark(note.octave),
    jianpuDot: note.dotted,
    duration: note.duration,
    jianzi: createEmptyState(),
  };
}

export function MusicXmlMode({
  tuning = "zheng",
  onSelect,
  disabled,
  available = true,
}: {
  tuning?: Tuning;
  onSelect: (columns: NoteColumn[]) => void;
  disabled?: boolean;
  available?: boolean;
}) {
  const [fileName, setFileName] = useState<string | null>(null);
  const [imported, setImported] = useState<MusicXmlImport | null>(null);
  const [arranged, setArranged] = useState<TranscriptResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setFileName(file.name);
    setError(null);
    setImported(null);
    setArranged(null);
    if (file.name.toLowerCase().endsWith(".mxl")) {
      setError("首期暂不支持压缩 .mxl：请用 MuseScore 导出未压缩的 .musicxml 再导入。");
      return;
    }
    const text = await file.text();
    const result = importMusicXml(text);
    if (!result) {
      setError("引擎未就绪或文件读取失败，请刷新页面重试。");
      return;
    }
    setImported(result);
  }

  function handleArrange() {
    if (!imported) return;
    const result = arrangeTranscript(imported, tuning);
    if (!result) {
      setError("整句编排失败：可能整份谱都表示不了，请先看下方原因。");
      setArranged(null);
      return;
    }
    setError(null);
    setArranged(result);
  }

  function handleConfirm() {
    if (!arranged) return;
    // 编排只看可弹音，所以下标必须过 `playableToPitch` 这张表回来。
    // 自己数一个游标就是第二套坐标系：留白一多，落点会整体前移，
    // 而且错的谱照样入得进、渲染照样好看——没人会发现。
    const playableIndexOf = new Map<number, number>();
    arranged.playableToPitch.forEach((pitchIndex, playableIndex) => {
      playableIndexOf.set(pitchIndex, playableIndex);
    });

    const columns: NoteColumn[] = [];
    for (let pitchIndex = 0; pitchIndex < arranged.notes.length; pitchIndex++) {
      const note = arranged.notes[pitchIndex];
      const playableIndex = playableIndexOf.get(pitchIndex);
      const selection =
        playableIndex === undefined
          ? undefined
          : arranged.arrangement.selections[playableIndex];
      const candidate =
        playableIndex === undefined || selection === undefined || selection === null
          ? undefined
          : arranged.arrangement.candidates_per_note[playableIndex]?.[selection];
      if (!note) {
        const event =
          arranged.imported.events[arranged.imported.pitchesToSource[pitchIndex]];
        const parsed = event ? unitsToDuration(event.durationUnits) : null;
        if (!parsed) {
          // 时值落不进传统时值表：整份不入谱，不拿四分顶替。
          setError("导入事件缺少可表示的时值，整份未入谱（不会用四分音符顶替）。");
          return;
        }
        columns.push(blankColumn(parsed.duration, parsed.dotted));
        continue;
      }
      // 编排没落点：保住音高，别拿候选 0 顶替——顶替就是把错音伪装成对音。
      columns.push(
        candidate
          ? candidateToNoteColumn(candidate, {
              kind: "note",
              number: note.number,
              octave: note.octave,
              duration: note.duration,
              dotted: note.dotted,
              raw: "",
            })
          : unbuiltColumn(note),
      );
    }
    if (columns.length > 0) onSelect(columns);
  }

  const warnings = imported?.warnings ?? [];

  return (
    <div data-testid="musicxml-panel" className="flex flex-col gap-2">
      {!available && (
        <p
          data-testid="musicxml-dev-hint"
          className="text-[10px] leading-relaxed tracking-wider text-amber-800"
        >
          {MUSICXML_DEV_HINT}
        </p>
      )}
      <p className="text-[10px] leading-relaxed tracking-wider text-stone-500">
        从 MuseScore / Finale / Sibelius / Noteflight 导出未压缩 MusicXML（.musicxml），
        先归位到 1=F 简谱网格，再整句编排。半音或超八度的音会逐条列出，不会静默吸附。
      </p>
      <label className="flex items-center gap-2 text-[10px] tracking-wider text-stone-600">
        <span className="rounded border border-amber-700/30 px-2 py-1 hover:border-amber-600/60">
          选择 MusicXML 文件
        </span>
        <input
          type="file"
          accept=".musicxml,.xml"
          disabled={disabled}
          onChange={(event) => void handleFile(event.target.files?.[0])}
          className="sr-only"
        />
        <span>{fileName ?? "未选择文件"}</span>
      </label>

      {error && (
        <p role="status" className="text-[10px] tracking-wider text-red-700/90">
          {error}
        </p>
      )}

      {imported && !imported.ok && (
        <IssuesPanel attribution={adapterAttribution(imported)} />
      )}

      {imported?.ok && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-[10px] tracking-wider text-stone-600">
            <span>
              {imported.events.length} 个事件 / {imported.pitches.length} 个音
            </span>
            <span>调号 fifths={imported.fifths}</span>
            {imported.timeSignature && <span>{imported.timeSignature}</span>}
            <button
              type="button"
              data-testid="musicxml-arrange"
              onClick={handleArrange}
              disabled={disabled}
              className={`ml-auto rounded border border-amber-700/30 px-2 py-1
                text-stone-700 hover:border-amber-600/60 disabled:opacity-30`}
            >
              整句编排
            </button>
            <button
              type="button"
              data-testid="musicxml-confirm"
              onClick={handleConfirm}
              disabled={!arranged}
              className={`rounded border border-amber-700/30 px-2 py-1
                text-stone-700 hover:border-amber-600/60 disabled:opacity-30`}
            >
              入谱
            </button>
          </div>
          <IssuesPanel attribution={arranged?.attribution ?? []} warnings={warnings} />
          {arranged && (
            <p className="text-[10px] tracking-wider text-stone-500">
              已编排 {arranged.arrangement.selections.filter((s) => s !== null).length} 个可弹音；
              表示不了的位置保留空格并逐条归因——空格不是休止。
            </p>
          )}
        </>
      )}
    </div>
  );
}