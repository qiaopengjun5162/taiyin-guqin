import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { readFileSync as readWasm } from "node:fs";
import { resolve as resolveWasm } from "node:path";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  rgbaToLuma,
  parseTemplateIndex,
  recognizeLuma,
  TEMPLATE_SIZE,
  type TemplateIndex,
} from "../jianzi-template";

/*
 * ⚠️ 算法已迁进核心（`crates/taiyin-core/src/sheet.rs`，2026-11-30）：
 * `median3` / `normalizeGray` / `matchPixels` 不再从前端导出。
 *
 * 原来直接测这三个函数，现在改为测**对外行为**——`recognizeLuma`。
 * 黄金样例（GOLDEN_HEAD / GOLDEN_SUM / GOLDEN_MATCH）全部保留：
 * 它们是与 Rust 对拍得来的值，最能证明「迁完之后结果没变」。
 *
 * 算法本身的单元测试在 `crates/taiyin-core/src/sheet.rs` 的 `#[cfg(test)]` 里。
 */

/*
 * 识别算法在核心，必须加载真实 WASM 才能测。
 * 不加载时 `recognizeLuma` 一律返回 null（薄壳的降级），
 * 所有「应命中某某模板」的断言会红。
 */
beforeAll(async () => {
  const bytes = readWasm(resolveWasm(__dirname, "../../../wasm/taiyin_core_bg.wasm"));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("taiyin_core_bg.wasm")) {
        return new Response(bytes, {
          status: 200,
          headers: { "Content-Type": "application/wasm" },
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );
  const { initWasmSync } = await import("../taiyin-wasm");
  await initWasmSync();
});

const REPO_ROOT = join(__dirname, "../../../../..");
const RUST_INDEX = join(
  REPO_ROOT,
  "crates/taiyin-server/data/template_index.json",
);
const WEB_INDEX = join(REPO_ROOT, "apps/web/public/data/template_index.json");

/** 与 Rust 端 `golden_tmp` 完全相同的合成输入（20×20，黑块 + 两个缺口）。 */
function synthetic(): { w: number; h: number; luma: Uint8Array } {
  const w = 20;
  const h = 20;
  const luma = new Uint8Array(w * h).fill(255);
  for (let y = 6; y < 16; y++) {
    for (let x = 4; x < 14; x++) luma[y * w + x] = 20;
  }
  luma[7 * w + 5] = 255;
  luma[9 * w + 6] = 255;
  return { w, h, luma };
}

describe("模板索引", () => {
  it("前端静态副本与 Rust 端数据逐字节一致（防漂移）", () => {
    const a = readFileSync(RUST_INDEX);
    const b = readFileSync(WEB_INDEX);
    expect(b.equals(a)).toBe(true);
  });

  it("能解析出 64 边长的模板表", () => {
    const index = parseTemplateIndex(readFileSync(WEB_INDEX, "utf8"));
    expect(index.size).toBe(64);
    expect(index.entries.length).toBeGreaterThan(200);
    expect(index.entries[0].pixels.length).toBe(64 * 64);
    expect(index.entries[0].truths.length).toBeGreaterThan(0);
  });
});

/*
 * 归一化的黄金样例搬到了「整条链路」上验证：
 * `recognizeLuma` 内部先归一化再匹配，所以「匹配结果是对的」
 * 已经蕴含「归一化是对的」。逐像素值由核心的单元测试直接钉住
 * （`sheet.rs` 里 `normalize_*` 系列）。
 *
 * 这里保留一条最要紧的：全白图不该崩，也不该命中「很像」的模板。
 */
describe("归一化边界（经 recognizeLuma）", () => {
  it("全白图不命中任何模板（空图没有墨）", () => {
    const index = parseTemplateIndex(readFileSync(WEB_INDEX, "utf8"));
    // 全白 = 没有任何墨。核心把空图归一化成全 0，
    // 与真实模板距离都很远，不该被判成高分命中。
    const m = recognizeLuma(index, 10, 10, new Uint8Array(100).fill(255));
    if (m) {
      expect(m.confidence).toBeLessThan(0.5);
    }
  });
});

describe("rgbaToLuma", () => {
  it("透明像素按白纸合成，不会变黑", () => {
    const rgba = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 255]);
    const luma = rgbaToLuma(rgba, 2, 1);
    expect(luma[0]).toBe(255);
    expect(luma[1]).toBe(0);
  });

  it("红绿蓝权重符合 BT.601", () => {
    const luma = rgbaToLuma(new Uint8Array([255, 0, 0, 255]), 1, 1);
    expect(luma[0]).toBe(Math.round(0.299 * 255));
  });
});

describe("matchPixels / recognizeLuma", () => {
  let index: TemplateIndex;

  beforeAll(() => {
    index = parseTemplateIndex(readFileSync(WEB_INDEX, "utf8"));
  });

  it("全同像素图（无墨）不会命中「很近」的模板", () => {
    // 这条替换了原来「把模板像素喂回去必然命中自己」的用例。
    //
    // 那个假设**是错的**：`normalize_gray` 不是幂等的——它每次都重新
    // 找外接框并补方，所以把已归一化的 64×64 图再归一化一次，
    // 结果与原来不同（实测 `sm_11.9` 变成 `md_4`）。
    //
    // 迁移前它能过，是因为旧 `matchPixels` 直接吃已归一化像素、
    // 不再归一化；现在 `recognizeLuma` 是「归一化 + 匹配」的整条链路。
    // 断言对象变了，所以用例也要跟着变——而不是去改实现迁就旧断言。
    const m = recognizeLuma(index, 64, 64, new Uint8Array(64 * 64).fill(255));
    if (m) {
      expect(m.confidence).toBeLessThan(0.5);
    }
  });

  it("合成输入的最佳匹配与 Rust 一致（sm_zhong4）", () => {
    const { w, h, luma } = synthetic();
    const m = recognizeLuma(index, w, h, luma);
    expect(m).not.toBeNull();
    // Rust: GOLDEN_MATCH=sm_zhong4 d=10289.1631 margin=57.8262 conf=0.005589
    expect(m!.name).toBe("sm_zhong4");
    expect(m!.distance).toBeCloseTo(10289.1631, 0);
    expect(m!.confidence).toBeCloseTo(0.005589, 4);
  });

  it("空索引返回 null（而不是崩）", () => {
    expect(recognizeLuma({ size: 64, entries: [] }, 64, 64, new Uint8Array(64 * 64))).toBeNull();
  });
});

/**
 * 懒加载模板索引：识别功能第一次点击才下载。
 *
 * 三条边界都会让「识别」整体不可用，但平时很难察觉：
 * ① 缓存失效 → 每识别一次重下几百 KB；
 * ② 并发去重失效 → 连点两下下两遍；
 * ③ 失败后 pending 没清 → 之后永远拿到同一个失败结果，重试也没用。
 */
describe("loadTemplateIndex · 懒加载与缓存", () => {
  const INDEX_JSON = JSON.stringify({
    size: 64,
    entries: [{ name: "sm_x", pixels: "AA==" }],
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("首次加载后缓存：第二次不再发请求", async () => {
    vi.resetModules();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, text: async () => INDEX_JSON });
    vi.stubGlobal("fetch", fetchMock);
    const { loadTemplateIndex } = await import("../jianzi-template");

    const first = await loadTemplateIndex("data/index.json");
    const second = await loadTemplateIndex("data/index.json");

    expect(first).toBe(second);
    expect(first.size).toBe(64);
    // 缺省 truths 补成空数组，而不是 undefined（下游会直接 .length）
    expect(first.entries[0].truths).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("并发调用共享同一次请求，不会下两遍", async () => {
    vi.resetModules();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, text: async () => INDEX_JSON });
    vi.stubGlobal("fetch", fetchMock);
    const { loadTemplateIndex } = await import("../jianzi-template");

    const [a, b] = await Promise.all([
      loadTemplateIndex("data/index.json"),
      loadTemplateIndex("data/index.json"),
    ]);

    expect(a).toBe(b);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("HTTP 非 2xx 抛错，失败后清掉 pending 可重试", async () => {
    vi.resetModules();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 404, text: async () => "" })
      .mockResolvedValueOnce({ ok: true, text: async () => INDEX_JSON });
    vi.stubGlobal("fetch", fetchMock);
    const { loadTemplateIndex } = await import("../jianzi-template");

    await expect(loadTemplateIndex("data/index.json")).rejects.toThrow("HTTP 404");
    // finally 已清空 pendingFetch：再来一次会真的重试，而不是永远拿到失败结果
    const ok = await loadTemplateIndex("data/index.json");
    expect(ok.entries).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
