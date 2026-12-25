/**
 * @vitest-environment jsdom
 *
 * `ime` 门面在引擎未就绪时的行为（设计 2.2.2 D）。
 *
 * 没引擎时界面仍然要能渲染首帧：`new` / `apply` 必须抛出**特定**错误
 * （`ImeEngineNotReadyError`，钩子据此排队重放），其余四个查询给出安全回退
 * （空列表 / 字体优先 / 与 `DEFAULT_KEYBOARD` 一致的内置配置）。
 * 若 `new` / `apply` 退回普通 `Error` 或返回空对象，钩子分不清「还没好」
 * 与「真的坏了」，只能把异常冒泡到渲染——正是设计要消灭的断点。
 *
 * 本文件不加载 WASM：模块初次加载即未就绪状态。
 */
import { describe, it, expect } from "vitest";
import * as ime from "@/lib/ime";
import { DEFAULT_KEYBOARD } from "@/lib/types";
import { RAPID_SLOTS_BY_TONE } from "@/lib/jianzi-rapid";
import type { ImeCommand, ImeSessionSnapshot } from "@/lib/ime";

const EMPTY_STATE = {
  toneType: "散" as const,
  rhythmMode: null,
  leftFinger: null,
  hui: null,
  fen: null,
  slide: null,
  rightAction: null,
  stringNumber: null,
  structureMark: null,
};

const SNAPSHOT: ImeSessionSnapshot = {
  version: ime.IME_WIRE_VERSION,
  toneType: "散",
  rhythmMode: null,
  state: EMPTY_STATE,
  focus: "rightAction",
  phase: "Idle",
  history: { entries: [], cursor: 0, limit: 32 },
  origin: null,
  rejected: null,
};

describe("ime 门面 · 引擎未就绪", () => {
  it("isImeReady 如实报告未就绪", () => {
    expect(ime.isImeReady()).toBe(false);
  });

  it("new 抛 ImeEngineNotReadyError，而不是普通 Error 或 undefined", () => {
    expect(() => ime.new()).toThrow(ime.ImeEngineNotReadyError);
    expect(() => ime.new({ toneType: "按" })).toThrow(/未就绪/);
  });

  it("apply 抛 ImeEngineNotReadyError（不静默吞命令）", () => {
    const cmd: ImeCommand = { type: "Confirm" };
    expect(() => ime.apply(SNAPSHOT, cmd)).toThrow(ime.ImeEngineNotReadyError);
  });

  it("candidates / validate 回退为空列表，renderPlan 回退为字体优先", () => {
    expect(ime.candidates(SNAPSHOT, "gou")).toEqual([]);
    expect(ime.validate(EMPTY_STATE)).toEqual([]);
    expect(ime.renderPlan(EMPTY_STATE)).toEqual({
      surface: "Font",
      reason: "Default",
    });
  });

  it("config 回退与 DEFAULT_KEYBOARD / RAPID_SLOTS_BY_TONE 逐项一致", () => {
    const cfg = ime.config();
    expect(cfg.toneTypes).toEqual(DEFAULT_KEYBOARD.toneTypes);
    expect(cfg.rhythmModes).toEqual(DEFAULT_KEYBOARD.rhythmModes);
    expect(cfg.slotsByTone).toEqual(RAPID_SLOTS_BY_TONE);
    expect(cfg.optionalSlots).toEqual(["toneType", "fen", "slide", "structureMark"]);
    expect(cfg.labels).toEqual({
      toneType: "音色",
      leftFinger: "左手",
      hui: "徽位",
      fen: "分位",
      slide: "装饰",
      rightAction: "右手",
      stringNumber: "弦序",
      structureMark: "结构记号",
    });
    // 每个音色都给出全部 8 个槽的允许值（不适用的槽是空数组，不是缺键）。
    for (const tone of ["散", "泛", "按"] as const) {
      expect(Object.keys(cfg.optionsByTone[tone]).sort()).toEqual(
        [
          "toneType",
          "leftFinger",
          "hui",
          "fen",
          "slide",
          "rightAction",
          "stringNumber",
          "structureMark",
        ].sort(),
      );
    }
    // 散音没有左手 / 徽 / 分 / 装饰；泛音无装饰；只有按音有装饰。
    expect(cfg.optionsByTone["散"].leftFinger).toEqual([]);
    expect(cfg.optionsByTone["散"].hui).toEqual([]);
    expect(cfg.optionsByTone["散"].fen).toEqual([]);
    expect(cfg.optionsByTone["散"].slide).toEqual([]);
    expect(cfg.optionsByTone["泛"].leftFinger).toEqual(DEFAULT_KEYBOARD.leftFingers);
    expect(cfg.optionsByTone["泛"].hui).toEqual(DEFAULT_KEYBOARD.huiPositions);
    expect(cfg.optionsByTone["泛"].fen).toEqual(DEFAULT_KEYBOARD.fenOptions);
    expect(cfg.optionsByTone["泛"].slide).toEqual([]);
    expect(cfg.optionsByTone["按"].slide).toEqual(DEFAULT_KEYBOARD.slides);
    expect(cfg.optionsByTone["按"].rightAction).toEqual(DEFAULT_KEYBOARD.rightActions);
    expect(cfg.optionsByTone["按"].stringNumber).toEqual(DEFAULT_KEYBOARD.stringNumbers);
    expect(cfg.optionsByTone["按"].structureMark).toEqual(DEFAULT_KEYBOARD.structureMarks);
  });

  it("config 每次返回新对象：调用方原地改动不污染下一次回退", () => {
    const first = ime.config();
    first.toneTypes.push("花指");
    first.slotsByTone["散"].push("leftFinger");
    first.labels.toneType = "改坏了";
    const second = ime.config();
    expect(second.toneTypes).toEqual(DEFAULT_KEYBOARD.toneTypes);
    expect(second.slotsByTone["散"]).toEqual(RAPID_SLOTS_BY_TONE["散"]);
    expect(second.labels.toneType).toBe("音色");
  });
});
