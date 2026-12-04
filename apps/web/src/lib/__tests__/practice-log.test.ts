import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadRealWasm } from "./load-wasm";
import {
  EMPTY_RANGE,
  __resetPracticeStoreForTests,
  addEntry,
  defaultRecordingName,
  deleteEntry,
  deleteRecording,
  formatDuration,
  getRecordingBlob,
  isPersistentStorage,
  lastPracticeGapDays,
  listEntries,
  listRecordings,
  localDateKey,
  monthRange,
  recentDays,
  renameRecording,
  saveRecording,
  streakDays,
  summarize,
  updateEntryNote,
  weekRange,
  type PracticeEntry,
} from "../practice-log";

/**
 * 日历口径（周/月窗口、连续天数、逐日条带）已迁进 Rust，薄壳在引擎未就绪时
 * 返回空窗口——不装载真实产物，这里断言的全是降级路径，绿了也没有意义。
 */
beforeAll(loadRealWasm);

/** 造一条记录，只关心日期/时长，其余给默认值。 */
function entry(date: string, seconds: number, scoreTitle = "良宵引"): PracticeEntry {
  return {
    id: `${date}-${scoreTitle}-${seconds}`,
    date,
    createdAt: `${date}T10:00:00.000Z`,
    scoreTitle,
    seconds,
    note: "",
    source: "manual",
  };
}

beforeEach(() => {
  __resetPracticeStoreForTests();
});

describe("日期键与区间", () => {
  it("用本地日期而不是 UTC（晚上练琴不会记到昨天）", () => {
    // 东八区 23:30 若用 toISOString 会变成次日的 15:30
    expect(localDateKey(new Date(2026, 10, 2, 23, 30))).toBe("2026-11-02");
    expect(localDateKey(new Date(2026, 0, 5))).toBe("2026-01-05");
  });

  it("本周从周一起算", () => {
    // 2026-11-02 是周一
    expect(weekRange(new Date(2026, 10, 2))).toEqual({
      from: "2026-11-02",
      to: "2026-11-08",
    });
    // 同一周的周日
    expect(weekRange(new Date(2026, 10, 8))).toEqual({
      from: "2026-11-02",
      to: "2026-11-08",
    });
    // 下周一
    expect(weekRange(new Date(2026, 10, 9))).toEqual({
      from: "2026-11-09",
      to: "2026-11-15",
    });
  });

  it("本月区间取首末日（含闰年二月）", () => {
    expect(monthRange(new Date(2026, 10, 2))).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(monthRange(new Date(2024, 1, 10))).toEqual({
      from: "2024-02-01",
      to: "2024-02-29",
    });
  });
});

describe("汇总", () => {
  it("只算区间内，累计时长按天去重统计天数", () => {
    const entries = [
      entry("2026-11-02", 600),
      entry("2026-11-02", 300, "流水"),
      entry("2026-11-05", 120),
      entry("2026-10-31", 999), // 区间外
    ];
    const s = summarize(entries, "2026-11-02", "2026-11-08");
    expect(s.seconds).toBe(1020);
    expect(s.days).toBe(2);
    expect(s.entryCount).toBe(3);
  });

  it("曲目分布按时长降序，空标题归「未记曲目」", () => {
    const entries = [
      entry("2026-11-02", 100, "良宵引"),
      entry("2026-11-03", 400, "良宵引"),
      entry("2026-11-04", 200, "  "),
    ];
    const s = summarize(entries, "2026-11-01", "2026-11-30");
    expect(s.byScore).toEqual([
      { title: "良宵引", seconds: 500 },
      { title: "未记曲目", seconds: 200 },
    ]);
  });

  it("空记录汇总是零，不是 NaN", () => {
    expect(summarize([], "2026-11-01", "2026-11-30")).toEqual({
      seconds: 0,
      days: 0,
      entryCount: 0,
      byScore: [],
    });
  });
});

describe("连续打卡", () => {
  const today = new Date(2026, 10, 2); // 周一

  it("今天练了：从今天往回数", () => {
    expect(streakDays([entry("2026-11-02", 60), entry("2026-11-01", 60)], today)).toBe(2);
  });

  it("今天还没练：从昨天往回数，不显示 0", () => {
    expect(streakDays([entry("2026-11-01", 60), entry("2026-10-31", 60)], today)).toBe(2);
  });

  it("中间断了就停在那里", () => {
    expect(
      streakDays(
        [entry("2026-11-02", 60), entry("2026-10-31", 60), entry("2026-10-30", 60)],
        today,
      ),
    ).toBe(1);
  });

  it("同一天记两笔只算一天", () => {
    expect(streakDays([entry("2026-11-02", 60), entry("2026-11-02", 90, "流水")], today)).toBe(1);
  });

  it("没有任何记录是 0", () => {
    expect(streakDays([], today)).toBe(0);
  });
});

describe("时长文案", () => {
  it.each([
    [0, "0 秒"],
    [45, "45 秒"],
    [60, "1 分钟"],
    [750, "12 分 30 秒"],
    [3600, "1 小时"],
    [3900, "1 小时 5 分"],
  ])("%i 秒 → %s", (seconds, text) => {
    expect(formatDuration(seconds)).toBe(text);
  });
});

describe("记录存储（IndexedDB 不可用时退化为内存）", () => {
  it("jsdom 里没有 IndexedDB，应如实报告不持久", async () => {
    expect(await isPersistentStorage()).toBe(false);
  });

  it("写入后能列出、改笔记、删除", async () => {
    const created = await addEntry({
      scoreTitle: " 平沙落雁 ",
      seconds: 305.6,
      note: "  ",
    });
    expect(created.scoreTitle).toBe("平沙落雁");
    expect(created.seconds).toBe(306); // 四舍五入到秒
    expect(created.date).toBe(localDateKey(new Date()));
    expect(created.source).toBe("manual");

    await updateEntryNote(created.id, " 第七段还是抢 ");
    let list = await listEntries();
    expect(list).toHaveLength(1);
    expect(list[0].note).toBe("第七段还是抢");

    await deleteEntry(created.id);
    list = await listEntries();
    expect(list).toHaveLength(0);
  });

  it("负数时长被夹成 0，不会出现负的练习时间", async () => {
    const created = await addEntry({ scoreTitle: "x", seconds: -30 });
    expect(created.seconds).toBe(0);
  });

  it("列表按创建时间倒序", async () => {
    const a = await addEntry({ scoreTitle: "先", seconds: 60 });
    await new Promise((r) => setTimeout(r, 5));
    const b = await addEntry({ scoreTitle: "后", seconds: 60 });
    expect((await listEntries()).map((e) => e.id)).toEqual([b.id, a.id]);
  });
});

describe("录音存储", () => {
  it("存元信息与 Blob，列表不读音频本体", async () => {
    const blob = new Blob(["fake-audio"], { type: "audio/webm" });
    const meta = await saveRecording({
      blob,
      seconds: 62.4,
      scoreTitle: "良宵引",
    });

    expect(meta.seconds).toBe(62);
    expect(meta.mime).toBe("audio/webm");
    expect(meta.scoreTitle).toBe("良宵引");
    expect(meta.name).toContain("良宵引");

    const list = await listRecordings();
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(meta.id);
    // 元信息里不该夹带 blob
    expect(Object.keys(list[0])).not.toContain("blob");

    const back = await getRecordingBlob(meta.id);
    expect(back).not.toBeNull();
    expect(await back!.text()).toBe("fake-audio");
  });

  it("改名后列表跟着变，空名不生效", async () => {
    const meta = await saveRecording({ blob: new Blob(["a"]), seconds: 3 });
    await renameRecording(meta.id, "  第三段  ");
    expect((await listRecordings())[0].name).toBe("第三段");

    await renameRecording(meta.id, "   ");
    expect((await listRecordings())[0].name).toBe("第三段");
  });

  it("删录音会连带删掉 Blob", async () => {
    const meta = await saveRecording({ blob: new Blob(["a"]), seconds: 3 });
    await deleteRecording(meta.id);
    expect(await listRecordings()).toHaveLength(0);
    expect(await getRecordingBlob(meta.id)).toBeNull();
  });

  it("按时间倒序，且默认名带日期时间", async () => {
    const first = await saveRecording({ blob: new Blob(["a"]), seconds: 3 });
    await new Promise((r) => setTimeout(r, 5));
    const second = await saveRecording({ blob: new Blob(["b"]), seconds: 3 });
    expect((await listRecordings()).map((r) => r.id)).toEqual([second.id, first.id]);

    expect(defaultRecordingName(" 流水 ")).toBe("流水");
    expect(defaultRecordingName("   ")).toBe("练习");
    expect(defaultRecordingName()).toBe("练习");
  });
});

describe("逐日条带", () => {
  const TODAY = new Date(2026, 10, 6); // 2026-11-06，本地时区构造

  it("每天一格、从最早排到今天，没练的日子也占位", () => {
    const cells = recentDays([entry("2026-11-06", 300), entry("2026-11-02", 600)], TODAY, 5);
    expect(cells.map((c) => c.date)).toEqual([
      "2026-11-02",
      "2026-11-03",
      "2026-11-04",
      "2026-11-05",
      "2026-11-06",
    ]);
    expect(cells.map((c) => c.seconds)).toEqual([600, 0, 0, 0, 300]);
    // 空格子必须存在：没有它们，条带看起来像「天天练」
    expect(cells.filter((c) => c.seconds === 0)).toHaveLength(3);
    expect(cells.at(-1)?.isToday).toBe(true);
    expect(cells[0].isToday).toBe(false);
  });

  it("同一天多笔合并计时，条目数分开记", () => {
    const cells = recentDays(
      [entry("2026-11-06", 100, "甲"), entry("2026-11-06", 200, "乙")],
      TODAY,
      3,
    );
    const today = cells.at(-1)!;
    expect(today.seconds).toBe(300);
    expect(today.entries).toBe(2);
  });

  it("跨月与月初也能算对（按日历日退，不是按 86400000 毫秒退）", () => {
    const cells = recentDays([entry("2026-11-01", 60)], new Date(2026, 10, 3), 4);
    expect(cells.map((c) => c.date)).toEqual([
      "2026-10-31",
      "2026-11-01",
      "2026-11-02",
      "2026-11-03",
    ]);
  });

  it("days 至少 1，传 0 或负数不崩", () => {
    expect(recentDays([], TODAY, 0)).toHaveLength(1);
    expect(recentDays([], TODAY, -3)).toHaveLength(1);
    expect(recentDays([], TODAY)[0].date).toBe("2026-10-24"); // 默认 14 天
  });
});

/*
 * 薄壳的降级契约：所有口径都走 `callCore`，核心说「这个输入不合法」时
 * 薄壳必须退化成空结果，而不是把异常扔给面板。
 *
 * 这不是为了好看——静态导出那一页在引擎没起来时也会渲染，
 * 有一天真值来自一个坏日期（时钟被改、导入的旧数据），面板崩掉的话
 * 整块练习记录都没了。`2026-02-30` 那种日历上不存在的日期也不会被
 * `new Date()` 悄悄滚到 3 月 2 日：核心严格校验，薄壳只负责收拾。
 */
describe("核心报错时退化成空结果", () => {
  /** 无效 Date：本地键会变成 `NaN-NaN-NaN`，核心解析失败 → json_error。 */
  const bogus = new Date(Number.NaN);

  it("周/月窗口退化成空区间", () => {
    expect(weekRange(bogus)).toEqual(EMPTY_RANGE);
    expect(monthRange(bogus)).toEqual(EMPTY_RANGE);
  });

  /*
   * 这三个只能证明「不抛」：它们的回落写成了 `out?.days ?? 0`，核心回
   * `{"error":…}` 时字段本来就是 undefined，取不取得到 null 都得到同一个值。
   * 真正区分「拦了错误」与「没拦」的是上面那个 `toEqual(EMPTY_RANGE)`——
   * 把 `callCore` 里那行三元去掉，它才会红。
   */
  it("连续天数/条带/上次间隔各自退化成 0 / 空 / null", () => {
    expect(streakDays([entry("2026-11-02", 60)], bogus)).toBe(0);
    expect(recentDays([entry("2026-11-02", 60)], bogus, 7)).toEqual([]);
    expect(lastPracticeGapDays([entry("2026-11-02", 60)], bogus)).toBeNull();
  });
});
