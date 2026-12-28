"use client";

/**
 * 谱面批注面板 —— 打谱体悟挂在谱字上，随导出带出。
 *
 * 核心 `annotation.rs`（PR #71）已提供校验 / 分组 / Markdown 排版与
 * WASM 导出 `format_annotations`，本面板补前端录入：选中谱字（或手填
 * 序号）→ 选类别 → 写正文 → 添加。校验走核心（空正文 / 越界指名报错），
 * 前端不抄规则；列表按核心分组结果展示，导出即核心排版的 Markdown。
 *
 * 批注只记录取舍，不改谱、不评分（docs/sheng-yun-philosophy.md）。
 * 本地保存按曲名存 localStorage：批注是打谱人的体悟，先在本机沉淀；
 * 随谱上服务端 / 多人并存是后续规格，不在本面板偷偷决定。
 */

import { useEffect, useMemo, useState } from "react";
import {
  formatAnnotationsSync,
  type AnnotationKind,
  type ScoreAnnotation,
} from "@/lib/client";
import { downloadTextFile } from "@/lib/score-export";

const KIND_OPTIONS: { value: AnnotationKind; label: string }[] = [
  { value: "reason", label: "处理理由" },
  { value: "lineage", label: "师承出处" },
  { value: "alternative", label: "备选打法" },
  { value: "note", label: "备注" },
];

const KIND_LABEL: Record<AnnotationKind, string> = {
  reason: "处理理由",
  lineage: "师承出处",
  alternative: "备选打法",
  note: "备注",
};

function storageKey(title: string): string {
  return `taiyin-annotations:${title}`;
}

function loadAnnotations(title: string): ScoreAnnotation[] {
  try {
    const raw = window.localStorage.getItem(storageKey(title));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ScoreAnnotation[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function AnnotationPanel({
  noteCount,
  title,
  editingIndex,
  wasmReady,
}: {
  noteCount: number;
  title: string;
  editingIndex: number | null;
  wasmReady: boolean;
}) {
  const [annotations, setAnnotations] = useState<ScoreAnnotation[]>(() =>
    loadAnnotations(title),
  );
  const [kind, setKind] = useState<AnnotationKind>("reason");
  const [text, setText] = useState("");
  const [author, setAuthor] = useState("");
  const [manualIndex, setManualIndex] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        storageKey(title),
        JSON.stringify(annotations),
      );
    } catch {
      // 存不下（隐私模式等）不拖垮录入：批注仍在内存与导出里。
    }
  }, [title, annotations]);

  // 目标谱字：选中音优先；没选中时用手填序号（1 起）。
  const targetIndex =
    editingIndex ??
    (manualIndex.trim() === "" ? null : Number(manualIndex) - 1);

  const report = useMemo(() => {
    if (!wasmReady || annotations.length === 0) return null;
    try {
      return formatAnnotationsSync(noteCount, title, annotations);
    } catch {
      // 谱变短后旧批注越界等：列表仍展示原始条目供删除，不假装分组成功。
      return null;
    }
  }, [wasmReady, noteCount, title, annotations]);

  if (noteCount === 0) return null;

  const add = () => {
    if (targetIndex === null || Number.isNaN(targetIndex)) {
      setError("先点选一个谱字，或填批注挂在第几个谱字上。");
      return;
    }
    const next: ScoreAnnotation = {
      noteIndex: targetIndex,
      kind,
      text,
      ...(author.trim() ? { author: author.trim() } : {}),
    };
    if (wasmReady) {
      try {
        // 校验在核心：空正文 / 越界在这里被指名拦下，不进列表。
        formatAnnotationsSync(noteCount, title, [...annotations, next]);
      } catch (e) {
        setError(e instanceof Error ? e.message : "批注校验失败");
        return;
      }
    } else if (text.trim() === "") {
      setError("批注正文为空");
      return;
    }
    setAnnotations([...annotations, next]);
    setText("");
    setError(null);
  };

  const remove = (index: number) => {
    setAnnotations(annotations.filter((_, i) => i !== index));
    setError(null);
  };

  const exportMarkdown = () => {
    try {
      const md = formatAnnotationsSync(noteCount, title, annotations).markdown;
      downloadTextFile(md, `${title || "未题"}-谱面批注.md`, "text/markdown;charset=utf-8");
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "导出失败");
    }
  };

  return (
    <section
      data-testid="annotation-panel"
      aria-label="谱面批注"
      className="no-print border-t border-stone-200/80 px-4 py-4 sm:px-8"
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-[14px] font-semibold tracking-[0.12em] text-stone-800">
          谱面批注
        </h3>
        <p className="text-[12px] tracking-wider text-stone-500">
          把取舍写在谱字旁：为什么停顿、参照谁、备选怎么打
        </p>
      </div>

      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-[12px] tracking-wider text-stone-600">
          谱字序号
          <input
            aria-label="批注谱字序号"
            inputMode="numeric"
            placeholder={
              editingIndex !== null ? `已选第 ${editingIndex + 1} 音` : "如 3"
            }
            value={editingIndex !== null ? String(editingIndex + 1) : manualIndex}
            disabled={editingIndex !== null}
            onChange={(e) => setManualIndex(e.target.value)}
            className="min-h-[44px] w-24 rounded-lg border border-stone-300 bg-transparent px-2 text-[14px] text-stone-800 disabled:opacity-60"
          />
        </label>
        <label className="flex flex-col gap-1 text-[12px] tracking-wider text-stone-600">
          类别
          <select
            aria-label="批注类别"
            value={kind}
            onChange={(e) => setKind(e.target.value as AnnotationKind)}
            className="min-h-[44px] rounded-lg border border-stone-300 bg-transparent px-2 text-[14px] text-stone-800"
          >
            {KIND_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-52 flex-1 flex-col gap-1 text-[12px] tracking-wider text-stone-600">
          批注正文
          <input
            aria-label="批注正文"
            placeholder="如：此处留白，气口放长"
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="min-h-[44px] rounded-lg border border-stone-300 bg-transparent px-2 text-[14px] text-stone-800"
          />
        </label>
        <label className="flex flex-col gap-1 text-[12px] tracking-wider text-stone-600">
          批注人（可省）
          <input
            aria-label="批注人"
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
            className="min-h-[44px] w-28 rounded-lg border border-stone-300 bg-transparent px-2 text-[14px] text-stone-800"
          />
        </label>
        <button
          type="button"
          onClick={add}
          className="min-h-[44px] rounded-lg border border-stone-400 px-4 text-[14px] tracking-wider text-stone-800"
        >
          添加批注
        </button>
        <button
          type="button"
          onClick={exportMarkdown}
          disabled={!wasmReady}
          className="min-h-[44px] rounded-lg border border-stone-300 px-4 text-[14px] tracking-wider text-stone-700 disabled:opacity-50"
        >
          导出批注
        </button>
      </div>

      {error && (
        <p role="alert" className="mt-2 text-[13px] tracking-wider text-red-800">
          {error}
        </p>
      )}
      {!wasmReady && (
        <p className="mt-2 text-[13px] tracking-wider text-stone-500">
          引擎装载中，批注可先录入，导出待引擎就绪。
        </p>
      )}
      {wasmReady && annotations.length > 0 && report === null && (
        <p className="mt-2 text-[13px] tracking-wider text-amber-900">
          有批注已越界（谱变短了），导出会被核心拦下；删掉越界条目即可。
        </p>
      )}

      {annotations.length === 0 ? (
        <p className="mt-3 text-[13px] tracking-wider text-stone-500">
          暂无批注。点选谱字后写下处理理由，下次打开还在。
        </p>
      ) : (
        <ul className="mt-3 space-y-1.5">
          {annotations
            .map((a, index) => ({ annotation: a, index }))
            .sort((x, y) => x.annotation.noteIndex - y.annotation.noteIndex)
            .map(({ annotation: a, index }) => (
            <li
              key={`${index}-${a.noteIndex}-${a.text}`}
              className="flex flex-wrap items-baseline gap-x-2 text-[13px] leading-relaxed tracking-wider text-stone-700"
            >
              <span className="font-semibold text-stone-800">
                第 {a.noteIndex + 1} 个谱字
              </span>
              <span>【{KIND_LABEL[a.kind]}】{a.text}</span>
              {a.author && <span className="text-stone-500">（{a.author}）</span>}
              <button
                type="button"
                aria-label={`删除第 ${a.noteIndex + 1} 个谱字的批注：${a.text}`}
                onClick={() => remove(index)}
                className="min-h-[44px] px-2 text-[12px] text-stone-500 underline"
              >
                删除
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
