import { beforeAll, describe, expect, it } from "vitest";

import { loadRealWasm } from "@/lib/__tests__/load-wasm";
import { isComplete, placePitches } from "@/lib/notation";

/**
 * 装真实 WASM。
 *
 * 不装的话每个函数都会走降级分支、返回 `null`，`expect(...).toBeNull()`
 * 反而**全绿**——一组「测了等于没测」的用例（L-043 记过这个形状）。
 */
beforeAll(loadRealWasm);

describe("placePitches：调号决定移调量", () => {
  it("F 大调（一个降号）本来就在 1=F 上，不移调", () => {
    const placed = placePitches([65, 67, 69], -1);
    expect(placed).not.toBeNull();
    expect(placed?.keyOffset).toBe(0);
    expect(placed?.octaveOffset).toBe(0);
  });

  it("C 大调移高纯四度：C D E 变成 1 2 3", () => {
    const placed = placePitches([60, 62, 64], 0);
    expect(placed?.keyOffset).toBe(5);
    expect(placed?.notes.map((n) => n?.number)).toEqual([1, 2, 3]);
    // C4 + 5 = F4，而 F2 是八度 0，所以这条落在「高两个点」的 2 组
    expect(placed?.notes.map((n) => n?.octave)).toEqual([2, 2, 2]);
  });

  it("总位移恒等于「调号位移 + 八度位移」", () => {
    for (const fifths of [-7, -3, -1, 0, 2, 5, 7]) {
      const placed = placePitches([60, 64, 67], fifths);
      expect(placed?.offset).toBe((placed?.keyOffset ?? 0) + (placed?.octaveOffset ?? 0));
    }
  });
});

describe("placePitches：表示不了的音如实报出", () => {
  it("半音进 issues，且在 notes 里留 null 占位", () => {
    const placed = placePitches([60, 61, 62], 0);
    expect(placed?.notes).toHaveLength(3);
    expect(placed?.notes[1]).toBeNull();
    expect(placed?.issues).toEqual([{ index: 1, midi: 61, reason: "chromatic" }]);
    expect(placed && isComplete(placed)).toBe(false);
  });

  it("挑八度只搬整八度，能救音区、救不了半音", () => {
    // C0 = 12：本身太低，但整体升高两个八度就落回正调音区——这是挑八度该干的事
    const rescued = placePitches([12], 0);
    expect(rescued?.octaveOffset).toBe(24);
    expect(rescued?.notes[0]).toEqual({ number: 1, octave: 0 });

    // 半音救不了：移八度是整 12 个半音，音高类别不变，E♭ 永远是 E♭
    const chromatic = placePitches([39], 0);
    expect(chromatic?.issues[0]?.reason).toBe("chromatic");

    // 音区太低且无解：所有候选位移都落不进窗，如实报出
    const hopeless = placePitches([0], 0);
    expect(hopeless?.issues[0]?.reason).toBe("out_of_octaves");
  });

  it("报给用户的是原曲音高，不是移调之后的", () => {
    // C♯4 = 61；移调后是 F♯，用户关心的仍是「我谱子上的第 2 个音」
    const placed = placePitches([61], 0);
    expect(placed?.issues[0]).toEqual({ index: 0, midi: 61, reason: "chromatic" });
  });
});

describe("placePitches：等长是硬契约", () => {
  it("任何输入下 notes 都与 pitches 等长", () => {
    // 半音、越界、正常音混在一起——一个都不许被剔掉
    const pitches = [60, 61, 62, 10, 64, 66];
    const placed = placePitches(pitches, 0);
    expect(placed?.notes).toHaveLength(pitches.length);
    // issues 里的下标恰好指向那些 null
    const nullIndexes = (placed?.notes ?? [])
      .map((note, index) => (note === null ? index : -1))
      .filter((index) => index >= 0);
    expect(placed?.issues.map((issue) => issue.index)).toEqual(nullIndexes);
  });

  it("空输入是「成功的空谱」，不是降级", () => {
    const placed = placePitches([], 0);
    expect(placed).not.toBeNull();
    expect(placed?.notes).toEqual([]);
    expect(placed && isComplete(placed)).toBe(true);
  });
});

describe("placePitches：核心报错时一律降级为 null", () => {
  // 不返回空谱：空谱是结论（这份文件没有音），null 是「还不知道」。
  it("音高里有 NaN（序列化成 null）时降级", () => {
    expect(placePitches([60, Number.NaN], 0)).toBeNull();
  });

  it("音高传成字符串时降级", () => {
    expect(placePitches(["60"] as unknown as number[], 0)).toBeNull();
  });

  it("fifths 传成非数字时降级", () => {
    expect(placePitches([60], "x" as unknown as number)).toBeNull();
  });
});
