"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ime, useWasmInit } from "@/lib/client";
import { useT } from "@/lib/i18n/use-t";
import type { MessageKey } from "@/lib/i18n/messages";

type ImeCommand = ime.ImeCommand;
type ImeSessionSnapshot = ime.ImeSessionSnapshot;
type SlotKey = ime.SlotKey;
type ValidationIssue = ime.ValidationIssue;

type Translate = (
  key: MessageKey,
  params?: Record<string, string | number>,
) => string;

export interface NoteInputProps {
  /** 会话快照；引擎未就绪、命令仍在排队时为 `null`。 */
  snapshot: ImeSessionSnapshot | null;
  /** 核心校验问题列表（来自 `useImeSession().issues`）。 */
  issues: ValidationIssue[];
  /** 唯一改状态出口：所有用户动作翻译成命令交给会话。 */
  onCommand: (command: ImeCommand) => void;
  /** 宿主已收到的提交次数；每次变化时清空输入框文本缓冲（不重挂载、不失焦）。 */
  commitCount?: number;
  /** 初始文本（如编辑模式预填）；只在挂载时读一次。 */
  initialText?: string;
  /** 输入框文本变化时同步给宿主（供候选栏按当前前缀查询核心）。 */
  onTextChange?: (text: string) => void;
  /** 宿主主动改写输入框文本（切换编辑音 / 选候选后清空）；`revision` 变化才应用。 */
  syncText?: { revision: number; text: string };
}

/** 只用来决定 `autoCommit` 开关：汉字留给回车表态，缩写打满自动成字。不是解析器。 */
const HAN = /[\u4e00-\u9fff]/;

/**
 * 把核心校验问题翻成提示文案。
 *
 * 缺件参数 `params.missing` 是核心算出的槽位键列表；这里只把键名换成核心配置里的
 * 槽位标签（与点选面板分区名一致），**不**自己判断还缺什么。
 */
function formatBlockIssue(
  issue: ValidationIssue,
  labels: { [key: string]: string },
  t: Translate,
): string {
  const missing = issue.params.missing;
  if (missing) {
    const sections = missing
      .split(",")
      .map((slot) => `「${labels[slot] ?? slot}」`)
      .join("、");
    return t("ime.input.needSections", { sections });
  }
  return t(issue.messageKey as MessageKey);
}

/**
 * 受控统一输入框（设计 2.2.2 E / T-M2-03）。
 *
 * 只渲染：输入框（含「入谱」按钮）、快照已填槽胶囊、提示行、回车 / Esc 语义。
 * - 不在本地解析文本（不调连打 / 汉字解析），不自判完整性（`Confirm` 能不能成字由核心定）；
 * - 打字发 `InputText`：非汉字 `autoCommit: true`（缩写打满核心自动成字），含汉字
 *   `autoCommit: false`（汉字写全留在 `Ready`，回车发 `Confirm` 才入谱）；
 * - 回车发 `Confirm`，Esc 发 `Cancel` 并清空本地文本缓冲；把框删空也发 `Cancel`
 *   （核心对空 `InputText` 会标 `emptyInput` 且保留旧槽，清空框不该留旧胶囊）；
 * - 文本缓冲是纯粹的界面输入态，胶囊与提示永远由快照和 `issues` 派生；
 *   提交成功后由父组件递增 `commitCount` 通知这里清空缓冲（保留焦点继续录下一个）。
 * - 刻意不设自动聚焦（见 L-047：常驻输入框载入即聚焦会把首屏滑走 ~700px）。
 */
export function NoteInput({
  snapshot,
  issues,
  onCommand,
  commitCount = 0,
  initialText = "",
  onTextChange,
  syncText,
}: NoteInputProps): ReactNode {
  const t = useT();
  const { state: wasmState } = useWasmInit();
  // 未就绪时 `ime.config()` 返回与核心真值逐项一致的回退表，无需等引擎。
  const config = useMemo(() => ime.config(), []);
  const [text, setText] = useState(() => initialText);
  const [seenCommitCount, setSeenCommitCount] = useState(commitCount);
  const [seenSyncRevision, setSeenSyncRevision] = useState(
    syncText?.revision ?? 0,
  );
  const onTextChangeRef = useRef(onTextChange);

  useEffect(() => {
    onTextChangeRef.current = onTextChange;
  }, [onTextChange]);

  useEffect(() => {
    onTextChangeRef.current?.(text);
  }, [text]);

  // React 派生态重置（渲染期比对，不用 effect）：提交完成清空输入框文本，不动 DOM 焦点。
  if (commitCount !== seenCommitCount) {
    setSeenCommitCount(commitCount);
    setText("");
  }
  if (syncText && syncText.revision !== seenSyncRevision) {
    setSeenSyncRevision(syncText.revision);
    setText(syncText.text);
  }

  const handleChange = (raw: string): void => {
    setText(raw);
    if (raw.trim() === "") {
      onCommand({ type: "Cancel" });
      return;
    }
    onCommand({
      type: "InputText",
      text: raw,
      autoCommit: !HAN.test(raw),
    });
  };

  const clearInput = (): void => {
    setText("");
    onCommand({ type: "Cancel" });
  };

  const slots: SlotKey[] = useMemo(() => {
    if (snapshot === null) return [];
    const tone = snapshot.toneType ?? "散";
    return ["toneType", ...(config.slotsByTone[tone] ?? [])];
  }, [snapshot, config]);

  const capsules =
    snapshot === null
      ? []
      : slots
          .map((slot) => ({ slot, value: snapshot.state[slot] }))
          .filter(
            (entry): entry is { slot: SlotKey; value: string } =>
              entry.value !== null,
          );

  const block = issues.find((issue) => issue.level === "Block");

  let hint: ReactNode;
  let isAlert = false;
  if (wasmState === "error") {
    isAlert = true;
    hint = t("ime.input.engineFailed");
  } else if (snapshot === null) {
    hint = t("ime.input.loading");
  } else if (snapshot.rejected !== null) {
    isAlert = true;
    hint = t(snapshot.rejected as MessageKey);
  } else if (block) {
    hint = formatBlockIssue(block, config.labels, t);
  } else {
    hint = t("ime.input.hintReady");
  }

  return (
    <div className="flex w-full flex-col items-center gap-3">
      <div className="flex w-full items-stretch gap-2">
        <input
          type="text"
          value={text}
          aria-label={t("ime.input.aria")}
          onChange={(e) => handleChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              clearInput();
              return;
            }
            if (e.key === "Enter") {
              e.preventDefault();
              onCommand({ type: "Confirm" });
            }
          }}
          placeholder={t("ime.input.placeholder")}
          className="min-w-0 flex-1 px-3 py-2 text-base tracking-[0.3em] text-center rounded border border-stone-300/50 bg-[#f8f3eb] text-stone-800 placeholder:text-stone-500/80 placeholder:tracking-normal outline-none focus:border-amber-600/40 focus:ring-1 focus:ring-amber-600/20 transition-all"
        />
        <button
          type="button"
          onClick={() => onCommand({ type: "Confirm" })}
          className="shrink-0 rounded border border-amber-800/70 bg-amber-700 px-3 text-xs tracking-[0.15em] text-amber-50 transition-all duration-150 hover:bg-amber-800 active:scale-95"
        >
          {t("ime.input.submit")}
        </button>
      </div>

      {capsules.length > 0 && (
        <div
          aria-label={t("ime.input.aria")}
          className="flex flex-wrap items-center justify-center gap-1.5"
        >
          {capsules.map(({ slot, value }) => (
            <span
              key={slot}
              data-slot={slot}
              className="px-2 py-0.5 text-[11px] rounded border border-amber-700/30 bg-amber-700/10 text-stone-700"
            >
              <span className="text-stone-400">{config.labels[slot]}</span>
              <span className="mx-1 text-stone-500">·</span>
              {value}
            </span>
          ))}
        </div>
      )}

      <div className="flex min-h-[26px] flex-wrap items-center justify-center gap-1.5">
        <span
          role={isAlert ? "alert" : undefined}
          className={`text-center text-[11px] leading-relaxed tracking-[0.05em] ${
            isAlert ? "text-amber-800" : "text-stone-500"
          }`}
        >
          {hint}
        </span>
        {text && (
          <button
            type="button"
            onClick={clearInput}
            className="text-[11px] text-stone-500 hover:text-stone-800 transition-colors"
          >
            {t("ime.input.escClear")}
          </button>
        )}
      </div>
    </div>
  );
}
