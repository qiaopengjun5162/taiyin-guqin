"use client";

/**
 * 四行对齐面板 —— 五线音名 / 简谱 / 减字 / TAB（弦·徽）同列对照。
 *
 * 派生在核心 `aligned_rows.rs`，经 `@/lib/client` 门面同步调用；
 * 本组件只排版。立场随数据一起显示：推不出的格子是「—」并在五环
 * 回溯里指出断环与下一步（不静默猜），简谱带 * 是弦徽反推而非谱面
 * 原记，可读性分是内部代理指标（summary.caveat 原样上屏）。
 *
 * 默认折叠、长在谱面卡内旋律法面板之下：它是打完一段回头对照的
 * 工具，不挤占输入路径；不进 #score-area，不被导出截图带走。
 * 引擎未就绪或提交态 .wasm 产物缺导出时显示原因，不编造数字。
 *
 * 五线行是 REQ-008 分期 (a) 的**只读对照**：音名/频率/音分偏差全由
 * 核心 `formatAlignedRows` 派生，本组件只排版——不是五线谱面
 * engraving，不能在五线行改音、不回写减字谱、不导出 MusicXML。
 * 选中列（editingIndex）与播放列（playingIndex）分色高亮，同列时
 * 播放优先（与 ScoreView 口径一致）。
 */

import { useMemo } from "react";
import {
  formatAlignedRows,
  type AlignedRowsDocument,
} from "@/lib/client";
import type { NoteColumn } from "@/lib/types";

const BAND_LABEL: Record<string, string> = {
  clear: "清楚",
  review: "待看",
  hard: "难读",
};

type Section =
  | { ok: true; data: AlignedRowsDocument }
  | { ok: false; error: string };

export function AlignedRowsPanel({
  notes,
  tuningId,
  beatsPerBar,
  wasmReady,
  playingIndex = null,
  editingIndex = null,
}: {
  notes: NoteColumn[];
  tuningId: string;
  beatsPerBar: number;
  wasmReady: boolean;
  /** 跟弹动态谱：播放中的当前列四行一起高亮（简谱/减字/TAB 同步）。 */
  playingIndex?: number | null;
  /** 选中/编辑中的列：与播放分色高亮；同列时播放优先。 */
  editingIndex?: number | null;
}) {
  const section: Section = useMemo(() => {
    if (!wasmReady) {
      return { ok: false, error: "四行对齐核心还没加载好，请稍候重试" };
    }
    if (notes.length === 0) return { ok: false, error: "" };
    try {
      return {
        ok: true,
        data: formatAlignedRows(notes, { tuningId, beatsPerBar }),
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [notes, tuningId, beatsPerBar, wasmReady]);

  if (notes.length === 0) return null;

  return (
    <section
      data-testid="aligned-rows-panel"
      aria-label="四行对齐"
      className="no-print border-t border-stone-200/80 px-4 py-4 sm:px-8"
    >
      <details>
        <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 className="text-[14px] font-semibold tracking-[0.12em] text-stone-800">
            四行对齐
          </h3>
          <p className="text-[12px] tracking-wider text-stone-500">
            五线 / 简谱 / 减字 / TAB 同列对照，点开查看
          </p>
        </summary>

        {!section.ok ? (
          <p className="mt-2 text-[13px] leading-relaxed tracking-wider text-amber-900">
            这一项暂时算不了：{section.error}
          </p>
        ) : (
          <AlignedBody
            doc={section.data}
            playingIndex={playingIndex}
            editingIndex={editingIndex}
          />
        )}
        <p
          data-testid="staff-compare-boundary"
          className="mt-2 text-[12px] leading-relaxed tracking-wider text-stone-500"
        >
          边界：五线行是只读对照，不是五线谱面 engraving——不能在五线行
          改音、不回写减字谱、也不导出 MusicXML。导入侧 .mxl（压缩
          MusicXML）暂不支持，请导出 .musicxml；多声部 / 多谱表
          MusicXML 整份拒绝，不静默取第一声部。
        </p>
      </details>
    </section>
  );
}

function AlignedBody({
  doc,
  playingIndex,
  editingIndex,
}: {
  doc: AlignedRowsDocument;
  playingIndex: number | null;
  editingIndex: number | null;
}) {
  const rows: Array<[string, Array<string | null>]> = [
    ["五线", doc.rows.staff],
    ["简谱", doc.rows.jianpu],
    ["减字", doc.rows.jianzi],
    ["TAB", doc.rows.tab],
  ];
  const problems = doc.columns.flatMap((col) =>
    col.trace
      .filter((s) => s.status === "missing" && s.nextAction)
      .map((s) => ({
        index: col.index,
        stage: s.stage,
        detail: s.detail,
        nextAction: s.nextAction as string,
      })),
  );

  return (
    <div className="mt-3">
      <p className="text-[13px] tracking-wider text-stone-700">
        可读性代理分{" "}
        <span className="font-semibold">{doc.summary.readability}</span>
        <span className="text-stone-500">
          （清楚 {doc.summary.clear} · 待看 {doc.summary.review} · 难读{" "}
          {doc.summary.hard}，共 {doc.summary.noteCount} 音）
        </span>
      </p>

      <div className="mt-2 overflow-x-auto">
        <table className="border-collapse text-[13px] tracking-wider">
          <tbody>
            {rows.map(([label, cells]) => (
              <tr key={label}>
                <th
                  scope="row"
                  className="sticky left-0 pr-2 text-left font-normal text-stone-500"
                >
                  {label}
                </th>
                {cells.map((cell, i) => {
                  const col = doc.columns[i];
                  // 播放优先：同列既选中又播放时只显播放色。
                  const highlight =
                    i === playingIndex
                      ? "playing"
                      : i === editingIndex
                        ? "editing"
                        : null;
                  return (
                    <td
                      key={i}
                      data-playing={highlight === "playing" || undefined}
                      data-editing={highlight === "editing" || undefined}
                      className={`min-w-10 border-l border-stone-200 px-1.5 py-0.5 text-center ${
                        highlight === "playing"
                          ? "bg-amber-700/15 font-semibold text-amber-950"
                          : highlight === "editing"
                            ? "bg-sky-700/15 font-semibold text-sky-950"
                            : "text-stone-800"
                      }`}
                      title={
                        label === "简谱" && col?.jianpuSource === "derived"
                          ? "简谱由弦徽反推（derived），非谱面原记"
                          : label === "五线" && col?.frequencyHz != null
                            ? staffTitle(col.frequencyHz, col.centsDeviation)
                            : undefined
                      }
                    >
                      {label === "五线" ? (
                        <StaffCell cell={cell} col={col} />
                      ) : (
                        <>
                          {cell ?? "—"}
                          {label === "简谱" &&
                          col?.jianpuSource === "derived"
                            ? "*"
                            : ""}
                        </>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr>
              <th
                scope="row"
                className="sticky left-0 pr-2 text-left font-normal text-stone-500"
              >
                可读
              </th>
              {doc.columns.map((col) => (
                <td
                  key={col.index}
                  data-playing={col.index === playingIndex || undefined}
                  data-editing={
                    (col.index === editingIndex &&
                      col.index !== playingIndex) ||
                    undefined
                  }
                  className={`min-w-10 border-l border-stone-200 px-1.5 py-0.5 text-center ${
                    col.index === playingIndex
                      ? "bg-amber-700/15 font-semibold text-amber-950"
                      : col.index === editingIndex
                        ? "bg-sky-700/15 font-semibold text-sky-950"
                        : "text-stone-500"
                  }`}
                >
                  {BAND_LABEL[col.readabilityBand] ?? col.readabilityBand}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>

      <p className="mt-1 text-[12px] tracking-wider text-stone-500">
        「—」= 推不出（不静默猜）；简谱带 * = 由弦徽反推，非谱面原记。
        蓝底 = 选中列，琥珀底 = 播放列，同列时播放优先。
      </p>
      <p className="mt-1 text-[12px] leading-relaxed tracking-wider text-stone-500">
        五线音名口径：由弦徽 / 定弦派生的实音高（泛音亦按实音高）取最近
        平均律音名，升号拼写（如 F#，不写 G♭），与该音名的偏差以音分
        （¢）标在音名下、频率（Hz）同列给出；这是派生拼写，不是原谱
        拼写，也不按调号改写同音异名。
      </p>

      {problems.length > 0 && (
        <ul className="mt-2 space-y-1">
          {problems.map((p, i) => (
            <li
              key={`${p.index}-${p.stage}-${i}`}
              className="text-[13px] leading-relaxed tracking-wider text-amber-900"
            >
              第 {p.index + 1} 音：{p.detail}。{p.nextAction}
            </li>
          ))}
        </ul>
      )}

      <p className="mt-1.5 text-[12px] leading-relaxed tracking-wider text-stone-500">
        {doc.summary.caveat}
      </p>
    </div>
  );
}

/** 音分偏差文案：带符号整数，如 `+3¢` / `-12¢` / `0¢`。 */
function formatCents(cents: number): string {
  const rounded = Math.round(cents);
  return `${rounded > 0 ? "+" : ""}${rounded}¢`;
}

function staffTitle(
  frequencyHz: number,
  centsDeviation: number | null,
): string {
  const cents =
    centsDeviation != null
      ? `，距最近平均律音名 ${formatCents(centsDeviation)}`
      : "";
  return `实音高 ${frequencyHz.toFixed(1)} Hz${cents}（派生拼写，升号口径）`;
}

/**
 * 五线行一格：休止显「休止」（核心给 `rest`），推不出显「—」，
 * 其余显音名 + 频率/音分偏差小字。数字全来自核心派生，不在此重算。
 */
function StaffCell({
  cell,
  col,
}: {
  cell: string | null;
  col: AlignedRowsDocument["columns"][number] | undefined;
}) {
  if (cell === "rest" || col?.jianpuSource === "rest") return <>休止</>;
  if (cell == null) return <>—</>;
  const detail: string[] = [];
  if (col?.frequencyHz != null) detail.push(`${col.frequencyHz.toFixed(1)} Hz`);
  if (col?.centsDeviation != null)
    detail.push(formatCents(col.centsDeviation));
  return (
    <>
      <span>{cell}</span>
      {detail.length > 0 && (
        <span className="block text-[11px] font-normal text-stone-500">
          {detail.join(" · ")}
        </span>
      )}
    </>
  );
}
