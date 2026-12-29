/**
 * 曲谱 → 纯文本对照谱 —— **薄壳**。
 *
 * 排版在核心：`crates/taiyin-core/src/score_text.rs`（2026-12-01 迁入）。
 *
 * 为什么排版该在核心：四行必须**在小节线处同时断开**，否则「简谱 / 减字 / 歌词」
 * 上下对不齐；结构记号（少息、再作）不在减字四宫格、也不在减字码体系里，
 * 导出时漏挂一次，「导出再读回」就把记号无声吞了。这类规则各端抄一份，
 * 漂移的表现是「看着都对、粘回去对不上」，比报错难查。
 *
 * 本文件只剩两件事：拼 wire、触发下载。
 *
 * ## 引擎未就绪时的行为（有意变化）
 *
 * 迁移前排版是纯 TS，引擎没起来时降级成「不带码的三行」——
 * 但减字那一行会走 `jianziToText` 的降级拼接（`散乚七` 而不是 `散挑七`），
 * 也就是说**降级出来的是一份内容错的文本**，用户还当它是对的存下来。
 * 现在排版本身要引擎，没引擎直接抛错，由导出入口提示失败。
 * 工具栏的导出项在引擎加载期间本来就是禁用的，这条路几乎走不到。
 */
import type { NoteColumn } from "./types";
import { getWasmSync, isWasmReady } from "./taiyin-wasm";

export interface TextExportOptions {
  /** 曲谱标题，会放在文件第一行。 */
  title?: string;
  /** 每小节拍数，用于插入小节线分隔符。 */
  beatsPerBar?: number;
  /**
   * 定弦（显示名，如「蕤宾调 · 紧五弦 · 1=B♭」）。
   *
   * 导出的文本是要拿给别人看的：只给减字不给定弦，对方按自己的默认正调去弹，
   * 紧五弦、慢三弦那几根弦就整体差半个音。所以定弦要跟着标题一起落纸。
   */
  tuning?: string;
  /**
   * 每音的减字码（与 notes 等长，编不出码的位置是 null）。
   *
   * 包松平那套输入法的落点是「每个字都有编码，于是能进任何文本」；
   * 减字那一行离开我们的字体就是一堆生僻字，码这一行却是谁都能看、能照着敲的。
   * 给了就多输出一行编码。
   */
  codes?: (string | null)[];
  /**
   * 给每个码标上时值（`ad9g4:8.`），让导出的文本能被「减字码入谱」原样读回。
   *
   * 光有码没有时值，粘回去就成了一片四分音符——音高对了，曲子还是散了。
   * 所以时值跟着码走；不标时保持旧格式（只有码），原有的对照谱不受影响。
   */
  annotateRhythm?: boolean;
  /**
   * 谱面题跋三项：别名 / 琴操解题 / 后记。
   *
   * 排版在核心（`score_text.rs`），这里只负责搬运：空串或不给 = 不写那一行，
   * 三项全空时输出与原文本逐字节相同（核心有黄金样例守着）。
   */
  alias?: string;
  annotation?: string;
  postscript?: string;
}

/**
 * 将 NoteColumn[] 格式化为纯文本对照谱。
 *
 * 固定两行（简谱、减字），有歌词再加一行歌词，给了码再加一行编码；
 * 小节之间插入 `|` 分隔。四行齐全时就是纸谱上「简谱 / 减字 / 歌词」的对照样式，
 * 多出来的编码行则是给没有装字体的人看的——照着敲就能把字打出来。
 */
export function formatScoreAsText(
  notes: NoteColumn[],
  options: TextExportOptions = {},
): string {
  if (!isWasmReady()) {
    throw new Error("文本排版核心还没加载好，请稍候重试");
  }
  // 只发排版真正用到的字段：`id` / `lianmei` / 时值以外的东西核心一个都不看。
  const payload = {
    notes: notes.map((n) => ({
      jianpuNumber: n.jianpuNumber,
      jianpuOctave: n.jianpuOctave,
      duration: n.duration,
      jianpuDot: n.jianpuDot,
      lyric: n.lyric ?? null,
      jianzi: n.jianzi,
      // 分段：`{title}` 或 null。`{}` 也是有意义的——「有段无题」，只写段号。
      section: n.section ?? null,
    })),
    options: {
      title: options.title ?? null,
      tuning: options.tuning ?? null,
      beatsPerBar: options.beatsPerBar ?? 4,
      codes: options.codes ?? null,
      annotateRhythm: options.annotateRhythm ?? false,
      alias: options.alias ?? null,
      annotation: options.annotation ?? null,
      postscript: options.postscript ?? null,
    },
  };
  // 核心的报错本来就是中文、而且指明第几个音（「第 3 个音：时值名『三十二分』
  // 不在可导出时值的表里」），所以这里不包 try/catch 改写文案——改写成
  // 「文本导出失败」只会把有用的定位信息丢掉。
  return getWasmSync().format_score_text(JSON.stringify(payload));
}

export type StructuredExportOptions = Omit<
  TextExportOptions,
  "codes" | "annotateRhythm"
>;

/**
 * 将 NoteColumn[] 格式化为结构化中间层（JSON）。
 *
 * 核心在 `structured_export.rs`：每音同时带指法、音高节奏、小节与分段，
 * 有损项（`id` / `lianmei`）显式写进 `lossy` 数组，不静默丢。
 * 与文本出口并行，既有出口一个字节都不动。
 */
export function formatScoreAsStructured(
  notes: NoteColumn[],
  options: StructuredExportOptions = {},
): string {
  if (!isWasmReady()) {
    throw new Error("结构化导出核心还没加载好，请稍候重试");
  }
  const payload = {
    notes: notes.map((n) => ({
      jianpuNumber: n.jianpuNumber,
      jianpuOctave: n.jianpuOctave,
      duration: n.duration,
      jianpuDot: n.jianpuDot,
      lyric: n.lyric ?? null,
      jianzi: n.jianzi,
      section: n.section ?? null,
    })),
    options: {
      title: options.title ?? null,
      tuning: options.tuning ?? null,
      beatsPerBar: options.beatsPerBar ?? 4,
      alias: options.alias ?? null,
      annotation: options.annotation ?? null,
      postscript: options.postscript ?? null,
    },
  };
  return getWasmSync().format_score_structured(JSON.stringify(payload));
}

/** 谱面出处四要素（#84）：全是标注不是核验，空字段不编造。 */
export interface ScoreProvenance {
  /** 谱集名。 */
  collection?: string | null;
  /** 版本 / 馆藏。 */
  editionHolder?: string | null;
  /** 卷次 / 页码定位。 */
  locator?: string | null;
  /** 流派 / 打谱人，如「浙派」。 */
  school?: string | null;
}

/** 一处拍号变化：从第 `atIndex` 个音（0 起）起每小节 `beatsPerBar` 拍。 */
export interface MeterChange {
  atIndex: number;
  beatsPerBar: number;
}

export interface AlignedRowsOptions {
  /** 定弦标识（如 `zhengdiao` / `ruibin`），未知定弦核心直接报错。 */
  tuningId?: string;
  beatsPerBar?: number;
  /** 拍号变化标注（#84），非法（越界 / 重复 / 拍数越界）核心整份报错。 */
  meterChanges?: MeterChange[];
  /** 出处标注（#84），核心修剪空字段后回显。 */
  provenance?: ScoreProvenance | null;
}

export interface AlignedColumn {
  index: number;
  bar: number;
  sectionOrdinal: number;
  staff: string | null;
  jianpu: string | null;
  jianpuSource: "score" | "derived" | "rest" | "missing";
  jianzi: string | null;
  tab: string | null;
  /** 泛 / 按 / 散 / 休止 / 未知（#84），未知不猜成按音。 */
  toneMarker: string;
  /** 本列所在小节的每小节拍数（拍号变化后随之变）。 */
  beatsPerBar: number;
  /** 本列是拍号变化的第一音。 */
  meterChange: boolean;
  components: Array<{
    slot: string;
    value: string | null;
    required: boolean;
  }>;
  trace: Array<{
    stage: string;
    status: string;
    detail: string;
    nextAction?: string;
  }>;
  frequencyHz: number | null;
  centsDeviation: number | null;
  readability: number;
  readabilityBand: "clear" | "review" | "hard";
}

export interface AlignedRowsDocument {
  tuningId: string;
  /** 出处标注回显（未标注时缺省，不编造）。 */
  provenance?: ScoreProvenance;
  /** 生效的拍号变化（按 atIndex 升序）。 */
  meterChanges: MeterChange[];
  rows: {
    staff: Array<string | null>;
    jianpu: Array<string | null>;
    jianzi: Array<string | null>;
    tab: Array<string | null>;
    /** 泛 / 按 / 散标记行，与列等长。 */
    toneMarker: string[];
  };
  /** 三行对照（五线 / 简谱 / 减字）：四行的子集视图（#84）。 */
  threeRows: {
    staff: Array<string | null>;
    jianpu: Array<string | null>;
    jianzi: Array<string | null>;
  };
  columns: AlignedColumn[];
  summary: {
    noteCount: number;
    readability: number;
    clear: number;
    review: number;
    hard: number;
    caveat: string;
  };
}

/**
 * 四行对齐视图：五线音名 / 简谱 / 减字 / TAB（弦·徽）同列派生。
 *
 * 核心在 `aligned_rows.rs`：每列带部件清单、五环回溯（部件→指法→弦徽→
 * 定弦→音高）与可读性代理分。推不出音高的格子是 `null` 并指出断环，
 * 不静默猜；可读性分是内部代理指标（见 summary.caveat），不是客观结论。
 */
export function formatAlignedRows(
  notes: NoteColumn[],
  options: AlignedRowsOptions = {},
): AlignedRowsDocument {
  if (!isWasmReady()) {
    throw new Error("四行对齐核心还没加载好，请稍候重试");
  }
  const payload = {
    notes: notes.map((n) => ({
      jianpuNumber: n.jianpuNumber,
      jianpuOctave: n.jianpuOctave,
      duration: n.duration,
      jianpuDot: n.jianpuDot,
      lyric: n.lyric ?? null,
      jianzi: n.jianzi,
      section: n.section ?? null,
    })),
    tuningId: options.tuningId ?? "zhengdiao",
    beatsPerBar: options.beatsPerBar ?? 4,
    meterChanges: options.meterChanges ?? [],
    provenance: options.provenance ?? null,
  };
  const fn = (
    getWasmSync() as unknown as Record<string, unknown>
  ).format_aligned_rows;
  if (typeof fn !== "function") {
    // 提交态 .wasm 产物比源码旧时的诚实降级：说清缺什么，不抛英文 TypeError。
    throw new Error(
      "当前核心产物缺少 format_aligned_rows 导出（.wasm 产物比源码旧，需重建 WASM 后刷新）",
    );
  }
  const raw = JSON.parse(
    (fn as (input: string) => string)(JSON.stringify(payload)),
  ) as Partial<AlignedRowsDocument> & {
    rows: AlignedRowsDocument["rows"] & { tone_marker?: string[] };
  };
  // 提交态 .wasm 可能比核心源码旧（无 #84 字段）：补齐缺省形状让面板
  // 不崩，但不编造——三行取四行子集、音色显「未知」、拍号 / 出处只
  // 回显用户自己的标注。生产 / 预览现编 WASM 时走核心真值。
  const meterChanges =
    raw.meterChanges ??
    [...(options.meterChanges ?? [])].sort((a, b) => a.atIndex - b.atIndex);
  const columns = (raw.columns ?? []).map((col) => ({
    ...col,
    toneMarker: col.toneMarker ?? "未知",
    beatsPerBar: col.beatsPerBar ?? options.beatsPerBar ?? 4,
    meterChange:
      col.meterChange ?? meterChanges.some((m) => m.atIndex === col.index),
  }));
  const provenance =
    raw.provenance ?? trimProvenance(options.provenance ?? null);
  return {
    ...(raw as AlignedRowsDocument),
    ...(provenance ? { provenance } : {}),
    meterChanges,
    rows: {
      ...raw.rows,
      toneMarker:
        raw.rows.toneMarker ??
        raw.rows.tone_marker ??
        columns.map((c) => c.toneMarker),
    },
    threeRows: raw.threeRows ?? {
      staff: raw.rows.staff,
      jianpu: raw.rows.jianpu,
      jianzi: raw.rows.jianzi,
    },
    columns,
  };
}

/** 出处修剪：去空白、空字段去掉、全空返回 undefined（与核心口径一致）。 */
function trimProvenance(
  p: ScoreProvenance | null,
): ScoreProvenance | undefined {
  if (!p) return undefined;
  const out: ScoreProvenance = {};
  for (const key of [
    "collection",
    "editionHolder",
    "locator",
    "school",
  ] as const) {
    const v = p[key]?.trim();
    if (v) out[key] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * 纸上段头该怎么写：`["一、引子", "二", …]`，与 `titles` 一一对应。
 *
 * 屏幕上的段头只写段名，纸上的谱要带段号。段号是顺序算出来的，
 * **同一张编号表只能有一个主人**——所以纸上的字也回核心要（`headings_json`），
 * 不在 TS 里再抄一份「一二三」。抄了之后，纸上写「三」、文本导出写「四」
 * 的那天，没有任何一道闸门会红。
 *
 * `null` = 有段无题（只印段号）。引擎未就绪时抛错，由调用方降级成「不印段号」。
 */
export function sectionHeadings(titles: Array<string | null>): string[] {
  if (!isWasmReady()) {
    throw new Error("文本排版核心还没加载好，请稍候重试");
  }
  const raw = getWasmSync().score_section_headings(JSON.stringify({ titles }));
  const parsed = JSON.parse(raw) as { headings?: string[] };
  return parsed.headings ?? [];
}

/**
 * 谱面每一处段首 → 纸上要印的段头（`noteIndex → "一、入慢"`）。
 *
 * 屏幕上的段头长在音符上（`NoteColumn.section`），段号却不存在任何地方：
 * 它是顺序的结果。这里把顺序算一次、按音符下标摊开，供 `ScoreView` 印在纸上。
 *
 * 引擎未就绪时返回空表，而不是抛错：谱面照常显示、段名照常显示，
 * 只是这一刻打印出来没有段号——比让整张谱面渲染失败好得多。
 *
 * `engineReady` 由调用方从「引擎加载状态」推出来，而不是在这里自己读：
 * 引擎就绪那一刻谱子本身没有变，`useMemo` 不会重算。把这个状态当成
 * 真正的入参，才能在 wasm 下载完的那一刻把段号补上（冷启动大约 4 秒）。
 */
export function sectionHeadingsByNote(
  notes: NoteColumn[],
  engineReady: boolean = isWasmReady(),
): Map<number, string> {
  const marks = notes.flatMap((note, index) =>
    note.section ? [{ index, title: note.section.title?.trim() || null }] : [],
  );
  if (marks.length === 0 || !engineReady) return new Map();
  let headings: string[];
  try {
    headings = sectionHeadings(marks.map((mark) => mark.title));
  } catch {
    return new Map();
  }
  const printed = new Map<number, string>();
  marks.forEach((mark, ordinal) => {
    const heading = headings[ordinal];
    if (heading) printed.set(mark.index, heading);
  });
  return printed;
}

/** 触发浏览器下载一个文本文件。 */
export function downloadTextFile(
  content: string,
  filename: string,
  mime: string = "text/plain;charset=utf-8",
): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
