"use client";

/**
 * 打谱日志面板 —— 一次打谱的取舍记录（改了什么 / 为什么 / 结果 / 下次规范）。
 *
 * 落地 `docs/sheng-yun-philosophy.md` 登记项。批注挂谱字、日志记整轮：
 * 两者互补。形状校验与 Markdown 排版在 `@/lib/dapu-log` 纯逻辑，
 * 本面板只管录入、localStorage 保存与导出。日志跨曲目沉淀在本机，
 * 随谱上服务端 / 与学生共享是后续规格，不在本面板偷偷决定。
 */

import { useEffect, useState } from "react";
import {
  dapuLogToMarkdown,
  parseDapuLog,
  validateDapuLogEntry,
  type DapuLogEntry,
} from "@/lib/dapu-log";
import { downloadTextFile } from "@/lib/score-export";

const STORAGE_KEY = "taiyin-dapu-log";

function loadEntries(): DapuLogEntry[] {
  try {
    return parseDapuLog(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return [];
  }
}

const FIELDS: {
  key: "changed" | "why" | "result" | "next";
  label: string;
  placeholder: string;
}[] = [
  { key: "changed", label: "改了什么", placeholder: "如：第三句气口放长，吟改浅" },
  { key: "why", label: "为什么", placeholder: "如：参照管平湖处理，听感太赶" },
  { key: "result", label: "结果（可后补）", placeholder: "如：弹下来顺了，老师认可" },
  { key: "next", label: "下次规范（可后补）", placeholder: "如：气口先标再打" },
];

export function DapuLogPanel({ title }: { title: string }) {
  const [entries, setEntries] = useState<DapuLogEntry[]>(loadEntries);
  const [draft, setDraft] = useState({
    changed: "",
    why: "",
    result: "",
    next: "",
  });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
    } catch {
      // 存不下不拖垮录入：日志仍在内存与导出里。
    }
  }, [entries]);

  const add = () => {
    const problem = validateDapuLogEntry({ title, ...draft });
    if (problem) {
      setError(problem);
      return;
    }
    const entry: DapuLogEntry = {
      id: crypto.randomUUID(),
      date: new Date().toISOString().slice(0, 10),
      title,
      changed: draft.changed.trim(),
      why: draft.why.trim(),
      result: draft.result.trim(),
      next: draft.next.trim(),
    };
    setEntries([entry, ...entries]);
    setDraft({ changed: "", why: "", result: "", next: "" });
    setError(null);
  };

  const remove = (id: string) => {
    setEntries(entries.filter((e) => e.id !== id));
    setError(null);
  };

  const exportMarkdown = () => {
    downloadTextFile(
      dapuLogToMarkdown(entries),
      "打谱日志.md",
      "text/markdown;charset=utf-8",
    );
  };

  return (
    <section
      data-testid="dapu-log-panel"
      aria-label="打谱日志"
      className="no-print border-t border-stone-200/80 px-4 py-4 sm:px-8"
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-[14px] font-semibold tracking-[0.12em] text-stone-800">
          打谱日志
        </h3>
        <p className="text-[12px] tracking-wider text-stone-500">
          记这一轮取舍：改了什么、为什么、结果如何、下次按什么规范
        </p>
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {FIELDS.map((f) => (
          <label
            key={f.key}
            className="flex flex-col gap-1 text-[12px] tracking-wider text-stone-600"
          >
            {f.label}
            <input
              aria-label={`打谱日志·${f.label}`}
              placeholder={f.placeholder}
              value={draft[f.key]}
              onChange={(e) =>
                setDraft({ ...draft, [f.key]: e.target.value })
              }
              className="min-h-[44px] rounded-lg border border-stone-300 bg-transparent px-2 text-[14px] text-stone-800"
            />
          </label>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={add}
          className="min-h-[44px] rounded-lg border border-stone-400 px-4 text-[14px] tracking-wider text-stone-800"
        >
          记一条日志
        </button>
        <button
          type="button"
          onClick={exportMarkdown}
          className="min-h-[44px] rounded-lg border border-stone-300 px-4 text-[14px] tracking-wider text-stone-700"
        >
          导出日志
        </button>
      </div>

      {error && (
        <p role="alert" className="mt-2 text-[13px] tracking-wider text-red-800">
          {error}
        </p>
      )}

      {entries.length === 0 ? (
        <p className="mt-3 text-[13px] tracking-wider text-stone-500">
          暂无记录。打完一轮记一条，下次打开先看上次为什么这样改。
        </p>
      ) : (
        <ul className="mt-3 space-y-3">
          {entries.map((e) => (
            <li
              key={e.id}
              className="text-[13px] leading-relaxed tracking-wider text-stone-700"
            >
              <p className="font-semibold text-stone-800">
                {e.date} · {e.title}
                <button
                  type="button"
                  aria-label={`删除 ${e.date} ${e.title} 的打谱日志`}
                  onClick={() => remove(e.id)}
                  className="ml-2 min-h-[44px] px-2 text-[12px] font-normal text-stone-500 underline"
                >
                  删除
                </button>
              </p>
              <p>改了什么：{e.changed}</p>
              <p>为什么：{e.why}</p>
              {e.result && <p>结果：{e.result}</p>}
              {e.next && <p>下次规范：{e.next}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
