/**
 * 输入法核心层（L2）的前端门面 —— 薄壳。
 *
 * ## 只搬 JSON，不放规则
 *
 * 槽位链、清理规则、成字判定、候选排序、渲染决策全在 Rust
 * （`crates/taiyin-core/src/ime/`）。这里只做三件事：把入参序列化给
 * WASM 导出、把 `{ ok, ... }` 线协议解成 TS 形状、把 `ok:false` 的
 * 错误码翻成带类型的异常。任何「顺手在这里补一条规则」都会成为第二份
 * 真相——网页与其它端将各自做出不同的判断（见 error-ledger L-001 同类）。
 *
 * ## 未就绪是降级，不是崩溃
 *
 * 同步 getter 在 WASM 未就绪时会抛错（`taiyin-wasm.ts`），但组件首帧
 * 就必须能渲染。所以按设计 2.2.2 D 分成两类：
 * - `new` / `apply`：没有上下文就无法继续，抛 `ImeEngineNotReadyError`，
 *   由 `useImeSession` 捕获并排队重放，**不冒泡到渲染**；
 * - `candidates` / `validate` / `renderPlan` / `config`：给得出安全的回退值
 *   （空列表 / 字体优先 / 与 `DEFAULT_KEYBOARD` 一致的内置配置），
 *   调用方用 `isImeReady()` 决定要不要显示「引擎装载中」。
 *
 * 回退值与核心真值的一致性，由 `__tests__/ime.test.ts` 拿真实 WASM 契约比对。
 */

import { getWasmSync, isWasmReady } from "./taiyin-wasm";
import { DEFAULT_KEYBOARD } from "./types";
import { RAPID_SLOTS_BY_TONE } from "./jianzi-rapid";
import type { JianziState as DomainJianziState } from "./types";
import type { JianziState as WireJianziState } from "./generated/JianziState";
import type { SessionInit } from "./generated/SessionInit";
import type { ImeSessionSnapshot } from "./generated/ImeSessionSnapshot";
import type { ImeCommand } from "./generated/ImeCommand";
import type { ImeUpdate } from "./generated/ImeUpdate";
import type { ImeEffect } from "./generated/ImeEffect";
import type { ImeConfig } from "./generated/ImeConfig";
import type { Candidate } from "./generated/Candidate";
import type { ValidationIssue } from "./generated/ValidationIssue";
import type { RenderPlan } from "./generated/RenderPlan";

export type { Candidate } from "./generated/Candidate";
export type { CandidateSource } from "./generated/CandidateSource";
export type { EditOrigin } from "./generated/EditOrigin";
export type { HistoryEntry } from "./generated/HistoryEntry";
export type { ImeCommand } from "./generated/ImeCommand";
export type { ImeConfig } from "./generated/ImeConfig";
export type { ImeEffect } from "./generated/ImeEffect";
export type { ImePhase } from "./generated/ImePhase";
export type { ImeSessionSnapshot } from "./generated/ImeSessionSnapshot";
export type { ImeUpdate } from "./generated/ImeUpdate";
export type { IssueLevel } from "./generated/IssueLevel";
export type { JianziState as WireJianziState } from "./generated/JianziState";
export type { NoteDraft } from "./generated/NoteDraft";
export type { RenderPlan } from "./generated/RenderPlan";
export type { RenderReason } from "./generated/RenderReason";
export type { RenderSurface } from "./generated/RenderSurface";
export type { SessionInit } from "./generated/SessionInit";
export type { SlotChange } from "./generated/SlotChange";
export type { SlotHistory } from "./generated/SlotHistory";
export type { SlotKey } from "./generated/SlotKey";
export type { ValidationIssue } from "./generated/ValidationIssue";

/**
 * 校验 / 渲染决策的入参。
 *
 * 既收前端窄联合的 `JianziState`（`structureMark` 可省，见 `types.ts`），
 * 也收快照里 `state` 的线形状（宽 `string`）。两者 JSON 同形，核心只认 JSON。
 */
export type ImeState = DomainJianziState | WireJianziState;

/**
 * 建会话的入参：`SessionInit` 的四个字段都可省。
 *
 * `editing` 放宽为 `ImeState`，让编辑模式可以直接把既有谱字的 `JianziState`
 * 传进来，不必在调用处补一个 `structureMark: null`。
 */
export type ImeInit = Partial<Omit<SessionInit, "editing">> & {
  editing?: ImeState | null;
};

/**
 * 与 `crates/taiyin-core/src/ime/wire.rs` 的 `WIRE_VERSION` 对齐。
 *
 * 只有 `candidates` 需要前端先拦版本：Rust 的 `ime_candidates` 不校验快照版本
 * （设计 A-3），其余接口由核心返回 `E_IME_VERSION`。若核心升了版本而这里没跟，
 * `ime.test.ts` 拿真实快照版本比对的那条断言会红。
 */
export const IME_WIRE_VERSION = 1;

/** 引擎未就绪（不是契约错误）：调用方应等 `WasmBootstrap` 完成或排队重放。 */
export class ImeEngineNotReadyError extends Error {
  constructor(message = "输入法引擎尚未就绪：请等待 WASM 初始化完成") {
    super(message);
    this.name = "ImeEngineNotReadyError";
  }
}

/** 契约错误：`code` 与 2.2.1 错误码表同值（`E_IME_*`）。业务问题走 `issues`，不走这里。 */
export class ImeCallError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ImeCallError";
    this.code = code;
  }
}

/** 引擎是否就绪；渲染密集处调用同步门面之前可先看一眼。 */
export function isImeReady(): boolean {
  return isWasmReady();
}

type WireResponse = Record<string, unknown>;

/**
 * 解析 `{ ok, ... }` 线协议：成功返回整个对象，失败抛 `ImeCallError`。
 *
 * 坏 JSON / 缺 `ok` 属于桥接层自身失约（Rust 侧不该产出），归为 `E_IME_INTERNAL`
 * ——与错误码表里「不应出现的内部不一致」一致，而不是让 `JSON.parse` 的
 * `SyntaxError` 裸奔到调用方。
 */
function readWire(call: () => string): WireResponse {
  let parsed: unknown;
  try {
    parsed = JSON.parse(call());
  } catch (err) {
    throw new ImeCallError("E_IME_INTERNAL", `输入法响应不是合法 JSON：${String(err)}`);
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw new ImeCallError("E_IME_INTERNAL", "输入法响应不是 JSON 对象");
  }
  const out = parsed as WireResponse;
  if (out.ok === true) return out;
  if (out.ok === false) {
    const err = (out.error ?? {}) as { code?: unknown; message?: unknown };
    const code = typeof err.code === "string" ? err.code : "E_IME_INTERNAL";
    const message =
      typeof err.message === "string" ? err.message : "输入法调用失败";
    throw new ImeCallError(code, message);
  }
  throw new ImeCallError("E_IME_INTERNAL", "输入法响应缺少 ok 字段");
}

/**
 * 引擎未就绪时的内置配置，与 `DEFAULT_KEYBOARD` / `RAPID_SLOTS_BY_TONE` 一致。
 *
 * 每次调用都重建对象：调用方拿到后若原地改动（例如给面板排序），不会污染
 * 下一次回退，也不影响 `DEFAULT_KEYBOARD` 本身。
 */
function fallbackConfig(): ImeConfig {
  const slotsByTone: ImeConfig["slotsByTone"] = {};
  const optionsByTone: ImeConfig["optionsByTone"] = {};
  for (const tone of ["散", "泛", "按"] as const) {
    slotsByTone[tone] = [...RAPID_SLOTS_BY_TONE[tone]];
    const san = tone === "散";
    optionsByTone[tone] = {
      toneType: [...DEFAULT_KEYBOARD.toneTypes],
      leftFinger: san ? [] : [...DEFAULT_KEYBOARD.leftFingers],
      hui: san ? [] : [...DEFAULT_KEYBOARD.huiPositions],
      fen: san ? [] : [...DEFAULT_KEYBOARD.fenOptions],
      slide: tone === "按" ? [...DEFAULT_KEYBOARD.slides] : [],
      rightAction: [...DEFAULT_KEYBOARD.rightActions],
      stringNumber: [...DEFAULT_KEYBOARD.stringNumbers],
      structureMark: [...DEFAULT_KEYBOARD.structureMarks],
    };
  }
  return {
    slotsByTone,
    optionsByTone,
    labels: {
      toneType: "音色",
      leftFinger: "左手",
      hui: "徽位",
      fen: "分位",
      slide: "装饰",
      rightAction: "右手",
      stringNumber: "弦序",
      structureMark: "结构记号",
    },
    optionalSlots: ["toneType", "fen", "slide", "structureMark"],
    toneTypes: [...DEFAULT_KEYBOARD.toneTypes],
    rhythmModes: [...DEFAULT_KEYBOARD.rhythmModes],
  };
}

function newSession(init: ImeInit = {}): ImeSessionSnapshot {
  if (!isImeReady()) throw new ImeEngineNotReadyError();
  const out = readWire(() => getWasmSync().ime_new(JSON.stringify(init)));
  return out.snapshot as ImeSessionSnapshot;
}

export { newSession as new };

export function apply(
  snapshot: ImeSessionSnapshot,
  command: ImeCommand,
): ImeUpdate {
  if (!isImeReady()) throw new ImeEngineNotReadyError();
  const out = readWire(() =>
    getWasmSync().ime_apply(JSON.stringify({ snapshot, command })),
  );
  return {
    snapshot: out.snapshot as ImeSessionSnapshot,
    effects: out.effects as ImeEffect[],
    issues: out.issues as ValidationIssue[],
  };
}

export function candidates(
  snapshot: ImeSessionSnapshot,
  prefix: string,
): Candidate[] {
  if (!isImeReady()) return [];
  if (snapshot.version !== IME_WIRE_VERSION) {
    throw new ImeCallError(
      "E_IME_VERSION",
      `快照版本 ${snapshot.version} 与当前 ${IME_WIRE_VERSION} 不兼容`,
    );
  }
  const out = readWire(() =>
    getWasmSync().ime_candidates(JSON.stringify({ snapshot, prefix })),
  );
  return out.candidates as Candidate[];
}

export function validate(state: ImeState): ValidationIssue[] {
  if (!isImeReady()) return [];
  const out = readWire(() =>
    getWasmSync().ime_validate(JSON.stringify({ state })),
  );
  return out.issues as ValidationIssue[];
}

export function renderPlan(state: ImeState): RenderPlan {
  if (!isImeReady()) return { surface: "Font", reason: "Default" };
  const out = readWire(() =>
    getWasmSync().ime_render_plan(JSON.stringify({ state })),
  );
  return out.plan as RenderPlan;
}

export function config(): ImeConfig {
  if (!isImeReady()) return fallbackConfig();
  const out = readWire(() => getWasmSync().ime_config());
  return out.config as ImeConfig;
}
