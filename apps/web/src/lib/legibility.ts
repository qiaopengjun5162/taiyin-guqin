/**
 * 视觉退化与辨识度实验台（纯 TS，无 DOM / 无 ML 依赖）。
 *
 * ## 为什么需要
 *
 * 借鉴 Astigmo（Andrew Healey, 2026-12）的方法：与其争论「这个字/这个符号
 * 够不够清楚」，不如把「眼睛看花」建成一个可复现的通道——按散光轴位把图形
 * 沿某一方向拖成短条（方向性模糊），再让一个「读图者」去认「它原来是什么」，
 * 把结果记成混淆矩阵。改一个参数（线粗、间距、点的位置）就重跑一遍，
 * 「哪种改法真的更好」就有了可核验的数字，而不是审美口水。
 *
 * ## 与文章原版的差别（如实声明）
 *
 * - 原版用神经网络读 3 字符条带、在 465 个真实字体上训练；这里用
 *   **阈值可见 + 连通域计数**的读图者：先按可见性阈值把模糊后的墨迹二值化
 *   （模拟对比敏感度下限），再数可见连通块。它不模拟「人类先验」，只量
 *   「糊开之后还能不能数出几条线 / 几个点」，适合排版参数的相对比较，
 *   不能当作人眼识别率绝对值。
 * - 之所以不用「模糊图 vs 清晰原型的 L2 距离」：拖影守恒总墨量，L2 等于直接
 *   数墨量，2 条线与 3 条线永远分得开（实测恒 1.00，完全测不出糊）。
 *   真实视觉失手的地方是**相邻线之间的谷底被填平、低于对比阈值而融成一条**，
 *   阈值 + 连通域正好抓住这个机制。
 * - 拖影用一维线扩散核（沿方向等距采样加权平均）近似散光 PSF，不是光学测量。
 * - 这不是临床模型，不替代真实用户测试；它只保证**改动前后可对比、可回归**。
 *
 * ## 为什么不用 canvas / 图像库
 *
 * 测试在 jsdom / node 里跑，没有像素渲染器；且我们需要逐字节确定性
 * （固定种子 → 相同矩阵），纯 Float32 位图 + 4×4 超采样足够表达
 * 2~4px 量级的线宽、点径与亚像素间距。
 */

/** 灰度位图：行优先覆盖度，0 = 纸面，1 = 满墨。 */
export interface Bitmap {
  width: number;
  height: number;
  data: Float32Array;
}

/** 方向性拖影参数（散光模拟）。 */
export interface SmearOptions {
  /** 拖影方向角（度）：90 = 竖直拖影（点向上下拉成竖条），0 = 水平拖影。 */
  angleDeg: number;
  /** 拖影总长度（设备像素）：越大越糊。 */
  lengthPx: number;
  /** 沿拖影方向的采样点数；缺省 9。 */
  taps?: number;
}

/** 像素矩形区域（左闭右开，单位 = 位图像素）。 */
export interface PixelRegion {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface ComponentOptions {
  /** 可见性阈值（缺省 `VISIBILITY_THRESHOLD`）。 */
  threshold?: number;
  /** 连通块最小面积（位图像素²，缺省 1）；小于它的噪点不算一个可见符号。 */
  minArea?: number;
}

/** 缺省可见性阈值：覆盖度低于 25% 视为纸面（模拟对比敏感度下限）。 */
export const VISIBILITY_THRESHOLD = 0.25;

/** 4×4 子采样点（像素内归一化坐标）。 */
const SUB_OFFSETS = [0.125, 0.375, 0.625, 0.875] as const;
const DEFAULT_TAPS = 9;

/** 建一张空位图（全 0）。尺寸必须为正整数。 */
export function createBitmap(width: number, height: number): Bitmap {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError(`Bitmap 尺寸必须为正整数：${width}×${height}`);
  }
  return { width, height, data: new Float32Array(width * height) };
}

/** 复制一张位图（避免实验里共享可变缓冲）。 */
export function cloneBitmap(bitmap: Bitmap): Bitmap {
  return {
    width: bitmap.width,
    height: bitmap.height,
    data: new Float32Array(bitmap.data),
  };
}

function coverageRect(px: number, py: number, x: number, y: number, w: number, h: number): number {
  let hits = 0;
  for (const sy of SUB_OFFSETS) {
    const sampleY = py + sy;
    if (sampleY < y || sampleY >= y + h) continue;
    for (const sx of SUB_OFFSETS) {
      const sampleX = px + sx;
      if (sampleX >= x && sampleX < x + w) hits++;
    }
  }
  return hits / 16;
}

function coverageCircle(
  px: number,
  py: number,
  cx: number,
  cy: number,
  r2: number,
): number {
  let hits = 0;
  for (const sy of SUB_OFFSETS) {
    const dy = py + sy - cy;
    for (const sx of SUB_OFFSETS) {
      const dx = px + sx - cx;
      if (dx * dx + dy * dy <= r2) hits++;
    }
  }
  return hits / 16;
}

/**
 * 画实心矩形（支持亚像素坐标，4×4 超采样抗锯齿）。
 *
 * 用 `max` 叠加而不是加法：重叠的墨不叠加成 >1 的黑度，和真实「墨迹并集」一致。
 */
export function fillRect(
  bitmap: Bitmap,
  x: number,
  y: number,
  w: number,
  h: number,
  value = 1,
): void {
  if (w <= 0 || h <= 0) return;
  const x0 = Math.max(0, Math.floor(x));
  const x1 = Math.min(bitmap.width, Math.ceil(x + w));
  const y0 = Math.max(0, Math.floor(y));
  const y1 = Math.min(bitmap.height, Math.ceil(y + h));
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      const cov = coverageRect(px, py, x, y, w, h);
      if (cov <= 0) continue;
      const idx = py * bitmap.width + px;
      bitmap.data[idx] = Math.max(bitmap.data[idx], value * cov);
    }
  }
}

/** 画实心圆（4×4 超采样抗锯齿；`r <= 0` 不画）。 */
export function fillCircle(
  bitmap: Bitmap,
  cx: number,
  cy: number,
  r: number,
  value = 1,
): void {
  if (r <= 0) return;
  const r2 = r * r;
  const x0 = Math.max(0, Math.floor(cx - r));
  const x1 = Math.min(bitmap.width, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r));
  const y1 = Math.min(bitmap.height, Math.ceil(cy + r));
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      const cov = coverageCircle(px, py, cx, cy, r2);
      if (cov <= 0) continue;
      const idx = py * bitmap.width + px;
      bitmap.data[idx] = Math.max(bitmap.data[idx], value * cov);
    }
  }
}

/** 可复现的 32 位 PRNG（mulberry32）；固定种子 → 相同序列。 */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 方向性拖影：沿 `angleDeg` 把每个像素的墨按权重摊到一条短线上。
 *
 * 权重用三角核（中间重、两端轻），按 taps 个采样点求平均。
 * 竖直拖影（90°）会把横线向上下抹开——这正是横向减时线/八度点在
 * 竖向散光下最先糊掉的原因；竖直笔画沿拖影方向延伸，反而更能保住。
 */
export function smear(bitmap: Bitmap, options: SmearOptions): Bitmap {
  const { angleDeg, lengthPx } = options;
  const taps = options.taps ?? DEFAULT_TAPS;
  if (!Number.isInteger(taps) || taps < 1) {
    throw new RangeError(`taps 必须为正整数：${taps}`);
  }
  if (lengthPx <= 0) return cloneBitmap(bitmap);

  const rad = (angleDeg * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  const offsets = new Float32Array(taps);
  const weights = new Float32Array(taps);
  const halfSpan = lengthPx / 2;
  let weightSum = 0;
  for (let i = 0; i < taps; i++) {
    const t = ((i + 0.5) / taps - 0.5) * lengthPx;
    offsets[i] = t;
    // 端点权重不为 0：t 在 [-L/2, L/2] 内，分母留出半个采样步长
    weights[i] = 1 - Math.abs(t) / (halfSpan + lengthPx / taps);
    weightSum += weights[i];
  }

  const out = createBitmap(bitmap.width, bitmap.height);
  const { width, height, data } = bitmap;
  const invWeightSum = 1 / weightSum;
  // 热点内循环：把双线性采样内联展开（与 sampleBilinear 逐运算等价，但不建闭包），
  // 否则整轮实验（数百次拖影 × 数千像素 × 9 taps）在 CI 并行负载下会超时。
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let i = 0; i < taps; i++) {
        const t = offsets[i];
        const sx = x + dx * t;
        const sy = y + dy * t;
        // 越界语义：越出位图外即纸面（0）；恰落在右/下边界线上同样贡献 0
        if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue;
        const x0 = Math.floor(sx);
        const y0 = Math.floor(sy);
        const fx = sx - x0;
        const fy = sy - y0;
        const topLeft = data[y0 * width + x0];
        const topRight = x0 + 1 < width ? data[y0 * width + x0 + 1] : 0;
        const bottomLeft = y0 + 1 < height ? data[(y0 + 1) * width + x0] : 0;
        const bottomRight =
          y0 + 1 < height && x0 + 1 < width ? data[(y0 + 1) * width + x0 + 1] : 0;
        const top = topLeft * (1 - fx) + topRight * fx;
        const bottom = bottomLeft * (1 - fx) + bottomRight * fx;
        sum += weights[i] * (top * (1 - fy) + bottom * fy);
      }
      out.data[y * width + x] = sum * invWeightSum;
    }
  }
  return out;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * 阈值可见 + 4 邻接连通域计数（「读图者」）。
 *
 * 1. 覆盖度 `< threshold` 的像素视为纸面（对比敏感度下限：拖影把墨摊薄后，
 *    细线/小点会整块低于阈值而「看不见」）；
 * 2. 在 `region` 内对可见像素做 4 邻接 BFS（对角相接不算连通——真实笔画
 *    对角相触时人眼也常看成两块）；
 * 3. 面积 `< minArea` 的连通块当噪点/抗锯齿毛边丢弃。
 *
 * 返回可见连通块数量。`region` 缺省为整张位图；越界坐标自动裁到图内。
 */
export function countVisibleComponents(
  bitmap: Bitmap,
  region?: PixelRegion,
  options: ComponentOptions = {},
): number {
  const threshold = options.threshold ?? VISIBILITY_THRESHOLD;
  const minArea = options.minArea ?? 1;
  const x0 = clamp(Math.floor(region?.x0 ?? 0), 0, bitmap.width);
  const x1 = clamp(Math.ceil(region?.x1 ?? bitmap.width), 0, bitmap.width);
  const y0 = clamp(Math.floor(region?.y0 ?? 0), 0, bitmap.height);
  const y1 = clamp(Math.ceil(region?.y1 ?? bitmap.height), 0, bitmap.height);
  if (x0 >= x1 || y0 >= y1) return 0;

  const { width, height, data } = bitmap;
  const visited = new Uint8Array(width * height);
  let count = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const start = y * width + x;
      if (visited[start] || data[start] < threshold) continue;
      visited[start] = 1;
      let area = 0;
      const stack: number[] = [start];
      while (stack.length > 0) {
        const current = stack.pop() as number;
        area += 1;
        const cx = current % width;
        const cy = (current - cx) / width;
        // 4 邻接（不建临时数组，热点内循环）
        if (cx + 1 < x1) {
          const ni = current + 1;
          if (!visited[ni] && data[ni] >= threshold) {
            visited[ni] = 1;
            stack.push(ni);
          }
        }
        if (cx > x0) {
          const ni = current - 1;
          if (!visited[ni] && data[ni] >= threshold) {
            visited[ni] = 1;
            stack.push(ni);
          }
        }
        if (cy + 1 < y1) {
          const ni = current + width;
          if (!visited[ni] && data[ni] >= threshold) {
            visited[ni] = 1;
            stack.push(ni);
          }
        }
        if (cy > y0) {
          const ni = current - width;
          if (!visited[ni] && data[ni] >= threshold) {
            visited[ni] = 1;
            stack.push(ni);
          }
        }
      }
      if (area >= minArea) count += 1;
    }
  }
  return count;
}
