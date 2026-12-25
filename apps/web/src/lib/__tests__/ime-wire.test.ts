/**
 * @vitest-environment jsdom
 *
 * 输入法门面的线协议翻译（桩引擎，不装 WASM）。
 *
 * ## 这一层要钉什么
 *
 * `ime.ts` 的职责只有三件：把入参**原样**序列化成 Rust 认的 JSON 形状、
 * 把 `{ ok, ... }` 响应拆成 TS 形状、把 `ok:false` / 坏响应翻成带 `code` 的
 * `ImeCallError`。这些分支大多在真实 WASM 下**走不到**（Rust 不会吐坏 JSON，
 * 也不会漏 `ok`），但恰恰是桥接层失约时调用方唯一能依靠的防线——
 * 不测就只能等线上看见 `SyntaxError` 裸奔。
 *
 * 用桩引擎而不是真 WASM：这里测的是「门面对任意引擎输出怎么反应」，
 * 真 WASM 只会给出合法响应，覆盖不了失败分支；真契约由 `ime.test.ts` 覆盖。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const mock = vi.hoisted(() => {
  type Impl = (arg?: string) => string;
  const state = {
    ready: true,
    calls: [] as Array<{ fn: string; arg?: string }>,
    impl: {} as Record<string, Impl>,
  };
  const record = (fn: string, arg?: string): string => {
    state.calls.push({ fn, arg });
    const handler = state.impl[fn];
    if (!handler) throw new Error(`未为 ${fn} 设置桩响应`);
    return handler(arg);
  };
  const wasm = {
    ime_new: (arg: string) => record("ime_new", arg),
    ime_apply: (arg: string) => record("ime_apply", arg),
    ime_candidates: (arg: string) => record("ime_candidates", arg),
    ime_validate: (arg: string) => record("ime_validate", arg),
    ime_render_plan: (arg: string) => record("ime_render_plan", arg),
    ime_config: () => record("ime_config"),
  };
  return { state, wasm };
});

vi.mock("../taiyin-wasm", () => ({
  isWasmReady: () => mock.state.ready,
  getWasmSync: () => mock.wasm,
}));

import * as ime from "../ime";
import type { ImeCommand, ImeSessionSnapshot } from "../ime";

const SNAP: ImeSessionSnapshot = {
  version: 1,
  toneType: "散",
  rhythmMode: null,
  state: {
    toneType: "散",
    rhythmMode: null,
    leftFinger: null,
    hui: null,
    fen: null,
    slide: null,
    rightAction: null,
    stringNumber: null,
    structureMark: null,
  },
  focus: "rightAction",
  phase: "Idle",
  history: { entries: [], cursor: 0, limit: 32 },
  origin: null,
  rejected: null,
};

function okResponse(extra: Record<string, unknown>): string {
  return JSON.stringify({ ok: true, version: 1, ...extra });
}

function callError(fn: () => unknown): ime.ImeCallError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(ime.ImeCallError);
    return err as ime.ImeCallError;
  }
  throw new Error("预期抛 ImeCallError，但调用成功返回了");
}

beforeEach(() => {
  mock.state.ready = true;
  mock.state.calls.length = 0;
  for (const key of Object.keys(mock.state.impl)) delete mock.state.impl[key];
});

describe("ime 门面 · 线协议翻译（桩引擎）", () => {
  it("isImeReady 如实代理 isWasmReady", () => {
    expect(ime.isImeReady()).toBe(true);
    mock.state.ready = false;
    expect(ime.isImeReady()).toBe(false);
  });

  it("new：请求体是 init 的 JSON，缺省发 {}，响应拆出 snapshot", () => {
    mock.state.impl.ime_new = () => okResponse({ snapshot: SNAP });

    expect(ime.new()).toEqual(SNAP);
    expect(mock.state.calls[0].fn).toBe("ime_new");
    expect(mock.state.calls[0].arg).toBe("{}");

    mock.state.calls.length = 0;
    ime.new({ toneType: "按" });
    expect(mock.state.calls[0].arg).toBe('{"toneType":"按"}');
  });

  it("apply：请求体是 {snapshot, command}，响应只留 snapshot/effects/issues", () => {
    const update = {
      snapshot: { ...SNAP, phase: "Ready" },
      effects: [
        {
          type: "Commit",
          noteDraft: { jianzi: SNAP.state, originNoteId: null },
        },
      ],
      issues: [],
    };
    mock.state.impl.ime_apply = () => okResponse(update);

    const cmd: ImeCommand = { type: "Confirm" };
    const result = ime.apply(SNAP, cmd);
    expect(result).toEqual(update);
    expect(result).not.toHaveProperty("ok");
    expect(result).not.toHaveProperty("version");
    expect(mock.state.calls[0].fn).toBe("ime_apply");
    expect(JSON.parse(mock.state.calls[0].arg ?? "")).toEqual({
      snapshot: SNAP,
      command: cmd,
    });
  });

  it("candidates：请求体是 {snapshot, prefix}；快照版本不符时由门面先拦、不触达引擎", () => {
    const cands = [
      {
        slot: "rightAction",
        value: "勹",
        label: "勾",
        source: "Pinyin",
        rank: 0,
      },
    ];
    mock.state.impl.ime_candidates = () => okResponse({ candidates: cands });

    expect(ime.candidates(SNAP, "gou")).toEqual(cands);
    expect(mock.state.calls[0].fn).toBe("ime_candidates");
    expect(JSON.parse(mock.state.calls[0].arg ?? "")).toEqual({
      snapshot: SNAP,
      prefix: "gou",
    });

    mock.state.calls.length = 0;
    const stale = { ...SNAP, version: 2 };
    const err = callError(() => ime.candidates(stale, "gou"));
    expect(err.code).toBe("E_IME_VERSION");
    expect(err.message).toContain("2");
    expect(mock.state.calls).toEqual([]);
  });

  it("validate / renderPlan：请求体都是 {state}，响应拆出 issues / plan", () => {
    const state = { ...SNAP.state };
    mock.state.impl.ime_validate = () => okResponse({ issues: [] });
    expect(ime.validate(state)).toEqual([]);
    expect(mock.state.calls[0].fn).toBe("ime_validate");
    expect(JSON.parse(mock.state.calls[0].arg ?? "")).toEqual({ state });

    mock.state.calls.length = 0;
    const plan = { surface: "Svg", reason: "MoWithSlide" };
    mock.state.impl.ime_render_plan = () =>
      okResponse({ plan });
    expect(ime.renderPlan(state)).toEqual(plan);
    expect(mock.state.calls[0].fn).toBe("ime_render_plan");
    expect(JSON.parse(mock.state.calls[0].arg ?? "")).toEqual({ state });
  });

  it("config：调用 ime_config 不带入参，响应拆出 config", () => {
    const cfg = {
      slotsByTone: {},
      optionsByTone: {},
      labels: {},
      optionalSlots: [],
      toneTypes: [],
      rhythmModes: [],
    };
    mock.state.impl.ime_config = () => okResponse({ config: cfg });

    expect(ime.config()).toEqual(cfg);
    expect(mock.state.calls).toHaveLength(1);
    expect(mock.state.calls[0].fn).toBe("ime_config");
    expect(mock.state.calls[0].arg).toBeUndefined();
  });

  it("ok:false 带 error 时抛 ImeCallError，code / message 逐字保留", () => {
    mock.state.impl.ime_apply = () =>
      JSON.stringify({
        ok: false,
        version: 1,
        error: { code: "E_IME_VERSION", message: "快照版本 999 与当前 1 不兼容" },
      });

    const err = callError(() => ime.apply(SNAP, { type: "Confirm" }));
    expect(err.code).toBe("E_IME_VERSION");
    expect(err.message).toBe("快照版本 999 与当前 1 不兼容");
    expect(err.name).toBe("ImeCallError");
  });

  it("ok:false 缺 error / 字段类型不对时回退 E_IME_INTERNAL，不把 undefined 漏出去", () => {
    mock.state.impl.ime_apply = () =>
      JSON.stringify({ ok: false, version: 1 });
    let err = callError(() => ime.apply(SNAP, { type: "Confirm" }));
    expect(err.code).toBe("E_IME_INTERNAL");
    expect(err.message).toBe("输入法调用失败");

    mock.state.impl.ime_apply = () =>
      JSON.stringify({ ok: false, version: 1, error: { code: 42, message: null } });
    err = callError(() => ime.apply(SNAP, { type: "Confirm" }));
    expect(err.code).toBe("E_IME_INTERNAL");
    expect(err.message).toBe("输入法调用失败");
  });

  it("坏响应（坏 JSON / 非对象 / 缺 ok）一律翻成 E_IME_INTERNAL，不让 SyntaxError 裸奔", () => {
    mock.state.impl.ime_validate = () => "not json";
    let err = callError(() => ime.validate(SNAP.state));
    expect(err.code).toBe("E_IME_INTERNAL");
    expect(err.message).toContain("不是合法 JSON");

    mock.state.impl.ime_validate = () => "null";
    err = callError(() => ime.validate(SNAP.state));
    expect(err.code).toBe("E_IME_INTERNAL");
    expect(err.message).toBe("输入法响应不是 JSON 对象");

    mock.state.impl.ime_validate = () => "{}";
    err = callError(() => ime.validate(SNAP.state));
    expect(err.code).toBe("E_IME_INTERNAL");
    expect(err.message).toBe("输入法响应缺少 ok 字段");
  });

  it("引擎未就绪：不触达 getWasmSync，按 2.2.2 D 分流", () => {
    mock.state.ready = false;

    expect(() => ime.new()).toThrow(ime.ImeEngineNotReadyError);
    expect(() => ime.apply(SNAP, { type: "Confirm" })).toThrow(
      ime.ImeEngineNotReadyError,
    );
    expect(ime.config().toneTypes).toEqual(["散", "泛", "按"]);
    expect(mock.state.calls).toEqual([]);
  });
});
