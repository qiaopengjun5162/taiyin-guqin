/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, beforeAll } from "vitest";
import { loadRealWasm } from "./load-wasm";
import {
  TEMPO_LADDER,
  clearedCount,
  coreTempoLadder,
  isCleared,
  joinTempo,
  nearestTempo,
  nextTempo,
  nextUnclearedIndex,
  readProgress,
  recordTempo,
  scoreProgressKey,
  stickingPoints,
  writeProgress,
  type PhraseProgress,
} from "../practice-progress";

/**
 * 档位口径（档梯、过关、只升不降、卡点排序）已迁进 Rust，这里守的是**薄壳**：
 * 调用真的走到核心、对象引用在「没升档」时不变、引擎挂了朝「没练过」退化。
 * 不装载真实产物的话前两条全是空跑——绿了也没有意义。
 */
beforeAll(loadRealWasm);

/**
 * 谱的身份键必须在**引擎就绪之后**才算。
 *
 * 这一行原本写在模块级，迁移之后它拿到的是降级值 `""`：于是下面所有
 * 「存进去能读回来」都写在同一个空键上，彼此覆盖、各自绿。
 * 薄壳的降级把失败变得安静，测试就得自己把顺序扎住。
 */
let KEY: string;
beforeAll(() => {
  KEY = scoreProgressKey(null, "花非花", 12);
  expect(KEY).not.toBe("");
});

describe("档位", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("等距 0.1：再快一档永远指同一件事", () => {
    expect(TEMPO_LADDER).toEqual([0.5, 0.6, 0.7, 0.8, 0.9, 1]);
    for (let i = 1; i < TEMPO_LADDER.length; i++) {
      expect(TEMPO_LADDER[i] - TEMPO_LADDER[i - 1]).toBeCloseTo(0.1, 6);
    }
  });

  it("按钮表与核心的档梯逐项一致——抄错一份不该靠人眼发现", () => {
    // 上面那条比对的是「等距」，就算整条表往上挪 0.1 也照样绿；
    // 这一条拿核心的 `TEMPO_LADDER` 做真值。
    expect(coreTempoLadder()).toEqual([...TEMPO_LADDER]);
  });

  it("下一档从第一个更大的算起——旧数据 0.75 要跳 0.8，不能退回 0.7", () => {
    expect(nextTempo(0.6)).toBe(0.7);
    expect(nextTempo(0.75)).toBe(0.8);
    expect(nextTempo(1)).toBeNull();
    expect(nextTempo(1.2)).toBeNull();
  });

  it("1× 才算到原速", () => {
    expect(isCleared(1)).toBe(true);
    expect(isCleared(0.99)).toBe(false);
    expect(isCleared(0)).toBe(false);
  });

  it("把旧倍率吸附回档位", () => {
    expect(nearestTempo(0.74)).toBe(0.7);
    expect(nearestTempo(0.76)).toBe(0.8);
    expect(nearestTempo(3)).toBe(1);
    // 0.65 看着在正中间，但 `0.7 - 0.65 < 0.65 - 0.6`（浮点表示所限）→ 0.7。
    // 断言它等于核心的行为，而不是等于「数学上应该」的答案。
    expect(nearestTempo(0.65)).toBe(0.7);
  });
});

describe("合练档位", () => {
  it("取两句里更慢的那句：快的那句等一等，慢的那句不追", () => {
    expect(joinTempo(1, 0.7, 0.6)).toBe(0.7);
    expect(joinTempo(0.7, 1, 0.6)).toBe(0.7);
    expect(joinTempo(0.8, 0.8, 0.6)).toBe(0.8);
  });

  it("没练过的那句按手选的档位算，不会比手选更快", () => {
    expect(joinTempo(1, 0, 0.6)).toBe(0.6);
    expect(joinTempo(0, 1, 0.6)).toBe(0.6);
    expect(joinTempo(0, 0, 0.9)).toBe(0.9);
  });
});

describe("谱的身份", () => {
  it("社区 id 优先，没有就用 local；曲名两端空格不算数", () => {
    expect(scoreProgressKey("abc", "花非花", 12)).toBe("abc|花非花|12");
    expect(scoreProgressKey(null, " 花非花 ", 12)).toBe("local|花非花|12");
  });

  it("音数变了就是另一份进度——谱改了，旧成绩不许挂在新的句上", () => {
    expect(scoreProgressKey(null, "花非花", 12)).not.toBe(scoreProgressKey(null, "花非花", 13));
  });
});

describe("读写", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("没记过等于空", () => {
    expect(readProgress(KEY)).toEqual({});
  });

  it("存进去能读回来", () => {
    writeProgress(KEY, { "0-3-4": 0.8 });
    expect(readProgress(KEY)).toEqual({ "0-3-4": 0.8 });
  });

  it("内容坏了当没练过，而不是抛错让页面白屏", () => {
    window.localStorage.setItem(`taiyin.practiceProgress.v1:${KEY}`, "not json");
    expect(readProgress(KEY)).toEqual({});
    window.localStorage.setItem(`taiyin.practiceProgress.v1:${KEY}`, "[1,2]");
    expect(readProgress(KEY)).toEqual({});
    window.localStorage.setItem(
      `taiyin.practiceProgress.v1:${KEY}`,
      JSON.stringify({ good: 0.6, bad: "0.8", zero: 0, nan: null }),
    );
    expect(readProgress(KEY)).toEqual({ good: 0.6 });
  });
});

describe("记录成绩", () => {
  it("只升不降：今天手冷没走到 0.8×，不该把昨天的记录抹掉", () => {
    const first = recordTempo({}, "s1", 0.8);
    expect(recordTempo(first, "s1", 0.6)).toBe(first); // 没变就返回同一个对象
    expect(recordTempo(first, "s1", 0.9)).toEqual({ s1: 0.9 });
  });

  it("没过原速的句子不计数，过了一起算", () => {
    const progress: PhraseProgress = { a: 1, b: 0.9, c: 1 };
    expect(clearedCount(["a", "b", "c"], progress)).toBe(2);
  });

  it("下一句从谱面顺序里找第一个没过的；全过了就没有下一句", () => {
    expect(nextUnclearedIndex(["a", "b", "c"], { a: 1, b: 0.7, c: 1 })).toBe(1);
    expect(nextUnclearedIndex(["a", "b"], { a: 1, b: 1 })).toBeNull();
    expect(nextUnclearedIndex([], {})).toBeNull();
  });
});

describe("卡点句", () => {
  it("练过但没到原速的才算卡住：没碰过的和已过的都不进", () => {
    const got = stickingPoints(["a", "b", "c", "d"], { b: 0.6, c: 1, d: 0.8 });
    // a 没练过（0）不进；c 到原速不进
    expect(got.map((s) => s.index)).toEqual([1, 3]);
    expect(got.map((s) => s.best)).toEqual([0.6, 0.8]);
  });

  it("最慢的排前面，同档按谱面顺序", () => {
    const got = stickingPoints(
      ["a", "b", "c", "d"],
      { a: 0.8, b: 0.5, c: 0.8, d: 0.6 },
      10, // 不设上限，专门看排序
    );
    expect(got.map((s) => s.index)).toEqual([1, 3, 0, 2]);
    expect(got.map((s) => s.best)).toEqual([0.5, 0.6, 0.8, 0.8]);
  });

  it("只取前几个，避免变成全谱待办", () => {
    const keys = ["a", "b", "c", "d", "e"];
    const progress: PhraseProgress = { a: 0.5, b: 0.5, c: 0.5, d: 0.5, e: 0.5 };
    expect(stickingPoints(keys, progress)).toHaveLength(3);
    expect(stickingPoints(keys, progress, 2)).toHaveLength(2);
    // limit <= 0 视为不限制
    expect(stickingPoints(keys, progress, 0)).toHaveLength(5);
  });

  it("零档位不算卡住——那是没走到过，不是走到了但抖", () => {
    expect(stickingPoints(["a"], { a: 0 })).toEqual([]);
    expect(stickingPoints([], {})).toEqual([]);
  });
});

/**
 * 薄壳的降级契约：口径全在核心，核心说「这个输入不合法」时薄壳必须朝
 * **「没练过」** 一侧退化，而不是把异常扔给面板。
 *
 * 这里的错输入用 `NaN` / 错类型造：`JSON.stringify(NaN)` 是 `null`，
 * 反序列化成 `f64` 当场失败，正好就是「核心报错」那条路径。
 *
 * 降级方向的理由：整套 UI 的风险不是「少报」，而是「假报」。
 * 凭空画出一根「已到原速」的朱砂线，比让人从最慢一档重新试一遍伤人。
 */
describe("核心报错时朝「没练过」退化", () => {
  it("过关判定与下一档退化成「未过关 / 没有下一档」", () => {
    expect(isCleared(Number.NaN)).toBe(false);
    expect(nextTempo(Number.NaN)).toBeNull();
    // 吸附失败时原样返回，不自作主张抬到某一档
    expect(nearestTempo(Number.NaN)).toBeNaN();
  });

  it("谱的身份退化成空键——空键从来没被写过，读回的是空进度", () => {
    const key = scoreProgressKey(null, undefined as unknown as string, 3);
    expect(key).toBe("");
    expect(readProgress(key)).toEqual({});
  });

  it("记成绩失败时返回原对象：不覆盖已有记录、也不引发重渲染", () => {
    const prev: PhraseProgress = { s1: 0.8 };
    const next = recordTempo(prev, "s1", Number.NaN);
    expect(next).toBe(prev);
  });

  it("合练退回手选档位：那是人刚刚亲手拨上去的", () => {
    expect(joinTempo(Number.NaN, 1, 0.6)).toBe(0.6);
  });

  it("计数退化成 0，下一句指向第一句", () => {
    const broken = { a: "0.8" } as unknown as PhraseProgress;
    expect(clearedCount(undefined as unknown as string[], {})).toBe(0);
    expect(nextUnclearedIndex(["a", "b"], broken)).toBe(0);
    // 真没有句子时仍然是 null，不会凭空指一个不存在的下标
    expect(nextUnclearedIndex([], broken)).toBeNull();
  });

  it("卡点列表退化成空：编不出理由的「卡住」没有可用价值", () => {
    expect(stickingPoints(["a"], { a: "0.8" } as unknown as PhraseProgress)).toEqual([]);
  });
});
