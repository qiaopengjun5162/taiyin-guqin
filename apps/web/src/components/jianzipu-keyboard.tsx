"use client";

import { useState, useRef, useMemo } from "react";
import { SavedJianziBar } from "./saved-jianzi-bar";
import {
  type JianziState,
  type NoteColumn,
  type JianpuNumber,
  type Duration,
  type JianpuOctave,
  DEFAULT_KEYBOARD,
  DEFAULT_JIANPU_NUMBERS,
  DEFAULT_DURATIONS,
  type NoteType,
  type RhythmMode,
} from "@/lib/types";
import {
  createEmptyState,
  isComplete,
  jianziToText,
  parseJianziText,
  rightActionName,
} from "@/lib/jianzi";
import {
  parseRapidInput,
  normalizeRapidInput,
  RAPID_CHEATSHEET,
  RAPID_SLOT_LABEL,
  useWasmInit,
} from "@/lib/client";
import { JianzipuPreview } from "./jianzipu-preview";
import { JianziExplainPanel } from "./jianzi-explain-panel";

type Section =
  | "toneType"
  | "rhythmMode"
  | "leftFinger"
  | "hui"
  | "fen"
  | "slide"
  | "structureMark"
  | "rightAction"
  | "stringNumber";

/**
 * 装饰记号拆三组摆：绰/注 是滑音走手音，急 是弹法（音高不动），
 * 吟猱族 18 个是得音后的余韵记号——字体把它们挂在字尾，不是内折槽。
 * 数据层都是同一个 slide 字段，一个谱字只带一个，互斥。
 */
const SLIDE_ONLY = DEFAULT_KEYBOARD.slides.filter(
  (s) => s === "绰" || s === "注",
);
const URGENT_ONLY = DEFAULT_KEYBOARD.slides.filter((s) => s === "急");
const YIN_NAO_MARKS = DEFAULT_KEYBOARD.slides.filter(
  (s) => s !== "绰" && s !== "注" && s !== "急",
);

/**
 * 减字键盘主组件。
 *
 * 流程：先选音色（散/泛/按）和节奏（板/散/宕），再按顺序拼装。
 *
 * 右手指法采用传统减字偏旁：
 * 乇=托 尸=擘 木=抹 乚=挑 勹=勾 剔 丁=打 倽=摘
 */
export function JianzipuKeyboard({
  onAppend,
  defaultNote,
}: {
  onAppend?: (note: NoteColumn) => void;
  defaultNote?: NoteColumn;
}) {
  /*
   * 编辑模式：父组件通过 key 变化触发 remount，useState 的 init function 在此刻执行，
   * 用 defaultNote 回填所有字段。追加模式下 defaultNote 为 undefined，使用默认初值。
   * 所有字段各自的 useState 独立初始化，便于后续部分重置（如确认后只清左右手、保留音色）。
   */
  const [state, setState] = useState<JianziState>(() => {
    if (defaultNote) return { ...defaultNote.jianzi };
    return { ...createEmptyState(), toneType: "散" };
  });
  const [jianpuNumber, setJianpuNumber] = useState<JianpuNumber | null>(
    () => defaultNote?.jianpuNumber ?? null,
  );
  const [jianpuOctave, setJianpuOctave] = useState<JianpuOctave>(
    () => defaultNote?.jianpuOctave ?? "",
  );
  const [jianpuDot, setJianpuDot] = useState(
    () => defaultNote?.jianpuDot ?? false,
  );
  const [duration, setDuration] = useState<Duration>(
    () => defaultNote?.duration ?? "四分",
  );
  /*
   * 2026-12-03：原先是三个输入模式（点选 / 拼音 / 连打）并排，默认还是最慢的点选
   * ——一个按音要六次点击 + 一次确认。业界（丝桐里「弦序 + 徽位组合键」、
   * 忘机「输入法 + 空格锚点」）都只有一条主路径；三条路摆成三个产品，
   * 等于要用户在「我还不会」的阶段先做一次架构选择。
   *
   * 现在只留一个输入框：弦序 + 徽位的缩写（`d7g4`）与汉字写法（`大九勾四`）
   * 进同一个框，由输入内容自己分派，不让人先选模式。
   */
  /**
   * 编辑模式把原字写成文本预填进输入框：
   * 看得见自己改的是什么，比只高亮几个按钮清楚。
   */
  const initialText = defaultNote ? jianziToText(defaultNote.jianzi) : "";

  /**
   * 最近一次入谱的字。
   *
   * 「我的减字」要拿一个完整的字才能「存为常用 / 存图」；而最容易存下来的情形
   * 恰好是缩写打满——那一刻组件会立刻把 state 清成空壳准备下一个音。
   * 所以得单独记一份，否则「刚打完那个字」永远点不动存图。
   */
  const [lastCommitted, setLastCommitted] = useState<JianziState | null>(null);

  function handleSelect(section: Section, value: string) {
    setState((prev) => {
      const next = {
        ...prev,
        [section]: value === "" ? null : value,
      };
      // 古琴乐理：散音（空弦）不存在左手指法和徽分
      if (section === "toneType" && value === "散") {
        next.leftFinger = null;
        next.hui = null;
        next.fen = null;
        next.slide = null;
      }
      // 走手音只在按音上成立：改判成散/泛时必须清掉，
      // 否则谱面会留一个弹不出来的标记
      if (section === "toneType" && value !== "按") {
        next.slide = null;
      }
      return next;
    });
  }

  function handleReset() {
    setState(
      defaultNote
        ? { ...defaultNote.jianzi }
        : { ...createEmptyState(), toneType: "散" },
    );
    setJianpuNumber(defaultNote?.jianpuNumber ?? null);
    setJianpuOctave(defaultNote?.jianpuOctave ?? "");
    setJianpuDot(defaultNote?.jianpuDot ?? false);
    setDuration(defaultNote?.duration ?? "四分");
  }

  function handleConfirm() {
    if (!isComplete(state)) return;
    const note: NoteColumn = {
      // 编辑模式保留原始 ID 避免 key 变化导致 React 卸载/重挂
      id: defaultNote?.id ?? crypto.randomUUID(),
      jianpuNumber,
      jianpuOctave,
      jianpuDot,
      duration,
      jianzi: state,
    };
    onAppend?.(note);
    setLastCommitted(state);
    // 提交后只保留音色和节奏模式语境，清空左右手和徽分
    setState((prev) => ({
      ...createEmptyState(),
      toneType: prev.toneType,
      rhythmMode: prev.rhythmMode,
    }));
  }

  return (
    <div className="flex flex-col items-center gap-4 w-full">
      {/*
       * 一条主路径：音色 + 输入框。
       *
       * 音色留在输入框旁边而不是收进部件面板，因为它是唯一会改变「怎么打字」
       * 的属性（散音两位、按音四位），不是排版选项。
       */}
      <NoteInput
        toneType={state.toneType ?? "散"}
        onToneType={(t) => handleSelect("toneType", t)}
        initialText={initialText}
        onCommit={(jianzi) => {
          onAppend?.({
            id: defaultNote?.id ?? crypto.randomUUID(),
            jianpuNumber: defaultNote?.jianpuNumber ?? null,
            jianpuOctave: defaultNote?.jianpuOctave ?? "",
            jianpuDot: defaultNote?.jianpuDot ?? false,
            duration: defaultNote?.duration ?? "四分",
            jianzi,
          });
          setLastCommitted(jianzi);
          // 流水录入：提交后只保留音色与节奏语境，其余清空
          setState((prev) => ({
            ...createEmptyState(),
            toneType: prev.toneType,
            rhythmMode: prev.rhythmMode,
          }));
        }}
      />

      {/*
       * 部件面板：默认收起。
       *
       * 不会打缩写、或要改一个已有的音时才展开。它不再是一个「输入模式」，
       * 而是同一个输入框的备用键盘——两者改的是同一份 state。
       */}
      <details
        open={Boolean(defaultNote)}
        className="w-full rounded border border-stone-700/15 bg-stone-700/[0.03]"
      >
        <summary className="cursor-pointer select-none px-3 py-2.5 text-[11px] tracking-[0.15em] text-stone-500">
          按部件点选 · 或改这一音的音色 / 徽分 / 时值
        </summary>

        <div className="flex flex-col gap-3.5 px-3 pb-3">
          {/* 点选时也要看得见正在拼的字 */}
          <div className="flex w-full flex-col items-center gap-2 pt-1">
            <JianzipuPreview state={state} />
            <JianziExplainPanel state={state} />
          </div>

          <div className="w-full space-y-3.5 animate-stamp">
            <SectionGroup
              label="简谱"
              items={DEFAULT_JIANPU_NUMBERS}
              active={jianpuNumber}
              onSelect={(v) => setJianpuNumber(v as JianpuNumber)}
            />
            <div className="flex items-end gap-4">
              <div>
                <p className="text-[11px] tracking-[0.15em] text-stone-500 mb-1.5">
                  八度
                </p>
                <div className="flex gap-1.5">
                  {(["··", "·", "", ",", ",,"] as JianpuOctave[]).map((oct) => (
                    <button
                      key={oct || "mid"}
                      onClick={() =>
                        setJianpuOctave(jianpuOctave === oct ? "" : oct)
                      }
                      className={`px-2.5 py-1.5 text-xs rounded border transition-all duration-150 active:scale-95 ${
                        jianpuOctave === oct
                          ? "border-amber-800/70 bg-amber-700 text-amber-50 shadow-sm"
                          : "border-stone-300/50 text-stone-700 hover:border-amber-600/30 hover:bg-amber-50 hover:text-stone-900"
                      }`}
                    >
                      {oct === "··"
                        ? "高二"
                        : oct === "·"
                          ? "高"
                          : oct === ","
                            ? "低"
                            : oct === ",,"
                              ? "低二"
                              : "中"}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <p className="text-[11px] tracking-[0.15em] text-stone-500 mb-1.5">
                  附点
                </p>
                <button
                  onClick={() => setJianpuDot(!jianpuDot)}
                  className={`px-3 py-1.5 text-xs rounded border transition-all duration-150 active:scale-95 ${
                    jianpuDot
                      ? "border-amber-800/70 bg-amber-700 text-amber-50 shadow-sm"
                      : "border-stone-300/50 text-stone-700 hover:border-amber-600/30 hover:bg-amber-50 hover:text-stone-900"
                  }`}
                >
                  {jianpuDot ? "· 开启" : "— 关闭"}
                </button>
              </div>
            </div>
            <SectionGroup
              label="时值"
              items={DEFAULT_DURATIONS}
              active={duration}
              onSelect={(v) => setDuration(v as Duration)}
            />
          </div>

          <div className="w-full space-y-3.5 animate-stamp">
            <SectionGroup
              label="节奏"
              items={DEFAULT_KEYBOARD.rhythmModes}
              active={state.rhythmMode}
              onSelect={(v) => handleSelect("rhythmMode", v as RhythmMode)}
            />
            {state.toneType && state.toneType !== "散" && (
              <SectionGroup
                label="左手"
                items={DEFAULT_KEYBOARD.leftFingers}
                active={state.leftFinger}
                onSelect={(v) => handleSelect("leftFinger", v)}
              />
            )}
            {state.toneType && state.toneType !== "散" && (
              <SectionGroup
                label="徽位"
                items={DEFAULT_KEYBOARD.huiPositions}
                active={state.hui}
                onSelect={(v) => handleSelect("hui", v)}
              />
            )}
            {state.toneType && state.toneType !== "散" && (
              <SectionGroup
                label="分"
                items={DEFAULT_KEYBOARD.fenOptions}
                active={state.fen}
                onSelect={(v) => handleSelect("fen", v)}
              />
            )}
            {/* 装饰记号：绰/注 是按音的走手音（滑音），急 是急弹记号，
                  吟猱族是余韵记号（字体挂字尾，不是内折槽）。
                  三者写的是同一个 slide 字段、互斥二十一选一；读法不同，界面分三组摆。
                  散音没有左手可滑，泛音是虚按徽位一滑就脱离节点，都不给这三栏。 */}
            {state.toneType === "按" && (
              <>
                <SectionGroup
                  label="走手音"
                  items={SLIDE_ONLY}
                  active={state.slide}
                  onSelect={(v) => handleSelect("slide", v)}
                />
                <SectionGroup
                  label="弹法"
                  items={URGENT_ONLY}
                  active={state.slide}
                  onSelect={(v) => handleSelect("slide", v)}
                />
                <SectionGroup
                  label="吟猱"
                  items={YIN_NAO_MARKS}
                  active={state.slide}
                  onSelect={(v) => handleSelect("slide", v)}
                />
              </>
            )}
            {/* 谱面结构记号（少息/大息/再作/从头再作/入拍）：独立于减字四宫格，
                  与音色无关，散/泛/按 都该能标。放在指法区末尾、右手之前。 */}
            <SectionGroup
              label="结构记号"
              items={DEFAULT_KEYBOARD.structureMarks}
              active={state.structureMark ?? null}
              onSelect={(v) => handleSelect("structureMark", v)}
            />
            <SectionGroup
              label="右手"
              items={DEFAULT_KEYBOARD.rightActions}
              active={state.rightAction}
              onSelect={(v) => handleSelect("rightAction", v)}
              showReading
            />
            <SectionGroup
              label="弦序"
              items={DEFAULT_KEYBOARD.stringNumbers}
              active={state.stringNumber}
              onSelect={(v) => handleSelect("stringNumber", v)}
            />
          </div>

          {/*
           * 缺失字段提示**放在操作按钮之前**。
           *
           * 2026-11-29 实测：它原先在「重置 / 确认」之后，于是点「开始打谱」
           * 滚到键盘时，这条提示落在 890px —— 视口 900px 的最后一格，
           * 等于看不见。而它正是告诉新手「下一步点哪一块」的唯一线索，
           * 排在按钮后面等于没有。
           *
           * 现在紧贴按键组末尾：用户扫完「音色 / 节奏 / 右手 / 弦序」，
           * 视线往下第一眼就是「还需要点哪个」，然后才是操作按钮。
           */}
          {!isComplete(state) && <MissingFields state={state} />}

          {/* ── 操作按钮（点选模式） ── */}
          <div className="flex gap-3 w-full">
            <button
              onClick={handleReset}
              className="flex-1 px-4 py-2.5 text-sm rounded border border-amber-700/30 text-stone-600 hover:bg-amber-700/10 hover:text-stone-800 transition-all duration-200 active:scale-[0.98]"
            >
              重置
            </button>
            <button
              onClick={handleConfirm}
              disabled={!isComplete(state)}
              title={
                isComplete(state)
                  ? "把这个减字放进乐谱"
                  : "还缺部件：把音色、左手指法、右手指法、弦序选齐才能确认"
              }
              className="flex-1 px-4 py-2.5 text-sm rounded bg-stone-800 text-amber-50 disabled:opacity-30 disabled:cursor-not-allowed hover:bg-stone-700 active:scale-[0.98] transition-all duration-200"
            >
              {defaultNote ? "更新" : "确认"}
            </button>
          </div>

          {/* 「我的减字」从主路径挪进面板。
              它必须拿到「正在拼的那个字」才有对象可存，所以不能挪去别的页面；
              挪到收起的面板里，首屏看不见它，要存时一展开就在手边。
              当前字拼完整优先用它；否则用最近一次入谱的那个（缩写打满即清空，
              不清就丢掉了刚打完的字）。 */}
          <SavedJianziBar
            current={isComplete(state) ? state : (lastCommitted ?? state)}
            onPick={(picked) => setState({ ...picked })}
          />
        </div>
      </details>
    </div>
  );
}

// ──────────────────────────────────────────────
// 墨色按键组
// ──────────────────────────────────────────────

function SectionGroup({
  label,
  items,
  active,
  onSelect,
  showReading,
}: {
  label: string;
  items: string[];
  active: string | null;
  onSelect: (value: string) => void;
  /**
   * 按钮上是否附带读音。
   *
   * 右手一组存的是偏旁字形（勹/乚/木/丁/倽），不熟减字谱的人根本找不到「勾」在哪——
   * 2026-11-18 实拍确认过这个问题。开启后按钮显示「字形 + 读音」两行，
   * 字形仍是真正的取值（不影响连字），读音只是给人看的。
   */
  showReading?: boolean;
}) {
  const isFen = label === "分";

  return (
    <div>
      <p className="text-[11px] tracking-[0.15em] text-stone-500 mb-1.5">
        {label}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {isFen && (
          <button
            onClick={() => onSelect("")}
            className={`px-2.5 py-1 text-xs rounded border transition-all duration-150 ${
              active === null || active === ""
                ? "border-stone-800 bg-stone-800 text-amber-50"
                : "border-stone-300/60 text-stone-400 hover:border-stone-400 hover:text-stone-600"
            }`}
          >
            无
          </button>
        )}
        {items.map((item) => {
          const reading = showReading ? rightActionName(item) : item;
          const dual = showReading && reading !== item;
          return (
            <button
              key={item}
              onClick={() => onSelect(active === item ? "" : item)}
              /*
               * 无障碍名带上分区：「音色 · 散」与「节奏 · 散」是两个不同的东西
               * （前者是空弦音色，后者是散板节奏），但屏幕上都是「散」。
               * 视觉上靠分组标题能分清，屏幕阅读器与自动化则只能读到「散」——
               * 2026-11-18 实测：脚本按名字点「散」点到了节奏区那个，把已选的音色取消掉了。
               */
              aria-label={`${label} · ${reading}`}
              title={
                dual
                  ? `${item} · ${reading}（${label}）`
                  : `${item}（${label}）`
              }
              className={`px-3 py-1.5 text-sm rounded border transition-all duration-150 active:scale-95 ${
                active === item
                  ? "border-amber-800/70 bg-amber-700 text-amber-50 shadow-sm"
                  : "border-stone-300/50 text-stone-700 hover:border-amber-600/30 hover:bg-amber-50 hover:text-stone-900"
              }`}
            >
              {dual ? (
                /* 上字形、下读音：字形才是真取值，读音帮新手上手 */
                <span className="flex flex-col items-center leading-tight">
                  <span>{item}</span>
                  <span
                    className={`text-[9px] ${active === item ? "text-amber-200/80" : "text-stone-400"}`}
                  >
                    {reading}
                  </span>
                </span>
              ) : (
                item
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ──────────────────────────────────────────────
// 录入框（一个框认两种写法，不让人先选模式）
// ──────────────────────────────────────────────

/** 出现汉字就走汉字解析，否则走弦序 + 徽位文法。 */
const HAN = /[\u4e00-\u9fff]/;

function NoteInput({
  toneType,
  onToneType,
  initialText = "",
  onCommit,
}: {
  toneType: NoteType;
  onToneType: (tone: NoteType) => void;
  /** 编辑模式把原字写成文本预填进输入框；追加模式为空。 */
  initialText?: string;
  onCommit: (jianzi: JianziState) => void;
}) {
  // 编辑模式把原字预填进来；父组件的 key 绑定 editingIndex，换一个音就重挂载
  const [buffer, setBuffer] = useState(initialText);
  const [committed, setCommitted] = useState(0);
  // 读不懂就说缺什么。空着表示「还没出错」，别用一句话常驻占位。
  const [reject, setReject] = useState<string | null>(null);
  /*
   * 刻意**不** autoFocus（2026-12-03）。
   *
   * 改成单框后输入框是常驻的，autoFocus 会在载入瞬间把页面滑到它那儿：
   * 实测 1440×900 下页面一打开就滚了 ~700px，H1 与开场白直接不见；
   * 手机更糟——会弹出系统软键盘，把半屏遮住。
   * 要打字的人点一下框（或 Tab）即可，这比「打开就已是滚动状态」便宜。
   */
  const inputRef = useRef<HTMLInputElement>(null);
  // 连打文法在 Rust（WASM）里。这里订阅加载状态：未就绪时输入不该被静默吞掉，
  // 而要明确告诉用户「引擎在装载」，并在挂载时主动拉一次（不依赖外层 bootstrap 的时序）。
  const { state: wasmState } = useWasmInit();
  const wasmReady = wasmState === "ready";

  // 引擎未就绪时，输入框可用但解析不出东西——必须说明原因，否则用户以为键盘坏了。
  const enginePending = !wasmReady && wasmState !== "error";
  const engineFailed = wasmState === "error";

  /*
   * 一个框认两种写法，按内容分派——不让人在「我还不会」的阶段先选模式：
   * - 汉字（「大九勾四」）：走 parseJianziText，回车入谱；
   * - 字母数字（`d9g4`）：走弦序 + 徽位文法，打满即入谱。
   *
   * 汉字优先：汉字不是文法里的任何分量，混着写只会两头都不对。
   */
  const isHan = HAN.test(buffer);
  const rapid = useMemo(
    () => (isHan ? null : parseRapidInput(buffer, toneType)),
    [buffer, toneType, isHan],
  );
  const han = useMemo(
    () => (isHan ? parseJianziText(buffer) : null),
    [buffer, isHan],
  );
  // 串里写了音色前缀（s/f/a）时，按钮的高亮跟着串走，
  // 否则会出现「明明打着 a（按音），上面还亮着散」的错位。
  const prefixTone = rapid?.tokens.find((t) => t.slot === "toneType")?.value as
    | NoteType
    | undefined;
  const activeTone = prefixTone ?? toneType;
  // 有东西可画才画：一个部件都没认出来时画个空框，反而让人以为打错了
  const preview = isHan
    ? han?.toneType
      ? han
      : null
    : rapid && rapid.tokens.length > 0
      ? rapid.state
      : null;

  function commit(state: JianziState) {
    onCommit(state);
    setBuffer("");
    setReject(null);
    setCommitted((n) => n + 1);
  }

  function handleChange(raw: string) {
    setReject(null);
    // 汉字不过 normalizeRapidInput：它会把间隔与大小写语境吃掉
    if (HAN.test(raw)) {
      setBuffer(raw);
      return;
    }
    const next = normalizeRapidInput(raw);
    const result = parseRapidInput(next, toneType);
    // 打满一个完整谱字就立刻成字，并清空输入继续下一个
    if (result.complete) {
      commit(result.state);
      return;
    }
    setBuffer(next);
  }

  /** 回车 = 明确表态：把当前这串按最优解读入谱，读不懂就说缺什么。 */
  function submit() {
    if (!buffer.trim()) return;
    if (isHan) {
      /*
       * 汉字这一侧给不出「还差哪一项」：`parseJianziText` 只在写全时返回状态
       * （半残对象会让识别面板把错误率算成 0，这是有意为之）。
       * 所以这里只报「没写全」并给出正确形状，不假装能指出缺什么。
       */
      const parsedHan = parseJianziText(buffer);
      if (!parsedHan) {
        setReject(
          "这个谱字还没写全：按「音色 · 左手指法 · 徽位 · 弦序」写，例：大九勾四。也可以展开下面的部件面板点选。",
        );
        return;
      }
      commit(parsedHan);
      return;
    }
    const forced = parseRapidInput(buffer, toneType, { force: true });
    if (forced.complete) {
      commit(forced.state);
      return;
    }
    setReject(
      `还差：${forced.nextSlot ? RAPID_SLOT_LABEL[forced.nextSlot] : "部件"}。打满会自动成字，也可以展开下面的部件面板点选。`,
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <SectionGroup
        label="音色"
        items={DEFAULT_KEYBOARD.toneTypes}
        active={activeTone}
        onSelect={(v) => onToneType(v as NoteType)}
      />

      <div className="flex w-full flex-col items-center gap-3">
        {/* 平时不占一个空框：只有识别出槽位才显示实时预览 */}
        {preview && (
          <>
            <JianzipuPreview state={preview} />
            <JianziExplainPanel state={preview} />
          </>
        )}

        {/*
         * 一个框 + 一个「入谱」。
         *
         * 缩写打满会自动成字，所以那颗按钮不是必经之路，而是给「歧义串」和
         * 「汉字写法」一个明确表态的出口——两条路都不需要先选模式。
         * 两个例子写在 placeholder 里：占位符颜色必须够深，否则「一句话 + 两个例子」
         * 实际只给了一句话。
         */}
        <div className="flex w-full items-stretch gap-2">
          <input
            ref={inputRef}
            value={buffer}
            aria-label="减字输入"
            onChange={(e) => handleChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setBuffer("");
                setReject(null);
                e.preventDefault();
                return;
              }
              if (e.key === "Enter") {
                submit();
                e.preventDefault();
              }
            }}
            placeholder="例：g4 · d9g4 · 大九勾四"
            className="min-w-0 flex-1 px-3 py-2 text-base tracking-[0.3em] text-center rounded border border-stone-300/50 bg-[#f8f3eb] text-stone-800 placeholder:text-stone-500/80 placeholder:tracking-normal outline-none focus:border-amber-600/40 focus:ring-1 focus:ring-amber-600/20 transition-all"
          />
          <button
            onClick={submit}
            disabled={!buffer.trim()}
            className="shrink-0 rounded border border-amber-800/70 bg-amber-700 px-3 text-xs tracking-[0.15em] text-amber-50 transition-all duration-150 hover:bg-amber-800 active:scale-95 disabled:cursor-not-allowed disabled:border-stone-300/50 disabled:bg-transparent disabled:text-stone-400"
          >
            入谱
          </button>
        </div>

        {/* 已识别槽位 / 报错 / 上手引导 —— 这一行同一时刻只说一件事 */}
        <div className="flex flex-wrap items-center justify-center gap-1.5 min-h-[26px]">
          {reject ? (
            <span
              role="alert"
              className="text-center text-[11px] leading-relaxed tracking-[0.05em] text-amber-800"
            >
              {reject}
            </span>
          ) : isHan ? (
            <span className="text-center text-[11px] leading-relaxed tracking-[0.05em] text-stone-500">
              {han?.toneType
                ? "回车入谱。缺的部件可以展开下面点选。"
                : "汉字写法：音色 + 指法 + 徽位 + 弦序，如「大九勾四」"}
            </span>
          ) : engineFailed ? (
            <span className="text-center text-[11px] leading-relaxed tracking-[0.05em] text-amber-800">
              引擎加载失败，请刷新页面；也可以展开下面的部件面板点选。
            </span>
          ) : enginePending ? (
            <span className="text-center text-[11px] leading-relaxed tracking-[0.05em] text-stone-500">
              正在装载引擎…
            </span>
          ) : !rapid || rapid.tokens.length === 0 ? (
            /*
             * 空闲态只说「打什么」，不讲规则（2026-12-03）。
             *
             * 原先这句是「按书写顺序打，打满自动成字（音色可写 s/f/a）。分位要带 f，
             * 如 f6；裸数字是徽位。」——一句提示里出现「书写顺序」「自动成字」
             * 「s/f/a」「分位」「裸数字」五个仅内部人才词的术语。它不是给新手的提示，
             * 是已经会用的人的备忘。
             *
             * 现在这一行只给一个例子，与 placeholder 里的三个例子互相印证；
             * 规则全部折到下面的「写法速查」——那里才是讲规则的地方。
             */
            <span className="text-center text-[11px] leading-relaxed tracking-[0.05em] text-stone-500">
              汉字或缩写都行：大九勾四，也可以打 djg4
            </span>
          ) : (
            rapid.tokens.map((t, i) => (
              <span
                key={`${t.slot}-${i}`}
                className="px-2 py-0.5 text-[11px] rounded border border-amber-700/30 bg-amber-700/10 text-stone-700"
              >
                <span className="text-stone-400">
                  {RAPID_SLOT_LABEL[t.slot]}
                </span>
                <span className="mx-1 text-stone-300">·</span>
                {t.value}
              </span>
            ))
          )}
          {!reject && !isHan && buffer && rapid?.nextSlot && (
            <span className="px-2 py-0.5 text-[11px] rounded border border-dashed border-stone-300 text-stone-400">
              下一个：{RAPID_SLOT_LABEL[rapid.nextSlot]}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 text-[11px] tracking-[0.15em] text-stone-400">
          <span>已录入 {committed} 字</span>
          {buffer && (
            <button
              onClick={() => {
                setBuffer("");
                setReject(null);
              }}
              className="text-stone-500 hover:text-stone-800 transition-colors"
            >
              Esc 清空
            </button>
          )}
        </div>
      </div>

      {/*
       * 写法速查做成「一行字」，不做一个灰框（2026-12-03）。
       *
       * 它下面还有一个同款的灰框（按部件点选）。两个一模一样的圆角灰条
       * 堆在一起，用户无法判断哪个是「说明书」、哪个是「另一套键盘」。
       * 现在：这里是参考，所以长成一链接；下面那个能真的改值，所以保留按键形。
       */}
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
              <span className="shrink-0 w-8 text-stone-400">{row.title}</span>
              <span className="text-stone-600">{row.text}</span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

// ──────────────────────────────────────────────
// 缺失字段提示
// ──────────────────────────────────────────────

function MissingFields({ state }: { state: JianziState }) {
  const missing: string[] = [];
  if (!state.toneType) {
    missing.push("音色");
  } else if (state.toneType === "散") {
    if (!state.rightAction) missing.push("右手指法");
    if (!state.stringNumber) missing.push("弦序");
  } else {
    if (!state.leftFinger) missing.push("左手指法");
    if (!state.hui) missing.push("徽位");
    if (!state.rightAction) missing.push("右手指法");
    if (!state.stringNumber) missing.push("弦序");
  }

  /*
   * 从「还缺：右手指法、弦序」改成「还需要：点下面的「右手」和「弦序」」。
   *
   * 差别在**下一步做什么**：原句只是复述了缺哪个字段，而新手不知道
   * 「右手指法」对应下面哪一排按钮——那一排写的是「毛托 / 尸劈 / 木抹」，
   * 跟「右手指法」四个字没有任何字面联系（2026-11-18 实拍确认）。
   *
   * 改后把字段名映射到**分区标题**（页面上真实存在的那几个字），
   * 用户扫一眼就知道该点哪一块。全部齐了就不显示。
   */
  if (missing.length === 0) return null;
  return (
    <p className="mt-1 text-center text-[13px] tracking-wider text-amber-800/80 select-none">
      还需要：点下面的
      {missing.map((m, i) => (
        <span key={m}>
          {i > 0 ? "、" : ""}
          <b className="font-medium text-amber-800">「{m}」</b>
        </span>
      ))}
    </p>
  );
}
