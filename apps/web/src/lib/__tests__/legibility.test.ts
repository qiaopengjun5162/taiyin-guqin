/**
 * 视觉退化与辨识度实验台（`lib/legibility.ts`）单测。
 *
 * 覆盖：确定性 PRNG、位图抗锯齿绘制（亚像素/裁剪/并集）、方向性拖影
 * （能量守恒 + 方向性 + 边界采样 + 参数校验）、阈值可见 + 4 邻接连通域计数。
 * 这些是「谱面抗糊参数」结论的地基：地基的数学性质错了，后面的混淆矩阵
 * 再漂亮也不可信。
 */
import { describe, it, expect } from "vitest";
import {
  VISIBILITY_THRESHOLD,
  cloneBitmap,
  countVisibleComponents,
  createBitmap,
  fillCircle,
  fillRect,
  mulberry32,
  smear,
  type Bitmap,
} from "../legibility";

function sumData(bitmap: Bitmap): number {
  let total = 0;
  for (const v of bitmap.data) total += v;
  return total;
}

describe("createBitmap / cloneBitmap", () => {
  it("建出全 0 位图，尺寸必须为正整数", () => {
    const b = createBitmap(4, 3);
    expect(b.width).toBe(4);
    expect(b.height).toBe(3);
    expect(b.data.length).toBe(12);
    expect(sumData(b)).toBe(0);

    for (const [w, h] of [
      [0, 3],
      [3, 0],
      [-1, 3],
      [2.5, 3],
      [3, 2.5],
    ] as const) {
      expect(() => createBitmap(w, h)).toThrow(RangeError);
    }
  });

  it("cloneBitmap 是独立副本，改副本不影响原图", () => {
    const b = createBitmap(2, 2);
    b.data[0] = 0.75;
    const copy = cloneBitmap(b);
    expect(Array.from(copy.data)).toEqual(Array.from(b.data));
    copy.data[0] = 0;
    expect(b.data[0]).toBe(0.75);
  });
});

describe("fillRect", () => {
  it("整像素覆盖为 1；亚像素坐标按 4×4 超采样给出覆盖度", () => {
    const b = createBitmap(4, 2);
    fillRect(b, 0, 0, 2, 2);
    expect(b.data[0]).toBe(1);
    expect(b.data[1]).toBe(1);
    expect(b.data[2]).toBe(0);

    const half = createBitmap(4, 2);
    // 横向覆盖一半：像素 0 内 4 个采样点里只有 x=0.625/0.875 落在 [0.5, 1.5)
    fillRect(half, 0.5, 0, 1, 2);
    expect(half.data[0]).toBeCloseTo(0.5, 5);
    expect(half.data[1]).toBeCloseTo(0.5, 5);
  });

  it("重叠用 max 并集而不是相加；value 可指定墨度", () => {
    const b = createBitmap(2, 2);
    fillRect(b, 0, 0, 2, 2, 0.4);
    fillRect(b, 0, 0, 2, 2, 0.4);
    expect(b.data[0]).toBeCloseTo(0.4, 5);
    fillRect(b, 0, 0, 1, 1, 1);
    expect(b.data[0]).toBe(1);
    fillRect(b, 1, 0, 1, 1, 0.4);
    expect(b.data[1]).toBeCloseTo(0.4, 5);
  });

  it("宽高非正不画；越界部分自动裁掉；极小矩形覆盖为 0 时跳过", () => {
    const b = createBitmap(3, 3);
    fillRect(b, 0, 0, 0, 2);
    fillRect(b, 0, 0, 2, 0);
    expect(sumData(b)).toBe(0);

    fillRect(b, -2, -2, 4, 4);
    expect(b.data[0]).toBe(1);
    expect(b.data[4]).toBe(1);
    expect(b.data[5]).toBe(0);

    const tiny = createBitmap(2, 2);
    fillRect(tiny, 0.01, 0.01, 0.03, 0.03);
    expect(sumData(tiny)).toBe(0);
  });
});

describe("fillCircle", () => {
  it("圆心像素满覆盖，面积接近 πr²，越界自动裁剪", () => {
    const b = createBitmap(16, 16);
    fillCircle(b, 8, 8, 3);
    expect(b.data[8 * 16 + 8]).toBe(1);
    const area = sumData(b);
    expect(area).toBeGreaterThan(Math.PI * 9 * 0.9);
    expect(area).toBeLessThan(Math.PI * 9 * 1.1);
    expect(b.data[0]).toBe(0);

    const edge = createBitmap(4, 4);
    fillCircle(edge, 0, 0, 2);
    expect(edge.data[0]).toBe(1);
    expect(sumData(edge)).toBeLessThan(Math.PI * 4);
  });

  it("半径非正不画；极小圆覆盖为 0 时跳过", () => {
    const b = createBitmap(4, 4);
    fillCircle(b, 2, 2, 0);
    fillCircle(b, 2, 2, -1);
    expect(sumData(b)).toBe(0);

    fillCircle(b, 0.02, 0.02, 0.01);
    expect(sumData(b)).toBe(0);
  });
});

describe("mulberry32", () => {
  it("同种子同序列，异种子不同序列，值落在 [0, 1)", () => {
    const a = mulberry32(20261225);
    const b = mulberry32(20261225);
    const c = mulberry32(20261226);
    const seqA = Array.from({ length: 5 }, () => a());
    const seqB = Array.from({ length: 5 }, () => b());
    const seqC = Array.from({ length: 5 }, () => c());
    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
    for (const v of seqA) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe("smear（方向性拖影）", () => {
  it("taps 非正整数或长度为非正时的边界行为", () => {
    const b = createBitmap(2, 2);
    expect(() => smear(b, { angleDeg: 90, lengthPx: 2, taps: 0 })).toThrow(RangeError);
    expect(() => smear(b, { angleDeg: 90, lengthPx: 2, taps: 1.5 })).toThrow(RangeError);

    fillRect(b, 0, 0, 1, 1);
    const zero = smear(b, { angleDeg: 90, lengthPx: 0 });
    expect(Array.from(zero.data)).toEqual(Array.from(b.data));
    expect(zero).not.toBe(b);
    const neg = smear(b, { angleDeg: 0, lengthPx: -2 });
    expect(Array.from(neg.data)).toEqual(Array.from(b.data));
  });

  it("内部拖影守恒总墨量（不增不减），且结果确定可复现", () => {
    const b = createBitmap(24, 24);
    fillRect(b, 4, 11, 16, 2);
    const before = sumData(b);
    const s1 = smear(b, { angleDeg: 90, lengthPx: 4 });
    const s2 = smear(b, { angleDeg: 90, lengthPx: 4 });
    expect(Array.from(s1.data)).toEqual(Array.from(s2.data));
    expect(sumData(s1)).toBeCloseTo(before, 4);
  });

  it("竖直拖影把横线向上下抹开、不向左右；水平拖影反之", () => {
    const bar = createBitmap(24, 24);
    fillRect(bar, 4, 11, 16, 2); // 横线：y 11~13, x 4~20

    const vertical = smear(bar, { angleDeg: 90, lengthPx: 4 });
    // 抹到横线上下方的行，但列范围不变
    expect(vertical.data[9 * 24 + 12]).toBeGreaterThan(0);
    expect(vertical.data[8 * 24 + 12]).toBe(0);
    expect(vertical.data[11 * 24 + 2]).toBe(0);

    const horizontal = smear(bar, { angleDeg: 0, lengthPx: 4 });
    // 抹到横线左右两侧的列，但行范围不变
    expect(horizontal.data[11 * 24 + 2]).toBeGreaterThan(0);
    expect(horizontal.data[11 * 24 + 1]).toBe(0);
    expect(horizontal.data[9 * 24 + 12]).toBe(0);
  });

  it("拖影采样越过位图边界时按纸面（0）处理，不越界崩溃", () => {
    const small = createBitmap(2, 2);
    small.data[0] = 1;
    small.data[1] = 1;
    small.data[2] = 1;
    small.data[3] = 1;
    // 覆盖四个出界方向：右/下（0°/90°）、左/上（180°/270° 附近）
    for (const angleDeg of [0, 45, 90, 135, 225, 270, 315]) {
      const out = smear(small, { angleDeg, lengthPx: 3, taps: 5 });
      expect(out.width).toBe(2);
      expect(out.height).toBe(2);
      for (const v of out.data) {
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
      }
      // 扩散到图外会丢能量，所以总和只能 <= 原总和
      expect(sumData(out)).toBeLessThanOrEqual(4.0001);
    }
  });
});

describe("countVisibleComponents（阈值可见 + 4 邻接连通域）", () => {
  it("缺省阈值为 0.25；空图 / 低于阈值 / 噪点小于最小面积都数不到", () => {
    expect(VISIBILITY_THRESHOLD).toBe(0.25);

    const empty = createBitmap(4, 4);
    expect(countVisibleComponents(empty)).toBe(0);

    const faint = createBitmap(4, 4);
    fillRect(faint, 0, 0, 2, 2, 0.2);
    expect(countVisibleComponents(faint)).toBe(0);
    expect(countVisibleComponents(faint, undefined, { threshold: 0.15 })).toBe(1);

    const speck = createBitmap(4, 4);
    fillRect(speck, 0, 0, 1, 1);
    expect(countVisibleComponents(speck)).toBe(1);
    expect(countVisibleComponents(speck, undefined, { minArea: 2 })).toBe(0);
    expect(countVisibleComponents(speck, undefined, { threshold: 2 })).toBe(0);
  });

  it("4 邻接：上下左右相邻算 1 块，对角相接算 2 块", () => {
    const adj = createBitmap(4, 4);
    fillRect(adj, 0, 0, 2, 1);
    fillRect(adj, 2, 0, 1, 1);
    expect(countVisibleComponents(adj)).toBe(1);

    const diagonal = createBitmap(4, 4);
    fillRect(diagonal, 1, 1, 1, 1);
    fillRect(diagonal, 2, 2, 1, 1);
    expect(countVisibleComponents(diagonal)).toBe(2);

    // L 形：扫描先碰到右上角，BFS 必须能向左、向下回头找到其余像素
    const lShape = createBitmap(4, 4);
    fillRect(lShape, 2, 0, 1, 2);
    fillRect(lShape, 0, 1, 2, 1);
    expect(countVisibleComponents(lShape)).toBe(1);

    const twoBlobs = createBitmap(8, 4);
    fillRect(twoBlobs, 0, 0, 2, 2);
    fillRect(twoBlobs, 5, 1, 3, 2);
    expect(countVisibleComponents(twoBlobs)).toBe(2);
    // 4 像素的小块被 minArea=5 滤掉，6 像素的保留 → 只剩 1 块
    expect(countVisibleComponents(twoBlobs, undefined, { minArea: 5 })).toBe(1);
    expect(countVisibleComponents(twoBlobs, undefined, { minArea: 7 })).toBe(0);
  });

  it("region 限定统计范围并自动裁到图内；空区域返回 0", () => {
    const b = createBitmap(8, 4);
    fillRect(b, 0, 0, 2, 2);
    fillRect(b, 5, 1, 2, 2);
    expect(countVisibleComponents(b, { x0: 0, y0: 0, x1: 3, y1: 4 })).toBe(1);
    expect(countVisibleComponents(b, { x0: 4, y0: 0, x1: 8, y1: 4 })).toBe(1);
    // 越界坐标自动裁到图内
    expect(
      countVisibleComponents(b, { x0: -5, y0: -5, x1: 99, y1: 99 }),
    ).toBe(2);
    // 区域完全在图外 / 起止颠倒 → 空区域
    expect(countVisibleComponents(b, { x0: 10, y0: 0, x1: 20, y1: 4 })).toBe(0);
    expect(countVisibleComponents(b, { x0: 3, y0: 0, x1: 2, y1: 4 })).toBe(0);
    // 区域把一块 blob 切成两半时，只数区域内的部分
    expect(countVisibleComponents(b, { x0: 0, y0: 0, x1: 1, y1: 2 })).toBe(1);
  });
});
