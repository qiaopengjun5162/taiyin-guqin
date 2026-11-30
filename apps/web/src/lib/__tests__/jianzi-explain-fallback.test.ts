/**
 * @vitest-environment jsdom
 *
 * 引擎未就绪时的**硬错误**。
 *
 * 指法归一必须走核心：没有引擎时如果静默退回原文，「夕」与「名指」、
 * 「勹」与「勾」会被算成两个不同的减字——字形统计、去重、谱例溯源
 * 全部悄悄错位，而页面上看不出任何异常（见 error-ledger L-001 同类）。
 *
 * 所以这里钉住：没引擎就抛错，且错误信息说清「为什么不能退回」。
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("../taiyin-wasm", () => ({
  isWasmReady: () => false,
  getWasmSync: () => {
    throw new Error("should not be called when engine is not ready");
  },
}));

import { describeRightAction, leftFingerInfo, rightActionInfo } from "../jianzi-explain";

describe("指法查表 · 引擎未就绪", () => {
  it("左手指法抛错，并说明不能静默退回", () => {
    expect(() => leftFingerInfo("大")).toThrow(/WASM 未就绪/);
    expect(() => leftFingerInfo("大")).toThrow(/同一个减字被算成两个/);
  });

  it("右手指法抛错，错误信息能定位到具体函数", () => {
    expect(() => rightActionInfo("勾")).toThrow(/rightActionInfo/);
  });

  it("空值不触发引擎，直接返回 null（没有指法就没什么可查）", () => {
    expect(leftFingerInfo(null)).toBeNull();
    expect(rightActionInfo(null)).toBeNull();
    expect(describeRightAction(null)).toBeNull();
  });

  it("描述函数遇到未知指法时原样返回，不因引擎缺失而吞掉原文", () => {
    // describeRightAction 先查表；查表抛错会冒泡，不能被 try/catch 静默吃掉。
    expect(() => describeRightAction("不存在的指法")).toThrow(/WASM 未就绪/);
  });
});
