"use client";

/**
 * 旋律法与徽分检查面板 —— 对当前谱的建议性审查，只警告、不改谱。
 *
 * 两项检查的判据都在核心（`melody.rs` / `huifen.rs`），经 `@/lib/client`
 * 门面同步调用；本组件只做三件事：把谱面状态打包、把报告排版、
 * 把 `caveat` / `verdict` 原样带上。比例是教学经验值、特殊徽分
 * 不自动校正——这两句是结论的一部分，摘掉它们数字就会被误读成定律。
 *
 * 徽分部分：选中音（编辑中的音）是按音时分析它；没选中时扫全谱
 * 带分位的按音，只列判为「特殊」的。弦材由用户选（默认未知、不猜），
 * 它只影响张力提示，不影响偏差数字。
 */

import { useMemo, useState } from "react";
import {
  analyzeHuifenSync,
  analyzeMelodySync,
  type HuifenReport,
  type MelodyReport,
  type StringMaterial,
} from "@/lib/client";
import { chineseNumToHui, fenToFraction } from "@/lib/jianzi-pitch";
import { getTuningById, parseStringNumber, type TuningId } from "@/lib/tuning";
import type { NoteColumn } from "@/lib/types";

const REGISTER_LABEL: Record<string, string> = {
  low: "低音区（一二弦）",
  mid: "中音区（三四弦）",
  midHigh: "中高音区（五弦）",
  high: "高音区（六七弦）",
};

const MATERIAL_OPTIONS: { value: StringMaterial; label: string }[] = [
  { value: "unknown", label: "弦材未知" },
  { value: "steel", label: "钢弦" },
  { value: "silk", label: "丝弦" },
];

interface HuifenEntry {
  index: number;
  label: string;
  report: HuifenReport;
}

/** 一个音 → 徽分查询；不是带弦徽的按音返回 null（不猜）。 */
function huifenQueryOf(
  note: NoteColumn,
  tuning: TuningId,
  material: StringMaterial,
) {
  const j = note.jianzi;
  if (j.toneType === "散" || j.toneType === "泛") return null;
  const stringNumber = parseStringNumber(j.stringNumber);
  const hui = chineseNumToHui(j.hui);
  if (stringNumber === null || hui === null) return null;
  return {
    stringNumber,
    hui,
    fenFraction: j.fen ? fenToFraction(j.fen) : null,
    tuning,
    material,
  };
}

function noteLabel(note: NoteColumn, index: number): string {
  const j = note.jianzi;
  const huifen = `${j.hui ?? "?"}徽${j.fen ?? ""}`;
  return `第 ${index + 1} 音 · ${j.stringNumber ?? "?"}弦${huifen}`;
}

export function MelodyHuifenPanel({
  notes,
  tuning,
  editingIndex,
  wasmReady,
}: {
  notes: NoteColumn[];
  tuning: TuningId;
  editingIndex: number | null;
  wasmReady: boolean;
}) {
  const [material, setMaterial] = useState<StringMaterial>("unknown");

  const melody: MelodyReport | null = useMemo(() => {
    if (!wasmReady || notes.length === 0) return null;
    try {
      return analyzeMelodySync(notes);
    } catch {
      // 旧缓存 wasm 没有这个导出时降级为不显示，不让检查面板拖垮工作台。
      return null;
    }
  }, [notes, wasmReady]);

  const huifenEntries: HuifenEntry[] = useMemo(() => {
    if (!wasmReady) return [];
    const analyze = (index: number): HuifenEntry | null => {
      const note = notes[index];
      if (!note) return null;
      const query = huifenQueryOf(note, tuning, material);
      if (!query) return null;
      try {
        return {
          index,
          label: noteLabel(note, index),
          report: analyzeHuifenSync(query),
        };
      } catch {
        return null;
      }
    };
    // 选中音优先：用户正盯着它，结论（哪怕不特殊）就该给他看。
    if (editingIndex !== null) {
      const selected = analyze(editingIndex);
      if (selected) return [selected];
    }
    // 没选中（或选中音不是按音）：扫带分位的按音，只列特殊徽分。
    const entries: HuifenEntry[] = [];
    notes.forEach((note, index) => {
      if (!note.jianzi.fen) return;
      const entry = analyze(index);
      if (entry?.report.isSpecial) entries.push(entry);
    });
    return entries;
  }, [notes, tuning, material, editingIndex, wasmReady]);

  if (notes.length === 0) return null;

  return (
    <section
      data-testid="melody-huifen-panel"
      aria-label="旋律法与徽分检查"
      className="no-print border-t border-stone-200/80 px-4 py-4 sm:px-8"
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-[14px] font-semibold tracking-[0.12em] text-stone-800">
          旋律法与徽分检查
        </h3>
        <p className="text-[12px] tracking-wider text-stone-500">
          只警告，不改谱；决定权在打谱者
        </p>
      </div>

      {!wasmReady && (
        <p className="mt-2 text-[13px] tracking-wider text-stone-500">
          引擎装载中，检查结果稍后出现。
        </p>
      )}

      {melody && (
        <div className="mt-3">
          <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-[13px] tracking-wider text-stone-700 sm:grid-cols-4">
            {melody.registers.map((r) => (
              <li key={r.register}>
                {REGISTER_LABEL[r.register] ?? r.register}{" "}
                <span className="font-semibold">{r.percent}%</span>
                <span className="text-stone-500">
                  （{r.count} 音 · 经验约 {r.targetPercent}%）
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-[13px] tracking-wider text-stone-700">
            腔音密度{" "}
            <span className="font-semibold">{melody.cavityPercent}%</span>
            <span className="text-stone-500">
              （{melody.cavityCount}/{melody.pressedCount} 按音 · 声六七成韵三四成）
            </span>
          </p>
          {melody.warnings.length > 0 ? (
            <ul className="mt-2 space-y-1">
              {melody.warnings.map((w, i) => (
                <li
                  key={`${w.kind}-${w.noteIndex ?? "all"}-${i}`}
                  className="text-[13px] leading-relaxed tracking-wider text-amber-900"
                >
                  ⚠ {w.message}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-[13px] tracking-wider text-stone-500">
              未触发旋律法警告。
            </p>
          )}
          <p className="mt-1.5 text-[12px] leading-relaxed tracking-wider text-stone-500">
            {melody.caveat}
          </p>
        </div>
      )}

      <div className="mt-4 border-t border-stone-200/60 pt-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h4 className="text-[13px] font-semibold tracking-[0.12em] text-stone-800">
            徽分按音
          </h4>
          <label className="flex items-center gap-1.5 text-[12px] tracking-wider text-stone-600">
            弦材
            <select
              aria-label="弦材"
              value={material}
              onChange={(e) => setMaterial(e.target.value as StringMaterial)}
              className="min-h-[32px] rounded-lg border border-stone-300 bg-transparent px-2 text-[13px] text-stone-800"
            >
              {MATERIAL_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <span className="text-[12px] tracking-wider text-stone-500">
            定弦：{getTuningById(tuning).name}
          </span>
        </div>

        {wasmReady && huifenEntries.length === 0 && (
          <p className="mt-2 text-[13px] tracking-wider text-stone-500">
            {editingIndex !== null
              ? "选中音不是带弦徽的按音，无徽分可分析；点选一个按音查看。"
              : "谱中带分位的按音未判出特殊徽分；点选任意按音可看它的徽分结论。"}
          </p>
        )}

        <ul className="mt-2 space-y-3">
          {huifenEntries.map(({ index, label, report }) => (
            <li key={index} className="text-[13px] leading-relaxed tracking-wider">
              <p className="text-stone-800">
                <span className="font-semibold">{label}</span>
                {report.isSpecial ? (
                  <span className="ml-2 text-amber-900">特殊徽分</span>
                ) : (
                  <span className="ml-2 text-stone-500">非特殊</span>
                )}
                <span className="ml-2 text-stone-600">
                  距最近半音 {report.centsFromNearestSemitone.toFixed(1)} 音分 ·
                  约分不确定度 ±{report.roundingUncertaintyCents.toFixed(1)} 音分
                </span>
              </p>
              <p className="text-stone-700">{report.verdict}</p>
              <p className="text-stone-500">{report.tensionHint}</p>
              {report.tuningConfusion.length > 0 && (
                <p className="text-amber-900">
                  定弦混淆候选：
                  {report.tuningConfusion
                    .map(
                      (c) =>
                        `${getTuningById(c.tuning).name}（等音高约 ${report.hui} 徽 ${(c.equivalentFenFraction * 10).toFixed(1)} 分）`,
                    )
                    .join("、")}
                  ——只提示，不改谱。
                </p>
              )}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
