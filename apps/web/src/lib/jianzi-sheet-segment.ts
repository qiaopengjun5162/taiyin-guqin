/**
 * 浏览器端整页减字谱识别（模板切分 + 逐格匹配）。
 *
 * 让纯静态站点（无后端、无 LLM）也能识别「电子谱面」整页：把一整页切成
 * 字格，逐格做模板匹配认出减字。
 *
 * **算法在核心**（`crates/taiyin-core/src/sheet.rs`，2026-11-30 从本文件与
 * `crates/taiyin-server/src/sheet_segment.rs` 两处合并）：
 *
 *   3×3 中值（边缘钳位）去斑 → 阈值 128 取墨 → 行投影找行带 →
 *   带内列投影找字格 → **间隙容忍**（白缝 < 0.10×S 不切，S = 最大墨段边长）
 *   → 逐格最近邻匹配。
 *
 * 诚实边界（与 Rust 端一致）：只对**干净电子谱面图**有效（本项目字体渲染 /
 * 清晰二值化扫描）。拍照、手写件的光照、倾斜、笔画粘连超出该算法适用范围。
 */

import {
  fileToRgba,
  rgbaToLuma,
  indexToWire,
  type TemplateIndex,
  type TemplateMatch,
} from "./jianzi-template";
import { getWasmSync, isWasmReady } from "./taiyin-wasm";

const MIN_RUN = 3;
const THRESH = 128;
const COL_GAP_FRAC = 0.10;
const ROW_GAP_FRAC = 0.10;

/** 字格外接框（end-exclusive）。 */
export interface CellBox {
  y0: number;
  y1: number;
  x0: number;
  x1: number;
}

/** 一个字格的识别结果（几何 + 模板匹配）。 */
export interface SheetCellRecognized {
  /** 行号：从上到下，首行 = 0。 */
  row: number;
  /** 列号：从左到右，最左 = 0（减字谱阅读顺序为同排从右到左，前端换算）。 */
  col: number;
  rect: CellBox;
  m: TemplateMatch | null;
}

/*
 * 切分与匹配**全部在核心**（`crates/taiyin-core/src/sheet.rs`）。
 *
 * 迁移前这里是 `crates/taiyin-server/src/sheet_segment.rs` 的手工移植副本，
 * 头注释写着「与 Rust 逐行等价」——那是最危险的注释：它承诺两份永远一样，
 * 却没有任何机制保证。对拍时（2026-11-30）就抓到本文件对应的移植里
 * 有两个真实偏差（漏 median3、缩放输入用了灰度而非二值）。
 *
 * 现在算法只有一份，索引由调用方传入（1.4MB 不编进 WASM）。
 */

/**
 * 整页灰度 → 按行分组的字格外接框。
 *
 * 行从上到下、格从左到右。引擎未就绪时返回空数组：
 * 没有算法就算不出格子，而「假装切出来了」会让调用方拿到一堆空框。
 */
export function segmentSheet(
  width: number,
  height: number,
  luma: Uint8Array,
): CellBox[][] {
  if (!isWasmReady()) return [];
  const raw = getWasmSync().segment_sheet(
    JSON.stringify({ width, height, luma: Array.from(luma) }),
  );
  const parsed = JSON.parse(raw) as { rows?: CellBox[][]; error?: string };
  // 不吞错：尺寸不符说明调用方算错了缓冲区，静默返回空数组会让它
  // 以为「这页没字」，而不是「我传错了」。
  if (parsed.error) throw new Error(parsed.error);
  return parsed.rows ?? [];
}

/**
 * 切分 + 逐格最近邻匹配。
 *
 * 引擎未就绪时返回空数组——识别是用户主动点的操作，宁可让他看到
 * 「没识别出来」，也不要给出半套结果。
 */
export function recognizeSheetCells(
  index: TemplateIndex,
  width: number,
  height: number,
  luma: Uint8Array,
): SheetCellRecognized[] {
  if (!isWasmReady()) return [];
  const raw = getWasmSync().recognize_sheet(
    JSON.stringify({
      // 索引的像素在前端是 Uint8Array，核心的 wire 格式是 base64——
      // 直接 JSON.stringify 会变成对象字面量，核心解析失败且不报错。
      index: indexToWire(index),
      width,
      height,
      luma: Array.from(luma),
    }),
  );
  const parsed = JSON.parse(raw) as {
    cells?: SheetCellRecognized[];
    error?: string;
  };
  if (parsed.error) throw new Error(parsed.error);
  return parsed.cells ?? [];
}

/** 判据说明见上：引擎未就绪时返回空，调用方据此显示「未识别」。 */
/** 一步到位：整页图片文件 → 切分 + 逐格识别（浏览器环境）。 */
export async function recognizeSheetFile(
  index: TemplateIndex,
  file: File | Blob,
): Promise<SheetCellRecognized[]> {
  const { data, width, height } = await fileToRgba(file);
  const luma = rgbaToLuma(data, width, height);
  return recognizeSheetCells(index, width, height, luma);
}
