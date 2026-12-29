"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type SetStateAction,
} from "react";
import Link from "next/link";
import { ScoreView } from "@/components/score-view";
import { ImeKeyboard } from "@/features/input/ime-keyboard";
import { QinBoard } from "@/components/qin-board";
import { GuidedTour } from "@/components/guided-tour";
import type { JianziState } from "@/lib/types";
import { PhrasePractice } from "@/components/phrase-practice";
import { FollowPlayPanel } from "@/components/follow-play-panel";
import { SkipLink, SiteFooter, BackToTop } from "@/components/page-chrome";
import { SiteNav } from "@/components/site-nav";
import { JianziAnatomy } from "@/components/jianzi-anatomy";
import { SaveLoadToolbar } from "@/components/save-load-toolbar";
import { LoadDialog, type LoadDialogTab } from "@/components/load-dialog";
import { ExportFooter } from "@/components/export-footer";
import {
  ScorePrintHead,
  ScorePrintPostscript,
} from "@/components/score-print-frame";
import { sectionHeadingsByNote } from "@/lib/score-export";
import { takeQueuedNotes, takeQueuedPhrase } from "@/lib/workbench-bridge";
import {
  relationFits,
  LIANMEI_OPTIONS,
  confirmLianmeiCandidate,
  api,
  useWasmInit,
} from "@/lib/client";
/*
 * 网络判定与本地写入从**独立模块**导入，不经 `@/lib/client`。
 *
 * 原因：组件测试用 `vi.mock("@/lib/api")` 替换绑定层，而门面会 re-export 它，
 * 于是从门面拿这两个函数会穿透到 mock 替身、拿到 undefined。
 * 它们是与 HTTP 实现无关的纯逻辑，独立成模块后既不被 mock 影响，也能单测。
 */
import { isBackendUnreachable } from "@/lib/net-error";
import {
  hasScoreMeta,
  localCreateScore,
  localDeleteScore,
  localUpdateScore,
} from "@/lib/local-score-store";
import {
  DENSITY_OPTIONS,
  LAYOUT_OPTIONS,
  WIDTH_MAX_REM,
  WIDTH_OPTIONS,
  getLayoutPref,
  getLayoutPrefServerSnapshot,
  setLayoutPref,
  subscribeLayoutPref,
  type ScoreDensity,
  type ScoreLayout,
  type ScoreWidth,
} from "@/lib/score-layout";
import { scoreFingerprint, confirmDiscard } from "@/lib/unsaved-guard";
import { clearDraft, formatDraftAge } from "@/lib/draft-store";
import { EXAMPLE_SCORES, findExampleScore } from "@/lib/example-scores";
import {
  buildScoreCodeShareUrl,
  buildScoreShareUrl,
  readSharedScoreCode,
  readSharedScoreId,
} from "@/lib/share-link";
import { getStoredAuthor } from "@/lib/settings";
import { setDiagnosticContext } from "@/lib/diagnostics";
import { forgetMyScore, isMyScore, rememberMyScore } from "@/lib/owner-token";
import { getCurrentUserId } from "@/lib/auth";
import { useScorePlayer } from "@/lib/use-score-player";
import { usePhrasePractice } from "@/lib/use-phrase-practice";
import { useScoreExport } from "@/lib/use-score-export";
import { useScoreDraft } from "@/lib/use-score-draft";
import { PRACTICE_REPEATS } from "@/lib/score-phrases";
import { useMetronome } from "@/lib/use-metronome";
import { addEntry } from "@/lib/practice-log";
import {
  CONCERT_PITCH_DEFAULT,
  CONCERT_PITCH_MAX,
  CONCERT_PITCH_MIN,
  getConcertPitch,
  getServerConcertPitch,
  setConcertPitch,
  subscribeConcertPitch,
} from "@/lib/concert-pitch";
import {
  TUNINGS,
  getTuningById,
  type TuningId,
} from "@/lib/tuning";
import {
  UNTITLED_TITLE,
  useScoreDocument,
} from "./use-score-document";
import {
  SECTION_TITLE_MAX,
  useScoreEditing,
} from "./use-score-editing";
import { MelodyHuifenPanel } from "./melody-huifen-panel";
import { LianmeiCandidatePanel } from "./lianmei-candidate-panel";
import { AlignedRowsPanel } from "./aligned-rows-panel";
import { FollowScorePanel } from "./follow-score-panel";
import { AnnotationPanel } from "./annotation-panel";
import { DapuLogPanel } from "./dapu-log-panel";

/**
 * 把任意 catch 到的错误翻成一句给用户看的话。
 *
 * ## 为什么需要包一层（2026-11-18 实测踩到）
 *
 * 原先每处都写 `err instanceof api.ApiError ? err.message : "保存失败"`。
 * 这在测试里会炸：测试用 `vi.mock` 替换了整个 `@/lib/api` 模块，
 * 而替身里没有 `ApiError` 这个类——`instanceof undefined` 直接抛
 * `TypeError: Right-hand side of 'instanceof' is not an object`，
 * 于是本该走到「已保存」的用例全部变成「保存失败」。
 *
 * ## 为什么优先用 fallback 而不是 err.message
 *
 * `ApiError` 的 message 是**后端写给人看的话**（「超出配额」「口令不对」），可以直出。
 * 但普通 `Error` 的 message 是给开发者看的（`ECONNREFUSED`、`Cannot read x of undefined`），
 * 扔给用户只会增加困惑 → 这种情况一律用调用方给的 fallback（如「删除失败」）。
 */
function errorText(err: unknown, fallback: string): string {
  const ApiErrorClass = api.ApiError;
  if (typeof ApiErrorClass === "function" && err instanceof ApiErrorClass) {
    return err instanceof Error && err.message ? err.message : fallback;
  }
  return fallback;
}

/** 该错误是否带指定 HTTP 状态（如 403 = 不是这首谱的主人）。 */
function hasStatus(err: unknown, status: number): boolean {
  const ApiErrorClass = api.ApiError;
  if (typeof ApiErrorClass !== "function" || !(err instanceof ApiErrorClass))
    return false;
  return (err as { status?: number }).status === status;
}

/** useSyncExternalStore 的空订阅：存储模式在页面生命周期内不会变，无需通知。 */
const subscribeNoop = () => () => {};

/**
 * 题跋的长度上限，与服务端 `routes.rs::MAX_ALIAS_LENGTH / MAX_PROSE_LENGTH` 对齐。
 *
 * 这里卡一道只是别让人写完两千多字才被服务端退回（422）；真正的判定在服务端。
 */
const META_ALIAS_MAX = 60;
const META_PROSE_MAX = 2000;

/**
 * 数据流：
 *
 *   ScoreView（展示）          ImeKeyboard（编辑）
 *       │  onEdit(index)            ↑ defaultNote (回填)
 *       │  onRemove(id)             │ onAppend (追加 / 替换)
 *       └────→  page.tsx ──────────┘
 *               ↑
 *           editingIndex: 编辑中的音符序号
 *
 * 编辑模式：点击 ScoreView 中的音符列 → editingIndex 赋值为该列索引 →
 * key 变化强制键盘 remount → defaultNote 填充键盘 state → 修改后确认 →
 * editingIndex !== null 时替换 score[editingIndex] 而非 append。
 *
 * 追加模式：editingIndex === null，纯 append。
 *
 * 删除时若恰好删除编辑中的音符，即时退出编辑模式。
 */

/**
 * 首屏样品：一打开就看得见一张**渲染好的**减字谱。
 *
 * 2026-12-03 用户的评价：「他们实际的功能可能没有我们多，但给用户的感觉
 * 就是很专业、很友好。」udywang 首屏是一件作品，guqindashi 首屏是一张能听的谱；
 * 我们首屏是一张空纸加一段说明——产品最独特的东西（那排方块字）
 * 在首屏上根本不存在。讲十句不如摆一张。
 *
 * 必须是 `EXAMPLE_SCORES` 里那一首，不能另抄一份：样品是真实数据，
 * 哪天谱面渲染改了、字体换了，样品跟着变；抄一份就成了假广告。
 */
const DEMO_SCORE = findExampleScore("canghaixiaoxiao");


/**
 * Hero 里的那床琴（纯装饰，aria-hidden）。
 *
 * 不是插画，是按实物比例画的：琴式轮廓（琴首宽、腰部收、琴尾窄）、
 * 七根弦、十三枚金徽。徽位不是等距排的——徽是弦长的分数点
 * （七徽在弦长正中，其余按 1/8、1/6、1/5… 对称分布），
 * 等距排一眼就是假的，懂琴的人第一眼就看得出。
 * 漆面是栗壳色渐变 + 蛇腹断纹细线，琴首一排玉轸。
 * 参考故宫唐琴九霄环佩 / 大圣遗音的浑厚古朴，不描摹任何一件具体文物。
 */
const HUI_FRACTIONS = [
  1 / 8, 1 / 6, 1 / 5, 1 / 4, 1 / 3, 2 / 5, 1 / 2, 3 / 5, 2 / 3, 3 / 4, 4 / 5,
  5 / 6, 7 / 8,
] as const;

/** 蛇腹断纹：确定性伪随机短折线，裁在琴身轮廓内。种子固定，每次渲染同一张脸。 */
const CRACKLE = Array.from({ length: 110 }, (_, i) => {
  const seed = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  const rand = (n: number) => {
    const v = Math.sin(seed + n * 74.7) * 24634.6345;
    return v - Math.floor(v);
  };
  const x = 60 + rand(1) * 1080;
  const y = 92 + rand(2) * 116;
  const len = 9 + rand(3) * 22;
  const ang = rand(4) * Math.PI;
  const mx = x + Math.cos(ang) * len * 0.55;
  const my = y + Math.sin(ang) * len * 0.55 + (rand(5) - 0.5) * 7;
  const ex = x + Math.cos(ang) * len;
  const ey = y + Math.sin(ang) * len + (rand(6) - 0.5) * 9;
  return `M${x.toFixed(1)},${y.toFixed(1)} L${mx.toFixed(1)},${my.toFixed(1)} L${ex.toFixed(1)},${ey.toFixed(1)}`;
});

function HeroQin() {
  const body =
    "M64,116 C190,90 370,82 570,86 C770,90 905,68 1032,76 C1122,82 1162,110 1162,150 " +
    "C1162,190 1122,218 1032,224 C905,232 770,210 570,214 C370,218 190,210 64,184 " +
    "C42,178 32,166 32,150 C32,134 42,122 64,116 Z";
  return (
    <svg
      className="ty-hero-qin"
      viewBox="0 0 1200 300"
      aria-hidden
      focusable="false"
    >
      <defs>
        <linearGradient id="ty-lacquer" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#6b4426" />
          <stop offset="38%" stopColor="#4a2c1a" />
          <stop offset="72%" stopColor="#2c1a10" />
          <stop offset="100%" stopColor="#3d2515" />
        </linearGradient>
        <linearGradient id="ty-string" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#c9a96e" stopOpacity="0.25" />
          <stop offset="18%" stopColor="#e8cf9f" stopOpacity="0.95" />
          <stop offset="82%" stopColor="#e8cf9f" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#c9a96e" stopOpacity="0.3" />
        </linearGradient>
        <radialGradient id="ty-hui" cx="0.38" cy="0.34" r="0.85">
          <stop offset="0%" stopColor="#f7ead0" />
          <stop offset="55%" stopColor="#d9b877" />
          <stop offset="100%" stopColor="#8a6428" />
        </radialGradient>
        <clipPath id="ty-qin-body">
          <path d={body} />
        </clipPath>
      </defs>
      {/* 琴身：栗壳漆 + 金线轮廓 */}
      <path d={body} fill="url(#ty-lacquer)" stroke="rgba(224,188,122,0.9)" strokeWidth="1.8" />
      <g clipPath="url(#ty-qin-body)">
        {/* 蛇腹断纹 */}
        <path
          d={CRACKLE.join(" ")}
          fill="none"
          stroke="rgba(240,220,180,0.3)"
          strokeWidth="0.8"
        />
        {/* 漆面高光：一道斜落的暖光 */}
        <ellipse cx="600" cy="96" rx="560" ry="46" fill="rgba(245,239,230,0.13)" />
        {/* 内轮廓线：雕版式的第二道边 */}
        <path
          d="M76,124 C200,100 375,92 570,96 C765,100 900,79 1026,87 C1106,92 1144,116 1144,150 C1144,184 1106,208 1026,213 C900,221 765,200 570,204 C375,208 200,200 76,176 C56,171 48,162 48,150 C48,138 56,129 76,124 Z"
          fill="none"
          stroke="rgba(224,188,122,0.45)"
          strokeWidth="1"
        />
      </g>
      {/* 七弦：琴尾收窄、琴首张开，弦粗自一弦向七弦渐细 */}
      {Array.from({ length: 7 }, (_, i) => {
        const yHead = 108 + i * 14;
        const yTail = 122 + i * 9.4;
        return (
          <line
            key={i}
            x1="72"
            y1={yTail}
            x2="1128"
            y2={yHead}
            stroke="url(#ty-string)"
            strokeWidth={2 - i * 0.18}
          />
        );
      })}
      {/* 十三金徽：沿一弦外侧，按弦长分数落点 */}
      {HUI_FRACTIONS.map((f, i) => (
        <circle
          key={i}
          cx={1128 - f * (1128 - 96)}
          cy={94}
          r={i === 6 ? 6 : 4.6}
          fill="url(#ty-hui)"
          stroke="rgba(28,19,10,0.55)"
          strokeWidth="0.7"
        />
      ))}
      {/* 岳山：琴首一道横木，弦从这里起算 */}
      <rect x="1096" y="100" width="7" height="100" rx="3.5" fill="rgba(232,207,159,0.75)" />
      {/* 玉轸：琴首外侧七枚米白小轸 */}
      {Array.from({ length: 7 }, (_, i) => (
        <circle
          key={i}
          cx="1146"
          cy={112 + i * 12.6}
          r="3.6"
          fill="#efe6d2"
          stroke="rgba(201,169,110,0.7)"
          strokeWidth="0.7"
        />
      ))}
    </svg>
  );
}

export function ScoreWorkbench() {
  /*
   * 订阅 WASM 就绪状态，用来**门控导出**。
   *
   * 导出里的 MIDI 由核心算字节（`midi.rs`），引擎没就绪时 `scoreToMidi`
   * 会抛错、被 catch 成一句「MIDI 导出失败」——用户看不出是「再等等就好」。
   * 线上冷启动 + 代理实测要 4 秒才拿到 wasm，这个窗口足够长到让人以为功能坏了。
   * 所以按钮在此期间禁用并写明原因，与键盘区 `enginePending` 的处理一致。
   *
   * 顺带记一条**实测澄清**（2026-11-30）：谱面上的减字名在引擎未就绪时会先
   * 显示内部字形（`散乚七`），就绪后**会自动**换成 `散挑七`——用 CDP 把 wasm
   * 延迟 4 秒后实测，`new WebAssembly.Instance` 在 4019ms、谱面文本在 4025ms
   * 更新。也就是说这里**不是**在修「降级结果被固化」的 bug，那个 bug 不存在
   * （最初在线上看到 `散乚七`，只是 wasm 还没下载完）。
   */
  const { state: wasmState } = useWasmInit();
  const enginePending = wasmState !== "ready" && wasmState !== "error";

  const {
    score,
    title: scoreTitle,
    /** 题跋（别名 / 解题 / 后记）。它是**谱的内容**，与标题一样进撤销栈与草稿。 */
    meta: scoreMeta,
    setScore,
    setTitle: setScoreTitle,
    commitScore,
    commitTitle: commitScoreTitle,
    setMeta: setScoreMeta,
    commitMeta: commitScoreMeta,
    undo,
    redo,
    canUndo,
    canRedo,
    tuning,
    tuningLabel,
    setTuning,
  } = useScoreDocument();

  // 持久化状态
  const [currentScoreId, setCurrentScoreId] = useState<string | null>(null);
  /**
   * 当前这首谱是不是**只在本机**（`local-…`）。
   *
   * 必须单独判，不能看 `storageMode`：配了后端但连不上时 `storageMode` 仍是
   * `"server"`，而谱实际上被降级存进了本机。拿 `storageMode` 当「已发布」的
   * 依据，界面就会写着「已发布（公开）」而社区里根本没有这首，还给出
   * `?score=local-…` 这种打开必然 404 的分享链接（2026-12-04 复查）。
   *
   * 本机 id 一律带 `local-` 前缀（见 `local-score-store::newId`），所以判前缀可靠。
   */
  const currentIsLocal = currentScoreId?.startsWith("local-") ?? false;

  /**
   * 把「用户当时在改哪首谱」写进反馈的诊断上下文。
   *
   * 只存在内存里，随反馈提交才出去；不写 localStorage、不改任何请求。
   * 没有这一条，「导出键没反应」到了后端只剩一个路由，根本不知道是哪首谱、
   * 什么定弦——而这些恰恰是能复现与不能复现的分界。
   */
  useEffect(() => {
    setDiagnosticContext({
      scoreId: currentScoreId ?? undefined,
      scoreTitle: scoreTitle || undefined,
    });
  }, [currentScoreId, scoreTitle]);

  const [loadTabs, setLoadTabsState] = useState<LoadDialogTab[]>([]);
  /**
   * 当前账号收藏的曲谱 id。
   *
   * 只在打开发布列表时刷新：收藏跟账号走（未登录恒为空），
   * 与其搞一套跨组件订阅，不如在「看得见它」的那一刻取一次真值。
   */
  const [favoriteIds, setFavoriteIds] = useState<string[]>([]);
  /**
   * `loadTabs` 的镜像。
   *
   * 为什么需要：`openLoadDialog` 把 `onLoadMore` 写进 tab 对象时，回调闭包捕获的是
   * **那一次渲染**的 `loadTabs`——而此时它还是空的。于是点「加载更多」会读到空数组、
   * 直接 return，表现是「按钮点了没反应」，而且只在分页时才暴露。
   * 用 ref 读当前值，回调就不会被首次渲染的旧状态钉住。
   *
   * ref 的更新必须与状态**同刻**发生：早先用 `useEffect` 同步，副作用是延迟跑的，
   * 「提交后、副作用前」的窗口里点按钮照样读到旧数组而静默早退——
   * CI 慢机上「加载更多失败」提示从不出现就是这个窗口（2026-11-10 定位）。
   * 所以包一层 setter，在更新状态的同一刻写 ref；四个处理器的防重
   * （`tab.loadingMore`）也读它，ref 旧了连双击防重都不可靠。
   */
  const loadTabsRef = useRef<LoadDialogTab[]>([]);
  const setLoadTabs = (action: SetStateAction<LoadDialogTab[]>) => {
    setLoadTabsState((prev) => {
      const next = typeof action === "function" ? action(prev) : action;
      loadTabsRef.current = next;
      return next;
    });
  };
  // 纯前端模式（静态托管无后端）时，曲谱改存浏览器本地，需在 UI 上说明。
  // 用 useSyncExternalStore 读取「仅浏览器可得」的值：服务端快照固定为 server，
  // 挂载后取真实值，既不触发水合不一致，也避免在 effect 里同步 setState。
  const storageMode = useSyncExternalStore<"server" | "browser">(
    subscribeNoop,
    api.scoreStorageMode,
    () => "server",
  );
  const [showLoadDialog, setShowLoadDialog] = useState(false);
  // 本机→社区一键迁移的进度与结果提示
  const [migrating, setMigrating] = useState(false);
  const [migrateMsg, setMigrateMsg] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // 成功/中性提示（如「分享链接已复制」），与红色错误框分开，避免误读成失败
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [beatsPerBar, setBeatsPerBar] = useState(4);
  // 谱面排版偏好（布局/疏密/行宽）存 localStorage：属于读谱习惯，不是谱子内容，
  // 所以跟着人不跟着曲。用 useSyncExternalStore 读，避免 effect 里同步 setState。
  const layoutPref = useSyncExternalStore(
    subscribeLayoutPref,
    getLayoutPref,
    getLayoutPrefServerSnapshot,
  );
  const [bpm, setBpm] = useState(120);
  // 基准音：古琴常整床偏低（丝弦尤甚），改 A4 频率即可让整谱跟着自己的琴走。
  // 同样用 useSyncExternalStore 读「仅浏览器可得」的 localStorage 值。
  const concertPitch = useSyncExternalStore(
    subscribeConcertPitch,
    getConcertPitch,
    getServerConcertPitch,
  );
  // 定弦显示名（名字 + 别名/宫音）。导出文本与打印页脚共用同一份写法。
  const {
    editingIndex,
    setEditingIndex,
    jumpToKeyboard,
    handleEdit,
    handleAppend,
    handleChangeDuration,
    handleLinkLianmei,
    handleClearLianmei,
    handleToggleSection,
    handleSectionTitleChange,
    lianmeiRelationInfo,
    handleRemove,
    handleDropJianzi,
  } = useScoreEditing({ score, commitScore, setScore, tuning, concertPitch });
  // 琴面联动：点琴面把位置填入录入区；选中谱字时琴面高亮其弦位徽位。
  const [boardSeed, setBoardSeed] = useState<{
    revision: number;
    state: JianziState;
  } | null>(null);
  /** 跟弹判定时的高亮：单独一条通道，不与播放的 playingIndex 抢。 */
  const [followHighlight, setFollowHighlight] = useState<number | null>(null);
  const editingBoardHighlight = (() => {
    if (editingIndex === null) return null;
    const j = score[editingIndex]?.jianzi;
    if (!j?.toneType || !j.stringNumber) return null;
    const huiNum = j.hui
      ? ["一","二","三","四","五","六","七","八","九","十","十一","十二","十三"].indexOf(j.hui) + 1
      : null;
    return {
      kind: j.toneType,
      stringNumber: j.stringNumber,
      hui: huiNum && huiNum > 0 ? huiNum : null,
    };
  })();

  /**
   * 纸上要印的段号（`noteIndex → 一、入慢`）。
   *
   * 屏幕上的段头只写段名（见 `SectionHeading`），段号只在纸上。段号由核心
   * 顺次算（与文本导出同一张编号表），这里只负责按音符下标摊开。
   *
   * `wasmState` 带着走：引擎就绪那一刻谱子本身没变，不把它当依赖，
   * 冷启动那四秒里打印出来的谱就会缺段号。
   */
  const printHeadings = useMemo(
    () => sectionHeadingsByNote(score, wasmState === "ready"),
    [score, wasmState],
  );
  const [linkMetronome, setLinkMetronome] = useState(true);
  const [exportWithCountIn, setExportWithCountIn] = useState(true);

  /**
   * 逐句慢练的全部状态与动作（关注点已拆到 `usePhrasePractice`）。
   *
   * 与播放器之间是个环：播放器每一遍走完要回调 `handlePracticeEnd` 记账，
   * 而记账要用到「这一遍实际走的档」——那是本 hook 的状态。用 `practiceEndRef`
   * 打断：播放器拿一个永远稳定的包装函数，内部转发到最新的实现。
   * 这样播放器不必因记账函数变化而重建，也不会读到过期的闭包。
   */
  const practiceEndRef = useRef<() => void>(() => {});
  const stablePracticeEnd = useCallback(() => practiceEndRef.current(), []);

  const {
    play,
    stop: stopPlayback,
    isPlaying,
    playingIndex,
    practicePass,
  } = useScorePlayer(score, bpm, concertPitch, tuning, stablePracticeEnd);
  // 跟弹动态谱：播放中的当前音优先占琴面高亮，停下再回到选中谱字。
  // 此前琴面只跟选中谱字，播放时弦/徽不动——跟弹的人眼睛在琴面上，
  // 高亮却只在谱面列，等于没跟上。
  const playingBoardHighlight = (() => {
    const idx = playingIndex ?? followHighlight;
    if (idx === null) return null;
    const j = score[idx]?.jianzi;
    if (!j?.toneType || !j.stringNumber) return null;
    const huiNum = j.hui
      ? ["一","二","三","四","五","六","七","八","九","十","十一","十二","十三"].indexOf(j.hui) + 1
      : null;
    return {
      kind: j.toneType,
      stringNumber: j.stringNumber,
      hui: huiNum && huiNum > 0 ? huiNum : null,
    };
  })();
  const boardHighlight = playingBoardHighlight ?? editingBoardHighlight;
  const {
    toggle: toggleMetronome,
    stop: stopMetronome,
    isRunning: metronomeRunning,
    currentBeat,
  } = useMetronome(beatsPerBar, bpm);

  const {
    scorePhrases,
    activePractice,
    activePracticeIndex,
    activeJoinTo,
    practiceTempo,
    setPracticeTempo,
    practiceIndex,
    phraseProgress,
    practicePhrase,
    practiceSticking,
    practiceJoin,
    stopPractice,
    handlePracticeEnd,
    handleFollowPass,
  } = usePhrasePractice({
    score,
    currentScoreId,
    scoreTitle,
    play,
    stopPlayback,
    metronomeRunning,
    stopMetronome,
    isPlaying,
    practicePass,
  });

  // 把最新实现转给播放器：ref 在每次渲染时更新，包装函数保持不变（见上方说明）。
  useEffect(() => {
    practiceEndRef.current = handlePracticeEnd;
  }, [handlePracticeEnd]);
  const exportRef = useRef<HTMLDivElement>(null);
  const errorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const infoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 分享链接只自动加载一次（防 StrictMode 双跑 / 重渲染重复拉取） */
  const sharedLoadedRef = useRef(false);
  /**
   * 「先听一首」的自动起播标记。play() 闭包吃的是当前渲染的 score，
   * 点按钮时空谱还没换掉，必须等下一次渲染再播，故用 ref 跨一次提交传话。
   * 载入成功才置位：下拉选示例 / 被「未保存」确认拦下都不该跟着响。
   */
  const autoPlayPendingRef = useRef(false);

  /**
   * 未保存保护：曲谱只活在内存里（没有自动草稿），载入别的谱会直接覆盖，
   * 刷新页面更是全丢。`savedFingerprint` 记录「上次保存 / 载入时」的内容指纹，
   * 与当前内容不一致即视为有未保存的修改。
   *
   * 初值 null = 基线尚未建立（用户还没保存 / 载入过任何谱）。这段时间改用
   * 「谱上有没有东西」判断：空谱不打扰，一旦录了音或改了标题就算未保存。
   * 这样不必在 effect 里补基线——既少一次渲染，也不会因为定弦从 localStorage
   * 水合（server snapshot → 真实值）把空谱误判成「已修改」。
   */
  const [savedFingerprint, setSavedFingerprint] = useState<string | null>(null);
  const currentFingerprint = useMemo(
    () => scoreFingerprint(scoreTitle, score, tuning, scoreMeta),
    [scoreTitle, score, tuning, scoreMeta],
  );
  /*
   * 题跋必须进指纹，否则「只写了一段后记、一个谱字没动」会被判成没改：
   * 不弹离页确认、不写草稿，关掉标签页这段字就无声地没了。
   * 基线未建立时同理——只填了别名也算谱上有东西。
   */
  const isDirty =
    savedFingerprint === null
      ? score.length > 0 ||
        scoreTitle !== UNTITLED_TITLE ||
        hasScoreMeta(scoreMeta)
      : savedFingerprint !== currentFingerprint;

  // 有未保存修改时，刷新 / 关标签页前拦一下（浏览器弹标准确认框）
  useEffect(() => {
    if (!isDirty) return;
    function handleBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
      // 部分浏览器仍要求给 returnValue 赋值才会弹
      e.returnValue = "";
    }
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  /**
   * 自动草稿：有未保存修改时把谱写进 localStorage，下次打开可恢复。
   *
   * 读写与防抖都在 `useScoreDraft` 里；这里只负责「恢复」这一步——
   * 它要动 score/title/tuning/currentScoreId，属于曲谱状态的职责，
   * 草稿 hook 不该越界写入。
   *
   * 恢复后的行为刻意如此：草稿本身仍未保存，所以恢复完页面照常显示「未保存」。
   */
  const { pendingDraft, showDraftBanner, discardDraft, takeDraftForRestore } =
    useScoreDraft({
      score,
      scoreTitle,
      tuning,
      meta: scoreMeta,
      currentScoreId,
      isDirty,
      untitledTitle: UNTITLED_TITLE,
    });

  /** 恢复上次没保存的草稿（草稿本身未保存，恢复后仍显示「未保存」）。 */
  function handleRestoreDraft() {
    const draft = takeDraftForRestore();
    if (!draft) return;
    commitScore(() => draft.notes);
    commitScoreTitle(draft.title);
    // 旧版草稿没有 meta 字段（写草稿时功能还不存在），缺省当「没写题跋」
    commitScoreMeta(draft.meta ?? {});
    setTuning(draft.tuning);
    // 本机 id（local-xxx）在 server 模式下发给后端只会 404：
    // 与 handleLoadScore 同一处理——置 null 让保存走「新建」。
    setCurrentScoreId(
      storageMode === "server" && draft.scoreId?.startsWith("local-")
        ? null
        : draft.scoreId,
    );
    setEditingIndex(null);
    showInfo("已恢复上次未保存的草稿，记得保存");
  }

  /** 丢弃草稿。 */
  function handleDiscardDraft() {
    discardDraft();
  }

  function showError(message: string) {
    setErrorMessage(message);
    if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
    errorTimerRef.current = setTimeout(() => setErrorMessage(null), 4000);
  }

  const {
    exportPng,
    exportSvg,
    exportText,
    exportStructured,
    exportWav,
    exportMidi,
    exportPdf,
    isExporting,
    isExportingAudio,
  } = useScoreExport({
    score,
    scoreTitle,
    scoreMeta,
    bpm,
    beatsPerBar,
    concertPitch,
    tuning,
    tuningLabel,
    linkMetronome,
    exportWithCountIn,
    containerRef: exportRef,
    onError: showError,
  });

  const showInfo = useCallback((message: string) => {
    setInfoMessage(message);
    if (infoTimerRef.current) clearTimeout(infoTimerRef.current);
    infoTimerRef.current = setTimeout(() => setInfoMessage(null), 4000);
  }, []);

  useEffect(() => {
    return () => {
      if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
      if (infoTimerRef.current) clearTimeout(infoTimerRef.current);
    };
  }, []);

  // 分享直达：URL 带 ?score=<id> 时自动加载该社区谱（仅首次挂载执行一次）
  useEffect(() => {
    if (sharedLoadedRef.current) return;
    // 离线分享码（?s=）：曲谱就在链接里，不需要后端，优先载入
    const coded = readSharedScoreCode(window.location.search);
    if (coded) {
      sharedLoadedRef.current = true;
      // 与下方社区谱载入同形：状态搬运放进异步回调，不在 effect 里同步 setState
      void (async () => {
        commitScore(() => coded.notes);
        commitScoreTitle(coded.title);
        commitScoreMeta(coded.meta ?? {});
        setTuning(coded.tuning);
        setCurrentScoreId(null);
        setSavedFingerprint(
          scoreFingerprint(coded.title, coded.notes, coded.tuning, coded.meta),
        );
        showInfo(`已载入分享的《${coded.title}》`);
      })();
      return;
    }
    const sharedId = readSharedScoreId(window.location.search);
    if (!sharedId) return;
    sharedLoadedRef.current = true;
    void (async () => {
      try {
        const data = await api.getScore(sharedId);
        commitScore(() => data.notes);
        commitScoreTitle(data.title);
        commitScoreMeta(data.meta ?? {});
        setTuning(data.tuning);
        setCurrentScoreId(data.id);
        // 打开分享链接只是「看别人发的谱」，不该立刻提示未保存
        setSavedFingerprint(
          scoreFingerprint(data.title, data.notes, data.tuning, data.meta),
        );
        // 分享链接打开时把署名亮出来：让人知道这首谱是谁打的
        if (data.author) showInfo(`已载入 ${data.author} 的《${data.title}》`);
      } catch {
        showError(
          storageMode === "server"
            ? "分享的曲谱不存在或已删除"
            : "打开分享曲谱需要连接社区后端，请先在设置里填写后端地址",
        );
      }
    })();
    // 只在首次挂载读一次 URL；sharedLoadedRef 防 StrictMode / 重渲染重复拉取
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 全局撤销/重做快捷键 */
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const isMod = e.ctrlKey || e.metaKey;
      if (!isMod) return;

      const target = e.target as HTMLElement;
      const isTextInput =
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable;

      if (e.key === "z" && !e.shiftKey) {
        if (isTextInput) return;
        e.preventDefault();
        undo();
      } else if ((e.key === "z" && e.shiftKey) || e.key === "y") {
        if (isTextInput) return;
        e.preventDefault();
        redo();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [undo, redo]);

  /**
   * 播放/停止必须用 useCallback 稳定引用：它们是空格键 useEffect 的依赖，
   * 若每次渲染都产生新函数，监听器会每帧卸载重装（见 exhaustive-deps 告警）。
   */
  /** 播放：可联动启动节拍器（共享同速、重拍对齐乐谱小节） */
  const handlePlay = useCallback(() => {
    void play();
    if (linkMetronome && !metronomeRunning) void toggleMetronome();
  }, [play, linkMetronome, metronomeRunning, toggleMetronome]);

  /** 停止：可联动停止节拍器 */
  const handleStop = useCallback(() => {
    stopPlayback();
    if (linkMetronome && metronomeRunning) stopMetronome();
  }, [stopPlayback, linkMetronome, metronomeRunning, stopMetronome]);

  /** 空格键播放/停止：焦点在输入框/按钮等交互元素上时交给原生行为，避免误触与页面滚动 */
  useEffect(() => {
    function handleSpace(e: KeyboardEvent) {
      if (e.code !== "Space" && e.key !== " ") return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const tag = target.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        tag === "BUTTON" ||
        tag === "A" ||
        tag === "OPTION" ||
        target.isContentEditable
      ) {
        return;
      }
      e.preventDefault();
      if (isPlaying) handleStop();
      else handlePlay();
    }
    window.addEventListener("keydown", handleSpace);
    return () => window.removeEventListener("keydown", handleSpace);
  }, [isPlaying, handlePlay, handleStop]);

  /** 点击歌词：从该音符起播（先停后播，联动节拍器则一并重启对齐） */
  function handleSeekLyric(index: number) {
    stopPlayback();
    void play(index);
    if (linkMetronome && metronomeRunning) {
      stopMetronome();
      void toggleMetronome();
    }
  }

  /** 判定通过顺手记一笔练琴，不然「练了多久」还要用户自己再填一遍。 */
  const handleFollowLog = useCallback(
    (seconds: number) => {
      if (practiceIndex === null) return;
      void addEntry({
        scoreTitle,
        seconds,
        note: `跟弹 · 第 ${practiceIndex + 1} 句 · ${practiceTempo}×`,
        source: "judge",
      });
    },
    [practiceIndex, scoreTitle, practiceTempo],
  );

  /**
   * 开始判定前先把会出声的都停掉。
   *
   * 不停就会把参考音录进麦克风，判定结果必然满分——等于自己给自己打分。
   * 这件事不能只写在提示语里（那等于没写），必须在代码里保证。
   */
  const handleFollowBeforeStart = useCallback(() => {
    stopPlayback();
    if (metronomeRunning) stopMetronome();
  }, [stopPlayback, metronomeRunning, stopMetronome]);

  /**
   * 保存曲谱。
   *
   * 两条路：
   * - **后端可达**：发布到社区 / 更新已有谱（`api.createScore` / `updateScore`）。
   * - **后端连不上**：降级存本机浏览器，并**如实告知**「换设备会丢」。
   *
   * ## 为什么要做降级（2026-11-18 实拍发现）
   *
   * 本机开发时若没起 `taiyin-server`，页面仍按 server 模式发请求 → 连接被拒 →
   * 用户看到「保存失败」，而且**什么都没存上**（localStorage 是空的）。
   * 这个工具本来就支持纯前端使用，不该因为没开后端就丢掉保存能力。
   *
   * 只降级「连不上」这一种。服务端回了 401/409/403 等真实判断时照常上报——
   * 那些是业务结论，不是网络故障。
   *
   * ## 本机谱（`local-…`）不能发给后端（2026-12-04 复查）
   *
   * 上个版本只看「有没有 id」：降级存本机后 `currentScoreId` 是本机 id，下一次保存
   * 却拿它去 `updateScore` → 服务器必 404 → 既报错又没存上；后端一直不通时更糟，
   * 每次都再 `localCreateScore` 一份，本机库里同首谱堆成一排。
   * 现在分三条路：
   * - 已发布（服务器 id）→ `updateScore`，403 时自动另存为新谱；
   * - 本机谱 → 先试 `createScore`（能发就发，网络恢复后自动进社区），
   *   **发布成功后把本机那份降级副本撤掉**；
   * - 连不上 → 有本机副本就**原地更新**，没有才新建。
   */
  async function handleSave() {
    if (score.length === 0) return;
    setSaveStatus("saving");
    try {
      if (currentScoreId && !currentIsLocal) {
        try {
          // 署名只在「首次发布」时写入：每次保存都带上当前昵称的话，
          // 别人打开你的社区谱随手保存一次，作者就变成他了。
          await api.updateScore(currentScoreId, {
            title: scoreTitle,
            notes: score,
            tuning,
            // 题跋随谱整体覆盖：用户把解题删空，服务端也该跟着空
            meta: scoreMeta,
          });
        } catch (err) {
          // 403 = 这首谱不是本机凭证发布的（别人的谱 / 换过设备 / 无主老谱）。
          // 直接报错会让人以为坏了，实际意图通常是「我想基于它改一版」，
          // 所以自动另存为新谱，并说明发生了什么。
          if (!hasStatus(err, 403)) throw err;
          const created = await api.createScore(
            scoreTitle,
            score,
            tuning,
            getStoredAuthor(),
            scoreMeta,
          );
          setCurrentScoreId(created.id);
          rememberMyScore(created.id);
          showInfo("这不是你发布的曲谱，已另存为新谱");
        }
      } else {
        const created = await api.createScore(
          scoreTitle,
          score,
          tuning,
          getStoredAuthor(),
          scoreMeta,
        );
        /*
         * 从本机副本发布成功 → 撤下本机那一份（2026-12-04）。
         *
         * 留着它就是个陷阱：「本机」tab 里还有一首同名的旧稿，用户下次从那儿打开
         * 再保存，会再发一份新谱——社区里于是有两首一样的，而他不知道自己发过两次。
         * 与 `clearDraft()` 同一个道理：存进真去处之后，降级的那份就没有理由还在。
         */
        if (currentIsLocal && currentScoreId) {
          try {
            localDeleteScore(currentScoreId);
            showInfo("已发布到社区，本机那份副本已撤下");
          } catch {
            // 存储不可用、或另一个标签页已经删了：发布本身已经成功，不该因此报失败
          }
        }
        setCurrentScoreId(created.id);
        // 记住「这首是我发布的」：下次保存才走更新，服务端也认得出是我的凭证
        rememberMyScore(created.id);
      }
      // 保存成功：当前内容成为新的「干净基线」，之后再改动才算未保存
      setSavedFingerprint(
        scoreFingerprint(scoreTitle, score, tuning, scoreMeta),
      );
      // 已经存进库里了，草稿不再需要——否则下次打开会提示「恢复」一份早就存好的谱
      clearDraft();
      setSaveStatus("saved");
      setTimeout(() => setSaveStatus("idle"), 2000);
    } catch (err) {
      /*
       * 后端连不上 → 存本机，并告诉用户这次没进社区。
       *
       * 「以为发到了社区、其实只在这台机器上」比「保存失败」更危险：
       * 失败他会重试，误以为成功就再也不会检查。
       */
      if (!isBackendUnreachable(err)) {
        setSaveStatus("error");
        showError(errorText(err, "保存失败，请检查网络或后端状态"));
        setTimeout(() => setSaveStatus("idle"), 3000);
        return;
      }
      try {
        /*
         * 已经有本机副本就原地更新。
         *
         * 之前这里无条件 `localCreateScore`：后端一直连不上时每按一次保存就在
         * `taiyin.scores.v1` 里多一行同名谱，用户下次打开「本机」tab 看到的是一排
         * 一模一样的稿子，还得自己猜哪个是最新的。
         */
        let saved;
        try {
          saved =
            currentIsLocal && currentScoreId
              ? localUpdateScore(currentScoreId, {
                  title: scoreTitle,
                  notes: score,
                  tuning,
                  meta: scoreMeta,
                })
              : localCreateScore(scoreTitle, score, tuning, scoreMeta);
        } catch (updateErr) {
          // 本机那份被删了（另一个标签页、或清过存储）：重新存一份，而不是报失败。
          // 存储本身不可用时不重试——`localCreateScore` 同样会抛，落到外层提示。
          if (!currentIsLocal) throw updateErr;
          saved = localCreateScore(scoreTitle, score, tuning, scoreMeta);
        }
        setCurrentScoreId(saved.id);
        setSavedFingerprint(
          scoreFingerprint(scoreTitle, score, tuning, scoreMeta),
        );
        clearDraft();
        setSaveStatus("saved");
        setTimeout(() => setSaveStatus("idle"), 2000);
        showInfo("后端连不上，已存到本机浏览器（换设备或清缓存会丢失）");
      } catch {
        setSaveStatus("error");
        showError("保存失败：浏览器不允许本地存储（可能处于隐私模式）");
        setTimeout(() => setSaveStatus("idle"), 3000);
      }
    }
  }

  /**
   * 复制当前谱的分享链接：已发布到社区走 `?score=<id>` 短链接；
   * 本机/未发布谱走离线分享码 `?s=<code>`（吸收拼字台思路，曲谱编码进 URL）。
   */
  async function handleShareScore() {
    // 已发布到社区的谱走短链接；本机/未发布谱走离线分享码（曲谱编码进 URL）
    const url =
      storageMode === "server" && currentScoreId && !currentIsLocal
        ? buildScoreShareUrl(currentScoreId)
        : buildScoreCodeShareUrl({
            v: 1,
            title: scoreTitle,
            tuning,
            meta: scoreMeta,
            notes: score,
          });
    if (!url) {
      showError("这首谱太长，链接装不下，请先「发布到社区」再分享");
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      showInfo("分享链接已复制");
    } catch {
      // 非安全上下文（http）或剪贴板权限被拒：退回手动复制
      window.prompt("复制分享链接", url);
    }
  }

  /**
   * 社区列表再取一页，追加到当前 tab。
   *
   * 只取一页而不是一次拉完：社区谱会越攒越多，全量拉取会随曲谱数量线性变慢，
   * 而用户通常只关心最近发布的那些。
   */
  async function handleLoadMoreCommunity() {
    // 从 ref 读：这里的回调是首次渲染时被写进 tab 对象的，直接读 state 会读到空数组
    const tab = loadTabsRef.current.find((t) => t.key === "community");
    // 找不到 tab 是「点了按钮却没有列表」：绝不静默吞掉（静默早退正是
    // 2026-11-10 CI 假红的形态）。加载中不重入：按钮已 disabled，
    // 但双击 / 回车仍可能连发。
    if (!tab) {
      showError("列表状态已失效，请关闭后重新打开");
      return;
    }
    if (tab.loadingMore) return;

    setLoadTabs((prev) =>
      prev.map((t) =>
        t.key === "community" ? { ...t, loadingMore: true } : t,
      ),
    );
    try {
      const page = await api.listScoresPage({
        limit: 50,
        offset: tab.scores.length,
        sort: tab.sort,
        query: tab.query,
        tuning: tab.tuning ?? undefined,
      });
      setLoadTabs((prev) =>
        prev.map((t) => {
          if (t.key !== "community") return t;
          return {
            ...t,
            scores: [...t.scores, ...page.items],
            total: page.total ?? t.total ?? null,
            // 「我的谱」集合必须跟着一起扩。少这一步的表现是：翻到第二页，
            // 明明是自己发的谱却没有删除按钮——看起来像「我的谱突然删不掉了」。
            myScoreIds: [
              ...(t.myScoreIds ?? []),
              ...page.items.filter((x) => isMyScore(x.id)).map((x) => x.id),
            ],
            loadingMore: false,
          };
        }),
      );
    } catch {
      setLoadTabs((prev) =>
        prev.map((t) =>
          t.key === "community" ? { ...t, loadingMore: false } : t,
        ),
      );
      showError("加载更多失败，请稍后再试");
    }
  }

  /**
   * 切换社区列表排序（最新 / 最热）。
   *
   * 不是「在前端把现有几页重排」——那只能排已加载的几十首，藏在前几页之后的热门谱
   * 永远排不出来。而是带上 sort 参数重新拉第一页，让服务端按收藏数重排；
   * 翻页也跟着用同一个 sort（见 `handleLoadMoreCommunity`），保证整列顺序一致。
   */
  async function handleCommunitySortChange(sort: "recent" | "popular") {
    const tab = loadTabsRef.current.find((t) => t.key === "community");
    // 重入保护与翻页一致：正在加载时忽略再次点击；找不到 tab 同样要出声
    if (!tab) {
      showError("列表状态已失效，请关闭后重新打开");
      return;
    }
    if (tab.loadingMore) return;

    setLoadTabs((prev) =>
      prev.map((t) =>
        t.key === "community" ? { ...t, loadingMore: true } : t,
      ),
    );
    try {
      const page = await api.listScoresPage({
        limit: 50,
        sort,
        query: tab.query,
        tuning: tab.tuning ?? undefined,
      });
      setLoadTabs((prev) =>
        prev.map((t) => {
          if (t.key !== "community") return t;
          return {
            ...t,
            sort,
            scores: page.items,
            total: page.total ?? t.total ?? null,
            // 「我的谱」集合要跟着新的一页重建，否则第二页里自己发的谱没了删除按钮
            myScoreIds: page.items
              .filter((x) => isMyScore(x.id))
              .map((x) => x.id),
            loadingMore: false,
          };
        }),
      );
    } catch {
      setLoadTabs((prev) =>
        prev.map((t) =>
          t.key === "community" ? { ...t, loadingMore: false } : t,
        ),
      );
      showError("切换排序失败，请稍后再试");
    }
  }

  /**
   * 社区列表关键词 / 定弦过滤：带 query + tuning 重新拉第一页，替换整列。
   *
   * 与排序、翻页共三条纪律：①不可重入（loadingMore 保护，双击 / 回车不连发）；
   * ②失败复位 loadingMore，否则按钮卡在禁用态；③把 query / tuning 写回 tab，
   * 这样接下去的翻页、切排序都跟着同一组过滤——否则翻到第二页过滤悄悄失效，
   * 用户会以为「搜索只在前面几十首里查」其实是整库都漏了后面的热门谱。
   */
  async function handleCommunityFilterChange(
    query: string,
    tuning: TuningId | null,
  ) {
    const tab = loadTabsRef.current.find((t) => t.key === "community");
    if (!tab) {
      showError("列表状态已失效，请关闭后重新打开");
      return;
    }
    if (tab.loadingMore) return;

    setLoadTabs((prev) =>
      prev.map((t) =>
        t.key === "community" ? { ...t, loadingMore: true } : t,
      ),
    );
    try {
      const page = await api.listScoresPage({
        limit: 50,
        sort: tab.sort,
        query,
        tuning: tuning ?? undefined,
      });
      setLoadTabs((prev) =>
        prev.map((t) => {
          if (t.key !== "community") return t;
          return {
            ...t,
            query,
            tuning,
            scores: page.items,
            total: page.total ?? t.total ?? null,
            myScoreIds: page.items
              .filter((x) => isMyScore(x.id))
              .map((x) => x.id),
            loadingMore: false,
          };
        }),
      );
    } catch {
      setLoadTabs((prev) =>
        prev.map((t) =>
          t.key === "community" ? { ...t, loadingMore: false } : t,
        ),
      );
      showError("筛选失败，请稍后再试");
    }
  }

  /** 「我的收藏」翻页。与社区翻页同样的两条纪律：不可重入、失败要复位 loadingMore。 */
  async function handleLoadMoreFavorites() {
    const tab = loadTabsRef.current.find((t) => t.key === "favorites");
    if (!tab) {
      showError("列表状态已失效，请关闭后重新打开");
      return;
    }
    if (tab.loadingMore) return;

    setLoadTabs((prev) =>
      prev.map((t) =>
        t.key === "favorites" ? { ...t, loadingMore: true } : t,
      ),
    );
    try {
      const page = await api.listFavoritesPage({
        limit: 50,
        offset: tab.scores.length,
      });
      setLoadTabs((prev) =>
        prev.map((t) => {
          if (t.key !== "favorites") return t;
          return {
            ...t,
            scores: [...t.scores, ...page.items],
            total: page.total ?? t.total ?? null,
            // 「我的谱」集合要跟着扩，否则第二页里自己发的谱没有删除按钮
            myScoreIds: [
              ...(t.myScoreIds ?? []),
              ...page.items.filter((x) => isMyScore(x.id)).map((x) => x.id),
            ],
            loadingMore: false,
          };
        }),
      );
    } catch {
      setLoadTabs((prev) =>
        prev.map((t) =>
          t.key === "favorites" ? { ...t, loadingMore: false } : t,
        ),
      );
      showError("加载更多收藏失败，请稍后再试");
    }
  }

  /**
   * 收藏 / 取消收藏一首谱。
   *
   * 三点刻意为之：
   * ① 未登录直接提示去登录——静默失败会让人以为按钮坏了；
   * ② 取消收藏时，若正停在「我的收藏」tab，这一行要**立刻消失**，
   *    否则用户会以为没生效、再点一次（虽然接口幂等，但体验是坏的）；
   * ③ 失败不改本地状态：宁可显示没收藏，也不能显示「已收藏」而服务端没记上。
   */
  async function handleToggleFavorite(id: string, favorited: boolean) {
    if (!getCurrentUserId()) {
      showError(
        "收藏需要先登录：在「社区后端」面板里注册 / 登录后，收藏会跟着账号走",
      );
      return;
    }
    try {
      if (favorited) {
        await api.favoriteScore(id);
        setFavoriteIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
        showInfo("已加入我的收藏");
      } else {
        await api.unfavoriteScore(id);
        setFavoriteIds((prev) => prev.filter((x) => x !== id));
        setLoadTabs((prev) =>
          prev.map((t) =>
            t.key === "favorites"
              ? {
                  ...t,
                  scores: t.scores.filter((s) => s.id !== id),
                  total:
                    t.total === null || t.total === undefined
                      ? t.total
                      : Math.max(0, t.total - 1),
                }
              : t,
          ),
        );
      }
    } catch (err) {
      showError(errorText(err, "收藏失败，请检查网络或后端状态"));
    }
  }

  /** 打开加载对话框：连后端时同时拉「社区共享谱」与「本机谱」两个 tab */
  async function openLoadDialog() {
    try {
      if (storageMode === "server") {
        /*
         * 社区列表拉不到时**不能连累整个对话框**（2026-11-18 实拍发现）。
         *
         * 原先这里直接 await，失败就抛到外层 catch → 对话框根本不打开。
         * 于是「后端没起」的用户连**本机谱**都打不开——他明明存过谱，
         * 却因为社区那一栏拉不到而看不到自己的东西。这是最气人的那种坏法。
         *
         * 现在分开处理：社区拉不到就记下来，本机谱照常显示，并在对话框里说明。
         */
        let serverList: api.ScoreListItem[] = [];
        let serverPageTotal: number | null = null;
        let communityFailed = false;
        try {
          const firstPage = await api.listScoresPage({ limit: 50 });
          serverList = firstPage.items;
          serverPageTotal = firstPage.total;
        } catch {
          communityFailed = true;
        }
        let localList: api.ScoreListItem[] = [];
        try {
          localList = await api.localListScores();
        } catch {
          // 隐私模式 / IndexedDB 不可用：本机 tab 直接为空即可，不影响社区浏览
        }

        const myId = getCurrentUserId();
        const tabs: LoadDialogTab[] = [];
        // 收藏 tab 排在最前：它是「我还要再弹一次」的短列表，比在社区里重新找快得多。
        // 只在**确实收过谱**时加：一打开就落在空列表上，比没有这个 tab 更让人困惑。
        if (myId) {
          try {
            const favPage = await api.listFavoritesPage({ limit: 50 });
            const favTotal = favPage.total ?? favPage.items.length;
            if (favTotal > 0) {
              tabs.push({
                key: "favorites",
                label: "我的收藏",
                scores: favPage.items,
                readOnly: true,
                myScoreIds: favPage.items
                  .filter((s) => isMyScore(s.id))
                  .map((s) => s.id),
                myUserId: myId,
                total: favPage.total,
                onLoadMore: handleLoadMoreFavorites,
              });
            }
            setFavoriteIds(await api.listFavoriteIds());
          } catch {
            // 收藏是附加能力：接口挂了不该让「打开曲谱」整个失败
            setFavoriteIds([]);
          }
        } else {
          setFavoriteIds([]);
        }

        if (!communityFailed) {
          tabs.push({
            key: "community",
            label: "社区曲谱",
            scores: serverList,
            readOnly: true,
            // 只读是「不让你删别人的谱」，自己发布的仍要能删（否则发布即不可撤回）
            myScoreIds: serverList
              .filter((s) => isMyScore(s.id))
              .map((s) => s.id),
            // 登录者的账号 id：换设备发的谱，靠它也能认出是「我的」
            myUserId: myId,
            // 总数与翻页：只有第一页时用户会以为社区就这么几首
            total: serverPageTotal,
            // 社区列表默认按更新时间；用户切到「最热」时由 onCommunitySortChange 重拉
            sort: "recent",
            // 关键词 / 定弦过滤的客户端回显，初始为空（不做过滤）
            query: "",
            tuning: null,
            onLoadMore: handleLoadMoreCommunity,
          });
        }
        if (localList.length > 0) {
          tabs.push({
            key: "local",
            label: "本机",
            scores: localList,
            showMigrate: true,
          });
        }
        if (communityFailed) {
          // 说清楚「社区那一栏为什么没有」，而不是让用户以为谱丢了
          showInfo("连不上社区后端，只显示本机保存的曲谱");
        }
        setLoadTabs(tabs);
      } else {
        const localList = await api.listScores();
        setLoadTabs([
          { key: "local", label: "已保存的曲谱", scores: localList },
        ]);
      }
      setShowLoadDialog(true);
    } catch {
      showError("无法连接到服务器，请确认后端已启动");
    }
  }

  /**
   * 删除选中的曲谱。
   *
   * 两条路：
   * - **本机谱**（含 server 模式下「本机」tab 里的）：走本地存储，
   *   绝不把本地 id 发到服务器（会 404）。
   * - **我发布的社区谱**：走 api.deleteScore，带所有权凭证，服务端认得出是我；
   *   别人的谱在对话框里没有删除按钮，所以不会走到这里。
   */
  async function handleDeleteScore(id: string, title: string) {
    if (!confirm(`确认删除「${title}」？`)) return;
    try {
      if (storageMode === "server" && !isMyScore(id)) {
        await api.localDeleteScore(id);
      } else {
        await api.deleteScore(id);
      }
      forgetMyScore(id);
      // 服务端的收藏行会随曲谱一起级联删除，本地这份也要跟着去掉，
      // 否则同一次会话里再打开收藏 tab，星标还亮着却点不出内容
      setFavoriteIds((prev) => prev.filter((x) => x !== id));
      setLoadTabs((prev) =>
        prev.map((t) => ({
          ...t,
          scores: t.scores.filter((s) => s.id !== id),
          myScoreIds: t.myScoreIds?.filter((x) => x !== id),
        })),
      );
      if (currentScoreId === id) {
        setScore([]);
        setScoreTitle(UNTITLED_TITLE);
          setCurrentScoreId(null);
        setScoreMeta({});
        // 删掉当前谱后编辑区回到空谱，应算「干净」——否则关页会莫名拦一次
        setSavedFingerprint(scoreFingerprint(UNTITLED_TITLE, [], tuning));
        // 谱已经删了，别在下次打开时提示恢复它
        clearDraft();
      }
    } catch (err) {
      showError(errorText(err, "删除失败"));
    }
  }

  /**
   * 认领旧谱：把「这台设备用凭证发布的谱」挂到登录账号下。
   *
   * 认领前这首谱只认本机凭证——清缓存、换电脑就再也改不动它。
   * 认领后服务端记的是账号，换设备登录照样改删。
   * 服务端要求同时出示登录态与原凭证，所以别人的谱点了也只会 403。
   */
  async function handleClaimScore(id: string, title: string) {
    if (!getCurrentUserId()) {
      showError("请先登录，再认领曲谱");
      return;
    }
    if (!confirm(`把「${title}」挂到我的账号下？之后换设备也能改删它。`))
      return;
    try {
      const claimed = await api.claimScore(id);
      // 就地更新列表：让「我的」标记立刻出现，不必关掉对话框重开
      setLoadTabs((prev) =>
        prev.map((t) => ({
          ...t,
          scores: t.scores.map((s) =>
            s.id === id ? { ...s, owner_user_id: claimed.owner_user_id } : s,
          ),
        })),
      );
      showInfo("已认领到我的账号，之后换设备也能改删它");
    } catch (err) {
      showError(errorText(err, "认领失败"));
    }
  }

  /**
   * 举报别人的谱。
   *
   * 只提交线索，**不会当场下架**——下架必须由管理员看过后手动执行。
   * 这是刻意的：注册不验邮箱，若「N 人举报即下架」，攻击者开三个小号
   * 就能删掉任何一首好谱。所以这里的文案也不能承诺「已处理」。
   */
  async function handleReportScore(id: string, title: string) {
    if (!getCurrentUserId()) {
      showError("举报需要登录（这样才认得举报人、也才能去重）");
      return;
    }
    if (
      !confirm(`举报「${title}」？\n\n举报只会把线索交给管理员，不会自动下架。`)
    )
      return;
    try {
      const result = await api.reportScore(id);
      showInfo(
        result.reported
          ? `已收到举报，感谢（当前 ${result.reports_count} 人举报）`
          : "你之前已经举报过这首，管理员会一并处理",
      );
    } catch (err) {
      showError(errorText(err, "举报失败"));
    }
  }

  /**
   * 加载选中的曲谱。
   * browser 模式下 api.getScore 内部已走本地存储，无需分流；
   * 仅 server 模式下的「本机」tab 才强制走本地——否则 api.getScore 会把本地 id 发到服务器而 404。
   */
  async function handleLoadScore(id: string, tabKey: string) {
    // 载入会直接覆盖编辑区，而内存里没有自动草稿：先问一句再动手
    if (isDirty && !confirmDiscard()) return;
    try {
      const scoreData =
        storageMode === "server" && tabKey === "local"
          ? await api.localGetScore(id)
          : await api.getScore(id);
      commitScore(() => scoreData.notes);
      commitScoreTitle(scoreData.title);
      commitScoreMeta(scoreData.meta ?? {});
      // 回到这首谱自己的定弦：换定弦后再加载，若沿用当前设置，
      // 接着往里加的音就会按错定弦反推（差半音且不易察觉）。
      setTuning(scoreData.tuning);
      // 本机谱的 id（local-xxx）与服务器 id 体系不互通：若保留，下次
      // 「发布到社区」会走 updateScore(本地id) 命中服务器 404。置 null 让发布即新建。
      // 社区 tab 的谱保留 id：它确实是服务器上那首；若不是我发布的，
      // handleSave 会在 403 时自动另存为新谱（见下），不必在这里提前丢弃。
      setCurrentScoreId(
        storageMode === "server" && tabKey === "local" ? null : scoreData.id,
      );
      // 账号归属也算「我的」：换设备登录后载入自己以前发的谱，
      // 保存应当走更新而不是另建副本——这正是账号体系要兑现的承诺。
      // `owner_user_id` 只有服务端谱才有，本机谱没有该字段，故按可选读取。
      const myId = getCurrentUserId();
      const ownerId = (scoreData as { owner_user_id?: string | null })
        .owner_user_id;
      if (myId && ownerId === myId) rememberMyScore(scoreData.id);
      setShowLoadDialog(false);
      setEditingIndex(null);
      // 刚载入的内容就是「干净基线」，不该一进来就提示未保存
      setSavedFingerprint(
        scoreFingerprint(
          scoreData.title,
          scoreData.notes,
          scoreData.tuning,
          scoreData.meta,
        ),
      );
      // 用户已明确选择载入别的谱，旧草稿作废
      clearDraft();
    } catch {
      showError("加载失败");
    }
  }

  /**
   * 一键把本机谱批量发布到社区共享池。
   * 仅 server 模式（已连后端）有意义；browser 模式提示先配置后端。
   * 按曲名去重，已存在同名谱则跳过，使重复点击幂等。
   */
  async function handleMigrateLocalToCommunity() {
    if (api.isBrowserOnlyMode()) {
      showError("请先在「社区后端」设置里填写后端地址，再发布到社区");
      return;
    }
    if (!confirm("将把本机保存的曲谱公开发布到社区，确定继续？")) return;
    setMigrating(true);
    setMigrateMsg(null);
    try {
      const localList = await api.localListScores();
      if (localList.length === 0) {
        setMigrateMsg("本机暂无曲谱可发布");
        return;
      }
      const community = await api.listScores();
      const existing = new Set(community.map((c) => c.title));
      // 迁移等价于「一次性发布多首」，统一记当前昵称；没设置则为匿名。
      const author = getStoredAuthor();
      let migrated = 0;
      let skipped = 0;
      for (const item of localList) {
        if (existing.has(item.title)) {
          skipped++;
          continue;
        }
        const full = await api.localGetScore(item.id);
        const created = await api.createScore(
          item.title,
          full.notes,
          item.tuning,
          author,
        );
        // 迁移上来的也是「我发布的」，记下来才能在本机改 / 删
        rememberMyScore(created.id);
        migrated++;
      }
      await openLoadDialog(); // 刷新社区 tab，刚发布的谱立即可见
      setMigrateMsg(
        `已发布 ${migrated} 首到社区` +
          (skipped ? `，跳过 ${skipped} 首已存在的同名谱` : ""),
      );
    } catch {
      showError("发布到社区失败，请稍后重试");
    } finally {
      setMigrating(false);
    }
  }

  /** 加载预置示例曲谱；返回是否真的换了谱（供「先听一首」决定是否自动起播） */
  function handleLoadExample(id: string): boolean {
    const example = findExampleScore(id);
    if (!example) return false;
    // 示例下拉就在工具栏上，误点一下就会把正在录的谱整首换掉
    if (isDirty && !confirmDiscard()) return false;
    commitScore(() => example.notes);
    commitScoreTitle(example.title);
    // 示例曲只有谱与标题，没有题跋；不清掉就会把上一首的解题留在这一首头上
    commitScoreMeta({});
    setCurrentScoreId(null);
    setEditingIndex(null);
    setSavedFingerprint(scoreFingerprint(example.title, example.notes, tuning));
    // 载入示例是明确的内容选择，旧草稿一并作废
    clearDraft();
    return true;
  }

  /**
   * 「先听一首」：载入示例后自动出声。
   * 名字承诺的是「听」，只把谱摆出来等于少给一半——新访客点一下就该听见琴声，
   * 这也是「打谱工具能出声」最省解释的一次演示。
   */
  function handleListenExample() {
    if (handleLoadExample("canghaixiaoxiao")) autoPlayPendingRef.current = true;
  }

  // 等 score 提交完的下一次渲染再播：此刻 useScorePlayer 已用新谱重建 play()。
  // 直接调 play() 而不走 handlePlay()：后者默认联动节拍器（linkMetronome=true），
  // 一点「先听一首」就谱也响、拍子也响，那是练琴，不是给新访客听一首曲子。
  // 有 ref 守着，score 后续再变（打字、切定弦）都不会莫名其妙自己响。
  useEffect(() => {
    if (!autoPlayPendingRef.current || score.length === 0) return;
    autoPlayPendingRef.current = false;
    void play();
  }, [score, play]);

  // 2026-11-28 拆页：识别 / 简谱录入 / 练琴日志各自独立成页，
  // 结果通过 sessionStorage 一次性带回来。ref 保证只处理一次——
  // commitScore 与 showInfo 的引用会随 state 变，不能放进「仅首次」的依赖判断。
  const bridgeHandledRef = useRef(false);
  useEffect(() => {
    if (bridgeHandledRef.current) return;
    bridgeHandledRef.current = true;
    const notes = takeQueuedNotes();
    if (notes.length > 0) {
      commitScore((prev) => [...prev, ...notes]);
      showInfo(`已从功能页带回 ${notes.length} 个谱字`);
    }
    const phrase = takeQueuedPhrase();
    if (phrase !== null) practiceSticking(phrase);
  }, [commitScore, showInfo, practiceSticking]);

  return (
    <>
      <SkipLink />
      <GuidedTour />
      <div className="flex min-h-dvh flex-col">
        <SiteNav />
        {/*
         * 首屏全屏沉浸（2026-12-28 大改版）：一床唐琴质感的琴横在下部，
         * 月轮、竖排题跋、衬线大标题、单个主按钮。功能再好，第一眼
         * 不进来就没有用——所以 hero 不再是限宽容器里的一张卡片，
         * 而是整屏。工作台在下面，点「开始打谱」直达录入区。
         */}
        <header className="ty-hero no-print">
          <div className="ty-hero-moon" aria-hidden />
          <p className="ty-hero-inscription ty-hero-inscription-left" aria-hidden>
            栗壳漆 · 蛇腹断 · 金徽玉轸
          </p>
          <p className="ty-hero-inscription ty-hero-inscription-right" aria-hidden>
            九霄环佩 · 大圣遗音
          </p>
          <p className="ty-hero-eyebrow">TAIYIN · GUQIN NOTATION STUDIO</p>
          <h1 className="ty-hero-title">太音 · 古琴打谱</h1>
          <p className="ty-hero-sub">把看不懂的老谱，变成能弹的曲子</p>
          <p className="ty-hero-note">
            减字输入 · 打完能听 · 离线分享 · 记谱正确性可证明
          </p>
          <div className="ty-hero-cta">
            <button
              type="button"
              onClick={jumpToKeyboard}
              className="ty-cta-primary min-h-[54px] rounded-full px-12 text-[16px]"
            >
              开始打谱
            </button>
          </div>
          <div className="ty-hero-scroll" aria-hidden />
          <HeroQin />
        </header>
        {/*
         * 宽度必须容得下「谱面行宽」的最大档。
         *
         * 2026-11-29 实测到一个静默失效：`main` 写死 `max-w-3xl`（768px），
         * 而谱面「宽」档是 68rem = 1088px。于是三档实测是
         *   窄 574px / 中 718px / **宽 718px** ← 宽档与中档完全一样
         * 用户点「宽」以为能多放几个音，其实什么都没发生，也没有任何提示。
         *
         * 现在按 `WIDTH_MAX_REM[layoutPref.width]` 动态算外框宽度：
         * 选哪档，外框就撑到那一档 + 行内边距（px-4/sm:px-6 = 24px×2 = 48px）。
         * 上限仍然封顶在 `max-w-[80rem]`（1280px），避免超宽屏上一行排成
         * 一条细线——阅读宽度超过这个数，眼睛要来回扫。
         */}
        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full min-w-0 flex-1 px-4 pb-24 pt-14 sm:px-6 sm:pt-20"
          style={{
            maxWidth: `min(80rem, ${WIDTH_MAX_REM[layoutPref.width]}rem + 3rem)`,
          }}
        >
          <div className="ty-section-head">
            <span className="ty-section-no" aria-hidden>
              壹
            </span>
            <h2>曲谱</h2>
            <span className="ty-section-rule" aria-hidden />
            <span className="ty-section-en" aria-hidden>
              SCORE
            </span>
          </div>
          {/*
           * ── 首屏：一句话 + 两个按钮（2026-11-18 按「一句话原则」重写） ──
           *
           * ## 旧版错在哪
           *
           * 实测量过：1440×900 的首屏里有 **407 个字、34 个文本块**，而真正的操作区
           * （减字键盘）不在首屏——要滚到 978px 才看得到。文档里自己写着
           * 「不会用：首屏是『选音色→点指法→点弦徽』，对路人是重交互」，一直没改。
           *
           * 一个新手（假设他毫无耐心、也不懂古琴术语）打开页面，只需要回答一个问题：
           * **「我能用它干什么，从哪点开始？」** 别的都是噪声。
           *
           * ## 现在只有三层信息
           *
           * 1. 一句话说清是什么（标题区已有，这里不重复）
           * 2. 两个动作：听不懂就先听（最低门槛），会一点就开始打（主路径）
           * 3. 「第一次用？」折叠着三行说明——想看的人点开，不想看的人永远不用见
           *
           * 三入口（不会弹 / 会弹 / 在学）不再铺成一屏列表：那是产品经理的分类，
           * 不是用户的心智。他只要知道「先听」还是「自己打」。
           */}
          {/* ── 全局错误 / 中性提示 ── */}
          {/* ── 未保存草稿恢复提示（只在编辑区还空着时出现） ── */}
          {showDraftBanner && pendingDraft && (
            <div className="no-print mt-4 w-full rounded-xl border border-amber-700/30 bg-[var(--paper)] shadow-sm">
              <div className="ty-panel-accent" />
              <div className="flex items-center gap-2 px-3 py-2">
                <p className="flex-1 text-[11px] leading-relaxed tracking-wider text-stone-700">
                  上次有未保存的草稿：《{pendingDraft.title}》·{" "}
                  {pendingDraft.notes.length} 个音 ·{" "}
                  {formatDraftAge(pendingDraft.updatedAt)}
                </p>
                <button
                  type="button"
                  onClick={handleRestoreDraft}
                  className="px-2 py-1 text-[10px] tracking-wider whitespace-nowrap rounded border border-amber-700/40 text-stone-700 hover:text-stone-900 hover:border-amber-700/60 transition-all"
                >
                  恢复
                </button>
                <button
                  type="button"
                  onClick={handleDiscardDraft}
                  className="px-2 py-1 text-[10px] tracking-wider whitespace-nowrap rounded border border-amber-700/20 text-stone-400 hover:text-red-600 transition-all"
                >
                  丢弃
                </button>
              </div>
            </div>
          )}
          {errorMessage && (
            <div className="no-print mt-4 w-full rounded-lg border border-red-400/30 bg-red-900/20 px-3 py-2 text-[14px] tracking-wider text-red-200/80">
              {errorMessage}
            </div>
          )}
          {infoMessage && (
            <div className="no-print mt-4 w-full rounded-lg border border-emerald-500/30 bg-emerald-900/20 px-3 py-2 text-[14px] tracking-wider text-emerald-200/80">
              {infoMessage}
            </div>
          )}

          {/*
           * 一张纸 = 谱面 + 谱下工具。
           *
           * ## 为什么把工具栏也包进来（2026-11-28 二次整理）
           *
           * 上一版：谱面是宣纸、工具栏在谱面与键盘之间又是一张深色卡，
           * 手机上呈现「纸 → 深 → 纸」三段，像三张不相关的卡片堆起来。
           * 而工具栏本来就在讲「这张谱」的事（标题、存档、导出），
           * 与谱面是一体的，拆成两张卡只是历史原因。
           *
           * ## 为什么导出不会把按钮截进去
           *
           * 导出截的是 `#score-area` 这一整棵子树。所以这里分两层：
           *   `#score-area`（ref）只包**纸面内容** —— 最外那个 div 不接 id/ref；
           *   标题栏与工具栏在它**兄弟位置**，视觉上同处一张纸。
           * 压制方式见下方 inner div 的注释，别把 id 挪到外层。
           */}
          <div
            className="ty-panel ty-paper w-full overflow-hidden rounded-[1.75rem] border border-amber-700/25 bg-[var(--paper)]/95"
            style={{ maxWidth: `${WIDTH_MAX_REM[layoutPref.width]}rem` }}
          >
            {score.length > 0 && (
              <div className="no-print border-b border-stone-200/80 px-4 pt-3 pb-2 sm:px-8">
                {/* ── 谱面排版：布局 / 疏密 / 行宽（只影响显示与导出，不进打印稿）
                   排版是「这张谱怎么排」，与谱面同处一张纸，但导出时不入画。 */}
                {score.length > 0 && (
                  <div className="no-print flex w-full flex-wrap items-center gap-x-2 gap-y-1.5">
                    <span className="text-[13px] tracking-wider text-stone-500">
                      谱面
                    </span>
                    <div className="flex flex-wrap items-center gap-1">
                      {LAYOUT_OPTIONS.map((o) => {
                        const active = layoutPref.layout === o.id;
                        return (
                          <button
                            key={o.id}
                            onClick={() =>
                              setLayoutPref({ layout: o.id as ScoreLayout })
                            }
                            aria-pressed={active}
                            title={o.hint}
                            className={`min-h-[36px] rounded-md border px-2.5 text-[13px] tracking-wider transition-all ${
                              active
                                ? "border-stone-500 bg-stone-800/10 font-medium text-stone-900"
                                : "border-stone-300 text-stone-600 hover:border-stone-500 hover:text-stone-900"
                            }`}
                          >
                            {o.label}
                          </button>
                        );
                      })}
                    </div>
                    {/*
                     * 疏密 / 行宽收进「排版」抽屉。
                     *
                     * 它们与左边的布局按钮同级重要，但频率完全不同：布局是「这张谱怎么排」，
                     * 一看就知道要选哪个；疏密 / 行宽是「调一次就忘了」的。
                     * 抽屉标题把当前值写出来，不展开也能确认现在是哪一档。
                     */}
                    <details className="ml-auto min-w-0">
                      <summary className="flex min-h-[36px] cursor-pointer select-none items-center gap-1 rounded-md border border-stone-300 px-2.5 text-[13px] tracking-wider text-stone-600 hover:border-stone-500 hover:text-stone-900">
                        排版
                        <span className="text-stone-400">
                          ·{" "}
                          {
                            DENSITY_OPTIONS.find(
                              (o) => o.id === layoutPref.density,
                            )?.label
                          }{" "}
                          · 行宽{" "}
                          {
                            WIDTH_OPTIONS.find((o) => o.id === layoutPref.width)
                              ?.label
                          }
                        </span>
                      </summary>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <label className="flex items-center gap-1 text-[13px] tracking-wider text-stone-500">
                          疏密
                          <select
                            value={layoutPref.density}
                            onChange={(e) =>
                              setLayoutPref({
                                density: e.target.value as ScoreDensity,
                              })
                            }
                            aria-label="谱面疏密"
                            title="音符之间的间距"
                            className="min-h-[36px] rounded-md border border-stone-300 bg-transparent px-2 text-[13px] tracking-wider text-stone-800 outline-none focus:border-amber-700/60"
                          >
                            {DENSITY_OPTIONS.map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="flex items-center gap-1 text-[13px] tracking-wider text-stone-500">
                          行宽
                          <select
                            value={layoutPref.width}
                            onChange={(e) =>
                              setLayoutPref({
                                width: e.target.value as ScoreWidth,
                              })
                            }
                            aria-label="谱面行宽"
                            title="一行能放多少音；宽档一屏看得更多"
                            className="min-h-[36px] rounded-md border border-stone-300 bg-transparent px-2 text-[13px] tracking-wider text-stone-800 outline-none focus:border-amber-700/60"
                          >
                            {WIDTH_OPTIONS.map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    </details>
                  </div>
                )}
              </div>
            )}
            {/*
             * 播放状态条（谱面区内、导出根 #score-area 之外）。
             *
             * 此前播放的唯一反馈是逐音高亮 + 一屏之下的控制台里播放键
             * 变「停止」。「先听一首」点完谱面换成示例曲、声音响起来，
             * 视线还停在纸面上的人看不到状态、也找不到停在哪——高亮
             * 一格在整张纸上太弱。现在谱面顶部常驻一条：正在播放 +
             * 第几音 + 就地停止。进度数字 aria-hidden：它每音一变，
             * 进读屏就是每音念一遍；role=status 只报「正在播放」。
             */}
            {isPlaying && score.length > 0 && (
              <div
                data-playing-status
                className="no-print flex items-center justify-between gap-3 border-b border-stone-200/80 bg-amber-700/[0.06] px-4 py-2 sm:px-8"
              >
                <p
                  role="status"
                  className="flex min-w-0 items-center gap-2 text-[13px] tracking-wider text-amber-900"
                >
                  <span
                    aria-hidden
                    className="inline-block h-2 w-2 shrink-0 animate-pulse rounded-full bg-[var(--vermillion)] motion-reduce:animate-none"
                  />
                  <span className="truncate">
                    正在播放
                    {scoreTitle ? `《${scoreTitle}》` : ""}
                  </span>
                  <span aria-hidden className="shrink-0 text-stone-500">
                    第 {(playingIndex ?? 0) + 1} / {score.length} 音
                  </span>
                </p>
                <button
                  type="button"
                  onClick={handleStop}
                  aria-label="停止播放（谱面区）"
                  className="min-h-[36px] shrink-0 rounded-lg border border-amber-800/40 px-3 text-[13px] tracking-[0.1em] text-amber-900 transition-colors hover:bg-amber-700/10"
                >
                  ■ 停止
                </button>
              </div>
            )}
            <div
              id="score-area"
              ref={exportRef}
              className={score.length === 0 ? "" : "px-4 py-6 sm:px-8 sm:py-8"}
            >
              {/*
               * 谱头与后记只在纸上出现（`hidden print:flex`）：
               * 明代琴谱的六段式头尾三段，屏幕上的编辑器已经逐项显示，
               * 而 `#score-area` 又是 PNG / SVG 的截图根——排进去会把「谱面」
               * 变成「一张带说明的图」。打印 / 导出 PDF 才是它们该在的地方。
               */}
              {score.length > 0 && (
                <ScorePrintHead
                  title={scoreTitle}
                  alias={scoreMeta.alias}
                  tuning={tuningLabel}
                  annotation={scoreMeta.annotation}
                />
              )}
              <ScoreView
                notes={score}
                beatsPerBar={beatsPerBar}
                layout={layoutPref.layout}
                density={layoutPref.density}
                onRemove={handleRemove}
                onEdit={handleEdit}
                onSeekLyric={handleSeekLyric}
                onChangeDuration={handleChangeDuration}
                editingIndex={editingIndex}
                playingIndex={playingIndex ?? followHighlight}
                printHeadings={printHeadings}
              />
              {score.length > 0 && (
                <ScorePrintPostscript postscript={scoreMeta.postscript} />
              )}
              {score.length > 0 && (
                <ExportFooter title={scoreTitle} tuning={tuningLabel} />
              )}
            </div>

            {/*
             * 空谱 = 首屏看到的一张**成品**，而不是一张空纸。
             *
             * 2026-11-29：此前这里写「暂无音符 · 载入示例」，上面另有一张
             * 「先听一首 / 开始打谱」的引导卡，两张卡都在教同一件事，
             * 还各自带一组示例入口——同一功能两份入口，正是「一屏很吵」的来源。
             *
             * 2026-12-03：再往前一步。上一版把这里削成了一句话 + 拆字标本，
             * 纸说「我很空」，用户就真的觉得它空。现在直接摆一首真谱（只读），
             * 解释全收进下面那个折叠：先看成品，想深入再展开。
             *
             * ⚠ `#score-area` 是导出截图的根。样品是**别人的谱**，不是这张纸上的内容，
             * 所以它必须长在 `#score-area` **外面**——否则空谱导出会导出一首《沧海一声笑》。
             * `no-print` 同理：打印稿上不该多一首没人选的曲子。
             */}
            {score.length === 0 && (
              <div className="no-print px-4 py-4 sm:px-8">
                {/*
                 * 首屏摆成品，不摆空纸（2026-12-03）。
                 *
                 * 三件事必须同时成立，否则就成了假广告：
                 *   1. 数据是 `EXAMPLE_SCORES` 里那一首，不是另抄一份；
                 *   2. 渲染走 `ScoreView`，与真谱同一条路径（字体 GSUB + SVG 降级）；
                 *   3. 它**不是**你的谱：一个回调都不传 → 只读；`inert` 退出焦点序列。
                 *      所以导出、撤销、草稿、草就公开——全都不碰它。
                 *
                 * `aria-hidden` 是为了读屏：8 个孤立的「散・丕・七」对盲用户是噪声，
                 * 真正有用的是一句「示例曲谱《沧海一声笑》，全散音」，下面用 sr-only 给。
                 */}
                {DEMO_SCORE && (
                  <>
                    <p className="text-center text-[12px] tracking-wider text-stone-400">
                      示例 ·《{DEMO_SCORE.title}》
                    </p>
                    <div inert aria-hidden className="mt-1.5">
                      {/*
                       * 用「等宽小节」而不是默认的自然流式：样品只有两小节，
                       * 自然流式会把八个字挤在左边一半，右半张纸空着——
                       * 远看像没排完稿。等宽档让两小节各占一半、音符在节内均摊，
                       * 右边缘对齐纸边，才像一张排完的谱。
                       */}
                      <ScoreView
                        notes={DEMO_SCORE.notes}
                        beatsPerBar={4}
                        layout="equal"
                        editingIndex={null}
                        showNoteIndex={false}
                      />
                    </div>
                    <p className="sr-only">
                      示例曲谱《{DEMO_SCORE.title}》，共{" "}
                      {DEMO_SCORE.notes.length} 个谱字。
                    </p>
                  </>
                )}
                {/*
                 * 两个按钮在手机上并排：竖着排要多吃 54px，而这两个字都短
                 */}
                <div className="mx-auto mt-5 flex max-w-sm flex-row border-t border-stone-200/80 pt-5">
                  <button
                    type="button"
                    onClick={handleListenExample}
                    className="ty-cta-primary min-h-[50px] flex-1 rounded-full px-4 text-[15px]"
                  >
                    先听一首
                  </button>
                </div>

                {/*
                 * 「示例」一行三个按钮已删（2026-12-03）。
                 *
                 * 屏幕下 100px 处工具栏里就有一个「示例」下拉，里面例曲更多；
                 * 同一张纸上两份示例入口，是「同一功能两个入口」的教科书案例。
                 * 而且它紧跟在两个主按钮后面，把「先听一首」的优势稀释成
                 * 「四个入口里挑一个」。现在示例只在工具栏那一个地方。
                 */}
                {/*
                 * 「一个方块怎么读」改收进折叠（2026-12-03）。
                 *
                 * 拆字标本上一版是常驻的，占 200～240px。它讲得对，但它是**解释**，
                 * 而首屏该摆的是**成品**——现在上面已经有 8 个真谱字了。
                 * 想深入的人点这一行展开，不想看的人永远不会见到。
                 *
                 * 那句「敲一个 1 就有 7 处能弹出它」必须留在 DOM 里且原样：
                 * `scripts/verify-public-numbers.mjs` 直接跑 WASM 复核这个数
                 * （134 是全物理位置 → 34 是音级筛 → 7 是音高筛，见台账 L-019 / L-037）。
                 */}
                <details className="mx-auto mt-4 max-w-md text-left">
                  <summary className="cursor-pointer select-none text-[13px] tracking-wider text-stone-400">
                    第一次用？看这几行
                  </summary>
                  <div className="mt-3 border-t border-stone-200/80 pt-3">
                    <p className="mb-3 text-[13px] leading-relaxed tracking-wider text-stone-500">
                      古琴谱记的不是音高，是
                      <strong className="font-semibold text-stone-700">
                        动作
                      </strong>
                      ——同一个八度里，敲一个「1」就有 7
                      处能弹出它。一个音写四个部件：
                    </p>
                    <JianziAnatomy />
                  </div>
                  <ul className="mt-3 space-y-1.5 text-[13px] leading-relaxed text-stone-500">
                    <li>
                      ·
                      想先听：点「先听一首」，听听减字谱能变成什么声音（合成音，听的是音高与节奏，不是演奏录音）
                    </li>
                    <li>
                      ·
                      想自己打：点「开始打谱」跳到录入框，在框里打缩写（如
                      g4）或汉字（如大九勾四），回车就出一个字；想用鼠标点选部件，展开录入框下方的「按部件点选」
                    </li>
                    <li>
                      ·
                      整段简谱录入、查音位、调音、练琴记录：用顶部导航进对应页面
                    </li>
                    <li>
                      ·
                      关于「打谱」：琴人说的打谱，是对着古谱考订版本、定节奏句读，最后得到一个定本；
                      这里是帮你把这件事做得快一点（不用纸笔、随时能听能改），
                      <strong className="font-semibold">不替你做判断</strong>
                      ，也不是记谱排版软件
                    </li>
                  </ul>
                </details>
              </div>
            )}
            {/*
             * 工具栏始终显示，但**内容随有没有谱变化**。
             *
             * 2026-11-29 实测：空谱时这块 143px，里面「撤销 / 重做 / 标题 /
             * 发布」全是灰的，只有「加载」与「示例」有用。而首次用户恰恰
             * 需要「加载」——他可能已经有一首存在社区或本机了。
             *
             * 第一版我整块隐藏，7 条测试当场红：它们都在空谱时点「加载曲谱」。
             * **隐藏了一个唯一有用的入口，去省一个禁用按钮的高度**，是错的。
             * 现在改成组件内按 `hasNotes` 分别渲染（见 save-load-toolbar.tsx）。
             */}
            <div className="no-print border-t border-stone-200/80 px-4 py-3 sm:px-8">
              <SaveLoadToolbar
                title={scoreTitle}
                storageMode={storageMode}
                localOnly={currentIsLocal}
                onTitleChange={setScoreTitle}
                onTitleBlur={() => commitScoreTitle(scoreTitle)}
                onSave={handleSave}
                onLoad={openLoadDialog}
                onShare={handleShareScore}
                canShare={
                  storageMode === "server" &&
                  currentScoreId !== null &&
                  !currentIsLocal
                }
                onExportPng={exportPng}
                onExportSvg={exportSvg}
                onExportText={exportText}
                onExportStructured={exportStructured}
                onExportWav={exportWav}
                onExportMidi={exportMidi}
                onExportPdf={exportPdf}
                isExportingAudio={isExportingAudio}
                examples={EXAMPLE_SCORES}
                onLoadExample={handleLoadExample}
                hasNotes={score.length > 0}
                isDirty={isDirty}
                saveStatus={saveStatus}
                isExporting={isExporting}
                enginePending={enginePending}
                canUndo={canUndo}
                canRedo={canRedo}
                onUndo={undo}
                onRedo={redo}
              />
            </div>
            {/*
             * 旋律法与徽分检查（只警告、不改谱）：长在谱面卡内、工具栏之下，
             * 因为它审的就是上面这张谱；空谱时面板自己不渲染。
             * 不进 #score-area——检查结论不是谱面内容，不该被导出截图带走。
             */}
            {/*
             * 跟弹动态谱：琴面弦徽 + 当前指法 + 简谱/减字条同步高亮，
             * 速度与演奏控制台共用 bpm。不进 #score-area。
             */}
            <FollowScorePanel
              notes={score}
              bpm={bpm}
              onBpmChange={setBpm}
              beatsPerBar={beatsPerBar}
              playingIndex={playingIndex ?? followHighlight}
              isPlaying={isPlaying}
              onPlay={handlePlay}
              onStop={handleStop}
              wasmReady={wasmState === "ready"}
            />
            <MelodyHuifenPanel
              notes={score}
              tuning={tuning}
              editingIndex={editingIndex}
              wasmReady={wasmState === "ready"}
            />
            {/*
             * 四行对齐 / 三行对照（五线/简谱/减字/TAB；三行带泛按散、
             * 拍号变化与出处标注）：默认折叠，长在旋律法面板之下，
             * 同样不进 #score-area。推不出显示「—」+回溯下一步，不猜。
             */}
            <AlignedRowsPanel
              notes={score}
              tuningId={tuning}
              beatsPerBar={beatsPerBar}
              wasmReady={wasmState === "ready"}
              playingIndex={playingIndex ?? followHighlight}
              editingIndex={editingIndex}
              title={scoreTitle}
            />
            {/*
             * 联袂候选确认：导入的谱落到工作台后，形状对得上的联袂
             * 先摆出来等确认，只给候选、不自动成组（ADR-0004）。
             * 确认走 commitScore 进撤销栈；拒绝只藏候选、不改谱。
             * 同样不进 #score-area。
             */}
            <LianmeiCandidatePanel
              notes={score}
              tuning={tuning}
              concertPitch={concertPitch}
              wasmReady={wasmState === "ready"}
              onConfirm={(candidate) =>
                commitScore((prev) => confirmLianmeiCandidate(prev, candidate))
              }
            />
            {/*
             * 谱面批注：打谱体悟挂谱字，key 按曲名切本地保存桶。
             * 同样不进 #score-area——批注随 Markdown 导出，不进截图。
             */}
            <AnnotationPanel
              key={scoreTitle}
              noteCount={score.length}
              title={scoreTitle}
              editingIndex={editingIndex}
              wasmReady={wasmState === "ready"}
            />
            {/* 打谱日志：记整轮取舍，与挂谱字的批注互补；不进截图。 */}
            <DapuLogPanel title={scoreTitle} />
          </div>

          {/* 2026-11-28：「只想记一个字」引导已移除。它和主路径平排在首屏，
          两个入口同重量，正是「一页塞满功能」的来源。敲单字的能力仍在键盘区，
          需要图 / 矢量直接用工具栏的导出按钮，不必再放一张引导卡。 */}

          <div className="ty-section-head mt-14 sm:mt-20">
            <span className="ty-section-no" aria-hidden>
              贰
            </span>
            <h2>录入减字</h2>
            <span className="ty-section-rule" aria-hidden />
            <span className="ty-section-en" aria-hidden>
              INPUT
            </span>
          </div>
          {/* ── 主卡片 —— 宣纸质感 ── */}
          <div
            id="keyboard-area"
            className="no-print ty-panel ty-paper w-full overflow-hidden rounded-[1.75rem] border border-amber-700/20 bg-[var(--paper)]/95"
          >
            {/* 卡片顶部装饰线（朱砂色） */}
            <div className="ty-panel-accent" />

            <div className="p-5 sm:p-7">
              {editingIndex !== null && (
                <div className="mb-3">
                  <div className="flex items-center justify-between">
                    <p className="text-[10px] tracking-wider text-amber-600/60">
                      正在编辑第 {editingIndex + 1} 音 · 确认后更新
                    </p>
                    <button
                      onClick={() => setEditingIndex(null)}
                      className="text-[10px] tracking-wider text-stone-400 hover:text-stone-600 transition-colors underline underline-offset-2"
                    >
                      取消编辑
                    </button>
                  </div>

                  {/*
                   * 联袂收进「与后一音」折叠（2026-12-03）。
                   *
                   * 五个按键常驻在编辑头里，等于每改一个音都先把五种联袂看一遍。
                   * 而绝大多数音并不联袂——标题里直接写「未组」，不展开也知道现状。
                   */}
                  {editingIndex + 1 < score.length && (
                    <details className="mt-2">
                      <summary className="flex cursor-pointer select-none flex-wrap items-center gap-1.5 text-[9px] tracking-wider text-rose-700/70">
                        与后一音联袂
                        <span className="text-rose-700/50">
                          {score[editingIndex].lianmei
                            ? `· 已组（${score[editingIndex].lianmei?.kind ?? ""}）`
                            : "· 未组"}
                        </span>
                      </summary>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {LIANMEI_OPTIONS.map((o) => {
                          const linked = score[editingIndex].lianmei;
                          const isThisHead =
                            linked?.kind === o.kind &&
                            linked.headId === score[editingIndex].id;
                          const fits =
                            lianmeiRelationInfo &&
                            relationFits(o.kind, lianmeiRelationInfo.relation);
                          return (
                            <button
                              key={o.kind}
                              onClick={() => handleLinkLianmei(o.kind)}
                              aria-pressed={isThisHead}
                              title={o.hint}
                              className={`px-2 py-1 min-h-[32px] text-[10px] tracking-wider rounded border transition-all ${
                                isThisHead
                                  ? "border-rose-500/60 bg-rose-100 text-rose-800"
                                  : fits
                                    ? "border-rose-400/30 text-rose-700/70 hover:border-rose-500/60"
                                    : "border-stone-400/30 text-stone-400"
                              }`}
                            >
                              {o.kind}
                            </button>
                          );
                        })}
                        {score[editingIndex].lianmei && (
                          <button
                            onClick={handleClearLianmei}
                            className="px-2 py-1 min-h-[32px] text-[10px] tracking-wider rounded border border-stone-400/30 text-stone-500 hover:text-stone-700 transition-all"
                          >
                            解组
                          </button>
                        )}
                      </div>
                    </details>
                  )}
                  {/*
                   * 分段（六段式的第五段）。
                   *
                   * 只在这一音上写「起一段」与段名——段号（一、二、三）不存，
                   * 它是顺序的结果：存下来，删掉前面一段就会与位置打架。
                   * 收成一行，因为绝大多数音并不起段。
                   */}
                  <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <label className="flex min-h-[32px] cursor-pointer items-center gap-1.5 text-[10px] tracking-wider text-amber-700/70">
                      <input
                        type="checkbox"
                        checked={Boolean(score[editingIndex].section)}
                        onChange={(e) => handleToggleSection(e.target.checked)}
                        className="h-3.5 w-3.5 accent-amber-700"
                      />
                      此音起一段
                    </label>
                    {score[editingIndex].section && (
                      <input
                        value={score[editingIndex].section?.title ?? ""}
                        onChange={(e) =>
                          handleSectionTitleChange(e.target.value)
                        }
                        onBlur={() => commitScore((prev) => prev)}
                        maxLength={SECTION_TITLE_MAX}
                        placeholder="小标题（可空，如「引子」）"
                        aria-label="本段小标题"
                        className="w-44 rounded border border-amber-700/30 bg-transparent px-2 py-1 text-[11px] leading-relaxed text-amber-900/80 outline-none placeholder:text-amber-600/50 focus:border-amber-600/50"
                      />
                    )}
                  </div>
                  {lianmeiRelationInfo && (
                    <p
                      data-lianmei-relation
                      className={`mt-1 text-[9px] tracking-wider ${
                        lianmeiRelationInfo.relation === "不合"
                          ? "text-rose-700/80"
                          : "text-emerald-800/70"
                      }`}
                    >
                      {lianmeiRelationInfo.description}
                    </p>
                  )}
                </div>
              )}
              {/*
               * 录入方式不再在这一页重复挂一份。
               *
               * 2026-11-28：原先这里塞了「简谱转减字」和「减字码入谱」两个完整录入器，
               * 与 `/translate` 页是同一套组件——同一功能两份入口、两份状态，
               * 主页因此变成「十二件事挤一屏」。现在这里只留一句指路，
               * 录入在独立页做完后经 `workbench-bridge` 带回（该链路早已存在）。
               */}
              <ImeKeyboard
                defaultNote={
                  editingIndex !== null ? score[editingIndex] : undefined
                }
                onAppend={handleAppend}
                onDropJianzi={handleDropJianzi}
                boardSeed={boardSeed}
              />
              <details className="mt-3 border-t border-stone-200/70 pt-3">
                <summary className="cursor-pointer select-none text-[12px] tracking-wider text-amber-800">
                  琴面联动 · 点弦定徽填入录入区，选中谱字琴面高亮
                </summary>
                <div className="mt-2">
                  <QinBoard
                    highlight={boardHighlight}
                    onPick={(dot) =>
                      setBoardSeed((prev) => ({
                        revision: (prev?.revision ?? 0) + 1,
                        state: {
                          toneType: dot.kind,
                          rhythmMode: null,
                          leftFinger: dot.kind === "散" ? null : "大",
                          hui:
                            dot.hui == null
                              ? null
                              : ["一","二","三","四","五","六","七","八","九","十","十一","十二","十三"][dot.hui - 1],
                          fen: null,
                          slide: null,
                          rightAction: "挑",
                          stringNumber: dot.stringNumber,
                        },
                      }))
                    }
                  />
                </div>
              </details>
              {/*
               * 指路从卡顶搬到卡底（2026-12-03）。
               *
               * 原先这行小字在输入框**上面**：打开主工作区，第一行字是「整段简谱
               * 可以在另一页录完带回」——把人往别处赶，再才轮到「音色」与输入框。
               * 它讲的是另一条路，就不该挡在主路门口。
               *
               * 现在放到键盘组件之后：先把该做的做完，再告诉你还有一条捷径。
               * `editingIndex === null` 时才显示——正在改某一个音时，不推另一条流水线。
               */}
              {editingIndex === null && (
                <p className="mt-3 border-t border-stone-200/70 pt-3 text-[12px] leading-relaxed tracking-wider text-stone-500">
                  整段简谱可以在{" "}
                  <Link
                    href="/translate"
                    className="text-amber-800 underline underline-offset-2 hover:text-amber-950"
                  >
                    简谱转减字
                  </Link>{" "}
                  页录完带回
                </p>
              )}{" "}
            </div>
          </div>

          <div className="w-full min-w-0 flex flex-col items-stretch">
            {/*
             * 演奏控制台默认收起（2026-11-28）。
             *
             * 速度/拍号/定弦/基准音是「调过一次就不再动」的设置，却常驻在首屏，
             * 把真正高频的播放键挤在一堆滑杆中间。收起后首屏只留「播放 / 节拍」
             * 一行，需要调的时候再展开。`<details>` 而不是自绘折叠：键盘与读屏
             * 的展开语义浏览器已经处理好。
             */}
            <div className="ty-section-head mt-14 sm:mt-20">
              <span className="ty-section-no" aria-hidden>
                叁
              </span>
              <h2>演奏控制台</h2>
              <span className="ty-section-rule" aria-hidden />
              <span className="ty-section-en" aria-hidden>
                PLAY
              </span>
            </div>
            <div
              id="sec-console"
              className="ty-card-dark no-print w-full px-5 py-5 sm:px-7"
            >
              {/*
               * 「演奏控制台 / 速度 · 节拍 · 定弦 · 基准音」两行标题每屏每屏交一次税，
               * 而它说的是右边那些控件自己会说的话（2026-12-03 收成一条播放条）。
               * 标题保留 `sr-only`：页面大纲与 `page-panels` 要按名字找得到它。
               */}
              {/* ── 播放 / 节拍：高频操作常驻；当前状态用一行读数回报 ── */}
              <div className="no-print flex flex-wrap items-center gap-2">
                <button
                  onClick={isPlaying ? handleStop : handlePlay}
                  disabled={score.length === 0}
                  aria-label={isPlaying ? "停止播放" : "播放"}
                  title={
                    score.length === 0
                      ? "先敲一个音，或点上方「先听一首」载入示例曲，才能播放"
                      : "空格键播放 / 停止"
                  }
                  className="ty-cta-primary min-h-[46px] rounded-full px-7 text-[14px] disabled:opacity-40"
                >
                  {isPlaying ? "■ 停止" : "▶ 播放"}
                </button>
                <button
                  onClick={toggleMetronome}
                  aria-label={metronomeRunning ? "停止节拍器" : "启动节拍器"}
                  aria-pressed={metronomeRunning}
                  className={`min-h-[44px] rounded-lg border px-3 text-[14px] tracking-wider transition-all ${
                    metronomeRunning
                      ? "border-amber-600/60 bg-amber-800/30 text-amber-100"
                      : "border-amber-700/30 text-[var(--ty-aux)] hover:border-amber-600/50 hover:text-amber-100"
                  }`}
                >
                  {metronomeRunning ? "■ 节拍中" : "节拍"}
                </button>
                {/*
                 * 一行读数：拍号 / 速度 / 定弦。
                 * 本来这是三个控件 + 一个下拉；把它们摆成一句话，不调就能读到现状，
                 * 要调再去下面的「设置」。
                 */}
                <span className="text-[13px] tracking-wider text-[var(--ty-aux)]">
                  {beatsPerBar}/4 · ♩{bpm} · {tuningLabel}
                </span>
              </div>

              {/* ── 拍点高亮（节拍器/联动播放时显示，重拍为朱砂色） ── */}
              {metronomeRunning && (
                <div
                  data-beat-dots
                  className="no-print mb-2 flex w-full items-center justify-start gap-2"
                  aria-hidden
                >
                  {Array.from({ length: beatsPerBar }, (_, i) => {
                    const active = currentBeat === i;
                    const isDown = i === 0;
                    return (
                      <span
                        key={i}
                        className={`inline-block rounded-full transition-all duration-100 ${
                          active
                            ? isDown
                              ? "w-3.5 h-3.5 bg-[var(--vermillion)] shadow-[0_0_10px_var(--vermillion)]"
                              : "w-3 h-3 bg-amber-300 shadow-[0_0_6px_var(--vermillion)]"
                            : "w-3 h-3 bg-amber-700/30"
                        }`}
                      />
                    );
                  })}
                </div>
              )}

              <details className="mt-1">
                <summary className="cursor-pointer select-none text-[13px] tracking-wider text-[var(--ty-aux)]">
                  设置：拍号 · 节拍联动 · 速度 · 定弦 · 基准音
                </summary>
                <div className="ty-console mt-3">
                  {/* ── 拍号 / 播放带节拍：调一次就不动，从播放条搬进来 ── */}
                  <div className="no-print w-full flex flex-wrap items-center gap-3 py-1.5">
                    <span className="text-[10px] tracking-wider text-amber-600/50 whitespace-nowrap">
                      拍号
                    </span>
                    <select
                      value={beatsPerBar}
                      onChange={(e) =>
                        setBeatsPerBar(parseInt(e.target.value, 10))
                      }
                      aria-label="拍号"
                      className="px-2 py-1 min-h-[36px] rounded border border-amber-700/20 bg-transparent text-[10px] tracking-wider text-amber-100/70 outline-none focus:border-amber-600/50"
                    >
                      <option value={3}>3/4</option>
                      <option value={4}>4/4</option>
                      <option value={6}>6/8</option>
                    </select>
                    <label className="flex cursor-pointer select-none items-center gap-1.5 text-[10px] tracking-wider text-amber-600/50">
                      <input
                        type="checkbox"
                        checked={linkMetronome}
                        onChange={(e) => setLinkMetronome(e.target.checked)}
                        className="accent-amber-600"
                        aria-label="播放时联动节拍器"
                      />
                      播放带节拍
                    </label>
                  </div>

                  {/* 导出选项（仅在有音符时显示） */}
                  {score.length > 0 && (
                    <div className="no-print w-full flex flex-wrap items-center justify-end gap-3">
                      <label className="flex items-center gap-1.5 text-[10px] tracking-wider text-amber-600/50 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={exportWithCountIn}
                          onChange={(e) =>
                            setExportWithCountIn(e.target.checked)
                          }
                          aria-label="导出音频时包含 2 小节预备拍"
                          className="accent-amber-600"
                        />
                        导出音频含预备拍
                      </label>
                    </div>
                  )}

                  {/* ── 速度（BPM）调节 ── */}
                  <div className="no-print w-full flex items-center gap-3 py-1.5">
                    <span className="text-[10px] tracking-wider text-amber-600/50 whitespace-nowrap">
                      速度 {bpm} BPM
                    </span>
                    <input
                      type="range"
                      min={40}
                      max={200}
                      step={1}
                      value={bpm}
                      onChange={(e) => setBpm(parseInt(e.target.value, 10))}
                      aria-label="播放速度（BPM）"
                      className="flex-1 accent-amber-600 h-2"
                    />
                  </div>

                  {/* ── 定弦（调式）：七根空弦各自的音高。同一组减字换定弦就换音高，
             所以它跟基准音是两个独立维度：定弦定弦间音程，基准音定整体高低。 ── */}
                  <div className="no-print mt-1 w-full flex items-center gap-3 py-1.5">
                    <span className="text-[10px] tracking-wider text-amber-600/50 whitespace-nowrap">
                      定弦
                    </span>
                    <select
                      value={tuning}
                      onChange={(e) => setTuning(e.target.value as TuningId)}
                      aria-label="定弦（调式）"
                      title={`${getTuningById(tuning).hint}\n切换只影响之后录入时按哪种定弦反推音高；已录入音符的简谱不会被改写。保存时随谱一起存。`}
                      className="px-2 py-1 min-h-[44px] text-[10px] tracking-wider rounded border border-amber-700/20 bg-transparent text-amber-100/70 outline-none focus:border-amber-600/50"
                    >
                      {TUNINGS.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                    <span className="flex-1 truncate text-[10px] tracking-wider text-amber-600/40">
                      {getTuningById(tuning).alias}
                    </span>
                  </div>

                  {/* ── 基准音（A4）调节：古琴常整床偏低，按自己琴上的实际音高设 ── */}
                  <div className="no-print mt-1 w-full flex items-center gap-3 py-1.5">
                    <span className="text-[10px] tracking-wider text-amber-600/50 whitespace-nowrap">
                      基准音 {concertPitch} Hz
                    </span>
                    <input
                      type="range"
                      min={CONCERT_PITCH_MIN}
                      max={CONCERT_PITCH_MAX}
                      step={1}
                      value={concertPitch}
                      onChange={(e) =>
                        setConcertPitch(parseInt(e.target.value, 10))
                      }
                      aria-label="基准音（A4 频率 Hz）"
                      className="flex-1 accent-amber-600 h-2"
                    />
                    <button
                      onClick={() => setConcertPitch(CONCERT_PITCH_DEFAULT)}
                      disabled={concertPitch === CONCERT_PITCH_DEFAULT}
                      className="shrink-0 rounded border border-amber-700/25 px-2 py-0.5 text-[10px] tracking-wider text-amber-700/60 transition-colors hover:text-amber-900 disabled:opacity-30 disabled:hover:text-amber-700/60"
                      title={
                        concertPitch === CONCERT_PITCH_DEFAULT
                          ? "当前已是标准音高 A4=440"
                          : "回到标准音高 A4=440"
                      }
                    >
                      标准
                    </button>
                  </div>

                  {/*
                    ── 题跋：别名 / 解题 / 后记 ──

                    这三段是明代琴谱「六段式」里长在谱头谱尾的字：标题 → 别名 →
                    所用调 → 琴操解题 → 曲谱 → 后记。它们是**谱面的题跋**，
                    不是「备注」：别人的名字、编谱者对这首曲子的交代，本来就在这里。

                    取舍：
                    - 只进文本导出。图片是谱面本身，音频是声，都没地方放一段解题。
                    - 写完多年不动，所以跟「设置」一起收起，不占首屏。
                    - 与标题一样**逐字不进撤销栈**（每键一帧会把五十帧冲光）；
                      载入 / 恢复草稿走 commitMeta，那些是换谱，本来就该可撤。
                  */}
                  <div className="no-print mt-2 w-full border-t border-amber-700/15 pt-3">
                    <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <span className="text-[10px] tracking-wider text-amber-600/50 whitespace-nowrap">
                        题跋
                      </span>
                      <span className="text-[10px] leading-relaxed text-amber-600/60">
                        印在导出的文本谱与打印稿上：别名、解题在谱头，后记在谱尾
                      </span>
                    </div>
                    <div className="flex flex-col gap-2">
                      <input
                        value={scoreMeta.alias ?? ""}
                        onChange={(e) =>
                          setScoreMeta({ ...scoreMeta, alias: e.target.value })
                        }
                        maxLength={META_ALIAS_MAX}
                        placeholder="别名：别的谱本里还叫什么（如「七十二滚拂」）"
                        aria-label="别名"
                        className="w-full rounded border border-amber-700/30 bg-transparent px-2 py-1.5 text-[12px] leading-relaxed text-amber-100/80 outline-none placeholder:text-amber-600/35 focus:border-amber-600/50"
                      />
                      <textarea
                        value={scoreMeta.annotation ?? ""}
                        onChange={(e) =>
                          setScoreMeta({
                            ...scoreMeta,
                            annotation: e.target.value,
                          })
                        }
                        maxLength={META_PROSE_MAX}
                        rows={2}
                        placeholder="解题：这首曲子是什么、据哪个谱本、为何这样处理"
                        aria-label="解题"
                        className="w-full resize-y rounded border border-amber-700/30 bg-transparent px-2 py-1.5 text-[12px] leading-relaxed text-amber-100/80 outline-none placeholder:text-amber-600/35 focus:border-amber-600/50"
                      />
                      <textarea
                        value={scoreMeta.postscript ?? ""}
                        onChange={(e) =>
                          setScoreMeta({
                            ...scoreMeta,
                            postscript: e.target.value,
                          })
                        }
                        maxLength={META_PROSE_MAX}
                        rows={2}
                        placeholder="后记：打谱的体会与版本交代"
                        aria-label="后记"
                        className="w-full resize-y rounded border border-amber-700/30 bg-transparent px-2 py-1.5 text-[12px] leading-relaxed text-amber-100/80 outline-none placeholder:text-amber-600/35 focus:border-amber-600/50"
                      />
                    </div>
                  </div>
                </div>
              </details>
            </div>

            {/*
             * 慢练与跟弹默认收起（2026-11-28）。
             *
             * 它只在「已经有谱、要开始练」时才用得上；空谱时把一整块分句按钮
             * 铺在页面上，对第一次打开的人只是噪声。折叠后首屏干净，
             * 会练琴的人多点一下就能展开，且状态（句号、档位、进度）都在。
             */}
            <details
              id="sec-practice"
              className="ty-card-dark no-print mt-6 w-full px-5 py-5 sm:px-7"
            >
              <summary className="flex cursor-pointer list-none items-center gap-2">
                <h2 className="ty-section-title">慢练与跟弹</h2>
                <span className="ty-section-sub">
                  逐句慢练 · 听你弹得准不准
                </span>
              </summary>
              <div className="mt-3">
                {/* ── 逐句慢练：按气口切出来的句，点一句就连弹三遍 ── */}
                <PhrasePractice
                  phrases={scorePhrases}
                  bpm={bpm}
                  tempo={practiceTempo}
                  activeIndex={activePracticeIndex}
                  joinTo={activeJoinTo}
                  joinedTempo={
                    activeJoinTo !== null
                      ? (activePractice?.tempo ?? null)
                      : null
                  }
                  selectedIndex={practiceIndex}
                  pass={practicePass}
                  repeat={activePractice?.repeat ?? PRACTICE_REPEATS}
                  progress={phraseProgress}
                  onTempoChange={setPracticeTempo}
                  onStart={practicePhrase}
                  onStop={stopPractice}
                  onJoin={practiceJoin}
                />

                {/* ── 跟弹判定：关掉参考音，只听你弹得准不准 ── */}
                <FollowPlayPanel
                  notes={score}
                  phrase={
                    practiceIndex !== null
                      ? scorePhrases[practiceIndex]
                      : undefined
                  }
                  bpm={bpm}
                  tempo={practiceTempo}
                  concertPitch={concertPitch}
                  tuning={tuning}
                  onBeforeStart={handleFollowBeforeStart}
                  onPass={handleFollowPass}
                  onLog={handleFollowLog}
                  onHighlight={setFollowHighlight}
                />
              </div>
            </details>

            {/* 2026-11-28：社区后端设置搬到 /settings。这里只保留加载对话框（打谱的一部分）。 */}

            {/* ── 加载对话框 ── */}
            <LoadDialog
              key={showLoadDialog ? "load-open" : "load-closed"}
              open={showLoadDialog}
              onClose={() => setShowLoadDialog(false)}
              tabs={loadTabs}
              onLoad={handleLoadScore}
              onDelete={handleDeleteScore}
              onClaim={handleClaimScore}
              // 与星标同理：举报接口要求登录，未登录就别画一个点了必然 401 的按钮
              onReport={getCurrentUserId() ? handleReportScore : undefined}
              onMigrate={handleMigrateLocalToCommunity}
              migrating={migrating}
              migrateMsg={migrateMsg}
              favoriteIds={favoriteIds}
              // 未登录不传回调 = 对话框不画星标。收藏接口要求登录态，
              // 画一个点了必然 401 的星星，比不画更让人怀疑功能坏了。
              onToggleFavorite={
                getCurrentUserId() ? handleToggleFavorite : undefined
              }
              onCommunitySortChange={handleCommunitySortChange}
              onCommunityFilterChange={handleCommunityFilterChange}
            />
          </div>
        </main>

        <SiteFooter />
        <BackToTop />
      </div>
    </>
  );
}
