/**
 * 图片 → 亮度 → 匹配的浏览器路径。
 *
 * `fileToRgba` 依赖 `createImageBitmap` / `OffscreenCanvas`，jsdom 都没有，
 * 所以这里用最小替身覆盖三条容易出错的逻辑：
 * ① 大图按 512 边长等比缩放（手机原图 4000px 不能直接跑）；
 * ② 先铺白纸再画图（透明 PNG 不铺白会读成全黑，归一化后必然匹配失败）；
 * ③ 拿不到 2D 上下文时明确抛错，而不是返回一张全黑图。
 *
 * 算法本身在核心，这里只验「喂进去的像素对不对」——匹配结果用桩返回值，
 * 不重复测核心。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const h = vi.hoisted(() => ({
  recognizeSingle: vi.fn<(payload: string) => string>(() =>
    JSON.stringify({ match: { name: "sm_zhong4", text: "中指四", distance: 7, margin: 3, score: 0.9 } }),
  ),
}));

vi.mock("../taiyin-wasm", () => ({
  isWasmReady: () => true,
  getWasmSync: () => ({ recognize_single: h.recognizeSingle }),
}));

import { fileToRgba, recognizeFile, type TemplateIndex } from "../jianzi-template";

const EMPTY_INDEX: TemplateIndex = { size: 64, entries: [] };

type Ctx = {
  fillStyle: string;
  fillRect: ReturnType<typeof vi.fn>;
  drawImage: ReturnType<typeof vi.fn>;
  getImageData: ReturnType<typeof vi.fn>;
};

function makeCtx(data = new Uint8ClampedArray(4)): Ctx {
  return {
    fillStyle: "",
    fillRect: vi.fn(),
    drawImage: vi.fn(),
    getImageData: vi.fn(() => ({ data })),
  };
}

function stubBitmap(width: number, height: number) {
  const close = vi.fn();
  vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width, height, close })));
  return { close };
}

describe("fileToRgba · 浏览器解码路径", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    h.recognizeSingle.mockClear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(globalThis, "OffscreenCanvas");
  });

  it("大图等比缩到 512 以内，先铺白底再画图", async () => {
    stubBitmap(4000, 2000);
    const ctx = makeCtx();
    const created: Array<{ w: number; h: number }> = [];
    class FakeOffscreen {
      constructor(public width: number, public height: number) {
        created.push({ w: width, h: height });
      }
      getContext() {
        return ctx;
      }
    }
    vi.stubGlobal("OffscreenCanvas", FakeOffscreen);

    const out = await fileToRgba(new Blob(["x"]));

    // 4000×2000 → 512×256
    expect(created).toEqual([{ w: 512, h: 256 }]);
    expect(out.width).toBe(512);
    expect(out.height).toBe(256);
    // 白纸必须先铺，再画图
    expect(ctx.fillStyle).toBe("#ffffff");
    expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 512, 256);
    expect(ctx.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 512, 256);
    expect(ctx.fillRect.mock.invocationCallOrder[0]).toBeLessThan(
      ctx.drawImage.mock.invocationCallOrder[0],
    );
  });

  it("小图不放大，按原尺寸解码", async () => {
    stubBitmap(120, 80);
    const created: Array<{ w: number; h: number }> = [];
    class FakeOffscreen {
      constructor(public width: number, public height: number) {
        created.push({ w: width, h: height });
      }
      getContext() {
        return makeCtx();
      }
    }
    vi.stubGlobal("OffscreenCanvas", FakeOffscreen);

    const out = await fileToRgba(new Blob(["x"]));
    expect(created).toEqual([{ w: 120, h: 80 }]);
    expect(out.width).toBe(120);
  });

  it("没有 OffscreenCanvas 时退回 <canvas>", async () => {
    stubBitmap(64, 64);
    const ctx = makeCtx();
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ctx,
    };
    const createElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tag: string) =>
      tag === "canvas" ? (canvas as unknown as HTMLElement) : createElement(tag),
    );

    const out = await fileToRgba(new Blob(["x"]));
    expect(canvas.width).toBe(64);
    expect(canvas.height).toBe(64);
    expect(out.width).toBe(64);
    vi.restoreAllMocks();
  });

  it("拿不到 2D 上下文时抛错，不返回全黑图", async () => {
    stubBitmap(64, 64);
    class FakeOffscreen {
      constructor(public width: number, public height: number) {}
      getContext() {
        return null;
      }
    }
    vi.stubGlobal("OffscreenCanvas", FakeOffscreen);

    await expect(fileToRgba(new Blob(["x"]))).rejects.toThrow("无法创建画布上下文");
  });
});

describe("recognizeFile · 一步到位", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    h.recognizeSingle.mockClear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(globalThis, "OffscreenCanvas");
  });

  it("解码后把亮度与宽高交给核心，返回匹配", async () => {
    stubBitmap(64, 64);
    const rgba = new Uint8ClampedArray(64 * 64 * 4).fill(255);
    class FakeOffscreen {
      constructor(public width: number, public height: number) {}
      getContext() {
        return makeCtx(rgba);
      }
    }
    vi.stubGlobal("OffscreenCanvas", FakeOffscreen);

    const match = await recognizeFile(EMPTY_INDEX, new Blob(["x"]));

    expect(match?.name).toBe("sm_zhong4");
    const payload = JSON.parse(h.recognizeSingle.mock.calls[0][0] as string);
    expect(payload.width).toBe(64);
    expect(payload.height).toBe(64);
    expect(payload.luma).toHaveLength(64 * 64);
  });
});
