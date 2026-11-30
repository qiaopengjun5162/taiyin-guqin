/**
 * 减字 → 人话释义 —— 前端薄壳。
 *
 * 释义逻辑与**全部中文文案**的唯一实现在 Rust：
 * `crates/taiyin-core/src/explain.rs`。
 *
 * ## 为什么文案也搬进核心（2026-11-18 全量迁移）
 *
 * 这个模块最大的资产不是算法，而是文案本身：21 个装饰记号各自的解释、
 * 8 个右手指法的说明、5 个结构记号的气口含义。同一个减字在网页、小程序、App
 * 上必须读出**同一句话**——两处说法不一，用户只会怀疑自己记错了。
 *
 * 改一句文案要重新编译 WASM（秒级），换来的是三端永远不会分家。
 *
 * ## 为什么三张表还留在前端
 *
 * `leftFingerInfo` / `rightActionInfo` / `describeRightAction` 被
 * `qin-fingering`、`score-concordance` 在**同步渲染路径**里调用（画琴面指法图、
 * 算谱例对照），每次走一趟 WASM 往返不划算；而它们只是「偏旁 → 名称」的静态查表。
 *
 * 注意 `rightActionInfo` 的 `direction` 字段仍在这里：`qin-fingering` 靠它
 * 决定箭头朝向（向身 / 离身）。这字段一删，指法图就不再画方向了。
 */

import type { JianziState } from "./types";
import { getWasmSync, isWasmReady } from "./taiyin-wasm";
import type { PitchContext } from "./jianzi-pitch";

export interface ExplainPart {
  /** 分组名：音色 / 左手 / 徽位 / 右手 / 弦序 */
  label: string;
  text: string;
}

export interface JianziExplanation {
  /** 是否已构成一个完整可弹的减字 */
  complete: boolean;
  /** 一句话读法（完整时）；不完整时为空串 */
  summary: string;
  /** 逐项拆解，便于对照谱字 */
  parts: ExplainPart[];
  /** 大致音高，如「简谱 5 · 正调推定」；推不出时为空 */
  pitchHint: string | null;
  /** 还缺哪些槽位（中文名），完整时为空数组 */
  missing: string[];
}

export interface RightAction {
  name: string;
  finger: string;
  /** 拨弦方向：内 = 朝自己身体一侧，外 = 离身一侧 */
  direction: "内" | "外" | null;
  /** 复合指法等额外说明 */
  note?: string;
}


/**
 * 左手指法查表 —— **薄壳**，表在核心 `explain.rs::left_finger`。
 *
 * 迁移前这里和核心各有一张 `LEFT_FINGERS`，注释写着
 * 「改这里的名称时别忘了核心那边」。靠人记住的约定必然漂：
 * 同一个「跪」在两处解释不同，而没有任何测试会红。
 *
 * ## 引擎未就绪时抛错，不返回 null
 *
 * 这里曾经写成 `if (!isWasmReady()) return null`。那是错的，而且错得很隐蔽：
 * 调用方普遍写成 `leftFingerInfo(x)?.name ?? x`（查不到就退回原文），
 * 于是「引擎没起来」会被当成「这个偏旁不认识」——
 * 归一化悄悄失效，同一个减字被算成两个。
 *
 * 实测后果：`glyph-inventory` 统计「示例谱用到多少个不同减字」，
 * 有引擎时 27、没引擎时 28（`夕` 与 `名指` 被当成两个减字）。
 * 对外文档写的是 27。**假绿就是靠这种静默降级活下来的。**
 *
 * 所以现在：没引擎 = 硬错误。谁要查表，谁先保证引擎起来。
 */
export function leftFingerInfo(finger: string | null): { name: string; note?: string } | null {
  if (!finger) return null;
  if (!isWasmReady()) {
    throw new Error(
      "leftFingerInfo: WASM 未就绪。指法归一必须走核心，静默退回原文会让同一个减字被算成两个。",
    );
  }
  const raw = getWasmSync().left_finger_info(finger);
  const parsed = JSON.parse(raw) as { name: string | null; note?: string | null };
  if (!parsed.name) return null;
  return parsed.note ? { name: parsed.name, note: parsed.note } : { name: parsed.name };
}

/**
 * 右手指法查表（含复合指法）—— **薄壳**，表在核心 `explain.rs::right_action`。
 *
 * 引擎未就绪时抛错的理由见 `leftFingerInfo`。
 */
export function rightActionInfo(action: string | null): RightAction | null {
  if (!action) return null;
  if (!isWasmReady()) {
    throw new Error(
      "rightActionInfo: WASM 未就绪。指法归一必须走核心，静默退回原文会让「勹」与「勾」被算成两个减字。",
    );
  }
  const raw = getWasmSync().right_action_info(action);
  const parsed = JSON.parse(raw) as RightAction | null;
  return parsed;
}

/** 右手描述，如「中指勾（朝自己一侧拨弦）」。 */
export function describeRightAction(rightAction: string | null): string | null {
  if (!rightAction) return null;
  const action = rightActionInfo(rightAction);
  if (!action) return rightAction;
  const dir =
    action.direction === "内"
      ? "朝自己一侧拨弦"
      : action.direction === "外"
        ? "离身一侧拨弦"
        : null;
  const tail = action.note ?? dir;
  return tail ? `${action.finger}${action.name}（${tail}）` : `${action.finger}${action.name}`;
}

/**
 * 徽位 + 分位 → 位置描述，如「七徽六分 · 七徽与八徽之间，过七徽 6 成」。
 *
 * 文案在核心 `explain.rs::describe_hui_position`——它同时被
 * `explainJianzi` 的「徽位」项和一句话读法使用，抠出来单独导出是为了
 * 让上游能只问位置、不问整个减字。
 */
export function describeHuiPosition(hui: string | null, fen: string | null): string | null {
  if (!hui) return null;
  if (!isWasmReady()) return null;
  const out = getWasmSync().describe_hui_position(JSON.stringify({ hui, fen: fen ?? null }));
  // 核心对未知徽位返回空串，前端一贯的契约是 null
  return out && !out.includes('"error"') ? out : null;
}

/**
 * 5 个谱面结构记号及其释义。
 *
 * 结构记号与减字四宫格无关（气口 / 反复 / 入拍），文案同样只在核心一份。
 * 引擎未就绪时返回空表——调用方据此不展示这一组，而不是显示半截文案。
 */
export function structureMarkExplain(): Record<string, ExplainPart> {
  if (!isWasmReady()) return {};
  try {
    return JSON.parse(getWasmSync().structure_marks()) as Record<string, ExplainPart>;
  } catch {
    return {};
  }
}

/** 候选音位的短标签：谱字旁边两行小字 + 读屏用的完整描述。 */
export interface ShortCaption {
  /** 第一行：弦 + 音位，如「五弦 · 十徽」「一弦 · 散」 */
  primary: string;
  /** 第二行：指法，如「大指按 · 中指勾」 */
  secondary: string;
  /** 读屏/无障碍名：一句话说清这个音怎么弹 */
  full: string;
}

// ──────────────────────────────────────────────
// 转发到核心
// ──────────────────────────────────────────────

/** 把状态与上下文打包成核心要的 JSON。 */
function wire(state: JianziState, ctx: PitchContext): string {
  return JSON.stringify({
    state: {
      toneType: state.toneType ?? null,
      leftFinger: state.leftFinger ?? null,
      hui: state.hui ?? null,
      fen: state.fen ?? null,
      slide: state.slide ?? null,
      rightAction: state.rightAction ?? null,
      stringNumber: state.stringNumber ?? null,
      structureMark: state.structureMark ?? null,
    },
    tuning: ctx.tuning,
    concertPitch: ctx.concertPitch,
  });
}

/** 引擎未就绪时的空结果——那是**诚实**的空，不是编一段可能错的读法。 */
const EMPTY_EXPLANATION: JianziExplanation = {
  complete: false,
  summary: "",
  parts: [],
  pitchHint: null,
  missing: [],
};

const EMPTY_CAPTION: ShortCaption = { primary: "", secondary: "", full: "" };

/** 减字状态 → 释义。任何时候都能调用，未完成时会告诉你还缺什么。 */
export function explainJianzi(state: JianziState, ctx: PitchContext = {}): JianziExplanation {
  if (!isWasmReady()) return EMPTY_EXPLANATION;
  const parsed = JSON.parse(getWasmSync().explain_jianzi(wire(state, ctx))) as Record<
    string,
    unknown
  >;
  if (typeof parsed.error === "string") return EMPTY_EXPLANATION;
  return {
    complete: Boolean(parsed.complete),
    summary: (parsed.summary as string) ?? "",
    parts: (parsed.parts as ExplainPart[]) ?? [],
    pitchHint: (parsed.pitchHint as string | null) ?? null,
    missing: (parsed.missing as string[]) ?? [],
  };
}

/**
 * 候选音位的短标签。
 *
 * 候选列表里一个音可能有十几个位置，名字太长就扫不动：第一行只留
 * 「几弦 · 几徽」，第二行只留「谁按、谁弹」，完整读法留给 title/读屏。
 */
export function shortCaption(state: JianziState): ShortCaption {
  if (!isWasmReady()) return EMPTY_CAPTION;
  const parsed = JSON.parse(getWasmSync().short_caption(wire(state, {}))) as Record<
    string,
    unknown
  >;
  if (typeof parsed.error === "string") return EMPTY_CAPTION;
  return {
    primary: (parsed.primary as string) ?? "",
    secondary: (parsed.secondary as string) ?? "",
    full: (parsed.full as string) ?? "",
  };
}
