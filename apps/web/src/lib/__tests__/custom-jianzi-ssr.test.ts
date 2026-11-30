/**
 * @vitest-environment node
 *
 * 服务端渲染 / 静态导出时没有 window。
 *
 * `getSavedSnapshot` 在服务端必须返回稳定的空数组：它被
 * `useSyncExternalStore` 用作 getSnapshot，若两边快照不一致，
 * React 会报 hydration mismatch——整页在客户端重渲染。
 */
import { describe, it, expect } from "vitest";
import {
  getSavedSnapshot,
  getServerSavedSnapshot,
  listSaved,
} from "../custom-jianzi";

describe("我的减字 · 无 window 环境", () => {
  it("服务端快照永远为空且引用稳定", () => {
    const a = getServerSavedSnapshot();
    const b = getServerSavedSnapshot();
    expect(a).toEqual([]);
    expect(a).toBe(b);
  });

  it("客户端快照在服务端也返回空表，不访问 localStorage", () => {
    expect(getSavedSnapshot()).toEqual([]);
    expect(listSaved()).toEqual([]);
  });
});
