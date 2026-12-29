/**
 * 客户端门面 —— UI 与「绑定层」之间唯一的接触面。
 *
 * ## 为什么需要这一层
 *
 * 领域逻辑现在有两个执行出口：浏览器内 WASM（`@/lib/taiyin-wasm`）与 HTTP
 * （`@/lib/api`）。在这之前，每个组件各自 import 这两个模块：
 * 7 个组件直连 WASM、7 个直连 api。后果是：
 *
 * - 换实现（改函数名、改返回形状、加一次 await）会波及整片 UI；
 * - 组件测试必须知道「WASM 怎么初始化」，被迫写一堆 `vi.mock`；
 * - 同一个能力在「离线可用」与「必须后端」之间怎么降级，散落在每个组件里。
 *
 * 这一层的职责就是把这两件事收拢：**组件只依赖这里的函数签名与类型**，
 * 底下走 WASM 还是 HTTP 由这里决定。
 *
 * ## 设计边界（刻意保持薄）
 *
 * - 这里**不放业务规则**。规则在 Rust（`taiyin-core`）；这里只做搬运与降级。
 * - 不重新发明类型：一律 re-export 领域类型，避免出现「门面类型」与
 *   「领域类型」两套需要同步的东西。
 * - 不做缓存、不做请求合并：那是调用方或数据层的判断，塞进来会让行为难以推理。
 *
 * ## 分层
 *
 * ```text
 * components/*            ← 只 import @/lib/client
 *        │
 * @/lib/client/index.ts   ← 本文件：唯一接触面
 *        │
 *   ┌────┴────┐
 *   ▼         ▼
 * taiyin-wasm  api        ← 绑定层（浏览器 WASM / HTTP）
 *   │         │
 *   └────┬────┘
 *        ▼
 * taiyin-core (Rust)       ← 领域逻辑唯一实现
 * ```
 *
 * 后续把 `page.tsx` 的 23 个 `useState` 拆成若干 hook 时，那些 hook 也只依赖这一层。
 */

// ──────────────────────────────────────────────
// 引擎可用性（组件渲染「引擎装载中 / 失败」提示用）
// ──────────────────────────────────────────────
export {
  getWasmLoadState,
  getWasmLoadError,
  initWasmSync,
  isWasmReady,
  useWasmInit,
  type WasmLoadState,
} from "@/lib/taiyin-wasm";

// ──────────────────────────────────────────────
// 同步 getter（S2）
//
// WASM 已由 WasmBootstrap 在启动时预加载；就绪后纯函数可以同步调用，
// 不必再 await——事件处理与渲染派生里少一个微任务与一处中间态。
// 9 个同步版与各自的 async 版共用同一段 Rust 与同一份后处理，输出逐字节一致。
// 未就绪时它们会抛错（不隐式初始化），所以调用方必须自己看 `isWasmReady()`
// 或 `useWasmInit()` 的 ready 状态——组件里凡是用同步版的，门控都在。
// 之前这里只导出了 encode/decode 两个，其余 7 个业务侧够不着，等于桥接白建。
// ──────────────────────────────────────────────
export {
  translateJianpuToJianziSync,
  translateJianpuSequenceToJianziSync,
  arrangeJianpuSequenceSync,
  splitPhrasesSync,
  getJianziDictionarySync,
  analyzeJianziFrequencySync,
  getJianziVariantGroupsSync,
} from "@/lib/taiyin-wasm";

// ──────────────────────────────────────────────
// 减字编码 / 解码（导出文本谱、整段粘贴回来）
// ──────────────────────────────────────────────
export {
  encodeJianziBatch,
  encodeJianziBatchSync,
  decodeJianziBatch,
  decodeJianziBatchSync,
} from "@/lib/taiyin-wasm";
export type {
  DecodeBatchResult,
  JianziDictEntry,
  FreqResult,
  VariantGroup,
} from "@/lib/jianzi-dictionary-types";

// ──────────────────────────────────────────────
// 简谱 ↔ 减字（翻译、编排、分句）
// ──────────────────────────────────────────────
export {
  translateJianpuToJianzi,
  translateJianpuSequenceToJianzi,
  arrangeJianpuSequence,
  splitPhrases,
  describeArrangement,
  describePhrases,
  type JianpuArrangement,
  type PathStats,
  type PhraseSpan,
} from "@/lib/taiyin-wasm";

// ──────────────────────────────────────────────
// 减字字典 / 字频 / 变体
// ──────────────────────────────────────────────
export {
  getJianziDictionary,
  analyzeJianziFrequency,
  getJianziVariantGroups,
} from "@/lib/taiyin-wasm";

// ──────────────────────────────────────────────
// 旋律法检查 / 徽分分析（只警告、不改谱；caveat 随报告走）
// ──────────────────────────────────────────────
export {
  analyzeMelody,
  analyzeMelodySync,
  analyzeHuifen,
  analyzeHuifenSync,
  type MelodyNoteInput,
  type MelodyRegisterShare,
  type MelodyWarning,
  type MelodyReport,
  type StringMaterial,
  type HuifenQueryInput,
  type TuningConfusionCandidate,
  type HuifenReport,
} from "@/lib/taiyin-wasm";

// ──────────────────────────────────────────────
// 谱面批注（打谱体悟挂谱字；校验/分组/Markdown 在核心 annotation.rs）
// ──────────────────────────────────────────────
export {
  formatAnnotations,
  formatAnnotationsSync,
  type AnnotationKind,
  type ScoreAnnotation,
  type AnnotationReport,
} from "@/lib/taiyin-wasm";

// ──────────────────────────────────────────────
// 联袂指法（成组 / 解组 / 音程判定 / 导入候选识别与确认）
// ──────────────────────────────────────────────
export {
  LIANMEI_OPTIONS,
  normalizeLianmei,
  linkLianmei,
  clearLianmei,
  lianmeiGroups,
  lianmeiRoleAt,
  lianmeiRelation,
  relationFits,
  detectLianmeiCandidates,
  confirmLianmeiCandidate,
  type LianmeiOption,
  type LianmeiGroup,
  type LianmeiRelation,
  type LianmeiCandidate,
} from "@/lib/lianmei";

// ──────────────────────────────────────────────
// 指法字形 → 可读名（点选面板按钮双行标注 / aria-label）
//
// 面板进程只认门面：右手按钮存字形（勹），读音（勾）由这里提供，
// 不为了四个字的映射表在 UI 里复制一份领域数据。
// ──────────────────────────────────────────────
export { createEmptyState, jianziToText, rightActionName } from "@/lib/jianzi";

// ──────────────────────────────────────────────
// 连打输入（键盘盲打录谱）
// ──────────────────────────────────────────────
export {
  parseRapidInput,
  normalizeRapidInput,
  getRapidSlots,
  RAPID_SLOTS_BY_TONE,
  RAPID_SLOT_ORDER,
  RAPID_SLOT_LABEL,
  RAPID_CHEATSHEET,
  type RapidParse,
  type RapidSlot,
  type RapidToken,
} from "@/lib/jianzi-rapid";

// ──────────────────────────────────────────────
// 输入法核心层（单一会话：点选 / 汉字 / 缩写 / 拼音共用一套命令）
//
// 同样用命名空间：`ime.new/apply/candidates/validate/renderPlan/config`
// 是一个契约家族，拆成散装 re-export 会让「少导一个」变成默认结局；
// 类型（ImeSessionSnapshot / ImeCommand / ValidationIssue …）也在里面。
// ──────────────────────────────────────────────
export * as ime from "@/lib/ime";

// ──────────────────────────────────────────────
// 后端能力（只有这部分需要网络）
//
// 导出成命名空间而不是逐项 re-export：后端面很大（曲谱 CRUD、收藏、账号、
// 举报、认领、识别），逐项列会变成一份需要人肉维护的清单。
// 命名空间既保留 `client.api.xxx` 的显式，又不会因为后端加一个函数就漏同步。
// ──────────────────────────────────────────────
export * as api from "@/lib/api";

// 反馈提交要区分「没配后端（状态 0）」与「网络抖了」：前者只能复制报告，
// 后者值得重试。UI 需要拿到错误类型本身，而不是一句字符串。
export { ApiError } from "@/lib/api";
export type { FeedbackPayload } from "@/lib/api";

// UI 需要在「后端连不上」时自行决定降级，所以这两个从绑定层直接暴露：
// 前者判断是否网络故障，后者是本地存储的写入口。
export { isBackendUnreachable } from "@/lib/net-error";
export { localCreateScore } from "@/lib/local-score-store";

// 后端返回形状的类型：UI 渲染列表/表单时要用，且不该为了类型再去 import 绑定层。
export type {
  Score,
  ScoreListItem,
  ScorePage,
  AuthResult,
  ReportResult,
  CandidateSelection,
  SelectCandidatesResponse,
  RecognizeJianziResponse,
  RecognizeSheetCell,
  RecognizeSheetResponse,
} from "@/lib/api";

// ──────────────────────────────────────────────
// 四行对齐（五线 / 简谱 / 减字 / TAB）
//
// 派生在核心 aligned_rows.rs；面板只经门面拿薄壳与类型。
// 引擎未就绪或产物缺导出时薄壳抛错，面板显示原因，不编造。
// ──────────────────────────────────────────────
export {
  formatAlignedRows,
  type AlignedRowsDocument,
  type AlignedColumn,
  type MeterChange,
  type ScoreProvenance,
} from "@/lib/score-export";

// ──────────────────────────────────────────────
// 跟弹动态谱（琴面弦徽 + 简谱/减字同步高亮）
//
// 派生在核心 follow_score.rs；面板只经门面拿薄壳与类型。
// 与跟弹判定（play-along）分工不同：这里「看着跟」，判定「弹完评」。
// ──────────────────────────────────────────────
export {
  buildFollowScore,
  type FollowScoreDocument,
  type FollowCue,
} from "@/lib/follow-score";
