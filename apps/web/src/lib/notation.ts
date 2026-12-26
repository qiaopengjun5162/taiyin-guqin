/**
 * 转谱归位：把「外来谱」的绝对音高搬进 1=F 简谱网格。
 *
 * ## 这里为什么只有调用
 *
 * 移调、落地、挑八度全在 `crates/taiyin-core/src/notation.rs`。理由不是行数，
 * 而是这一组函数**没有一个会报错，只会算错**：调号算歪一个半音，整支曲子
 * 每个音都差一点，「看着都在、弹出来不对」。而它有三条入口要共用
 * （MusicXML / MIDI / 图片识别），两端各写一遍必然在某条入口上分叉。
 *
 * ## 降级方向：宁可什么都不给，也不给一份空谱
 *
 * 引擎未就绪时返回 `null`，**不**返回 `{ notes: [], issues: [] }`。
 * 后者与「这份谱本来就没有音」长得一模一样——用户会以为自己导错了文件，
 * 而实际上只是 WASM 还没起来。空谱是结论，`null` 是「还不知道」。
 *
 * ## 长度一致是硬契约
 *
 * `notes` 必须与 `pitches` 等长（表示不了的音是 `null`，不是被剔掉）。
 * 时值、连线、歌词都靠下标与原曲对齐，少一个音后面全部错位一格。
 * 万一核心破坏这条契约，这里整份不显示，而不是显示一份挪了位的谱。
 *
 * ## 归因表的下标是三套，不是一套
 *
 * `attribution` 把三环的失败并成一张表，但三处的 `index` 数在**不同序列**上：
 *   - `placement.issues[].index` → `pitches` 下标（休止不在里面）；
 *   - `arrangement.unplaced[].index` → **可弹音**下标（既剔掉休止，也剔掉归位留白）；
 *   - `events` 下标含休止，是界面「定位到谱面第几个音」要的那个。
 * 所以编排环的条目要走 playable → pitch → event 三跳；`playableToPitch` 把第一跳
 * 固化在 `TranscriptResult` 上，与回填共用一份。少一跳，「第 8 个音」实际指的是
 * 第 10 个音，用户照着改完还是错的。
 */

import type { Duration } from "./types";
import {
  arrangeJianpuSequenceSync,
  getWasmSync,
  type ArrangeIssue,
  type JianpuArrangement,
} from "./taiyin-wasm";

/** 落地之后的一个简谱音。`octave` 与前端输入同一套：0 = 不带点。 */
export interface PlacedNote {
  number: number;
  octave: number;
}

/** 为什么这个音表示不了。 */
export type PlacementReason = "chromatic" | "out_of_octaves";

export interface PlacementIssue {
  /** 在原曲音高序列里的下标。 */
  index: number;
  /** 原曲的绝对音高（MIDI），未经移调——报给用户的是他谱子上的那个音。 */
  midi: number;
  reason: PlacementReason;
}

export interface Placement {
  /** 总移调量（含八度位移）。 */
  offset: number;
  /** 调号决定的移调量。 */
  keyOffset: number;
  /** 为挑八度加上的位移（12 的倍数）。 */
  octaveOffset: number;
  /** 与输入等长；表示不了的位置是 `null`。 */
  notes: (PlacedNote | null)[];
  /** 表示不了的音，按原曲下标升序。 */
  issues: PlacementIssue[];
}

/** 核心导出的类型化门面：名字写错会直接 `tsc` 红。 */
const CORE = {
  place: (json: string) => getWasmSync().notation_place_pitches(json),
  importXml: (json: string) => getWasmSync().notation_import_musicxml(json),
};

/**
 * 一整支曲子归位。引擎未就绪、核心报错、或核心破坏了「等长」契约，
 * 一律返回 `null`——由调用点显示「引擎未就绪」，不要猜。
 */
export function placePitches(pitches: readonly number[], fifths: number): Placement | null {
  let raw: string;
  try {
    raw = CORE.place(JSON.stringify({ pitches, fifths }));
  } catch {
    return null;
  }

  let parsed: (Partial<Placement> & { error?: string }) | null;
  try {
    parsed = JSON.parse(raw) as Partial<Placement> & { error?: string };
  } catch {
    return null;
  }
  if (!parsed || parsed.error) return null;

  const { offset, keyOffset, octaveOffset, notes, issues } = parsed;
  if (
    typeof offset !== "number" ||
    typeof keyOffset !== "number" ||
    typeof octaveOffset !== "number" ||
    !Array.isArray(notes) ||
    !Array.isArray(issues)
  ) {
    return null;
  }
  if (notes.length !== pitches.length) return null;

  return { offset, keyOffset, octaveOffset, notes, issues } as Placement;
}

/** 整支曲子都搬进来了（没有任何表示不了的音）。 */
export function isComplete(placement: Placement): boolean {
  return placement.issues.length === 0;
}
// ──────────────────────────────────────────────
// MusicXML 文件导入（五线谱 → 绝对音高 → 归位 → 编排）
// ──────────────────────────────────────────────

/** 一个 MusicXML 事件（音符或休止），`kind` 与 Rust 端一致。 */
export interface MusicXmlEvent {
  kind: "Note" | "Rest";
  midi: number | null;
  durationUnits: number;
  sourceIndex: number;
  measure: number;
  measureIndex: number;
  alter: number;
}

export interface MusicXmlWarning {
  sourceIndex: number;
  original: string;
  rounded: string;
  kind: string;
}

export interface MusicXmlFatal {
  code: string;
  reason: string;
  message: string;
  location?: string | null;
}

export interface MusicXmlError {
  code: string;
  message: string;
}

export interface MusicXmlImport {
  ok: boolean;
  fifths: number;
  timeSignature: string | null;
  divisions: number;
  events: MusicXmlEvent[];
  pitches: number[];
  /** `pitches[i]` 在 `events` 里的下标；休止不在 pitches 里，但占 events 位置。 */
  pitchesToSource: number[];
  warnings: MusicXmlWarning[];
  fatal: MusicXmlFatal | null;
  error?: MusicXmlError;
}

export interface TranscriptNote {
  number: number;
  octave: number;
  durationUnits: number;
  duration: Duration;
  dotted: boolean;
  sourceIndex: number;
}

// ──────────────────────────────────────────────
// 三环统一归因表（REQ-ATTR-1/2）
// ──────────────────────────────────────────────

/** 失败发生在哪一环。 */
export type AttributionStage = "adapter" | "place" | "arrange";

/**
 * 为什么转不出来。**有限枚举**，与核心三处原因类型一一对应：
 * `musicxml::ImportReject.code` / `musicxml::E_MUSICXML_PARSE`、
 * `notation::Reject`、`jianpu::ArrangeReject`。
 *
 * 不让核心回一句自由文本：那句话会随版本变，用户照着改一个其实没问题的音。
 */
export type AttributionReason =
  | "unsupported_structure"
  | "parse_error"
  | "chromatic"
  | "out_of_octaves"
  | "no_candidate"
  | "target_octave_unreachable";

export interface AttributionEntry {
  stage: AttributionStage;
  reason: AttributionReason;
  /** 原曲音高序列（`imported.pitches`）下标，界面写「第 N 个音」用它。整份拒绝 = -1。 */
  sourceIndex: number;
  /** 谱面事件（`imported.events`，含休止）下标，给 `onLocate` 定位用。整份拒绝 = -1。 */
  eventIndex: number;
  /** 原曲绝对音高（MIDI），报给用户的是他谱子上那个音，不是移调后的。 */
  originalMidi: number | null;
  userMessage: string;
  /** 建议退回去改哪一环。 */
  suggestedOwner: AttributionStage;
  /** 用户在这个界面里**现在就能做**的一件事。见 `ATTRIBUTION_BY_REASON` 的注释。 */
  nextAction: string;
}

/**
 * reason → 环 + 人话 + 回溯方 + 下一步。全枚举 `Record`：核心加一个 reason 而这里没补，
 * `tsc` 当场红 —— 防的就是「新增原因前端不展示」，那时留白又没有解释了。
 *
 * `stage` 由 reason 反推而不是让调用方各传一遍：两个参数能互相矛盾的设计
 * 迟早会矛盾（`place` + `no_candidate` 这种组合一旦被传进来，界面上
 * 「哪一环失败的」和「为什么失败」会各说各话）。
 *
 * `nextAction` 是 2026-12-24 从「古谱今译」的错因表抄来的第四列——他们把
 * 「哪一类错、断在哪一环」后面接上「**该退给谁改**」。我们原先那句
 * 「建议退给归位环」对用户没用：分组标题已经写了是哪一环，
 * 而且「归位环」是我们内部的词。所以这里只写**这个界面里此刻做得到的动作**：
 * 改源谱重导、在编辑器手工补字。不写「换定弦」——MusicXML 页签的定弦是写死的正调
 * （`<MusicXmlMode>` 没接 tuning 选择器），给了也做不到。
 */
const ATTRIBUTION_BY_REASON: Record<
  AttributionReason,
  {
    stage: AttributionStage;
    userMessage: string;
    suggestedOwner: AttributionStage;
    nextAction: string;
  }
> = {
  unsupported_structure: {
    stage: "adapter",
    userMessage: "谱子里有本版还不支持的结构，整份没有解析",
    suggestedOwner: "adapter",
    nextAction: "按上面那句改掉源谱里的记号（如连音线、反复），再导一次",
  },
  parse_error: {
    stage: "adapter",
    userMessage: "文件不是合法 MusicXML，整份没有解析",
    suggestedOwner: "adapter",
    nextAction: "在打谱软件里重新导出 MusicXML，确认文件没被截断，再导一次",
  },
  chromatic: {
    stage: "place",
    userMessage: "这个音不在 1=F 的七声网格里，简谱写不出来 —— 这里留空，没有换成近邻音",
    suggestedOwner: "place",
    nextAction: "改源谱把那个音挪进调内，或在编辑器里手工补一个减字",
  },
  out_of_octaves: {
    stage: "place",
    userMessage: "这个音落在可表示的八度范围（±2 个八度点）之外，简谱写不出来",
    suggestedOwner: "place",
    nextAction: "改源谱把那个音移近一个八度，或在编辑器里手工补一个减字",
  },
  no_candidate: {
    stage: "arrange",
    userMessage: "这个音在本定弦的弦徽表里找不到任何落点",
    suggestedOwner: "arrange",
    nextAction: "这个音正调弹不到：在编辑器里手工补一个减字，或改源谱换成弹得到的音",
  },
  target_octave_unreachable: {
    stage: "arrange",
    userMessage: "这个音有指法，但都在别的八度；照原八度够不着 —— 宁可留空，也没有把八度搬走",
    suggestedOwner: "arrange",
    nextAction: "接受换八度就改源谱重导；要保住原八度就在编辑器里手工补一个减字",
  },
};

/** 由原因取出「哪一环 / 说什么 / 退给谁 / 下一步做什么」。 */
export function deriveAttribution(reason: AttributionReason): {
  stage: AttributionStage;
  userMessage: string;
  suggestedOwner: AttributionStage;
  nextAction: string;
} {
  return ATTRIBUTION_BY_REASON[reason];
}

/**
 * 适配器环的归因：整份拒绝时给 1 条，成功时给空表。
 *
 * 只有 1 条是有意的 —— 这一环拿不到逐音结果，编造「第 N 个音失败」比不编更坏。
 */
export function adapterAttribution(imported: MusicXmlImport): AttributionEntry[] {
  if (imported.ok) return [];
  // `error`（XML 本身读不动）与 `fatal`（读得动但结构不支持）是两件事，
  // 前者该让用户重导文件，后者该让他改谱子——文案不能共用一句。
  const reason: AttributionReason =
    imported.error?.code === "E_MUSICXML_PARSE" ? "parse_error" : "unsupported_structure";
  const { stage, userMessage, suggestedOwner, nextAction } = deriveAttribution(reason);
  // 核心给的那句是人话（「连音线（<tie>/<tied>）首期整份拒绝」），比枚举默认文案
  // 更能指到具体元素，所以优先用它；`reason` 是给机器对齐的码，不进正文。
  // 位置（measure N）拼在句尾：没有它，用户只知道「有连音线」而不知道在哪一小节。
  const detail =
    imported.fatal?.message ?? imported.error?.message ?? userMessage;
  const location = imported.fatal?.location;
  return [
    {
      stage,
      reason,
      sourceIndex: -1,
      eventIndex: -1,
      originalMidi: null,
      userMessage: location ? `${detail}（${location}）` : detail,
      suggestedOwner,
      nextAction,
    },
  ];
}

/**
 * 把归位环与编排环的失败收成一张表，按原曲下标升序。
 *
 * 编排环的 `unplaced[].index` 数的是**可弹音**，不是原曲的音 ——
 * 这里过 `playableToPitch` 再跳一次 `pitchesToSource`，两跳都不能省：
 * 少一跳，界面上「第 8 个音」指的其实是第 10 个音，用户照着改完还是错的。
 */
export function buildAttributionEntries(input: {
  imported: MusicXmlImport;
  placement: Placement;
  playableToPitch: number[];
  unplaced: ArrangeIssue[];
}): AttributionEntry[] {
  const { imported, placement, playableToPitch, unplaced } = input;
  const entries: AttributionEntry[] = [];

  for (const issue of placement.issues) {
    const { stage, userMessage, suggestedOwner, nextAction } =
      deriveAttribution(issue.reason);
    entries.push({
      stage,
      reason: issue.reason,
      sourceIndex: issue.index,
      eventIndex: imported.pitchesToSource[issue.index] ?? -1,
      originalMidi: issue.midi,
      userMessage,
      suggestedOwner,
      nextAction,
    });
  }

  for (const issue of unplaced) {
    const pitchIndex = playableToPitch[issue.index];
    // 越界说明核心给的 index 对不上我们传进去的 notes —— 契约破了。
    // 这里不猜它是第几个音：交给 `arrangeTranscript` 的条数校验整份不显示。
    if (pitchIndex === undefined) continue;
    const { stage, userMessage, suggestedOwner, nextAction } =
      deriveAttribution(issue.reason);
    entries.push({
      stage,
      reason: issue.reason,
      sourceIndex: pitchIndex,
      eventIndex: imported.pitchesToSource[pitchIndex] ?? -1,
      originalMidi: imported.pitches[pitchIndex] ?? null,
      userMessage,
      suggestedOwner,
      nextAction,
    });
  }

  return entries.sort((a, b) => a.sourceIndex - b.sourceIndex);
}

/**
 * 把 1/8 拍单位换回前端时值名。表与核心 `jianpu_parse::duration_for_units` 同源。
 * 导出给「空占位列」用：留白的音在原谱上有时值，入谱后那一格也得占同样的时值，
 * 否则后面的音整体前移一拍——那是比留白更坏的错。
 *
 * 表外单位返回 `null`，**不落回四分**：三十二分或 5/8 拍若被悄悄拉长/缩短，
 * 谱面看着完整、拍位却整体错位。调用方遇到 `null` 应当整份拒绝，不猜。
 */
export function unitsToDuration(
  units: number,
): { duration: Duration; dotted: boolean } | null {
  switch (units) {
    case 2:
      return { duration: "十六分", dotted: false };
    case 3:
      return { duration: "十六分", dotted: true };
    case 4:
      return { duration: "八分", dotted: false };
    case 6:
      return { duration: "八分", dotted: true };
    case 8:
      return { duration: "四分", dotted: false };
    case 12:
      return { duration: "四分", dotted: true };
    case 16:
      return { duration: "二分", dotted: false };
    case 24:
      return { duration: "二分", dotted: true };
    case 32:
      return { duration: "全", dotted: false };
    default:
      return null;
  }
}

export interface TranscriptResult {
  imported: MusicXmlImport;
  placement: Placement;
  /** 与 `imported.pitches` 等长；表示不了的位置是 `null`，保住整句对齐。 */
  notes: (TranscriptNote | null)[];
  arrangement: JianpuArrangement;
  /**
   * `playable`（过滤掉 null 之后）第 i 个音 → 它在 `imported.pitches` 里的下标。
   *
   * 编排环只看可弹音，所以它的 `unplaced[].index` 与 `handleConfirm` 的回填游标
   * 都数在 playable 上；要回到「原曲第几个音 / 谱面哪个事件」必须过这张表。
   * 归因与回填共用同一份，避免两处各数一遍然后数歪。
   */
  playableToPitch: number[];
  /** 三环统一归因表。条数 == `notes` 里 null 的条数。 */
  attribution: AttributionEntry[];
}

/**
 * 解析 MusicXML 文本。引擎未就绪返回 `null`；
 * 语义拒绝（`fatal`）与解析错误（`error`）都返回结构化对象，由 UI 区分展示。
 */
export function importMusicXml(source: string): MusicXmlImport | null {
  let raw: string;
  try {
    raw = CORE.importXml(JSON.stringify({ source }));
  } catch {
    return null;
  }
  let parsed: Partial<MusicXmlImport> | null;
  try {
    parsed = JSON.parse(raw) as Partial<MusicXmlImport>;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed.ok !== "boolean") return null;
  if (!parsed.ok) {
    return {
      ok: false,
      fifths: 0,
      timeSignature: null,
      divisions: 0,
      events: [],
      pitches: [],
      pitchesToSource: [],
      warnings: [],
      fatal: parsed.fatal ?? null,
      error: parsed.error,
    };
  }
  const { events, pitches, pitchesToSource, warnings } = parsed;
  if (
    !Array.isArray(events) ||
    !Array.isArray(pitches) ||
    !Array.isArray(pitchesToSource) ||
    !Array.isArray(warnings) ||
    typeof parsed.fifths !== "number"
  ) {
    return null;
  }
  return {
    ok: true,
    fifths: parsed.fifths,
    timeSignature: parsed.timeSignature ?? null,
    divisions: parsed.divisions ?? 0,
    events: events as MusicXmlEvent[],
    pitches: pitches as number[],
    pitchesToSource: pitchesToSource as number[],
    warnings: warnings as MusicXmlWarning[],
    fatal: null,
  };
}

/**
 * 整首导入曲的「归位 + 编排」。任一步失败、或核心破坏等长契约，返回 `null`。
 * `notes` 与 `pitches` 等长：表示不了的音是 `null`，不压缩，避免整句错位。
 */
export function arrangeTranscript(
  imported: MusicXmlImport,
  tuning: string,
): TranscriptResult | null {
  if (!imported.ok || imported.pitches.length === 0) return null;
  const placement = placePitches(imported.pitches, imported.fifths);
  if (!placement) return null;

  const notes: (TranscriptNote | null)[] = [];
  for (let index = 0; index < imported.pitches.length; index++) {
    const placed = placement.notes[index];
    if (!placed) {
      notes.push(null);
      continue;
    }
    const eventIndex = imported.pitchesToSource[index];
    const event = imported.events[eventIndex];
    if (!event) return null;
    const parsedDuration = unitsToDuration(event.durationUnits);
    if (!parsedDuration) {
      // 时值落不进传统时值表：整份不显示，绝不拿四分顶替（后面的拍位会全错）。
      return null;
    }
    notes.push({
      number: placed.number,
      octave: placed.octave,
      durationUnits: event.durationUnits,
      duration: parsedDuration.duration,
      dotted: parsedDuration.dotted,
      sourceIndex: eventIndex,
    });
  }
  const playable: TranscriptNote[] = [];
  const playableToPitch: number[] = [];
  notes.forEach((note, index) => {
    if (!note) return;
    playable.push(note);
    playableToPitch.push(index);
  });
  if (playable.length === 0) return null;

  let arrangement: JianpuArrangement;
  try {
    arrangement = arrangeJianpuSequenceSync(
      playable.map((note) => ({
        number: note.number,
        octave: note.octave,
        duration_units: note.durationUnits,
      })),
      tuning,
    );
  } catch {
    return null;
  }
  if (
    arrangement.selections.length !== playable.length ||
    arrangement.unplaced.some((issue) => issue.index >= playable.length)
  ) {
    // 编排给的条数与传进去的音数对不上，或报了越界的下标：契约破了。
    // 与其显示一份下标错位的归因，不如整份不显示。
    return null;
  }

  const attribution = buildAttributionEntries({
    imported,
    placement,
    playableToPitch,
    unplaced: arrangement.unplaced,
  });
  const blanks = arrangement.selections.filter((sel) => sel === null).length;
  if (attribution.filter((entry) => entry.stage === "arrange").length !== blanks) {
    // 留白数 ≠ 编排归因数：要么有音悄悄没了，要么多报了。两种都不能上界面。
    return null;
  }

  return { imported, placement, notes, arrangement, playableToPitch, attribution };
}
