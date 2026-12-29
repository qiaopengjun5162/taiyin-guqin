"use client";

/**
 * 四行对齐 / 三行对照面板 —— 五线音名 / 简谱 / 减字 / TAB（弦·徽）同列对照，
 * 以及浙派《碣石调·幽兰》式三行版式（五线 / 简谱 / 减字 + 泛按散标记 +
 * 拍号变化 + 谱面出处，核心 #84）。
 *
 * 派生在核心 `aligned_rows.rs`，经 `@/lib/client` 门面同步调用；
 * 本组件只排版与录入标注。立场随数据一起显示：推不出的格子是「—」
 * 并在五环回溯里指出断环与下一步（不静默猜），简谱带 * 是弦徽反推
 * 而非谱面原记，可读性分是内部代理指标（summary.caveat 原样上屏），
 * 音色未知显「未知」不猜成按音。
 *
 * 出处（谱集 / 版本馆藏 / 卷次页码 / 流派打谱人）与拍号变化是打谱人
 * 的**标注，不是核验**：填什么显什么、空字段不编造，只存本机浏览器
 * （按曲名 localStorage，与谱面批注同一口径），不上服务端、不进导出。
 *
 * 默认折叠、长在谱面卡内旋律法面板之下：它是打完一段回头对照的
 * 工具，不挤占输入路径；不进 #score-area，不被导出截图带走。
 * 引擎未就绪或提交态 .wasm 产物缺导出时显示原因，不编造数字；
 * 标注录入区在报错时仍可用，否则谱变短后越界标注无处删除。
 *
 * 五线行是 REQ-008 分期 (a) 的**只读对照**：音名/频率/音分偏差全由
 * 核心 `formatAlignedRows` 派生，本组件只排版——不是五线谱面
 * engraving，不能在五线行改音、不回写减字谱、不导出 MusicXML。
 * 选中列（editingIndex）与播放列（playingIndex）分色高亮，同列时
 * 播放优先（与 ScoreView 口径一致）。
 */

import { useEffect, useMemo, useRef, useState } from "react";
import {
  formatAlignedRows,
  type AlignedRowsDocument,
  type MeterChange,
  type ScoreProvenance,
} from "@/lib/client";
import type { NoteColumn } from "@/lib/types";

const BAND_LABEL: Record<string, string> = {
  clear: "清楚",
  review: "待看",
  hard: "难读",
};

const PROVENANCE_FIELDS: Array<{
  key: keyof ScoreProvenance;
  label: string;
  placeholder: string;
}> = [
  { key: "collection", label: "谱集名", placeholder: "如所据谱集名" },
  { key: "editionHolder", label: "版本 / 馆藏", placeholder: "如某馆藏本 / 某刻本" },
  { key: "locator", label: "卷次 / 页码", placeholder: "如卷上 · 第几页" },
  { key: "school", label: "流派 / 打谱人", placeholder: "如浙派 / 打谱人姓名" },
];

const BEATS_CHOICES = [2, 3, 4, 6, 8, 12];

type Section =
  | { ok: true; data: AlignedRowsDocument }
  | { ok: false; error: string };

interface SavedMarks {
  provenance: ScoreProvenance;
  meterChanges: MeterChange[];
}

function storageKey(title: string): string {
  return `taiyin-three-rows:${title}`;
}

function loadMarks(title: string): SavedMarks {
  try {
    const raw = window.localStorage.getItem(storageKey(title));
    if (!raw) return { provenance: {}, meterChanges: [] };
    const parsed = JSON.parse(raw) as Partial<SavedMarks>;
    return {
      provenance:
        parsed.provenance && typeof parsed.provenance === "object"
          ? parsed.provenance
          : {},
      meterChanges: Array.isArray(parsed.meterChanges)
        ? parsed.meterChanges.filter(
            (m) =>
              m &&
              Number.isInteger(m.atIndex) &&
              m.atIndex >= 0 &&
              typeof m.beatsPerBar === "number" &&
              m.beatsPerBar > 0 &&
              m.beatsPerBar <= 12,
          )
        : [],
    };
  } catch {
    return { provenance: {}, meterChanges: [] };
  }
}

export function AlignedRowsPanel({
  notes,
  tuningId,
  beatsPerBar,
  wasmReady,
  playingIndex = null,
  editingIndex = null,
  title = "",
}: {
  notes: NoteColumn[];
  tuningId: string;
  beatsPerBar: number;
  wasmReady: boolean;
  /** 跟弹动态谱：播放中的当前列各行一起高亮（简谱/减字/TAB 同步）。 */
  playingIndex?: number | null;
  /** 选中/编辑中的列：与播放分色高亮；同列时播放优先。拍号标注落在此列。 */
  editingIndex?: number | null;
  /** 曲名：出处 / 拍号标注按曲名存本机，与谱面批注同一口径。 */
  title?: string;
}) {
  const [view, setView] = useState<"four" | "three">("four");
  const [provenance, setProvenance] = useState<ScoreProvenance>({});
  const [meterChanges, setMeterChanges] = useState<MeterChange[]>([]);
  const [beatsChoice, setBeatsChoice] = useState(3);
  // 本机保存：先按曲名载入，用户真改过才写回，避免载入前的空状态
  // 覆盖已存标注（换曲名同理）。
  const [hydratedTitle, setHydratedTitle] = useState<string | null>(null);
  const dirtyRef = useRef(false);

  useEffect(() => {
    if (hydratedTitle === title) return;
    const saved = loadMarks(title);
    setProvenance(saved.provenance);
    setMeterChanges(saved.meterChanges);
    dirtyRef.current = false;
    setHydratedTitle(title);
  }, [title, hydratedTitle]);

  useEffect(() => {
    if (hydratedTitle !== title || !dirtyRef.current) return;
    try {
      window.localStorage.setItem(
        storageKey(title),
        JSON.stringify({ provenance, meterChanges }),
      );
    } catch {
      // 存不下（隐私模式等）不拖垮录入：标注仍在内存与当前对照里。
    }
  }, [title, hydratedTitle, provenance, meterChanges]);

  const section: Section = useMemo(() => {
    if (!wasmReady) {
      return { ok: false, error: "四行对齐核心还没加载好，请稍候重试" };
    }
    if (notes.length === 0) return { ok: false, error: "" };
    const outOfRange = meterChanges.find((m) => m.atIndex >= notes.length);
    if (outOfRange) {
      return {
        ok: false,
        error: `拍号变化标在第 ${outOfRange.atIndex + 1} 音，已超出当前谱长（共 ${notes.length} 音），请在下方删除或改标`,
      };
    }
    try {
      return {
        ok: true,
        data: formatAlignedRows(notes, {
          tuningId,
          beatsPerBar,
          meterChanges,
          provenance,
        }),
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [notes, tuningId, beatsPerBar, wasmReady, meterChanges, provenance]);

  if (notes.length === 0) return null;

  const updateProvenance = (key: keyof ScoreProvenance, value: string) => {
    dirtyRef.current = true;
    setProvenance((prev) => ({ ...prev, [key]: value }));
  };

  const addMeterChange = () => {
    if (editingIndex === null) return;
    dirtyRef.current = true;
    setMeterChanges((prev) =>
      [
        ...prev.filter((m) => m.atIndex !== editingIndex),
        { atIndex: editingIndex, beatsPerBar: beatsChoice },
      ].sort((a, b) => a.atIndex - b.atIndex),
    );
  };

  const removeMeterChange = (atIndex: number) => {
    dirtyRef.current = true;
    setMeterChanges((prev) => prev.filter((m) => m.atIndex !== atIndex));
  };

  return (
    <section
      data-testid="aligned-rows-panel"
      aria-label="四行对齐与三行对照"
      className="no-print border-t border-stone-200/80 px-4 py-4 sm:px-8"
    >
      <details>
        <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 className="text-[14px] font-semibold tracking-[0.12em] text-stone-800">
            四行对齐 · 三行对照
          </h3>
          <p className="text-[12px] tracking-wider text-stone-500">
            五线 / 简谱 / 减字 / TAB 同列对照；三行版式带泛按散、拍号变化与出处，点开查看
          </p>
        </summary>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {(
            [
              ["four", "四行对齐"],
              ["three", "三行对照"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={view === value}
              onClick={() => setView(value)}
              className={`rounded-full border px-3 py-1 text-[12px] tracking-wider ${
                view === value
                  ? "border-stone-700 bg-stone-800 text-stone-50"
                  : "border-stone-300 text-stone-600"
              }`}
            >
              {label}
            </button>
          ))}
          <p className="text-[12px] tracking-wider text-stone-500">
            三行 = 五线 / 简谱 / 减字（幽兰式版式），只读对照，不能改音。
          </p>
        </div>

        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {PROVENANCE_FIELDS.map(({ key, label, placeholder }) => (
            <label
              key={key}
              className="flex items-center gap-2 text-[12px] tracking-wider text-stone-600"
            >
              <span className="w-20 shrink-0">{label}</span>
              <input
                aria-label={label}
                value={provenance[key] ?? ""}
                placeholder={placeholder}
                onChange={(e) => updateProvenance(key, e.target.value)}
                className="min-w-0 flex-1 rounded border border-stone-300 bg-transparent px-2 py-1 text-[13px] text-stone-800"
              />
            </label>
          ))}
        </div>
        <p className="mt-1 text-[12px] leading-relaxed tracking-wider text-stone-500">
          出处是标注，不是核验：填什么显什么，空着不编造；只存在这台设备的浏览器里。
        </p>

        <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px] tracking-wider text-stone-600">
          <label className="flex items-center gap-1">
            每小节
            <select
              aria-label="每小节拍数"
              value={beatsChoice}
              onChange={(e) => setBeatsChoice(Number(e.target.value))}
              className="rounded border border-stone-300 bg-transparent px-1 py-1 text-[13px] text-stone-800"
            >
              {BEATS_CHOICES.map((b) => (
                <option key={b} value={b}>
                  {b} 拍
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            disabled={editingIndex === null}
            onClick={addMeterChange}
            className="rounded-full border border-stone-300 px-3 py-1 text-stone-700 disabled:opacity-40"
          >
            在选中音处标拍号变化
          </button>
          {editingIndex === null && (
            <span className="text-stone-500">先点选谱面上一个音，再标注从它起变拍。</span>
          )}
          {meterChanges.map((m) => (
            <span
              key={m.atIndex}
              className="inline-flex items-center gap-1 rounded-full bg-amber-700/10 px-2 py-0.5 text-amber-950"
            >
              第 {m.atIndex + 1} 音起 · {m.beatsPerBar} 拍/小节
              <button
                type="button"
                aria-label={`删除第 ${m.atIndex + 1} 音的拍号变化`}
                onClick={() => removeMeterChange(m.atIndex)}
                className="px-0.5 text-amber-900"
              >
                ×
              </button>
            </span>
          ))}
        </div>

        {!section.ok ? (
          <p className="mt-2 text-[13px] leading-relaxed tracking-wider text-amber-900">
            这一项暂时算不了：{section.error}
          </p>
        ) : (
          <AlignedBody
            doc={section.data}
            view={view}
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

function provenanceLine(p: ScoreProvenance | undefined): string | null {
  if (!p) return null;
  const parts = PROVENANCE_FIELDS.flatMap(({ key, label }) => {
    const v = p[key]?.trim();
    return v ? [`${label}：${v}`] : [];
  });
  return parts.length > 0 ? parts.join(" · ") : null;
}

function AlignedBody({
  doc,
  view,
  playingIndex,
  editingIndex,
}: {
  doc: AlignedRowsDocument;
  view: "four" | "three";
  playingIndex: number | null;
  editingIndex: number | null;
}) {
  const rows: Array<[string, Array<string | null>]> =
    view === "three"
      ? [
          [
            "拍号",
            doc.columns.map((col) =>
              col.meterChange ? `${col.beatsPerBar} 拍` : null,
            ),
          ],
          ["五线", doc.threeRows.staff],
          ["简谱", doc.threeRows.jianpu],
          ["减字", doc.threeRows.jianzi],
          ["音色", doc.rows.toneMarker],
        ]
      : [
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
  const provenance = provenanceLine(doc.provenance);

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
      <p
        data-testid="provenance-line"
        className="mt-1 text-[12px] leading-relaxed tracking-wider text-stone-600"
      >
        {provenance
          ? `出处（标注，非核验）：${provenance}`
          : "出处：未标注。在上方填谱集、版本 / 馆藏、卷次 / 页码、流派 / 打谱人，方便日后回查原谱。"}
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
                      data-meter-change={col?.meterChange || undefined}
                      className={`min-w-10 px-1.5 py-0.5 text-center ${
                        col?.meterChange
                          ? "border-l-2 border-l-amber-600/70"
                          : "border-l border-stone-200"
                      } ${
                        highlight === "playing"
                          ? "bg-amber-700/15 font-semibold text-amber-950"
                          : highlight === "editing"
                            ? "bg-sky-700/15 font-semibold text-sky-950"
                            : label === "拍号"
                              ? "font-semibold text-amber-900"
                              : "text-stone-800"
                      }`}
                      title={
                        label === "简谱" && col?.jianpuSource === "derived"
                          ? "简谱由弦徽反推（derived），非谱面原记"
                          : label === "五线" && col?.frequencyHz != null
                            ? staffTitle(col.frequencyHz, col.centsDeviation)
                            : col?.meterChange
                              ? `拍号变化：从此音起每小节 ${col.beatsPerBar} 拍`
                              : undefined
                      }
                    >
                      {label === "五线" ? (
                        <StaffCell cell={cell} col={col} />
                      ) : label === "拍号" ? (
                        (cell ?? "")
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
            {view === "four" && (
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
                    data-meter-change={col.meterChange || undefined}
                    className={`min-w-10 px-1.5 py-0.5 text-center ${
                      col.meterChange
                        ? "border-l-2 border-l-amber-600/70"
                        : "border-l border-stone-200"
                    } ${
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
            )}
          </tbody>
        </table>
      </div>

      <p className="mt-1 text-[12px] tracking-wider text-stone-500">
        「—」= 推不出（不静默猜）；简谱带 * = 由弦徽反推，非谱面原记。
        蓝底 = 选中列，琥珀底 = 播放列，同列时播放优先。
        {view === "three" &&
          "音色行是泛 / 按 / 散标记，未知不猜；拍号行只在变拍处标新拍数，琥珀竖线是变拍列。"}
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
