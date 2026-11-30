/**
 * S2 启动预加载挂载点。
 *
 * 这个组件只有 8 行、不渲染任何 DOM，看起来「没什么可测」——但它决定了
 * 首屏几十毫秒内所有 `...Sync` 薄壳能不能拿到数据。它没挂上时，
 * 症状不是报错，而是「音高算成别的数」「MIDI 导不出」这种远处的事故。
 *
 * 所以这里钉两条：**挂载即调用**、**不渲染任何东西**（多一个包裹节点
 * 就会影响布局闸门量的首屏元素数）。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render } from "@testing-library/react";

const initWasmSync = vi.hoisted(() => vi.fn(() => Promise.resolve()));

vi.mock("@/lib/taiyin-wasm", () => ({ initWasmSync }));

import { WasmBootstrap } from "@/components/wasm-bootstrap";

beforeEach(() => {
  initWasmSync.mockClear();
});

describe("WasmBootstrap", () => {
  it("挂载后触发一次预加载", () => {
    render(<WasmBootstrap />);
    expect(initWasmSync).toHaveBeenCalledTimes(1);
  });

  it("不渲染任何 DOM", () => {
    const { container } = render(<WasmBootstrap />);
    expect(container.childNodes).toHaveLength(0);
  });
});
