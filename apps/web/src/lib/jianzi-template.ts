/**
 * 浏览器端减字模板匹配 —— 让线上（纯静态、无后端）也能真的识别减字。
 *
 * ## 2026-11-30 起：算法已收进核心
 *
 * 这个文件原来自带一整套算法（`median3` / `normalizeGray` / `matchPixels`），
 * 头注释写着「与 `crates/taiyin-server/src/template_match.rs` 逐行等价」。
 * 那是最危险的注释——它承诺两份永远一样，却没有任何机制保证。
 * 对拍时确实抓到了两处真实偏差（漏 median3、缩放输入用了灰度而非二值）。
 *
 * 现在算法只有一份：`crates/taiyin-core/src/sheet.rs`。本文件只留
 * **浏览器才有的部分**：图片解码（`createImageBitmap`）、亮度换算、
 * 索引 fetch 与缓存。
 *
 * 头注释原先写着「为什么不在浏览器用 WASM」：① 1.4MB 索引不该塞进 .wasm；
 * ② 算法几十行 TS 更好读。第①条仍成立——所以索引继续走 fetch 懒加载；
 * 第②条在「两份实现会漂」面前不成立，算法已过 WASM。
 *
 * 诚实边界（与 Rust 端一致）：只对**干净电子谱面图**有效（字体渲染 / 清晰二值化扫描），
 * 拍照件的光照、倾斜、笔画粘连超出该算法适用范围。
 */

import { getWasmSync, isWasmReady } from "./taiyin-wasm";

/** 模板边长（与核心 `sheet::SIZE` 一致） */
export const TEMPLATE_SIZE = 64;

/** 一个模板字形 */
export interface TemplateEntry {
  name: string;
  /**
   * 等价文本写法，[0] 是规范文本。
   * ⚠️ 例子「大九勾四」是**设计意图**，不是当前生产索引内容：2026-11-09 判定
   * 257 模板 / 385 文本里 0 条标准完整减字，全是复合指法符号与部件。
   * 见 docs/articles/material/2026-11-09-真谱适用性判定-识别结构性失效.md。
   */
  truths: string[];
  /** 64×64 灰度，0..255 */
  pixels: Uint8Array;
}

export interface TemplateIndex {
  size: number;
  entries: TemplateEntry[];
}

export interface TemplateMatch {
  name: string;
  text: string;
  /** 与最佳模板的欧氏距离 */
  distance: number;
  /** 与次优的距离差，越大越可信 */
  margin: number;
  /** 1 - d1/d2，top-2 难分时接近 0 */
  confidence: number;
}

interface RawEntry {
  name: string;
  truths?: string[];
  pixels: string;
}

interface RawIndex {
  size: number;
  entries: RawEntry[];
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * 索引 → 核心要的 wire JSON。
 *
 * 前端把像素解析成 `Uint8Array`（渲染与旧算法都直接吃字节），
 * 而核心的 wire 格式是 base64。`JSON.stringify(Uint8Array)` 会变成
 * `{"0":0,"1":255,...}` 这种对象，核心解析失败——
 * 表现是「识别一律返回 null」，不会抛异常。**这个坑真踩过。**
 */
export function indexToWire(index: TemplateIndex): string {
  return JSON.stringify({
    size: index.size,
    entries: index.entries.map((e) => ({
      name: e.name,
      truths: e.truths,
      pixels: bytesToBase64(e.pixels),
    })),
  });
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

/** 解析模板索引 JSON 文本 */
export function parseTemplateIndex(json: string): TemplateIndex {
  const raw = JSON.parse(json) as RawIndex;
  return {
    size: raw.size,
    entries: raw.entries.map((e) => ({
      name: e.name,
      truths: e.truths ?? [],
      pixels: base64ToBytes(e.pixels),
    })),
  };
}

let cachedIndex: TemplateIndex | null = null;
let pendingFetch: Promise<TemplateIndex> | null = null;

/**
 * 懒加载模板索引（首次点击识别才下载，不拖慢首屏）。
 * `url` 需能通过 basePath 访问，调用方传 `"data/template_index.json"`。
 */
export async function loadTemplateIndex(url: string): Promise<TemplateIndex> {
  if (cachedIndex) return cachedIndex;
  if (pendingFetch) return pendingFetch;
  pendingFetch = (async () => {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`模板索引加载失败（HTTP ${res.status}）`);
    }
    cachedIndex = parseTemplateIndex(await res.text());
    return cachedIndex;
  })();
  try {
    return await pendingFetch;
  } finally {
    pendingFetch = null;
  }
}

/**
 * RGBA → 灰度（Rec.601 亮度）。透明像素按白纸处理。
 *
 * 这一条留在前端是合理的：它只跟「浏览器怎么给像素」有关，
 * 与识别算法无关。核心收的是已经算好的 `luma`。
 */
export function rgbaToLuma(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    const a = rgba[p + 3] / 255;
    const r = rgba[p] * a + 255 * (1 - a);
    const g = rgba[p + 1] * a + 255 * (1 - a);
    const b = rgba[p + 2] * a + 255 * (1 - a);
    out[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  }
  return out;
}

/**
 * 单张灰度图 → 最近邻模板 —— **薄壳**，算法在核心 `sheet.rs::normalize_gray`
 * + `match_pixels`（2026-11-30 合并第三份副本）。
 *
 * 引擎未就绪时返回 null（调用方显示「未识别」）：
 * 识别是用户主动点的操作，宁可说没认出来，也不要给半套结果。
 */
export function recognizeLuma(
  index: TemplateIndex,
  width: number,
  height: number,
  luma: Uint8Array,
): TemplateMatch | null {
  if (!isWasmReady()) return null;
  const raw = getWasmSync().recognize_single(
    JSON.stringify({ index: indexToWire(index), width, height, luma: Array.from(luma) }),
  );
  const parsed = JSON.parse(raw) as { match?: TemplateMatch | null; error?: string };
  if (parsed.error) return null;
  return parsed.match ?? null;
}

/** 画布/图片 → 亮度 → 匹配。浏览器环境用，测试里可传入 mock 画布。 */
export function recognizeImageData(
  index: TemplateIndex,
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): TemplateMatch | null {
  return recognizeLuma(index, width, height, rgbaToLuma(data, width, height));
}

/** 图片解码后的最大边长：手机原图 4000px 直接跑中值滤波太慢，等比缩到这个尺寸足够。 */
const MAX_DECODE_SIDE = 512;

/**
 * 把用户选的图片解成 RGBA（仅浏览器）。透明背景按白纸处理，拍照的深色背景也能吃到。
 */
export async function fileToRgba(
  file: File | Blob,
): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_DECODE_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas =
    typeof OffscreenCanvas !== "undefined"
      ? new OffscreenCanvas(width, height)
      : Object.assign(document.createElement("canvas"), { width, height });
  const ctx = (canvas as OffscreenCanvas).getContext("2d") as
    | OffscreenCanvasRenderingContext2D
    | CanvasRenderingContext2D
    | null;
  if (!ctx) throw new Error("无法创建画布上下文");
  // 先铺白纸：透明 PNG 直接读像素会得到全黑，归一化后必然匹配失败
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const imageData = ctx.getImageData(0, 0, width, height);
  return { data: imageData.data, width, height };
}

/** 一步到位：图片文件 → 最佳匹配（浏览器环境） */
export async function recognizeFile(
  index: TemplateIndex,
  file: File | Blob,
): Promise<TemplateMatch | null> {
  const { data, width, height } = await fileToRgba(file);
  return recognizeImageData(index, data, width, height);
}
