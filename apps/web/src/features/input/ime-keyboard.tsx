"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  RAPID_CHEATSHEET,
  createEmptyState,
  decodeJianziBatchSync,
  encodeJianziBatchSync,
  ime,
  jianziToText,
  useWasmInit,
} from "@/lib/client";
import {
  buildSingleJianziShareUrl,
  readSingleJianziCode,
} from "@/lib/share-link";
import {
  DEFAULT_DURATIONS,
  DEFAULT_JIANPU_NUMBERS,
  type Duration,
  type JianpuNumber,
  type JianpuOctave,
  type JianziState,
  type NoteColumn,
} from "@/lib/types";
import { JianzipuPreview } from "@/components/jianzipu-preview";
import { JianziExplainPanel } from "@/components/jianzi-explain-panel";
import { SavedJianziBar } from "@/components/saved-jianzi-bar";
import { CandidateBar } from "./candidate-bar";
import { NoteInput } from "./note-input";
import { SlotPanel } from "./slot-panel";
import { useImeSession } from "./use-ime-session";

interface NoteMeta {
  jianpuNumber: JianpuNumber | null;
  jianpuOctave: JianpuOctave;
  jianpuDot: boolean;
  duration: Duration;
}

const OCTAVE_OPTIONS: { value: JianpuOctave; label: string }[] = [
  { value: "··", label: "高二" },
  { value: "·", label: "高" },
  { value: "", label: "中" },
  { value: ",", label: "低" },
  { value: ",,", label: "低二" },
];

function metaFromNote(note?: NoteColumn): NoteMeta {
  return {
    jianpuNumber: note?.jianpuNumber ?? null,
    jianpuOctave: note?.jianpuOctave ?? "",
    jianpuDot: note?.jianpuDot ?? false,
    duration: note?.duration ?? "四分",
  };
}

function emptySan(): JianziState {
  return { ...createEmptyState(), toneType: "散" };
}

function hasParts(state: JianziState): boolean {
  return Boolean(
    state.leftFinger ||
      state.hui ||
      state.fen ||
      state.slide ||
      state.rightAction ||
      state.stringNumber ||
      state.structureMark,
  );
}

function wireToDomain(state: ime.WireJianziState): JianziState {
  const domain: JianziState = {
    toneType: state.toneType as JianziState["toneType"],
    rhythmMode: state.rhythmMode as JianziState["rhythmMode"],
    leftFinger: state.leftFinger,
    hui: state.hui,
    fen: state.fen,
    slide: state.slide as JianziState["slide"],
    rightAction: state.rightAction,
    stringNumber: state.stringNumber,
  };
  if (state.structureMark != null) {
    domain.structureMark =
      state.structureMark as NonNullable<JianziState["structureMark"]>;
  }
  return domain;
}

function domainToWire(state: JianziState): ime.WireJianziState {
  return {
    toneType: state.toneType,
    rhythmMode: state.rhythmMode,
    leftFinger: state.leftFinger,
    hui: state.hui,
    fen: state.fen,
    slide: state.slide,
    rightAction: state.rightAction,
    stringNumber: state.stringNumber,
    structureMark: state.structureMark ?? null,
  };
}

function ChoiceGroup({
  label,
  items,
  active,
  onSelect,
}: {
  label: string;
  items: readonly string[];
  active: string | null;
  onSelect: (value: string) => void;
}): ReactNode {
  return (
    <div>
      <p className="text-[11px] tracking-[0.15em] text-stone-500 mb-1.5">
        {label}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {items.map((item) => (
          <button
            type="button"
            key={item}
            aria-pressed={active === item}
            aria-label={`${label} · ${item}`}
            onClick={() => onSelect(item)}
            className={`px-3 py-1.5 text-sm rounded-lg border transition-all duration-150 active:scale-95 ${
              active === item
                ? "border-amber-800/70 bg-amber-700 text-amber-50 shadow-sm"
                : "border-stone-300/50 text-stone-700 hover:border-amber-600/30 hover:bg-amber-50 hover:text-stone-900"
            }`}
          >
            {item}
          </button>
        ))}
      </div>
    </div>
  );
}

export interface ImeKeyboardProps {
  onAppend?: (note: NoteColumn) => void;
  defaultNote?: NoteColumn;
  /** 琴面点选填入：revision 变化时把该减字状态装入录入区 */
  boardSeed?: { revision: number; state: JianziState } | null;
  /** 常用减字卡片拖到谱面松手（插入/替换）；不传则卡片不可拖 */
  onDropJianzi?: (
    state: JianziState,
    target: import("@/lib/drag-drop-jianzi").JianziDropTarget,
  ) => void;
}

/**
 * 输入法容器（设计 2.2.2 E / T-M2-06）。
 *
 * 装配 `useImeSession` 与点选 / 汉字 / 缩写 / 拼音四入口：所有入口改的是
 * 同一份核心会话，组件只在本地持有与谱字无关的排版字段（简谱/八度/附点/时值）。
 * 编辑替换用显式 `EditFrom`，不靠 remount；换音时清掉旧的最近入谱与输入文本。
 */
export function ImeKeyboard({
  onAppend,
  defaultNote,
  boardSeed,
  onDropJianzi,
}: ImeKeyboardProps): ReactNode {
  const config = useMemo(() => ime.config(), []);
  const [initial] = useState(() => {
    const note = defaultNote;
    return {
      note,
      text: note ? jianziToText(note.jianzi) : "",
      init: note
        ? ({
            editing: domainToWire(note.jianzi),
            noteId: note.id,
          } satisfies ime.ImeInit)
        : undefined,
    };
  });
  const initialNote = initial.note;
  const initialText = initial.text;
  const init = initial.init;

  const [meta, setMeta] = useState<NoteMeta>(() => metaFromNote(initialNote));
  const [lastCommitted, setLastCommitted] = useState<JianziState | null>(null);
  const [commitCount, setCommitCount] = useState(0);
  const [inputText, setInputText] = useState(initialText);
  const [syncText, setSyncText] = useState({ revision: 0, text: initialText });

  const editingId = defaultNote?.id ?? null;
  const [seenEditingId, setSeenEditingId] = useState<string | null>(editingId);
  if (seenEditingId !== editingId) {
    setSeenEditingId(editingId);
    setLastCommitted(null);
    const nextMeta = metaFromNote(defaultNote);
    setMeta(nextMeta);
    const keepText = defaultNote ? jianziToText(defaultNote.jianzi) : "";
    setInputText(keepText);
    setSyncText((prev) => ({ revision: prev.revision + 1, text: keepText }));
  }

  const defaultNoteRef = useRef(defaultNote);
  const onAppendRef = useRef(onAppend);
  const metaRef = useRef(meta);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const prevEditingIdRef = useRef<string | null>(defaultNote?.id ?? null);

  useEffect(() => {
    defaultNoteRef.current = defaultNote;
  }, [defaultNote]);

  useEffect(() => {
    onAppendRef.current = onAppend;
  }, [onAppend]);

  useEffect(() => {
    metaRef.current = meta;
  }, [meta]);

  const syncInput = useCallback((text: string): void => {
    setInputText(text);
    setSyncText((prev) => ({ revision: prev.revision + 1, text }));
  }, []);

  const handleCommit = useCallback((draft: ime.NoteDraft): void => {
    // 编辑态必须保留原 id；不取 draft.originNoteId，因为 EditFrom 不会清旧 origin，
    // 离开编辑后它可能还带着上一首音（甚至刚取消编辑的那一个）的 id。
    const note = defaultNoteRef.current;
    const metaNow = metaRef.current;
    const jianzi = wireToDomain(draft.jianzi);
    const next: NoteColumn = {
      ...(note ?? {}),
      id: note?.id ?? crypto.randomUUID(),
      jianpuNumber: metaNow.jianpuNumber,
      jianpuOctave: metaNow.jianpuOctave,
      jianpuDot: metaNow.jianpuDot,
      duration: metaNow.duration,
      jianzi,
    };
    onAppendRef.current?.(next);
    setLastCommitted(jianzi);
    // 提交后的输入框清空由 NoteInput 的 commitCount 路径负责（渲染期改文本，不动焦点）。
    setCommitCount((count) => count + 1);
  }, []);

  const { snapshot, dispatch, issues, candidates } = useImeSession({
    init,
    onCommit: handleCommit,
  });

  useEffect(() => {
    if (prevEditingIdRef.current === editingId) return;
    prevEditingIdRef.current = editingId;
    if (defaultNote) {
      dispatch({
        type: "EditFrom",
        state: domainToWire({ ...defaultNote.jianzi }),
      });
    } else {
      dispatch({ type: "EditFrom", state: domainToWire(emptySan()) });
      // EditFrom 不覆盖已有 origin；Reset 清掉编辑态残留的 noteId。
      dispatch({ type: "Reset" });
    }
    detailsRef.current!.open = Boolean(defaultNote);
  }, [defaultNote, editingId, dispatch]);

  const boardSeedRevision = boardSeed?.revision ?? 0;
  const seenBoardSeedRef = useRef(0);
  useEffect(() => {
    if (!boardSeed || boardSeed.revision === seenBoardSeedRef.current) return;
    seenBoardSeedRef.current = boardSeed.revision;
    dispatch({ type: "EditFrom", state: domainToWire({ ...boardSeed.state }) });
    syncInput(jianziToText(boardSeed.state));
    if (detailsRef.current) detailsRef.current.open = true;
  }, [boardSeed, boardSeedRevision, dispatch, syncInput]);

  // 单字深链（?code=，规格 docs/sdd/single-jianzi-deep-link）：
  // 打开链接把那一个字装进录入区（与琴面点选同一 EditFrom 通道），
  // 不自动入谱、不动已有曲谱。整谱参数（?s= / ?score=）并存时
  // readSingleJianziCode 返回 null，整谱优先。只载入一次，
  // 重渲染不覆盖用户打开后改的内容；引擎未就绪则等就绪再解码。
  const { state: wasmState } = useWasmInit();
  const [linkNotice, setLinkNotice] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);
  const deepLinkLoadedRef = useRef(false);
  useEffect(() => {
    if (deepLinkLoadedRef.current || wasmState !== "ready") return;
    deepLinkLoadedRef.current = true;
    const code = readSingleJianziCode(window.location.search);
    if (!code) return;
    // 与工作台分享载入同形：状态搬运放进异步回调，不在 effect 里同步 setState
    void (async () => {
    try {
      const result = decodeJianziBatchSync(code);
      const entry = result.entries.length === 1 ? result.entries[0] : null;
      if (!entry?.state || entry.isRest) {
        setLinkNotice({
          tone: "error",
          text: `链接里的减字码「${code}」读不通，没有载入；可以照常打谱。`,
        });
        return;
      }
      // 解码器给全称（勾/名/食），键盘槽位存偏旁字形（勹/夕/亻）：
      // 不归一的话字装进来了、槽位按钮却不高亮，用户以为没载入。
      // 复合指法（抹挑等）槽位本就是全称，不在表里、原样透传。
      const LEFT_GLYPH: Record<string, string> = { 名: "夕", 食: "亻" };
      const RIGHT_GLYPH: Record<string, string> = {
        勾: "勹",
        抹: "木",
        挑: "乚",
        托: "乇",
        打: "丁",
        劈: "尸",
        摘: "倽",
      };
      const state: JianziState = {
        ...entry.state,
        rhythmMode: null,
        leftFinger: entry.state.leftFinger
          ? (LEFT_GLYPH[entry.state.leftFinger] ?? entry.state.leftFinger)
          : null,
        rightAction: entry.state.rightAction
          ? (RIGHT_GLYPH[entry.state.rightAction] ?? entry.state.rightAction)
          : null,
      };
      dispatch({ type: "EditFrom", state: domainToWire(state) });
      syncInput(jianziToText(state));
      if (detailsRef.current) detailsRef.current.open = true;
      setLinkNotice({
        tone: "ok",
        text: `已载入链接里的减字：${jianziToText(state)}，确认后入谱。`,
      });
    } catch {
      setLinkNotice({
        tone: "error",
        text: `链接里的减字码「${code}」读不通，没有载入；可以照常打谱。`,
      });
    }
    })();
  }, [wasmState, dispatch, syncInput]);

  const viewState = useMemo<JianziState>(() => {
    if (snapshot) return wireToDomain(snapshot.state);
    return defaultNote ? { ...defaultNote.jianzi } : emptySan();
  }, [snapshot, defaultNote]);

  const activeTone = snapshot?.toneType ?? viewState.toneType ?? "散";
  const activeRhythm = viewState.rhythmMode;
  const prefix = inputText.trim();
  const candidateList =
    snapshot?.rejected === "ime.issue.candidatesOpen" && prefix !== ""
      ? candidates(prefix)
      : [];
  const showMainPreview = prefix !== "" && hasParts(viewState);

  const syncField = (patch: Partial<NoteMeta>): void => {
    setMeta((prev) => ({ ...prev, ...patch }));
  };

  const pickCandidate = (candidate: ime.Candidate): void => {
    dispatch({ type: "SetSlot", slot: candidate.slot, value: candidate.value });
    syncInput("");
  };

  const closeCandidates = (): void => {
    // 不能用 Cancel：它会把已填的槽一起清掉；同音色 SetTone 只清 rejected、保留合法槽。
    dispatch({ type: "SetTone", toneType: activeTone });
    syncInput("");
  };

  const handleReset = (): void => {
    if (defaultNote) {
      const jianzi = { ...defaultNote.jianzi };
      dispatch({ type: "EditFrom", state: domainToWire(jianzi) });
      const nextMeta = metaFromNote(defaultNote);
      metaRef.current = nextMeta;
      setMeta(nextMeta);
      syncInput(jianziToText(jianzi));
      return;
    }
    dispatch({ type: "EditFrom", state: domainToWire(emptySan()) });
    dispatch({ type: "Reset" });
    const nextMeta = metaFromNote(undefined);
    metaRef.current = nextMeta;
    setMeta(nextMeta);
    syncInput("");
  };

  const confirmDisabled = snapshot !== null && snapshot.phase !== "Ready";
  const confirmLabel = defaultNote ? "更新" : "确认";

  // 复制单字链接：当前字编成减字码拼 ?code=（规格 single-jianzi-deep-link）。
  // 编码在核心，编不出（不完整/引擎未就绪）明确提示、不写剪贴板；
  // 剪贴板被拒退回手动复制，与整谱分享同一兜底。
  const copySingleJianziLink = async (): Promise<void> => {
    let url: string;
    let code: string;
    try {
      const [encoded] = encodeJianziBatchSync([viewState]);
      if (!encoded) throw new Error("encode returned null");
      code = encoded;
      url = buildSingleJianziShareUrl(code);
    } catch {
      setLinkNotice({
        tone: "error",
        text: "这个字还编不出码，先把部件选齐再复制链接。",
      });
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setLinkNotice({
        tone: "ok",
        text: `单字链接已复制（${code}），发给琴友打开即是这个字。`,
      });
    } catch {
      window.prompt("复制单字链接", url);
      setLinkNotice({
        tone: "ok",
        text: `单字链接（${code}）已备好，手动复制后发给琴友。`,
      });
    }
  };

  return (
    <div className="flex flex-col items-center gap-4 w-full">
      <div className="flex flex-col gap-4">
        <ChoiceGroup
          label="音色"
          items={config.toneTypes}
          active={activeTone}
          onSelect={(value) => dispatch({ type: "SetTone", toneType: value })}
        />

        <div className="flex w-full flex-col items-center gap-3">
          {showMainPreview && (
            <>
              <JianzipuPreview state={viewState} />
              <JianziExplainPanel state={viewState} />
            </>
          )}

          <NoteInput
            snapshot={snapshot}
            issues={issues}
            onCommand={dispatch}
            commitCount={commitCount}
            initialText={initialText}
            onTextChange={setInputText}
            syncText={syncText}
          />

          {snapshot?.phase === "Ready" && (
            <button
              type="button"
              onClick={() => void copySingleJianziLink()}
              title="把这一个减字做成链接，发给琴友打开即是这个字"
              className="rounded-full border border-amber-700/30 px-3 py-1 text-[12px] tracking-wider text-amber-900 transition-all duration-200 hover:bg-amber-700/10 active:scale-[0.98]"
            >
              复制单字链接
            </button>
          )}

          {linkNotice && (
            <p
              role={linkNotice.tone === "error" ? "alert" : "status"}
              className={
                linkNotice.tone === "error"
                  ? "rounded-full border border-red-700/30 bg-red-700/10 px-3 py-1 text-[12px] tracking-wider text-red-900"
                  : "rounded-full border border-amber-700/30 bg-amber-700/10 px-3 py-1 text-[12px] tracking-wider text-amber-900"
              }
            >
              {linkNotice.text}
            </p>
          )}

          {lastCommitted && commitCount > 0 && (
            <p
              role="status"
              className="rounded-full border border-amber-700/30 bg-amber-700/10 px-3 py-1 text-[12px] tracking-wider text-amber-900"
            >
              ✓ 已入谱：{jianziToText(lastCommitted)}（本次第 {commitCount} 个）
            </p>
          )}

          <CandidateBar
            candidates={candidateList}
            onPick={pickCandidate}
            onClose={closeCandidates}
          />

          <details className="w-full">
            <summary className="cursor-pointer select-none text-left text-[11px] leading-relaxed tracking-[0.15em] text-stone-500 underline-offset-4 transition-colors hover:text-stone-700 hover:underline">
              写法速查（徽位打数字，音色可写 s/f/a）
            </summary>
            <ul className="mt-2 rounded bg-stone-700/[0.03] px-3 py-2 space-y-1.5">
              {RAPID_CHEATSHEET.map((row) => (
                <li
                  key={row.title}
                  className="flex gap-2 text-[11px] leading-relaxed"
                >
                  <span className="shrink-0 w-8 text-stone-400">
                    {row.title}
                  </span>
                  <span className="text-stone-600">{row.text}</span>
                </li>
              ))}
            </ul>
          </details>
        </div>
      </div>

      <details
        ref={detailsRef}
        open={Boolean(initialNote)}
        className="w-full rounded-2xl border border-stone-700/15 bg-stone-700/[0.03]"
      >
        <summary className="cursor-pointer select-none px-3 py-2.5 text-[11px] tracking-[0.15em] text-stone-500">
          按部件点选 · 或改这一音的音色 / 徽分 / 时值
        </summary>

        <div className="flex flex-col gap-3.5 px-3 pb-3">
          <div className="flex w-full flex-col items-center gap-2 pt-1">
            <JianzipuPreview state={viewState} />
            <JianziExplainPanel state={viewState} />
          </div>

          {/* 读谱顺序优先：左手→徽位→走手→右手→弦序；简谱/时值/节奏是次要项，放后面 */}
          <div className="w-full space-y-3.5 animate-stamp">
            <SlotPanel
              snapshot={snapshot}
              issues={issues}
              toneType={activeTone}
              onCommand={dispatch}
            />
          </div>

          <div className="w-full space-y-3.5 animate-stamp">
            <ChoiceGroup
              label="简谱"
              items={DEFAULT_JIANPU_NUMBERS}
              active={meta.jianpuNumber}
              onSelect={(value) =>
                syncField({ jianpuNumber: value as JianpuNumber })
              }
            />
            <div className="flex items-end gap-4">
              <div>
                <p className="text-[11px] tracking-[0.15em] text-stone-500 mb-1.5">
                  八度
                </p>
                <div className="flex gap-1.5">
                  {OCTAVE_OPTIONS.map((option) => (
                    <button
                      type="button"
                      key={option.value || "mid"}
                      aria-pressed={meta.jianpuOctave === option.value}
                      onClick={() =>
                        syncField({
                          jianpuOctave:
                            meta.jianpuOctave === option.value
                              ? ""
                              : option.value,
                        })
                      }
                      className={`px-2.5 py-1.5 text-xs rounded-lg border transition-all duration-150 active:scale-95 ${
                        meta.jianpuOctave === option.value
                          ? "border-amber-800/70 bg-amber-700 text-amber-50 shadow-sm"
                          : "border-stone-300/50 text-stone-700 hover:border-amber-600/30 hover:bg-amber-50 hover:text-stone-900"
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <p className="text-[11px] tracking-[0.15em] text-stone-500 mb-1.5">
                  附点
                </p>
                <button
                  type="button"
                  aria-pressed={meta.jianpuDot}
                  onClick={() => syncField({ jianpuDot: !meta.jianpuDot })}
                  className={`px-3 py-1.5 text-xs rounded-lg border transition-all duration-150 active:scale-95 ${
                    meta.jianpuDot
                      ? "border-amber-800/70 bg-amber-700 text-amber-50 shadow-sm"
                      : "border-stone-300/50 text-stone-700 hover:border-amber-600/30 hover:bg-amber-50 hover:text-stone-900"
                  }`}
                >
                  {meta.jianpuDot ? "· 开启" : "— 关闭"}
                </button>
              </div>
            </div>
            <ChoiceGroup
              label="时值"
              items={DEFAULT_DURATIONS}
              active={meta.duration}
              onSelect={(value) => syncField({ duration: value as Duration })}
            />
          </div>

          <div className="w-full space-y-3.5 animate-stamp">
            <ChoiceGroup
              label="节奏"
              items={config.rhythmModes}
              active={activeRhythm}
              onSelect={(value) =>
                dispatch({ type: "SetRhythm", rhythmMode: value })
              }
            />
          </div>

          <div className="ty-safe-bottom sticky bottom-0 z-10 flex gap-3 w-full bg-[#f5efe6]/95 pt-2 backdrop-blur">
            <button
              type="button"
              onClick={handleReset}
              className="flex-1 px-4 py-2.5 text-sm rounded-lg border border-amber-700/30 text-stone-600 hover:bg-amber-700/10 hover:text-stone-800 transition-all duration-200 active:scale-[0.98]"
            >
              重置
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: "Confirm" })}
              disabled={confirmDisabled}
              title={
                confirmDisabled
                  ? "还缺部件：把音色、左手指法、右手指法、弦序选齐才能确认"
                  : "把这个减字放进乐谱"
              }
              className="ty-cta-primary flex-1 px-4 py-2.5 text-sm rounded-full disabled:opacity-30 disabled:cursor-not-allowed active:scale-[0.98] transition-all duration-200"
            >
              {confirmLabel}
            </button>
          </div>

          <SavedJianziBar
            current={
              snapshot?.phase === "Ready"
                ? viewState
                : (lastCommitted ?? viewState)
            }
            onDrop={onDropJianzi}
            onPick={(picked) => {
              dispatch({ type: "EditFrom", state: domainToWire(picked) });
              syncInput(jianziToText(picked));
            }}
          />
        </div>
      </details>
    </div>
  );
}
